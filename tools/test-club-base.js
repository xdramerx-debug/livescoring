#!/usr/bin/env node
/**
 * База клуба в админке (js/admin-club-base.js).
 *
 *   node tools/test-club-base.js
 *
 * Проверяет три обещания карточки «База клуба»:
 *  1. кнопки «Обновить по запросу» / «Добавить игроков клуба» / «Сохранить»
 *     действительно имеют обработчики и подключены к вкладке RUSGOLF;
 *  2. настройки автообновления (вкл/время/клуб) читаются и сохраняются;
 *  3. добавление игроков клуба не создаёт дублей: существующие обновляются,
 *     у кого нет HI — пропускаются.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
let checks = 0;
let failures = 0;

function check(condition, message) {
    checks++;
    if (!condition) { failures++; console.error('FAIL:', message); }
    else console.log('ok:', message);
}

const adminHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
const lazySrc = fs.readFileSync(path.join(ROOT, 'js/admin-lazy.js'), 'utf8');
const clubSrc = fs.readFileSync(path.join(ROOT, 'js/admin-club-base.js'), 'utf8');

/* ───── 1. Разметка и подключение ───── */

check(/id="rg-club-card"/.test(adminHtml), 'карточка «База клуба» есть во вкладке RUSGOLF');
check(/id="rg-club-refresh-btn"[^>]*data-act="rgClubRefreshNow"/.test(adminHtml),
    'кнопка обновления по запросу размечена data-act="rgClubRefreshNow"');
check(/data-act="rgClubAddAll"/.test(adminHtml), 'кнопка добавления игроков клуба есть');
check(/data-act="rgClubSaveAuto"/.test(adminHtml), 'кнопка сохранения настроек автообновления есть');
check(/id="rg-auto-enabled"/.test(adminHtml) && /id="rg-auto-time"/.test(adminHtml),
    'в настройках есть выключатель и время автообновления');

const rusgolfMatch = lazySrc.match(/rusgolf:\s*\[([^\]]*)\]/);
const rusgolfGroup = rusgolfMatch ? rusgolfMatch[1] : '';
check(/'clubbase'/.test(rusgolfGroup),
    'группа вкладки RUSGOLF грузит модуль clubbase (иначе кнопки мертвы)');
check(/data-admin-lazy="clubbase"[^>]*admin-club-base\.js/.test(adminHtml),
    'admin.html объявляет script для группы clubbase');

['rgClubRefreshNow', 'rgClubAddAll', 'rgClubSaveAuto'].forEach((act) => {
    const registered = clubSrc.indexOf("pestovoOnAction('" + act + "'") !== -1 ||
        clubSrc.indexOf('pestovoOnAction("' + act + '"') !== -1;
    const exported = clubSrc.indexOf('root.' + act + ' =') !== -1;
    check(registered || exported, 'обработчик ' + act + ' зарегистрирован');
});

/* ───── 2. Поведение модуля в песочнице ───── */

