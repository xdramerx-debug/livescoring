#!/usr/bin/env node
// Сборка js/agr-registry.js — состав КЛУБА из публичного реестра АГР.
//
// Зачем: кнопка «Обновить гандикап из АГР» полагалась на сторонние CORS-прокси.
// Они то живы, то нет — «работает через раз», а в мобильной сети и PWA не
// работало почти никогда. Состав клуба меняется медленно, поэтому он лежит в
// репозитории и ищется мгновенно, без сети и без прокси.
//
// Это сборка ОДНОГО клуба, а не всего реестра: в АГР есть поиск по клубу
// (`?search=Пестово`), он отдаёт только своих — 5 страниц вместо 102.
//
// Запуск:
//   node tools/build-agr-club-registry.js
//   node tools/build-agr-club-registry.js --club Пестово --out js/agr-registry.js
//   node tools/build-agr-club-registry.js --from saved-page.html   # без сети
//   node tools/build-agr-club-registry.js --merge                   # только добавить/обновить
//
// Сеть нужна только на этапе сборки (CI/локально). Игроку в браузере — нет.
'use strict';

const fs = require('fs');
const path = require('path');

const SITE = 'https://hcp.rusgolf.ru/public/player/ru/';
const CLUB_DEFAULT = 'Пестово';
const OUT_DEFAULT = path.join(__dirname, '..', 'js', 'agr-registry.js');
const UA = 'Mozilla/5.0 (compatible; pestovo-livescoring/1.0; +https://github.com/xdramerx-debug/livescoring)';
const MAX_PAGES = 40;
const MIN_ROWS = 50; // клуб меньше — значит сборка не удалась

function arg(name, fallback) {
    const i = process.argv.indexOf(name);
    return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const hasFlag = name => process.argv.indexOf(name) !== -1;

const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Строки таблицы: markdown (r.jina.ai) или HTML. */
function parseRows(text) {
    const rows = [];
    const push = (num, fio, gender, hcp, date) => {
        const n = String(num || '').replace(/\s+/g, '').toUpperCase();
        if (!/^[A-Za-z]{2}\d{3,}$/.test(n)) return;
        const name = String(fio || '').replace(/\s+/g, ' ').trim();
        if (!name) return;
        rows.push([n, name, /^ж|^ж/i.test(String(gender || '')) ? 'w' : 'm',
            String(hcp || '').trim() || '-', String(date || '').trim()]);
    };
    const src = String(text || '');
    src.split(/\r?\n/).forEach(line => {
        // | RU007030 | Воробьев Владимир Владимирович | Муж. | 14,2 | 02.10.2026 |
        const md = line.match(/^\|\s*([A-Za-z]{2}\s?\d{3,})\s*\|\s*([^|]+)\|\s*([^|]+)\|\s*([^|]*)\|\s*([^|]*)\|/);
        if (md) { push(md[1], md[2], md[3], md[4], md[5]); return; }
        // <tr><td>RU007030</td><td>ФИО</td><td>Муж.</td><td>14,2</td><td>дата</td></tr>
        for (const chunk of (line.match(/<tr[\s\S]*?<\/tr>/gi) || [])) {
            const cells = [...chunk.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)]
                .map(m => m[1].replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim());
            if (cells.length >= 4) push(cells[0], cells[1], cells[2], cells[3], cells[4] || '');
        }
    });
    return rows;
}

function lastPage(text) {
    let max = 1;
    for (const m of String(text || '').matchAll(/[?&]page=(\d+)/g)) {
        const n = Number(m[1]);
        if (n > max && n <= MAX_PAGES) max = n;
    }
    return max;
}

/** Транспорты: прямой, затем посредники (в CI доступны все). */
function transports(url) {
    const enc = encodeURIComponent(url);
    return [
        { name: 'direct', url },
        { name: 'r.jina.ai', url: 'https://r.jina.ai/' + url },
        { name: 'allorigins', url: 'https://api.allorigins.win/raw?url=' + enc },
        { name: 'codetabs', url: 'https://api.codetabs.com/v1/proxy?quest=' + enc }
    ];
}

async function fetchPage(url) {
    const errors = [];
    for (const t of transports(url)) {
        for (let attempt = 0; attempt < 2; attempt++) {
            try {
                const res = await fetch(t.url, {
                    headers: { 'User-Agent': UA, Accept: 'text/html,text/plain', 'Accept-Language': 'ru' },
                    signal: AbortSignal.timeout(30000)
                });
                if (!res.ok) throw new Error('HTTP ' + res.status);
                const text = await res.text();
                if (!parseRows(text).length) throw new Error('таблица пустая');
                return text;
            } catch (e) {
                errors.push(t.name + '#' + (attempt + 1) + ': ' + (e && e.message));
                await sleep(1200);
            }
        }
    }
    throw new Error('нет ответа — ' + errors.slice(-3).join('; '));
}

