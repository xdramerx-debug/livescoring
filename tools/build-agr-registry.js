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

/**
 * Транспорты для сборки.
 *
 * Сайт АГР не отдаёт CORS — для браузера это приговор, но из CI это
 * неважно. Зато чужой сайт (и r.jina.ai с его лимитом запросов) быстро
 * начинает отказывать, если долбить его сотней запросов подряд: первый полный
 * прогон проходил, второй падал за 10 секунд — все транспорты отвечали
 * «fetch failed». Поэтому: паузы между страницами, повторы с backoff и
 * переключение на резервный транспорт, если основной начал отказывать.
 */
const PACE_MS = Number(process.env.AGR_PACE_MS || 700);       // пауза между страницами
const JINA_PACE_MS = Number(process.env.AGR_JINA_PACE_MS || 4000); // лимит r.jina.ai
const RETRIES = 3;

let activeTransport = 0;   // индекс текущего транспорта
let consecutiveFails = 0;

/**
 * Запасной транспорт через системный curl.
 *
 * Node-овский fetch (undici) падает на «неправильном» TLS мгновенным
 * `fetch failed` — а сайт АГР как раз старый: OpenSSL в Node отказывается
 * от такого рукопожатия. curl с ослабленным seclevel обычно проходит, поэтому
 * в CI это отдельный путь.
 */
