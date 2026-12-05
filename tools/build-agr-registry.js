#!/usr/bin/env node
// Сборка js/agr-registry.js — локального реестра гольфистов клуба «Пестово»
// из публичного реестра АГР (hcp.rusgolf.ru).
//
// Зачем: кнопка «Обновить гандикап из АГР» умела искать только через
// сторонние CORS-прокси. Они то живы, то нет — «работает через раз», а в
// мобильной сети и PWA не работало почти никогда. Свой клуб известен заранее,
// поэтому его состав лежит в репозитории и ищется мгновенно, без сети.
//
// Запуск (в CI, по расписанию):
//   node tools/build-agr-registry.js
// Локально нужен доступ к hcp.rusgolf.ru. В песочнице без прямого выхода
// используйте --from <file> с сохранённым HTML/markdown страницы реестра.
'use strict';

const fs = require('fs');
const path = require('path');

const CLUB_QUERY = process.env.AGR_CLUB_QUERY || 'Пестово';
const BASE = 'https://hcp.rusgolf.ru/public/player/ru/?search=' + encodeURIComponent(CLUB_QUERY);
const OUT = path.join(__dirname, '..', 'js', 'agr-registry.js');
const UA = 'Mozilla/5.0 (compatible; pestovo-livescoring/1.0; +https://github.com/xdramerx-debug/livescoring)';
const MAX_PAGES = 20;

/** Разбирает строки таблицы (markdown, который отдаёт r.jina.ai, или HTML). */
function parseRows(text) {
    const rows = [];
    const seen = new Set();
    const push = (num, fio, gender, hcp, date) => {
        if (!/^[A-Za-z]{2}\s?\d{3,}$/.test(num)) return;
        const key = num.replace(/\s+/g, '').toUpperCase();
        if (seen.has(key)) return;
        seen.add(key);
        rows.push([key, fio.replace(/\s+/g, ' ').trim(),
            /^ж/i.test(gender) ? 'w' : 'm', (hcp || '').trim() || '-', (date || '').trim()]);
    };
    // markdown: | RU007030 | Воробьев Владимир Владимирович | Муж. | 14,2 | 02.10.2026 |
    text.split(/\r?\n/).forEach(line => {
        const md = line.match(/^\|\s*([A-Za-z]{2}\s?\d{3,})\s*\|\s*([^|]+)\|\s*([^|]+)\|\s*([^|]*)\|\s*([^|]*)\|/);
        if (md) { push(md[1], md[2], md[3], md[4], md[5]); return; }
        // HTML: <td>RU007030</td><td>ФИО</td><td>Муж.</td><td>14,2</td><td>дата</td>
        const tr = line.match(/<tr[\s\S]*?<\/tr>/gi);
        if (!tr) return;
        tr.forEach(chunk => {
            const cells = [...chunk.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)]
                .map(m => m[1].replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim());
            if (cells.length >= 4) push(cells[0], cells[1], cells[2], cells[3], cells[4] || '');
        });
    });
    return rows;
}

function fingerprints(html) {
    // Номера страниц из пагинации — чтобы обойти весь состав клуба.
    const pages = new Set([1]);
    for (const m of html.matchAll(/[?&]page=(\d+)/g)) {
        const n = Number(m[1]);
        if (n > 0 && n <= MAX_PAGES) pages.add(n);
    }
    return [...pages].sort((a, b) => a - b);
}

async function fetchPage(page) {
    const url = page === 1 ? BASE : BASE + '&page=' + page;
    // r.jina.ai отдаёт markdown-таблицу и не требует ключа. Прямой запрос
    // пробуем первым: в CI он обычно и работает.
    const targets = [url, 'https://r.jina.ai/' + url];
    let lastError;
    for (const target of targets) {
        try {
            const res = await fetch(target, { headers: { 'User-Agent': UA, Accept: 'text/html,text/plain' } });
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const text = await res.text();
            if (parseRows(text).length) return text;
            lastError = new Error('no rows in ' + target);
        } catch (e) { lastError = e; }
    }
    throw lastError;
}

function render(rows) {
    return `// Реестр гольфистов клуба «${CLUB_QUERY}» из публичного реестра АГР
// (hcp.rusgolf.ru, поиск по клубу «${CLUB_QUERY}»).
//
// Зачем он в репозитории: кнопка «Обновить гандикап из АГР» полагалась только
// на сторонние CORS-прокси. Они то живы, то нет — отсюда «работает через раз»,
// а в мобильной сети и PWA не работало почти никогда. Для игроков своего клуба
// ответ есть локально: поиск мгновенный, офлайн и без единого прокси.
//
// Формат строки: [номер карты, ФИО, пол (m|w), HI, дата обновления HCP].
// Файл ГЕНЕРИРУЕТСЯ: node tools/build-agr-registry.js (workflow agr-registry.yml).
// Руками не правим — при следующей сборке правки затрутся.
(function (root) {
    'use strict';
    var ROWS = ${JSON.stringify(rows)};
    var PEOPLE = ROWS.map(function (r) {
        return { number: r[0], fio: r[1], gender: r[2] === 'w' ? 'women' : 'men',
            hcpRaw: r[3], hcpDate: r[4] };
    });
    root.PestovoAgrRegistry = { people: PEOPLE, updatedAt: ${JSON.stringify(new Date().toISOString().slice(0, 10))} };
})(typeof window !== 'undefined' ? window : this);
`;
}

async function main() {
    const fromIdx = process.argv.indexOf('--from');
    let rows;
    if (fromIdx !== -1) {
        const file = process.argv[fromIdx + 1];
        rows = parseRows(fs.readFileSync(file, 'utf8'));
    } else {
        const all = [];
        const seenPages = new Set();
        const queue = [1];
        while (queue.length && seenPages.size < MAX_PAGES) {
            const page = queue.shift();
            if (seenPages.has(page)) continue;
            seenPages.add(page);
            const html = await fetchPage(page);
            all.push(...parseRows(html));
            fingerprints(html).forEach(p => { if (!seenPages.has(p)) queue.push(p); });
        }
        const uniq = new Map();
        all.forEach(r => uniq.set(r[0], r));
        rows = [...uniq.values()].sort((a, b) => a[1].localeCompare(b[1], 'ru'));
    }
    if (!rows.length) {
        console.error('Не найдено ни одной строки — файл не перезаписываю.');
        process.exit(1);
    }
    fs.writeFileSync(OUT, render(rows), 'utf8');
    console.log('agr-registry: ' + rows.length + ' игроков → js/agr-registry.js');
}

if (require.main === module) main().catch(e => { console.error('agr-registry:', e.message); process.exit(1); });
module.exports = { parseRows, render };
