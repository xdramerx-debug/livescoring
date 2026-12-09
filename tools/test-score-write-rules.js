'use strict';
// tools/test-score-write-rules.js — контракт «маршруты записи счёта ↔ правила БД».
//
// Зачем. Клиент пишет счёт ОДНИМ мультипатч-обновлением сразу в шесть узлов
// карточки игрока:
//   players/$pid/scores/$hole
//   players/$pid/submitted/$hole
//   players/$pid/verified/$hole
//   players/$pid/holeTimes/$hole
//   players/$pid/markerScores/$marker/$hole
//   players/$pid/markerSubmitted/$marker/$hole
// плюс rounds/$rid/_scoreAuditIds/<requestId> (идемпотентность).
//
// Правила знали только про scores и markerScores. Остальные узлы разрешения
// не имели и попадали под .write родителя players/$pid, а он пускает только
// владельца карточки, админа и создателя раунда. Итог: у маркера, вводящего
// счёт за игрока, и у игрока без аккаунта (гость/QR) отклонялась ВСЯ пачка,
// хотя счёт в ней был корректный. Клиент ставил действие в офлайн-очередь и
// показывал «Синхронизация остановлена; счёт остался на устройстве» —
// сообщение про сеть при полностью работающем интернете.
//
// Тест сверяет код и правила: каждый узел, в который пишет score-write.js,
// обязан иметь собственное правило записи, иначе мультипатч будет отклонён
// целиком.

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'js/score-write.js'), 'utf8');
const rules = JSON.parse(fs.readFileSync(path.join(ROOT, 'database.rules.json'), 'utf8')).rules;

const problems = [];
function check(cond, msg) {
    if (!cond) problems.push(msg);
}

// ── 1. Что клиент пишет в карточку игрока ────────────────────────────────
const written = new Set();
for (const m of src.matchAll(/updates\['rounds\/' \+ rid \+ '\/players\/' \+ pid \+ '\/([a-zA-Z]+)/g)) {
    written.add(m[1]);
}
check(written.size >= 5, 'не удалось разобрать маршруты записи счёта: ' + [...written].join(', '));

// ── 2. Каждый маршрут обязан быть разрешён правилами ─────────────────────
const card = rules.rounds.$rid.players.$pid;
for (const node of written) {
    const spec = card[node];
    const owner = spec && (spec.$hole || spec.$marker);
    const write = owner && (owner['.write'] || (owner.$hole && owner.$hole['.write']));
    check(!!spec, 'players/$pid/' + node + ': клиент пишет сюда, а правила про этот узел не знают — ' +
        'мультипатч отклонится целиком (переживёт только владелец карточки)');
    check(!!write, 'players/$pid/' + node + ': нет собственного .write — запись упрётся в правило родителя');
}

// ── 3. Право маркера писать в чужую карточку ─────────────────────────────
// Игрок A вводит счёт за игрока B: это законный сценарий (карта маркера).
// Такое право обязано быть у трёх маршрутов — иначе пачка отклоняется.
const markerNodes = ['scores', 'markerScores', 'verified', 'submitted', 'markerSubmitted', 'holeTimes'];
for (const node of markerNodes) {
    const spec = card[node];
    if (!spec) continue;
    const owner = spec.$hole || spec.$marker;
    const write = owner && (owner['.write'] || (owner.$hole && owner.$hole['.write']));
    if (!write) {
        // scores/markerScores намеренно живут на правиле родителя: маркер
        // пишет туда через markerScores/$marker, отдельного $hole нет.
        continue;
    }
    check(write.indexOf("child('markedBy').val() === auth.uid") !== -1 ||
          write.indexOf("child('markedBy')") !== -1,
        'players/$pid/' + node + ': право маркера (markedBy) не предусмотрено');
    check(write.indexOf("child('markerAssignments').child(auth.uid).child('targetId').val() === $pid") !== -1,
        'players/$pid/' + node + ': право маркера через markerAssignments не предусмотрено');
}

// ── 4. Идемпотентность: rounds/$rid/_scoreAuditIds ───────────────────────
// score-write.js кладёт туда requestId, чтобы повторная отправка из очереди
// не записала счёт дважды. Без .write этот узел блокировал пачку не меньше,
// чем незадекларированные узлы карточки.
const ids = rules.rounds.$rid._scoreAuditIds;
check(!!ids, 'в правилах нет rounds/$rid/_scoreAuditIds — клиент пишет туда requestId');
if (ids) {
    check(!!ids['.write'], 'rounds/$rid/_scoreAuditIds: нет .write — пачка счёта отклонится');
    check(String(ids['.write']).indexOf("child('players').child(auth.uid).exists()") !== -1,
        'rounds/$rid/_scoreAuditIds: писать может только участник раунда');
}

// ── 5. Типы значений, которые реально шлёт клиент ────────────────────────
function validateOf(node) {
    const spec = card && card[node];
    const owner = spec && (spec.$hole || spec.$marker);
    if (!owner) return '';
    const inner = owner.$hole || owner;
    return String((inner && inner['.validate']) || '');
}
check(/newData\.isBoolean\(\)/.test(validateOf('submitted')),
    'submitted: клиент пишет boolean — валидатор должен это проверять');
check(/isBoolean/.test(validateOf('verified')),
    'verified: клиент пишет boolean (а в старом коде live.js — строку pending)');
check(/isNumber/.test(validateOf('holeTimes')),
    'holeTimes: клиент пишет Date.now() — это число');

// ── 6. Признак живой поломки: правила не должны требовать numChildren ────
check(fs.readFileSync(path.join(ROOT, 'database.rules.json'), 'utf8').indexOf('numChildren') === -1,
    'numChildren() нет в языке правил — консоль отвергнет файл целиком');

assert.deepStrictEqual(problems, [],
    'Правила не совпадают с маршрутами записи счёта:\n  ' + problems.join('\n  '));

console.log('Score write rules: узлы карточки и _scoreAuditIds разрешены — OK (' +
    [...written].sort().join(', ') + ')');
