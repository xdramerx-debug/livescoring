#!/usr/bin/env node
// Состояние матча / командного раунда на всех страницах (v1.193.0).
//
// Что защищаем:
//   1. renderMatchPlayTrackerHTML — одна компактная полоса (span.mp-strip),
//      без карточки .card.setup-card, без горизонтальной ленты лунок:
//      нет заголовка «Match Play Status» и нет overflow-x:auto;
//   2. полоса знает имена сторон, счёт матча и N/M лунок;
//   3. командные форматы (Скрембл/Texas Scramble/Greensomes) получают
//      состояние: счёт к пару по лучшему удару и пройденные лунки;
//   4. pestovoRoundStateStripHTML — единая точка входа: матч → полоса матча,
//      команда → полоса команды, обычный раунд на удары → '' (ничего);
//   5. полоса стоит под вводом счёта и над темпом игры на setup-round.html,
//      и присутствует на остальных страницах (главная, лидерборд, турниры,
//      профиль, admin-группы, QR-экран scorer).
//
// Запуск: node tools/test-match-state-strip.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');

let failures = 0, checks = 0;
function check(cond, label) {
    checks++;
    if (!cond) { failures++; console.error(' ✗', label); }
    else console.log(' ok   |', label);
}

// ── Песочница: utils.js + course-config.js + format.js ────────────────────
function fakeEl() {
    return {
        style: {}, value: '', textContent: '', innerHTML: '', checked: false, hidden: false, className: '',
        classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
        getAttribute: () => null, setAttribute() {}, removeAttribute() {}, appendChild() {}, removeChild() {}, remove() {},
        addEventListener() {}, removeEventListener() {}, focus() {}, blur() {}, click() {},
        querySelector: () => null, querySelectorAll: () => [], getBoundingClientRect: () => ({ top: 0, left: 0, width: 0, height: 0 }),
        scrollTop: 0, scrollIntoView() {}
    };
}
const sandbox = {
    console, Date, Math, JSON, parseInt, parseFloat, isFinite, isNaN, String, Number, Array, Object,
    setTimeout, clearTimeout,
    document: {
        getElementById: () => null, createElement: () => fakeEl(), querySelector: () => null,
        querySelectorAll: () => [], addEventListener: () => {},
        documentElement: { style: {}, setAttribute() {} },
        body: { style: {}, classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } } }
    },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { language: 'ru' }, currentLang: 'ru',
    t: key => key
};
sandbox.window = sandbox;
sandbox.escapeHtml = value => String(value == null ? '' : value)
    .replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
vm.createContext(sandbox);
vm.runInContext(read('js/course-config.js'), sandbox);
vm.runInContext(read('js/format.js'), sandbox);
vm.runInContext(read('js/utils.js'), sandbox);

// ── 1. Компактная полоса матча ───────────────────────────────────────────
const round = (format, players, extra) => Object.assign({
    format,
    startHole: 1,
    holeRange: '1-18',
    players,
    participantsList: Object.keys(players),
    status: 'active'
}, extra || {});

const mpRound = round('Match Play 1v1', {
    p1: { name: 'Иванов Иван', scores: { 1: 4, 2: 4, 3: 3 } },
    p2: { name: 'Петров Пётр', scores: { 1: 5, 2: 4, 3: 5 } }
});
const matches = sandbox.pestovoRoundMatches(mpRound);
check(matches.length === 1, 'матч-плей 1v1 собирается в одну пару');
const status = matches[0].status;
const strip = sandbox.renderMatchPlayTrackerHTML(status);
check(/^<span class="mp-strip"/.test(strip), 'состояние матча — одна полоса span.mp-strip');
check(strip.indexOf('setup-card') === -1, 'старой карточки .card.setup-card больше нет');
check(strip.indexOf('Match Play Status') === -1, 'заголовка «Match Play Status» в полосе нет');
check(strip.indexOf('overflow-x') === -1 && strip.indexOf('holeHistory') === -1,
    'горизонтальной ленты лунок (истории по лункам) в полосе нет');
check(strip.indexOf('Иванов Иван') !== -1 && strip.indexOf('Петров Пётр') !== -1,
    'в полосе видны обе стороны матча');
