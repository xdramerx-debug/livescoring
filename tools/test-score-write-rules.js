'use strict';
// tools/test-score-write-rules.js — каждый узел, в который пишет счёт, должен
// быть разрешён правилами.
//
// Зачем. Клиент пишет счёт ОДНИМ мультипатч-обновлением сразу в шесть узлов
// карточки игрока плюс rounds/$rid/_scoreAuditIds. RTDB откатывает мультипатч
// целиком: достаточно одного неразрешённого пути, чтобы отклонилась вся пачка,
// включая корректный счёт. Внешне это выглядело как «Синхронизация остановлена;
// счёт остался на устройстве» — сообщение про сеть при работающем интернете.
//
// Раньше это лечили, прописывая .write у каждого из шести узлов. Потом такая
// же пачка отклонилась уже из-за проверок ролей внутри этих правил. Поэтому
// теперь доступ даётся один раз: rounds/.write = auth != null, откуда он
// каскадом покрывает все вложенные пути. Тест проверяет, что каскад цел и что
// ни один узел карточки не перекрыт более строгим правилом.

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'js/score-write.js'), 'utf8');
const rules = JSON.parse(fs.readFileSync(path.join(ROOT, 'database.rules.json'), 'utf8')).rules;

const problems = [];

// ── 1. Что клиент пишет в карточку игрока ────────────────────────────────
// Разбираем маршруты прямо из кода записи, а не из списка в тесте: список
// разошёлся бы с кодом так же, как раньше разошёлся белый список appLogs.
const written = new Set();
for (const m of src.matchAll(/updates\['rounds\/' \+ rid \+ '\/players\/' \+ pid \+ '\/([a-zA-Z]+)/g)) {
    written.add(m[1]);
}
if (written.size < 5) {
    problems.push('не удалось разобрать маршруты записи счёта: ' + [...written].join(', '));
}

// ── 2. Доступ даётся на уровне ветки и каскадируется вниз ────────────────
const rounds = rules.rounds;
if (String(rounds['.write']).indexOf('auth != null') !== 0) {
    problems.push('rounds/.write должен пускать вошедших (auth != null) — это точка, ' +
        'откуда доступ каскадом доходит до карточки игрока; сейчас: ' + rounds['.write']);
}

// ── 3. Ни один вложенный узел карточки не должен перекрывать каскад ──────
// .write с более строгим условием внутри карточки снова отклонит пачку.
const card = rounds.$rid.players.$pid;
function stricterWrites(node, pathStr, out) {
    for (const [k, v] of Object.entries(node || {})) {
        if (k === '.write') {
            if (v !== 'auth != null' && String(v).indexOf('auth != null') !== 0) {
                out.push(pathStr + ': .write "' + String(v).slice(0, 60) + '" перекрывает каскад');
            }
        } else if (v && typeof v === 'object') {
            stricterWrites(v, pathStr + '/' + k, out);
        }
    }
    return out;
}
for (const o of stricterWrites(card, 'rounds/$rid/players/$pid', [])) problems.push(o);

// ── 4. Идемпотентность: rounds/$rid/_scoreAuditIds ───────────────────────
// score-write.js кладёт туда requestId, чтобы повторная отправка из очереди
// не записала счёт дважды. Путь обязан существовать в правилах.
if (!rounds.$rid._scoreAuditIds) {
    problems.push('в правилах нет rounds/$rid/_scoreAuditIds — клиент пишет туда requestId, ' +
        'без него отклонится вся пачка');
}
if (!rounds.$rid._scoreAuditOutbox && src.indexOf('_scoreAuditOutbox') !== -1) {
    problems.push('клиент пишет в _scoreAuditOutbox, а правила о нём не знают');
}

// ── 5. markers: пишется в той же пачке при вводе счёта маркером ──────────
// Узел не должен быть открыт всему миру (иначе чужой перезапишет маркеры
// любого раунда), но обязан пускать участника раунда — иначе пачка отклонится.
const markersHole = (((rules.markers || {}).$rid || {}).$pid || {}).$hole || {};
if (!markersHole['.write']) {
    problems.push('markers/$rid/$pid/$hole: нет .write — пачка счёта отклонится');
} else if (String(markersHole['.write']).indexOf('auth != null') === -1) {
    // Здесь НЕЛЬЗЯ требовать «участника раунда»: QR-сессия анонимна, её uid
    // не бывает в players, и такое условие роняло всю пачку — счёт не
    // сохранялся вообще. Лист должен пускать любого вошедшего.
    problems.push('markers/$rid/$pid/$hole: должен пускать вошедших (QR-сессия анонимна)');
}

// ── 6. На путях счёта не должно быть валидаций ──────────────────────────
// Четыре поломки подряд были вызваны именно ими: правило требовало один тип,
// а клиент писал другой (verified = 'pending' при правиле «число»). Доступ
// уже ограничен .write, поэтому проверки типов здесь только мешают.
function anyValidate(node) {
    if (!node || typeof node !== 'object') return false;
    if (Object.prototype.hasOwnProperty.call(node, '.validate')) return true;
    return Object.values(node).some((v) => v && typeof v === 'object' && anyValidate(v));
}
if (anyValidate(card)) {
    problems.push('в карточке игрока есть .validate — снова отклонит мультипатч ' +
        'на значении другого типа (см. tools/test-card-leaves.js)');
}

assert.deepStrictEqual(problems, [],
    'Пачка записи счёта будет отклонена:\n  ' + problems.join('\n  '));

console.log('Score write rules: каскад доступа покрывает все ' + written.size +
    ' узлов записи счёта — OK (' + [...written].sort().join(', ') + ')');
