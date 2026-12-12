'use strict';
// tools/test-rules-simple.js — правила должны быть ПРОСТЫМИ и рабочими.
//
// История. Правила базы несколько раз оказывались сложнее, чем нужно, и
// каждая сложность оборачивалась поломкой ввода счёта:
//   • numChildren() — метода нет в языке правил, консоль отвергала файл;
//   • newData.child('...') на дочернем пути — newData там не раунд, а строка;
//   • data.parent().parent() на разной глубине вёл на разные узлы;
//   • проверки uid на уровне категории вместо уровня записи;
//   • белый список полей appLogs, который разошёлся с клиентом (ver/lang/dev).
//
// Поэтому действует правило: доступ к данным даётся по ФАКТУ ВХОДА, а не по
// роли. Роли (создатель, маркер, админ) не проверяются в правилах — иначе
// снова появится выражение, которое ломается на новой глубине или новом поле.
//
// Тест защищает эту простоту: он падает, если в правилах снова появляются
// ролевые проверки, обращения к чужой глубине или белые списки полей.

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const raw = fs.readFileSync(path.join(ROOT, 'database.rules.json'), 'utf8');
const rules = JSON.parse(raw).rules;

const problems = [];

// ── 1. Язык правил: только реально существующие методы ───────────────────
for (const bad of ['numChildren', 'forEach', 'parseInt', 'toLowerCase']) {
    if (raw.indexOf(bad) !== -1) problems.push(bad + '() нет в языке правил — консоль отвергнет файл');
}

// ── 2. Никаких ролевых проверок в путях, куда пишет счёт ─────────────────
// Роли ломались три раза подряд. Доступ к записи счёта — только auth != null.
const rounds = rules.rounds;
const players = rounds.$rid.players.$pid;
const rolesFragments = [
    "child('createdBy')",
    "child('markedBy')",
    "child('markerAssignments')",
    "child('admin')",
    "child('role')"
];

function allWrites(node, pathStr, out) {
    for (const [k, v] of Object.entries(node || {})) {
        if (k === '.write') out.push([pathStr, v]);
        else if (v && typeof v === 'object') allWrites(v, pathStr + '/' + k, out);
    }
    return out;
}

const writes = allWrites(rounds, 'rounds', [])
    .concat(allWrites(rules.markers, 'markers', []))
    .concat(allWrites(rules.appLogs, 'appLogs', []));

for (const [pathStr, expr] of writes) {
    // Массовое удаление маркеров не даёт права записывать ветку.
    if (pathStr === 'markers' || pathStr === 'markers/$rid') {
        assert.strictEqual(expr, rules.scoreAudit['.write'], 'только административная очистка');
        continue;
    }
    if (expr === 'auth != null') continue;
    const e = String(expr);
    // Ветка мастера турниров — второй способ входа (свои токены, без Firebase-
    // сессии). Она ДОБАВЛЯЕТ доступ, а не отнимает, поэтому разрешена отдельно.
    if (/^auth\.uid === 'tournament-master' && auth\.token\.tournamentMaster === true/.test(e)) continue;
    if (e.indexOf('auth != null') !== 0) {
        problems.push(pathStr + ': .write должен начинаться с "auth != null" — ' +
            'сейчас: ' + String(expr).slice(0, 80));
    }
    for (const frag of rolesFragments) {
        if (String(expr).indexOf(frag) !== -1) {
            problems.push(pathStr + ': ролевая проверка ' + frag + ' — она уже трижды ' +
                'ломала ввод счёта. Доступ к записи должен быть просто auth != null');
        }
    }
}

// ── 3. Карточка игрока: доступ без валидаций ─────────────────────────────
// Раньше здесь стояли проверки типа счёта. Именно они и ломали ввод:
// live.js пишет verified = 'pending' (строку), а правило требовало число,
// и RTDB откатывал мультипатч целиком. Доступ даёт .write, а не .validate.
assert.ok(players, 'нет узла rounds/$rid/players/$pid');
assert.strictEqual(players['.write'], 'auth != null',
    'запись в карточку игрока — по факту входа, без ролей');
assert.ok(!Object.prototype.hasOwnProperty.call(players, '.validate'),
    'на карточке игрока не должно быть .validate — проверки типов ломали пачку счёта');
for (const node of ['scores', 'markerScores', 'verified']) {
    const v = players[node];
    assert.ok(!v || typeof v !== 'object' || !Object.keys(v).some((k) => k === '.validate' || (v[k] && v[k]['.validate'])),
        node + ': валидация внутри — снова отклонит значение другого типа');
}

// ── 4. appLogs: без белых списков полей ──────────────────────────────────
// Любой список полей рано или поздно разойдётся с клиентом: клиент допишет
// поле, а правила (с $other:false) начнут отклонять ВСЮ запись. Так и вышло
// с ver/lang/dev. Теперь пишется что угодно, лишь бы от вошедшего.
const appLogs = rules.appLogs;
assert.strictEqual(appLogs['.write'], 'auth != null', 'appLogs: писать может любой вошедший');
assert.ok(!appLogs.$cat || !appLogs.$cat.$id || !appLogs.$cat.$id.$other,
    'appLogs не должен содержать белый список полей ($other:false) — он отклоняет записи ' +
    'из-за любого нового поля, добавленного на клиенте');
assert.ok(appLogs.$cat && appLogs.$cat['.indexOn'],
    'appLogs/$cat/.indexOn обязан остаться: без него админка читает журнал полным перебором');

// ── 5. Завершение раунда: доступ, а не проверка значения ─────────────────
// Проверка «сдали все» через сравнение наборов в языке правил невыразима
// (val() на узле с детьми возвращает sentinel), а сверка status со списком
// значений отклоняла создание и закрытие раунда. Считаем это клиентской
// ответственностью, правила держим на уровне доступа.
const status = rounds.$rid.status;
assert.ok(!status || !status['.validate'],
    'status не должен валидироваться списком значений — это отклоняло закрытие раунда');

assert.deepStrictEqual(problems, [], 'Правила снова усложнились:\n  ' + problems.join('\n  '));

console.log('Rules simple: доступ по факту входа, без ролей и белых списков — OK (' +
    writes.length + ' правил записи проверено)');
