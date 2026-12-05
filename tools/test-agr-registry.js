#!/usr/bin/env node
// Локальный реестр клуба «Пестово» (js/agr-registry.js).
//
// Главная гарантия: кнопка «Обновить гандикап из АГР» находит игрока своего
// клуба БЕЗ сети и без единого прокси. Раньше всё держалось на сторонних
// CORS-посредниках, которые то живы, то нет — «работает через раз», а в
// мобильной сети и PWA не работало почти никогда.
'use strict';
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
let failures = 0;
const check = (cond, msg) => {
    if (cond) console.log('ok:', msg);
    else { failures++; console.error('FAIL:', msg); }
};

// 1) Файл реестра валиден и не пуст.
const registrySrc = fs.readFileSync(path.join(ROOT, 'js/agr-registry.js'), 'utf8');
const dom = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://test.local/' });
const win = dom.window;
win.eval(registrySrc);
win.eval(fs.readFileSync(path.join(ROOT, 'js/rusgolf-client.js'), 'utf8'));
const client = win.PestovoRusgolf;
const reg = win.PestovoAgrRegistry;

check(reg && Array.isArray(reg.people) && reg.people.length > 100, 'реестр содержит состав клуба (>100 игроков)');
check(client.registrySize() === reg.people.length, 'клиент видит все строки реестра');
check(reg.people.every(p => /^RU\d{6,}$/.test(p.number)), 'у всех игроков номер карты АГР');
check(reg.people.every(p => p.fio.split(' ').length >= 2), 'у всех игроков есть имя и фамилия');
check(reg.people.every(p => p.gender === 'men' || p.gender === 'women'), 'пол распознан');

// 2) Сеть полностью мертва: fetch падает, <script> не грузится.
win.fetch = () => Promise.reject(new TypeError('Failed to fetch'));
win.document.head.appendChild = node => { setTimeout(() => node.onerror && node.onerror(), 1); return node; };

(async function run() {
    const cases = [
        { query: 'Сергей Петров', opts: { lastName: 'Петров' }, expect: 'Петров Сергей Валериевич' },
        { query: 'Владимир Воробьев', opts: { lastName: 'Воробьев' }, expect: 'Воробьев Владимир Владимирович' },
        // Номер карты однозначен, даже если ФИО в форме записано иначе.
        { query: 'Воробьев Владимир', opts: { lastName: 'Воробьев', number: 'RU007030' }, expect: 'Воробьев Владимир Владимирович' }
    ];
    for (const c of cases) {
        const started = Date.now();
        const res = await client.searchByName(c.query, Object.assign({ budgetMs: 15000 }, c.opts));
        const ms = Date.now() - started;
        check(res.status === 'ok' && res.unique && res.unique.fio === c.expect,
            'без сети найден: ' + c.expect + ' (status=' + res.status + ', ' + (res.unique && res.unique.fio) + ')');
        check(ms < 1000, 'локальный поиск мгновенный: ' + c.query + ' за ' + ms + ' мс');
        check(res.transport === 'local', 'канал отмечен как local: ' + res.transport);
    }

    // 3) Гандикап из реестра — валидное число.
    const vorobev = client.registryRows().find(r => r.number === 'RU007030');
    check(vorobev && Math.abs(vorobev.hcp - 14.2) < 1e-9, 'HI из реестра разобран: RU007030 = 14.2');
    // Плюсовые гандикапы и «нет гандикапа» не ломают разбор.
    const plus = client.registryRows().find(r => r.number === 'RU001148');
    // Плюсовой гандикап в проекте хранится со знаком минус (так его понимает
    // расчёт полевого гандикапа), поэтому +2,2 → -2.2.
    check(plus && Math.abs(plus.hcp - (-2.2)) < 1e-9, 'плюсовой гандикап разобран: +2,2 → -2.2');
    const none = client.registryRows().find(r => r.number === 'RU012726');
    check(none && none.hcp === null, 'игрок без гандикапа («-») не считается найденным с HI');

    // 4) Несуществующий игрок: реестр не выдумывает совпадений. В реестре
    //    теперь весь АГР, поэтому берём заведомо вымышленное ФИО.
    win.fetch = () => Promise.reject(new TypeError('Failed to fetch'));
    const stranger = await client.searchByName('Зюганов Тимур Фарафонович', { budgetMs: 4000, lastName: 'Зюганов' });
    check(!stranger.unique, 'вымышленный игрок не находится в реестре');
    check(stranger.matches.length === 0, 'реестр не выдаёт чужие совпадения на несуществующее ФИО');

    if (failures) { console.error('\n' + failures + ' проверок провалено'); process.exit(1); }
    console.log('\nВсе проверки локального реестра АГР пройдены ✔');
})().catch(e => { console.error('FAIL:', e); process.exit(1); });