/** Уже собранные строки из файла (сохранённое не теряем). */
function readExisting(file) {
    try {
        const src = fs.readFileSync(file, 'utf8');
        const json = src.match(/var ROWS = (\[[\s\S]*?\]);\s*\n/);
        if (json) return JSON.parse(json[1]);
    } catch (e) { /* файла нет */ }
    return [];
}

function render(rows, club) {
    const dates = rows.map(r => r[4]).filter(Boolean).sort();
    const newest = dates[dates.length - 1] || '';
    return `// Реестр гольфистов клуба «${club}» из публичного реестра АГР
// (hcp.rusgolf.ru, поиск по клубу «${club}»).
//
// Зачем он в репозитории: кнопка «Обновить гандикап из АГР» полагалась только
// на сторонние CORS-прокси. Они то живы, то нет — отсюда «работает через раз»,
// а в мобильной сети и PWA не работало почти никогда. Для игроков своего клуба
// ответ есть локально: поиск мгновенный, офлайн и без единого прокси.
//
// Формат строки: [номер карты, ФИО, пол (m|w), HI, дата обновления HCP].
// Файл ГЕНЕРИРУЕТСЯ: node tools/build-agr-club-registry.js
// (workflow .github/workflows/agr-club-registry.yml — ежедневно в 00:00 МСК).
// Руками не правим — при следующей сборке правки затрутся.
(function (root) {
    'use strict';
    var ROWS = ${JSON.stringify(rows)};
    var PEOPLE = ROWS.map(function (r) {
        return { number: r[0], fio: r[1], gender: r[2] === 'w' ? 'women' : 'men',
            hcpRaw: r[3], hcpDate: r[4] };
    });
    root.PestovoAgrRegistry = { people: PEOPLE, club: ${JSON.stringify(club)},
        updatedAt: ${JSON.stringify(new Date().toISOString().slice(0, 10))}, newestHcpDate: ${JSON.stringify(newest)} };
})(typeof window !== 'undefined' ? window : this);
`;
}

async function main() {
    const club = arg('--club', CLUB_DEFAULT);
    const out = arg('--out', OUT_DEFAULT);
    const from = arg('--from', '');
    const mergeOnly = hasFlag('--merge');
    const base = SITE + '?search=' + encodeURIComponent(club);

    let scraped = [];
    let pagesSeen = 0;
    if (from) {
        scraped = parseRows(fs.readFileSync(from, 'utf8'));
        console.log('из файла: ' + scraped.length + ' строк');
    } else {
        const first = await fetchPage(base);
        const pages = lastPage(first);
        pagesSeen = pages;
        console.log('клуб «' + club + '»: страниц по пагинации ' + pages);
        scraped = parseRows(first);
        for (let page = 2; page <= pages; page++) {
            try {
                const text = await fetchPage(base + '&page=' + page);
                const rows = parseRows(text);
                scraped = scraped.concat(rows);
                console.log('  стр. ' + page + '/' + pages + ': ' + rows.length + ', всего ' + scraped.length);
            } catch (e) {
                console.log('  стр. ' + page + ': ошибка — ' + e.message);
            }
            await sleep(600);
        }
    }

    // Объединяем с тем, что уже лежит в файле: пропавшая из-за сбоя страница не
    // должна удалять людей из базы.
    const merged = new Map();
    readExisting(out).forEach(r => merged.set(r[0], r));
    const before = merged.size;
    scraped.forEach(r => merged.set(r[0], r));
    const rows = [...merged.values()].sort((a, b) => a[1].localeCompare(b[1], 'ru'));
    console.log('было ' + before + ', получено ' + scraped.length + ', итого ' + rows.length);

    if (!rows.length || (!mergeOnly && rows.length < MIN_ROWS && !from)) {
        console.error('слишком мало данных (' + rows.length + ') — файл не перезаписываю');
        process.exit(1);
    }
    fs.writeFileSync(out, render(rows, club), 'utf8');
    // Сводку видно в CI даже когда файл не изменился и коммита не будет:
    // GitHub при ошибке показывает только последние строки, поэтому печатаем
    // её как аннотацию notice — иначе «не изменилось» не отличить от «сборка
    // ничего не нашла и молча оставила старое».
    const fresh = scraped.filter(r => rows.some(x => x[0] === r[0] && x[4] === r[4])).length;
    const summary = 'клуб «' + club + '»: страниц ' + (pagesSeen || 1) + ', получено ' +
        scraped.length + ', свежих по дате HI ' + fresh + ', в базе ' + rows.length;
    console.log('agr-club-registry: ' + summary + ' → ' + path.relative(process.cwd(), out));
    if (process.env.GITHUB_ACTIONS) console.log('::notice title=agr-club-registry::' + summary);
}

if (require.main === module) {
    main().catch(e => { console.error('agr-club-registry:', e && e.message); process.exit(1); });
}
module.exports = { parseRows, render, lastPage, readExisting };
