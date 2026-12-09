'use strict';
// tools/test-score-batch-paths.js — проверка КАЖДОГО листа пачки счёта.
//
// Зачем отдельно от test-score-write-rules.js. Тот тест смотрит на карточку
// игрока и на общие выражения. Этот идёт по фактическим маршрутам из
// js/score-write.js — все ветки (карта игрока, карта маркера, снятие счёта,
// турнирный счёт) — и для каждого листа поднимается по дереву правил вверх,
// проверяя, что где-то в предках стоит .write, который пускает вошедшего.
//
// Причина, по которой это понадобилось: RTDB откатывает мультипатч ЦЕЛИКОМ,
// если не пустили хотя бы один лист. Пачка счёта пишет в девять разных мест,
// и одна ролевая проверка на markers/… от лица анонимной QR-сессии отменяла
// корректный счёт в пяти других узлах. Пользователь видел «Синхронизация
// остановлена», а в логе — permission_denied без указания узла.
//
// Поэтому: каждый лист обязан пускать auth != null. Никаких «участник
// раунда» на листьях пачки — QR-сессия анонимна, её uid не бывает в players.
//
// Запуск: node tools/test-score-batch-paths.js

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'js/score-write.js'), 'utf8');
const rules = JSON.parse(fs.readFileSync(path.join(ROOT, 'database.rules.json'), 'utf8')).rules;

// ── 1. Собираем листья пачки прямо из кода ───────────────────────────────
// Все три записи идут через database.ref().update({...}) относительными
// путями от корня базы. Ключи выглядят как конкатенация JS:
//   updates['rounds/' + rid + '/players/' + pid + '/scores/' + hole] = op.score;
// Поэтому берём выражение до "]" и разбираем его по токенам: строковые
// литералы — это сегменты пути, идентификаторы (rid, pid, hole, markerId…) —
// переменные, то есть wildcard.
const leaves = new Set();
for (const m of src.matchAll(/(?:updates|studioUpdates)\[([^\]]+)\]\s*=/g)) {
    leaves.add(m[1]);
}

// 'rounds/' + rid + '/players/' + pid + '/scores/' + hole  ->  rounds/*/players/*/scores/*
function toRulePath(expr) {
    const segs = [];
    for (let tok of expr.split('+')) {
        tok = tok.trim();
        if (!tok) continue;
        const str = /^'([^']*)'$/.exec(tok) || /^"([^"]*)"$/.exec(tok);
        if (str) {
            for (const part of str[1].split('/')) if (part) segs.push(part);
        } else if (/^[A-Za-z_$][\w$]*$/.test(tok)) {
            segs.push('*'); // переменная: rid, pid, hole, markerId, tid, dayId…
        } else {
            return null; // не смогли разобрать — пропускаем такой маршрут
        }
    }
    return segs.join('/');
}

// ── 2. Обход дерева правил: ищем .write в предках ────────────────────────
function writeFor(rulePath) {
    const segs = rulePath.split('/').filter(Boolean);
    const chain = [];
    let node = rules;
    chain.push({ where: '/', node });
    for (const seg of segs) {
        if (!node || typeof node !== 'object') break;
        // wildcard сначала, потом точное имя
        const next = node['$' + seg] || node[seg] ||
            (Object.keys(node).find((k) => k.startsWith('$')) !== undefined
                ? node[Object.keys(node).find((k) => k.startsWith('$'))]
                : null);
        if (!next || typeof next !== 'object') break;
        node = next;
        chain.push({ where: seg, node });
    }
    // .write на любом уровне вверх по цепочке даёт доступ (каскад по ИЛИ)
    for (let i = chain.length - 1; i >= 0; i--) {
        const w = chain[i].node && chain[i].node['.write'];
        if (typeof w === 'string' && w.indexOf('auth != null') !== -1) return true;
    }
    return false;
}

const problems = [];
let checked = 0;
for (const leaf of leaves) {
    const p = toRulePath(leaf);
    if (!p) continue;
    checked++;
    if (!writeFor(p)) problems.push(p + '  ← нет auth != null в предках: лист отклонится, пачка откатится целиком');
}

assert.ok(checked >= 6, 'не удалось собрать маршруты пачки, разобрано: ' + checked + ' из ' + leaves.size);

// ── 3. Ни на одном листе пачки не должно быть ролевого условия ───────────
// Участник раунда / создатель / маркер — от лица анонимной QR-сессии всё это
// ложь. Именно так сломался markers/…, и пачка перестала сохраняться.
const rolePatterns = [/child\('players'\)\.child\(auth\.uid\)\.exists\(\)/, /createdBy/, /markedBy/, /markerAssignments/];
function scanRoles(node, where, acc) {
    if (!node || typeof node !== 'object') return acc;
    const w = node['.write'];
    if (typeof w === 'string') {
        for (const re of rolePatterns) {
            if (re.test(w)) acc.push(where + '  ← ролевое условие ' + re + ' отклонит QR-сессию');
        }
    }
    for (const [k, v] of Object.entries(node)) {
        if (k.startsWith('.')) continue;
        scanRoles(v, where + '/' + k, acc);
    }
    return acc;
}
for (const zone of ['rounds', 'markers']) {
    for (const r of scanRoles(rules[zone], zone, [])) problems.push(r);
}

assert.deepStrictEqual(problems, [],
    'Пачка счёта не пройдёт от лица QR-сессии:\n  ' + problems.join('\n  '));

console.log('Score batch paths: ' + checked + ' листьев пачки, у каждого есть auth != null в предках, ролевых условий нет — OK');
