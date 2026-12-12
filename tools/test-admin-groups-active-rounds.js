// Регресс-тест вкладки «Группы сейчас» в админке (js/admin-groups.js).
// Запуск: node tools/test-admin-groups-active-rounds.js
//
// Версия 1.192.0: вкладка показывала ТОЛЬКО групповые раунды, у которых
// после фильтрации оставалось двое и больше игроков:
//     roundData.status === 'active' && roundData.mode === 'group'
//     && getPaceParticipants(roundData).length > 1
// В итоге одиночные раунды, турнирные «группы» из одного игрока и раунды,
// где карточку не сдал ровно один человек, в админке не появлялись — при
// одном живом раунде вкладка была пуста («сейчас там никого нет»).
//
// Проверяем: в списке каждый активный раунд (соло, группа, турнирная
// группа), у каждого видно отставание, завершённые и пустые раунды не
// попадают, а раскрытая панель показывает состав и тайминги лунок.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
let failures = 0, checks = 0;
function ok(cond, label) {
    checks++;
    if (!cond) { failures++; console.error(' ✗', label); }
    else console.log(' ok   |', label);
}

// ── Минимальный DOM ──────────────────────────────────────────────────────
function fakeEl(id) {
    return {
        _id: id, _html: '', textContent: '', value: '', className: '',
        style: { setProperty() {} },
        classList: {
            _set: {},
            add(c) { this._set[c] = true; }, remove(c) { delete this._set[c]; },
            toggle(c, on) { if (on) this._set[c] = true; else delete this._set[c]; return !!on; },
            contains(c) { return !!this._set[c]; }
        },
        set innerHTML(v) { this._html = String(v); }, get innerHTML() { return this._html; },
        querySelector() { return null; }, querySelectorAll() { return []; },
        appendChild() {}, removeChild() {}, remove() {},
        addEventListener() {}, removeEventListener() {}, scrollIntoView() {},
        getAttribute() { return null; }, setAttribute() {}
    };
}
const els = {};
function getEl(id) { if (!els[id]) els[id] = fakeEl(id); return els[id]; }

const sandbox = {
    console, Date, Math, JSON, parseInt, parseFloat, isNaN, isFinite, String, Number,
    Array, Object, Promise, setTimeout, clearTimeout, setInterval: () => 0, clearInterval,
    RegExp, Error, encodeURIComponent, decodeURIComponent,
    document: {
        getElementById: getEl,
        createElement: () => fakeEl('created'),
        querySelector: () => null, querySelectorAll: () => [],
        addEventListener() {}, removeEventListener() {},
        documentElement: { style: { setProperty() {} }, setAttribute() {}, classList: { add() {}, remove() {} } },
        body: { style: {}, classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } }, appendChild() {} }
    },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    sessionStorage: { getItem: () => null, setItem() {} },
    navigator: { language: 'ru', onLine: true, vibrate() {} },
    location: { search: '', pathname: '/admin.html', origin: 'https://club.example', href: '' },
    requestAnimationFrame: fn => setTimeout(fn, 0),
    alert() {}, confirm: () => true,
    fetch: () => Promise.resolve({ json: () => Promise.resolve({}) }),
    firebase: undefined,
    currentLang: 'ru',
    toast: () => {}
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
sandbox.db = { ref: () => ({ on() {}, off() {}, once: () => Promise.resolve({ val: () => null }) }) };
vm.createContext(sandbox);
['course-config', 'dom', 'format', 'i18n', 'utils'].forEach(function (f) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f + '.js'), 'utf8'), sandbox, { filename: 'js/' + f + '.js' });
});
vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/admin-groups.js'), 'utf8'), sandbox, { filename: 'js/admin-groups.js' });

const NOW = Date.now();
const M = 60000;
function round(over) {
    return Object.assign({
        status: 'active', mode: 'group', startHole: 1, holeRange: '1-18',
        startTime: NOW - 45 * M, tee: 'wh', players: {}
    }, over || {});
}

