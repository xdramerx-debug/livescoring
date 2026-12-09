'use strict';
// tools/test-app-log.js — журнал событий приложения (js/log-center.js).
//
// Что проверяем и почему именно это:
//  1. событие уходит в правильную ветку appLogs/<категория> и содержит
//     обязательные поля (at/cat/action/msg) — на них опираются правила базы;
//  2. поля ограничены по длине, а произвольный контекст не превращает запись
//     в свалку объектов;
//  3. дедупликация: двойной тап не даёт двух одинаковых строк;
//  4. без базы событие не теряется, а уходит в офлайн-очередь и
//     досылается, когда база появилась;
//  5. чтение объединяет категории, сортирует по времени и честно сообщает
//     об ошибках по категориям (нет прав/индекса), а не показывает «пусто»;
//  6. ошибка загрузки одной категории не ломает остальные.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const source = fs.readFileSync(path.join(__dirname, '../js/log-center.js'), 'utf8');
const adminSource = fs.readFileSync(path.join(__dirname, '../js/admin-app-log.js'), 'utf8');

function makeSandbox(opts) {
    opts = opts || {};
    const writes = [];
    const storage = new Map();
    const db = opts.db === null ? null : {
        ref: function (key) {
            return {
                push: function (value) {
                    writes.push({ key: key, value: value });
                    return Promise.resolve({ key: 'id' + writes.length });
                },
                limitToLast: function () { return this; },
                once: function () {
                    if (opts.readError && opts.readError[key]) return Promise.reject(opts.readError[key]);
                    const day = opts.data && opts.data[key];
                    return Promise.resolve({ val: () => day || null });
                }
            };
        }
    };
    const win = {
        currentLang: opts.lang || 'ru',
        currentUser: opts.uid === undefined ? { uid: 'uid-1' } : (opts.uid ? { uid: opts.uid } : null),
        currentUserData: { name: 'Иван Иванов' },
        db: db,
        location: { pathname: '/scorer.html', search: '?round=r1' },
        navigator: { platform: 'test' },
        localStorage: {
            getItem: k => (storage.has(k) ? storage.get(k) : null),
            setItem: (k, v) => storage.set(k, v),
            removeItem: k => storage.delete(k)
        },
        addEventListener: function () {},
        setTimeout: (fn) => { if (opts.runTimers) fn(); return 1; },
        clearTimeout: function () {},
        document: opts.document || { querySelector: () => null }
    };
    return { win, writes, storage };
}

function boot(opts) {
    const sb = makeSandbox(opts);
    vm.runInNewContext(source, { window: sb.win, console: { warn: function () {} }, Date, Promise, JSON, Array, Object, String, Number, isFinite, setTimeout: undefined });
    return sb;
}

// ── 1. запись в правильную ветку ─────────────────────────────────────────
(function () {
    const sb = boot({ runTimers: false });
    const w = sb.win;
    assert.strictEqual(typeof w.pestovoLog, 'function', 'pestovoLog экспортируется');
    assert.strictEqual(typeof w.pestovoLogRounds, 'function', 'обёртка pestovoLogRounds экспортируется');
    assert.strictEqual(typeof w.pestovoLogScores, 'function', 'обёртка pestovoLogScores экспортируется');

    w.pestovoLogRounds('round.create', 'Создан раунд: 4 игрока', { roundId: 'r1', players: 4 });
    assert.strictEqual(sb.writes.length, 1, 'запись ушла одна');
    assert.strictEqual(sb.writes[0].key, 'appLogs/rounds', 'категория rounds → ветка appLogs/rounds');
    const e = sb.writes[0].value;
    ['at', 'cat', 'action', 'msg', 'uid', 'actorName', 'page'].forEach(k =>
        assert.ok(Object.prototype.hasOwnProperty.call(e, k), 'поле ' + k + ' присутствует'));
    assert.strictEqual(e.cat, 'rounds');
    assert.strictEqual(e.action, 'round.create');
    assert.strictEqual(e.roundId, 'r1');
    assert.strictEqual(e.players, 4);
    assert.strictEqual(e.uid, 'uid-1');
    assert.strictEqual(e.actorName, 'Иван Иванов');
    assert.ok(/^scorer\.html/.test(e.page), 'в записи есть страница: ' + e.page);
})();

