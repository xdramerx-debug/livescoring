'use strict';
// tools/test-app-log-rules.js — контракт между клиентом журнала и правилами БД.
//
// Зачем отдельный тест. tools/test-app-log.js проверяет js/log-center.js в
// вакууме: смотрит, что событие ушло в нужную ветку и что поля обрезаны.
// Правила базы (database.rules.json) при этом не участвуют вообще — и именно
// поэтому не была замечена целая поломка журнала: валидатор appLogs разрешал
// семь полей, а клиент дописывал контекст (email, roundId, offline…). Каждая
// такая запись отклонялась сервером, событие молча уходило в офлайн-очередь и
// там умирало. Журнал выглядел пустым при полностью работающем клиенте.
//
// Здесь проверяется то, что раньше никто не сверял:
//   1. список полей контекста в js/log-center.js совпадает с валидатором
//      appLogs — ни поля «только на клиенте», ни поля «только в правилах»;
//   2. типы совпадают: строка не может уйти в числовое поле и наоборот;
//   3. $other:false остаётся на месте (иначе ограничение снова станет дырой);
//   4. реальные события приложения проходят валидатор целиком.

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const logSource = fs.readFileSync(path.join(ROOT, 'js/log-center.js'), 'utf8');
const rules = JSON.parse(fs.readFileSync(path.join(ROOT, 'database.rules.json'), 'utf8')).rules;

// ── 1. Контракт: поля клиента ─────────────────────────────────────────────
const block = /var CONTEXT_FIELDS = \{([\s\S]*?)\n {8}\};/.exec(logSource);
assert.ok(block, 'js/log-center.js: не найден объект CONTEXT_FIELDS');
const clientFields = {};
for (const m of block[1].matchAll(/\b([a-zA-Z][a-zA-Z0-9]*)\s*:\s*'(str|int|bool)'/g)) {
    clientFields[m[1]] = m[2];
}
assert.ok(Object.keys(clientFields).length >= 20,
    'полей контекста должно быть больше: ' + Object.keys(clientFields).length);

// ── 2. Контракт: поля правил ─────────────────────────────────────────────
const appLogs = rules.appLogs;
assert.ok(appLogs && appLogs.$cat && appLogs.$cat.$id, 'в правилах нет узла appLogs/$cat/$id');
const validate = appLogs.$cat.$id['.validate'];
assert.ok(typeof validate === 'string' && validate.length > 100, 'в правилах нет валидатора события');

const ruleFields = {};
for (const m of validate.matchAll(/newData\.child\('([a-zA-Z][a-zA-Z0-9_]*)'\)\.isString\(\)/g)) ruleFields[m[1]] = 'str';
for (const m of validate.matchAll(/newData\.child\('([a-zA-Z][a-zA-Z0-9_]*)'\)\.isNumber\(\)/g)) {
    if (!ruleFields[m[1]]) ruleFields[m[1]] = 'int';
}
for (const m of validate.matchAll(/newData\.child\('([a-zA-Z][a-zA-Z0-9_]*)'\)\.isBoolean\(\)/g)) {
    if (!ruleFields[m[1]]) ruleFields[m[1]] = 'bool';
}
assert.ok(ruleFields.uid === 'str' && ruleFields.actorName === 'str' && ruleFields.page === 'str',
    'правила должны разрешать uid/actorName/page как строки');

const baseFields = ['at', 'cat', 'action', 'msg'];
for (const f of baseFields) {
    assert.ok(new RegExp("newData\\.child\\('" + f + "'\\)").test(validate),
        'правила обязаны проверять обязательное поле ' + f);
}

// ── 3. Сверка списков ────────────────────────────────────────────────────
const extraOnClient = Object.keys(clientFields).filter(f => !ruleFields[f]);
assert.deepStrictEqual(extraOnClient, [],
    'клиент пишет поля, которые правила отклонят (запись пропадёт в офлайн-очередь): ' + extraOnClient.join(', '));

const extraInRules = Object.keys(ruleFields)
    .filter(f => !clientFields[f] && !baseFields.includes(f) && !['uid', 'actorName', 'page'].includes(f));
assert.deepStrictEqual(extraInRules, [],
    'правила разрешают поля, которых клиент не пишет: ' + extraInRules.join(', '));

// ── 4. Типы ──────────────────────────────────────────────────────────────
const typeMismatch = Object.keys(clientFields)
    .filter(f => ruleFields[f] && ruleFields[f] !== clientFields[f])
    .map(f => f + ': клиент ' + clientFields[f] + ', правила ' + ruleFields[f]);
assert.deepStrictEqual(typeMismatch, [],
    'тип поля не совпадает (строка в числовом поле = отказ записи): ' + typeMismatch.join('; '));

// ── 5. $other:false и правило записи ─────────────────────────────────────
assert.ok(appLogs.$cat.$id.$other && appLogs.$cat.$id.$other['.validate'] === false,
    'appLogs/$cat/$id/$other обязан оставаться .validate:false — иначе в журнал можно писать произвольные поля');
// УРОВНИ ВАЖНЫ. push() пишет в appLogs/<cat>/<pushId>, поэтому:
//   $cat   — here data это ВСЯ категория (список прошлых записей);
//   $id    — here data это САМА запись.
// Раньше проверка uid и «только новая запись» стояли на $cat: newData.child('uid')
// там смотрит в appLogs/<cat>/uid (такого ключа нет → null), сравнение с auth.uid
// всегда ложно, а !data.exists() означало «писать можно только в ПУСТУЮ
// категорию». В консоли это выглядело как permission_denied на каждой записи.
assert.strictEqual(appLogs.$cat['.write'], 'auth != null',
    'на уровне категории разрешаем только факт входа; ограничения — на уровне записи');