function makeSandbox(opts) {
    opts = opts || {};
    const storage = {};
    const toasts = [];
    const players = {};
    const updated = [];
    const created = [];
    const dbWrites = [];
    const listeners = {};

    const doc = {
        _els: {},
        getElementById(id) {
            if (!this._els[id]) {
                this._els[id] = {
                    id, value: '', checked: false, innerHTML: '', textContent: '',
                    disabled: false, style: {},
                    setAttribute() {}, getAttribute() { return null; }, removeAttribute() {},
                    addEventListener() {}, appendChild() {}, parentNode: null
                };
            }
            return this._els[id];
        }
    };

    const win = {
        document: doc,
        console: { warn() {}, log() {}, error() {} },
        localStorage: {
            getItem: k => (k in storage ? storage[k] : null),
            setItem: (k, v) => { storage[k] = String(v); },
            removeItem: k => { delete storage[k]; }
        },
        PestovoAgrRegistry: opts.registry || { people: [], club: 'Пестово', updatedAt: '2026-12-01' },
        PestovoRusgolf: {
            SEARCH_BASE: 'https://hcp.rusgolf.ru/public/player/ru/?search=',
            parseHcpValue: v => {
                if (v === null || v === undefined || v === '-' || v === '') return null;
                const n = parseFloat(String(v).replace(',', '.'));
                return isNaN(n) ? null : n;
            },
            parseResults: text => {
                const rows = [];
                String(text || '').split('\n').forEach((line) => {
                    const m = line.match(/^([A-Z]{2}\d{6})\s+([^|]+)\s+([^|]+)\s+([^|]+)\s+([^|]+)/);
                    if (m) rows.push({ number: m[1], fio: m[2].trim(), gender: /Ж/.test(m[3]) ? 'women' : 'men',
                        hcpDisplay: m[4].trim(), hcpDate: m[5].trim() });
                });
                return { rows };
            },
            buildProxyList: () => []
        },
        db: {
            ref(p) {
                return {
                    set(v) { dbWrites.push([p, v]); return Promise.resolve(); },
                    update(v) { dbWrites.push([p, v]); return Promise.resolve(); },
                    once() { return Promise.resolve({ val: () => null }); },
                    catch() { return this; },
                    then(fn) { return Promise.resolve(fn({})); }
                };
            }
        },
        fetch: opts.fetch || (() => Promise.reject(new Error('offline'))),
        toast: (msg, type) => toasts.push({ msg, type }),
        vib() {},
        // Таймеры и AbortController нужны загрузчику: внутри vm-контекста
        // глобалы Node не видны, и без них любой fetch падал бы «нет канала
        // к АГР», хотя запрос отвечает.
        setTimeout: setTimeout,
        clearTimeout: clearTimeout,
        AbortController: typeof AbortController !== 'undefined' ? AbortController : undefined
    };
    win.window = win;
    win.self = win;

    // Функции из js/admin-agr.js, к которым обращается модуль.
    win.rgCreateNewPlayerFromAgr = (r) => { created.push(r); return { id: 'new_' + r.number }; };
    win.rgFindLocalMatch = (r) => players[r.number] || null;
    win.rgUpdateHcpOf = (id, r, data) => { updated.push({ id, number: r.number, data }); };
    win.loadAdmPlayers = () => {};
    win.syncKnownPlayersCache = () => {};
    win.pestovoOnAction = (name, fn) => { listeners[name] = fn; };

    const ctx = vm.createContext(win);
    vm.runInContext(clubSrc, ctx, { filename: 'js/admin-club-base.js' });
    return { win, ctx, storage, toasts, players, updated, created, dbWrites, listeners, doc };
}

/* 2a. Обработчики зарегистрированы через pestovoOnAction */
{
    const s = makeSandbox();
    check(Object.keys(s.listeners).length === 3,
        'модуль регистрирует 3 действия (обновить, добавить, сохранить), всего: ' + Object.keys(s.listeners).length);
}

/* 2b. Настройки автообновления: по умолчанию включено, 00:00, Пестово */
{
    const s = makeSandbox();
    const cfg = s.win.rgClubRegistryInfo ? null : null;
    s.win.rgClubLoadSettings();
    check(s.doc.getElementById('rg-auto-enabled').checked === true,
        'автообновление по умолчанию включено');
    check(s.doc.getElementById('rg-auto-time').value === '00:00',
        'время автообновления по умолчанию 00:00');
    check(s.doc.getElementById('rg-club-name').value === 'Пестово',
        'клуб по умолчанию — Пестово');
    void cfg;
}

/* 2c. Сохранение настроек: значения уходят в localStorage и в RTDB */
{
    const s = makeSandbox();
    s.win.rgClubLoadSettings();
    s.doc.getElementById('rg-auto-enabled').checked = false;
    s.doc.getElementById('rg-auto-time').value = '06:30';
    s.doc.getElementById('rg-auto-club').value = 'Пестово';
    s.listeners.rgClubSaveAuto();
    check(s.storage.pestovo_rg_auto_enabled === '0', 'выключение автообновления сохраняется локально');
    check(s.storage.pestovo_rg_auto_time === '06:30', 'время автообновления сохраняется локально');
    check(s.dbWrites.some(w => w[0] === 'settings/rusgolf/auto' && w[1].time === '06:30'),
        'время автообновления сохраняется на сервере (settings/rusgolf/auto)');
    check(s.toasts.some(t => t.type === 'success'), 'сохранение подтверждается сообщением');
}

