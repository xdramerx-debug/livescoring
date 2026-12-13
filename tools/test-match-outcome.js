#!/usr/bin/env node
// Исход матча в ЗАВЕРШЁННЫХ раундах и в истории профиля (v1.195.0).
//
// Что защищаем:
//   1. pestovoMatchOutcomeStripHTML рисует исход только у завершённого
//      матчевого раунда: победа (досрочно закрытая или «по счёту»), ничья;
//      у идущего матча и у раунда на удары — пусто (там своя полоса состояния);
//   2. исход подписан именами сторон и счётом матча («Победа — Иванов Иван»,
//      «10 & 8»), плюс атрибуты data-mp-result / data-mp-decided для стилей;
//   3. pestovoPlayerMatchOutcome отдаёт исход С ТОЧКИ ЗРЕНИЯ игрока:
//      win / loss / halve, соперник и счёт — и попадает в запись истории
//      (roundHistoryEntry → entry.match), поэтому профиль показывает исход;
//   4. исход стоит ПЕРВЫМ в свёрнутой карточке: в профиле (pp-outcome до
//      названия раунда), в списке раундов (lwl-outcome до свёрнутой шапки),
//      в «Последних результатах» (app.js) и в админке;
//   5. у завершённого матчевого раунда полоса текущего состояния не
//      дублируется; у идущего — остаётся;
//   6. CSS исхода выделяет его (цвет по результату) и не даёт горизонтального
//      переполнения на узком экране.
//
// Запуск: node tools/test-match-outcome.js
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

// ── Песочница: utils.js + course-config.js + format.js ────────────────────
const sandbox = {
    console, Date, Math, JSON, parseInt, parseFloat, isFinite, isNaN, String, Number, Array, Object,
    setTimeout, clearTimeout,
    document: {
        getElementById: () => null, createElement: () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } }, setAttribute() {}, addEventListener() {}, appendChild() {} }),
        querySelector: () => null, querySelectorAll: () => [], addEventListener: () => {},
        documentElement: { style: {}, setAttribute() {} },
        body: { style: {}, classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } } }
    },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { language: 'ru' }, currentLang: 'ru',
    currentUser: null, currentUserData: null,
    t: key => key
};
sandbox.window = sandbox;
sandbox.escapeHtml = value => String(value == null ? '' : value)
    .replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
vm.createContext(sandbox);
for (const file of ['course-config.js', 'format.js', 'utils.js']) vm.runInContext(read('js/' + file), sandbox, { filename: file });

// ── Фикстуры ──────────────────────────────────────────────────────────────
function scores(fn) {
    const out = {};
    for (let h = 1; h <= 18; h++) out[h] = fn(h);
    return out;
}
function matchRound(scoresA, scoresB, extra) {
    const players = {
        a: { name: 'Иванов Иван', scores: scoresA },
        b: { name: 'Петров Пётр', scores: scoresB }
    };
    return Object.assign({
        format: 'Match Play 1v1', startHole: 1, holeRange: '1-18',
        players, participantsList: ['a', 'b'],
        status: 'completed', completedAt: 1000
    }, extra || {});
}
function entryFor(round, pid) {
    const p = round.players[pid];
    const order = sandbox.getRoundOrder(round);
    const stats = sandbox.calcRoundStats(p.scores || {}, 0, 0, order);
    const entry = sandbox.roundHistoryEntry('rid-' + pid, round, p, stats, p.scores, pid);
    entry.date = round.completedAt || 1000;
    return entry;
}

// Иванов выигрывает все лунки: матч закрыт досрочно (10 & 8).
const wonEarly = matchRound(scores(() => 4), scores(() => 5));
// Все лунки вничью — ничья (AS) после 18.
const halved = matchRound(scores(() => 4), scores(() => 4));
// Счёт введён на 3 лунках, раунд закрыт автозакрытием — исход «по счёту».
const partial = matchRound({ 1: 3, 2: 3, 3: 3 }, { 1: 5, 2: 5, 3: 5 });

// ── 1. Исход в завершённом раунде ─────────────────────────────────────────
const earlyHtml = sandbox.pestovoMatchOutcomeStripHTML(wonEarly);
check(earlyHtml.indexOf('class="mp-outcome"') !== -1, 'исход: выделенный блок mp-outcome');
check(earlyHtml.indexOf('data-mp-result="win"') !== -1, 'исход: победа помечена data-mp-result="win"');
check(earlyHtml.indexOf('data-mp-decided="1"') !== -1, 'исход: досрочно закрытый матч помечен как решённый');
check(earlyHtml.indexOf('Победа — Иванов Иван') !== -1, 'исход: подписано именем победителя');
check(earlyHtml.indexOf('10 &amp; 8') !== -1, 'исход: счёт матча в формате «N & M»');
check(earlyHtml.indexOf('Иванов И. / Петров П.') !== -1, 'исход: обе стороны короткими именами');
check(earlyHtml.indexOf('10/18') !== -1, 'исход: сколько лунок сыграно');

