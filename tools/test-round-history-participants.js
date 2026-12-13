// Автотесты: история раунда пишется КАЖДОМУ участнику, а не только создателю.
//
// Регрессия бага: групповой раунд на двоих попадал в профиль только у того,
// кто его создал. Причина — карточку второго игрока вёл маркер: за него счёт
// вводил первый игрок со своего устройства (js/live.js, saveHoleScores), и
// значения легли в карточку самого игрока как p.markerScores[markedBy][hole],
// а собственных счётов (p.scores) у него нет. История (saveHistory) и профиль
// (player.html → loadPlayerHistoryFromRounds) считали статистику ТОЛЬКО по
// p.scores: у второго игрока gross = 0, запись истории не создавалась, раунд
// отбрасывался по «нет счёта». Раунд при этом автозакрывался на следующий
// день — и оставался ровно у создателя.
//
// Проверяется:
//  — pestovoPlayerRoundScores берёт свои счёта, а при их отсутствии — счёта
//    маркера (в том числе забор с лунки «X»);
//  — pestovoRoundPlayerStats считает статистику по фактической карточке;
//  — saveHistory пишет запись истории всем участникам группы;
//  — savePlayerRoundHistory (путь «сдал карточку») тоже видит счёта маркера;
//  — участник без счётов и без маркера в историю не попадает (фантомных
//    раундов нет);
//  — roundHistoryEntry сохраняет в записи счёта по лункам;
//  — профиль и списки читают счёта через общий помощник (исходники).
//
// Запуск: node tools/test-round-history-participants.js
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
function eq(a, b, label) { check(JSON.stringify(a) === JSON.stringify(b), label + ' (получено: ' + JSON.stringify(a) + ')'); }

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

// Фейковая БД: дерево + push/transaction/запросы (как в test-history-dedupe).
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
        const isEmptyObj = node && typeof node === 'object' && !Array.isArray(node) && Object.keys(node).length === 0;
        return {
            val: () => (node === undefined ? null : node),
            exists: () => node !== undefined && node !== null && !isEmptyObj,
            numChildren: () => (node && typeof node === 'object' ? Object.keys(node).length : 0),
            child: k => snap(node && typeof node === 'object' ? node[k] : undefined)
        };
    }
    function querySnap(node, qChild, qValue) {
        if (qChild == null) return snap(node);
        const filtered = {};
        if (node && typeof node === 'object') {
            Object.keys(node).forEach(k => {
                const v = node[k];
                if (v && typeof v === 'object' && v[qChild] === qValue) filtered[k] = v;
            });
        }
        return snap(filtered);
    }
    function ref(p) {
        p = p || '';
        let qChild = null, qValue = null;
        const api = {
            once: () => Promise.resolve(querySnap(getAt(p), qChild, qValue)),
            set: v => { setAt(p, v); return Promise.resolve(); },
            update: m => {
                Object.keys(m).forEach(k => setAt((p ? p + '/' : '') + k, m[k]));
                return Promise.resolve();
            },
            remove: () => { setAt(p, null); return Promise.resolve(); },
            push: v => {
                const key = '-Ptest' + (++pushSeq);
                if (v !== undefined) setAt(p + '/' + key, v);
                return { key, then: cb => Promise.resolve({ key }).then(cb) };
            },
            transaction: fn => {
                const cur = getAt(p);
                const before = cur === undefined ? null : JSON.parse(JSON.stringify(cur));
                let next;
                try { next = fn(before); } catch (e) { next = undefined; }
                if (next === undefined) return Promise.resolve({ committed: false, snapshot: snap(before) });
                setAt(p, JSON.parse(JSON.stringify(next)));
                return Promise.resolve({ committed: true, snapshot: snap(next) });
            },
            on: () => {}, off: () => {},
            child: sub => ref(p ? p + '/' + sub : sub),
            orderByChild(c) { qChild = c; return api; },
            orderByKey() { return api; },
            equalTo(v) { qValue = v; return api; },
            limitToFirst() { return api; },
            limitToLast() { return api; }
        };
        return api;
    }
    return { ref };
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

const sandbox = {
    console, Promise, setTimeout, clearTimeout, setInterval, clearInterval,
    URLSearchParams, encodeURIComponent, decodeURIComponent, Math, Date, JSON,
    localStorage: makeLocalStorage(),
    sessionStorage: makeLocalStorage(),
    navigator: { language: 'ru-RU', userAgent: 'node-test' },
    fetch: undefined,
    currentLang: 'ru',
    currentUser: null,
    currentUserData: null,
    document: {
        readyState: 'complete',
        addEventListener: () => {}, removeEventListener: () => {},
        getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
        createElement: mkEl,
        documentElement: Object.assign(mkEl(), { lang: 'ru' }),
        body: mkEl()
    }
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
for (const file of ['course-config.js', 'format.js', 'dom.js', 'i18n.js', 'official-alerts.js', 'utils.js']) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', file), 'utf8'), sandbox, { filename: file });
}

