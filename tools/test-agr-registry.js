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
    // Берём двух реальных игроков из самого реестра: файл теперь содержит
    // весь АГР и пересобирается ежедневно, поэтому жёстко зашитые ФИО
    // (Петров, Воробьев) могут однажды исчезнуть и уронить тест зря.
    const sample = client.registryRows()
        .filter(r => r.hcp != null && r.nameParts.length >= 2)
        .slice(0, 2);
    check(sample.length === 2, 'в реестре есть игроки с гандикапом для проверки');
    const cases = sample.map(row => ({
        query: row.firstName + ' ' + row.lastName,
        opts: { lastName: row.lastName },
        expect: row.fio
    }));
    for (const c of cases) {
        const started = Date.now();
        const res = await client.searchByName(c.query, Object.assign({ budgetMs: 15000 }, c.opts));
        const ms = Date.now() - started;
        check(res.status === 'ok' && res.unique && res.unique.fio === c.expect,
            'без сети найден: ' + c.expect + ' (status=' + res.status + ', ' + (res.unique && res.unique.fio) + ')');
        check(ms < 1000, 'локальный поиск мгновенный: ' + c.query + ' за ' + ms + ' мс');
        check(res.transport === 'local', 'канал отмечен как local: ' + res.transport);
    }

    // Поиск по номеру карты однозначен, даже если ФИО в форме записано иначе
    // и под него в реестре есть тёзки. Имя и фамилию берём из другой записи,
    // чтобы ФИО заведомо не совпадало.
    const other = client.registryRows().find(r => r.number !== sample[0].number);
    const byNumber = await client.searchByName(other.firstName + ' ' + other.lastName,
        { number: sample[0].number, budgetMs: 5000 });
    check(byNumber.unique && byNumber.unique.number === sample[0].number,
        'поиск по номеру карты находит того же игрока (' + sample[0].number + ')');

    // 3) Разбор гандикапа: обычный, плюсовой и отсутствующий.
    const withHcp = client.registryRows().find(r => r.hcp != null && r.hcp > 0);
    check(withHcp && withHcp.hcp > 0, 'обычный HI разобран: ' + (withHcp && withHcp.hcp));
    const plus = client.registryRows().find(r => r.hcpRaw && r.hcpRaw.charAt(0) === '+');
    check(!plus || plus.hcp < 0, 'плюсовой гандикап хранится со знаком минус: ' +
        (plus ? plus.hcpRaw + ' → ' + plus.hcp : 'в реестре нет плюсовых'));
    const noHcp = client.registryRows().filter(r => r.hcp === null);
    check(noHcp.length >= 0 && noHcp.every(r => r.hcpDisplay === '—' || r.hcpDisplay === '-'),
        'игрок без гандикапа («-») не считается найденным с HI');

    // 4) Несуществующий игрок: реестр не выдумывает совпадений. В реестре
    //    теперь весь АГР, поэтому берём заведомо вымышленное ФИО.
    win.fetch = () => Promise.reject(new TypeError('Failed to fetch'));
    const stranger = await client.searchByName('Зюганов Тимур Фарафонович', { budgetMs: 4000, lastName: 'Зюганов' });
    check(!stranger.unique, 'вымышленный игрок не находится в реестре');
    check(stranger.matches.length === 0, 'реестр не выдаёт чужие совпадения на несуществующее ФИО');

    if (failures) { console.error('\n' + failures + ' проверок провалено'); process.exit(1); }
    console.log('\nВсе проверки локального реестра АГР пройдены ✔');
})().catch(e => { console.error('FAIL:', e); process.exit(1); });
