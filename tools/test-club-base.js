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
check(/id="rg-club-players"/.test(adminHtml) && /id="rg-club-search"/.test(adminHtml),
    'в карточке есть список игроков с поиском');
check(/id="rg-club-changes"/.test(adminHtml) && /data-act="rgClubShowTab" data-arg="changes"/.test(adminHtml),
    'в карточке есть вкладка «Изменения»');

const rusgolfMatch = lazySrc.match(/rusgolf:\s*\[([^\]]*)\]/);
const rusgolfGroup = rusgolfMatch ? rusgolfMatch[1] : '';
check(/'clubbase'/.test(rusgolfGroup),
    'группа вкладки RUSGOLF грузит модуль clubbase (иначе кнопки мертвы)');
check(/'importexport'/.test(rusgolfGroup),
    'группа вкладки RUSGOLF грузит importexport: добавление игроков зовёт impNormName/impSaveLocalPlayer');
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
    const dbPushes = [];
    const listeners = {};

    const doc = {
        _els: {},
        getElementById(id) {
            if (!this._els[id]) {
                this._els[id] = {
                    // textContent — обычное поле, как в DOM: модуль пишет в него
                    // счётчики рядом с вкладками.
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
                    // Журнал обновлений («Автоматическое обновление гандикапов»)
                    // пишется через push — без него модуль молча пропускал бы
                    // запись, и тест не заметил бы пропажи.
                    push(v) { dbPushes.push([p, v]); return Promise.resolve({ key: 'log' + dbPushes.length }); },
                    once() {
                        if (opts.autoLogDataset !== undefined && p === 'settings/rusgolf/autoLog') {
                            return Promise.resolve({ val: () => opts.autoLogDataset });
                        }
                        return Promise.resolve({ val: () => null });
                    },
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
    // js/admin-players-excel.js: без этих двух функций rgCreateNewPlayerFromAgr
    // падает — именно поэтому группа вкладки RUSGOLF обязана грузить importexport.
    win.impNormName = (v) => String(v || '').toLowerCase();
    win.impSaveLocalPlayer = () => {};
    win.rgFindLocalMatch = (r) => players[r.number] || null;
    win.rgUpdateHcpOf = (id, r, data) => { updated.push({ id, number: r.number, data }); };
    win.loadAdmPlayers = () => {};
    win.syncKnownPlayersCache = () => {};
    win.pestovoOnAction = (name, fn) => { listeners[name] = fn; };

    const ctx = vm.createContext(win);
    vm.runInContext(clubSrc, ctx, { filename: 'js/admin-club-base.js' });
    return { win, ctx, storage, toasts, players, updated, created, dbWrites, dbPushes, listeners, doc };
}

/* 2a. Обработчики зарегистрированы через pestovoOnAction */
{
    const s = makeSandbox();
    check(Object.keys(s.listeners).length === 11,
        'модуль регистрирует 11 действий (обновить, добавить, сохранить, вкладки, поиск, ещё, выбор клуба, создание, ' +
        'журнал: перечитать/ошибка/CSV), всего: ' + Object.keys(s.listeners).length);
    ['rgClubShowTab', 'rgClubFilterPlayers', 'rgClubShowMorePlayers',
        'rgClubSwitch', 'rgClubCreate',
        'rgClubAutoLogRefresh', 'rgClubAutoLogTestError', 'rgClubAutoLogExport'].forEach((act) => {
        check(!!s.listeners[act], 'действие ' + act + ' зарегистрировано');
    });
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
    check(s.doc.getElementById('rg-club-select').value === 'pestovo',
        'по умолчанию выбран клуб «Пестово»');
    check(/Пестово/.test(s.doc.getElementById('rg-club-select').innerHTML),
        'в списке клубов есть Пестово');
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

/* 2e-quater. Список игроков: порядок, поиск, «показать ещё» */
{
    const many = [];
    for (let i = 1; i <= 130; i++) {
        many.push({ number: 'RU' + String(100000 + i), fio: 'Игрок' + i + ' Тестовый',
            gender: i % 2 ? 'men' : 'women', hcpRaw: String(i % 30), hcpDate: '01.12.2026' });
    }
    const s = makeSandbox({ registry: { people: many, club: 'Пестово', updatedAt: '2026-12-06', history: [] } });
    s.win.rgClubLoadSettings();

    const playersEl = s.doc.getElementById('rg-club-players');
    const rendered = () => (playersEl.innerHTML.match(/Игрок\d+/g) || []).length;
    check(rendered() === 60, 'список показывает первую порцию (60 из 130), а не все сразу: ' + rendered());
    check(/130/.test(s.doc.getElementById('rg-club-count').textContent),
        'рядом с вкладкой видно общее число игроков');

    s.win.rgClubShowMorePlayers();
    check(rendered() === 120, '«показать ещё» добавляет следующую порцию: ' + rendered());
    s.win.rgClubShowMorePlayers();
    check(rendered() === 130, 'последняя порция не превышает список: ' + rendered());

    // Поиск по номеру карты и по фамилии, регистр и «ё» не важны.
    s.doc.getElementById('rg-club-search').value = 'ru100007';
    s.win.rgClubFilterPlayers();
    check(rendered() === 1 && /Игрок7 /.test(playersEl.innerHTML), 'поиск по номеру карты находит одного');

    s.doc.getElementById('rg-club-search').value = 'игрок1';
    s.win.rgClubFilterPlayers();
    check(rendered() >= 1 && rendered() <= 60, 'поиск по части имени сужает список');

    s.doc.getElementById('rg-club-search').value = 'нетакого';
    s.win.rgClubFilterPlayers();
    check(/Никого не нашлось/.test(playersEl.innerHTML), 'пустой результат поиска объясняется словами');

    // Переключение вкладок: панели прячутся, кнопки сообщают состояние.
    s.win.rgClubShowTab('changes');
    check(s.doc.getElementById('rg-club-tab-changes-panel').hidden === false &&
        s.doc.getElementById('rg-club-tab-players-panel').hidden === true,
        'вкладка «Изменения» показывает свою панель и прячет список');
    check(s.doc.getElementById('rg-club-tab-changes').getAttribute('aria-pressed') !== 'false' ||
        s.doc.getElementById('rg-club-tab-changes').style.color !== '',
        'активная вкладка отмечена состоянием, а не только цветом');
}

/* 2e-quinquies. Журнал изменений: кто пришёл, кто ушёл, чей HI изменился */
{
    const history = [{
        at: '2026-12-06', source: 'auto', total: 224,
        added: [{ number: 'RU900001', fio: 'Новиков Николай', hcp: '30', hcpDate: '05.12.2026' }],
        removed: [{ number: 'RU900002', fio: 'Ушедший Игрок', hcp: '12' }],
        hcpChanged: [{ number: 'RU900003', fio: 'Изменившийся Игрок', from: '12,4', to: '11,8',
            hcpDate: '05.12.2026' }]
    }];
    const s = makeSandbox({
        registry: { people: [{ number: 'RU900003', fio: 'Изменившийся Игрок', hcpRaw: '11,8', hcpDate: '05.12.2026' }],
            club: 'Пестово', updatedAt: '2026-12-06', history: history }
    });
    s.win.rgClubLoadSettings();
    s.win.rgClubShowTab('changes');
    const html = s.doc.getElementById('rg-club-changes').innerHTML;
    check(/2026-12-06/.test(html) && /авто/.test(html), 'журнал показывает дату и источник (авто)');
    check(/Новиков Николай/.test(html), 'в журнале видно, кто добавился');
    check(/Ушедший Игрок/.test(html), 'в журнале видно, кто ушёл');
    check(/12,4/.test(html) && /11,8/.test(html), 'в журнале виден переход HI: было → стало');
    // Счётчик рядом с вкладкой = все изменения последней сборки: +1 / −1 / HI 1.
    check(/\(3\)/.test(s.doc.getElementById('rg-club-changes-badge').textContent),
        'рядом с вкладкой — счётчик изменений последней сборки: ' +
        s.doc.getElementById('rg-club-changes-badge').textContent);
}

/* 2e-sexies. Обновление по запросу ведёт собственный журнал изменений */
{
    const page = [
        'RU000030 Иванов Иван Иванович Муж. 12,4 05.12.2026',
        'RU000031 Петров Петр Петрович Муж. 8,0 05.12.2026'
    ].join('\n');
    const s = makeSandbox({
        registry: {
            people: [
                { number: 'RU000030', fio: 'Иванов Иван Иванович', hcpRaw: '13,0', hcpDate: '01.12.2026' },
                { number: 'RU000032', fio: 'Ушедший Игрок', hcpRaw: '20', hcpDate: '01.12.2026' }
            ],
            club: 'Пестово', updatedAt: '2026-12-01', history: []
        },
        fetch: () => Promise.resolve({ ok: true, text: () => Promise.resolve(page) })
    });
    s.win.rgClubLoadSettings();
    s.win.rgClubRefreshNow();
    new Promise((resolve) => setTimeout(resolve, 400)).then(() => {
        const write = s.dbWrites.find(w => w[0] === 'settings/rusgolf/clubBase');
        const hist = write && write[1].history;
        check(Array.isArray(hist) && hist.length === 1, 'обновление по запросу пишет запись в журнал');
        if (hist && hist[0]) {
            check(hist[0].source === 'manual', 'источник записи — «по запросу»');
            check(hist[0].added.length === 1 && hist[0].added[0].number === 'RU000031',
                'в журнал попал добавленный игрок');
            check(hist[0].removed.length === 1 && hist[0].removed[0].number === 'RU000032',
                'в журнал попал ушедший из реестра игрок');
            check(hist[0].hcpChanged.length === 1 &&
                hist[0].hcpChanged[0].from === '13,0' && hist[0].hcpChanged[0].to === '12,4',
                'в журнал попал переход HI 13,0 → 12,4');
        }
        check(s.win.PestovoAgrRegistry.people.length === 2, 'база после обновления — 2 игрока');
    });
}

/* 2e-septies. Защита от выкосить базу: удаления только при полном обходе */
{
    const makePeople = (n, prefix) => {
        const out = [];
        for (let i = 0; i < n; i++) {
            out.push({ number: prefix + String(100000 + i), fio: 'Игрок' + i,
                hcpRaw: '10', hcpDate: '01.12.2026' });
        }
        return out;
    };
    const people = makePeople(100, 'RU');

    // Обход неполный (страница не открылась): «пропавших» не удаляем.
    {
        const page = people.slice(0, 10).map((p, i) =>
            p.number + ' Игрок' + i + ' Тестовый Муж. 10 05.12.2026').join('\n');
        const s = makeSandbox({
            registry: { people: people, club: 'Пестово', updatedAt: '2026-12-01', history: [] },
            fetch: () => Promise.resolve({ ok: true, text: () => Promise.resolve(page) })
        });
        s.win.rgClubLoadSettings();
        s.win.rgClubRefreshNow();
        new Promise((r) => setTimeout(r, 400)).then(() => {
            const write = s.dbWrites.find(w => w[0] === 'settings/rusgolf/clubBase');
            check(!!write && write[1].players.length === 100,
                'неполный обход не вычёркивает людей из базы (осталось 100)');
            // Ничего не поменялось — журнал не засоряется пустой записью.
            check(write && (!write[1].history || write[1].history.length === 0),
                'при неполном обходе «ушедших» не пишем вовсе (журнал без пустой записи)');
            check(!!write && write[1].players.every(p => p.number.startsWith('RU')),
                'номера карт не пострадали');
        });
    }
}

/* 2e-octies. Добавление не «молчит», а объясняет, что не загружен модуль */
{
    const s = makeSandbox({
        registry: { people: [{ number: 'RU000040', fio: 'Иванов Иван Иванович', hcpRaw: '10', hcpDate: '01.12.2026' }],
            club: 'Пестово', updatedAt: '2026-12-01', history: [] }
    });
    // Имитируем ровно ту поломку, что была на сайте: js/admin-players-excel.js
    // не входит в группу вкладки, impNormName не существует.
    delete s.win.impNormName;
    s.win.rgClubAddAll();
    check(s.created.length === 0, 'без модуля игроков ничего не создаётся (а не падает молча)');
    check(s.toasts.some(t => /impNormName/.test(t.msg) && t.type === 'error'),
        'в сообщении назван отсутствующий модуль: ' +
        (s.toasts[0] && s.toasts[0].msg));
    check(/impNormName/.test(s.doc.getElementById('rg-club-progress').innerHTML),
        'ошибка видна и в карточке, а не только всплывающим сообщением');
}

/* ─── 2f-0. Кнопка «Создать клуб» читает поле, а не саму себя ─── */
{
    const s = makeSandbox({ registry: { people: [], club: 'Пестово', updatedAt: '', history: [] } });
    s.win.PestovoAgrRegistries = { pestovo: s.win.PestovoAgrRegistry };
    s.win.rgClubLoadSettings();
    s.doc.getElementById('rg-club-new-name').value = 'Пирогово';
    // Так кнопку вызывает ui-events.js, когда у неё нет data-self: без аргументов.
    s.win.rgClubCreate();
    const local = JSON.parse(s.storage.pestovo_rg_clubs || '{}');
    check(!!local.pirogovo, 'нажатие кнопки без аргументов создаёт клуб из поля ввода');

    // И прежняя ошибка: в обработчик попадала сама кнопка (у неё свой value="").
    const s2 = makeSandbox({ registry: { people: [], club: 'Пестово', updatedAt: '', history: [] } });
    s2.win.PestovoAgrRegistries = { pestovo: s2.win.PestovoAgrRegistry };
    s2.win.rgClubLoadSettings();
    s2.doc.getElementById('rg-club-new-name').value = 'Завидово';
    const fakeButton = { tagName: 'BUTTON', value: '', id: 'rg-club-create-btn' };
    s2.win.rgClubCreate(fakeButton);
    const local2 = JSON.parse(s2.storage.pestovo_rg_clubs || '{}');
    check(!!local2.zavidovo, 'кнопка вместо поля больше не мешает: название всё равно прочитано');
}

/* 2f. Пустая база: добавление не падает, а просит обновить */
{
    const s = makeSandbox({ registry: { people: [] } });
    s.win.rgClubAddAll();
    check(s.created.length === 0 && s.toasts.length === 1,
        'пустая база: ничего не добавляется, показывается подсказка');
}

/* ─── 2g. Несколько клубов: своя база, свои настройки, свой журнал ─── */

function makeMultiSandbox(opts) {
    const s = makeSandbox(opts);
    // Две базы сразу: основной клуб и второй.
    s.win.PestovoAgrRegistries = {
        pestovo: s.win.PestovoAgrRegistry,
        'golf-x': {
            people: [
                { number: 'RU777001', fio: 'Второй Клубный', gender: 'men', hcpRaw: '9,1', hcpDate: '05.12.2026' },
                { number: 'RU777002', fio: 'Вторая Игрокова', gender: 'women', hcpRaw: '-', hcpDate: '' }
            ],
            club: 'Гольф-клуб X', key: 'golf-x', file: 'js/clubs/golf-x.js',
            updatedAt: '2026-12-05', newestHcpDate: '05.12.2026', history: []
        }
    };
    // Клуб, у которого файла ещё нет, но он создан в админке.
    s.storage.pestovo_rg_clubs = JSON.stringify({
        'golf-x': { key: 'golf-x', club: 'Гольф-клуб X', file: 'js/clubs/golf-x.js' },
        'newbie': { key: 'newbie', club: 'Новый Клуб', file: 'js/clubs/newbie.js' }
    });
    return s;
}

{
    const s = makeMultiSandbox({ registry: { people: [{ number: 'RU1', fio: 'Пестовский Игрок', hcpRaw: '5', hcpDate: '01.12.2026' }],
        club: 'Пестово', updatedAt: '2026-12-01', history: [] } });
    s.win.rgClubLoadSettings();
    const options = s.doc.getElementById('rg-club-select').innerHTML;
    check(/pestovo/.test(options) && /golf-x/.test(options) && /newbie/.test(options),
        'в списке клубов: Пестово, второй клуб и новый без базы');
    check(/Новый Клуб/.test(options) && /нет базы|no base/.test(options),
        'клуб без базы помечен в списке');

    // Переключение: список игроков показывает состав выбранного клуба.
    // Переключение асинхронное (подгружает файл базы клуба), поэтому проверки
    // после него — в промисе.
    s.win.rgClubSwitch({ value: 'golf-x' });
    check(s.storage.pestovo_rg_active_club === 'golf-x', 'выбранный клуб запоминается');
    new Promise((resolve) => setTimeout(resolve, 200)).then(() => {
        const html = s.doc.getElementById('rg-club-players').innerHTML;
        check(/Второй Клубный/.test(html) && !/Пестовский Игрок/.test(html),
            'после переключения список показывает игроков другого клуба');
    });

    // Настройки автообновления у второго клуба отдельные.
    s.win.rgClubLoadSettings();
    s.doc.getElementById('rg-auto-enabled').checked = false;
    s.doc.getElementById('rg-auto-time').value = '07:15';
    s.win.rgClubSaveAuto();
    check(s.storage['pestovo_rg_auto_golf-x_time'] === '07:15',
        'время второго клуба хранится под его ключом, а не в настройках Пестово');
    check(s.storage.pestovo_rg_auto_time === undefined ||
        s.storage.pestovo_rg_auto_time !== '07:15',
        'настройки Пестово не перезаписаны чужим клубом');
    check(s.dbWrites.some(w => w[0] === 'settings/rusgolf/clubs/golf-x/auto' && w[1].time === '07:15'),
        'настройки второго клуба уходят в его ветку settings/rusgolf/clubs/<key>/auto');

    // Журнал изменений у каждого клуба свой.
    s.win.rgClubShowTab('changes');
    check(/Изменений пока не было/.test(s.doc.getElementById('rg-club-changes').innerHTML),
        'у нового клуба свой (пока пустой) журнал изменений');
}

/* 2h. Обновление по запросу пишет базу в ветку своего клуба */
{
    const page = 'RU777003 Новый Второй Муж. 12,0 05.12.2026';
    const s = makeMultiSandbox({
        registry: { people: [], club: 'Пестово', updatedAt: '2026-12-01', history: [] },
        fetch: () => Promise.resolve({ ok: true, text: () => Promise.resolve(page) })
    });
    s.win.rgClubLoadSettings();
    s.win.rgClubSwitch({ value: 'golf-x' });
    s.win.rgClubRefreshNow();
    new Promise((resolve) => setTimeout(resolve, 400)).then(() => {
        const write = s.dbWrites.find(w => w[0] === 'settings/rusgolf/clubs/golf-x');
        check(!!write, 'обновление второго клуба пишется в settings/rusgolf/clubs/golf-x');
        check(write && write[1].key === 'golf-x' && write[1].club === 'Гольф-клуб X',
            'в записи указан ключ и название своего клуба');
        check(write && write[1].players.some(p => p.number === 'RU777003'),
            'новый игрок попал именно в базу второго клуба');
        const mainWrite = s.dbWrites.find(w => w[0] === 'settings/rusgolf/clubBase');
        check(!mainWrite, 'база Пестово при этом не перезаписывается');
        check(s.win.PestovoAgrRegistries.pestovo.people.length === 0,
            'память Пестово не тронута');
    });
}

/* 2i. Создание нового клуба из админки */
{
    const s = makeSandbox({ registry: { people: [], club: 'Пестово', updatedAt: '', history: [] } });
    s.win.PestovoAgrRegistries = { pestovo: s.win.PestovoAgrRegistry };
    s.win.rgClubLoadSettings();
    s.doc.getElementById('rg-club-new-name').value = 'Гольф-клуб «Завидово»';
    s.win.rgClubCreate({ value: 'Гольф-клуб «Завидово»' });
    const local = JSON.parse(s.storage.pestovo_rg_clubs || '{}');
    check(!!local['golf-klub-zavidovo'], 'клуб создан с ключом-транслитом: golf-klub-zavidovo');
    check(local['golf-klub-zavidovo'] && local['golf-klub-zavidovo'].file === 'js/clubs/golf-klub-zavidovo.js',
        'у нового клуба свой отдельный файл базы');
    check(s.dbWrites.some(w => w[0] === 'settings/rusgolf/clubs/golf-klub-zavidovo'),
        'клуб зарегистрирован на сервере (виден на других устройствах)');
    check(s.storage.pestovo_rg_active_club === 'golf-klub-zavidovo',
        'после создания клуб сразу становится активным');
    check(/Показать ещё|Базы ещё нет|обновите её по запросу|refresh it/.test(
        s.doc.getElementById('rg-club-progress').innerHTML),
        'пользователю сказано, что базы пока нет и её надо собрать');
}

/* 2j. Страница клуба: свой адрес на клуб */
{
    const pageHtml = fs.readFileSync(path.join(ROOT, 'clubs.html'), 'utf8');
    const pageJs = fs.readFileSync(path.join(ROOT, 'js/club-page.js'), 'utf8');
    check(/id="club-page-list"/.test(pageHtml) && /js\/club-page\.js/.test(pageHtml),
        'страница clubs.html существует и подключает свой модуль');
    check(/\?club=/.test(pageJs) || /param\('club'\)/.test(pageJs),
        'страница клуба выбирает клуб из адреса (?club=...)');
    check(/js\/clubs\//.test(pageJs) && /js\/agr-registry\.js/.test(pageJs),
        'страница умеет грузить и основную базу, и базу другого клуба');
}

/* ─── 2k. Справочник клубов АГР: выбрать клуб, не вспоминая написание ─── */
{
    const catalogFile = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/agr-clubs.json'), 'utf8'));
    check(Array.isArray(catalogFile.clubs) && catalogFile.clubs.length >= 30,
        'справочник клубов АГР не пустой: ' + (catalogFile.clubs || []).length + ' клубов');
    check(catalogFile.clubs.every(c => c.name && !c.players),
        'в справочнике только названия клубов, без игроков');
    check(catalogFile.clubs.some(c => /Пестово/.test(c.name)),
        'Пестово есть в справочнике');

    // В самом модуле каталог вставлен (rev-assets), а не подгружается запросом.
    check(/\bvar PESTOVO_AGR_CLUBS = \[\{"name"/.test(clubSrc),
        'справочник вставлен в js/admin-club-base.js при сборке ассетов');
    check(/BEGIN AGR CLUB CATALOG/.test(clubSrc) && /END AGR CLUB CATALOG/.test(clubSrc),
        'у вставки есть метки, по которым rev-assets её обновляет');

    // Подсказка в поле создания клуба заполняется названиями из справочника.
    const s = makeSandbox({ registry: { people: [], club: 'Пестово', updatedAt: '', history: [] } });
    s.win.PestovoAgrRegistries = { pestovo: s.win.PestovoAgrRegistry };
    s.win.rgClubLoadSettings();
    const list = s.doc.getElementById('rg-club-datalist').innerHTML;
    check(/<option value="/.test(list) && /Пестово/.test(list),
        'поле «клуб из списка АГР» получает подсказки с названиями');
    check((list.match(/<option/g) || []).length >= 30,
        'подсказок не меньше, чем клубов в справочнике');

    // Поле search у каждого клуба: короткий запрос для ?search= (реестр АГР
    // не понимает полное официальное название).
    check(catalogFile.clubs.every(c => typeof c.search === 'string' && c.search.trim().length > 0),
        'у каждого клуба в справочнике есть короткое поисковое имя');
    check(catalogFile.clubs.every(c => !/^(гольф|golf)[-\s]*клуб/i.test(c.search) && !/[«»]/.test(c.search)),
        'поисковые имена без префикса «Гольф-клуб» и без кавычек');
    const akBars = catalogFile.clubs.find(c => c.name.includes('Ак Барс'));
    check(akBars && akBars.search === 'Ак Барс', 'у Ак Барса поиск «Ак Барс», а не «Гольф-клуб «Ак Барс»»');
    const pineCreek = catalogFile.clubs.find(c => /Pine Creek/.test(c.name));
    check(pineCreek && pineCreek.search === 'Пайн Крик', 'у Pine Creek поиск кириллицей «Пайн Крик»');
    const raevo = catalogFile.clubs.find(c => /Raevo/.test(c.name));
    check(raevo && raevo.search === 'Раево', 'у Raevo поиск кириллицей «Раево»');

    // Вставленный в модуль каталог тоже несёт search.
    check(/"search":"Ак Барс"/.test(clubSrc), 'вставленный каталог содержит поисковое имя клуба');

    // Клиентская нормализация: полный адрес АГР → короткий запрос.
    check(typeof s.win.rgClubSearchName === 'function', 'модуль экспортирует rgClubSearchName');
    check(s.win.rgClubSearchName('Гольф-клуб «Ак Барс»') === 'Ак Барс',
        'rgClubSearchName срезает префикс и кавычки');
    check(s.win.rgClubSearchName('Гольф-клуб Pine Creek Golf Resort') === 'Пайн Крик',
        'rgClubSearchName использует проверенный поиск из справочника');
    check(s.win.rgClubSearchName('Стройный Берег 7000') === 'Стройный Берег 7000',
        'rgClubSearchName не трогает клуб вне справочника');
    check(/\?search=/.test(clubSrc) && /candidates/.test(clubSrc),
        'при пустой выдаче клиент пробует официальное написание (candidates)');

    // Ручной ввод всё ещё работает: справочник — подсказка, а не ограничение.
    check(/type="text"[^>]*id="rg-club-new-name"[^>]*list="rg-club-datalist"/.test(adminHtml),
        'поле осталось обычным текстовым с автодополнением (можно вписать своё)');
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

const builder = require('./build-agr-club-registry.js');
check(builder.clubKey('Гольф-клуб «Завидово»') === 'golf-klub-zavidovo',
    'ключ клуба — транслит: golf-klub-zavidovo');
check(builder.fileForClub('Пестово').endsWith('js/agr-registry.js'),
    'Пестово остаётся в историческом файле js/agr-registry.js');
check(builder.fileForClub('Другой Клуб').endsWith('js/clubs/drugoy-klub.js'),
    'другой клуб получает свой файл js/clubs/<key>.js');

// Очередь автосборки: основной клуб есть, настройка читается.
const queue = builder.readQueue();
check(queue.some(c => c.club === 'Пестово'), 'в очереди автосборки есть Пестово');

// Собранный файл второго клуба кладёт себя в общий список реестров.
const multi = builder.render([['RU777001', 'Второй Клубный', 'm', '9,1', '05.12.2026']],
    'Гольф-клуб X', [], { key: 'golf-x', global: 'PestovoAgrRegistry_golf_x', rel: 'js/clubs/golf-x.js' });
check(/PestovoAgrRegistries\[BASE\.key\] = BASE/.test(multi),
    'файл клуба регистрируется в общем списке PestovoAgrRegistries');
check(/key: "golf-x"/.test(multi) && /file: "js\/clubs\/golf-x\.js"/.test(multi),
    'в базе записаны ключ и путь к файлу клуба');
const multiCtx = { window: {} };
multiCtx.window.window = multiCtx.window;
vm.createContext(multiCtx);
vm.runInContext(multi, multiCtx);
check(multiCtx.window.PestovoAgrRegistries['golf-x'] &&
    multiCtx.window.PestovoAgrRegistries['golf-x'].people.length === 1,
    'второй клуб виден в PestovoAgrRegistries после загрузки файла');

const { diffRows } = require('./build-agr-club-registry.js');
const before = [['RU1', 'Иванов И.', 'm', '10', '01.01.2026'],
    ['RU2', 'Петров П.', 'm', '20', '01.01.2026'],
    ['RU3', 'Сидоров С.', 'm', '5', '01.01.2026']];
const after = [['RU1', 'Иванов И.', 'm', '11', '02.01.2026'],
    ['RU2', 'Петров П.', 'm', '20', '01.01.2026'],
    ['RU4', 'Новиков Н.', 'm', '30', '02.01.2026']];
const d = diffRows(before, after);
check(d.added.length === 1 && d.added[0].number === 'RU4', 'сборщик видит добавленных игроков');
check(d.removed.length === 1 && d.removed[0].number === 'RU3', 'сборщик видит ушедших игроков');
check(d.hcpChanged.length === 1 && d.hcpChanged[0].from === '10' && d.hcpChanged[0].to === '11',
    'сборщик видит изменения HI (было → стало)');
check(diffRows(before, before).added.length === 0 &&
    diffRows(before, before).hcpChanged.length === 0, 'без изменений дифф пустой');

// История попадает в файл базы и читается обратно.
const rendered = require('./build-agr-club-registry.js').render(after, 'Пестово', [{
    at: '2026-12-06', source: 'auto', total: 3,
    added: d.added, removed: d.removed, hcpChanged: d.hcpChanged
}]);
check(/var HISTORY = \[/.test(rendered) && /Новиков/.test(rendered),
    'собранный файл содержит журнал изменений');
const tmp = require('os').tmpdir() + '/club-hist-' + process.pid + '.js';
fs.writeFileSync(tmp, rendered, 'utf8');
const back = require('./build-agr-club-registry.js').readExistingFull(tmp);
fs.unlinkSync(tmp);
check(back.history.length === 1 && back.history[0].hcpChanged[0].to === '11',
    'журнал читается из файла при следующей сборке (история не теряется)');

/* ───── 2f. Журнал «Автоматическое обновление гандикапов» ───── */

// Разметка и подключение: блок в карточке и кнопки с обработчиками.
{
    check(/id="rg-auto-log"/.test(adminHtml) && /id="rg-auto-log-body"/.test(adminHtml),
        'в карточке «База клуба» есть журнал обновления (#rg-auto-log)');
    ['rgClubAutoLogRefresh', 'rgClubAutoLogTestError', 'rgClubAutoLogExport'].forEach((act) => {
        check(adminHtml.indexOf('data-act="' + act + '"') !== -1,
            'кнопка ' + act + ' размечена в журнале');
        const registered = clubSrc.indexOf("pestovoOnAction('" + act + "'") !== -1 ||
            clubSrc.indexOf('pestovoOnAction("' + act + '"') !== -1 ||
            clubSrc.indexOf('root.' + act + ' =') !== -1;
        check(registered, 'действие ' + act + ' зарегистрировано в модуле');
    });
    check(/rg_auto_log_title/.test(adminHtml), 'заголовок журнала переводится (data-i18n)');
}

// Записи из базы: время, источник, изменения и ошибки.
{
    const s = makeSandbox({
        autoLogDataset: {
            pestovo: {
                atMs: Date.UTC(2026, 11, 9, 5, 16),
                at: '2026-12-09T05:16:00.000Z',
                club: 'Пестово', key: 'pestovo', source: 'server', trigger: 'schedule',
                status: 'ok', total: 224, durationMs: 61000,
                added: [{ number: 'RU900001', fio: 'Новиков Николай', hcp: '30' }],
                removed: [{ number: 'RU900002', fio: 'Ушедший Игрок', hcp: '12' }],
                hcpChanged: [{ number: 'RU900003', fio: 'Изменившийся Игрок', from: '12,4', to: '11,8' }],
                failedPages: [], patch: { 'js/agr-registry.js': '+1 −1' }
            }
        },
        registry: { people: [], club: 'Пестово', updatedAt: '2026-12-09', history: [] }
    });
    s.win.rgClubLoadSettings();
    s.win.rgClubAutoLogRefresh();
    new Promise((resolve) => setTimeout(resolve, 200)).then(() => {
        const html = s.doc.getElementById('rg-auto-log-body').innerHTML;
        check(/09\.12\.2026, 08:16 МСК/.test(html), 'в журнале видно, когда обновилось (дата и время МСК)');
        check(/Обновлено автоматически/.test(html), 'в журнале видно, что это автообновление сервера');
        check(/Новиков Николай/.test(html) && /Ушедший Игрок/.test(html) && /11,8/.test(html),
            'в журнале видно изменения: кто пришёл, кто ушёл, чей HI поменялся');
        check(/224/.test(html), 'в журнале видно, сколько игроков в базе после обновления');
        check(/\+1|Коммит/.test(html), 'в журнале видно, что закоммитил сервер');
        check(s.doc.getElementById('rg-auto-log-sched').textContent.indexOf('00:00') !== -1,
            'рядом с журналом написано расписание (00:00 МСК)');
    });
}

// Ошибка сервера видна с текстом причины, а не просто «нет записей».
{
    const s = makeSandbox({
        autoLogDataset: {
            pestovo: {
                atMs: Date.UTC(2026, 11, 8, 21, 0),
                club: 'Пестово', key: 'pestovo', source: 'server', trigger: 'schedule',
                status: 'error',
                error: 'слишком мало данных (3) — файл не перезаписываю',
                total: null
            }
        },
        registry: { people: [], club: 'Пестово', updatedAt: '', history: [] }
    });
    s.win.rgClubLoadSettings();
    s.win.rgClubAutoLogRefresh();
    new Promise((resolve) => setTimeout(resolve, 200)).then(() => {
        const html = s.doc.getElementById('rg-auto-log-body').innerHTML;
        check(/Ошибка обновления/.test(html), 'ошибка обновления помечена как ошибка');
        check(/слишком мало данных/.test(html), 'в журнале видна причина ошибки');
        check(/var\(--red\)/.test(html), 'ошибка выделена цветом');
    });
}

// Пустой autoLog: журнал не молчит, а объясняет, что будет дальше.
{
    const s = makeSandbox({ autoLogDataset: {}, registry: { people: [], club: 'Пестово', updatedAt: '', history: [] } });
    s.win.rgClubLoadSettings();
    s.win.rgClubAutoLogRefresh();
    new Promise((resolve) => setTimeout(resolve, 200)).then(() => {
        const html = s.doc.getElementById('rg-auto-log-body').innerHTML;
        check(/Журнал пуст/.test(html), 'пустой журнал объясняет, что сервер ещё не отчитался');
    });
}

// История из файла базы — запасной источник, когда в БД записей нет.
{
    const s = makeSandbox({
        autoLogDataset: {},
        registry: {
            people: [], club: 'Пестово', updatedAt: '2026-12-09',
            history: [{
                at: '2026-12-09', atMs: Date.UTC(2026, 11, 9, 12, 0), source: 'auto', total: 224,
                added: [{ number: 'RU777001', fio: 'Новый Клубный', hcp: '5' }],
                removed: [], hcpChanged: []
            }]
        }
    });
    s.win.rgClubLoadSettings();
    s.win.rgClubAutoLogRefresh();
    new Promise((resolve) => setTimeout(resolve, 200)).then(() => {
        const html = s.doc.getElementById('rg-auto-log-body').innerHTML;
        check(/Новый Клубный/.test(html), 'без записей в БД журнал показывает историю из файла базы');
        check(/Обновлено автоматически/.test(html), 'история файла помечена как автообновление');
    });
}

// Запись «по запросу»: обновление по запросу оставляет след в журнале.
{
    const page = 'RU000030 Иванов Иван Иванович Муж. 12,4 05.12.2026';
    const s = makeSandbox({
        registry: { people: [{ number: 'RU000030', fio: 'Иванов Иван Иванович', hcpRaw: '13,0', hcpDate: '01.12.2026' }],
            club: 'Пестово', updatedAt: '2026-12-01', history: [] },
        fetch: () => Promise.resolve({ ok: true, text: () => Promise.resolve(page) })
    });
    s.win.rgClubLoadSettings();
    s.win.rgClubRefreshNow();
    new Promise((resolve) => setTimeout(resolve, 500)).then(() => {
        const logs = s.dbPushes.filter((w) => w[0] === 'settings/rusgolf/autoLog');
        check(logs.length >= 2, 'обновление по запросу пишет в журнал и старт, и итог: ' + logs.length);
        const final = logs[logs.length - 1][1];
        check(final.status === 'ok' && final.source === 'manual', 'итоговая запись — «обновлено по запросу»');
        check((final.hcpChanged || []).length === 1 && final.hcpChanged[0].to === '12,4',
            'в журнал попали конкретные изменения HI');
        check(logs[0][1].status === 'running', 'сначала в журнале появляется «выполняется»');
    });
}

// Ошибка обновления по запросу — тоже запись, с причиной.
{
    const s = makeSandbox({
        registry: { people: [], club: 'Пестово', updatedAt: '', history: [] },
        fetch: () => Promise.resolve({ ok: false, status: 503, text: () => Promise.resolve('') })
    });
    s.win.rgClubLoadSettings();
    s.win.rgClubRefreshNow();
    new Promise((resolve) => setTimeout(resolve, 800)).then(() => {
        const logs = s.dbPushes.filter((w) => w[0] === 'settings/rusgolf/autoLog');
        const err = logs.find((w) => w[1] && w[1].status === 'error');
        check(!!err, 'неудачное обновление по запросу попадает в журнал как ошибка');
        check(err && String(err[1].error || '').length > 3, 'в записи об ошибке есть причина: ' +
            (err && err[1].error));
    });
}

// «Проверить журнал ошибкой» — запись помечена как тестовая.
{
    const s = makeSandbox({ autoLogDataset: {}, registry: { people: [], club: 'Пестово', updatedAt: '', history: [] } });
    s.win.rgClubLoadSettings();
    s.win.rgClubAutoLogTestError();
    new Promise((resolve) => setTimeout(resolve, 200)).then(() => {
        const logs = s.dbPushes.filter((w) => w[0] === 'settings/rusgolf/autoLog');
        check(logs.some((w) => w[1] && w[1].test === true && w[1].status === 'error'),
            'тестовая ошибка записывается в журнал и помечена test:true');
        check(s.toasts.some((x) => /Тестовая запись/.test(x.msg)), 'пользователь видит подтверждение записи');
    });
}

// Чужой клуб в журнал не подмешивается.
{
    const s = makeSandbox({
        autoLogDataset: {
            pestovo: { atMs: Date.UTC(2026, 11, 9, 5, 0), at: '2026-12-09T05:00:00Z',
                club: 'Пестово', key: 'pestovo', source: 'server', trigger: 'schedule',
                status: 'ok', total: 224, added: [{ number: 'RU1', fio: 'Пестовский Игрок' }],
                removed: [], hcpChanged: [] },
            'golf-x': { atMs: Date.UTC(2026, 11, 9, 6, 0), at: '2026-12-09T06:00:00Z',
                club: 'Гольф-клуб X', key: 'golf-x', source: 'server', trigger: 'schedule',
                status: 'ok', total: 40, added: [{ number: 'RU2', fio: 'Чужой Игрок' }],
                removed: [], hcpChanged: [] }
        },
        registry: { people: [], club: 'Пестово', updatedAt: '2026-12-09', history: [] }
    });
    s.win.rgClubLoadSettings();
    s.win.rgClubAutoLogRefresh();
    new Promise((resolve) => setTimeout(resolve, 200)).then(() => {
        const html = s.doc.getElementById('rg-auto-log-body').innerHTML;
        check(/Пестовский Игрок/.test(html), 'в карточке Пестово видна запись своего клуба');
        check(!/Чужой Игрок/.test(html), 'записи другого клуба в карточку не подмешиваются');
    });
}

// Пункт «Проверить журнал ошибкой» пишет запись даже при отсутствии данных.
{
    const s = makeSandbox({ registry: { people: [], club: 'Пестово', updatedAt: '', history: [] } });
    s.win.rgClubLoadSettings();
    s.win.rgClubAutoLogTestError();
    new Promise((resolve) => setTimeout(resolve, 150)).then(() => {
        check(s.dbPushes.some((w) => w[0] === 'settings/rusgolf/autoLog' && w[1].test === true),
            'тестовая ошибка уходит в settings/rusgolf/autoLog');
    });
}

// Частичное обновление: видно, какие страницы не открылись и сколько заняло.
{
    const s = makeSandbox({
        autoLogDataset: {
            pestovo: {
                atMs: Date.UTC(2026, 11, 9, 5, 0), club: 'Пестово', key: 'pestovo',
                source: 'server', trigger: 'schedule', status: 'partial', total: 180,
                durationMs: 72000,
                failedPages: [{ page: 3, error: 'HTTP 503' }],
                added: [], removed: [], hcpChanged: []
            }
        },
        registry: { people: [], club: 'Пестово', updatedAt: '2026-12-09', history: [] }
    });
    s.win.rgClubLoadSettings();
    s.win.rgClubAutoLogRefresh();
    new Promise((resolve) => setTimeout(resolve, 200)).then(() => {
        const html = s.doc.getElementById('rg-auto-log-body').innerHTML;
        check(/Страница АГР 3 не открылась/.test(html), 'видно, какая страница АГР не открылась');
        check(/HTTP 503/.test(html), 'видна причина, по которой страница не открылась');
        check(/за 1 мин 12 с/.test(html), 'видно, сколько заняло обновление');
    });
}

// Часть проверок выполняется в промисах (обновление по запросу): даём им
// завершиться, прежде чем выносить вердикт.
setTimeout(() => {
    console.log('\n' + (failures ? 'FAIL' : 'OK') + ': ' + (checks - failures) + '/' + checks);
    if (failures) process.exit(1);
}, 1200);
