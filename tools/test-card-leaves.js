'use strict';
// tools/test-card-leaves.js — каждый узел карточки игрока, куда пишет клиент,
// должен быть ОПИСАН в правилах с валидацией своего типа.
//
// Зачем. Счёт пишется одним мультипатчем сразу в несколько узлов карточки.
// Если для узла нет правила, действует родительское (.write уже даёт доступ),
// но любая ОШИБКА В ТИПЕ на соседнем узле роняет всю пачку. Так и вышло:
//
//   live.js писал verified/<hole> = 'pending'  (строка),
//   а правило на scores требовало число 1..20,
//   → update at / failed: permission_denied.
//
// Поэтому у каждого узла карточки должно быть СВОЁ правило, описывающее
// реальный тип: verified бывает true/false/'pending', scores — только число.
//
// Запуск: node tools/test-card-leaves.js

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const rules = JSON.parse(fs.readFileSync(path.join(ROOT, 'database.rules.json'), 'utf8')).rules;
const card = rules.rounds.$rid.players.$pid;

const problems = [];

// ── 1. Состав карточки по факту записи из кода ───────────────────────────
// Разбираем js/score-write.js и js/live.js: ищем updates['.../<node>/...'].
const written = {}; // node -> Set(примеров значения)

function scan(file) {
    const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
    // updates['rounds/' + rid + '/players/' + pid + '/NODE/...
    const re = /updates\[[^\]]*\/players\/[^\]]*?\/([a-zA-Z]+)[/'"]/g;
    for (const m of src.matchAll(re)) {
        const node = m[1];
        written[node] = written[node] || new Set();
        written[node].add(file);
    }
    // Значения: ищем присваивания рядом, чтобы понять тип
    const vre = /\/players\/[^\]]*?\/([a-zA-Z]+)[^\]]*\]\s*=\s*([^;\n]+)/g;
    for (const m of src.matchAll(vre)) {
        const node = m[1];
        const val = m[2].trim();
        written[node] = written[node] || new Set();
        if (/^'pending'|^"pending"/.test(val)) written[node].add('STRING(pending)');
        else if (/^(true|false)\b/.test(val)) written[node].add('BOOLEAN');
        else if (/^null\b/.test(val)) written[node].add('null');
        else if (/^(Date\.now\(\)|now|savedAt)/.test(val)) written[node].add('NUMBER(время)');
        else if (/^\(.*===|^\(.*!==/.test(val)) written[node].add('BOOLEAN(сверка)');
        else if (/^op\.score|^score/.test(val)) written[node].add('NUMBER(счёт)');
    }
}
scan('js/score-write.js');
scan('js/live.js');

const expected = ['scores', 'markerScores', 'verified', 'submitted', 'markerSubmitted', 'holeTimes'];
for (const node of expected) {
    if (!card[node]) {
        problems.push('в правилах нет узла players/$pid/' + node +
            ' — клиент туда пишет, тип не проверяется, мультипатч может отклониться');
    }
}

// ── 2. Типы должны совпадать с тем, что реально пишет клиент ─────────────
function validateOf(node) {
    // .validate может стоять на узле или на его $wildcard-детях
    const n = card[node] || {};
    let out = [];
    if (n['.validate']) out.push(n['.validate']);
    for (const [k, v] of Object.entries(n)) {
        if (k.startsWith('.') || !v || typeof v !== 'object') continue;
        if (v['.validate']) out.push(v['.validate']);
        for (const [k2, v2] of Object.entries(v)) {
            if (k2.startsWith('.') || !v2 || typeof v2 !== 'object') continue;
            if (v2['.validate']) out.push(v2['.validate']);
        }
    }
    return out.join(' && ');
}

// scores — всегда число 1..20, строка или true здесь недопустимы
const scoresV = validateOf('scores');
if (!/isNumber/.test(scoresV)) problems.push('scores: нет проверки на число');
if (!/<= 20/.test(scoresV)) problems.push('scores: нет верхней границы');

// verified — булево ИЛИ 'pending'. Это ровно та ошибка, что роняла пачку.
const verifiedV = validateOf('verified');
if (!verifiedV) {
    problems.push('verified: НЕТ валидации — а live.js пишет туда строку \'pending\' ' +
        'вперемешку с true/false; без своего правила тип не описан');
} else if (!/isBoolean/.test(verifiedV) || !/isString/.test(verifiedV)) {
    problems.push('verified: должна быть допустима строка (клиент пишет \'pending\') и булево; ' +
        'сейчас: ' + verifiedV);
}

// submitted/markerSubmitted — только булево
for (const node of ['submitted', 'markerSubmitted']) {
    const v = validateOf(node);
    if (!v) problems.push(node + ': нет валидации (клиент пишет true/false и null)');
    else if (!/isBoolean/.test(v)) problems.push(node + ': должна быть допустима только булево; сейчас: ' + v);
}

// holeTimes — число (метка времени)
const ht = validateOf('holeTimes');
if (!ht) problems.push('holeTimes: нет валидации (клиент пишет Date.now())');
else if (!/isNumber/.test(ht)) problems.push('holeTimes: должно быть число; сейчас: ' + ht);

assert.deepStrictEqual(problems, [],
    'Типы узлов карточки не совпадают с тем, что пишет клиент:\n  ' + problems.join('\n  '));

const nodes = Object.keys(written).filter((k) => card[k]);
console.log('Card leaves: ' + nodes.length + ' узлов карточки описаны с верным типом (' +
    nodes.sort().join(', ') + ') — OK');
