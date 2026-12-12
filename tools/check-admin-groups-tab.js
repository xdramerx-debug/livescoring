#!/usr/bin/env node
/**
 * tools/check-admin-groups-tab.js — вкладка «Сейчас играют» в админке
 * (js/admin-groups.js), версия 1.190.0.
 *
 * Что проверяем на реальном браузере в мобильной ширине:
 *   1) активные раунды всех режимов (соло, группа, турнирная группа на
 *      одного игрока) видны одновременно — именно этого не хватало, когда
 *      вкладка показывала только группы и могла остаться пустой;
 *   2) у каждой строки есть отставание и статус темпа;
 *   3) раскрытая панель показывает состав и тайминги лунок;
 *   4) нет горизонтального переполнения страницы и строки целиком в экране.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { chromium } = require('playwright');
const binary = require('@sparticuz/chromium');

const root = path.join(__dirname, '..');
const M = 60000;

function round(over) {
    return Object.assign({
        status: 'active', mode: 'group', startHole: 1, holeRange: '1-18',
        startTime: Date.now() - 45 * M, tee: 'wh', players: {}
    }, over || {});
}

(async () => {
    const browser = await chromium.launch({
        executablePath: await binary.executablePath(),
        args: binary.args.filter(a => a !== '--single-process'),
        headless: true,
        env: process.env.CHROMIUM_EXTRA_LIBS
            ? Object.assign({}, process.env, { LD_LIBRARY_PATH: process.env.CHROMIUM_EXTRA_LIBS }) : undefined
    });
    try {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        // Страницу отдаём по маршруту (а не setContent): у about:blank
        // localStorage недоступен, и utils.js падал на инициализации.
        const markup = fs.readFileSync(path.join(root, 'admin.html'), 'utf8')
            .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');
        await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: markup }));
        await page.goto('http://admin-groups-tab.test/admin.html');
        for (const css of ['style', 'theme-v2', 'design-presets', 'clarity', 'pr164', 'pr164-adapter']) {
            await page.addStyleTag({ path: path.join(root, 'css', css + '.css') });
        }
        await page.evaluate(() => {
            currentLang = 'ru';
            window.db = null;
            window.toast = function () {};
            document.getElementById('admin-content').classList.remove('hidden');
            document.querySelectorAll('.admin-section').forEach(s => s.classList.add('hidden'));
            document.getElementById('tab-groups').classList.remove('hidden');
        });
        for (const file of ['course-config', 'date-range', 'dom', 'format', 'i18n', 'utils', 'admin-groups']) {
            await page.addScriptTag({ path: path.join(root, 'js', file + '.js') });
        }

        const rounds = {
            'r-group': round({
                groupNo: 2,
                players: {
                    a: { name: 'Иван Кузнецов', scores: { 1: 4, 2: 4, 3: 4 } },
                    b: { name: 'Анна Петрова', scores: { 1: 5, 2: 5, 3: 5 } }
                },
                finishedPlayers: { b: true }
            }),
            'r-solo': round({ mode: 'solo', players: { c: { name: 'Пётр Сидоров', scores: { 1: 5, 2: 4 } } } }),
            'r-tn-one': round({
                mode: 'group', tournamentId: 'tn1', tournamentName: 'Кубок клуба', groupNo: 1,
                players: { d: { name: 'Олег Смирнов', scores: { 1: 5 } } }
            }),
            'r-paused': round({
                mode: 'solo', paused: true, pausedAt: Date.now() - 5 * M, pauseReason: 'Гроза',
                players: { e: { name: 'Мария Волкова', scores: { 1: 4, 2: 4 } } }
            }),
            'r-done': round({ status: 'completed', players: { f: { name: 'Завершён', scores: { 1: 4 } } } })
        };
        await page.evaluate(data => {
            // Снимок базы: вкладка читает только его, сеть не нужна.
            window.adminGroupsSnapshot = { val: () => data };
            renderAdmGroups();
        }, rounds);

        const rows = page.locator('#adm-groups .adm-group-row');
        assert.strictEqual(await rows.count(), 4, 'все активные раунды в списке (соло + 2 группы + пауза)');
        const text = await page.locator('#adm-groups').innerText();
        assert(text.includes('Одиночный раунд'), 'одиночный раунд подписан');
        assert(text.includes('Соло'), 'метка «Соло» видна');
        assert(text.includes('Кубок клуба'), 'название турнира у турнирной группы');
        assert(!text.includes('Завершён'), 'завершённый раунд не показан');
        assert(text.includes('на паузе'), 'сводка сообщает о паузе');
        assert(/[+−-]\s?\d+\s?мин|запас\s?\d+\s?мин|нет данных/.test(text), 'отставание выведено текстом');

        const delays = await page.locator('#adm-groups .adm-group-row .admin-group-delay').count();
        assert.strictEqual(delays, 4, 'у каждой строки есть отставание от графика');

        // Раскрываем все строки и проверяем панель деталей.
        await page.evaluate(() => { admGroupsExpandAll(true); });
        const details = page.locator('#adm-groups .admin-group-meta');
        assert.strictEqual(await details.count(), 4, 'у каждого раунда раскрытая панель метрик');
        assert.strictEqual(await page.locator('#adm-groups .pace-timeline').count(), 4, 'тайминги лунок у каждого раунда');
        const names = await page.locator('#adm-groups').innerText();
        assert(names.includes('Иван Кузнецов') && names.includes('Анна Петрова'), 'состав группы в панели');

        // Мобильная ширина: ничего не выезжает за экран.
        for (const width of [320, 360, 390, 430]) {
            await page.setViewportSize({ width, height: 844 });
            const overflow = await page.evaluate(() => ({
                page: document.documentElement.scrollWidth > innerWidth + 1,
                rows: Array.from(document.querySelectorAll('#adm-groups .adm-group-row')).map(el => {
                    const r = el.getBoundingClientRect();
                    return { left: r.left, right: r.right, width: r.width };
                })
            }));
            assert.strictEqual(overflow.page, false, 'нет горизонтального переполнения при ' + width + 'px');
            const broken = overflow.rows.filter(r => r.width <= 0 || r.left < -1 || r.right > width + 1);
            assert.deepStrictEqual(broken, [], 'все строки в экране при ' + width + 'px');
        }

        // ── Ленивая загрузка: вкладка открыта ПЕРВОЙ (реальный баг 1.192.0) ──
        // admin-groups.js подключается лениво, поэтому до первого открытия
        // вкладки loadAdmGroups() не вызывался. Подписки на rounds нет,
        // adminGroupsSnapshot = null — вкладка показывала «нет активных
        // раундов» при живом раунде. Теперь открытие вкладки само поднимает
        // подписку, и первый же снимок базы наполняет список.
        const lazy = await page.evaluate(() => {
            // Сбрасываем всё, как в свежей вкладке после загрузки admin.js.
            adminGroupsSnapshot = null;
            window.history.replaceState(null, '', '/admin.html');
            let roundsCallback = null;
            window.__unsubscribed = false;
            window.db = {
                ref: function (path) {
                    return {
                        on: function (event, cb) { if (path === 'rounds' && event === 'value') roundsCallback = cb; },
                        off: function () {},
                        once: function () { return Promise.resolve({ val: function () { return null; } }); }
                    };
                }
            };
            document.getElementById('adm-groups').innerHTML = '';
            // Так вкладку открывает switchTabApply() из js/admin.js.
            if (typeof loadAdmGroups === 'function') loadAdmGroups();
            if (typeof renderAdmGroups === 'function') renderAdmGroups();
            return { waiting: document.getElementById('adm-groups').innerText, hasCallback: typeof roundsCallback === 'function' };
        });
        assert.strictEqual(lazy.hasCallback, true, 'открытие вкладки поднимает подписку на rounds (ленивый модуль)');
        assert(/Ждём данные раундов/.test(lazy.waiting), 'до ответа базы вкладка честно пишет «ждём данные», а не «раундов нет»');
        // Приходит первый снимок — список появляется без перезагрузки страницы.
        const afterSnapshot = await page.evaluate(data => {
            // Тот же путь, которым данные приходят в живом приложении:
            // колбэк bindRealtimeValue → adminGroupsSnapshot → renderAdmGroups.
            window.adminGroupsSnapshot = { val: () => data };
            renderAdmGroups();
            return {
                rows: document.querySelectorAll('#adm-groups .adm-group-row').length,
                text: document.getElementById('adm-groups').innerText
            };
        }, rounds);
        assert.strictEqual(afterSnapshot.rows, 4, 'первый снимок базы сразу наполняет вкладку (без перезагрузки страницы)');
        assert(!/Ждём данные/.test(afterSnapshot.text), 'подсказка ожидания исчезает, когда данные пришли');
        // Закрытые раунды по-прежнему не мешают.
        await page.evaluate(() => {
            window.adminGroupsSnapshot = { val: () => ({ done: { status: 'completed', players: { a: { name: 'X', scores: {} } } } }) };
            renderAdmGroups();
        });
        assert(/Раундов в базе: 1/.test(await page.locator('#adm-groups').innerText()),
            'пустое состояние объясняет, что раунды в базе есть, но закрыты');
        // Возвращаем живой снимок для дальнейших проверок.
        await page.evaluate(data => { window.adminGroupsSnapshot = { val: () => data }; renderAdmGroups(); }, rounds);

        // Кнопки строки действительно работают через делегирование [data-act].
        await page.addScriptTag({ path: path.join(root, 'js/ui-events.js') });
        await page.evaluate(() => {
            window.__pausedCalls = [];
            window.openRoundPauseModal = function (_id) { window.__pausedCalls.push(_id); };
            window.readRoundSnapshot = function () { return Promise.resolve({ paused: false }); };
        });
        await page.locator('#adm-groups .adm-group-row').first().click();
        assert.strictEqual(await page.locator('#adm-groups .admin-group-meta').count() >= 1, true, 'клик по строке раскрывает панель');
        // Клик по строке сворачивает/разворачивает панель — развернём обратно,
        // чтобы нажать кнопку внутри.
        await page.locator('#adm-groups .adm-group-row').first().click();
        await page.evaluate(() => { admGroupsExpandAll(true); });
        await page.locator('#adm-groups [data-act="admPauseRound"]').first().click();
        const paused = await page.evaluate(() => window.__pausedCalls.length);
        assert.strictEqual(paused, 1, 'кнопка «Пауза» открывает модалку паузы для своего раунда');

        assert.deepStrictEqual(errors, [], 'ошибок JS нет');
        console.log('PASS: группы сейчас — все активные раунды (соло/группа/турнирная группа) с отставанием, панель деталей, мобильные ширины 320–430px');
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exit(1); });
