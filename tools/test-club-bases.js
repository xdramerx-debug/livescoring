#!/usr/bin/env node
/**
 * Страница «Базы клубов» (club-bases.html) и сохранение баз клубов.
 *
 *   node tools/test-club-bases.js
 *
 * Что проверяется:
 *  1. страница существует, подключена и у каждого клуба своя кнопка «Обновить»;
 *  2. конвейер обновления для неактивного клуба (root.rgClubRefreshBase)
 *     пересобирает базу именно этого клуба и пишет её в settings/rusgolf/clubs/<key>;
 *  3. ПОСЛЕ ПЕРЕЗАГРУЗКИ база неактивного клуба подтягивается из Realtime
 *     Database (файл js/clubs/<key>.js ещё не собран) — это и был баг
 *     «база не сохраняется после создания клуба»;
 *  4. при наличии и файла, и снимка в RTDB побеждает более свежий;
 *  5. страница доступна для чтения всем, но кнопки видит только администратор.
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

const pageHtml = fs.readFileSync(path.join(ROOT, 'club-bases.html'), 'utf8');
const clubPageHtml = fs.readFileSync(path.join(ROOT, 'clubs.html'), 'utf8');
const adminHtml = fs.readFileSync(path.join(ROOT, 'admin.html'), 'utf8');
const basesSrc = fs.readFileSync(path.join(ROOT, 'js/club-bases.js'), 'utf8');
const clubPageSrc = fs.readFileSync(path.join(ROOT, 'js/club-page.js'), 'utf8');
const storeSrc = fs.readFileSync(path.join(ROOT, 'js/club-store.js'), 'utf8');
const clubBaseSrc = fs.readFileSync(path.join(ROOT, 'js/admin-club-base.js'), 'utf8');
const swSrc = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');

/* ───── 1. Разметка и подключение ───── */
{
    check(/id="club-bases-list"/.test(pageHtml) && /js\/club-bases\.js/.test(pageHtml),
        'страница club-bases.html существует и подключает свой модуль');
    check(/js\/club-store\.js/.test(pageHtml) && /js\/rusgolf-client\.js/.test(pageHtml) &&
        /js\/admin-club-base\.js/.test(pageHtml),
        'страница грузит клиент АГР, хранилище баз и конвейер обновления');
    check(/css\/style\.css/.test(pageHtml) && /css\/pr164\.css/.test(pageHtml),
        'страница живёт в общем дизайне сайта');
    check(new RegExp('club-bases\\.html').test(clubPageHtml) === false,
        'страница клуба не зависит от страницы всех баз');
    check(/club-bases\.html/.test(adminHtml),
        'из карточки админки есть переход на «Все базы клубов»');
    check(/js\/club-store\.js/.test(clubPageHtml) &&
        clubPageHtml.indexOf('js/club-store.js') < clubPageHtml.indexOf('js/club-page.js'),
        'clubs.html подключает хранилище баз до club-page.js');
    check(/ClubBaseStore/.test(clubPageSrc) && /sync/.test(clubPageSrc),
        'страница клуба сверяет файл и снимок в RTDB (js/club-store.js)');
    check(!/club-bases\.html/.test(swSrc),
        'служебная страница всех баз не кладётся в предкэш PWA (как и админка)');
    check(/ClubBaseStore\s*=/.test(storeSrc) && /pickFreshest/.test(storeSrc) && /readClubsIndex/.test(storeSrc),
        'js/club-store.js читает свежий носитель базы (файл или RTDB)');
    check(/rgClubRefreshBase/.test(basesSrc) && /club-bases-refresh/.test(basesSrc) && /readClubsIndex/.test(basesSrc),
        'модуль страницы рендерит строки с кнопкой «Обновить» и сам тянет список клубов с сервера');
    check(/id="club-bases-create-all"/.test(pageHtml) && /club_bases_create_all/.test(pageHtml),
        'на странице есть кнопка «Создать и добавить все базы»');
    check(/rgClubEnsureAllBases/.test(basesSrc) && /club-bases-create-all/.test(basesSrc),
        'модуль страницы вызывает батч создания всех баз');
    check(/rgClubEnsureAllBases/.test(clubBaseSrc),
        'админ-модуль экспортирует батч rgClubEnsureAllBases');
    const i18nJs = fs.readFileSync(path.join(ROOT, 'js/i18n.js'), 'utf8');
    const i18nSrc = fs.readFileSync(path.join(ROOT, 'src/i18n.js'), 'utf8');
    [i18nJs, i18nSrc].forEach(function (src, i) {
        ['club_bases_title', 'club_bases_sub', 'club_bases_hint', 'club_bases_admin_note', 'club_bases_create_all'].forEach(function (key) {
            check(new RegExp(key + ':').test(src),
                (i === 0 ? 'js/i18n.js' : 'src/i18n.js') + ': ключ ' + key + ' есть');
        });
    });
}

