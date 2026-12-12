#!/usr/bin/env node
'use strict';
/*
 * tools/check-entry-preview-mobile.js — мобильный предпросмотр экрана игры в админке (1.189.0).
 *
 * Что проверяем:
 *   1. в админке нет «синтетического» макета (.score-entry-mock /
 *      pestovoScoreEntryMockHTML) — предпросмотр обязан строиться из настоящей
 *      страницы;
 *   2. предпросмотр — это #active-scoring-view из setup-round.html в iframe
 *      шириной телефона: те же CSS в том же порядке, реальные
 *      #save-hole-btn/.score-pad/#dual-score-panel;
 *   3. правила @media(max-width:560px) внутри предпросмотра реально
 *      срабатывают (навигация лунок = 6 колонок, отступы карточки 11px);
 *   4. черновик админки (компоновка, акцент, размер цифр, порядок, видимость)
 *      применяется к предпросмотру СРАЗУ, до сохранения, и без перезагрузки
 *      iframe;
 *   5. 360/390/430px: нет горизонтального переполнения, тач-цели ≥44px;
 *   6. одиночный режим: панели маркера нет, одна колонка.
 *
 * Запуск: node tools/check-entry-preview-mobile.js
 * Без libnss3: bash tools/build-stub-libs.sh &&
 *   CHROMIUM_EXTRA_LIBS=$PWD/tools/.browser-stub node tools/check-entry-preview-mobile.js
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const assert = require('assert');
const { JSDOM } = require('jsdom');
const { chromium } = require('playwright');
const binary = require('@sparticuz/chromium');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const MIME = {
    '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html',
    '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml',
    '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.woff': 'font/woff'
};

// ── Фикстура: настоящая разметка вкладки «Экран ввода счёта» ──────────────
const adminDoc = new JSDOM(read('admin.html')).window.document;
const tab = adminDoc.getElementById('tab-scoreentry');
assert(tab, 'admin.html содержит #tab-scoreentry');
const tnTab = adminDoc.getElementById('tab-tncards');
assert(tnTab, 'admin.html содержит #tab-tncards');
const fixture = '<!doctype html><html lang="ru"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<link rel="stylesheet" href="css/style.css">' +
    '<link rel="stylesheet" href="css/theme-v2.css">' +
    '<link rel="stylesheet" href="css/pr164.css">' +
    '<link rel="stylesheet" href="css/pr164-adapter.css">' +
    '<link rel="stylesheet" href="css/clarity.css">' +
    '</head><body class="admin-page">' +
    tab.outerHTML.replace('class="admin-section hidden"', 'class="admin-section"') +
    tnTab.outerHTML.replace('class="admin-section hidden"', 'class="admin-section"') +
    '<script src="js/ui-events.js"></script>' +
    '<script src="js/course-config.js"></script>' +
    '<script src="js/date-range.js"></script>' +
    '<script src="js/dom.js"></script>' +
    '<script src="js/format.js"></script>' +
    '<script src="js/i18n.js"></script>' +
    '<script src="js/utils.js"></script>' +
    '<script src="js/admin-entry-preview.js"></script>' +
    '<script src="js/admin-display.js"></script>' +
    '<script>renderPestovoDisplayAdmin("scoring", true);</script>' +
    '</body></html>';

function serve(req, res) {
    const url = decodeURIComponent(req.url.split('?')[0]);
    if (url === '/fixture.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(fixture);
        return;
    }
    const file = path.join(root, '.' + url);
    if (!file.startsWith(root) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
        res.writeHead(404);
        res.end();
        return;
    }
    res.writeHead(200, { 'Content-Type': (MIME[path.extname(file)] || 'application/octet-stream') + '; charset=utf-8' });
    res.end(fs.readFileSync(file));
}

function frameReport(page, scope) {
    return page.evaluate(sel => {
        // Число колонок в computed grid-template-columns. Простой split(' ')
        // врёт на minmax(0px, 1fr): запятая внутри функции добавляет «токен»,
        // и одна колонка выглядит как две.
        const countTracks = value => String(value || '').replace(/minmax\([^)]*\)/g, 'minmax').split(' ').filter(Boolean).length;
        const frame = document.querySelector('iframe[data-entry-preview-frame="' + (sel || 'scoring') + '"]');
        if (!frame) return null;
        const doc = frame.contentDocument, win = frame.contentWindow;
        const entry = doc.querySelector('.score-entry');
        const panel = doc.getElementById('dual-score-panel');
        const marker = doc.getElementById('marker-input-container');
        const taps = Array.from(entry.querySelectorAll('.hole-btn,.dual-btn,.score-pad-key,#save-hole-btn'))
            .filter(el => el.getBoundingClientRect().height > 0)
            .map(el => el.getBoundingClientRect().height);
        return {
            innerWidth: win.innerWidth,
            sheets: Array.from(doc.querySelectorAll('link[rel="stylesheet"]')).map(l => l.getAttribute('href').split('?')[0]),
            layout: entry.getAttribute('data-entry-layout'),
            mobileSplit: entry.getAttribute('data-entry-mobile-split'),
            accent: entry.getAttribute('data-entry-accent'),
            size: entry.getAttribute('data-entry-size'),
            order: Array.from(entry.children).filter(el => el.hasAttribute('data-entry-block'))
                .map(el => el.getAttribute('data-entry-block')),
            navColumns: countTracks(win.getComputedStyle(doc.querySelector('.hole-nav')).gridTemplateColumns),
            entryPadding: win.getComputedStyle(entry).padding,
            panelColumns: countTracks(win.getComputedStyle(panel).gridTemplateColumns),
            panelRaw: win.getComputedStyle(panel).gridTemplateColumns,
            panelDisplay: win.getComputedStyle(panel).display,
            markerDisplay: marker ? win.getComputedStyle(marker).display : 'missing',
            bodyBg: win.getComputedStyle(doc.body).backgroundColor,
            hasSave: !!doc.getElementById('save-hole-btn'),
            hasPad: !!doc.querySelector('.score-pad .score-pad-key'),
            holes: doc.querySelectorAll('#play-holes-nav .hole-btn').length,
            hidden: {
                distance: (doc.querySelector('[data-display-key="distance"]') || { getAttribute: () => null }).getAttribute('data-display-hidden'),
                pace: (doc.getElementById('group-pace-assistant') || { getAttribute: () => null }).getAttribute('data-display-hidden')
            },
            overflow: doc.documentElement.scrollWidth > win.innerWidth + 1,
            scrollWidth: doc.documentElement.scrollWidth,
            minTap: taps.length ? Math.min.apply(null, taps) : 0
        };
    }, scope);
}

(async () => {
    // ── 1. Синтетического макета больше нет ───────────────────────────────
    assert(!read('js/admin-display.js').includes('pestovoScoreEntryMockHTML'),
        'admin-display.js больше не собирает отдельный макет экрана');
    assert(!read('admin.html').includes('score-entry-mock'),
        'admin.html не содержит вёрстки старого макета');
    assert(read('js/admin-entry-preview.js').includes("'setup-round.html'"),
        'предпросмотр читает настоящий setup-round.html');

    const stylesOfSetup = (() => {
        const doc = new JSDOM(read('setup-round.html')).window.document;
        return Array.from(doc.querySelectorAll('link[rel="stylesheet"]')).map(l => l.getAttribute('href').split('?')[0]);
    })();

    const server = http.createServer(serve);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + server.address().port;
    const browser = await chromium.launch({
        executablePath: await binary.executablePath(), args: binary.args, headless: true,
        env: process.env.CHROMIUM_EXTRA_LIBS ? { ...process.env, LD_LIBRARY_PATH: process.env.CHROMIUM_EXTRA_LIBS } : undefined
    });
    try {
        const page = await browser.newPage({ viewport: { width: 1100, height: 1200 }, hasTouch: true });
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
        await page.route('**/favicon.ico', route => route.fulfill({ status: 404, body: '' }));
        await page.goto(origin + '/fixture.html');
        await page.waitForFunction(() => {
            const frame = document.querySelector('iframe[data-entry-preview-frame="scoring"]');
            return !!(frame && frame.contentDocument && frame.contentDocument.querySelector('.score-entry'));
        }, null, { timeout: 20000 });
        await page.waitForTimeout(400);

        // ── 2. Настоящая страница и тот же набор CSS ──────────────────────
        let report = await frameReport(page);
        assert(report, 'в админке есть iframe предпросмотра');
        assert.deepStrictEqual(report.sheets, stylesOfSetup,
            'предпросмотр грузит тот же список CSS в том же порядке, что setup-round.html: ' +
            JSON.stringify(report.sheets));
        assert(report.hasSave && report.hasPad, 'в предпросмотре есть настоящие #save-hole-btn и клавиатура счёта');
        assert.strictEqual(report.holes, 18, 'в предпросмотре 18 лунок навигации');
        assert.strictEqual(report.innerWidth, 390, 'iframe предпросмотра — ширина телефона по умолчанию (390px)');
        // Мобильный масштаб: @media(max-width:560px) из css/style.css.
        assert.strictEqual(report.navColumns, 6, 'в предпросмотре срабатывает мобильная сетка лунок (6 колонок)');
        assert.strictEqual(report.entryPadding, '11px', 'в предпросмотре действуют мобильные отступы карточки (11px)');
        assert.strictEqual(report.bodyBg, 'rgb(11, 26, 14)', 'предпросмотр на тёмном фоне телефона, как игра');

        // ── 3. Черновик админки применяется до сохранения и на лету ───────
        const identity = await page.evaluate(() => {
            const frame = document.querySelector('iframe[data-entry-preview-frame="scoring"]');
            window.__previewFrame = frame;
            window.__previewHost = document.getElementById('score-entry-display-preview');
            window.__previewDevice = frame.closest('.entry-preview');
            return true;
        });
        assert.strictEqual(identity, true, 'iframe предпросмотра существует');
        await page.locator('#score-entry-display-layouts [data-score-layout="split"]').click();
        await page.locator('#score-entry-display-accent [data-score-accent="azure"]').click();
        await page.locator('#score-entry-display-size [data-score-size="xl"]').click();
        await page.waitForTimeout(250);
        report = await frameReport(page);
        assert.strictEqual(report.layout, 'split', 'клик по плитке компоновки меняет предпросмотр');
        assert.strictEqual(report.accent, 'azure', 'клик по акценту меняет предпросмотр');
        assert.strictEqual(report.size, 'xl', 'клик по размеру цифр меняет предпросмотр');
        assert.deepStrictEqual(await page.evaluate(() => {
            const frame = document.querySelector('iframe[data-entry-preview-frame="scoring"]');
            return frame === window.__previewFrame;
        }), true, 'предпросмотр обновляется без перезагрузки iframe (нет мигания)');

        // Видимость: снимаем «дистанция» и «темп игры» — элементы исчезают.
        await page.locator('#score-entry-display-elements input[data-display-key="distance"]').uncheck();
        await page.locator('#score-entry-display-elements input[data-display-key="pace"]').uncheck();
        await page.waitForTimeout(250);
        report = await frameReport(page);
        assert.strictEqual(report.hidden.distance, 'true', 'скрытие элемента в админке отражается в предпросмотре');
        assert.strictEqual(report.hidden.pace, 'true', 'скрытие темпа игры отражается в предпросмотре');
        await page.locator('#score-entry-display-elements input[data-display-key="distance"]').check();
        await page.locator('#score-entry-display-elements input[data-display-key="pace"]').check();

        // Порядок блоков: кнопка «вверх» у третьего блока меняет порядок в предпросмотре.
        await page.evaluate(() => movePestovoDisplayDraftOrder('scoring', 2, -1));
        await page.waitForTimeout(250);
        report = await frameReport(page);
        assert.notStrictEqual(report.order.join(','), 'info,holes,input',
            'порядок блоков из админки применяется в предпросмотре: ' + report.order.join(','));

        // ── 4. Ширины и тач-цели ──────────────────────────────────────────
        for (const width of [360, 390, 430]) {
            await page.locator('[data-act="setPestovoEntryPreviewWidth"][data-arg="' + width + '"]').click();
            await page.waitForTimeout(200);
            report = await frameReport(page);
            assert.strictEqual(report.innerWidth, width, 'ширина предпросмотра переключается на ' + width + 'px');
            assert.strictEqual(report.overflow, false,
                'внутри телефона нет горизонтального переполнения: ' + width + 'px (' + report.scrollWidth + ')');
            assert(report.minTap >= 44, 'тач-цели внутри предпросмотра ≥44px: ' + width + 'px — ' + report.minTap);
        }

        // ── 4b. Раздельный счёт на телефоне (1.191.0) ─────────────────────
        // Выбор из админки меняет кадр сразу, без сохранения: «Всегда
        // раздельно» оставляет два счёта бок о бок даже на 360px, «Всегда
        // столбиком» ставит их друг под друга.
        await page.locator('[data-act="setPestovoEntryPreviewMode"][data-arg="group"]').click();
        // Компоновки «Разделённая»/«Карточки» сами держат две колонки на
        // телефоне — режим проверяем на «Классике», где решает именно он.
        await page.locator('#score-entry-display-layouts [data-score-layout="classic"]').click();
        await page.locator('[data-score-mobile-split="auto"]').click();
        await page.waitForTimeout(200);
        report = await frameReport(page);
        assert.strictEqual(report.mobileSplit, 'auto', 'по умолчанию в предпросмотре режим «как в виде экрана»');
        assert.strictEqual(report.panelColumns, 1, 'auto: на телефоне половины друг под другом');
        for (const width of [360, 390, 430]) {
            await page.locator('[data-act="setPestovoEntryPreviewWidth"][data-arg="' + width + '"]').click();
            await page.locator('[data-score-mobile-split="split"]').click();
            await page.waitForTimeout(200);
            report = await frameReport(page);
            assert.strictEqual(report.mobileSplit, 'split', 'режим раздельного счёта попадает в кадр: ' + width + 'px');
            assert(report.panelColumns >= 3, 'split: два счёта бок о бок в предпросмотре: ' + width + 'px');
            assert.strictEqual(report.overflow, false, 'split: нет переполнения внутри телефона: ' + width + 'px');
            assert(report.minTap >= 44, 'split: тач-цели ≥44px: ' + width + 'px — ' + report.minTap);
        }
        await page.locator('[data-score-mobile-split="stacked"]').click();
        await page.waitForTimeout(200);
        report = await frameReport(page);
        assert.strictEqual(report.mobileSplit, 'stacked', 'режим «всегда столбиком» применяется в кадре');
        assert.strictEqual(report.panelColumns, 1, 'stacked: одна колонка в предпросмотре');
        await page.locator('[data-score-mobile-split="auto"]').click();
        await page.waitForTimeout(150);

        // ── 5. Одиночный раунд ────────────────────────────────────────────
        await page.locator('[data-act="setPestovoEntryPreviewMode"][data-arg="single"]').click();
        await page.waitForTimeout(250);
        report = await frameReport(page);
        assert.strictEqual(report.markerDisplay, 'none', 'в одиночном режиме панели маркера в предпросмотре нет');
        assert.strictEqual(report.panelColumns, 1, 'в одиночном режиме в предпросмотре одна колонка');
        await page.locator('[data-act="setPestovoEntryPreviewMode"][data-arg="group"]').click();
        await page.waitForTimeout(250);
        report = await frameReport(page);
        assert.notStrictEqual(report.markerDisplay, 'none', 'в групповом режиме панель маркера возвращается');

        // ── 6. Вкладка турнирного ввода: свой предпросмотр ─────────────────
        const tn = await page.evaluate(async () => {
            const host = document.getElementById('tn-score-display-preview');
            renderPestovoDisplayAdmin('tournamentScoring', true);
            await new Promise(resolve => setTimeout(resolve, 1200));
            const frame = host && host.querySelector('iframe[data-entry-preview-frame="tournamentScoring"]');
            return { ok: !!(frame && frame.contentDocument && frame.contentDocument.querySelector('.score-entry')),
                html: host ? host.innerHTML.slice(0, 160) : 'no host' };
        });
        assert.strictEqual(tn.ok, true, 'вкладка «Турнирный ввод счёта» показывает свой мобильный предпросмотр');

        // ── 7. Узкий экран самого админа: корпус влезает целиком ──────────
        await page.setViewportSize({ width: 360, height: 900 });
        await page.waitForTimeout(500);
        const narrow = await page.evaluate(() => {
            const host = document.getElementById('score-entry-display-preview');
            const phone = host.querySelector('.entry-phone');
            const frame = host.querySelector('iframe');
            return {
                pageOverflow: document.documentElement.scrollWidth > innerWidth + 1,
                phoneRight: phone.getBoundingClientRect().right,
                phoneLeft: phone.getBoundingClientRect().left,
                viewport: innerWidth,
                scale: getComputedStyle(phone).transform,
                frameWidth: frame.contentWindow.innerWidth
            };
        });
        assert.strictEqual(narrow.pageOverflow, false, 'админка на 360px не получает горизонтального переполнения от предпросмотра');
        assert(narrow.phoneRight <= narrow.viewport + 1,
            'корпус телефона влезает в узкую админку: right=' + narrow.phoneRight + ' из ' + narrow.viewport);
        assert(narrow.scale !== 'none',
            'корпус масштабируется, если не влезает в узкую админку: ' + narrow.scale);
        assert(narrow.phoneLeft >= -1,
            'масштабированный корпус не обрезается слева: left=' + narrow.phoneLeft);
        assert.strictEqual(narrow.frameWidth, 430,
            'ширина iframe остаётся настоящей (430px) — медиазапросы телефона не искажаются');
        await page.setViewportSize({ width: 1100, height: 1200 });
        await page.waitForTimeout(300);

        assert.deepStrictEqual(errors, [], 'нет ошибок на странице предпросмотра');
        console.log('PASS: мобильный предпросмотр экрана игры — настоящая страница, тот же CSS, живой черновик, 360/390/430px, одиночный и групповой режим');
    } finally {
        await browser.close();
        server.close();
    }
})().catch(error => { console.error(error); process.exit(1); });
