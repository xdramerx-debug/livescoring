// Автотесты: автоматическое обновление гандикапа видно в профиле игрока.
//
// Задача клуба (2026-12-13): ночная сборка обновляет базу клуба (js/agr-registry.js,
// workflow agr-club-registry.yml), но профиль игрока об этом молчал — в шапке
// было «HCP 12,4 · обновлён 05.09.26», даже когда в базе уже 12,1. Нужно,
// чтобы игрок видел и сам факт изменения («12,4 → 12,1»), и что обновилось
// автоматически.
//
// Проверяется:
//  — pestovoHcpUpdateFields: hcpPrev/hcpPrevAt/hcpAuto только при реальном
//    изменении значения; повторная запись того же значения их не трогает;
//  — getHcpChangeInfo: направление (вниз = лучше), дата, признак «авто»;
//  — buildHcpChangeHtml: текст «Гандикап обновлён автоматически», 12,4 → 12,1,
//    классы оформления (лучше/хуже), пустая строка без изменения;
//  — pestovoFindRegistryPerson: по номеру карты, по ФИО (единственное
//    совпадение), отказ при неоднозначности;
//  — pestovoAutoSyncHcp: свой профиль обновляется из базы, пишутся users и
//    usersPublic, в hcpLog попадает запись с источником rusgolf-auto,
//    currentUserData обновляется, повторный вызов не пишет второй раз;
//  — база не откатывает профиль к более старой дате HI; гостя не трогаем;
//  — профиль (js/player-page.js) рисует заметку, player.html грузит базу клуба.
//
// Запуск: node tools/test-hcp-auto-profile.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
let failures = 0;
function check(cond, label) {
    if (!cond) { failures++; console.error('FAIL', label); }
    else console.log('ok  -', label);
}
function eq(a, b, label) {
    check(JSON.stringify(a) === JSON.stringify(b), label + ' (получено: ' + JSON.stringify(a) + ')');
}

function makeLocalStorage() {
    const store = {};
    return {
        getItem: k => (k in store ? store[k] : null),
        setItem: (k, v) => { store[k] = String(v); },
        removeItem: k => { delete store[k]; },
        clear: () => { Object.keys(store).forEach(k => delete store[k]); },
        key: i => Object.keys(store)[i] || null,
        get length() { return Object.keys(store).length; }
    };
}

// Фейковая БД: дерево + update/set/push/once.
function makeDb(root) {
    function getAt(p) {
        if (!p) return root;
        let cur = root;
        for (const seg of p.split('/')) {
            if (cur == null || typeof cur !== 'object') return undefined;
            cur = cur[seg];
        }
        return cur;
    }
    function setAt(p, v) {
        const segs = p.split('/').filter(Boolean);
        const last = segs.pop();
        let cur = root;
        for (const seg of segs) {
            if (cur[seg] == null || typeof cur[seg] !== 'object') cur[seg] = {};
            cur = cur[seg];
        }
        if (v === null) delete cur[last]; else cur[last] = v;
    }
    let pushSeq = 0;
    function snap(node) {
        return {
            val: () => (node === undefined ? null : node),
            exists: () => node !== undefined && node !== null,
            child: k => snap(node && typeof node === 'object' ? node[k] : undefined)
        };
    }
    function ref(p) {
        p = p || '';
        const writes = [];
        const api = {
            writes,
            once: () => Promise.resolve(snap(getAt(p))),
            set: v => { writes.push({ path: p, value: v }); setAt(p, v); return Promise.resolve(); },
            update: m => {
                writes.push({ path: p, value: m });
                Object.keys(m).forEach(k => {
                    const full = (p ? p + '/' : '') + k;
                    if (m[k] === null) setAt(full, null);
                    else setAt(full, m[k]);
                });
                return Promise.resolve();
            },
            push: v => {
                const key = '-Ptest' + (++pushSeq);
                writes.push({ path: p, value: v });
                if (v !== undefined) setAt(p + '/' + key, v);
                return { key, then: cb => Promise.resolve({ key }).then(cb) };
            },
            child: sub => ref(p ? p + '/' + sub : sub),
            on: () => {}, off: () => {}
        };
        return api;
    }
    return { ref, tree: root };
}