/* 2d. Состояние базы показывает число игроков и дату */
{
    const s = makeSandbox({
        registry: { people: [{ number: 'RU1', fio: 'A', hcpRaw: '1' }], club: 'Пестово',
            updatedAt: '2026-12-05', newestHcpDate: '04.12.2026' }
    });
    s.win.rgClubLoadSettings();
    const html = s.doc.getElementById('rg-club-state').innerHTML;
    check(/2026-12-05/.test(html), 'в состоянии базы видна дата обновления');
    check(/04\.12\.2026/.test(html), 'в состоянии базы виден свежайший HI');
}

/* 2e. Добавление игроков клуба: существующий обновляется, без HI — пропуск */
{
    const s = makeSandbox({
        registry: {
            club: 'Пестово',
            people: [
                { number: 'RU000001', fio: 'Иванов Иван Иванович', gender: 'men', hcpRaw: '12,4', hcpDate: '01.12.2026' },
                { number: 'RU000002', fio: 'Петров Петр Петрович', gender: 'men', hcpRaw: '8', hcpDate: '02.12.2026' },
                { number: 'RU000003', fio: 'Сидоров Сидор Сидорович', gender: 'men', hcpRaw: '-', hcpDate: '' }
            ]
        }
    });
    s.players.RU000001 = { id: 'user_existing', data: { name: 'Иванов' } };
    s.win.rgClubAddAll();
    check(s.created.length === 1 && s.created[0].number === 'RU000002',
        'новый игрок клуба добавляется');
    check(s.updated.length === 1 && s.updated[0].id === 'user_existing',
        'существующий игрок обновляется, дубль не создаётся');
    check(s.created[0].hcp === 8, 'гандикап переносится числом (8)');
    check(s.created[0].lastName === 'Петров' && s.created[0].firstName === 'Петр',
        'ФИО разбирается на фамилию и имя');
    check(s.toasts.some(t => /добавлено/i.test(t.msg)), 'результат добавления сообщается');
}

/* 2e-bis. Обновление по запросу: плюсовой HI и «—» сохраняются верно */
{
    const page = [
        'RU000010 Иванов Иван Иванович Муж. +2,2 05.12.2026',
        'RU000011 Петров Петр Петрович Муж. — 05.12.2026'
    ].join('\n');
    const s = makeSandbox({
        // parseResults клиента отдаёт «—» для пустого HI и число для остальных.
        fetch: () => Promise.resolve({
            ok: true,
            text: () => Promise.resolve(page)
        })
    });
    const client = s.win.PestovoRusgolf;
    const origParse = client.parseResults;
    client.parseResults = (text) => {
        const res = origParse(text);
        res.rows = res.rows.map((r) => Object.assign({}, r, {
            hcp: /^\+|^-$|^—$/.test(r.hcpDisplay) ? client.parseHcpValue(r.hcpDisplay) : parseFloat(r.hcpDisplay.replace(',', '.')),
            hcpDisplay: r.hcpDisplay
        }));
        return res;
    };
    s.win.rgClubRefreshNow();
    // Не return: в CommonJS top-level return завершил бы весь модуль и
    // проверки ниже (2f, 3) стали бы недостижимыми.
    new Promise((resolve) => {
        setTimeout(() => {
            s.win.rgClubRefreshNow(); // второй вызов не должен стартовать заново
            setTimeout(() => {
                const write = s.dbWrites.find(w => w[0] === 'settings/rusgolf/clubBase');
                check(!!write, 'обновление по запросу пишет базу в settings/rusgolf/clubBase');
                if (write) {
                    const plus = write[1].players.find(p => p.number === 'RU000010');
                    const none = write[1].players.find(p => p.number === 'RU000011');
                    check(plus && plus.hcpRaw === '+2,2', 'плюсовой гандикап сохраняется как +2,2');
                    check(none && none.hcpRaw === '-', 'пустой HI («—») сохраняется как «-», а не как мусор');
                }
                resolve();
            }, 300);
        }, 300);
    });
}