const halveHtml = sandbox.pestovoMatchOutcomeStripHTML(halved);
check(halveHtml.indexOf('data-mp-result="halve"') !== -1, 'исход: ничья помечена data-mp-result="halve"');
check(halveHtml.indexOf('Ничья') !== -1 && halveHtml.indexOf('>AS<') !== -1, 'исход: ничья подписана «Ничья · AS»');
check(halveHtml.indexOf('data-mp-decided="1"') !== -1, 'исход: ничья на 18 лунках — решённый матч');

const partialHtml = sandbox.pestovoMatchOutcomeStripHTML(partial);
check(partialHtml.indexOf('Победа по счёту — Иванов Иван') !== -1, 'исход: незакрытый матч — «Победа по счёту»');
check(partialHtml.indexOf('data-mp-decided="0"') !== -1, 'исход: незакрытый матч помечен data-mp-decided="0"');

// Идущий матч и раунд на удары исхода не имеют — там своя полоса состояния.
check(sandbox.pestovoMatchOutcomeStripHTML(matchRound(scores(() => 4), scores(() => 5), { status: 'active', completedAt: null })) === '',
    'исход: у идущего матча исхода нет (полоса состояния)');
check(sandbox.pestovoMatchOutcomeStripHTML({ format: 'Stroke Play', status: 'completed', players: wonEarly.players }) === '',
    'исход: у раунда на удары исхода нет');
check(sandbox.pestovoMatchOutcomeStripHTML(null) === '', 'исход: пустой раунд — пустая строка');

// 2v2: исход подписан именами сторон.
const fourball = {
    format: 'Match Play 2v2', startHole: 1, holeRange: '1-18', status: 'completed', completedAt: 1000,
    players: {
        a1: { name: 'Иванов Иван', scores: scores(() => 4) },
        a2: { name: 'Сидоров Сидор', scores: scores(() => 4) },
        b1: { name: 'Петров Пётр', scores: scores(() => 5) },
        b2: { name: 'Смирнов Семён', scores: scores(() => 5) }
    },
    participantsList: ['a1', 'a2', 'b1', 'b2']
};
const fourHtml = sandbox.pestovoMatchOutcomeStripHTML(fourball);
check(fourHtml.indexOf('Победа — Иванов Иван + Сидоров Сидор') !== -1, '2v2: исход с составом стороны');

// ── 2. Исход с точки зрения игрока (запись истории) ───────────────────────
const winA = sandbox.pestovoPlayerMatchOutcome(wonEarly, 'a');
const loseB = sandbox.pestovoPlayerMatchOutcome(wonEarly, 'b');
check(winA && winA.result === 'win', 'игрок-победитель: result=win');
check(loseB && loseB.result === 'loss', 'игрок-проигравший: result=loss');
check(winA && winA.label === 'Победа' && loseB && loseB.label === 'Поражение', 'подписи «Победа» / «Поражение»');
check(winA && winA.scoreText === '10 & 8', 'счёт матча в исходе игрока');
check(winA && winA.opponent === 'Петров Пётр', 'соперник в исходе игрока');
check(winA && winA.decided === true, 'досрочно закрытый матч — решён');
const halveA = sandbox.pestovoPlayerMatchOutcome(halved, 'a');
check(halveA && halveA.result === 'halve' && halveA.label === 'Ничья', 'ничья: result=halve');
check(halveA && halveA.scoreText === 'AS', 'ничья: счёт «AS»');
// Гость резолвнут в другой id — исход находится по ФИО.
const byName = sandbox.pestovoPlayerMatchOutcome(wonEarly, 'uid-после-резолва', { name: 'Петров Пётр' });
check(byName && byName.result === 'loss', 'исход находится по ФИО, если id игрока изменился');

// ── 3. Запись истории несёт исход (профиль читает его оттуда) ─────────────
const entryA = entryFor(wonEarly, 'a');
const entryB = entryFor(wonEarly, 'b');
check(entryA.match && entryA.match.result === 'win', 'запись истории: у победителя match.result=win');
check(entryB.match && entryB.match.result === 'loss', 'запись истории: у проигравшего match.result=loss');
check(entryA.match && entryA.match.scoreText === '10 & 8', 'запись истории: счёт матча сохранён');
check(!entryFor(matchRound(scores(() => 4), scores(() => 5), { format: 'Stroke Play' }), 'a').match,
    'запись истории: у раунда на удары поля match нет');