/* ───── 2. js/club-store.js: свежесть и нормализация ───── */
{
    const win = { console: { warn() {}, log() {} } };
    win.window = win;
    win.self = win;
    vm.createContext(win);
    vm.runInContext(storeSrc, win, { filename: 'js/club-store.js' });
    const store = win.ClubBaseStore;
    check(!!store, 'модуль хранилища баз отдаёт ClubBaseStore');
    check(store.entryTime({ updatedAt: '2026-12-05' }) === Date.parse('2026-12-05'),
        'файловая база: дата «YYYY-MM-DD» считывается как миллисекунды');
    check(store.entryTime({ updatedAt: 1764950400000 }) === 1764950400000,
        'серверная база: число эпохи считывается как миллисекунды');
    check(store.entryTime({ updatedAt: '2026-11-01', updatedAtMs: 1764950400000 }) === 1764950400000,
        'updatedAtMs (если есть) важнее строковой даты');
    const norm = store.normalizeServer('golf-x', {
        club: 'Гольф-клуб X', updatedAt: 1764950400000,
        players: [
            { number: 'RU1', fio: 'Тестов Тест', hcpRaw: '10', hcpDate: '05.12.2026' },
            { number: 'RU2', fio: 'Тестов Другой', hcpRaw: '12', hcpDate: '01.12.2026' }
        ],
        history: [{ at: '2026-12-05', source: 'manual' }],
        file: 'js/clubs/golf-x.js'
    });
    check(norm && norm.people.length === 2 && norm.key === 'golf-x',
        'запись RTDB читается как база (игроки, ключ)');
    check(norm && /^\d{4}-\d{2}-\d{2}$/.test(norm.updatedAt),
        'серверная дата эпохой показывается как YYYY-MM-DD, а не как число');
    check(norm && norm.newestHcpDate === '05.12.2026',
        'свежий HI вычисляется из состава базы');
    check(store.normalizeServer('golf-x', { players: [] }) === null,
        'пустая запись в RTDB базой не считается');
    check(store.pickFreshest({ people: [{}], updatedAt: '2025-11-01' }, norm) === norm,
        'сервер побеждает, если свежее файла');
    const oldServer = Object.assign({}, norm, { updatedAtMs: 1000, updatedAt: '2020-01-01' });
    const newFile = { people: [{}], updatedAt: '2027-02-01' };
    check(store.pickFreshest(newFile, oldServer) === newFile,
        'файл побеждает, если он новее сервера');
}

/* ───── Общие песочницы ───── */

function makeDb(serve) {
    const writes = [];
    const ref = function (p) {
        return {
            set(v) { writes.push({ path: p, value: v, method: 'set' }); return Promise.resolve(); },
            update(v) { writes.push({ path: p, value: v, method: 'update' }); return Promise.resolve(); },
            once() {
                const value = serve && Object.prototype.hasOwnProperty.call(serve, p) ? serve[p] : null;
                return Promise.resolve({ val: () => value });
            },
            catch() { return this; },
            then(fn) { return Promise.resolve(fn({})); }
        };
    };
    return { ref, writes };
}

const AGR_PAGE = [
    'RU880001 Завидовский Пётр Иванович Муж. 12,4 05.12.2026',
    'RU880002 Завидовская Анна Петровна Жен. 18,0 04.12.2026'
].join('\n');