// ── Фикстура: групповой раунд на двоих ────────────────────────────────────
// Создатель (uid_creator) вёл счёт со своего устройства: за себя — в p.scores,
// за партнёра — в p.markerScores. У партнёра (uid_other) своих счётов нет:
// своё устройство он не открывал. Маркеры по кругу: у каждого markedBy = другой.
function ownScores(parDelta) {
    const s = {};
    for (let h = 1; h <= 18; h++) s[h] = 4 + parDelta;   // стабильная «ровная» игра
    return s;
}
function makeRound() {
    const creatorOwn = ownScores(1);        
    const markerForOther = {};
    for (let h = 1; h <= 18; h++) markerForOther[h] = 5;   // маркер ввёл партнёру 5 на лунку
    const markerForCreator = {};
    for (let h = 1; h <= 18; h++) markerForCreator[h] = creatorOwn[h];
    return {
        mode: 'group',
        format: 'Stroke Play',
        holeRange: '1-18',
        startHole: 1,
        status: 'completed',
        autoCompleted: true,
        completedAt: 1000,
        createdBy: 'uid_creator',
        creatorPlayerId: 'uid_creator',
        participantsList: ['uid_creator', 'uid_other'],
        players: {
            uid_creator: {
                name: 'Создатель', exactHcp: 12, fieldHcp: 12, tee: 'wh', gender: 'men',
                markedBy: 'uid_other',
                scores: creatorOwn,
                markerScores: markerForCreator
            },
            uid_other: {
                name: 'Второй игрок', exactHcp: 18, fieldHcp: 18, tee: 'wh', gender: 'men',
                markedBy: 'uid_creator',
                scores: {},
                markerScores: { uid_creator: markerForOther }
            }
        }
    };
}

const rd = makeRound();

// ── 1. Счёта игрока: свои + добор от маркера ─────────────────────────────
const ownOfOther = sandbox.pestovoPlayerRoundScores(rd, 'uid_other');
eq(Object.keys(ownOfOther).length, 18, 'счёта: у второго игрока карточка собрана из счётов маркера (18 лунок)');
eq(parseInt(ownOfOther[1], 10), 5, 'счёта: значение маркера на 1-й лунке');
eq(Object.keys(sandbox.pestovoPlayerRoundScores(rd, 'uid_creator')).length, 18, 'счёта: у создателя свои 18 лунок');

const statsOther = sandbox.pestovoRoundPlayerStats(rd, 'uid_other');
eq(statsOther.stats.gross, 90, 'статистика: gross второго игрока считается по карточке маркера');
eq(statsOther.stats.holesPlayed, 18, 'статистика: у второго игрока 18 сыгранных лунок');
check(statsOther.stats.stablefordField > 0, 'статистика: Stableford второго игрока не нулевой');

const statsCreator = sandbox.pestovoRoundPlayerStats(rd, 'uid_creator');
eq(statsCreator.stats.gross, 90, 'статистика: у создателя gross по своим счётам');

// Свои счёта приоритетнее: маркер не «перебивает» введённое игроком сам.
const mixed = makeRound();
mixed.players.uid_other.scores = { 1: 4, 2: 6 };
mixed.players.uid_other.markerScores = { uid_creator: { 1: 9, 2: 9, 3: 7 } };
const mixedScores = sandbox.pestovoPlayerRoundScores(mixed, 'uid_other');
eq(parseInt(mixedScores[1], 10), 4, 'счёта: свой счёт игрока важнее счёта маркера');
eq(parseInt(mixedScores[2], 10), 6, 'счёта: свой счёт на 2-й лунке сохранён');
eq(parseInt(mixedScores[3], 10), 7, 'счёта: недостающую лунку добираем у маркера');

// Забор с лунки («X») — сыгранная лунка, в gross не идёт.
const pickup = makeRound();
pickup.players.uid_other.scores = { 1: 'X', 2: 5 };
pickup.players.uid_other.markerScores = {};
pickup.players.uid_other.markedBy = 'uid_creator';
const pickupScores = sandbox.pestovoPlayerRoundScores(pickup, 'uid_other');
eq(pickupScores[1], 'X', 'счёта: забор с лунки сохраняется как есть');
eq(sandbox.pestovoRoundPlayerStats(pickup, 'uid_other').stats.pickups, 1, 'статистика: забор посчитан как pickup');

