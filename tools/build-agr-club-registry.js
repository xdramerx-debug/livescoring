#!/usr/bin/env node
// Сборка баз клубов из публичного реестра АГР (hcp.rusgolf.ru).
//
// Зачем данные в репозитории: кнопка «Обновить гандикап из АГР» полагалась на
// сторонние CORS-прокси. Они то живы, то нет — «работает через раз», а в
// мобильной сети и PWA не работало почти никогда. Состав своего клуба меняется
// медленно, поэтому он лежит файлом и ищется мгновенно, без сети.
//
// В реестре АГР есть поиск по клубу (`?search=Пестово`) — это десятки строк
// вместо 102 страниц всего реестра.
//
// Один клуб — один файл: js/agr-registry.js для Пестово (историческое имя,
// на него ссылаются страницы) и js/clubs/<slug>.js для остальных.
//
// Запуск:
//   node tools/build-agr-club-registry.js                     # Пестово
//   node tools/build-agr-club-registry.js --club "Гольф-клуб X" --out js/clubs/x.js
//   node tools/build-agr-club-registry.js --list              # что уже собрано
//   node tools/build-agr-club-registry.js --all               # все клубы из очереди
//   node tools/build-agr-club-registry.js --from saved.html   # без сети
//   node tools/build-agr-club-registry.js --merge             # только добавить/обновить
//   node tools/build-agr-club-registry.js --all --force --report out.json
//       --force  — игнорировать выключенный переключатель автообновления;
//       --report — файл отчёта для журнала «Автоматическое обновление
//                  гандикапов» (settings/rusgolf/autoLog в RTDB): его читает
//                  workflow и пересылает в базу.
//
// Очередь клубов с включённым автообновлением: tools/clubs.json. Новые клубы
// добавляются вручную кнопкой в админке и автосборкой не обновляются
// (решение владельца) — их пересобирают тем же сборщиком по требованию.
'use strict';

const fs = require('fs');
const path = require('path');

const SITE = 'https://hcp.rusgolf.ru/public/player/ru/';
const CLUB_DEFAULT = 'Пестово';
const OUT_DEFAULT = path.join(__dirname, '..', 'js', 'agr-registry.js');
const CLUBS_DIR = path.join(__dirname, '..', 'js', 'clubs');
const QUEUE_FILE = path.join(__dirname, 'clubs.json');
const UA = 'Mozilla/5.0 (compatible; pestovo-livescoring/1.0; +https://github.com/xdramerx-debug/livescoring)';
const MAX_PAGES = 40;
const MIN_ROWS = 10;  // клуб меньше — значит сборка не удалась (клубы бывают маленькие)
const HISTORY_LIMIT = 30;

// Realtime Database по умолчанию — та же база, что в firebase-config.js.
// Через REST пишем/читаем только settings/rusgolf/auto и autoLog; ключ API
// известен, права решают правила базы (database.rules.json).
const RTDB_HOST = 'https://livescore-b77e4-default-rtdb.firebaseio.com';
const RTDB_KEY = process.env.RTDB_KEY || 'AIzaSyDPlUXzNvvhb-Lxd_1lw0sX1hNXnzvlGPM';

function dbBase() {
    return String(arg('--db', process.env.RTDB_URL || RTDB_HOST)).replace(/\/$/, '');
}
/**
 * Запись в Realtime Database по REST.
 *
 * Принимает apiKey и токен (его просит workflow, и в секретах он у команды
 * есть). Ошибку не бросаем: журнал — не повод ронять сборку, о неудаче
 * сообщаем строкой в лог и в аннотацию CI.
 */
async function rtdbPut(pathAfterHost, body, opts) {
    const o = opts || {};
    let url = dbBase() + '/' + pathAfterHost;
    if (o.apiKey) url += '?auth=' + encodeURIComponent(o.apiKey);
    const headers = { 'Content-Type': 'application/json' };
    if (o.token) headers.Authorization = 'Bearer ' + o.token;
    try {
        const res = await fetch(url, {
            method: 'PUT',
            headers,
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(15000)
        });
        const text = await res.text();
        if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + text.slice(0, 200));
        return { ok: true, text };
    } catch (e) {
        const msg = (e && e.message) || String(e);
        console.log('::warning title=autoLog::журнал не записан: ' + msg);
        return { ok: false, error: msg };
    }
}

