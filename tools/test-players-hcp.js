#!/usr/bin/env node
// Гандикап на странице «Игроки» (v1.196.2).
//
// Жалоба клуба: у игроков с гандикапом на странице «Игроки» стоял прочерк,
// хотя в профиле тот же игрок показывал число. Причина — гейт в players.js:
// значение рисовалось только при наличии hcpUpdatedAt (`getHcpSyncInfo().ok`),
// а дату обновления пишут не все пути:
//   • самостоятельная регистрация — handicap есть, hcpUpdatedAt нет;
//   • гость из завершённого раунда — handicap есть, hcpUpdatedAt нет;
//   • старые записи usersPublic — дату тогда вообще не хранили.
//
// Что проверяем:
//   1. pestovoHcpDisplay показывает значение без даты обновления;
//   2. ноль-заглушка («гандикап не вводили» у гостей) не превращается в «0.0»;
//   3. если своего значения нет — берётся HI из базы клуба АГР (по номеру
//      карты и по ФИО, только при единственном совпадении);
//   4. формат: плюс-гандикап «+», запятая в строке, exactHcp как запасной;
//   5. карточка списка (buildPlayerDisplayHTML) реально выводит число;
//   6. страница «Игроки» подключает базу клуба и перерисовывается после её
//      сверки; ничего не требует авторизации (гости видят гандикапы).
//
// Запуск: node tools/test-players-hcp.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');

let failures = 0, checks = 0;
function check(cond, label) {
    checks++;
    if (!cond) { failures++; console.error(' ✗', label); }
    else console.log(' ok   |', label);
}

// ── Песочница: страница «Игроки» без браузера ─────────────────────────────
const noop = () => {};
const sandbox = {
    console, Date, Math, JSON, parseInt, parseFloat, isFinite, isNaN, String, Number, Array, Object,
    Promise, setTimeout, clearTimeout,
    document: {
        getElementById: () => null,
        createElement: () => ({ style: {}, classList: { add: noop, remove: noop, toggle: noop, contains: () => false }, setAttribute: noop, addEventListener: noop, appendChild: noop }),
        querySelector: () => null, querySelectorAll: () => [], addEventListener: noop,
        documentElement: { style: {}, setAttribute: noop },
        body: { style: {}, classList: { add: noop, remove: noop, toggle: noop, contains: () => false } }
    },
    localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
    navigator: { language: 'ru' }, currentLang: 'ru',
    currentUser: null, currentUserData: null,
    t: key => key
};
sandbox.window = sandbox;
sandbox.escapeHtml = value => String(value == null ? '' : value)
    .replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
vm.createContext(sandbox);
['course-config.js', 'format.js', 'agr-registry.js', 'club-store.js', 'utils.js', 'players.js']
    .forEach(file => vm.runInContext(read('js/' + file), sandbox, { filename: file }));

const disp = u => sandbox.pestovoHcpDisplay(u);

// Живая база клуба из репозитория: берём из неё настоящих игроков, чтобы тест
// не зависел от конкретных значений (файл пересобирается каждую ночь).
const base = sandbox.PestovoAgrRegistry || {};
const people = (base.people || []).filter(p => {
    const v = sandbox.pestovoRgHcpValue(p.hcpRaw);
    return isFinite(v) && v > 0;
});
check(people.length > 50, 'база клуба АГР загружена (' + people.length + ' игроков с HI)');

// ── 1. Своё значение показывается без даты обновления ─────────────────────
(function () {
    const noDate = disp({ name: 'Анохин Пётр Иванович', handicap: 8.2 });
    check(noDate.known === true && noDate.text === '8.2',
        'гандикап есть, даты обновления нет → показываем 8.2 (а не «—»)');
    check(noDate.fromBase === false, 'своё значение не помечено как «из базы»');

    const withDate = disp({ handicap: 12.4, hcpUpdatedAt: Date.now(), hcpSource: 'rusgolf' });
    check(withDate.text === '12.4' && withDate.fromBase === false,
        'гандикап с датой обновления показывается так же — 12.4');

    const live = sandbox.buildPlayerDisplayHTML('u1', { name: 'Соколов Геннадий Алексеевич', handicap: 8.2, roundsPlayed: 4 }, 0, '1', 'Раундов: ');
    check(/HCP: 8\.2/.test(live), 'карточка списка выводит 8.2 (вариант 1)');
    const card2 = sandbox.buildPlayerDisplayHTML('u1', { name: 'Соколов Геннадий Алексеевич', handicap: 8.2 }, 0, '2', '');
    check(/HCP: 8\.2/.test(card2), 'карточка списка выводит 8.2 (вариант 2)');
    const card3 = sandbox.buildPlayerDisplayHTML('u1', { name: 'Соколов Геннадий Алексеевич', handicap: 8.2 }, 0, '3', '');
    check(/HCP <b>8\.2<\/b>/.test(card3), 'карточка списка выводит 8.2 (вариант 3)');
})();