check(strip.indexOf('2 UP') !== -1, 'в полосе виден короткий счёт матча (2 UP)');
check(strip.indexOf(sandbox.escapeHtml(status.statusText)) !== -1,
    'полный текст счёта матча остаётся в title полосы');
check(sandbox.pestovoShortMatchScore(status) === '2 UP · 15 л.',
    'короткий счёт матча — счёт и остаток лунок: ' + sandbox.pestovoShortMatchScore(status));
check(strip.indexOf(status.holesCompleted + '/' + status.holeCount) !== -1, 'в полосе видно N/M пройденных лунок');
check(strip.indexOf('data-mp-state="' + status.state + '"') !== -1, 'полоса помечена состоянием матча (active/dormie/final)');
check(sandbox.renderMatchPlayTrackerHTML(null) === '', 'без данных матча полоса не рисуется');

// Финальный матч — 3 & 2: полоса остаётся одной строкой, но помечена final.
const finalRound = round('Match Play 1v1', {
    p1: { name: 'A', scores: { 1: 3, 2: 3, 3: 3, 4: 3, 5: 3, 6: 3, 7: 3 } },
    p2: { name: 'B', scores: { 1: 4, 2: 4, 3: 4, 4: 4, 5: 4, 6: 4, 7: 4 } }
}, { holeRange: '1-9' });
const finalStatus = sandbox.pestovoRoundMatches(finalRound)[0].status;
check(finalStatus.state === 'final', 'завершённый матч помечен final');
check(sandbox.renderMatchPlayTrackerHTML(finalStatus).indexOf('data-mp-state="final"') !== -1,
    'финальное состояние матча доходит до разметки полосы');
check(sandbox.pestovoShortMatchScore(finalStatus) === '5&4',
    'финальный счёт матча — победная разница и остаток: ' + sandbox.pestovoShortMatchScore(finalStatus));

// 2v2: полоса собирается для команды из двух игроков.
const mp2 = round('Match Play 2v2', {
    a1: { name: 'A1', scores: { 1: 4 } }, a2: { name: 'A2', scores: { 1: 5 } },
    b1: { name: 'B1', scores: { 1: 5 } }, b2: { name: 'B2', scores: { 1: 4 } }
});
const mp2strip = sandbox.pestovoRoundStateStripHTML(mp2);
check(/mp-strip/.test(mp2strip) && mp2strip.indexOf('A1 + A2') !== -1 && mp2strip.indexOf('B1 + B2') !== -1,
    'Match Play 2v2 показывает обе команды в полосе состояния');

// ── 2. Командные форматы ────────────────────────────────────────────────
const teamRound = round('Scramble', {
    t1: { name: 'Игрок 1', scores: { 1: 5, 2: 4 } },
    t2: { name: 'Игрок 2', scores: { 1: 4, 2: 4 } }
});
const team = sandbox.pestovoTeamRoundStatus(teamRound);
check(!!team, 'командный формат Scramble даёт состояние команды');
check(team.holesPlayed === 2 && team.holeCount === 18, 'состояние команды считает пройденные лунки');
check(team.gross === 8, 'счёт команды на лунке — лучший удар участников (best ball)');
check(team.toPar === 0, 'счёт к пару команды считается от лучших ударов');
const teamStrip = sandbox.pestovoRoundStateStripHTML(teamRound);
check(/mp-strip--team/.test(teamStrip), 'командный раунд получает полосу команды');
check(teamStrip.indexOf('Scramble') !== -1 && teamStrip.indexOf('2/18') !== -1,
    'в полосе команды видны формат и пройденные лунки');
['Texas Scramble', 'Greensomes'].forEach(f => {
    check(sandbox.pestovoFormatType(f) === 'team', 'формат ' + f + ' — командный');
    check(!!sandbox.pestovoTeamRoundStatus(round(f, { x: { name: 'X', scores: { 1: 4 } } })),
        'формат ' + f + ' получает состояние команды');
});
check(sandbox.pestovoTeamRoundStatus(round('Stroke Play', { x: { name: 'X', scores: { 1: 4 } } })) === null,
    'обычный раунд на удары состояния команды не имеет');
check(sandbox.pestovoRoundStateStripHTML(round('Stroke Play', { x: { name: 'X', scores: { 1: 4 } } })) === '',
    'для раунда на удары полоса не рисуется (пустая строка)');
