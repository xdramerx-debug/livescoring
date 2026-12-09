'use strict';
// tools/test-rules-syntax.js — проверка, что database.rules.json вообще может
// быть сохранён консолью/CLI Firebase.
//
// Зачем. Правила отвергаются целиком, если в них есть хоть один метод, которого
// нет в языке правил. Именно так и случилось: в пяти правилах завершения
// раунда стоял numChildren() — метод клиентского SDK DataSnapshot, которого в
// языке правил НЕ существует. Консоль отвечала:
//   Error saving rules - Line 143: No such method/property 'numChildren'
// и не сохраняла файл. При этом ни один тест этого не замечал: остальные
// проверки правил (test-round-finish-rules.js и др.) просто ищут подстроки в
// тексте и о языке правил ничего не знают.
//
// Язык правил — это НЕ JavaScript. Разрешён только фиксированный набор
// методов RuleDataSnapshot плюс строковые методы contains/beginsWith/endsWith/
// replace (только для строковых значений — wildcard $var тоже строка, см. ниже).
// Документация: https://firebase.google.com/docs/reference/security/database

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const rulesText = fs.readFileSync(path.join(ROOT, 'database.rules.json'), 'utf8');
const rules = JSON.parse(rulesText).rules;

// Методы RuleDataSnapshot, существующие в языке правил.
const SNAPSHOT_METHODS = new Set([
    'child', 'parent', 'hasChild', 'hasChildren', 'exists',
    'getPriority', 'isNumber', 'isString', 'isBoolean', 'val'
]);
// Строковые методы языка правил (вызываются на .val()).
const STRING_METHODS = new Set(['contains', 'beginsWith', 'endsWith', 'replace']);
// Свойство строки — разрешено (newData.child('x').val().length).
const STRING_PROPS = new Set(['length']);

const problems = [];
function scanExpression(expr, where) {
    // Все вызовы вида .метод(
    for (const m of expr.matchAll(/\.([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/g)) {
        const name = m[1];
        if (SNAPSHOT_METHODS.has(name) || STRING_METHODS.has(name)) continue;
        problems.push(where + ': метод .' + name + '() отсутствует в языке правил');
    }
    // Свойства без вызова: допустимо только .length и обращения к auth
    for (const m of expr.matchAll(/\.([a-zA-Z_][a-zA-Z0-9_]*)\b(?!\s*\()/g)) {
        const name = m[1];
        if (STRING_PROPS.has(name)) continue;
        // auth.uid, auth.token, auth.token.xxx — переменные, а не RuleDataSnapshot
        if (m.index >= 4 && /auth\b/.test(expr.slice(Math.max(0, m.index - 12), m.index))) continue;
        if (expr.slice(0, m.index).endsWith('token')) continue;
        // query.orderByChild / query.equalTo — встроенная переменная query
        // (доступна только в .read), её свойства не проверяются как методы.
        if (expr.slice(0, m.index).endsWith('query')) continue;
        problems.push(where + ': свойство .' + name + ' не существует в языке правил');
    }
    // Числовые/логические литералы и сравнения проверять не нужно.
}

function walk(node, trail) {
    for (const key of Object.keys(node || {})) {
        const value = node[key];
        if (key === '.read' || key === '.write' || key === '.validate') {
            // В правилах допустимы не только строки, но и литералы true/false:
            // именно так закрывают узел («$other»: { ".validate": false }).
            if (value === true || value === false) continue;
            if (typeof value !== 'string') {
                problems.push(trail + ' ' + key + ': значение должно быть строкой или true/false');
                continue;
            }
            scanExpression(value, trail + ' ' + key);
        } else if (key === '.indexOn') {
            const ok = typeof key === 'string';
            if (!ok) problems.push(trail + ' .indexOn: неверный тип');
        } else if (key.startsWith('.')) {
            if (!['.read', '.write', '.validate', '.indexOn'].includes(key)) {
                problems.push(trail + ': неизвестная директива ' + key);
            }
        } else {
            walk(value, trail + '/' + key);
        }
    }
}
walk(rules, '');

// Отдельно — то, что консоль отвергает чаще всего.
const forbidden = [
    ['numChildren', 'метод клиентского DataSnapshot, в правилах его нет (используйте hasChildren + сравнение val())'],
    ['snapshot', 'в правилах нет объекта snapshot'],
    ['forEach', 'перебор в языке правил недоступен'],
    ['sort', 'сортировка в языке правил недоступна'],
    ['map', 'перебор в языке правил недоступен'],
    ['filter', 'перебор в языке правил недоступен'],
    ['toLowerCase', 'в языке правил нет строковых преобразований'],
    ['parseInt', 'в языке правил нет parseInt'],
    ['JSON', 'в языке правил нет JSON']
];
for (const [name, why] of forbidden) {
    if (new RegExp('\\.' + name + '\\b').test(rulesText)) {
        problems.push('найден .' + name + ' — ' + why);
    }
}

// Wildcard-переменные ($uid) — СТРОКИ, и строковые методы на них работают.
// Документация Firebase приводит такой пример сама:
//   "rooms": { "$room_id": { "topic": { ".write": "$room_id.contains('public')" } } }
// Поэтому $uid.beginsWith('guest_') — законная конструкция, и консоль её
// принимает (она ругалась только на numChildren в строках 143–155).

assert.deepStrictEqual(problems, [],
    'database.rules.json не будет сохранён Firebase:\n  ' + problems.join('\n  '));

// Контроль: эмулятор должен ловить настоящие ошибки, иначе тест бесполезен.
function collects(expr) {
    const before = problems.length;
    scanExpression(expr, 'probe');
    const got = problems.length > before;
    problems.length = 0;
    return got;
}
assert.ok(collects('root.child("a").numChildren() === 2'), 'numChildren() должен ловиться');
assert.ok(collects('data.forEach(function () {})'), 'forEach должен ловиться');
assert.ok(collects('auth.uid.beginsWith("x")') === false, 'beginsWith у строки — это НЕ ошибка языка');
assert.ok(collects("$uid.beginsWith('guest_')") === false, 'beginsWith на $wildcard допускается (так пишет документация Firebase)');
assert.ok(collects('newData.child("msg").val().length <= 500') === false, '.length — допустимое свойство');

console.log('Rules syntax: только методы языка правил, wildcard-строки и запрещённые вызовы — OK');
