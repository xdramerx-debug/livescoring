'use strict';
// tools/test-score-journal-source.js — «Журнал счёта» обязан показывать правки,
// даже когда Cloud Functions не задеплоены.
//
// История. Вкладка «Журнал счёта» читала ТОЛЬКО узел scoreAudit. Его наполняют
// исключительно Cloud Functions, а на проде их сознательно нет — всё работает
// без сервера. Поэтому журнал был пуст всегда, хотя счёт вводили и каждая
// правка лунки писалась в appLogs/scores (js/score-write.js → pestovoLogScores).
// Снаружи это выглядело как «счёт введён, а журнал ничего не показывает».
//
// Тест следит за тремя вещами:
//   1. резервное чтение appLogs/scores существует и вызывается, когда
//      серверный scoreAudit пуст;
//   2. запись appLogs содержит поля, без которых строку не построить
//      (игрок, лунка, было → стало, время);
//   3. источник честно подписан в интерфейсе, чтобы пустой журнал нельзя было
//      спутать с «правок не было».
//
// Запуск: node tools/test-score-journal-source.js

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const audit = read('js/admin-score-audit.js');
const write = read('js/score-write.js');
const logc = read('js/log-center.js');

const problems = [];

// ── 1. Резервное чтение из appLogs/scores ────────────────────────────────
if (!/appLogs\/scores/.test(audit)) {
    problems.push('admin-score-audit.js не читает appLogs/scores — при пустом ' +
        'scoreAudit журнал будет пуст, хотя счёт вводят (Cloud Functions на проде нет)');
}
if (!/serverEntries\.length/.test(audit) || !/fromAppLogs/.test(audit)) {
    problems.push('нет ветки: серверные записи есть → показать их, иначе взять appLogs');
}

// ── 2. Клиент действительно пишет событие на каждую правку ───────────────
// score-write.js: logScoreEvents внутри .then после update — то есть только
// после УСПЕШНОЙ записи счёта.
if (!/function logScoreEvents/.test(write)) {
    problems.push('score-write.js: нет logScoreEvents — правки лунок не журналируются');
}
const afterUpdate = /return database\.ref\(\)\.update\(updates\)\.then\(function\(\)\s*\{\s*logScoreEvents\(events\)/.test(write);
if (!afterUpdate) {
    problems.push('score-write.js: logScoreEvents должен вызываться после успешной записи счёта, ' +
        'иначе в журнал попадут правки, которые не сохранились');
}

// ── 3. Событие несёт всё, без чего строку не построить ───────────────────
// Эти поля читает fromAppLogs() и выводит render(): игрок, лунка, было,
// стало, время, автор.
const needed = ['playerId', 'hole', 'oldScore', 'newScore'];
for (const f of needed) {
    if (!new RegExp('\\b' + f + '\\b').test(write.slice(write.indexOf('events.push'), write.indexOf('events.push') + 900))) {
        problems.push('событие правки лунки не содержит поля ' + f + ' — строка журнала будет неполной');
    }
}
if (!/at:\s*t\b/.test(logc)) {
    problems.push('log-center.js: в записи нет поля at — журнал не отсортировать по времени');
}
if (!/actorName|actorType/.test(logc)) {
    problems.push('log-center.js: нет автора события');
}

// ── 4. Источник честно подписан ──────────────────────────────────────────
// Пустой список должен объяснять, ОТКУДА читали, а не выглядеть как
// «действий не было вовсе».
if (!/fromAppLogs.*записаны с устройства|записаны с устройства.*fromAppLogs/s.test(audit) &&
    !/from the app log, written on the device/.test(audit)) {
    problems.push('render(): у списка нет подписи источника (appLogs или сервер)');
}
if (!/readFailed/.test(audit)) {
    problems.push('render(): нет отдельного текста на случай «нет прав на чтение журнала» — ' +
        'иначе отсутствие прав выглядит как «правок не было»');
}

// ── 5. Категория события совпадает с той, что читаем ─────────────────────
// Если клиент начнёт писать в другую категорию, чтение appLogs/scores
// перестанет что-либо находить.
if (!/root\.pestovoLogScores/.test(write)) {
    problems.push('score-write.js: событие пишется не через pestovoLogScores — ' +
        'категория может не совпасть с appLogs/scores');
}
if (!/'scores'/.test(logc) || !/appLogs/.test(logc)) {
    problems.push('log-center.js: нет категории scores или узла appLogs');
}

assert.deepStrictEqual(problems, [],
    'Журнал счёта не увидит правок:\n  ' + problems.join('\n  '));

console.log('Score journal source: резервное чтение appLogs/scores есть, событий с полями хватает — OK');
