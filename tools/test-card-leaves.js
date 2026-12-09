'use strict';
// tools/test-card-leaves.js — на путях счёта НЕ должно быть .validate.
//
// Почему так. Ввод счёта ломался четыре раза подряд, и каждый раз причиной
// была валидация, а не доступ:
//
//   1. markers/$rid/$pid/$hole  — требовала «участника раунда», а QR-сессия
//      анонимна: её uid не бывает в players;
//   2. appLogs                  — белый список полей + $other:false, клиент
//      дописал ver/lang/dev;
//   3. scores/$hole             — требовала число, а live.js пишет verified =
//      'pending' (строка);
//   4. verified/$hole           — описана как boolean, клиент пишет 'pending'.
//
// Общий знаменатель: клиент пишет в один узел значения РАЗНЫХ типов
// (true/false/'pending', число/null, время/строка), а правило требует один.
// RTDB откатывает мультипатч целиком, поэтому одна такая проверка отменяет
// корректный счёт во всех остальных узлах пачки.
//
// Правило, которое работает: доступ даёт .write (auth != null), а тип данных
// не ограничивается. Счёт — это данные игрока, а не поле авторизации.
//
// Тест падает, если на путях счёта снова появится .validate.
//
// Запуск: node tools/test-card-leaves.js

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const rules = JSON.parse(fs.readFileSync(path.join(ROOT, 'database.rules.json'), 'utf8')).rules;

const problems = [];

// ── 1. Пути счёта: ни одной валидации ────────────────────────────────────
// Собираем ВСЕ узлы под rounds/$rid и проверяем каждый на .validate.
function collectValidates(node, where, out) {
    if (!node || typeof node !== 'object') return out;
    if (Object.prototype.hasOwnProperty.call(node, '.validate')) {
        out.push({ where, expr: node['.validate'] });
    }
    for (const [k, v] of Object.entries(node)) {
        if (k.startsWith('.')) continue;
        collectValidates(v, where + '/' + k, out);
    }
    return out;
}

const rid = rules.rounds && rules.rounds.$rid;
assert.ok(rid, 'в правилах нет rounds/$rid');

for (const v of collectValidates(rid, 'rounds/$rid', [])) {
    problems.push(v.where + ': .validate "' + String(v.expr).slice(0, 60) + '" — ' +
        'проверка типа на пути счёта; клиент пишет сюда разные типы ' +
        '(true/false/\'pending\'/число/null), и отказ откатит всю пачку');
}

// ── 2. Доступ к карточке игрока — по факту входа ─────────────────────────
const card = rid.players && rid.players.$pid;
assert.ok(card, 'в правилах нет rounds/$rid/players/$pid — карточку некуда писать');
if (String(card['.write']).indexOf('auth != null') !== 0) {
    problems.push('players/$pid/.write должен быть "auth != null" (QR-сессия анонимна, ' +
        'её uid не бывает в players); сейчас: ' + card['.write']);
}

// ── 3. Ни одного ролевого условия на путях счёта ────────────────────────
// «Участник раунда», «создатель», «маркер» — от лица анонимной сессии ложь.
const rolePatterns = [
    /child\('players'\)\.child\(auth\.uid\)\.exists\(\)/,
    /child\('createdBy'\)/,
    /child\('markedBy'\)/,
    /child\('markerAssignments'\)/
];
function collectWrites(node, where, out) {
    if (!node || typeof node !== 'object') return out;
    if (typeof node['.write'] === 'string') out.push({ where, expr: node['.write'] });
    for (const [k, v] of Object.entries(node)) {
        if (k.startsWith('.')) continue;
        collectWrites(v, where + '/' + k, out);
    }
    return out;
}
for (const w of collectWrites({ rounds: rules.rounds, markers: rules.markers }, 'x', [])) {
    for (const re of rolePatterns) {
        if (re.test(w.expr)) {
            problems.push(w.where + ': ролевое условие ' + re + ' — отклонит QR-сессию');
        }
    }
}

// ── 4. Контроль: клиент действительно пишет в эти узлы ──────────────────
// Если клиент перестанет писать в cards, тест должен об этом сказать, а не
// молча проходить.
const sw = fs.readFileSync(path.join(ROOT, 'js/score-write.js'), 'utf8');
const cardNodes = new Set();
for (const m of sw.matchAll(/\/players\/' \+ \w+ \+ '\/([a-zA-Z]+)/g)) cardNodes.add(m[1]);
if (cardNodes.size < 4) {
    problems.push('не удалось разобрать узлы карточки из js/score-write.js: ' +
        [...cardNodes].join(', '));
}

assert.deepStrictEqual(problems, [],
    'На путях счёта снова появились проверки, которые ломают ввод:\n  ' + problems.join('\n  '));

console.log('Card leaves: на путях счёта нет валидаций, доступ по auth != null — OK (' +
    cardNodes.size + ' узлов карточки: ' + [...cardNodes].sort().join(', ') + ')');
