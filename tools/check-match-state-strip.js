#!/usr/bin/env node
'use strict';
// Браузерная проверка полосы «состояние матча / команды» (v1.193.0).
//
// Что проверяем на реальном CSS и настоящих ширинах телефона:
//   1. полоса «Match Play Status» стоит ПОД вводом счёта и НАД темпом игры
//      на setup-round.html (порядок в живом DOM, а не в разметке);
//   2. она занимает ровно одну строку (одна линия текста, высота как у
//      компактной плашки), а не большой блок-карточку;
//   3. нет горизонтального переполнения на 320/390/430px;
//   4. та же полоса появляется в строке активного раунда на главной.
//
// Запуск: node tools/check-match-state-strip.js
// В песочнице без libnss3: CHROMIUM_EXTRA_LIBS=$PWD/tools/.browser-stub \
//   node tools/check-match-state-strip.js
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { chromium } = require('playwright');
const binary = require('@sparticuz/chromium');

const root = path.join(__dirname, '..');
const widths = [320, 390, 430];

(async () => {
    const browser = await chromium.launch({
        executablePath: await binary.executablePath(),
        // --single-process в песочнице роняет браузер при нескольких вкладках
        // подряд (тот же фильтр, что в check-light-english.js).
        args: binary.args.filter(a => a !== '--single-process'),
        headless: true,
        env: process.env.CHROMIUM_EXTRA_LIBS
            ? { ...process.env, LD_LIBRARY_PATH: process.env.CHROMIUM_EXTRA_LIBS }
            : undefined
    });
    try {
        for (const width of widths) {
            const page = await browser.newPage({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true });
            const errors = [];
            page.on('pageerror', error => errors.push(error.message));
            await page.route('**/*', route => {
                const url = new URL(route.request().url());
                const asset = path.join(root, url.pathname.replace(/^\//, ''));
                if (url.hostname !== 'mp-strip.test' || !asset.startsWith(root + '/') || !fs.existsSync(asset) || !fs.statSync(asset).isFile()) {
                    return route.fulfill({ status: 404, body: '' });
                }
                return route.fulfill({ path: asset });
            });
            await page.goto('http://mp-strip.test/setup-round.html');
            // Страница без Firebase: рисуем полосу напрямую через общий помощник.
            // setup-round.html сам грузит js/utils.js и зависимости — догружать
            // их повторно нельзя (повторное объявление констант роняет страницу).
            await page.waitForFunction(() => typeof window.pestovoRoundStateStripHTML === 'function', null, { timeout: 15000 });
            await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' });
            await page.evaluate(() => {
                const view = document.getElementById('active-scoring-view');
                if (view) view.classList.remove('hidden');
                const round = {
                    format: 'Match Play 1v1', startHole: 1, holeRange: '1-18', status: 'active',
                    players: {
                        p1: { name: 'Владимир Воронов', scores: { 1: 4, 2: 4, 3: 3, 4: 5, 5: 4 } },
                        p2: { name: 'Константин Соколов', scores: { 1: 5, 2: 4, 3: 4, 4: 5, 5: 5 } }
                    },
                    participantsList: ['p1', 'p2']
                };
                const el = document.getElementById('match-play-tracker-container');
                if (el) el.innerHTML = pestovoRoundStateStripHTML(round);
                const pace = document.getElementById('group-pace-assistant');
                if (pace) pace.innerHTML = '<div class="card">Темп игры</div>';
            });

            const report = await page.evaluate(() => {
                const strip = document.querySelector('#match-play-tracker-container .mp-strip');
                const tracker = document.getElementById('match-play-tracker-container');
                const entry = document.querySelector('.score-entry');
                const pace = document.getElementById('group-pace-assistant');
                const top = el => el.getBoundingClientRect().top + window.scrollY;
                const rect = strip ? strip.getBoundingClientRect() : null;
                // Считаем строки текста внутри полосы: сколько разных top у детей.
                const children = strip ? Array.from(strip.children) : [];
                // Строки считаем по центрам: у иконки и текста разные высоты,
                // поэтому simple round(top) давал ложные «две строки».
                const centers = children.map(el => {
                    const r = el.getBoundingClientRect();
                    return r.top + r.height / 2;
                }).sort((a, b) => a - b);
                const rows = new Set(centers.map(c => Math.round(c / 8)));
                return {
                    hasStrip: !!strip,
                    singleRow: rows.size <= 1,
                    stripHeight: rect ? Math.round(rect.height) : 0,
                    entryBottom: entry ? top(entry) + entry.getBoundingClientRect().height : 0,
                    trackerTop: tracker ? top(tracker) : 0,
                    paceTop: pace ? top(pace) : 0,
                    overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
                    scrollWidth: document.documentElement.scrollWidth,
                    text: strip ? strip.textContent.replace(/\s+/g, ' ').trim() : ''
                };
            });

            assert(report.hasStrip, 'полоса состояния отрисована на ' + width + 'px');
            assert(report.text.indexOf('Владимир Воронов') !== -1 && report.text.indexOf('Константин Соколов') !== -1,
                'в полосе видны обе стороны матча на ' + width + 'px');
            assert(/\d\/18/.test(report.text), 'в полосе видны пройденные лунки на ' + width + 'px: ' + report.text);
            assert(report.trackerTop >= report.entryBottom - 1,
                'полоса стоит ниже карточки ввода счёта на ' + width + 'px (' + report.trackerTop + ' vs ' + report.entryBottom + ')');
            assert(report.trackerTop < report.paceTop,
                'полоса стоит выше темпа игры на ' + width + 'px (' + report.trackerTop + ' vs ' + report.paceTop + ')');
            assert(report.stripHeight <= 48, 'полоса компактная — одна строка, не карточка: ' + width + 'px → ' + report.stripHeight + 'px');
            assert(report.singleRow, 'содержимое полосы в одну строку на ' + width + 'px');
            assert.strictEqual(report.overflow, false, 'нет горизонтального переполнения: ' + width + 'px (' + report.scrollWidth + ')');
            assert.deepStrictEqual(errors, [], 'нет JS-ошибок на ' + width + 'px');

            await page.close();
        }

        // ── Главная: та же полоса в строке активного раунда ────────────────
        const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
        await page.route('**/*', route => {
            const url = new URL(route.request().url());
            const asset = path.join(root, url.pathname.replace(/^\//, ''));
            if (url.hostname !== 'mp-strip.test' || !asset.startsWith(root + '/') || !fs.existsSync(asset) || !fs.statSync(asset).isFile()) {
                return route.fulfill({ status: 404, body: '' });
            }
            return route.fulfill({ path: asset });
        });
        await page.goto('http://mp-strip.test/index.html');
        await page.waitForFunction(() => typeof window.pestovoRoundStateStripHTML === 'function', null, { timeout: 15000 });
        await page.waitForFunction(() => typeof window.buildLiveRoundRowHTML === 'function', null, { timeout: 15000 });
        const rowReport = await page.evaluate(() => {
            document.body.insertAdjacentHTML('beforeend', '<div class="live-who-list" id="fixture"></div>');
            const round = {
                format: 'Match Play 1v1', startHole: 1, holeRange: '1-18', status: 'active', mode: 'group',
                startTime: Date.now() - 3600000,
                players: {
                    p1: { name: 'Владимир Воронов', scores: { 1: 4, 2: 4 } },
                    p2: { name: 'Константин Соколов', scores: { 1: 5, 2: 5 } }
                },
                participantsList: ['p1', 'p2']
            };
            const html = buildLiveRoundRowHTML('R1', round, round.players, false);
            document.getElementById('fixture').innerHTML = html;
            const strip = document.querySelector('#fixture .mp-strip');
            const row = document.querySelector('#fixture .lwl-row');
            return {
                hasStrip: !!strip,
                sameRow: !!(strip && row && row.contains(strip)),
                text: strip ? strip.textContent.replace(/\s+/g, ' ').trim() : '',
                overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
                width: strip ? Math.round(strip.getBoundingClientRect().width) : 0,
                rowWidth: row ? Math.round(row.getBoundingClientRect().width) : 0,
                belowToggle: !!(strip && row && strip.parentElement &&
                    strip.parentElement.getBoundingClientRect().top >=
                    (row.querySelector('.lwl-toggle') || row).getBoundingClientRect().bottom - 1)
            };
        });
        assert(rowReport.hasStrip, 'на главной в строке активного раунда есть полоса состояния');
        assert(rowReport.sameRow, 'полоса живёт внутри карточки раунда, а не отдельным блоком');
        assert(rowReport.text.indexOf('Воронов') !== -1 && rowReport.text.indexOf('Соколов') !== -1,
            'в полосе на главной видны обе стороны матча');
        assert(rowReport.width > rowReport.rowWidth * 0.6,
            'полоса занимает ширину карточки, а не сжимается в точку: ' + rowReport.width + ' из ' + rowReport.rowWidth);
        assert(rowReport.width <= rowReport.rowWidth, 'полоса не выходит за карточку: ' + rowReport.width + ' ≤ ' + rowReport.rowWidth);
        assert(rowReport.belowToggle, 'полоса стоит отдельным блоком под свёрнутой шапкой карточки');
        assert.strictEqual(rowReport.overflow, false, 'главная без полосы горизонтального переполнения');
        await page.close();

        console.log('check-match-state-strip: OK — полоса состояния на месте, одна строка, без переполнения на ' + widths.join('/') + 'px');
    } finally {
        await browser.close();
    }
})().catch(error => {
    console.error('check-match-state-strip: FAIL —', error && error.message ? error.message : error);
    process.exit(1);
});
