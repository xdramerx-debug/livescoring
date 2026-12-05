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

    // ── 10. Мобильные/PWA каналы ───────────────────────────────────────────
    // Серверная функция отдаёт норм. результат без firebase-functions SDK:
    // в PWA на iOS бандл функций иногда не догружается, и раньше серверный
    // канал от этого просто умирал.
    win.pestovoFunctions = undefined;
    client.setMode('proxy');
    const httpSeen = [];
    win.fetch = (url, opts) => {
        httpSeen.push({ url: String(url), opts: opts || {} });
        return Promise.resolve({
            ok: true, status: 200,
            json: () => Promise.resolve({ result: { html: TABLE } })
        });
    };
    const r10 = await client.fetchViaServer('Иванов Иван', { timeoutMs: 500 });
    check(r10.rows.length === 1 && r10.proxy === 'server',
        'без firebase-functions SDK функция вызывается напрямую по HTTP (страховка для PWA)');
    check(httpSeen.some(x => x.url === 'https://us-central1-livescore-b77e4.cloudfunctions.net/rusgolfSearch' && x.opts.method === 'POST'),
        'прямой вызов идёт POST-ом на адрес функции с телом {data:{…}}');
    check(httpSeen.every(x => !/\/\/(localhost|127\.0\.0\.1)/.test(x.url)),
        'прямой вызов не использует localhost (PWA в браузере работает только по сети)');

    // 404 от функции — «не задеплоена», а не «нет сети».
    win.fetch = () => Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve(null) });
    let notDeployed = null;
    try { await client.fetchViaServer('Иванов Иван', { timeoutMs: 500 }); } catch (e) { notDeployed = e; }
    check(!!notDeployed && notDeployed.__rgKind === 'unavailable', 'HTTP 404 от функции распознаётся как «функция не задеплоена»');

    // Один зависший канал не съедает бюджет: волна закрывается по таймауту,
    // и следующий канал всё равно приносит ответ. Именно это ломалось на
    // телефоне — <script> висел 12 секунд, и очередь до прокси не доходила.
    win.localStorage.removeItem('pestovo_rg_proxy');
    const hungStarted = Date.now();
    win.fetch = url => {
        const u = String(url);
        if (u.startsWith('https://us-central1-')) return new Promise(() => {}); // сервер «висит»
        if (u.indexOf('allorigins') !== -1) return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(TABLE) });
        return Promise.reject(new Error('blocked'));
    };
    win.pestovoFunctions = () => Promise.reject(new Error('functions SDK не загрузился'));
    const r11 = await client.searchByName('Иванов Иван', { mode: 'fallback', timeoutMs: 400, budgetMs: 9000 });
    check(r11.matches.length === 1 && Date.now() - hungStarted < 8000,
        'зависший серверный канал не блокирует поиск: ответ приходит другим каналом');

    // Регрессия 1.178.0: публичные прокси ждали, пока закончится «первая
    // волна» каналов, и в бюджет не попадали — кнопка переставала работать
    // везде (десктоп тоже). Прокси обязаны стартовать ОДНОВРЕМЕННО с сервером.
    win.localStorage.removeItem('pestovo_rg_proxy');
    win.fetch = url => {
        const u = String(url);
        if (u.startsWith('https://us-central1-')) return new Promise(() => {}); // сервер висит
        if (u.indexOf('allorigins') !== -1) {
            return new Promise(resolve => setTimeout(
                () => resolve({ ok: true, status: 200, text: () => Promise.resolve(TABLE) }), 400));
        }
        return Promise.reject(new Error('blocked'));
    };
    win.pestovoFunctions = () => Promise.resolve({
        httpsCallable: () => () => new Promise(() => {}) // вызов функции висит
    });
    const parallelStarted = Date.now();
    const r12 = await client.searchByName('Иванов Иван', { mode: 'fallback', timeoutMs: 8000, budgetMs: 15000 });
    const parallelMs = Date.now() - parallelStarted;
    check(r12.matches.length === 1 && parallelMs < 2500,
        'публичный прокси отвечает параллельно с сервером, а не после него (' + parallelMs + ' мс)');

    // Регрессия 1.178.2: <script> на чужой домен «загружается» и без данных
    // (браузер молча ничего не исполняет), и раньше этот пустой ответ считался
    // «канал ответил, игрока нет» — поиск сдавался, хотя прокси ещё работали.
    // В консоли это выглядело как «AGR answered, no match», хотя ответа не было.
    win.document.head.appendChild = node => {
        setTimeout(() => node.onload && node.onload(), 5);
        return node;
    };
    win.localStorage.removeItem('pestovo_rg_proxy');
    win.fetch = url => {
        const u = String(url);
        if (u.startsWith('https://us-central1-')) return new Promise(() => {});
        if (u.indexOf('r.jina.ai') !== -1) {
            return new Promise(resolve => setTimeout(
                () => resolve({ ok: true, status: 200, text: () => Promise.resolve(TABLE) }), 600));
        }
        return Promise.reject(new TypeError('Failed to fetch'));
    };
    win.pestovoFunctions = () => Promise.reject(new Error('functions down'));
    const emptyScriptStart = Date.now();
    const r13 = await client.searchByName('Иванов Иван', { mode: 'fallback', timeoutMs: 8000, budgetMs: 15000 });
    check(r13.matches.length === 1 && Date.now() - emptyScriptStart < 3000,
        'пустой <script>-ответ не обрывает поиск: результат приходит от прокси');
    win.document.head.appendChild = origAppend;

    // Офлайн (PWA без сети) — отдельная ошибка, а не «АГР недоступен».
    const realOnLine = Object.getOwnPropertyDescriptor(win.navigator, 'onLine');
    Object.defineProperty(win.navigator, 'onLine', { configurable: true, get: () => false });
    let offline = null;
    try { await client.searchByName('Иванов Иван', { mode: 'fallback', budgetMs: 500 }); } catch (e) { offline = e; }
    check(!!offline && offline.__rgKind === 'offline', 'без сети поиск сразу сообщает об офлайне');
    if (realOnLine) Object.defineProperty(win.navigator, 'onLine', realOnLine);
    else delete win.navigator.onLine;

    if (failures) { console.error('FAILED ' + failures); process.exit(1); }
    console.log('Passed all checks');
    process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
