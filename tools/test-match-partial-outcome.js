#!/usr/bin/env node
// Исход матча, когда раунд завершил ОДИН игрок досрочно (v1.196.1).
//
// Жалоба клуба: в матчевом раунде один игрок завершил свою карточку досрочно
// (матч решён), а второй доиграл все лунки, но его счёт так и остался
// неподтверждённым маркером (соперник ушёл). В этом состоянии:
//   • результат матча НЕ показывался вообще — исход рисуется только у
//     полностью завершённого раунда, а раунд остаётся «активным» (частичный
//     финиш), поэтому на карточке была лишь полоса состояния;
//   • второй игрок в списках выглядел «Завершён», хотя его счёт не подтверждён
//     маркером — это вводило в заблуждение.
//
// Что проверяем:
//   1. pestovoMatchPartialFinish: раунд не завершён, но кто-то закрыл карточку;
//   2. pestovoMatchUnconfirmedPlayers: кто ввёл счёт без подтверждения маркера;
//   3. pestovoMatchOutcomeStripHTML показывает исход у частично завершённого
//      матча (с data-mp-partial), с пометкой «счёт не подтверждён: <имя>» и
//      «раунд не завершён»; у идущего матча исхода по-прежнему нет;
//   4. у завершённого раунда с неподтверждённым счётом пометка есть, а
//      «раунд не завершён» — нет;
//   5. pestovoPlayerMatchOutcome отдаёт partial/unconfirmed → профиль в
//      истории показывает результат и пометку;
//   6. playerHoleStatusText: «Счёт не подтверждён · N лунок» вместо
//      «Завершён», если все лунки сыграны, а маркер их не подтвердил;
//   7. раунд без единого счёта исхода не получает (никаких «Ничья 0/18»);
//   8. список раундов и «Сейчас на поле» показывают исход вместо полосы
//      состояния; CSS для пометки на месте.
//
// Запуск: node tools/test-match-partial-outcome.js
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
        getElementById: () => null,
        createElement: () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } }, setAttribute() {}, addEventListener() {}, appendChild() {} }),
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

// Матч, где A уже выиграл и закрыл карточку на 10-й лунке, а B доиграл все
// 18, но счёт B не подтверждён маркером (A ушёл — markerScores у B пустые).
function earlyFinishRound(extra) {
    const aScores = scores(h => (h <= 10 ? 4 : 0));
    const bScores = scores(() => 6);
    return Object.assign({
        format: 'Match Play 1v1', mode: 'group', startHole: 1, holeRange: '1-18',
        status: 'active', partialFinish: true,
        participantsList: ['a', 'b'],
        finishedPlayers: { a: { at: 5000, name: 'Анохин Пётр', forced: false, holesPlayed: 10, gross: 40 } },
        players: {
            a: { name: 'Анохин Пётр', markedBy: 'b', scores: aScores, markerScores: { b: Object.assign({}, aScores) } },
            b: { name: 'Белов Иван', markedBy: 'a', scores: bScores, markerScores: {} }
        }
    }, extra || {});
}

// ── 1. Признаки частичного финиша и неподтверждённого счёта ───────────────
(function () {
    const round = earlyFinishRound();
    check(sandbox.pestovoMatchPartialFinish(round) === true,
        'раунд не завершён, но карточку закрыл один игрок — это частичный финиш');

    const done = earlyFinishRound({ status: 'completed', completedAt: 9000, partialFinish: false });
    check(sandbox.pestovoMatchPartialFinish(done) === false,
        'у завершённого раунда частичного финиша нет');

    const live = earlyFinishRound();
    delete live.partialFinish;
    delete live.finishedPlayers;
    check(sandbox.pestovoMatchPartialFinish(live) === false,
        'идущий матч без закрытых карточек — не частичный финиш');

    const pending = sandbox.pestovoMatchUnconfirmedPlayers(round);
    check(pending.length === 1 && pending[0].pid === 'b',
        'неподтверждённый счёт найден у второго игрока: ' + JSON.stringify(pending.map(x => x.name)));
    check(pending[0] && pending[0].pending === 18, 'у него 18 неподтверждённых лунок');
    check(pending.every(x => x.pid !== 'a'), 'счёт первого игрока подтверждён маркером и в список не попал');

    const livePending = sandbox.pestovoMatchUnconfirmedPlayers(Object.assign({}, live, {
        players: {
            a: { name: 'Анохин Пётр', markedBy: 'b', scores: { 1: 4 }, markerScores: { b: { 1: 4 } } },
            b: { name: 'Белов Иван', markedBy: 'a', scores: { 1: 5 }, markerScores: { a: { 1: 5 } } }
        }
    }));
    check(livePending.length === 0, 'подтверждённые лунки неподтверждёнными не считаются');
})();