// ── 2. Ноль-заглушка и пустые значения ────────────────────────────────────
(function () {
    // Так пишут гостя из раунда: parseExactHcp(p.handicap || 0) → 0.
    const guestNoHcp = disp({ name: 'Некто Безгольфный Нектович', handicap: 0, isGuest: true });
    check(guestNoHcp.known === false && guestNoHcp.text === '—',
        'гость без гандикапа (ноль-заглушка) — прочерк, а не «0.0»');

    // Настоящий «скрэтч» с датой обновления — ноль показываем.
    const scratch = disp({ handicap: 0, hcpUpdatedAt: Date.now(), hcpSource: 'manual' });
    check(scratch.text === '0.0', 'реальный ноль с датой обновления показывается как 0.0');

    const empty = disp({ name: 'Пустой Профиль Ноль' });
    check(empty.known === false && empty.text === '—', 'нет значения и нет базы — прочерк');
    check(disp(null).text === '—' && disp(undefined).text === '—', 'пустой объект не ломает функцию');
})();

// ── 3. Форматы значений ───────────────────────────────────────────────────
(function () {
    check(disp({ handicap: '12,4' }).text === '12.4', 'строка с запятой «12,4» → 12.4');
    check(disp({ handicap: -1.2 }).text === '+1.2', 'плюс-гандикап −1.2 → +1.2');
    check(disp({ handicap: null, exactHcp: 9.7 }).text === '9.7', 'exactHcp как запасной источник → 9.7');
    check(disp({ handicap: '' , exactHcpRaw: '15,3' }).text === '15.3', 'exactHcpRaw тоже годится → 15.3');
    check(disp({ handicap: 'abc' }).text === '—', 'мусор в поле handicap — прочерк');
})();

// ── 4. HI из базы клуба АГР ───────────────────────────────────────────────
(function () {
    const person = people[0];
    const expected = sandbox.fmtExactHcp(sandbox.pestovoRgHcpValue(person.hcpRaw));

    const byName = disp({ name: person.fio, handicap: 0, isGuest: true });
    check(byName.known === true && byName.text === expected && byName.fromBase === true,
        'гость без своего гандикапа получает HI из базы по ФИО: ' + person.fio + ' → ' + expected);
    check(byName.dateStr === String(person.hcpDate || ''), 'в записи есть дата HI из базы: ' + byName.dateStr);
    check(byName.title.indexOf('базы клуба АГР') !== -1, 'подсказка объясняет, откуда значение');

    const byNumber = disp({ name: 'Совсем Другое Имя', rusgolfNumber: person.number });
    check(byNumber.text === expected && byNumber.fromBase === true,
        'опознание по номеру карты АГР работает даже при другом написании ФИО');

    const noHcpInBase = disp({ name: 'Человек Которого Нет В Базе' });
    check(noHcpInBase.text === '—' && noHcpInBase.fromBase === false,
        'нет в базе — прочерк, ничего не выдумываем');

    // Своё значение приоритетнее базы: профиль не «перебивается» базой.
    const ownWins = disp({ name: person.fio, handicap: 33.3 });
    check(ownWins.text === '33.3' && ownWins.fromBase === false,
        'своё значение в профиле важнее базы клуба');

    // Неоднозначное ФИО (только фамилия) не угадываем.
    const surnameOnly = disp({ name: String(person.fio).split(' ')[0] });
    check(surnameOnly.text === '—', 'одной фамилии для опознания недостаточно — прочерк');

    const hcpMarked = sandbox.buildPlayerDisplayHTML('g1', { name: person.fio, handicap: 0, isGuest: true }, 0, '1', 'Раундов: ');
    check(hcpMarked.indexOf('hcp-from-base') !== -1 && hcpMarked.indexOf(expected) !== -1,
        'карточка с HI из базы выводит число и помечает его пунктиром');
})();

// ── 5. Гости: ничего не требует авторизации ───────────────────────────────
(function () {
    check(sandbox.currentUser === null, 'в песочнице гость (без авторизации)');
    const g = disp({ name: people[0].fio, handicap: 12.5 });
    check(g.known === true && g.text === '12.5', 'гость видит гандикап игрока из usersPublic');
})();