function mkEl() {
    return {
        style: { setProperty() {}, getPropertyValue: () => '' }, value: '', textContent: '', innerHTML: '',
        dataset: {}, children: [],
        classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
        setAttribute() {}, getAttribute() { return null; }, removeAttribute() {},
        appendChild() {}, removeChild() {}, addEventListener() {}, removeEventListener() {},
        querySelector() { return null; }, querySelectorAll() { return []; },
        focus() {}, blur() {}, click() {}, append() {}
    };
}

function makeSandbox(extra) {
    const tree = {};
    const db = makeDb(tree);
    const sandbox = Object.assign({
        console, Promise, setTimeout, clearTimeout, setInterval, clearInterval,
        URLSearchParams, encodeURIComponent, decodeURIComponent, Math, Date, JSON,
        localStorage: makeLocalStorage(),
        sessionStorage: makeLocalStorage(),
        navigator: { language: 'ru-RU', userAgent: 'node-test' },
        fetch: undefined,
        currentLang: 'ru',
        currentUser: null,
        currentUserData: null,
        __toasts: [],
        toast: (message, kind) => { sandbox.__toasts.push({ message, kind }); },
        document: {
            readyState: 'complete',
            addEventListener: () => {}, removeEventListener: () => {},
            getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
            createElement: mkEl,
            documentElement: Object.assign(mkEl(), { lang: 'ru' }),
            body: mkEl()
        }
    }, extra || {});
    sandbox.db = db;
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    for (const file of ['course-config.js', 'format.js', 'dom.js', 'i18n.js', 'official-alerts.js', 'utils.js']) {
        vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', file), 'utf8'), sandbox, { filename: file });
    }
    // dom.js объявляет настоящий toast (он лезет в DOM) — для теста подменяем
    // его после загрузки модулей, чтобы поймать сообщение игроку.
    sandbox.toast = (message, kind) => { sandbox.__toasts.push({ message, kind }); };
    return { sandbox, db };
}

// ── 1. pestovoHcpUpdateFields ─────────────────────────────────────────────
(function () {
    const { sandbox } = makeSandbox();
    const changed = sandbox.pestovoHcpUpdateFields({ handicap: 12.4 }, 12.1, { source: 'rusgolf', auto: true, at: 1000 });
    eq(changed.handicap, 12.1, 'новое значение пишется в handicap');
    eq(changed.hcpPrev, 12.4, 'предыдущее значение сохраняется в hcpPrev');
    eq(changed.hcpPrevAt, 1000, 'время изменения сохраняется в hcpPrevAt');
    eq(changed.hcpAuto, true, 'автоматическое обновление помечается hcpAuto');
    eq(changed.hcpSource, 'rusgolf', 'источник записывается');

    const same = sandbox.pestovoHcpUpdateFields({ handicap: 12.1, hcpPrev: 12.4, hcpPrevAt: 900 }, 12.1, { source: 'rusgolf', auto: true, at: 2000 });
    eq(same.handicap, 12.1, 'то же значение: handicap обновляется');
    eq(same.hcpPrev, undefined, 'то же значение не перезаписывает hcpPrev');
    eq(same.hcpPrevAt, undefined, 'то же значение не перезаписывает hcpPrevAt');
    eq(same.handicap !== undefined && same.hcpSource === 'rusgolf', true, 'источник пишется и без изменения');

    const first = sandbox.pestovoHcpUpdateFields({}, 18.2, { source: 'excel', at: 5 });
    eq(first.hcprev, undefined, 'нет поля-опечатки hcprev');
    eq(first.hcpPrev, undefined, 'первое значение (до него ничего не было) — без hcpPrev');
    eq(first.hcpAuto, undefined, 'без изменения hcpAuto не пишется');

    const manual = sandbox.pestovoHcpUpdateFields({ handicap: 10 }, 9.5, { source: 'manual', at: 7 });
    eq(manual.hcpAuto, false, 'ручное обновление помечается hcpAuto=false');
})();