check(sandbox.pestovoToParText(0) === 'E' && sandbox.pestovoToParText(-2) === '−2' && sandbox.pestovoToParText(3) === '+3',
    'счёт к пару команды форматируется как E/−2/+3');

// Текстовая версия состояния (для узких строк и title).
check(/Match Play|UP|DORMIE|ALL SQUARE|ПОБЕДА/.test(sandbox.pestovoRoundStateText(mpRound)),
    'короткий текст состояния матча содержит счёт матча');
check(sandbox.pestovoRoundStateText(teamRound).indexOf('Scramble') !== -1,
    'короткий текст состояния команды содержит формат');
check(sandbox.pestovoRoundStateText(round('Stableford', { y: { name: 'Y', scores: { 1: 4 } } })) === '',
    'у формата на очки короткого текста состояния нет');

// ── 3. Порядок блоков на экране ввода счёта ─────────────────────────────
const setupDoc = new JSDOM(read('setup-round.html')).window.document;
const tracker = setupDoc.getElementById('match-play-tracker-container');
const pace = setupDoc.getElementById('group-pace-assistant');
const scoreEntry = setupDoc.querySelector('.score-entry');
check(!!tracker && !!pace && !!scoreEntry, 'на setup-round.html есть полоса состояния, темп игры и экран ввода');
check(tracker.querySelector('.mp-strip') === null, 'разукрашенных полос в статической разметке нет (рисует JS)');
check(tracker.getAttribute('data-screen-display') === 'scoring' && tracker.getAttribute('data-display-key') === 'matchState',
    'полоса состояния подчиняется настройкам экрана игры (свой элемент matchState)');
check(read('js/utils.js').indexOf("'matchState'") !== -1,
    'ключ matchState объявлен в наборе элементов экрана ввода счёта');
// Порядок в документе: экран ввода → полоса состояния → темп игры.
const positionInBody = el => Array.from(setupDoc.querySelectorAll('body *')).indexOf(el);
check(positionInBody(scoreEntry) < positionInBody(tracker), 'полоса состояния стоит ПОД вводом счёта');
check(positionInBody(tracker) < positionInBody(pace), 'полоса состояния стоит НАД блоком темпа игры');
check(scoreEntry.contains(tracker) === false, 'полоса состояния вынесена из карточки ввода (было внутри input)');

// ── 4. Все страницы: полоса доходит до своих поверхностей ───────────────
const surfaces = {
    'js/live.js': 'экран игры (setup-round)',
    'js/app.js': 'главная — строки активных раундов',
    'js/leaderboard.js': 'лидерборд — строки раундов',
    'js/tournaments.js': 'турниры — лидерборд турнира',
    'js/tournament-public.js': 'публичная страница турнира',
    'js/player-page.js': 'профиль игрока (?round=…)',
    'js/admin-groups.js': 'админка — список раундов',
    'js/scorer.js': 'QR-экран игрока (scorer.html)'
};
Object.keys(surfaces).forEach(file => {
    check(read(file).indexOf('pestovoRoundStateStripHTML') !== -1,
        'состояние матча/команды показывается: ' + surfaces[file]);
});
check(read('scorer.html').indexOf('sc-match-strip') !== -1, 'на scorer.html есть контейнер состояния');
check(read('js/utils.js').indexOf('function tnTeamBoardHtml') === -1 ||
    read('js/tournaments.js').indexOf('function tnTeamBoardHtml') !== -1,
    'командные раунды турнира рисуются в блоке турниров');

// ── 5. CSS: полоса компактная и без горизонтального скролла ─────────────
const css = read('css/pr164-adapter.css');
check(/\.mp-strip\s*\{[^}]*display:\s*flex/.test(css), 'CSS полосы — flex-строка');
check(/\.mp-strip\s*\{[^}]*flex-wrap:\s*nowrap/.test(css), 'полоса — ровно одна строка (nowrap)');
check(/\.mp-strip\s*\{[^}]*overflow:\s*hidden/.test(css), 'длинные имена обрезаются, а не создают горизонтальный скролл');
check(css.indexOf('.lwl-mp-strip') !== -1, 'в списках полоса растягивается на всю ширину карточки');

if (failures) {
    console.error('\nПровалено проверок: ' + failures + ' из ' + checks);
    process.exit(1);
}
console.log('\nВсе проверки пройдены: ' + checks);
