#!/usr/bin/env node
// Сборка js/agr-registry.js — локальной копии публичного реестра гольфистов АГР
// (hcp.rusgolf.ru).
//
// Зачем: кнопка «Обновить гандикап из АГР» полагалась только на сторонние
// CORS-прокси. Они то живы, то нет — «работает через раз», а в мобильной сети
// и PWA не работало почти никогда. Теперь весь реестр лежит в репозитории:
// поиск мгновенный, без сети и без единого посредника.
//
// Запуск:
//   node tools/build-agr-registry.js            # весь реестр, пишет js/agr-registry.js
//   node tools/build-agr-registry.js --club Пестово   # только один клуб
//   node tools/build-agr-registry.js --out /tmp/x.js  # другой путь
//   node tools/build-agr-registry.js --from page.html  # из сохранённой страницы
//
// Прямой доступ к сайту нужен только на этапе сборки (CI/локально). Игроку
// в браузере он больше не нужен вообще.
'use strict';

const fs = require('fs');
const path = require('path');

const SITE = 'https://hcp.rusgolf.ru/public/player/ru/';
const OUT_DEFAULT = path.join(__dirname, '..', 'js', 'agr-registry.js');
const UA = 'Mozilla/5.0 (compatible; pestovo-livescoring/1.0; +https://github.com/xdramerx-debug/livescoring)';
// Предохранитель: если реестр внезапно «усох» — не затираем рабочий файл.
const MIN_ROWS = 500;
const MAX_PAGES = 400;

function arg(name, fallback) {
    const i = process.argv.indexOf(name);
    return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

/** Разбирает строки таблицы: markdown (r.jina.ai) или HTML. */
function parseRows(text) {
    const rows = [];
    const push = (num, fio, gender, hcp, date) => {
        const n = String(num || '').replace(/\s+/g, '').toUpperCase();
        if (!/^[A-Za-z]{2}\d{3,}$/.test(n)) return;
        const name = String(fio || '').replace(/\s+/g, ' ').trim();
        if (!name) return;
        rows.push([n, name, /^ж/i.test(String(gender || '')) ? 'w' : 'm',
            String(hcp || '').trim() || '-', String(date || '').trim()]);
    };
    const src = String(text || '');
    // markdown: | RU007030 | Воробьев Владимир Владимирович | Муж. | 14,2 | 02.10.2026 |
    src.split(/\r?\n/).forEach(line => {
        const md = line.match(/^\|\s*([A-Za-z]{2}\s?\d{3,})\s*\|\s*([^|]+)\|\s*([^|]+)\|\s*([^|]*)\|\s*([^|]*)\|/);
        if (md) { push(md[1], md[2], md[3], md[4], md[5]); return; }
        // HTML: <tr><td>RU007030</td><td>ФИО</td><td>Муж.</td><td>14,2</td><td>02.10.2026</td></tr>
        for (const chunk of (line.match(/<tr[\s\S]*?<\/tr>/gi) || [])) {
            const cells = [...chunk.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)]
                .map(m => m[1].replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim());
            if (cells.length >= 4) push(cells[0], cells[1], cells[2], cells[3], cells[4] || '');
        }
    });
    return rows;
}