// ── 2. Исход у частично завершённого матча ────────────────────────────────
(function () {
    const round = earlyFinishRound();
    const html = sandbox.pestovoMatchOutcomeStripHTML(round);
    check(!!html, 'исход матча показывается, хотя раунд ещё не завершён');
    check(html.indexOf('mp-outcome') !== -1, 'это блок исхода, а не полоса состояния');
    check(html.indexOf('Победа — Анохин Пётр') !== -1, 'подписан победитель матча');
    check(html.indexOf('10 &amp; 8') !== -1 || html.indexOf('10 & 8') !== -1, 'показан счёт матча 10 & 8');
    check(html.indexOf('data-mp-partial="1"') !== -1, 'исход помечен как незавершённый раунд');
    check(html.indexOf('счёт не подтверждён: Белов И.') !== -1, 'видно, чей счёт не подтверждён маркером');
    check(html.indexOf('раунд не завершён') !== -1, 'видно, что раунд не завершён');

    // Тот же раунд, но счёт подтверждён: пометки о неполном счёте нет.
    const confirmed = earlyFinishRound();
    confirmed.players.b.markerScores = { a: Object.assign({}, confirmed.players.b.scores) };
    const confirmedHtml = sandbox.pestovoMatchOutcomeStripHTML(confirmed);
    check(confirmedHtml.indexOf('счёт не подтверждён') === -1, 'подтверждённый счёт не помечается');
    check(confirmedHtml.indexOf('data-mp-partial="1"') !== -1, 'раунд всё равно помечен незавершённым');

    // Идущий матч — исхода нет (там полоса состояния).
    const live = earlyFinishRound();
    delete live.partialFinish;
    delete live.finishedPlayers;
    check(sandbox.pestovoMatchOutcomeStripHTML(live) === '', 'у идущего матча исхода нет');

    // Раунд на удары — исхода нет даже при частичном финише.
    const stroke = earlyFinishRound({ format: 'Stroke Play' });
    check(sandbox.pestovoMatchOutcomeStripHTML(stroke) === '', 'у раунда на удары исхода нет');

    // Ни одной сыгранной лунки — исхода нет.
    const empty = earlyFinishRound();
    empty.players.a.scores = {};
    empty.players.b.scores = {};
    check(sandbox.pestovoMatchOutcomeStripHTML(empty) === '', 'без единого счёта исхода нет');
})();

// ── 3. Завершённый раунд с неподтверждённым счётом ────────────────────────
(function () {
    const done = earlyFinishRound({ status: 'completed', completedAt: 9000, partialFinish: false });
    done.finishedPlayers.b = { at: 9000, name: 'Белов Иван' };
    const html = sandbox.pestovoMatchOutcomeStripHTML(done);
    check(html.indexOf('счёт не подтверждён: Белов И.') !== -1,
        'у завершённого раунда неподтверждённый счёт тоже виден');
    check(html.indexOf('раунд не завершён') === -1, 'но «раунд не завершён» не пишется');
    check(html.indexOf('data-mp-partial') === -1, 'и признака частичного финиша нет');

    const full = earlyFinishRound({ status: 'completed', completedAt: 9000, partialFinish: false });
    full.players.b.markerScores = { a: Object.assign({}, full.players.b.scores) };
    full.finishedPlayers.b = { at: 9000, name: 'Белов Иван' };
    const fullHtml = sandbox.pestovoMatchOutcomeStripHTML(full);
    check(fullHtml.indexOf('mp-outcome__note') === -1, 'при подтверждённом счёте пометки нет');
})();