// ── 2. saveHistory пишет историю ВСЕМ участникам группы ──────────────────
async function main() {
    const state = {};
    sandbox.db = makeDb(state);

    await sandbox.saveHistory('round-group-1', makeRound());
    await new Promise(r => setTimeout(r, 10));

    const creatorHist = state.users && state.users.uid_creator && state.users.uid_creator.history;
    const otherHist = state.users && state.users.uid_other && state.users.uid_other.history;
    check(!!creatorHist && Object.keys(creatorHist).length === 1, 'история: запись создателю раунда');
    check(!!otherHist && Object.keys(otherHist).length === 1, 'история: запись ВТОРОМУ участнику раунда');

    const creatorEntry = Object.values(creatorHist || {})[0] || {};
    const otherEntry = Object.values(otherHist || {})[0] || {};
    eq(creatorEntry.roundId, 'round-group-1', 'история: у создателя тот же roundId');
    eq(otherEntry.roundId, 'round-group-1', 'история: у второго участника тот же roundId');
    eq(otherEntry.gross, 90, 'история: gross второго участника по карточке маркера');
    eq(Object.keys(otherEntry.scores || {}).length, 18, 'история: в записи лежат счёта по лункам');
    eq(state.users.uid_other.roundsPlayed, 1, 'история: счётчик раундов второго участника увеличен');
    eq(state.usersPublic.uid_other.roundsPlayed, 1, 'история: зеркало usersPublic тоже обновлено');

    // ── 3. Путь «сдал карточку»: savePlayerRoundHistory с нулевой статистикой ──
    const state2 = {};
    sandbox.db = makeDb(state2);
    const rd2 = makeRound();
    // Как в js/live.js: статистика посчитана по «своим» счётам участника (их нет).
    const emptyStats = sandbox.calcRoundStats(rd2.players.uid_other.scores, 18, 18, sandbox.getRoundOrder(rd2));
    eq(emptyStats.gross, 0, 'подготовка: у второго игрока своих счётов нет — статистика нулевая');
    await sandbox.savePlayerRoundHistory('uid_other', 'round-group-2', rd2, rd2.players.uid_other, emptyStats);
    await new Promise(r => setTimeout(r, 10));
    const hist2 = state2.users && state2.users.uid_other && state2.users.uid_other.history;
    check(!!hist2 && Object.keys(hist2).length === 1, 'сдача карточки: запись истории создана по счётам маркера');

    // ── 4. Участник без счётов не получает фантомного раунда ──────────────
    const state3 = {};
    sandbox.db = makeDb(state3);
    const rd3 = makeRound();
    rd3.players.uid_third = { name: 'Не играл', exactHcp: 20, fieldHcp: 20, scores: {}, markedBy: 'uid_creator' };
    delete rd3.players.uid_other;
    await sandbox.saveHistory('round-group-3', rd3);
    await new Promise(r => setTimeout(r, 10));
    check(!!(state3.users && state3.users.uid_creator), 'пустой участник: создатель записан');
    check(!(state3.users && state3.users.uid_third), 'пустой участник: без счётов записи нет');

    // ── 5. roundHistoryEntry сохраняет переданные счёта ───────────────────
    const entry = sandbox.roundHistoryEntry('rid-x', makeRound(), rd.players.uid_other,
        statsOther.stats, ownOfOther);
    eq(Object.keys(entry.scores || {}).length, 18, 'запись истории: счёта берутся из фактической карточки');
    eq(entry.gross, 90, 'запись истории: gross в записи');

    // ── 6. Исходники: профиль и списки используют общий помощник ──────────
    const pageSrc = fs.readFileSync(path.join(ROOT, 'js/player-page.js'), 'utf8');
    check(pageSrc.indexOf('pestovoRoundPlayerStats(r, playerId, p)') !== -1,
        'профиль: раунд читается по фактической карточке участника');
    check(pageSrc.indexOf('roundHistoryEntry(rid, r, p, stats, scores, playerId)') !== -1,
        'профиль: в запись попадают счёта карточки и исход матча');
    const liveSrc = fs.readFileSync(path.join(ROOT, 'js/live.js'), 'utf8');
    const appSrc = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
    check(liveSrc.indexOf('pestovoPlayerRoundScores(r, pid, p)') !== -1, 'живой список: счёта маркера читаются из карточки игрока');
    check(appSrc.indexOf('pestovoPlayerRoundScores(r, pid, p)') !== -1, '«Сейчас на поле»: счёта маркера читаются из карточки игрока');
    check(liveSrc.indexOf('.markerScores && allPlayers[p.markedBy].markerScores[pid]') === -1,
        'живой список: чтение карточки маркера вместо карточки игрока убрано');

    if (failures) {
        console.error('\n' + failures + ' проверок провалено');
        process.exit(1);
    }
    console.log('\nВсе проверки истории участников пройдены');
}

main().catch(err => {
    console.error('FAIL', err && err.stack || err);
    process.exit(1);
});