function agrClient() {
    return {
        SEARCH_BASE: 'https://hcp.rusgolf.ru/public/player/ru/?search=',
        parseHcpValue: function (v) {
            if (v === null || v === undefined || v === '-' || v === '') return null;
            var n = parseFloat(String(v).replace(',', '.'));
            return isNaN(n) ? null : n;
        },
        parseResults: function (text) {
            var rows = [];
            String(text || '').split('\n').forEach(function (line) {
                var m = line.match(/^([A-Z]{2}\d{6})\s+(.+)\s+(Муж\.|Жен\.)\s+([^\s]+)\s+([^\s]+)$/);
                if (m) {
                    rows.push({
                        number: m[1], fio: m[2].trim(),
                        gender: /Жен/.test(m[3]) ? 'women' : 'men',
                        hcpDisplay: m[4], hcp: parseFloat(String(m[4]).replace(',', '.')),
                        hcpDate: m[5]
                    });
                }
            });
            return { rows: rows };
        },
        buildProxyList: function () { return []; }
    };
}

function runScript(win, src, filename) {
    vm.runInContext(src, win, { filename });
}

function makeSandbox(opts) {
    opts = opts || {};
    const storage = opts.storage || {};
    const toasts = [];
    const db = makeDb(opts.serve);

    const doc = {
        _els: {},
        readyState: 'complete',
        getElementById(id) {
            if (!this._els[id]) {
                this._els[id] = {
                    id, value: '', checked: false, innerHTML: '', textContent: '',
                    disabled: false, hidden: false, style: {},
                    setAttribute() {}, getAttribute() { return null; }, removeAttribute() {},
                    addEventListener() {}, appendChild() {}, parentNode: null,
                    classList: { add() {}, remove() {} },
                    querySelectorAll() { return []; },
                    querySelector() { return null; }
                };
            }
            return this._els[id];
        },
        querySelectorAll() { return []; },
        querySelector() { return null; },
        addEventListener() {}
    };

    const win = {
        document: doc,
        console: { warn() {}, log() {}, error() {} },
        localStorage: {
            getItem: k => (k in storage ? storage[k] : null),
            setItem: (k, v) => { storage[k] = String(v); },
            removeItem: k => { delete storage[k]; }
        },
        sessionStorage: {
            getItem: () => null, setItem() {}, removeItem() {}
        },
        PestovoAgrRegistry: { people: [], club: 'Пестово', updatedAt: '2026-12-01', history: [] },
        PestovoAgrRegistries: { pestovo: { people: [], club: 'Пестово', updatedAt: '2026-12-01', history: [] } },
        PestovoRusgolf: agrClient(),
        db: db,
        fetch: opts.fetch || (() => Promise.resolve({ ok: true, text: () => Promise.resolve(AGR_PAGE) })),
        toast: (msg, type) => toasts.push({ msg, type }),
        vib() {},
        setTimeout: setTimeout,
        clearTimeout: clearTimeout,
        AbortController: typeof AbortController !== 'undefined' ? AbortController : undefined
    };
    win.window = win;
    win.self = win;
    if (opts.userData) win.currentUserData = opts.userData;

    win.pestovoOnAction = () => {};
    win.rgCreateNewPlayerFromAgr = () => ({});
    win.impNormName = v => String(v || '').toLowerCase();
    win.impSaveLocalPlayer = () => {};
    win.rgFindLocalMatch = () => null;
    win.rgUpdateHcpOf = () => {};
    win.loadAdmPlayers = () => {};
    win.syncKnownPlayersCache = () => {};

    vm.createContext(win);
    runScript(win, storeSrc, 'js/club-store.js');
    runScript(win, clubBaseSrc, 'js/admin-club-base.js');
    return { win, storage, toasts, db, doc };
}

const CLUB = 'Гольф-клуб «Завидово»';
const KEY = 'golf-klub-zavidovo';

/* ───── 3. Обновление неактивного клуба пишет именно его базу ───── */
{
    const storage = {};
    storage.pestovo_rg_clubs = JSON.stringify({ [KEY]: { key: KEY, club: CLUB, file: 'js/clubs/' + KEY + '.js', createdAt: 1 } });
    const s = makeSandbox({ storage: storage });
    s.win.rgClubRefreshBase(KEY, { onProgress: function () {} }).then(function (out) {
        check(out && out.payload && out.payload.players.length === 2,
            'обновление второго клуба читает страницы АГР и сохраняет базу');
        const write = s.db.writes.find(w => w.path === 'settings/rusgolf/clubs/' + KEY);
        check(!!write && write.method === 'update',
            'база клуба пишется в его ветку settings/rusgolf/clubs/<key> (update, не set)');
        check(write && write.value.club === CLUB && Array.isArray(write.value.players) &&
            write.value.players.length === 2,
            'в запись попадают игроки и название своего клуба');
        check(write && write.value.newestHcpDate === '05.12.2026',
            'в запись кладётся свежий HI — её читают страницы');
        check(!s.db.writes.some(w => w.path === 'settings/rusgolf/clubBase'),
            'база основного клуба при обновлении второго не перезаписывается');
        check(s.win.PestovoAgrRegistries[KEY] && s.win.PestovoAgrRegistries[KEY].people.length === 2,
            'в памяти появилась база второго клуба');
        // Неактивный клуб не трогает глобал основного клуба.
        check(s.win.PestovoAgrRegistry.people.length === 0,
            'глобал основного клуба не подменён базой второго');
    }).catch(function (err) {
        check(false, 'обновление второго клуба не упало: ' + (err && err.message));
    });
}