// ── 4. Исход с точки зрения игрока + карточка профиля ────────────────────
(function () {
    const round = earlyFinishRound();
    const forA = sandbox.pestovoPlayerMatchOutcome(round, 'a', round.players.a);
    const forB = sandbox.pestovoPlayerMatchOutcome(round, 'b', round.players.b);
    check(forA && forA.result === 'win' && forA.scoreText === '10 & 8', 'у первого игрока победа 10 & 8');
    check(forB && forB.result === 'loss', 'у второго — поражение');
    check(forA && forA.partial === true, 'в записи истории отмечено, что раунд не завершён');
    check(forA && Array.isArray(forA.unconfirmed) && forA.unconfirmed.indexOf('Белов Иван') !== -1,
        'в записи истории видно, чей счёт не подтверждён');

    const card = sandbox.renderPlayerMatchOutcomeHTML(forA);
    check(card.indexOf('Победа') !== -1 && card.indexOf('10 &amp; 8') !== -1, 'карточка профиля: результат и счёт');
    check(card.indexOf('счёт не подтверждён: Белов И.') !== -1, 'карточка профиля: пометка о неподтверждённом счёте');
    check(card.indexOf('раунд не завершён') !== -1, 'карточка профиля: пометка о незавершённом раунде');

    const entry = sandbox.roundHistoryEntry('rid-1', round, round.players.a,
        sandbox.calcRoundStats(round.players.a.scores, 0, 0, sandbox.getRoundOrder(round)),
        round.players.a.scores, 'a');
    check(entry.match && entry.match.partial === true && entry.match.unconfirmed.length === 1,
        'запись истории хранит пометки о незавершённом раунде и неподтверждённом счёте');
})();

// ── 5. Статус игрока в списках ────────────────────────────────────────────
(function () {
    const round = earlyFinishRound();
    const order = sandbox.getRoundOrder(round);
    const statsA = sandbox.calcRoundStats(round.players.a.scores, 0, 0, order);
    const statsB = sandbox.calcRoundStats(round.players.b.scores, 0, 0, order);
    const txtB = sandbox.playerHoleStatusText(round, 'b', round.players.b, statsB, order);
    check(/Счёт не подтверждён/.test(txtB), 'доигравший без подтверждения маркера: «' + txtB + '»');
    check(txtB.indexOf('18') !== -1, 'в статусе видно число неподтверждённых лунок');
    check(txtB.indexOf('Завершён') === -1, 'и это не «Завершён»');

    const txtA = sandbox.playerHoleStatusText(round, 'a', round.players.a, statsA, order);
    // В тестовой песочнице t() отдаёт ключ, в браузере — «Завершён».
    check(txtA === 'finished_f' || txtA.indexOf('Завершил') !== -1 || txtA.indexOf('Завершён') !== -1,
        'закрывший карточку игрок остаётся завершённым: «' + txtA + '»');

    // Всё подтверждено — обычное «Завершён».
    const okRound = earlyFinishRound();
    okRound.players.b.markerScores = { a: Object.assign({}, okRound.players.b.scores) };
    const okStats = sandbox.calcRoundStats(okRound.players.b.scores, 0, 0, order);
    const okTxt = sandbox.playerHoleStatusText(okRound, 'b', okRound.players.b, okStats, order);
    check(okTxt.indexOf('Счёт не подтверждён') === -1, 'подтверждённый счёт — без пометки: «' + okTxt + '»');

    // Идёт игра — обычная текущая лунка.
    const live = earlyFinishRound();
    delete live.finishedPlayers;
    delete live.partialFinish;
    live.players.b.scores = { 1: 5, 2: 6, 3: 5 };
    const liveStats = sandbox.calcRoundStats(live.players.b.scores, 0, 0, order);
    const liveTxt = sandbox.playerHoleStatusText(live, 'b', live.players.b, liveStats, order);
    check(/^(hole|Лунка) /.test(liveTxt), 'идущий игрок по-прежнему «' + liveTxt + '»');
})();

// ── 6. Списки и стили ─────────────────────────────────────────────────────
(function () {
    const app = read('js/app.js');
    check(/pestovoMatchOutcomeStripHTML\(r\)/.test(app),
        '«Сейчас на поле»: сначала пробуем исход, потом полосу состояния');
    const lb = read('js/leaderboard.js');
    check(/pestovoMatchOutcomeStripHTML\(r\)/.test(lb), '«Все раунды» рисуют исход');

    const css = read('css/pr164-adapter.css');
    check(/\.mp-outcome__note\s*\{/.test(css), 'CSS: пометка у исхода оформлена');
    check(/data-mp-partial="1"/.test(css), 'CSS: незавершённый исход выделен пунктиром');
    check(/flex:\s*1 1 100%/.test(css), 'CSS: пометка переносится на свою строку');
})();

if (failures) {
    console.error('\nПровалено проверок: ' + failures + ' из ' + checks);
    process.exit(1);
}
console.log('\nВсе проверки исхода матча при досрочном финише пройдены (' + checks + ')');