// ── 6. Структура страницы ─────────────────────────────────────────────────
(function () {
    const list = read('js/players.js');
    check(/pestovoHcpDisplay\(u\)/.test(list), 'список игроков берёт значение через pestovoHcpDisplay');
    check(!/hcpInfo\.ok \? fmtExactHcp\(u\.handicap\) : '—'/.test(list),
        'старого гейта «нет hcpUpdatedAt → прочерк» больше нет');
    check(/playersListData = sn\.val\(\)/.test(list) && /function renderPlayersList\(\)/.test(list),
        'список хранит снимок и умеет перерисоваться');
    check(/refreshPlayersClubBase/.test(list) && /ClubBaseStore\.sync\('pestovo'\)/.test(list),
        'после загрузки базы клуба список перерисовывается');

    const html = read('players.html');
    const posRegistry = html.indexOf('js/agr-registry.js');
    const posStore = html.indexOf('js/club-store.js');
    const posPlayers = html.indexOf('js/players.js');
    check(posRegistry !== -1 && posStore !== -1, 'страница «Игроки» подключает базу клуба АГР');
    check(posRegistry < posPlayers && posStore < posPlayers, 'база подключена ДО списка игроков');

    const page = read('js/player-page.js');
    check(/pestovoHcpDisplay\(u\)/.test(page), 'шапка профиля использует то же правило');

    const css = read('css/style.css');
    check(/\.hcp-from-base\s*\{/.test(css), 'CSS: значение из базы помечено пунктиром');

    const utils = read('js/utils.js');
    check(/function pestovoHcpDisplay/.test(utils) && /function pestovoRegistryHcp/.test(utils),
        'helper живёт в utils.js (общий для списка и профиля)');
    check(!/currentUser/.test(utils.slice(utils.indexOf('function pestovoHcpDisplay'), utils.indexOf('function pestovoHcpDisplay') + 2600)),
        'helper не зависит от авторизации — работает и для гостей');
})();

// ── 7. Отрисовка всего списка (как на странице) ───────────────────────────
(function () {
    const person = people[1] || people[0];
    const guestHi = sandbox.fmtExactHcp(sandbox.pestovoRgHcpValue(person.hcpRaw));
    const grid = { innerHTML: '', classList: { add: noop, remove: noop, toggle: noop, contains: () => false } };
    const savedGetById = sandbox.document.getElementById;
    sandbox.document.getElementById = id => (id === 'players-grid' ? grid : null);
    sandbox.playersListData = {
        u_ok: { name: 'Соколов Геннадий Алексеевич', handicap: 8.2, roundsPlayed: 5 },
        u_nodate: { name: 'Морозов Алексей Михайлович', handicap: 20.9, roundsPlayed: 3 },
        g_base: { name: person.fio, handicap: 0, isGuest: true, roundsPlayed: 2 }
    };
    sandbox.renderPlayersList();
    sandbox.document.getElementById = savedGetById;

    check(/HCP: 8\.2/.test(grid.innerHTML), 'список: игрок с датой обновления — 8.2');
    check(/HCP: 20\.9/.test(grid.innerHTML), 'список: игрок БЕЗ даты обновления — 20.9 (жалоба клуба)');
    check(grid.innerHTML.indexOf('HCP: —') === -1, 'в списке нет прочерков, хотя дат обновления нет');
    check(grid.innerHTML.indexOf(guestHi) !== -1 && grid.innerHTML.indexOf('hcp-from-base') !== -1,
        'список: гость без своего гандикапа получает HI из базы (' + guestHi + ')');
})();

// ── 8. Хелпер не падает без базы клуба ────────────────────────────────────
(function () {
    const saved = sandbox.PestovoAgrRegistry;
    sandbox.PestovoAgrRegistry = null;
    sandbox.PestovoAgrRegistries = {};
    const out = disp({ name: 'Игрок Без Базы Клубной', handicap: null });
    check(out.text === '—', 'база не загружена — прочерк, без исключений');
    sandbox.PestovoAgrRegistry = saved;
    sandbox.PestovoAgrRegistries = { pestovo: saved };
})();

if (failures) {
    console.error('\nПровалено проверок: ' + failures + ' из ' + checks);
    process.exit(1);
}
console.log('\nВсе проверки гандикапа на странице «Игроки» пройдены (' + checks + ')');