function curlGet(url, timeoutSec) {
    const { execFileSync } = require('child_process');
    const args = ['-sS', '--max-time', String(timeoutSec || 30), '-L',
        '-A', UA, '-H', 'Accept-Language: ru',
        // Устаревшие наборы шифров и TLS 1.2 — именно на них спотыкается Node.
        '--tlsv1.2', '--ciphers', 'DEFAULT@SECLEVEL=1', url];
    return execFileSync('curl', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
}

function transports(url) {
    const enc = encodeURIComponent(url);
    return [
        // Прямой запрос — самый быстрый и не зависит от чужого лимита.
        { name: 'direct', url, pace: PACE_MS },
        { name: 'curl', url, pace: PACE_MS, fn: () => curlGet(url) },
        // r.jina.ai отдаёт markdown-таблицу; у бесплатного доступа лимит
        // запросов в минуту, поэтому идём медленно.
        { name: 'r.jina.ai', url: 'https://r.jina.ai/' + url, pace: JINA_PACE_MS },
        { name: 'allorigins', url: 'https://api.allorigins.win/raw?url=' + enc, pace: PACE_MS },
        { name: 'codetabs', url: 'https://api.codetabs.com/v1/proxy?quest=' + enc, pace: PACE_MS }
    ];
}

async function tryTransport(t) {
    if (t.fn) {
        const text = t.fn() || '';
        if (!parseRows(text).length) throw new Error('таблица пустая (' + text.length + ' байт)');
        return text;
    }
    const res = await fetch(t.url, {
        headers: { 'User-Agent': UA, Accept: 'text/html,text/plain', 'Accept-Language': 'ru' },
        signal: AbortSignal.timeout(30000)
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const text = await res.text();
    if (!parseRows(text).length) throw new Error('таблица пустая (' + text.length + ' байт)');
    return text;
}

/** Одна страница: текущий транспорт, при отказе — следующий, с повторами. */
async function fetchPage(url) {
    const list = transports(url);
    const errors = [];
    for (let i = 0; i < list.length; i++) {
        const t = list[(activeTransport + i) % list.length];
        for (let attempt = 0; attempt < RETRIES; attempt++) {
            try {
                const text = await tryTransport(t);
                activeTransport = list.indexOf(t);
                consecutiveFails = 0;
                return text;
            } catch (e) {
                errors.push(t.name + '#' + (attempt + 1) + ': ' + (e && e.message));
                if (attempt < RETRIES - 1) await sleep(1500 * (attempt + 1));
            }
        }
        // Три отказа подряд — этот транспорт, похоже, нас притормозил: дальше
        // работаем следующим, он станет основным.
        consecutiveFails++;
        if (consecutiveFails >= 2) activeTransport = (activeTransport + 1) % list.length;
    }
    throw new Error('ни один транспорт не отдал таблицу — ' + errors.slice(-4).join('; '));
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

/**
 * Обход реестра.
 *
 * Пагинации в ответе может не оказаться: разные транспорты отдают её
 * по-разному, а r.jina.ai вообще вырезает блок ссылок. Поэтому основной
 * признак — новые строки: листаем page=1,2,3…, пока страница не даст ни
 * одного номера карты, которого ещё не видели. Так сборка не зависит ни от
 * разметки пагинации, ни от того, какой транспорт ответил.
 */
async function scrape(base, maxPages, onProgress) {
    const seen = new Map();
    let page = 1;
    let stop = false;
    const limit = Math.min(maxPages || MAX_PAGES, MAX_PAGES);
    // Постранично последовательно обход занимал ~40 минут (102 страницы по
    // 0.7–4 с), и job упирался в лимит. Грузим пачками по 4: чужая сайт это
    // терпит, а сборка укладывается в несколько минут.
    const BATCH = Number(process.env.AGR_BATCH || 4);

    const load = async n => {
        const url = n === 1 ? base : base + (base.indexOf('?') === -1 ? '?' : '&') + 'page=' + n;
        try {
            const text = await fetchPage(url);
            return { n, rows: parseRows(text) };
        } catch (e) {
            console.log('  стр. ' + n + ': ошибка — ' + e.message);
            return { n, rows: [] };
        }
    };

    while (!stop && page <= limit) {
        const batch = [];
        for (let i = 0; i < BATCH && page + i <= limit; i++) batch.push(page + i);
        const results = await Promise.all(batch.map(load));
        let addedInBatch = 0;
        let emptyInBatch = 0;
        for (const { n, rows } of results.sort((a, b) => a.n - b.n)) {
            let added = 0;
            rows.forEach(r => { if (!seen.has(r[0])) { seen.set(r[0], r); added++; } });
            addedInBatch += added;
            if (!rows.length || !added) emptyInBatch++;
            console.log('  стр. ' + n + ': строк ' + rows.length + ', новых ' + added + ', всего ' + seen.size);
        }
        if (addedInBatch && onProgress) onProgress([...seen.values()]);
        // Дошли до конца реестра: пачка целиком без новых строк.
        if (emptyInBatch === batch.length) stop = true;
        page += BATCH;
        await sleep(PACE_MS);
    }
    console.log('обход закончен на странице ' + Math.min(page, limit) + ', игроков ' + seen.size);
    return [...seen.values()];
}

/**
 * Строки из уже собранного файла: сборка никогда не должна уменьшать базу.
 * Понимает оба формата — текущий (строка на игрока) и прежний (массив массивов).
 */
function readExisting(file) {
    try {
        const src = fs.readFileSync(file, 'utf8');
        const compact = src.match(/var DATA = ("(?:[^"\\]|\\.)*")/);
        if (compact) {
            return JSON.parse(compact[1]).split('\n').filter(Boolean).map(line => line.split('|'));
        }
        const json = src.match(/var ROWS = (\[[\s\S]*?\]);\s*\n/);
        if (json) return JSON.parse(json[1]);
    } catch (e) { /* файла нет или он битый — начинаем с чистого */ }
    return [];
}

async function main() {
    const out = arg('--out', OUT_DEFAULT);
    const club = arg('--club', '');
    const from = arg('--from', '');
    let rows;

    // Запись результата: вызывается и по ходу обхода, и в конце.
    const existing = from ? [] : readExisting(out);
    const writeMerged = fresh => {
        const uniq = new Map();
        existing.forEach(r => uniq.set(r[0], r));
        const before = uniq.size;
        let added = 0;
        fresh.forEach(r => { if (!uniq.has(r[0])) added++; uniq.set(r[0], r); });
        const list = [...uniq.values()].sort((a, b) => a[1].localeCompare(b[1], 'ru'));
        if (list.length < (existing.length || 1)) return list;
        fs.writeFileSync(out, render(list, club), 'utf8');
        console.log('сохранено: было ' + before + ', новых ' + added + ', итого ' + list.length);
        return list;
    };

    if (from) {
        rows = parseRows(fs.readFileSync(from, 'utf8'));
    } else {
        const base = club ? SITE + '?search=' + encodeURIComponent(club) : SITE;
        rows = await scrape(base, MAX_PAGES, partial => writeMerged(partial));
        console.log('ИТОГО строк после обхода: ' + rows.length);
        if (!club && rows.length < MIN_ROWS) {
            // Мало: пробуем ещё раз, начав с r.jina.ai (другой лимит и разметка).
            console.log('Мало строк — повтор через r.jina.ai');
            activeTransport = 1;
            const retry = await scrape(base, MAX_PAGES);
            const merged = new Map();
            rows.concat(retry).forEach(r => { if (!merged.has(r[0])) merged.set(r[0], r); });
            rows = [...merged.values()];
            console.log('ИТОГО после повтора: ' + rows.length);
        }
    }

    // База только растёт. Полный обход — 102 страницы через чужие прокси, и
    // часть страниц регулярно не отвечает; если каждая сборка начинала бы с
    // нуля, один плохой день обнулял бы всё. writeMerged() уже сохранял
    // накопленное по ходу дела, здесь — финальная дозапись.
    const list = writeMerged(rows);
    console.log('agr-registry: ' + list.length + ' игроков → ' + path.relative(process.cwd(), out));
    if (!from && !club && list.length < MIN_ROWS) {
        // Не валим job: накопленное уже записано и должно доехать до репозитория.
        console.error('мало данных (' + list.length + ' < ' + MIN_ROWS + '), накопленное сохранено — продолжаю');
    }
}

if (require.main === module) {
    // Общий предохранитель: сборка не должна висеть. Останавливаемся и
    // сообщаем, сколько успели, вместо бесконечного ожидания.
    const LIMIT_MS = Number(process.env.AGR_LIMIT_MS || 45 * 60 * 1000);
    const guard = setTimeout(() => {
        console.error('agr-registry: превышен лимит ' + Math.round(LIMIT_MS / 1000) + ' с — останавливаюсь');
        process.exit(1);
    }, LIMIT_MS);
    guard.unref();
    main().then(() => clearTimeout(guard))
        .catch(e => { console.error('agr-registry:', e && e.message); clearTimeout(guard); process.exit(1); });
}
module.exports = { parseRows, lastPage, render };
