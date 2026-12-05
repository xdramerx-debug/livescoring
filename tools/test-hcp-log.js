#!/usr/bin/env node
// Журнал обновлений гандикапа: запись (utils.js → pestovoLogHcpChange),
// интеграция с созданием раунда (round-setup.js) и рендер вкладки админки
// (admin-hcp-log.js). Чистый jsdom, без сети.
'use strict';
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
let failures = 0, checks = 0;
function check(condition, message) {
    checks++;
    if (!condition) { failures++; console.error('FAIL:', message); }
    else console.log('ok:', message);
}
function wait(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

// Достаём из utils.js только блок журнала (utils.js — большой глобальный файл).
function extractHcpLogBlock() {
    const src = fs.readFileSync(path.join(ROOT, 'js/utils.js'), 'utf8');
    const start = src.indexOf('function pestovoHcpLogText(');
    const end = src.indexOf('// ==========================================\n// ДНЕВНОЙ РЕЖИМ');
    if (start < 0 || end < 0 || end <= start) throw new Error('pestovoLogHcpChange block not found in utils.js');
    return src.slice(start, end);
}

function makeWindow(extraHtml) {
    const html = '<!doctype html><html><body>' + (extraHtml || '') + '</body></html>';
    const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://test.local/page.html' });
    const win = dom.window;
    win.__pushed = [];
    win.__toasts = [];
    win.currentLang = 'ru';
    win.toast = (message, kind) => { win.__toasts.push({ message, kind }); };
    win.fmtExactHcp = value => Number(value).toFixed(1);
    win.db = {
        ref: p => ({
            push: value => { win.__pushed.push({ path: p, value }); return Promise.resolve({ key: 'k' + win.__pushed.length }); },
            update: value => { win.__updates = (win.__updates || []).concat([{ path: p, value }]); return Promise.resolve(); },
            once: () => Promise.resolve({ exists: () => false, val: () => null })
        })
    };
    return win;
}

(async function run() {
    // ── 1. pestovoLogHcpChange: запись и поля ───────────────────────────────
    let win = makeWindow();
    win.currentUser = { uid: 'user-1', email: 'ivan@example.com' };
    win.currentUserData = { name: 'Иван Иванов', role: 'player' };
    win.eval(extractHcpLogBlock());

    await win.pestovoLogHcpChange({ playerUid: 'user-1', playerName: '  Иванов   Иван ', oldHcp: 15, newHcp: 8.3, source: 'rusgolf-self' });
    check(win.__pushed.length === 1 && win.__pushed[0].path === 'hcpLog', 'log entry is pushed to hcpLog');
    const rec = win.__pushed[0] && win.__pushed[0].value || {};
    check(rec.actorUid === 'user-1' && rec.actorName === 'Иван Иванов', 'entry records who made the change (actorUid/actorName)');
    check(rec.actorRole === 'player', 'player role is recorded for a non-admin');
    check(rec.playerName === 'Иванов Иван', 'player name is normalised (spaces collapsed)');
    check(rec.oldHcp === 15 && rec.newHcp === 8.3, 'old and new handicap are stored');
    check(rec.source === 'rusgolf-self' && rec.playerUid === 'user-1', 'source and player uid are stored');
    check(typeof rec.at === 'number' && rec.at > 0, 'timestamp is stored as a number');

    // Без oldHcp поле не пишется вовсе (правило БД требует число или отсутствие поля).
    await win.pestovoLogHcpChange({ playerName: 'Петров Пётр', oldHcp: null, newHcp: 4, source: 'excel-import' });
    check(!('oldHcp' in win.__pushed[1].value), 'missing old handicap is omitted, not stored as null');

    // Администратор и мастер-пароль помечаются роли.
    win.currentUser = { uid: 'tournament-master' };
    win.currentUserData = {};
    await win.pestovoLogHcpChange({ playerName: 'Сидоров Сидор', newHcp: 10, source: 'manual-admin' });
    check(win.__pushed[2].value.actorRole === 'master' && win.__pushed[2].value.actorName === 'Мастер-пароль', 'master-password session is recorded as master');

    // Без входа запись не пишется (нельзя анонимно подписать журнал).
    win.currentUser = null;
    const okNoUser = await win.pestovoLogHcpChange({ playerName: 'Аноним', newHcp: 1, source: 'x' });
    check(okNoUser === false && win.__pushed.length === 3, 'no entry is written without a signed-in user');

    // Ошибка записи не должна бросать исключение (обновление HCP важнее журнала).
    win.currentUser = { uid: 'user-1' };
    win.db = { ref: () => ({ push: () => Promise.reject(new Error('PERMISSION_DENIED')) }) };
    const failed = await win.pestovoLogHcpChange({ playerName: 'Иван Иванов', newHcp: 5, source: 'rusgolf-self' });
    check(failed === false, 'a failed log write resolves to false instead of throwing');

    // ── 2. Создание раунда: обновление своего гандикапа попадает в журнал ──
    const slots = '<div id="player-slots"><div class="setup-player-card" data-pidx="1"><span id="spc-avatar-1"></span><span id="spc-meta-1"></span>' +
        '<input id="pl-name-1" value="Иван Иванов"><input id="pl-uid-1" value="user-1">' +
        '<select id="pl-gender-1"><option value="men" selected>Men</option><option value="women">Women</option></select>' +
        '<select id="pl-tee-1"><option value="bl" selected>Blue</option></select>' +
        '<input id="pl-hcp-1" value="15.0"><input id="pl-field-1" value="16">' +
        '<button type="button" id="pl-hcp-refresh-1" class="setup-hcp-refresh hidden">RUSGOLF</button></div></div>';
    win = makeWindow(slots);
    win.currentUser = { uid: 'user-1' };
    win.currentUserData = { uid: 'user-1', firstName: 'Иван', lastName: 'Иванов', gender: 'men', handicap: 15 };
    win.calcPlayerFieldHcp = () => {};
    win.t = key => key;
    // Настоящий клиент RUSGOLF (поиск по ФИО) + подменённый транспорт.
    win.eval(fs.readFileSync(path.join(ROOT, 'js/rusgolf-client.js'), 'utf8'));
    win.PestovoRusgolf.fetchViaProxy = (query, attempt, opts) => {
        win.__opts = opts;
        return Promise.resolve({ rows: [{ fio: 'Иванов Иван Иванович', number: 'RG-001', hcp: 8.3, gender: 'men', hcpDate: '2026-10-01' }] });
    };
    win.eval(extractHcpLogBlock());
    win.eval(fs.readFileSync(path.join(ROOT, 'js/round-setup.js'), 'utf8'));
    // Ходим через подменённый транспорт (серверный режим): проверяем журнал
    // гандикапа, а не маршрут запроса — он покрыт test-rusgolf-parallel.js.
    win.eval("setupSetAgrMode('proxy')");

    win.eval('syncSetupHcpRefreshButton(1)');
    check(!win.document.getElementById('pl-hcp-refresh-1').classList.contains('hidden'), 'refresh button is shown for the own card with first and last name');
    win.eval('refreshSetupPlayerHandicap(1)');
    await wait(30);
    const logged = (win.__pushed || []).find(item => item.path === 'hcpLog');
    check(!!logged, 'updating own handicap writes a hcpLog entry');
    check(logged && logged.value.playerName === 'Иванов Иван Иванович', 'log stores the official RUSGOLF name of the player');
    check(logged && logged.value.oldHcp === 15 && logged.value.newHcp === 8.3, 'log stores 15 → 8.3');
    check(logged && logged.value.actorUid === 'user-1' && logged.value.source === 'rusgolf-self', 'log records the player who updated it');
    // В режиме proxy серверная функция идёт первым каналом с коротким таймаутом,
    // весь поиск ограничен общим бюджетом (не «висит» минуту на телефоне).
    check(!!win.__opts && win.__opts.timeoutMs > 0 && win.__opts.timeoutMs <= 12000,
        'RUSGOLF lookup uses a short per-try timeout');
    check(win.eval('SETUP_HCP_SEARCH_BUDGET_MS') === 15000, 'поиск ограничен общим бюджетом времени');

    // Строка другого игрока: кнопка видна (поиск по ФИО, как в админке),
    // но чужой профиль не перезаписывается — только форма раунда и журнал.
    win.__pushed = [];
    win.document.getElementById('pl-uid-1').value = 'another-user';
    win.document.getElementById('pl-hcp-1').value = '15.0';
    win.eval('markSetupPlayerMeta(1)');
    check(!win.document.getElementById('pl-hcp-refresh-1').classList.contains('hidden'), 'refresh button stays visible for another player');
    win.eval('refreshSetupPlayerHandicap(1)');
    await wait(30);
    const otherLog = (win.__pushed || []).find(item => item.path === 'hcpLog');
    check(!!otherLog && otherLog.value.source === 'rusgolf-form' && !otherLog.value.playerUid,
        'another player lookup is logged as a round-setup form fill, without a profile uid');
    check(win.document.getElementById('pl-hcp-1').value === '8.3', 'another player handicap is filled into the round form');

    // Своё ФИО, введённое вручную (без подсказки) — строка снова считается своей.
    win.document.getElementById('pl-uid-1').value = '';
    win.document.getElementById('pl-name-1').value = 'Иванов Иван';
    win.eval('markSetupPlayerMeta(1)');
    check(win.document.getElementById('pl-uid-1').value === 'user-1', 'typing own full name links the row to the current user');
    check(!win.document.getElementById('pl-hcp-refresh-1').classList.contains('hidden'), 'button appears after own name is typed manually');

    // Общий дедлайн: если RUSGOLF молчит, кнопка разблокируется и показывает ошибку.
    win.PestovoRusgolf.fetchViaProxy = () => new Promise(() => {});
    win.eval('SETUP_HCP_LOOKUP_DEADLINE_MS = 60;');
    win.eval('refreshSetupPlayerHandicap(1)');
    check(win.document.getElementById('pl-hcp-refresh-1').disabled === true, 'button is disabled while the lookup runs');
    await wait(150);
    check(win.document.getElementById('pl-hcp-refresh-1').disabled === false, 'button is re-enabled after the lookup deadline');
    check(!!win.document.getElementById('setup-agr-sheet') === false, 'no manual AGR sheet is opened on a lookup timeout');
    check(win.__toasts.some(item => item.kind === 'warn' && /вручную/.test(item.message)),
        'a timeout is explained to the player (enter the handicap manually), without AGR links');

    // ── 3. Вкладка админки: рендер «последнее обновление» и истории ──────────
    win = makeWindow('<div id="hcp-log-search-wrap"><input id="hcp-log-search" value=""></div><div id="hcp-log-results"></div>');
    win.currentLang = 'ru';
    const now = Date.now();
    const entries = {
        a: { at: now - 3600000, actorUid: 'u1', actorName: 'Иван Иванов', actorRole: 'player', playerName: 'Иванов Иван', oldHcp: 15, newHcp: 14.2, source: 'rusgolf-self' },
        b: { at: now - 60000, actorUid: 'adm', actorName: 'Админ', actorRole: 'admin', playerName: 'Иванов Иван', oldHcp: 14.2, newHcp: 13.9, source: 'manual-admin' },
        c: { at: now - 120000, actorUid: 'u2', actorName: 'Петр Петров', actorRole: 'player', playerName: 'Сидоров Сидор', newHcp: 5, source: 'rusgolf-form' }
    };
    win.db = {
        ref: p => ({
            orderByChild: () => ({ limitToLast: () => ({ once: () => Promise.resolve({ val: () => (p === 'hcpLog' ? entries : null) }) }) })
        })
    };
    win.eval(fs.readFileSync(path.join(ROOT, 'js/admin-hcp-log.js'), 'utf8'));
    await win.hcpLogLoad();
    await wait(10);
    const html = win.document.getElementById('hcp-log-results').innerHTML;
    check(html.indexOf('Последнее обновление по игрокам') !== -1, 'admin tab shows the per-player latest-update block');
    check(html.indexOf('13.9') !== -1 && html.indexOf('Админ') !== -1, 'latest update shows the newest value and who changed it');
    check(html.indexOf('Сидоров Сидор') !== -1 && html.indexOf('Петр Петров') !== -1, 'history lists the other player and their updater');
    check(html.indexOf('RUSGOLF · своя карточка') !== -1, 'source is shown in human-readable form');

    // Поиск по имени фильтрует историю.
    win.document.getElementById('hcp-log-search').value = 'Сидоров';
    win.hcpLogFilter();
    const filtered = win.document.getElementById('hcp-log-results').innerHTML;
    check(filtered.indexOf('Сидоров Сидор') !== -1 && filtered.indexOf('Иванов Иван') === -1, 'search narrows the log to the matching player');

    // Пустой результат поиска — отдельное сообщение, не «журнал пуст».
    win.document.getElementById('hcp-log-search').value = 'никто';
    win.hcpLogFilter();
    check(win.document.getElementById('hcp-log-results').innerHTML.indexOf('ничего не найдено') !== -1, 'empty search result renders its own message');

    // ── 4. Устойчивость загрузки вкладки ────────────────────────────────────
    // 4a. Нет индекса (правила не развёрнуты): orderByChild падает → читаем узел целиком.
    win = makeWindow('<div id="hcp-log-results"></div>');
    win.currentLang = 'ru';
    let plainReads = 0;
    win.db = {
        ref: p => ({
            orderByChild: () => ({
                limitToLast: () => ({
                    once: () => Promise.reject(new Error('Index not defined, add ".indexOn": "at", for query'))
                })
            }),
            once: () => { plainReads++; return Promise.resolve({ val: () => (p === 'hcpLog' ? entries : null) }); }
        })
    };
    win.eval(fs.readFileSync(path.join(ROOT, 'js/admin-hcp-log.js'), 'utf8'));
    const counted = await win.hcpLogLoad();
    check(plainReads === 1, 'missing index falls back to a plain read');
    check(counted === 3, 'fallback still renders every entry (' + counted + ')');
    check(win.document.getElementById('hcp-log-results').innerHTML.indexOf('Иванов Иван') !== -1, 'fallback read renders the history');

    // 4b. Совсем нет доступа: вместо сырого текста Firebase — объяснение.
    win = makeWindow('<div id="hcp-log-results"></div>');
    win.currentLang = 'ru';
    win.db = {
        ref: () => ({
            orderByChild: () => ({ limitToLast: () => ({ once: () => Promise.reject(new Error('PERMISSION_DENIED: Permission denied')) }) }),
            once: () => Promise.reject(new Error('PERMISSION_DENIED: Permission denied'))
        })
    };
    win.eval(fs.readFileSync(path.join(ROOT, 'js/admin-hcp-log.js'), 'utf8'));
    await win.hcpLogLoad();
    const denied = win.document.getElementById('hcp-log-results').innerHTML;
    check(denied.indexOf('Нет доступа к журналу') !== -1, 'permission error is explained in human terms');
    check(denied.indexOf('PERMISSION_DENIED') === -1, 'raw Firebase message is not shown to the admin');

    // 4c. Нет соединения с базой: вкладка говорит об этом, а не молчит.
    win = makeWindow('<div id="hcp-log-results"></div>');
    win.currentLang = 'ru';
    win.db = null;
    win.eval(fs.readFileSync(path.join(ROOT, 'js/admin-hcp-log.js'), 'utf8'));
    await win.hcpLogLoad();
    check(win.document.getElementById('hcp-log-results').innerHTML.indexOf('Нет соединения с базой') !== -1, 'missing database connection is reported');

    // 4d. Совсем пустой журнал: объясняем, чем он заполняется.
    win = makeWindow('<div id="hcp-log-results"></div>');
    win.currentLang = 'ru';
    win.db = {
        ref: () => ({
            orderByChild: () => ({ limitToLast: () => ({ once: () => Promise.resolve({ val: () => null }) }) }),
            once: () => Promise.resolve({ val: () => null })
        })
    };
    win.eval(fs.readFileSync(path.join(ROOT, 'js/admin-hcp-log.js'), 'utf8'));
    await win.hcpLogLoad();
    const emptyText = win.document.getElementById('hcp-log-results').innerHTML;
    check(emptyText.indexOf('Записей пока нет') !== -1, 'empty log says it is empty');
    check(emptyText.indexOf('Журнал заполняется при изменении гандикапа') !== -1, 'empty log explains how entries appear');

    console.log('\n' + (failures ? 'FAILED ' + failures + ' / ' + checks : 'Passed ' + checks + ' checks'));
    process.exit(failures ? 1 : 0);
})().catch(error => { console.error(error); process.exit(1); });