/* ───── 4. После «перезагрузки» база созданного клуба подтягивается с сервера ───── */
{
    // Первый заход: собираем базу кнопкой.
    const storage = {};
    storage.pestovo_rg_clubs = JSON.stringify({ [KEY]: { key: KEY, club: CLUB, file: 'js/clubs/' + KEY + '.js', createdAt: 1 } });
    const first = makeSandbox({ storage: storage });
    first.win.rgClubRefreshBase(KEY, { onProgress: function () {} }).then(function () {
        const write = first.db.writes.find(w => w.path === 'settings/rusgolf/clubs/' + KEY);
        check(!!write, 'запись в RTDB состоялась (для следующего шага нужна)');
        // Второй заход — «новое устройство»: ни файла, ни localStorage, только RTDB.
        const serve = {};
        serve['settings/rusgolf/clubs/' + KEY] = write.value;
        serve['settings/rusgolf/clubs'] = (function () {
            const idx = {};
            idx[KEY] = write.value;
            return idx;
        })();
        const second = makeSandbox({ serve: serve });
        second.win.ClubBaseStore.sync(KEY).then(function (res) {
            check(res && res.entry && res.entry.people.length === 2,
                'после перезагрузки база созданного клуба видна (снята с сервера)');
            check(res && res.source === 'rtdb', 'источник помечен как снимок в базе данных');
            check(res && res.entry.club === CLUB, 'название клуба сохранено');
            check(res && res.entry.newestHcpDate === '05.12.2026', 'свежий HI сохранён');
            check(Array.isArray(second.win.PestovoAgrRegistries[KEY].people) &&
                second.win.PestovoAgrRegistries[KEY].people.length === 2,
                'общее хранилище PestovoAgrRegistries заполнено для остальных страниц');
        });
    }).catch(function (err) {
        check(false, 'первый проход не упал: ' + (err && err.message));
    });
}

/* ───── 5. Файл и сервер: побеждает более свежий ───── */
{
    const serverPayload = {
        club: CLUB, updatedAt: 1767225600000,  // 2026-01-01 МСК-ish, точно новее файловой
        players: [{ number: 'RU1', fio: 'Серверный Игрок', hcpRaw: '9', hcpDate: '01.01.2026' }]
    };
    const filePeople = [{ number: 'RU2', fio: 'Файловый Игрок', hcpRaw: '11', hcpDate: '02.01.2027' }];
    // Файл свежее сервера → побеждает файл.
    const serve = {};
    serve['settings/rusgolf/clubs/' + KEY] = serverPayload;
    const s = makeSandbox({ serve: serve });
    s.win.PestovoAgrRegistries[KEY] = {
        people: filePeople, club: CLUB, updatedAt: '2027-06-01', history: [], key: KEY,
        file: 'js/clubs/' + KEY + '.js'
    };
    s.win.ClubBaseStore.sync(KEY).then(function (res) {
        check(res.source === 'file' && res.entry.people[0].number === 'RU2',
            'если файл новее сервера, показывается база из файла');
    });
    // Сервер свежее файла → побеждает сервер.
    const s2 = makeSandbox({ serve: serve });
    s2.win.PestovoAgrRegistries[KEY] = {
        people: filePeople, club: CLUB, updatedAt: '2026-01-01', history: [], key: KEY,
        file: 'js/clubs/' + KEY + '.js'
    };
    s2.win.ClubBaseStore.sync(KEY).then(function (res) {
        check(res.source === 'rtdb' && res.entry.people[0].number === 'RU1',
            'если сервер свежее файла, показывается база с сервера');
    });
}

/* ───── 6. Страница «Базы клубов»: строки, кнопки, права ───── */

