#!/usr/bin/env node
// Поиск АГР: прокси опрашиваются параллельно, побеждает первый валидный ответ.
// Зависший прокси не должен задерживать результат, а все упавшие — дать ошибку.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://test.local/' });
const win = dom.window;
win.eval(fs.readFileSync(path.join(ROOT, 'js/rusgolf-client.js'), 'utf8'));
const client = win.PestovoRusgolf;
assert(client && typeof client.fetchViaProxy === 'function', 'клиент АГР загружен');

const TABLE = '<html><body><table><tr><th>Номер</th><th>Фамилия Имя Отчество</th><th>Пол</th><th>HI</th></tr>' +
    '<tr><td>RG 123456</td><td>Иванов Иван Иванович</td><td>Мужской</td><td>14.2</td></tr></table></body></html>';

// Прокси: «зависает» до таймаута (abort), либо отдаёт таблицу, либо отвечает 500.
function fakeFetch(behaviour) {
    return function (url, opts) {
        const kind = behaviour(url);
        return new Promise((resolve, reject) => {
            if (kind === 'hang') {
                if (opts && opts.signal) opts.signal.addEventListener('abort', () => reject(new Error('AbortError')));
                return;
            }
            if (kind === 'ok') return resolve({ ok: true, status: 200, text: () => Promise.resolve(TABLE) });
            return resolve({ ok: false, status: 500, text: () => Promise.resolve('') });
        });
    };
}