/* 2e-ter. Прогресс-бар: проценты растут до 100, при ошибке — красный */
{
    const fill = (html) => {
        const m = /rg-progress-fill" style="width:(\d+)%/.exec(html || '');
        return m ? Number(m[1]) : null;
    };
    const page = 'RU000020 Иванов Иван Иванович Муж. 12,4 05.12.2026';
    const s = makeSandbox({
        fetch: () => Promise.resolve({ ok: true, text: () => Promise.resolve(page) })
    });
    const seen = [];
    const progressEl = s.doc.getElementById('rg-club-progress');
    let last = '';
    Object.defineProperty(progressEl, 'innerHTML', {
        get: () => last,
        set: (v) => { last = v; if (/rg-progress-fill/.test(v)) seen.push(fill(v)); }
    });

    s.win.rgClubRefreshNow();
    check(fill(last) !== null && fill(last) < 100, 'в начале обновления полоса показывает начало, а не 100%');

    new Promise((resolve) => setTimeout(resolve, 400)).then(() => {
        check(seen.length >= 2, 'прогресс обновляется по ходу чтения страниц (' + seen.length + ' шагов)');
        check(seen.every((v, i) => i === 0 || v >= seen[i - 1]), 'проценты не уменьшаются: ' + seen.join(' → '));
        check(fill(last) === 100, 'после сохранения полоса доходит до 100%');
        check(/rg-progress-fill/.test(last) && !/var\(--red\)/.test(last), 'успех не красит полосу в красный');
        check(s.doc.getElementById('rg-club-refresh-btn').disabled === false,
            'кнопка снова доступна после завершения');
    });

    // Ошибка сети: полоса красная и тоже 100%, чтобы «замерло» не выглядело.
    const bad = makeSandbox({ fetch: () => Promise.reject(new Error('offline')) });
    const badEl = bad.doc.getElementById('rg-club-progress');
    let badHtml = '';
    Object.defineProperty(badEl, 'innerHTML', {
        get: () => badHtml,
        set: (v) => { badHtml = v; }
    });
    bad.win.rgClubRefreshNow();
    new Promise((resolve) => setTimeout(resolve, 500)).then(() => {
        check(fill(badHtml) === 100, 'при ошибке полоса заполнена, а не брошена на середине');
        check(/var\(--red\)/.test(badHtml), 'при ошибке полоса красная');
        check(/Не удалось обновить базу/.test(badHtml), 'при ошибке видно, что именно не вышло');
    });
}

/* 2f. Пустая база: добавление не падает, а просит обновить */
{
    const s = makeSandbox({ registry: { people: [] } });
    s.win.rgClubAddAll();
    check(s.created.length === 0 && s.toasts.length === 1,
        'пустая база: ничего не добавляется, показывается подсказка');
}

/* ───── 3. Сборщик клуба и workflow ───── */

const buildSrc = fs.readFileSync(path.join(ROOT, 'tools/build-agr-club-registry.js'), 'utf8');
const wfSrc = fs.readFileSync(path.join(ROOT, '.github/workflows/agr-club-registry.yml'), 'utf8');
const { parseRows } = require('./build-agr-club-registry.js');

const sample = '| RU007030 | Воробьев Владимир Владимирович | Муж. | 14,2 | 02.10.2026 |';
const parsed = parseRows(sample);
check(parsed.length === 1 && parsed[0][0] === 'RU007030' && parsed[0][3] === '14,2',
    'сборщик разбирает строку реестра АГР');
check(/schedule:/.test(wfSrc) && /cron:\s*'0 21 \* \* \*'/.test(wfSrc),
    'workflow пересобирает базу ежедневно в 00:00 МСК (21:00 UTC)');
check(/build-agr-club-registry\.js/.test(wfSrc), 'workflow вызывает сборщик клуба');
check(/search=/.test(buildSrc) && /--merge/.test(buildSrc),
    'сборщик ищет по клубу и умеет доливать без потери людей');

// Часть проверок выполняется в промисах (обновление по запросу): даём им
// завершиться, прежде чем выносить вердикт.
setTimeout(() => {
    console.log('\n' + (failures ? 'FAIL' : 'OK') + ': ' + (checks - failures) + '/' + checks);
    if (failures) process.exit(1);
}, 1200);