// ── 2. ограничение длин и безопасный контекст ────────────────────────────
(function () {
    const sb = boot();
    const long = 'я'.repeat(2000);
    // Поля контекста теперь строго по контракту (CONTEXT_FIELDS): правила
    // базы разрешают фиксированный набор и отклоняют всё остальное через
    // $other:false. Произвольные ключи обязаны отбрасываться на клиенте —
    // иначе запись уйдёт на сервер и будет отклонена, а событие потеряется.
    sb.win.pestovoLog('system', 'long', long, {
        name: 'x'.repeat(2000),   // известное строковое поле
        players: '42',            // известное числовое поле, пришло строкой
        offline: 1,               // булево поле, пришло числом
        zeroPlayers: 0,
        bad: null,
        someUnknownField: 'must be dropped'
    });
    const e = sb.writes[0].value;
    assert.ok(e.msg.length <= 501, 'текст обрезан: ' + e.msg.length);
    assert.ok(e.name.length <= 201, 'строковое поле обрезано: ' + e.name.length);
    assert.strictEqual(e.players, 42, 'числовое поле приводится к числу');
    assert.strictEqual(e.offline, true, 'булево поле приводится к boolean');
    assert.ok(!('bad' in e), 'null/undefined не попадают в запись');
    assert.ok(!('someUnknownField' in e),
        'неизвестное поле обязано отбрасываться: правила его отклонили бы');
    assert.ok(!('zeroPlayers' in e), 'поле вне контракта не пишется даже с числом');

    // Категория не может вывести за пределы appLogs: только [a-z0-9_-].
    sb.win.pestovoLog('../../users', 'x', 'y', {});
    assert.ok(sb.writes[1].key === 'appLogs/users', 'небезопасная категория нормализована: ' + sb.writes[1].key);
})();

// ── 3. дедупликация двойного тапа ────────────────────────────────────────
(function () {
    const sb = boot();
    sb.win.pestovoLogRounds('round.create', 'Создан раунд', { roundId: 'r9' });
    sb.win.pestovoLogRounds('round.create', 'Создан раунд', { roundId: 'r9' });
    assert.strictEqual(sb.writes.length, 1, 'повтор того же события не дублируется');
    // Другой раунд — это уже другое событие.
    sb.win.pestovoLogRounds('round.create', 'Создан раунд', { roundId: 'r10' });
    assert.strictEqual(sb.writes.length, 2, 'событие другого раунда пишется');
})();

// ── 4. офлайн-очередь и досылка ──────────────────────────────────────────
(function () {
    const sb = boot({ db: null });
    sb.win.pestovoLogRounds('round.create', 'Создан раунд во время офлайна', { roundId: 'r2' });
    assert.strictEqual(sb.win.pestovoLogPending(), 1, 'событие попало в очередь');
    const raw = sb.storage.get('pestovo_app_log_pending');
    assert.ok(raw && raw.indexOf('round.create') !== -1, 'очередь сохранена в localStorage');

    // Появилась база — очередь должна уйти.
    const sent = [];
    sb.win.db = {
        ref: function (key) {
            return { push: function (v) { sent.push({ key: key, value: v }); return Promise.resolve(); } };
        }
    };
    return sb.win.pestovoLogFlushNow().then(function (n) {
        assert.strictEqual(n, 1, 'дослан один элемент');
        assert.strictEqual(sent.length, 1, 'запись ушла в базу');
        assert.strictEqual(sent[0].key, 'appLogs/rounds');
        assert.strictEqual(sb.win.pestovoLogPending(), 0, 'очередь очищена');
    });
})();