// ── 4. Профиль: исход первым в свёрнутой карточке ─────────────────────────
const card = sandbox.pestovoProfileRoundCardHtml('a', { name: 'Иванов Иван' }, entryA);
const iOutcome = card.indexOf('mp-outcome');
const iTitle = card.indexOf('pp-name') !== -1 ? card.indexOf('pp-name') : card.indexOf('Gross');
check(iOutcome !== -1, 'профиль: карточка раунда показывает исход');
check(iOutcome < iTitle, 'профиль: исход стоит ПЕРВЫМ, до названия и счёта');
check(card.indexOf('pp-outcome') !== -1, 'профиль: исход в отдельном блоке над шапкой карточки');
check(card.indexOf('Победа') !== -1 && card.indexOf('против Петров Пётр') !== -1, 'профиль: подписаны результат и соперник');
const lossCard = sandbox.pestovoProfileRoundCardHtml('b', { name: 'Петров Пётр' }, entryB);
check(lossCard.indexOf('data-mp-result="loss"') !== -1, 'профиль: поражение размечено для стилей');
const strokeCard = sandbox.pestovoProfileRoundCardHtml('a', { name: 'Иванов Иван' }, entryFor(matchRound(scores(() => 4), scores(() => 5), { format: 'Stroke Play' }), 'a'));
check(strokeCard.indexOf('mp-outcome') === -1, 'профиль: у раунда на удары исхода нет');

// ── 5. Списки: исход идёт первым, состояние не дублируется ────────────────
const lbSrc = read('js/leaderboard.js');
const appSrc = read('js/app.js');
const admSrc = read('js/admin-groups.js');
const iLbOutcome = lbSrc.indexOf('(outcomeHtml ? \'<div class="lwl-outcome">\'');
const iLbToggle = lbSrc.indexOf('\'<button type="button" class="lwl-toggle" data-act="toggleLbRound"');
check(iLbOutcome !== -1 && iLbToggle !== -1 && iLbOutcome < iLbToggle,
    'лидерборд: блок исхода стоит до свёрнутой шапки карточки');
check(/outcomeHtml \? '' : \(\(typeof pestovoRoundStateStripHTML/.test(lbSrc),
    'лидерборд: у завершённого матча полоса состояния не дублируется');
const iAppOutcome = appSrc.indexOf('(outcomeHtml ? \'<div class="lwl-outcome">\'');
// Ищем шапку ИМЕННО этой карточки — выше в файле есть такие же у «Сейчас на поле».
const iAppToggle = appSrc.indexOf('\'<div class="lwl-toggle" role="button" tabindex="0" aria-expanded="\'', iAppOutcome);
check(iAppOutcome !== -1 && iAppToggle !== -1 && iAppOutcome < iAppToggle,
    'главная («Последние результаты»): исход стоит до свёрнутой шапки');
check(admSrc.indexOf('pestovoMatchOutcomeStripHTML(r)') !== -1 && admSrc.indexOf('class="lwl-outcome"') !== -1,
    'админка («Сейчас играют»): исход выводится перед строкой раунда');

// ── 6. CSS: исход выделен и не ломает узкий экран ─────────────────────────
const css = read('css/pr164-adapter.css');
check(/\.mp-outcome\s*\{[^}]*display:\s*flex/.test(css), 'CSS: блок исхода — flex-строка');
check(/\.mp-outcome\s*\{[^}]*max-width:\s*100%/.test(css), 'CSS: блок исхода не выходит за карточку');
check(css.indexOf('.mp-outcome__label') !== -1 && css.indexOf('.mp-outcome__score') !== -1,
    'CSS: подпись результата и счёт оформлены отдельно');
check(css.indexOf('.mp-outcome[data-mp-result="loss"]') !== -1, 'CSS: поражение выделено своим цветом');
check(css.indexOf('.mp-outcome[data-mp-decided="0"]') !== -1, 'CSS: незакрытый матч выделен отдельно');
check(css.indexOf('.lwl-outcome') !== -1 && css.indexOf('.pp-outcome') !== -1,
    'CSS: отступы исхода в списках и в профиле');

if (failures) {
    console.error('\n' + failures + ' из ' + checks + ' проверок провалено');
    process.exit(1);
}
console.log('\nВсе проверки исхода матча пройдены (' + checks + ')');
