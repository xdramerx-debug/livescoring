#!/usr/bin/env node
// Диагностика сборки реестра АГР: какой транспорт что отдаёт.
//
// Чинит ситуацию «сборка видит только 1 страницу»: проверяет, отдаёт ли
// транспорт 50 строк, есть ли в ответе блок пагинации, и что отдаёт page=2.
// Запуск: node tools/agr-probe.js   (в CI или локально, где есть доступ)
'use strict';
const SITE = 'https://hcp.rusgolf.ru/public/player/ru/';
const UA = 'Mozilla/5.0 (compatible; pestovo-livescoring/1.0)';

const transports = [
    { name: 'direct', url: u => u },
    { name: 'r.jina.ai', url: u => 'https://r.jina.ai/' + u },
    { name: 'allorigins', url: u => 'https://api.allorigins.win/raw?url=' + encodeURIComponent(u) },
    { name: 'codetabs', url: u => 'https://api.codetabs.com/v1/proxy?quest=' + encodeURIComponent(u) }
];

async function probe(name, build, url) {
    const started = Date.now();
    try {
        const res = await fetch(build(url), {
            headers: { 'User-Agent': UA, 'Accept-Language': 'ru' },
            signal: AbortSignal.timeout(20000)
        });
        const text = await res.text();
        const cards = (text.match(/RU\d{6}/g) || []).length;
        const pag = /[?&]page=\d+/.test(text) ? 'да' : 'нет';
        const maxPage = (text.match(/[?&]page=(\d+)/g) || [])
            .map(s => Number(s.replace(/\D/g, ''))).reduce((a, b) => Math.max(a, b), 0);
        return name + ': HTTP ' + res.status + ', ' + text.length + ' б, RU-номеров ' + cards +
            ', пагинация ' + pag + ' (макс ' + maxPage + '), ' + (Date.now() - started) + ' мс';
    } catch (e) {
        return name + ': ОШИБКА ' + (e && e.message) + ' за ' + (Date.now() - started) + ' мс';
    }
}

(async () => {
    console.log('=== page=1 ===');
    for (const t of transports) console.log(await probe(t.name, t.url, SITE));
    console.log('=== page=2 ===');
    for (const t of transports) console.log(await probe(t.name, t.url, SITE + '?page=2'));
})();