// ── 2. getHcpChangeInfo / buildHcpChangeHtml ──────────────────────────────
(function () {
    const { sandbox } = makeSandbox();
    const info = sandbox.getHcpChangeInfo({ handicap: 12.1, hcpPrev: 12.4, hcpPrevAt: Date.UTC(2026, 11, 13), hcpAuto: true, hcpSource: 'rusgolf' });
    check(info.ok === true, 'изменение распознано');
    eq(info.from, 12.4, 'from — прежнее значение');
    eq(info.to, 12.1, 'to — новое значение');
    eq(info.improved, true, 'понижение гандикапа = улучшение');
    eq(info.auto, true, 'признак автоматического обновления');
    check(/(\d{2}\.\d{2}\.\d{4}|\d{1,2}\s+[а-я]+\.?\s+\d{4})/i.test(info.dateStr), 'дата изменения читаемая: ' + info.dateStr);

    eq(sandbox.getHcpChangeInfo({ handicap: 12.1, hcpPrev: 12.1 }).ok, false, 'равные значения — не изменение');
    eq(sandbox.getHcpChangeInfo({ handicap: 12.1 }).ok, false, 'без hcpPrev изменения нет');
    eq(sandbox.getHcpChangeInfo({ handicap: 12.1, hcpPrev: '12,4' }).ok, false, 'нечисловое hcpPrev игнорируется');

    const worse = sandbox.getHcpChangeInfo({ handicap: 14, hcpPrev: 12.4, hcpAuto: false });
    eq(worse.improved, false, 'рост гандикапа — не улучшение');

    const html = sandbox.buildHcpChangeHtml({ handicap: 12.1, hcpPrev: 12.4, hcpPrevAt: Date.UTC(2026, 11, 13), hcpAuto: true, hcpSource: 'rusgolf' });
    check(html.indexOf('Гандикап обновлён автоматически') !== -1, 'заметка говорит «обновлён автоматически»');
    check(html.indexOf('12.4') !== -1 && html.indexOf('12.1') !== -1, 'в заметке есть старое и новое значение');
    check(html.indexOf('hcp-change-note') !== -1, 'у заметки есть класс оформления');
    check(html.indexOf('hcp-change-note--better') !== -1, 'понижение — зелёный вариант');
    check(html.indexOf('fa-arrow-down') !== -1, 'понижение — стрелка вниз');
    check(html.indexOf('ночная база клуба') !== -1, 'указан источник автоматического обновления');

    const manualHtml = sandbox.buildHcpChangeHtml({ handicap: 14, hcpPrev: 12.4, hcpAuto: false, hcpSource: 'manual' });
    check(manualHtml.indexOf('Гандикап обновлён<') !== -1 || manualHtml.indexOf('Гандикап обновлён') !== -1, 'ручное обновление — без слова «автоматически»');
    check(manualHtml.indexOf('автоматически') === -1, 'ручное обновление не называет себя автоматическим');
    check(manualHtml.indexOf('hcp-change-note--worse') !== -1, 'рост — золотой вариант');

    eq(sandbox.buildHcpChangeHtml({ handicap: 12.1 }), '', 'без изменения заметки нет');

    sandbox.currentLang = 'en';
    const enHtml = sandbox.buildHcpChangeHtml({ handicap: 12.1, hcpPrev: 12.4, hcpAuto: true });
    check(enHtml.indexOf('Handicap updated automatically') !== -1, 'английский текст заметки');
    sandbox.currentLang = 'ru';
})();