// ── Набор раундов: в базе одновременно живут разные режимы ──────────────
const rounds = {
    // Группа из двух, второй уже сдал → в игре один, но раунд активен.
    'r-group': round({
        groupNo: 2,
        players: {
            a: { name: 'Иван Кузнецов', scores: { 1: 4, 2: 4, 3: 4 }, markerScores: { b: { 1: 5 } } },
            b: { name: 'Анна Петрова', scores: { 1: 5, 2: 5, 3: 5 }, markerScores: { a: { 1: 4 } } }
        },
        finishedPlayers: { b: true }
    }),
    // Обычный одиночный раунд.
    'r-solo': round({ mode: 'solo', players: { c: { name: 'Пётр Сидоров', scores: { 1: 5, 2: 4 } } } }),
    // Турнирная группа, где на старт вышел один игрок.
    'r-tn-one': round({
        mode: 'group', tournamentId: 'tn1', tournamentName: 'Кубок клуба', groupNo: 1,
        players: { d: { name: 'Олег Смирнов', scores: { 1: 5 } } }
    }),
    // На паузе — раунд всё ещё активен и обязан быть в списке.
    'r-paused': round({ mode: 'solo', paused: true, pausedAt: NOW - 5 * M, pauseReason: 'Гроза',
        players: { e: { name: 'Мария Волкова', scores: { 1: 4, 2: 4 } } } }),
    // Завершённый и пустой раунды в списке «сейчас играют» не нужны.
    'r-done': round({ status: 'completed', players: { f: { name: 'X', scores: { 1: 4 } } } }),
    'r-empty': round({ players: {} })
};

sandbox.adminGroupsSnapshot = { val: () => rounds };
sandbox.renderAdmGroups();
let html = els['adm-groups'].innerHTML;