/** Запись журнала обновлений в settings/rusgolf/autoLog (один клуб = одна запись). */
async function writeAutoLog(club, key, entry, token) {
    const body = Object.assign({
        at: Date.now(),
        club: club,
        key: key,
        trigger: process.env.GITHUB_EVENT_NAME || 'manual',
        sha: process.env.GITHUB_SHA || ''
    }, entry || {});
    return rtdbPut('settings/rusgolf/autoLog/' + key + '.json', body, {
        token: token || process.env.FIREBASE_DB_TOKEN,
        apiKey: RTDB_KEY
    });
}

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
        rows.push([n, name, /^ж/i.test(String(gender || '')) ? 'w' : 'm',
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
    return readExistingFull(file).rows;
}

/** Строки базы и история изменений из уже собранного файла. */
function readExistingFull(file) {
    const out = { rows: [], history: [] };
    try {
        const src = fs.readFileSync(file, 'utf8');
        const json = src.match(/var ROWS = (\[[\s\S]*?\]);\s*\n/);
        if (json) out.rows = JSON.parse(json[1]);
        // Историю берём как JSON-литерал: так же её пишет render().
        const hist = src.match(/var HISTORY = (\[[\s\S]*?\]);\s*\n/);
        if (hist) out.history = JSON.parse(hist[1]);
    } catch (e) { /* файла нет */ }
    return out;
}

/**
 * Что изменилось между старой и новой базой.
 *
 * Нужно, чтобы «обновилось» не оставалось пустым словом: администратор
 * видит, кто пришёл в клуб, кто из него ушёл и у кого поправился гандикап.
 * Сравнение по номеру карты (ФИО меняется от опечаток в реестре).
 */
function diffRows(before, after) {
    const oldMap = new Map((before || []).map(r => [r[0], r]));
    const newMap = new Map((after || []).map(r => [r[0], r]));
    const added = [];
    const removed = [];
    const hcpChanged = [];
    for (const [num, row] of newMap) {
        const prev = oldMap.get(num);
        if (!prev) { added.push({ number: num, fio: row[1], hcp: row[3], hcpDate: row[4] }); continue; }
        if (String(prev[3]) !== String(row[3])) {
            hcpChanged.push({ number: num, fio: row[1], from: prev[3], to: row[3], hcpDate: row[4] });
        }
    }
    for (const [num, row] of oldMap) {
        if (!newMap.has(num)) removed.push({ number: num, fio: row[1], hcp: row[3] });
    }
    return { added, removed, hcpChanged };
}

/** Ключ клуба для settings/rusgolf/clubs/<key>: транслит, только [a-z0-9-]. */
function clubKey(club) {
    const map = {
        а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i',
        й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't',
        у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '',
        э: 'e', ю: 'yu', я: 'ya'
    };
    const slug = String(club || '').toLowerCase().split('').map(ch => {
        if (/[a-z0-9]/.test(ch)) return ch;
        if (map[ch] !== undefined) return map[ch];
        return '-';
    }).join('').replace(/-+/g, '-').replace(/^-|-$/g, '');
    return slug || 'club';
}

/** Файл базы для клуба: Пестово живёт в историческом js/agr-registry.js. */
function fileForClub(club) {
    if (normalizeClub(club) === normalizeClub(CLUB_DEFAULT)) return OUT_DEFAULT;
    return path.join(CLUBS_DIR, clubKey(club) + '.js');
}

function normalizeClub(name) {
    return String(name || '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
}

/** Нормализация для сравнения (регистр, ё, кавычки, дефисы). */
function clubKeyNorm(value) {
    return String(value || '').toLowerCase().replace(/ё/g, 'е')
        .replace(/[«»“”"'‘’()]/g, ' ').replace(/[-–—_./\\]+/g, ' ')
        .replace(/\s+/g, ' ').trim();
}

/** Короткое имя клуба для поиска по реестру АГР. */
function searchQueryFor(name) {
    const raw = String(name || '').trim();
    if (!raw) return '';
    try {
        const doc = JSON.parse(fs.readFileSync(path.join(__dirname, 'agr-clubs.json'), 'utf8'));
        const hit = (doc.clubs || []).find(c => clubKeyNorm(c.name || '') === clubKeyNorm(raw) && c.search);
        if (hit) return hit.search;
    } catch (e) { /* справочник необязателен */ }
    let s = raw;
    s = s.replace(/\([^)]*\)/g, ' ');
    s = s.replace(/,.*$/, ' ');
    s = s.replace(/[«»“”"'‘’]/g, ' ');
    s = s.replace(/[-–—_./\\]+/g, ' ');
    s = s.replace(/\s+/g, ' ').trim();
    if (!s) return raw;
    const lead = /^(гольф|golf|яхт|поло|кантри|country|плаза|plaza|резорт|resort|центр|center|centre|клуб|club|и|and|&|\+)\s+/i;
    const tail = /\s+(гольф|golf|яхт|поло|кантри|country|плаза|plaza|резорт|resort|центр|center|centre|клуб|club|и|and|&|\+)$/i;
    let guard = 0;
    while (lead.test(s) && guard++ < 6) s = s.replace(lead, '');
    guard = 0;
    while (tail.test(s) && guard++ < 6) s = s.replace(tail, '');
    s = s.replace(/\s+/g, ' ').trim();
    return s || raw;
}

function render(rows, club, history, opts) {
    const o = opts || {};
    const dates = rows.map(r => r[4]).filter(Boolean).sort();
    const newest = dates[dates.length - 1] || '';
    const hist = (history || []).slice(0, HISTORY_LIMIT);
    // Имя глобала: у Пестово историческое PestovoAgrRegistry (на него
    // ссылаются страницы и клиент АГР), у остальных — клубный ключ.
    const globalName = o.global || 'PestovoAgrRegistry';
    const rel = o.rel || 'js/agr-registry.js';
    return `// Реестр гольфистов клуба «${club}» из публичного реестра АГР
// (hcp.rusgolf.ru, поиск по клубу «${club}»).
//
// Зачем он в репозитории: кнопка «Обновить гандикап из АГР» полагалась только
// на сторонние CORS-прокси. Они то живы, то нет — отсюда «работает через раз»,
// а в мобильной сети и PWA не работало почти никогда. Для игроков своего клуба
// ответ есть локально: поиск мгновенный, офлайн и без единого прокси.
//
// Формат строки: [номер карты, ФИО, пол (m|w), HI, дата обновления HCP].
// HISTORY — журнал последних сборок: что прибавилось, кто ушёл и у кого
// изменился HI. Админка (вкладка RUSGOLF → «База клуба») показывает его
// в блоке «Изменения» — в том числе для ночных обновлений, которые иначе
// выглядят как «ничего не произошло».
//
// Файл ГЕНЕРИРУЕТСЯ: node tools/build-agr-club-registry.js
// (Пестово — ежедневно в 00:00 МСК workflow .github/workflows/agr-club-registry.yml,
// остальные клубы — по кнопке из админки.)
// Руками не правим — при следующей сборке правки затрутся.
(function (root) {
    'use strict';
    var ROWS = ${JSON.stringify(rows)};
    var HISTORY = ${JSON.stringify(hist)};
    var PEOPLE = ROWS.map(function (r) {
        return { number: r[0], fio: r[1], gender: r[2] === 'w' ? 'women' : 'men',
            hcpRaw: r[3], hcpDate: r[4] };
    });
    var BASE = { people: PEOPLE, club: ${JSON.stringify(club)},
        updatedAt: ${JSON.stringify(new Date().toISOString().slice(0, 10))}, newestHcpDate: ${JSON.stringify(newest)},
        history: HISTORY, key: ${JSON.stringify(o.key || 'pestovo')}, file: ${JSON.stringify(rel)} };

    // Несколько клубов на одной странице: реестр кладётся в общий список,
    // а клубный глобал остаётся для совместимости (на него смотрит клиент АГР).
    root.PestovoAgrRegistries = root.PestovoAgrRegistries || {};
    root.PestovoAgrRegistries[BASE.key] = BASE;
    root.${globalName} = BASE;
})(typeof window !== 'undefined' ? window : this);
`;
}

/** Один обход клуба: все страницы, полная ли выборка, сколько не открылось. */
async function scrapeClub(club) {
    // Сборщик — тот же запрос, что и кнопка «Обновить базу клуба» в админке:
    // короткое характерное имя из справочника. Полное официальное написание
    // реестр АГР не понимает (0 игроков). Если короткое имя пусто — резервно
    // пробуем официальное.
    const search = searchQueryFor(club);
    const candidates = [search];
    if (search !== club.trim()) candidates.push(club.trim());
    let base = SITE + '?search=' + encodeURIComponent(search);
    console.log('клуб «' + club + '»: поиск «' + search + '»');
    let first = await fetchPage(base);
    if (!parseRows(first).length && candidates.length > 1) {
        console.log('в реестре ничего не нашлось — пробую официальное написание «' + candidates[1] + '»');
        base = SITE + '?search=' + encodeURIComponent(candidates[1]);
        first = await fetchPage(base);
    }
    const pages = lastPage(first);
    console.log('клуб «' + club + '»: страниц по пагинации ' + pages);
    let scraped = parseRows(first);
    let failedPages = 0;
    const failedPageList = [];
    for (let page = 2; page <= pages; page++) {
        try {
            const text = await fetchPage(base + '&page=' + page);
            const rows = parseRows(text);
            scraped = scraped.concat(rows);
            console.log('  стр. ' + page + '/' + pages + ': ' + rows.length + ', всего ' + scraped.length);
        } catch (e) {
            failedPages++;
            failedPageList.push({ page: page, error: (e && e.message) || String(e) });
            console.log('  стр. ' + page + ': ошибка — ' + e.message);
        }
        await sleep(600);
    }
    return { scraped, pages, failedPages, failedPageList, complete: failedPages === 0 };
}

/** Собрать (или долить) базу одного клуба. Возвращает сводку для вывода. */
async function buildClub(opts) {
    const startedAt = Date.now();
    const club = opts.club || CLUB_DEFAULT;
    const out = opts.out || fileForClub(club);
    const from = opts.from || '';
    const mergeOnly = !!opts.merge;

    let scraped = [];
    let pagesSeen = 0;
    let failedReported = 0;
    let failedPageList = [];
    if (from) {
        scraped = parseRows(fs.readFileSync(from, 'utf8'));
        console.log('из файла: ' + scraped.length + ' строк');
    } else {
        const res = await scrapeClub(club);
        scraped = res.scraped;
        pagesSeen = res.pages;
        failedReported = res.failedPages;
        failedPageList = res.failedPageList || [];
    }

    const existing = readExistingFull(out);
    const merged = new Map();
    existing.rows.forEach(r => merged.set(r[0], r));
    const before = merged.size;
    scraped.forEach(r => merged.set(r[0], r));

    // Ушёл ли кто-то из клуба, решаем только когда обход был ПОЛНЫМ.
    // Если хоть одна страница не открылась, её игроки просто не попали в
    // выборку — удалять их за это нельзя (иначе один сбой сети выкосит клуб).
    // Плюс страховка от массового удаления: если «пропало» больше пятой части
    // состава, это почти наверняка поломка разбора, а не уход людей.
    const allSeen = new Set(scraped.map(r => r[0]));
    const missing = existing.rows.filter(r => !allSeen.has(r[0]));
    const bulkLimit = Math.max(5, Math.round(before * 0.2));
    const completeScan = !from && !failedReported;
    const canRemove = completeScan && !mergeOnly && scraped.length >= MIN_ROWS &&
        missing.length <= bulkLimit;
    const removedRows = canRemove ? missing : [];
    if (removedRows.length) {
        removedRows.forEach(r => merged.delete(r[0]));
    } else if (missing.length && !mergeOnly) {
        console.log('не удаляю ' + missing.length + ' отсутствующих: обход неполный или пропало слишком много');
    }

    const rows = [...merged.values()].sort((a, b) => a[1].localeCompare(b[1], 'ru'));
    console.log('было ' + before + ', получено ' + scraped.length + ', итого ' + rows.length +
        (removedRows.length ? ', ушло ' + removedRows.length : ''));

    if (!rows.length || (!mergeOnly && rows.length < MIN_ROWS && !from)) {
        const err = new Error('слишком мало данных (' + rows.length + ') — файл не перезаписываю');
        err.code = 'TOO_FEW';
        throw err;
    }

    // Журнал изменений: пишем только когда что-то реально поменялось, иначе
    // за месяц накопится 30 записей «без изменений» и блок станет бесполезным.
    const diff = diffRows(existing.rows, rows);
    // Людей, которых не удалось подтвердить (неполный обход), в «ушли» не пишем.
    if (!canRemove && diff.removed.length) diff.removed = [];
    const history = existing.history.slice();
    const changed = diff.added.length || diff.removed.length || diff.hcpChanged.length;
    if (changed && !mergeOnly) {
        const entry = {
            at: new Date().toISOString().slice(0, 10),
            // Точное время запуска для журнала «Автоматическое обновление
            // гандикапов»: по одной дате два обновления не отличить, а в
            // админке нужен порядок событий.
            atMs: Date.now(),
            source: process.env.GITHUB_ACTIONS ? 'auto' : 'manual',
            total: rows.length,
            added: diff.added,
            removed: diff.removed,
            hcpChanged: diff.hcpChanged
        };
        // Неполный обход виден в журнале: «частично» — это не «без изменений»
        // и не «ошибка», а честный статус.
        if (failedReported) {
            entry.status = 'partial';
            entry.failedPages = failedPageList || [];
        }
        history.unshift(entry);
    }
    const key = opts.key || clubKey(club);
    const isPestovo = normalizeClub(club) === normalizeClub(CLUB_DEFAULT);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, render(rows, club, history, {
        key: key,
        global: isPestovo ? 'PestovoAgrRegistry' : 'PestovoAgrRegistry_' + key.replace(/-/g, '_'),
        rel: path.relative(path.join(__dirname, '..'), out).split(path.sep).join('/')
    }), 'utf8');

    if (changed) {
        console.log('изменения: +' + diff.added.length + ' / −' + diff.removed.length +
            ' / HI ' + diff.hcpChanged.length);
    } else {
        console.log('изменений нет — база совпадает с реестром АГР');
    }
    // Сводку видно в CI даже когда файл не изменился и коммита не будет:
    // GitHub при ошибке показывает только последние строки, поэтому печатаем
    // её как аннотацию notice — иначе «не изменилось» не отличить от «сборка
    // ничего не нашла и молча оставила старое».
    const summary = 'клуб «' + club + '»: страниц ' + (pagesSeen || 1) + ', получено ' +
        scraped.length + ', итого в базе ' + rows.length +
        (changed ? ', изменения: +' + diff.added.length + ' / −' + diff.removed.length +
            ' / HI ' + diff.hcpChanged.length : ', изменений нет');
    console.log('agr-club-registry: ' + summary + ' → ' +
        path.relative(process.cwd(), out));
    if (process.env.GITHUB_ACTIONS) console.log('::notice title=agr-club-registry::' + summary);
    // Всё, что нужно журналу обновлений (settings/rusgolf/autoLog в RTDB):
    // сборщик кладёт это в файл отчёта, а workflow пересылает в базу.
    return {
        club, key, file: out, rows: rows.length, changed, diff,
        fileRel: path.relative(path.join(__dirname, '..'), out).split(path.sep).join('/'),
        durationMs: Date.now() - startedAt,
        pages: pagesSeen || 1,
        scraped: scraped.length,
        failedPages: failedPageList,
        total: rows.length,
        added: diff.added,
        removed: diff.removed,
        hcpChanged: diff.hcpChanged,
        complete: !failedReported
    };
}

/** Очередь клубов с автообновлением (tools/clubs.json). */
function readQueue() {
    let list;
    try {
        const data = JSON.parse(fs.readFileSync(QUEUE_FILE, 'utf8'));
        list = Array.isArray(data.clubs) ? data.clubs : [];
    } catch (e) {
        list = [{ club: CLUB_DEFAULT }];
    }
    return list.map(c => (typeof c === 'string' ? { club: c } : c)).filter(c => c && c.club);
}

/** Главный клуб (Пестово) — у него есть переключатель «обновлять автоматически». */
function isMainClub(club) {
    return normalizeClub(club) === normalizeClub(CLUB_DEFAULT);
}

/**
 * Запись в журнал по итогам одного клуба в режиме --all.
 *
 * Пишем КАЖДЫЙ запуск, а не только удачный и не только с изменениями:
 * «ночью ничего не произошло» и «ночью не запускалось» в админке должны
 * выглядеть по-разному. Журнал ведётся по ключу клуба (autoLog/<key>),
 * поэтому несколько запусков подряд не копят мусор — хранится последний.
 */
async function logBuildResult(item, result, token) {
    let entry;
    if (result && result.error) {
        entry = {
            atMs: Date.now(),
            status: 'error',
            total: null,
            added: [], removed: [], hcpChanged: [], failedPages: [],
            error: result.error
        };
    } else if (result && result.skipped) {
        entry = {
            atMs: Date.now(),
            status: 'skipped',
            total: null,
            added: [], removed: [], hcpChanged: [], failedPages: []
        };
    } else {
        const hasPages = (result.failedPages || []).length;
        entry = {
            atMs: Date.now(),
            status: result.changed ? 'ok' : (hasPages ? 'partial' : 'no-changes'),
            total: result.total === undefined ? null : result.total,
            added: result.added || [],
            removed: result.removed || [],
            hcpChanged: result.hcpChanged || [],
            failedPages: result.failedPages || [],
            durationMs: result.durationMs || 0,
            pages: result.pages || 0
        };
        if (result.fileRel) {
            entry.patch = {
                [result.fileRel]: '+' + (result.added || []).length + ' −' + (result.removed || []).length
            };
        }
    }
    console.log('журнал: «' + item.club + '» — ' + entry.status +
        (entry.added.length ? ' (+' + entry.added.length + ' / −' + entry.removed.length +
            ' / HI ' + entry.hcpChanged.length + ')' : ''));
    return writeAutoLog(result && result.club || item.club,
        (result && result.key) || item.key || clubKey(item.club), entry, token);
}

/**
 * Выключено ли автообновление в настройках (settings/rusgolf/auto).
 *
 * Настройка живёт в Realtime Database, поэтому в CI её читают напрямую из
 * REST API базы — ключ известен, а read у settings публичный (database.rules.json).
 * Иначе переключатель в админке был бы фикцией: расписание всё равно
 * запускало бы сборку по ночам.
 *
 * Возвращает { enqueued, skipped, requested }: skipped — клуб, который
 * выключен; requested — решение прочитать настройки вообще (в ручном запуске
 * переключатель игнорируется: нажали «Run workflow» — значит, надо).
 */
async function readAutoFlags(opts) {
    const o = opts || {};
    const out = { enqueued: false, skipped: null, requested: false };
    if (o.force || !process.env.GITHUB_ACTIONS) return out;
    const url = dbBase() + '/settings/rusgolf/auto.json';
    const headers = { Accept: 'application/json' };
    if (process.env.FIREBASE_DB_TOKEN) {
        headers.Authorization = 'Bearer ' + process.env.FIREBASE_DB_TOKEN;
    }
    try {
        const res = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const cfg = await res.json();
        out.requested = true;
        if (cfg && cfg.enabled === false && (!cfg.club || isMainClub(cfg.club))) {
            out.enqueued = false;
        } else {
            out.enqueued = true;
        }
    } catch (e) {
        // Настройку не прочитали — лучше обновиться, чем молча пропустить день.
        console.log('настройки автообновления недоступны (' + ((e && e.message) || e) +
            ') — обновляю, как раньше');
        out.requested = false;
        out.enqueued = true;
    }
    return out;
}

function listBuilt() {
    const out = [];
    const main = readExistingFull(OUT_DEFAULT);
    if (main.rows.length) {
        out.push({ club: CLUB_DEFAULT, file: 'js/agr-registry.js', rows: main.rows.length });
    }
    try {
        fs.readdirSync(CLUBS_DIR).filter(f => f.endsWith('.js')).forEach(f => {
            const full = path.join(CLUBS_DIR, f);
            const data = readExistingFull(full);
            const src = fs.readFileSync(full, 'utf8');
            const name = (src.match(/club: ("[^"]*"|'[^']*')/) || [])[1];
            out.push({
                club: name ? JSON.parse(name.replace(/'/g, '"')) : f.replace(/\.js$/, ''),
                file: 'js/clubs/' + f,
                rows: data.rows.length
            });
        });
    } catch (e) { /* папки нет */ }
    return out;
}

async function main() {
    if (hasFlag('--list')) {
        const built = listBuilt();
        if (!built.length) { console.log('базы клубов ещё не собраны'); return; }
        built.forEach(b => console.log(b.club + ' — ' + b.rows + ' игроков, ' + b.file));
        return;
    }

    if (hasFlag('--all')) {
        const force = hasFlag('--force');
        const flags = await readAutoFlags({ force: force });
        const reportFile = arg('--report', process.env.AGR_REPORT_FILE || '');
        const queue = readQueue();
        const results = [];
        if (!flags.enqueued && queue.length === 1) {
            // Автообновление выключено в админке — не дёргаем АГР и честно
            // пишем это в журнал, чтобы выключенный переключатель не выглядел
            // как «сборка опять ничего не нашла».
            const item = { club: queue[0].club, key: queue[0].key || clubKey(queue[0].club) };
            item.skipped = true;
            item.logResult = await logBuildResult(item, item, process.env.FIREBASE_DB_TOKEN || '');
            results.push(item);
            console.log('автообновление выключено в настройках — клуб «' + queue[0].club + '» пропущен');
        } else {
            const token = process.env.FIREBASE_DB_TOKEN || '';
            for (const item of queue) {
                let result;
                try {
                    result = await buildClub({ club: item.club, key: item.key });
                } catch (e) {
                    // Один упавший клуб не должен останавливать остальные.
                    console.error('клуб «' + item.club + '»: ' + e.message);
                    if (process.env.GITHUB_ACTIONS) {
                        console.log('::warning title=agr-club(' + item.club + ')::' + e.message);
                    }
                    result = {
                        club: item.club,
                        key: item.key || clubKey(item.club),
                        error: e.message,
                        code: e.code || ''
                    };
                }
                // Журнал пишем сразу после клуба: следующий клуб может идти
                // минутами, а при таймауте job запись уже будет на месте.
                result.logResult = await logBuildResult(item, result, token);
                results.push(result);
            }
        }
        // Отчёт — в журнал «Автоматическое обновление гандикапов» (по клубу,
        // см. logBuildResult). Записи уже сделаны в цикле.
        const logResults = results
            .filter(r => r.logResult)
            .map(r => ({ club: r.club, ok: !!(r.logResult && r.logResult.ok),
                error: (r.logResult && r.logResult.error) || '' }));
        const failed = results.filter(r => r.error).length;
        console.log('итого клубов: ' + results.length + ', с ошибкой: ' + failed);
        if (reportFile) {
            try {
                fs.writeFileSync(reportFile, JSON.stringify({
                    at: Date.now(),
                    trigger: process.env.GITHUB_EVENT_NAME || '',
                    ref: process.env.GITHUB_REF_NAME || '',
                    sha: process.env.GITHUB_SHA || '',
                    committed: !!process.env.AGR_COMMITTED,
                    log: logResults,
                    results: results
                }, null, 2), 'utf8');
                console.log('отчёт журнала: ' + reportFile);
            } catch (e) {
                console.error('отчёт не записан: ' + ((e && e.message) || e));
            }
        }
        if (failed) process.exitCode = 1;
        return;
    }

    const club = arg('--club', CLUB_DEFAULT);
    const out = arg('--out', '');
    const key = arg('--key', '');
    const res = await buildClub({
        club, key,
        out: out || fileForClub(club),
        from: arg('--from', ''),
        merge: hasFlag('--merge')
    });
    // Ручной одиночный прогон тоже оставляет след в журнале — по флагу, чтобы
    // локальные прогоны во время разработки не мусорили в боевой базе.
    if (hasFlag('--log')) {
        res.logResult = await logBuildResult({ club, key }, res, process.env.FIREBASE_DB_TOKEN || '');
    }
    // Машиночитаемая сводка для workflow (чтобы коммит и сообщение бота
    // знали, какой файл изменился и что в нём).
    if (hasFlag('--json')) console.log(JSON.stringify(res));
}

if (require.main === module) {
    main().catch(e => {
        console.error('agr-club-registry:', e && e.message);
        process.exit(1);
    });
}
module.exports = {
    parseRows, render, lastPage, readExisting, readExistingFull, diffRows,
    clubKey, fileForClub, normalizeClub, buildClub, readQueue, listBuilt,
    searchQueryFor, clubKeyNorm,
    readAutoFlags, writeAutoLog, logBuildResult, isMainClub, RTDB_KEY,
    MIN_ROWS, HISTORY_LIMIT
};