(async function run() {
    let failures = 0;
    const check = (cond, msg) => { if (cond) console.log('ok:', msg); else { failures++; console.error('FAIL:', msg); } };

    // 1) Первый прокси висит, второй отвечает — результат приходит сразу, без ожидания таймаута.
    win.fetch = fakeFetch(url => (url.includes('r.jina.ai') ? 'hang' : 'ok'));
    let started = Date.now();
    const r1 = await client.fetchViaProxy('Иванов Иван', 0, { timeoutMs: 8000 });
    const elapsed1 = Date.now() - started;
    check(r1.rows.length === 1 && r1.rows[0].number === 'RG123456', 'результат получен от работающего прокси');
    check(elapsed1 < 2000, 'зависший прокси не задерживает ответ (' + elapsed1 + ' мс)');

    // 2) Все прокси упали — ошибка, а не зависание.
    win.fetch = fakeFetch(() => 'fail');
    let rejected = null;
    try { await client.fetchViaProxy('Иванов Иван', 0, { timeoutMs: 8000 }); } catch (e) { rejected = e; }
    check(!!rejected, 'если все прокси недоступны — ошибка');

    // 3) Прокси из настроек администратора (localStorage) идёт первым в списке.
    win.localStorage.setItem('pestovo_rg_proxy', 'https://proxy.test/?u={url}');
    const seen = [];
    win.fetch = fakeFetch(url => { seen.push(url); return url.startsWith('https://proxy.test/') ? 'ok' : 'fail'; });
    await client.fetchViaProxy('Иванов Иван', 0, { timeoutMs: 8000 });
    check(seen.some(u => u.startsWith('https://proxy.test/')), 'пользовательский прокси из настроек запрашивается');

    // 4) Серверная функция rusgolfSearch отдаёт таблицу — прокси не вызываются.
    win.localStorage.removeItem('pestovo_rg_proxy');
    let proxyCalls = 0;
    win.fetch = () => { proxyCalls++; return Promise.reject(new Error('should not be called')); };
    win.pestovoFunctions = () => Promise.resolve({
        httpsCallable: (name) => (payload) => {
            assert.strictEqual(name, 'rusgolfSearch');
            assert.strictEqual(payload.query, 'Иванов Иван');
            return Promise.resolve({ data: { html: TABLE } });
        }
    });
    const r4 = await client.fetchViaProxy('Иванов Иван', 0, { timeoutMs: 8000 });
    check(r4.rows.length === 1 && r4.proxy === 'server', 'результат из серверной функции rusgolfSearch');
    check(proxyCalls === 0, 'при успехе сервера публичные прокси не вызываются');

    // 5) Функция недоступна — поиск уходит на прокси.
    win.pestovoFunctions = () => Promise.reject(new Error('functions down'));
    win.fetch = fakeFetch(() => 'ok');
    const r5 = await client.fetchViaProxy('Иванов Иван', 0, { timeoutMs: 8000 });
    check(r5.rows.length === 1 && r5.proxy !== 'server', 'при сбое функции работает резерв через прокси');

    // 6) Режим «IP игрока»: запрос уходит напрямую из браузера, прокси не участвуют.
    win.pestovoFunctions = undefined;
    const directSeen = [];
    win.fetch = function (url) {
        directSeen.push(url);
        return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(TABLE) });
    };
    client.setMode('direct');
    const r6 = await client.fetchDirect('Иванов Иван', { timeoutMs: 8000, cacheMs: 0 });
    check(r6.rows.length === 1 && r6.proxy === 'direct', 'режим direct: ответ получен прямым запросом из браузера');
    check(directSeen.length === 1 && directSeen[0] === 'https://hcp.rusgolf.ru/public/player/ru/?search=' + encodeURIComponent('Иванов Иван'),
        'режим direct: запрос обращается прямо к hcp.rusgolf.ru');
    check(directSeen.every(u => !/allorigins|codetabs|jina|corsproxy|everyorigin/.test(u)),
        'режим direct: публичные CORS-прокси не используются');

    // 7) Режим «IP игрока» в searchByName: транспорт помечен как direct.
    const r7 = await client.searchByName('Иванов Иван', { mode: 'direct', timeoutMs: 8000 });
    check(r7.status === 'ok' && r7.transport === 'direct', 'searchByName в режиме direct сообщает транспорт direct');

    // 8) Прямой fetch упёрся в CORS — запрос всё равно делает браузер игрока
    //    (script-тег), а не наш сервер; ошибка не «валит» страницу.
    client.setMode('direct');
    let scriptLoads = 0;
    const origAppend = win.document.head.appendChild.bind(win.document.head);
    win.document.head.appendChild = node => { scriptLoads++; try { node.setAttribute('data-stub', '1'); } catch (e) {} setTimeout(() => node.onload && node.onload(), 0); return node; };
    win.fetch = () => Promise.reject(new Error('CORS blocked'));
    win.pestovoFunctions = undefined;
    const r8 = await client.fetchDirect('Иванов Иван2', { timeoutMs: 300, cacheMs: 0 }).catch(e => ({ error: e }));
    check(scriptLoads >= 1, 'режим direct: при запрете CORS адрес АГР грузит браузер игрока (script-тег)');
    check(!!r8 && !/allorigins|codetabs|jina|corsproxy|everyorigin/.test(JSON.stringify(r8)),
        'режим direct: даже без ответа публичные прокси не привлекаются');

    // 8а) script-тег упал, но fetchDirect НЕ должен сам звать сервер:
    //     в searchByName сервер идёт отдельным каналом параллельно.
    win.document.head.appendChild = node => { scriptLoads++; try { node.setAttribute('data-stub', '1'); } catch (e) {} setTimeout(() => node.onerror && node.onerror(), 0); return node; };
    let serverAsk0 = 0;
    win.pestovoFunctions = () => Promise.resolve({
        httpsCallable: () => () => { serverAsk0++; return Promise.resolve({ data: { html: TABLE } }); }
    });
    // Ожидаемо бросает «direct script error» (браузер не загрузил страницу АГР),
    // но серверную функцию сам НЕ зовёт — это делает searchByName.
    const r8a = await client.fetchDirect('Сидоров Сидор', { timeoutMs: 300, cacheMs: 0 }).catch(e => ({ error: e }));
    check(!!r8a && !!r8a.error && serverAsk0 === 0,
        'режим direct: без allowServerFallback сервер из fetchDirect не вызывается');

    // 8б) Браузер вообще не смог достучаться (script-тег тоже упал) —
    //     тихо спрашиваем НАШУ серверную функцию, без публичных прокси.
    win.document.head.appendChild = node => { scriptLoads++; try { node.setAttribute('data-stub', '1'); } catch (e) {} setTimeout(() => node.onerror && node.onerror(), 0); return node; };
    let serverAsk = 0;
    win.pestovoFunctions = () => Promise.resolve({
        httpsCallable: () => () => { serverAsk++; return Promise.resolve({ data: { html: TABLE } }); }
    });
    const r8b = await client.fetchDirect('Петров Пётр', { timeoutMs: 300, cacheMs: 0, allowServerFallback: true });
    win.document.head.appendChild = origAppend;
    check(serverAsk === 1 && r8b.proxy === 'server' && r8b.rows.length === 1,
        'режим direct: если браузер не смог — тихий резерв через нашу серверную функцию');

    // 9) Настройка режима: сохранённый выбор админа не перебивается умолчанием.
    client.setMode('fallback');
    check(client.getMode() === 'fallback' && client.hasStoredMode() === true,
        'выбор режима запоминается как явная настройка');

    if (failures) { console.error('FAILED ' + failures); process.exit(1); }
    console.log('Passed all checks');
    process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