const rowCount = (html.match(/class="list-item adm-group-row/g) || []).length;
ok(rowCount === 4, 'в списке все активные раунды (соло + группы + пауза), найдено строк: ' + rowCount);
ok(html.indexOf('r-done') === -1, 'завершённый раунд не показан');
ok(html.indexOf('r-empty') === -1, 'пустой раунд (без игроков) не показан');
ok(html.indexOf('r-solo') !== -1 && html.indexOf('r-tn-one') !== -1 && html.indexOf('r-group') !== -1,
    'соло-раунд, турнирная группа и групповая пара присутствуют одновременно');
ok(html.indexOf('нет активных раундов') === -1, 'пустое состояние не показано при живых раундах');

// Отставание видно в свёрнутой строке: минуты/запас или «нет данных».
const rows = html.split('class="list-item adm-group-row').slice(1);
ok(rows.length === 4, 'строки разбираются для проверки отставаний');
rows.forEach(function (row, i) {
    ok(/admin-group-delay/.test(row), 'строка ' + (i + 1) + ': блок отставания есть');
});
ok(/[+−-]\s?\d+\s?мин|запас\s?\d+\s?мин|нет данных/.test(html), 'отставание выводится текстом (±минуты/запас)');

// Метка «Соло» и название турнира помогают не путать режимы.
ok(html.indexOf('Соло') !== -1, 'метка «Соло» у одиночного раунда');
ok(/Одиночный раунд/.test(html), 'у одиночного раунда свой заголовок');
ok(html.indexOf('Кубок клуба') !== -1, 'у турнирного раунда видно название турнира');
ok(html.indexOf('Гроза') !== -1 || html.indexOf('на паузе') !== -1, 'пауза отражена в списке');
ok(/adm-groups-summary[\s\S]*?<b>4<\/b>\s*активных/.test(html), 'сводка считает 4 активных раунда (без завершённого и пустого)');
ok(/1\s*<\/span>\s*<span><i class="fas fa-user"><\/i>\s*2/.test(html.replace(/\s+/g, ' ')) ||
    (html.match(/adm-groups-summary/) && /групп/.test(html) && /соло/.test(html)),
    'сводка разделяет группы и соло');

// Раскрытая панель: состав, метрики, тайминги.
sandbox.admGroupsExpanded = { 'r-group': true };
sandbox.renderAdmGroups();
html = els['adm-groups'].innerHTML;
ok(html.indexOf('Иван Кузнецов') !== -1 && html.indexOf('Анна Петрова') !== -1, 'в раскрытой панели оба игрока группы');
ok(/admin-group-meta/.test(html), 'в раскрытой панели есть метрики темпа');
ok(/pace-timeline/.test(html), 'в раскрытой панели есть тайминги лунок');
ok(/data-act="admForceFinishAllPlayers"/.test(html), 'из строки можно завершить раунд');
ok(/data-act="admPauseRound"/.test(html) || /data-act="admResumeRound"/.test(html), 'пауза/возобновление доступны');

// Слабое место старого фильтра: раунд с ОДНИМ оставшимся игроком.
sandbox.admGroupsExpanded = {};
sandbox.adminGroupsSnapshot = { val: () => ({ only: rounds['r-group'] }) };
sandbox.renderAdmGroups();
html = els['adm-groups'].innerHTML;
ok(html.indexOf('adm-group-row') !== -1, 'групповой раунд с одним несдавшим не исчезает из списка');

// Пустая база — осмысленное пустое состояние.
sandbox.adminGroupsSnapshot = { val: () => ({}) };
sandbox.renderAdmGroups();
ok(/Сейчас нет активных раундов/.test(els['adm-groups'].innerHTML), 'пустая база → «Сейчас нет активных раундов»');

// ── 1.192.0: вкладка открывается ПЕРВОЙ и всё равно показывает раунды ────
// Реальный сценарий, который ломался: admin-groups.js грузится лениво
// (TAB_GROUPS.groups), поэтому к первому открытию вкладки loadAdmGroups()
// ещё ни разу не вызывался. Подписки на rounds не было, adminGroupsSnapshot
// оставался null — и renderAdmGroups() рисовал «нет активных раундов» при
// живом раунде. Список появлялся только после перезагрузки страницы.
// 1) admin.js обязан поднимать подписку при открытии вкладки.
const adminSource = fs.readFileSync(path.join(ROOT, 'js/admin.js'), 'utf8');
const groupsBlock = adminSource.slice(adminSource.indexOf("if (t === 'groups')"), adminSource.indexOf("if (t === 'broadcasts')"));
ok(/loadAdmGroups\(\)/.test(groupsBlock), 'открытие вкладки «Сейчас играют» поднимает подписку loadAdmGroups()');
ok(groupsBlock.indexOf('loadAdmGroups') < groupsBlock.indexOf('renderAdmGroups'),
    'подписка поднимается ДО отрисовки, иначе первый кадр пустой');

// 2) Поведение: свежий снимок приходит после загрузки модуля — список
//    появляется без перезагрузки страницы.
const liveRounds = {
    'first-open': round({ mode: 'group', players: { a: { name: 'Иван Кузнецов', scores: { 1: 4, 2: 4 } } } })
};
let roundsListener = null;
sandbox.db = {
    ref: function (path) {
        return {
            on: function (event, cb) { if (path === 'rounds' && event === 'value') roundsListener = cb; },
            off: function () {},
            once: function () { return Promise.resolve({ val: function () { return null; } }); }
        };
    }
};
sandbox.adminGroupsSnapshot = null;
els['adm-groups'].innerHTML = '';
sandbox.loadAdmGroups();
ok(typeof roundsListener === 'function', 'loadAdmGroups() подписывается на rounds');
ok(/Ждём данные раундов из базы/.test(els['adm-groups'].innerHTML),
    'пока снимка нет, пустое состояние честно пишет «ждём данные из базы»');
roundsListener({ val: function () { return liveRounds; } });
ok((els['adm-groups'].innerHTML.match(/class="list-item adm-group-row/g) || []).length === 1,
    'первый же снимок базы наполняет вкладку — она больше не пуста при живом раунде');
// Повторный вызов (вкладка открыта ещё раз) не плодит подписки и не падает.
sandbox.loadAdmGroups();
ok((els['adm-groups'].innerHTML.match(/class="list-item adm-group-row/g) || []).length === 1,
    'повторный loadAdmGroups() безопасен и рисует то же самое');

// ── Признание раунда «играющим» по разным написаниям статуса ─────────────
const basePlate = { players: { a: { name: 'Игрок', scores: {} } }, startTime: NOW - 5 * M };
function kind(status, extra) {
    return sandbox.admRoundIsPlaying(Object.assign({}, basePlate, { status: status }, extra || {}), NOW);
}
ok(kind('active') && kind('live') && kind('in_progress') && kind('playing'),
    'active / live / in_progress / playing считаются играющими');
ok(kind('') && kind(undefined),
    'раунд без статуса, но с игроками и без completedAt, не пропадает');
ok(!kind('completed') && !kind('finished') && !kind('cancelled') && !kind('deleted'),
    'завершённые и отменённые раунды скрыты');
ok(!kind('active', { completedAt: NOW - M }), 'раунд с completedAt не показывается даже при status=active');
ok(kind('scheduled', { startTime: NOW - M }) && !kind('scheduled', { startTime: NOW + 10 * M }),
    'запланированная турнирная группа видна после времени старта, но не раньше');
ok(!kind('active', { players: {} }), 'раунд без игроков по-прежнему не показывается');

// Пустое состояние объясняет причину, когда раунды в базе есть.
sandbox.adminGroupsSnapshot = { val: () => ({ done: { status: 'completed', players: { a: { name: 'X', scores: {} } } } }) };
sandbox.renderAdmGroups();
ok(/Раундов в базе: 1/.test(els['adm-groups'].innerHTML),
    'пустая вкладка пишет, сколько раундов в базе — иначе причину не понять');

console.log('\n' + (failures ? '✗ FAILED' : '✓ OK') + ': ' + (checks - failures) + '/' + checks + ' проверок');
process.exit(failures ? 1 : 0);
