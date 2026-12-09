'use strict';
// tools/test-score-journal.js — «Журнал раундов» в админке.
//
// Что должен видеть администратор на разборе результата:
//   раунд · дата · тип игры · участники, и по кнопке — логи этого раунда
//   (кто, когда, какая лунка, было → стало).
//
// История вопроса. Вкладка читала ТОЛЬКО узел scoreAudit, который наполняют
// исключительно Cloud Functions. На проде их сознательно нет, поэтому журнал
// был пуст всегда, хотя счёт вводили и каждая правка лунки писалась в
// appLogs/scores. Снаружи это выглядело как «счёт введён, а журнала нет».
//
// Тест держит три вещи, каждая из которых уже ломалась:
//   1. источник — appLogs/scores, а не только scoreAudit;
//   2. отказ чтения scoreAudit (нет прав на день) НЕ отменяет чтения appLogs
//      (раньше Promise.all падал целиком и appLogs даже не читался);
//   3. в списке есть раунд, дата, тип игры, участники и раскрытие логов,
//      а данных для этого хватает в записи события.
//
// Запуск: node tools/test-score-journal.js

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const audit = read('js/admin-score-audit.js');
const html = read('admin.html');
const write = read('js/score-write.js');
const logc = read('js/log-center.js');

const problems = [];

// ── 1. Источник событий ──────────────────────────────────────────────────
if (!/appLogs\/scores/.test(audit)) {
    problems.push('admin-score-audit.js не читает appLogs/scores — при отсутствии ' +
        'Cloud Functions журнал будет пуст всегда, хотя счёт вводят');
}
if (!/readScoreAudit/.test(audit)) {
    problems.push('нет чтения серверного scoreAudit — если функции задеплояют, их события потеряются');
}

// ── 2. Отказ одного источника не отменяет другой ─────────────────────────
// Ключевая поломка: Promise.all по дням scoreAudit падал на permission-denied
// и весь saLoad уходил в catch — appLogs даже не открывался.
if (!/\.catch\(function\(\) \{ return null; \}\)/.test(audit)) {
    problems.push('чтение scoreAudit не изолировано: отказ по одному дню / отсутствие прав ' +
        'снова отменит показ событий из appLogs');
}
if (/Promise\.all\(days\.map\(read\)\)/.test(audit)) {
    problems.push('остался старый Promise.all(days.map(read)) — он падает целиком на первом отказе');
}

// ── 3. Список раундов: обязательные поля ────────────────────────────────
// Раунд, дата, тип игры, участники + раскрытие логов.
const requiredMarkers = [
    ['roundId', /r\.roundId/],
    ['дата', /fmtDate/],
    ['тип игры', /r\.format|r\.mode/],
    ['участники', /r\.players/],
    ['логи раунда', /roundLog|roundRow/]
];
for (const [what, re] of requiredMarkers) {
    if (!re.test(audit)) problems.push('в журнале раундов нет поля «' + what + '»');
}

// Кнопка раскрытия должна существовать и быть описана в разметке операций.
if (!/data-act="saToggle"/.test(audit)) {
    problems.push('нет кнопки раскрытия логов раунда (saToggle)');
}
if (!/root\.saToggle\s*=\s*function/.test(audit)) {
    problems.push('saToggle не определён — кнопка раскрытия не сработает');
}

// ── 4. Разметка вкладки соответствует коду ──────────────────────────────
if (!/id="sa-range"/.test(html)) {
    problems.push('в admin.html нет фильтра периода sa-range — фильтр в коде не найдёт элемент');
}
if (/id="sa-date"/.test(html)) {
    problems.push('в admin.html остался sa-date, которого больше нет в коде');
}
if (!/id="sa-results"/.test(html)) {
    problems.push('в admin.html нет контейнера sa-results');
}

// ── 5. Данные для строки действительно пишутся ───────────────────────────
// Событие должно нести roundId (иначе раунд не собрать), игрока и лунку.
const push = write.slice(write.indexOf('events.push'), write.indexOf('events.push') + 900);
for (const f of ['roundId', 'playerId', 'hole', 'oldScore', 'newScore']) {
    if (!new RegExp('\\b' + f + '\\b').test(push)) {
        problems.push('событие правки лунки не содержит ' + f + ' — строку журнала не собрать');
    }
}
if (!/at:\s*t\b/.test(logc)) problems.push('log-center.js: в записи нет поля at (время)');
if (!/actorName|actorType/.test(logc)) problems.push('log-center.js: нет автора события');

// ── 6. Событие пишется только после успешной записи счёта ───────────────
if (!/update\(updates\)\.then\(function\(\)\s*\{\s*logScoreEvents\(events\)/.test(write)) {
    problems.push('logScoreEvents вызывается не после успешной записи — в журнал попадут ' +
        'правки, которые не сохранились');
}

assert.deepStrictEqual(problems, [],
    'Журнал раундов не покажет правок:\n  ' + problems.join('\n  '));

console.log('Score journal: раунды с датой, типом игры и участниками; ' +
    'логи раскрываются по кнопке; источник — appLogs/scores + scoreAudit — OK');