// ── 3. Разбор базы: номер, HI, дата, поиск человека ───────────────────────
(function () {
    const { sandbox } = makeSandbox();
    eq(sandbox.pestovoRgNumber(' ru 012726 '), 'RU012726', 'номер карты нормализуется');
    eq(sandbox.pestovoRgHcpValue('12,4'), 12.4, 'HI «12,4» → 12.4');
    eq(sandbox.pestovoRgHcpValue('+2,2'), 2.2, 'HI «+2,2» → 2.2');
    eq(Number.isNaN(sandbox.pestovoRgHcpValue('-')), true, 'HI «-» — значения нет');
    eq(Number.isNaN(sandbox.pestovoRgHcpValue(null)), true, 'пустой HI — значения нет');
    eq(sandbox.pestovoHcpDateMs('11.12.2026'), Date.UTC(2026, 11, 11, 12), 'дата АГР «11.12.2026» разбирается');
    eq(sandbox.pestovoHcpDateMs('2026-12-11'), Date.UTC(2026, 11, 11, 12), 'дата ISO разбирается');
    eq(sandbox.pestovoHcpDateMs(''), 0, 'пустая дата — 0');

    const people = [
        { number: 'RU012726', fio: 'Анохина Анна Сергеевна', hcpRaw: '52,7', hcpDate: '11.12.2026' },
        { number: 'RU003582', fio: 'Андреянов Алексей Андреевич', hcpRaw: '4,1', hcpDate: '07.03.2026' },
        { number: 'RU004731', fio: 'Белозеров Анатолий Витальевич', hcpRaw: '27,5', hcpDate: '23.09.2026' }
    ];
    const byNumber = sandbox.pestovoFindRegistryPerson({ rusgolfNumber: 'ru003582', name: 'Кто-то Другой' }, people);
    eq(byNumber && byNumber.number, 'RU003582', 'человек находится по номеру карты АГР');

    const byName = sandbox.pestovoFindRegistryPerson({ name: 'Анохина Анна' }, people);
    eq(byName && byName.number, 'RU012726', 'человек находится по ФИО (порядок слов не важен)');

    const amb = [
        { number: 'RU1', fio: 'Иванов Иван Иванович', hcpRaw: '10' },
        { number: 'RU2', fio: 'Иванов Иван Петрович', hcpRaw: '20' }
    ];
    eq(sandbox.pestovoFindRegistryPerson({ name: 'Иванов Иван' }, amb), null, 'неоднозначное ФИО — не угадываем');
    eq(sandbox.pestovoFindRegistryPerson({ name: 'Петров Пётр' }, people), null, 'чужого человека не находим');
})();