/** Максимальный номер страницы из пагинации («>>» ведёт на последнюю). */
function lastPage(text) {
    let max = 1;
    for (const m of String(text || '').matchAll(/[?&]page=(\d+)/g)) {
        const n = Number(m[1]);
        if (n > max && n <= MAX_PAGES) max = n;
    }
    return max;
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

/** Одна страница: сначала напрямую, потом через r.jina.ai (отдаёт markdown). */
async function fetchPage(url, attempt) {
    attempt = attempt || 0;
    const targets = [url, 'https://r.jina.ai/' + url];
    let lastError;
    for (const target of targets) {
        try {
            const res = await fetch(target, {
                headers: { 'User-Agent': UA, Accept: 'text/html,text/plain' },
                signal: AbortSignal.timeout(45000)
            });
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const text = await res.text();
            if (parseRows(text).length) return text;
            lastError = new Error('пустая таблица: ' + target);
        } catch (e) { lastError = e; }
    }
    if (attempt < 2) {
        await sleep(1500 * (attempt + 1));
        return fetchPage(url, attempt + 1);
    }
    throw lastError;
}

function render(rows, label) {
    const dates = rows.map(r => r[4]).filter(Boolean);
    const newest = dates.sort().slice(-1)[0] || '';
    return `// Реестр гольфистов АГР (hcp.rusgolf.ru) — локальная копия${label ? ' (' + label + ')' : ''}.
//
// Зачем он в репозитории: кнопка «Обновить гандикап из АГР» полагалась только
// на сторонние CORS-прокси. Они то живы, то нет — отсюда «работает через раз»,
// а в мобильной сети и PWA не работало почти никогда. Теперь поиск идёт по
// этому файлу: мгновенно, без сети, без прокси и без серверной функции.
//
// Формат строки: [номер карты, ФИО, пол (m|w), HI, дата обновления HCP].
// Файл ГЕНЕРИРУЕТСЯ: node tools/build-agr-registry.js
// (workflow .github/workflows/agr-registry.yml — ежедневно в 00:00 МСК).
// Руками не правим — при следующей сборке правки затрутся.
(function (root) {
    'use strict';
    // Компактно: одна строка на игрока, поля через «|». На 6000+ игроков это
    // вдвое легче JSON-массива с кавычками и не раздувает страницу.
    var DATA = ${JSON.stringify(rows.map(r => r.join('|')).join('\n'))};
    var ROWS = DATA.split('\n').map(function (line) { return line.split('|'); });
    var PEOPLE = ROWS.map(function (r) {
        return { number: r[0], fio: r[1], gender: r[2] === 'w' ? 'women' : 'men',
            hcpRaw: r[3], hcpDate: r[4] };
    });
    root.PestovoAgrRegistry = { people: PEOPLE, updatedAt: ${JSON.stringify(new Date().toISOString().slice(0, 10))}, newestHcpDate: ${JSON.stringify(newest)} };
})(typeof window !== 'undefined' ? window : this);
`;
}

async function scrape(base, pages) {
    const all = [];
    let last = 1;
    for (let page = 1; page <= Math.min(pages || 1, MAX_PAGES); page++) {
        const url = page === 1 ? base : base + (base.indexOf('?') === -1 ? '?' : '&') + 'page=' + page;
        const text = await fetchPage(url);
        const rows = parseRows(text);
        all.push(...rows);
        if (page === 1) {
            last = lastPage(text);
            console.log('страниц в реестре: ' + last);
        }
        if (page % 10 === 0 || page === last) console.log('  стр. ' + page + '/' + last + ' — всего строк ' + all.length);
        if (page >= last) break;
        await sleep(120); // вежливость к чужому сайту
    }
    return all;
}

async function main() {
    const out = arg('--out', OUT_DEFAULT);
    const club = arg('--club', '');
    const from = arg('--from', '');
    let rows;

    if (from) {
        rows = parseRows(fs.readFileSync(from, 'utf8'));
    } else {
        const base = club ? SITE + '?search=' + encodeURIComponent(club) : SITE;
        rows = await scrape(base, MAX_PAGES);
    }

    const uniq = new Map();
    rows.forEach(r => { if (!uniq.has(r[0])) uniq.set(r[0], r); });
    const list = [...uniq.values()].sort((a, b) => a[1].localeCompare(b[1], 'ru'));

    const min = from ? 1 : MIN_ROWS;
    if (list.length < min) {
        console.error('Получено ' + list.length + ' игроков (ожидалось минимум ' + min + ') — файл не перезаписываю.');
        process.exit(1);
    }
    fs.writeFileSync(out, render(list, club), 'utf8');
    console.log('agr-registry: ' + list.length + ' игроков → ' + path.relative(process.cwd(), out));
}

if (require.main === module) {
    main().catch(e => { console.error('agr-registry:', e && e.message); process.exit(1); });
}
module.exports = { parseRows, lastPage, render };