const idValidate = appLogs.$cat.$id['.validate'];
assert.ok(idValidate.indexOf("newData.child('uid').val() === auth.uid") !== -1,
    'uid записи обязан совпадать с auth.uid — но на уровне $id, где newData это сама запись');
assert.ok(idValidate.indexOf('!data.exists()') !== -1,
    'только новая запись: перезапись и удаление прошлых событий запрещены ($id)');
assert.ok(idValidate.indexOf("newData.child('uid').val() !== ''") !== -1,
    'пустой uid отклоняется явно: событие без сессии не должно висеть в очереди как «ждём сеть»');

// ── 6. Реальные события приложения должны проходить валидатор ────────────
// Мини-эмулятор правила: поддерживаем только те конструкции, которые реально
// используются в валидаторе appLogs.
function checkFields(entry, allowed) {
    const problems = [];
    for (const [name, t] of Object.entries(allowed || {})) {
        const v = entry[name];
        if (v === undefined || v === null) continue;
        if (t === 'str' && typeof v !== 'string') problems.push(name + ': ожидалась строка');
        if (t === 'int' && typeof v !== 'number') problems.push(name + ': ожидалось число');
        if (t === 'bool' && typeof v !== 'boolean') problems.push(name + ': ожидался boolean');
        if (t === 'str' && typeof v === 'string' && v.length > 200) problems.push(name + ': длиннее 200 символов');
    }
    for (const name of baseFields) {
        if (entry[name] === undefined) problems.push(name + ': обязательное поле отсутствует');
    }
    if (typeof entry.msg === 'string' && entry.msg.length > 500) problems.push('msg: длиннее 500 символов');
    if (typeof entry.action === 'string' && entry.action.length > 60) problems.push('action: длиннее 60 символов');
    if (typeof entry.cat === 'string' && entry.cat.length > 24) problems.push('cat: длиннее 24 символов');
    for (const key of Object.keys(entry)) {
        if (baseFields.includes(key) || (allowed || {})[key]) continue;
        problems.push(key + ': поле не разрешено правилами ($other:false)');
    }
    return problems;
}

const ruleContract = Object.assign({}, ruleFields);
const now = Date.now();
const samples = [
    ['счёт: игрок ввёл счёт', {
        at: now, cat: 'scores', action: 'score.entered', msg: 'Анна Тестовая · лунка 3: — → 5',
        uid: 'uid-1', actorName: 'Иван Иванов', page: 'scorer.html',
        roundId: 'r1', playerId: 'p1', playerName: 'Анна Тестовая', hole: 3,
        oldScore: null, newScore: 5, kind: 'score', actorType: 'account'
    }],
    ['счёт: исправил', {
        at: now, cat: 'scores', action: 'score.corrected', msg: 'Анна Тестовая · лунка 3: 5 → 4',
        uid: 'uid-1', actorName: 'Иван Иванов', page: 'scorer.html',
        roundId: 'r1', playerId: 'p1', playerName: 'Анна Тестовая', hole: 3,
        oldScore: 5, newScore: 4, kind: 'score', actorType: 'qr'
    }],
    ['счёт: удалил', {
        at: now, cat: 'scores', action: 'score.cleared', msg: 'Анна Тестовая · лунка 3: 4 → —',
        uid: 'uid-1', actorName: 'Иван Иванов', page: 'scorer.html',
        roundId: 'r1', playerId: 'p1', playerName: 'Анна Тестовая', hole: 3,
        oldScore: 4, newScore: null, kind: 'score', actorType: 'account'
    }],
    ['счёт в офлайне', {
        at: now, cat: 'scores', action: 'score.queue', msg: 'Счёт сохранён на устройстве, ждём сервер',
        uid: 'uid-1', actorName: '', page: 'scorer.html',
        roundId: 'r1', holes: 2, offline: true, studio: false
    }],
    ['вход', {
        at: now, cat: 'auth', action: 'login', msg: 'Вход в систему: a@b.c',
        uid: 'uid-1', actorName: 'Иван', page: 'auth.html', email: 'a@b.c'
    }],
    ['создание раунда', {
        at: now, cat: 'rounds', action: 'round.create', msg: 'Создан раунд: 4 игрока',
        uid: 'uid-1', actorName: 'Иван', page: 'live.html', roundId: 'r1', players: 4
    }]
];
for (const [name, entry] of samples) {
    const problems = checkFields(entry, ruleContract);
    assert.deepStrictEqual(problems, [], 'событие «' + name + '» не пройдёт правила: ' + problems.join('; '));
}

// ── 7. Обратная проверка: неизвестное поле обязано отбрасываться ─────────
const unknown = checkFields({
    at: now, cat: 'scores', action: 'x', msg: 'x', uid: 'u', actorName: '', page: '',
    someFutureField: 'value'
}, ruleContract);
assert.ok(unknown.some(p => /someFutureField/.test(p)),
    'эмулятор должен ловить неизвестные поля — иначе проверка выше ничего не значит');

console.log('App log rules: контракт клиент↔правила, типы, $other:false и реальные события — OK');