function makePageSandbox(opts) {
    opts = opts || {};
    const captures = { refreshClicks: [] };
    const rows = {};

    function makeProgressStub() { return { innerHTML: '' }; }
    function rowStub(key) {
        if (!rows[key]) {
            const progress = makeProgressStub();
            rows[key] = {
                classList: { add() {}, remove() {} },
                querySelector: function (sel) { return sel === '.club-bases-progress' ? progress : null; },
                _progress: progress
            };
        }
        return rows[key];
    }

    const doc = {
        readyState: 'complete',
        _els: {},
        getElementById(id) {
            if (!this._els[id]) {
                this._els[id] = {
                    id, innerHTML: '', textContent: '', hidden: false, value: '',
                    style: {}, setAttribute() {}, addEventListener() {}, removeAttribute() {}
                };
            }
            return this._els[id];
        },
        querySelector: function (sel) {
            const m = /\.club-bases-row\[data-key="([^"]+)"\]/.exec(sel);
            return m ? rowStub(m[1]) : null;
        },
        querySelectorAll: function () { return []; },
        addEventListener() {}
    };

    const storage = opts.storage || {};
    const serve = opts.serve || {};
    const db = makeDb(serve);
    const win = {
        document: doc,
        console: { warn() {}, log() {}, error() {} },
        localStorage: {
            getItem: k => (k in storage ? storage[k] : null),
            setItem: (k, v) => { storage[k] = String(v); },
            removeItem: k => { delete storage[k]; }
        },
        sessionStorage: {
            getItem: () => null, setItem() {}, removeItem() {}
        },
        PestovoAgrRegistries: opts.registries || {},
        PestovoAgrRegistry: null,
        PestovoRusgolf: agrClient(),
        db: db,
        fetch: () => Promise.reject(new Error('offline')),
        toast: () => {},
        setTimeout: setTimeout,
        clearTimeout: clearTimeout,
        currentUserData: opts.userData === undefined ? { admin: true } : opts.userData
    };
    win.window = win;
    win.self = win;
    win.pestovoOnAction = () => {};

    const listEl = doc.getElementById('club-bases-list');
    listEl.querySelectorAll = function (sel) {
        if (sel !== '.club-bases-refresh') return [];
        // Достаём кнопки из только что записанного innerHTML.
        const keys = [];
        const re = /club-bases-refresh"[^>]*data-key="([^"]+)"/g;
        let m;
        while ((m = re.exec(listEl.innerHTML))) keys.push(m[1]);
        return keys.map(function (key) {
            return {
                disabled: false,
                getAttribute: function (name) { return name === 'data-key' ? key : null; },
                addEventListener(_ev, fn) { captures['click:' + key] = fn; }
            };
        });
    };

    vm.createContext(win);
    runScript(win, storeSrc, 'js/club-store.js');
    runScript(win, clubBaseSrc, 'js/admin-club-base.js');
    // Конвейер обновления подменяем ПОСЛЕ загрузки админ-модуля: он при своей
    // загрузке регистрирует настоящий rgClubRefreshBase. Странице он нужен
    // только в момент нажатия кнопки.
    win.rgClubRefreshBase = function (key) {
        captures.refreshClicks.push(key);
        return Promise.resolve({
            payload: { players: [{ number: 'RU1' }, { number: 'RU2' }], club: key },
            diff: null,
            club: 'Гольф-клуб «Завидово»'
        });
    };
    runScript(win, basesSrc, 'js/club-bases.js');
    return { win, doc, storage, captures, db };
}

{
    const storage = {};
    storage.pestovo_rg_clubs = JSON.stringify({ [KEY]: { key: KEY, club: CLUB, file: 'js/clubs/' + KEY + '.js', createdAt: 1 } });
    const registries = {
        pestovo: { people: [{}, {}, {}], club: 'Пестово', updatedAt: '2026-12-05', newestHcpDate: '31.10.2026', history: [] },
        [KEY]: { people: [{}, {}], club: CLUB, updatedAt: '2026-12-04', newestHcpDate: '04.12.2026', history: [], source: 'file' }
    };
    const page = makePageSandbox({ storage: storage, registries: registries, userData: { admin: true } });
    new Promise((resolve) => setTimeout(resolve, 150)).then(function () {
        const html = page.doc.getElementById('club-bases-list').innerHTML;
        check(/Пестово/.test(html) && new RegExp(CLUB).test(html),
            'список показывает и основной клуб, и созданный второй');
        check((html.match(/club-bases-refresh/g) || []).length >= 2,
            'у каждого клуба своя кнопка «Обновить»');
        check(/clubs\.html\?club=pestovo/.test(html) && new RegExp('clubs\\.html\\?club=' + KEY).test(html),
            'у каждого клуба своя ссылка на его страницу');
        check(/Игроков: 3/.test(html) && /Игроков: 2/.test(html),
            'у каждого клуба виден размер его базы');
        check(!/club-bases-refresh" hidden/.test(html),
            'администратор видит кнопки обновления');
        check(page.doc.getElementById('club-bases-create-all').hidden === false,
            'администратор видит кнопку «Создать и добавить все базы»');
        // Нажатие на кнопку второго клуба вызывает конвейер именно для него.
        const click = page.captures['click:' + KEY];
        check(typeof click === 'function', 'кнопка второго клуба имеет обработчик');
        if (click) {
            click();
            check(page.captures.refreshClicks.indexOf(KEY) !== -1,
                'нажатие обновляет именно этот клуб, а не активный');
        }
    });

    // Не-администратор: список виден, кнопок нет.
    const page2 = makePageSandbox({ storage: storage, registries: registries,
        userData: { admin: false, role: 'player' } });
    new Promise((resolve) => setTimeout(resolve, 150)).then(function () {
        const html2 = page2.doc.getElementById('club-bases-list').innerHTML;
        check(/Пестово/.test(html2), 'обычный игрок тоже видит список баз');
        check(/club-bases-refresh" hidden/.test(html2),
            'игроку кнопки обновления не показываются');
        check(page2.doc.getElementById('club-bases-admin-note').hidden === false,
            'игроку видна пометка про права администратора');
        check(page2.doc.getElementById('club-bases-create-all').hidden === true,
            'игроку кнопка «Создать и добавить все базы» не показывается');
    });
}

/* ───── 7. «Создать и добавить все базы»: батч по всему каталогу АГР ───── */
{
    const storage = {};
    const s = makeSandbox({ storage: storage });
    const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/agr-clubs.json'), 'utf8')).clubs;
    s.win.rgClubEnsureAllBases({}).then(function (summary) {
        check(summary.total === catalog.length,
            'батч охватывает весь каталог АГР: ' + summary.total + ' клубов');
        check(summary.created.length === summary.total - 1,
            'созданы все отсутствующие клубы (Пестово — уже есть): ' + summary.created.length);
        const local = JSON.parse(storage.pestovo_rg_clubs || '{}');
        const akBars = Object.keys(local).filter(k => /Ак Барс/.test(local[k].club || ''));
        check(akBars.length === 1 && local[akBars[0]].file === 'js/clubs/' + akBars[0] + '.js',
            'клуб «Ак Барс» заведён с транслит-ключом и файлом js/clubs/<key>.js');
        check(!Object.keys(local).some(k => k === 'pestovo'),
            'основной клуб дубликатом не заводится');
        check(summary.updated.length === summary.total,
            'обновлены базы всех ' + summary.total + ' клубов');
        check(summary.failed.length === 0,
            'при ответе АГР все базы обновились без ошибок');
        const refreshed = new Set(s.db.writes
            .filter(w => w.method === 'update' && /^settings\/rusgolf\/clubs\/[^/]+$/.test(w.path))
            .map(w => w.path.split('/').pop()));
        check(refreshed.size === summary.total,
            'каждый клуб получил свою ветку settings/rusgolf/clubs/<key>');
        check(refreshed.has('pestovo'), 'база Пестово тоже обновилась батчем');
        // Повторный запуск ничего не создаёт заново.
        return s.win.rgClubEnsureAllBases({}).then(function (second) {
            check(second.created.length === 0, 'повторный батч не создаёт клубы заново');
            check(second.failed.length === 0, 'повторный батч тоже без ошибок');
        });
    }).catch(function (err) {
        check(false, 'батч не упал: ' + (err && err.message));
    });
}

// Даём промисам завершиться, прежде чем выносить вердикт.
setTimeout(() => {
    console.log('\n' + (failures ? 'FAIL' : 'OK') + ': ' + (checks - failures) + '/' + checks);
    if (failures) process.exit(1);
}, 1500);