// ── 4. pestovoAutoSyncHcp: обновление своего профиля ──────────────────────
(async function run() {
    const person = { number: 'RU012726', fio: 'Анохина Анна Сергеевна', hcpRaw: '52,7', hcpDate: '11.12.2026' };
    const { sandbox, db } = makeSandbox();
    sandbox.currentUser = { uid: 'user-1' };
    sandbox.currentUserData = {
        name: 'Анохина Анна Сергеевна', handicap: 53.1, hcpUpdatedAt: Date.UTC(2026, 8, 5),
        hcpSource: 'rusgolf', rusgolfNumber: 'RU012726', rusgolfHcpDate: '05.09.2026'
    };
    sandbox.PestovoAgrRegistries = { pestovo: { key: 'pestovo', people: [person], club: 'Пестово' } };
    sandbox.PestovoAgrRegistry = sandbox.PestovoAgrRegistries.pestovo;
    db.tree.users = { 'user-1': Object.assign({}, sandbox.currentUserData) };
    db.tree.usersPublic = { 'user-1': { name: 'Анохина Анна Сергеевна', handicap: 53.1 } };

    let logged = null;
    sandbox.pestovoLogHcpChange = entry => { logged = entry; return Promise.resolve(true); };

    const res = await sandbox.pestovoAutoSyncHcp({ baseSync: false });
    eq(res.applied, true, 'профиль обновлён из базы');
    eq(res.from, 53.1, 'прежнее значение в результате');
    eq(res.to, 52.7, 'новое значение в результате');

    const usersUpdate = db.tree.users['user-1'];
    eq(usersUpdate.handicap, 52.7, 'users/<uid>.handicap обновлён');
    eq(usersUpdate.hcpPrev, 53.1, 'users/<uid>.hcpPrev — прежнее значение');
    eq(usersUpdate.hcpAuto, true, 'users/<uid>.hcpAuto — обновление автоматическое');
    eq(usersUpdate.hcpSource, 'rusgolf', 'users/<uid>.hcpSource = rusgolf');
    eq(usersUpdate.rusgolfNumber, 'RU012726', 'номер карты АГР сохранён');
    eq(usersUpdate.rusgolfHcpDate, '11.12.2026', 'дата HI из базы сохранена');
    check(usersUpdate.hcpPrevAt > 0, 'users/<uid>.hcpPrevAt заполнен');

    const pub = db.tree.usersPublic['user-1'];
    eq(pub.handicap, 52.7, 'usersPublic/<uid>.handicap обновлён (профиль видит гостям)');
    eq(pub.hcpPrev, 53.1, 'usersPublic/<uid>.hcpPrev записан');

    check(logged && logged.source === 'rusgolf-auto', 'в журнал пишется источник rusgolf-auto');
    eq(logged && logged.oldHcp, 53.1, 'в журнале старое значение');
    eq(logged && logged.newHcp, 52.7, 'в журнале новое значение');
    eq(sandbox.currentUserData.handicap, 52.7, 'currentUserData обновлён в памяти');
    check(sandbox.__toasts.some(t => String(t.message).indexOf('Гандикап обновлён автоматически') !== -1), 'игроку показан тост об автоматическом обновлении');

    const again = await sandbox.pestovoAutoSyncHcp({ baseSync: false });
    eq(again.applied, false, 'повторный вызов не пишет второй раз');
    eq(db.tree.users['user-1'].handicap, 52.7, 'значение после повтора прежнее');

    // ── 4b. Тот же HI — профиль не трогаем, но запоминаем номер карты ─────
    const second = makeSandbox();
    second.sandbox.currentUser = { uid: 'user-2' };
    second.sandbox.currentUserData = { name: 'Анохина Анна Сергеевна', handicap: 52.7, hcpUpdatedAt: Date.now() };
    second.sandbox.PestovoAgrRegistries = { pestovo: { key: 'pestovo', people: [person] } };
    second.db.tree.users = { 'user-2': { name: 'Анохина Анна Сергеевна', handicap: 52.7 } };
    second.db.tree.usersPublic = { 'user-2': { name: 'Анохина Анна Сергеевна', handicap: 52.7 } };
    const sameRes = await second.sandbox.pestovoAutoSyncHcp({ baseSync: false });
    eq(sameRes.applied, false, 'тот же HI — значение не переписывается');
    eq(second.db.tree.users['user-2'].handicap, 52.7, 'значение осталось прежним');
    eq(second.db.tree.users['user-2'].hcpPrev, undefined, 'ложного изменения («52,7 → 52,7») нет');
    eq(second.db.tree.users['user-2'].rusgolfNumber, 'RU012726', 'номер карты дописан для будущих обновлений');

    // ── 4c. Профиль свежее базы — не откатываем ──────────────────────────
    const third = makeSandbox();
    third.sandbox.currentUser = { uid: 'user-3' };
    third.sandbox.currentUserData = {
        name: 'Анохина Анна Сергеевна', handicap: 52.7, hcpSource: 'manual',
        rusgolfNumber: 'RU012726', rusgolfHcpDate: '20.12.2026'
    };
    third.sandbox.PestovoAgrRegistries = { pestovo: { key: 'pestovo', people: [person] } };
    third.db.tree.users = { 'user-3': { name: 'Анохина Анна Сергеевна', handicap: 52.7 } };
    const older = await third.sandbox.pestovoAutoSyncHcp({ baseSync: false });
    eq(older.applied, false, 'база старее профиля — не применяем');
    eq(third.db.tree.users['user-3'].handicap, 52.7, 'значение не изменилось');

    // ── 4d. Гость и чужой профиль ────────────────────────────────────────
    const guest = makeSandbox();
    guest.sandbox.currentUser = { uid: 'guest_1' };
    guest.sandbox.currentUserData = { name: 'Гость', handicap: 20, isGuest: true };
    guest.sandbox.PestovoAgrRegistries = { pestovo: { key: 'pestovo', people: [person] } };
    guest.db.tree.users = { guest_1: { name: 'Гость', handicap: 20, isGuest: true } };
    const guestRes = await guest.sandbox.pestovoAutoSyncHcp({ baseSync: false });
    eq(guestRes.applied, false, 'гостя не обновляем');
    eq(guest.db.tree.users['guest_1'].handicap, 20, 'гандикап гостя не тронут');

    const anon = makeSandbox();
    anon.sandbox.PestovoAgrRegistries = { pestovo: { key: 'pestovo', people: [person] } };
    const anonRes = await anon.sandbox.pestovoAutoSyncHcp({ baseSync: false });
    eq(anonRes.applied, false, 'без авторизации ничего не пишем');
    eq(anonRes.reason, 'no-auth', 'причина отказа — no-auth');

    // ── 4e. Без базы клуба сеть не дёргаем ───────────────────────────────
    const noBase = makeSandbox();
    noBase.sandbox.currentUser = { uid: 'user-4' };
    noBase.sandbox.currentUserData = { name: 'Иванов Иван', handicap: 10 };
    const noBaseRes = await noBase.sandbox.pestovoAutoSyncHcp({ baseSync: false });
    eq(noBaseRes.applied, false, 'без загруженной базы обновления нет');
    eq(noBaseRes.reason, 'no-base', 'причина отказа — no-base');
})();