// ── 5. чтение: объединение, сортировка, ошибки по категориям ─────────────
(function () {
    const now = Date.now();
    const data = {
        'appLogs/rounds': { a: { at: now - 100, cat: 'rounds', action: 'round.create', msg: 'Раунд создан' } },
        'appLogs/auth': { b: { at: now - 50, cat: 'auth', action: 'login', msg: 'Вход' } }
    };
    const sb = boot({ data: data, readError: { 'appLogs/scores': { code: 'PERMISSION_DENIED' } } });
    return sb.win.pestovoLogRead(['rounds', 'auth', 'scores'], 100).then(function (res) {
        assert.strictEqual(res.entries.length, 2, 'две записи прочитаны');
        assert.strictEqual(res.entries[0].msg, 'Вход', 'сортировка по времени: новые сверху');
        assert.ok(res.entries[0].id, 'id записи подставлен из ключа');
        assert.strictEqual(res.errors.scores, 'PERMISSION_DENIED', 'ошибка категории сохранена');
        assert.strictEqual(res.partial, true, 'результат помечен частичным');
    });
})();

// ── 6. админка: фильтр по категориям, поиск и CSV-подготовка ─────────────
(function () {
    const elements = {
        'al-results': { innerHTML: '' },
        'al-search': { value: '' },
        'al-range': { value: '0' },
        'al-limit': { value: '400' },
        'al-csv': { disabled: true, setAttribute: function () {} },
        'al-cats': null
    };
    const win = {
        currentLang: 'ru',
        escapeHtml: s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
        pestovoLogCategories: { rounds: { ru: 'Раунды', en: 'Rounds', icon: 'fa-flag' }, auth: { ru: 'Вход', en: 'Sign-in', icon: 'fa-key' } },
        pestovoLogRead: function () {
            const now = Date.now();
            return Promise.resolve({
                entries: [
                    { id: 'a', at: now, cat: 'rounds', action: 'round.create', msg: 'Создан раунд', actorName: 'Иван', roundId: 'r1' },
                    { id: 'b', at: now - 1000, cat: 'auth', action: 'login', msg: 'Вход в систему', actorName: 'Пётр' }
                ],
                errors: {},
                partial: false
            });
        }
    };
    vm.runInNewContext(adminSource, { window: win, document: { getElementById: id => elements[id], hidden: false }, Date, Promise, URL: { createObjectURL: () => 'blob:x', revokeObjectURL: function () {} }, Blob: function () {}, setTimeout: function () {}, setInterval: function () { return 1; }, clearInterval: function () {} });
    return win.alLoad().then(function (n) {
        assert.strictEqual(n, 2, 'загружены обе записи');
        assert.ok(elements['al-results'].innerHTML.indexOf('Создан раунд') !== -1, 'событие раунда отрисовано');
        assert.ok(elements['al-results'].innerHTML.indexOf('Вход в систему') !== -1, 'событие входа отрисовано');

        elements['al-search'].value = 'иван';
        win.alRender();
        assert.ok(elements['al-results'].innerHTML.indexOf('Создан раунд') !== -1, 'поиск нашёл запись');
        assert.ok(elements['al-results'].innerHTML.indexOf('Вход в систему') === -1, 'поиск отфильтровал остальное');

        elements['al-search'].value = 'нет-такого';
        win.alRender();
        assert.ok(elements['al-results'].innerHTML.indexOf('ничего не найдено') !== -1, 'пустой поиск объясняется словами');

        // Экранирование: событие с разметкой не должно исполниться.
        win.pestovoLogRead = () => Promise.resolve({
            entries: [{ id: 'x', at: Date.now(), cat: 'rounds', action: 'a', msg: '<img src=x onerror=alert(1)>' }],
            errors: {}, partial: false
        });
        return win.alLoad();
    }).then(function () {
        assert.ok(elements['al-results'].innerHTML.indexOf('<img src=x') === -1, 'разметка в событии экранирована');
        console.log('App log: запись, офлайн-очередь, чтение, фильтр и экранирование — OK');
    });
})().catch(function (err) {
    console.error(err);
    process.exitCode = 1;
});
