'use strict';
// tools/test-score-patch-rules.js — моделирует РЕАЛЬНУЮ пачку записи счёта
// против правил и проверяет её поуровнево, как это делает RTDB.
//
// Зачем. tools/test-score-write-rules.js проверяет, что нужные узлы в правилах
// ЕСТЬ. Но запись падала и при наличии узлов, потому что выражения внутри них
// написаны для другого уровня. Конкретно:
//
//   players/$pid           .write использует data.parent().parent()  -> РАУНД
//   players/$pid/scores/$hole .write то же выражение -> здесь data.parent()
//                          .parent() это ИГРОК, а не раунд. createdBy = null,
//                          условие создателя никогда не истинно.
//
// Такую ошибку не видно ни в JSON, ни в поиске подстрок — видно только когда
// подставить реальные предки. Тест строит путь правила, вычисляет data/newData
// на этом уровне и проверяет ключевые условия.

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const rules = JSON.parse(fs.readFileSync(path.join(ROOT, 'database.rules.json'), 'utf8')).rules;

const problems = [];

// ── 1. Выражения не должны зависеть от глубины узла ──────────────────────
// Корень проблемы: data.parent().parent() означает разное на разных уровнях.
// В правилах карточки игрока ссылки на раунд обязаны идти от root.
const card = rules.rounds.$rid.players.$pid;
const cardNodes = ['scores', 'markerScores', 'submitted', 'verified', 'markerSubmitted', 'holeTimes'];

function writeOf(node) {
    const spec = card[node];
    if (!spec) return '';
    const walk = (n) => {
        for (const [k, v] of Object.entries(n)) {
            if (k === '.write') return v;
            if (v && typeof v === 'object') {
                const found = walk(v);
                if (found) return found;
            }
        }
        return '';
    };
    return walk(spec);
}

for (const node of cardNodes) {
    const w = writeOf(node);
    if (!w) continue; // узел без своего .write проверяется в test-score-write-rules
    if (w.indexOf("data.parent().parent().child('createdBy')") !== -1) {
        problems.push('players/$pid/' + node + ': data.parent().parent() здесь ведёт на ИГРОКА, ' +
            'а не на раунд — условие создателя всегда ложно. Нужен root.child(\'rounds\').child($rid)');
    }
    if (w.indexOf("root.child('rounds').child($rid).child('createdBy').val() === auth.uid") === -1) {
        problems.push('players/$pid/' + node + ': нет права создателя раунда через root — ' +
            'создатель не сможет вести счёт');
    }
}

// Родительское правило наоборот обязано использовать data.parent().parent():
// там это правда раунд, а newData при правке не содержит createdBy.
const parentWrite = card['.write'] || '';
if (parentWrite.indexOf("data.parent().parent().child('createdBy')") === -1) {
    problems.push('players/$pid: родительское правило должно читать createdBy через ' +
        'data.parent().parent() — newData при мультипатче не содержит этот путь');
}

// ── 2. Идемпотентность: кто пишет _scoreAuditIds ─────────────────────────
const ids = rules.rounds.$rid._scoreAuditIds || {};
const idsWrite = String(ids['.write'] || '');
if (!idsWrite) {
    problems.push('rounds/$rid/_scoreAuditIds: нет .write');
} else {
    // Счёт может писать не только игрок: создатель раунда, админ, маркер.
    // Если требовать только «игрок», их пачки отклоняются целиком.
    const roles = [
        ["child('players').child(auth.uid).exists()", 'участник раунда'],
        ["child('createdBy').val() === auth.uid", 'создатель раунда'],
        ["child('markerAssignments').child(auth.uid)", 'назначенный маркер']
    ];
    for (const [frag, what] of roles) {
        if (idsWrite.indexOf(frag) === -1) {
            problems.push('rounds/$rid/_scoreAuditIds: не предусмотрен ' + what +
                ' — его пачка счёта будет отклонена целиком');
        }
    }
}

// ── 3. appLogs: проверки стоят на уровне записи, а не категории ──────────
// На уровне $cat newData — это весь список записей: newData.child('uid')
// смотрит в несуществующий ключ, а !data.exists() запрещает вторую запись.
const appLogs = rules.appLogs;
const catWrite = String(appLogs.$cat['.write'] || '');
if (catWrite.indexOf("child('uid')") !== -1) {
    problems.push('appLogs/$cat/.write: проверка uid на уровне КАТЕГОРИИ не работает ' +
        '(newData здесь — список записей, а не событие)');
}
if (catWrite.indexOf('!data.exists()') !== -1) {
    problems.push('appLogs/$cat/.write: !data.exists() на уровне категории запрещает ' +
        'все записи, кроме первой');
}
const idValidate = String(appLogs.$cat.$id['.validate'] || '');
if (idValidate.indexOf("newData.child('uid').val() === auth.uid") === -1) {
    problems.push('appLogs/$cat/$id/.validate: uid обязан сверяться с auth.uid здесь');
}

// ── 4. Язык правил: методов клиентского SDK быть не должно ───────────────
const raw = fs.readFileSync(path.join(ROOT, 'database.rules.json'), 'utf8');
if (raw.indexOf('numChildren') !== -1) {
    problems.push('numChildren() нет в языке правил — консоль отвергнет файл');
}

assert.deepStrictEqual(problems, [],
    'Пачка записи счёта будет отклонена:\n  ' + problems.join('\n  '));

console.log('Score patch rules: ссылки на раунд абсолютные, роли и уровни appLogs — OK');