// ── 5. Профиль показывает изменение, страница грузит базу ─────────────────
(function () {
    const playerPage = fs.readFileSync(path.join(ROOT, 'js/player-page.js'), 'utf8');
    check(/buildHcpChangeHtml\(u\)/.test(playerPage), 'страница профиля рисует заметку об изменении гандикапа');
    check(/pestovoAutoSyncHcp\(/.test(playerPage), 'профиль подтягивает свежий гандикап сам (свой профиль)');
    check(/meId === String\(playerId\)/.test(playerPage), 'синхронизация только для своего профиля');

    const html = fs.readFileSync(path.join(ROOT, 'player.html'), 'utf8');
    check(/js\/agr-registry\.js/.test(html), 'player.html грузит базу клуба');
    check(/js\/club-store\.js/.test(html), 'player.html умеет брать самую свежую базу');

    const css = fs.readFileSync(path.join(ROOT, 'css/pr164-adapter.css'), 'utf8');
    check(/\.hcp-change-note\s*\{/.test(css), 'стиль заметки об изменении гандикапа на месте');

    const utils = fs.readFileSync(path.join(ROOT, 'js/utils.js'), 'utf8');
    check(/function pestovoHcpUpdateFields/.test(utils), 'общий помощник записи изменения живёт в utils.js');
    const setup = fs.readFileSync(path.join(ROOT, 'js/round-setup.js'), 'utf8');
    check(/pestovoHcpUpdateFields\(prevData, hcp/.test(setup), 'кнопка «Обновить гандикап из АГР» тоже пишет hcpPrev');
    const adminPlayers = fs.readFileSync(path.join(ROOT, 'js/admin-players.js'), 'utf8');
    check(/'hcpPrev', 'hcpPrevAt', 'hcpAuto'/.test(adminPlayers), 'публичный профиль зеркалит поля изменения');
})();

// Итог: async-часть выше выполняется параллельно, поэтому даём ей завершиться.
setTimeout(function () {
    if (failures) {
        console.error('\nПровалено проверок: ' + failures);
        process.exit(1);
    }
    console.log('\nВсе проверки пройдены.');
}, 400);
