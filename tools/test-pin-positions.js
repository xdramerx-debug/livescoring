#!/usr/bin/env node
'use strict';
/*
 * tools/test-pin-positions.js — пин-позиция лунки на экране ввода счёта.
 *
 * Зачем отдельный тест. Панель пин-позиции живёт на трёх экранах ввода счёта
 * (setup-round.html, scorer.html, marker.html), данные приходят из админки
 * через settings/pin_positions, а разворот/сворачивание — свайпом. Ошибка в
 * любой из этих связей тихая: закладка просто не появляется или не
 * открывается, и узнать об этом можно только на поле.
 *
 * Что проверяем:
 *   1. нормализация данных из базы (мусор не ломает экран, зоны только 3×3);
 *   2. разметка: на каждом экране ввода счёта есть хост панели, скрипт
 *      подключён, в админке есть вкладка «Пин-позиции» и редактор;
 *   3. свёрнутый режим — только закладка; разворот — панель с зоной и закрытие;
 *   4. свайп влево разворачивает, свайп вправо сворачивает (touch-события);
 *   5. панель синхронизируется с текущей лункой (любая лунка раунда);
 *   6. выключенная настройка убирает закладку у всех;
 *   7. сохранение из админки пишет settings/pin_positions и сразу применяется;
 *   8. «Центр» по умолчанию: панель показывает центр, даже если лунки нет
 *      в базе, — но только когда позиция явно задана хотя бы для одной лунки;
 *   9. светлая тема и тач-цели описаны в CSS (≥44px закладка).
 */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { JSDOM } = require('jsdom');
const ROOT = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');

const passed = [];
function check(condition, message) {
    assert.ok(condition, message);
    passed.push(message);
}

function makeEnv(extraMarkup) {
    const dom = new JSDOM('<!doctype html><html lang="ru"><body>' +
        '<div id="gate">' + (extraMarkup || '') + '</div></body></html>',
        { runScripts: 'outside-only', url: 'https://club.example/scorer.html?round=r1&player=p1' });
    const win = dom.window;
    win.currentLang = 'ru';
    win.escapeHtml = function (value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    };
    const bindings = {};
    win.bindRealtimeValue = function (key, ref, render) {
        bindings[key] = { ref: ref, render: render };
    };
    win.__bindings = bindings;
    win.holePar = function (h) { return ({ 1: 4, 2: 4, 3: 5, 4: 3 })[h] || 4; };
    win.fmtTime = function (ts) {
        const d = new Date(ts);
        return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
    };
    win.toast = function () {};
    win.vib = function () {};
    win.localStorage.clear();
    win.eval(read('js/pin-position.js'));
    return win;
}

// ── 1. Нормализация ───────────────────────────────────────────────────────
(function testNormalize() {
    const win = makeEnv();
    const empty = win.normalizePinPositions(null);
    check(empty.enabled === true && Object.keys(empty.holes).length === 0,
        'пустое значение: панель включена, лунок нет');

    const messy = win.normalizePinPositions({
        enabled: false,
        note: 'x'.repeat(400),
        updatedAt: '1730000000000',
        updatedBy: 'Судья',
        holes: {
            3: { zone: 'bl', note: 'Ветер слева' },
            7: 'fr',
            42: { zone: 'mc' },
            abc: { zone: 'mc' },
            8: { zone: 'nonsense' },
            9: { zone: 'mc', note: 12345 }
        }
    });
    check(messy.enabled === false, 'выключенная настройка нормализуется в enabled=false');
    check(Object.keys(messy.holes).sort().join(',') === '3,7,9',
        'мусор отбрасывается: остаются только лунки 1–18 с известной зоной');
    check(messy.holes[3].zone === 'bl' && messy.holes[3].note === 'Ветер слева',
        'зона и заметка лунки сохраняются');
    check(messy.holes[7].zone === 'fr', 'строковое значение зоны тоже принимается');
    check(messy.holes[9].note === '', 'нестроковая заметка превращается в пустую строку');
    check(messy.note.length <= 280, 'общая подсказка обрезается по длине');

    check(win.PIN_ZONES.length === 9, 'заданы ровно 9 зон грина (3×3)');
    check(win.PIN_ZONES.every(z => win.PIN_ZONE_META[z] && win.PIN_ZONE_META[z].ru && win.PIN_ZONE_META[z].en),
        'у каждой зоны есть подпись RU/EN и положение на схеме');
    check(win.pinZoneLabel('mc') === 'Центр грина', 'подпись зоны по-русски');
    win.currentLang = 'en';
    check(win.pinZoneLabel('mc') === 'Middle centre', 'подпись зоны по-английски');
    check(win.pinZoneLabel('zz') === '', 'неизвестная зона не даёт «[object Object]»');
})();

// ── 2. Разметка страниц и админки ─────────────────────────────────────────
(function testMarkup() {
    const pages = {
        'setup-round.html': { gate: 'active-scoring-view', source: 'play', panel: 'play-pin-panel' },
        'scorer.html': { gate: 'sc-body', source: 'scorer', panel: 'sc-pin-panel' },
        'marker.html': { gate: 'mk-body', source: 'marker', panel: 'mk-pin-panel' }
    };
    Object.keys(pages).forEach(function (page) {
        const html = read(page);
        const dom = new JSDOM(html).window.document;
        const host = dom.getElementById(pages[page].panel);
        check(!!host, page + ': есть хост панели #' + pages[page].panel);
        check(host.hasAttribute('data-pin-panel'), page + ': хост помечен data-pin-panel');
        check(host.getAttribute('data-pin-source') === pages[page].source,
            page + ': панель знает свою страницу (data-pin-source)');
        check(host.getAttribute('data-pin-gate') === pages[page].gate,
            page + ': панель скрывается вместе с экраном ввода (data-pin-gate)');
        check(!!dom.getElementById(pages[page].gate), page + ': экран-' + pages[page].gate + ' существует');
        check(/<script defer src="js\/pin-position\.js(\?v=[0-9a-zA-Z]+)?"><\/script>/.test(html),
            page + ': подключён js/pin-position.js');
        // Панель не должна попадать в блоки, которые переставляет админка.
        check(!host.hasAttribute('data-entry-block'), page + ': панель не участвует в порядке блоков ввода');
        const entries = dom.querySelectorAll('.score-entry');
        check(entries.length > 0, page + ': экран ввода счёта на месте');
    });

    const admin = new JSDOM(read('admin.html')).window.document;
    check(!!admin.querySelector('[data-admin-group="ops"] [data-arg="pinpositions"]'),
        'в админке есть вкладка «Пин-позиции» в группе «Смена»');
    check(!!admin.getElementById('tab-pinpositions'), 'секция #tab-pinpositions существует');
    const editor = admin.getElementById('pin-pos-editor');
    check(!!editor, 'редактор #pin-pos-editor на месте');
    ['pin-pos-holes', 'pin-pos-grid', 'pin-pos-hole-note', 'pin-pos-note', 'pin-pos-save',
        'pin-pos-status', 'pin-pos-enabled', 'pin-pos-zone-label', 'pin-pos-updated']
        .forEach(function (id) {
            check(!!admin.getElementById(id), 'в редакторе есть #' + id);
        });
    check(/data-admin-src="js\/admin-pin-positions\.js(\?v=[0-9a-zA-Z]+)?"/.test(read('admin.html')),
        'админка лениво грузит js/admin-pin-positions.js');
    check(read('js/admin-lazy.js').indexOf("pinpositions: ['pinpositions']") !== -1,
        'вкладка привязана к ленивой загрузке');
    check(read('js/admin.js').indexOf("t === 'pinpositions'") !== -1,
        'switchTab инициализирует редактор пин-позиций');
    // Ни одного inline-обработчика в новой разметке (CSP без 'unsafe-inline').
    const newMarkup = editor.outerHTML;
    check(!/\son(click|change|input|submit)=/i.test(newMarkup), 'в разметке редактора нет inline-обработчиков');
})();

// ── 3–6. Панель игрока ───────────────────────────────────────────────────
function panelHost(win, id) {
    return win.document.getElementById(id);
}
function touch(win, el, type, x, y) {
    const touchObj = { clientX: x, clientY: y };
    const evt = new win.Event(type, { bubbles: true });
    evt.touches = type === 'touchend' ? [] : [touchObj];
    evt.changedTouches = [touchObj];
    el.dispatchEvent(evt);
}
function swipe(win, el, dx) {
    touch(win, el, 'touchstart', 300, 400);
    touch(win, el, 'touchend', 300 + dx, 400);
}

(function testPanel() {
    const win = makeEnv(
        '<div class="pin-panel" id="sc-pin-panel" data-pin-panel data-pin-source="scorer"' +
        ' data-pin-gate="gate" data-pin-hole="1"></div>'
    );
    win.pestovoPinMountPanels();
    const host = panelHost(win, 'sc-pin-panel');

    // Закладка видна сразу и на любой лунке: без данных лунки — центр грина.
    // Иначе игрок не знает, что фича есть, пока админ не расставит все 18.
    check(host.hidden === false, 'закладка видна сразу, ещё до данных из базы');
    check(host.querySelector('.pin-tab') !== null, 'закладка отрисована без данных');
    check(host.querySelector('.pin-sheet__zone').textContent.indexOf('Центр грина') !== -1,
        'без данных лунки показывает центр грина');
    check(host.querySelector('.pin-sheet__default') !== null,
        'и честно помечает позицию как «по умолчанию»');

    win.pestovoPinPositionsApply({
        enabled: true, updatedAt: 1730000000000, updatedBy: 'Судья',
        holes: { 1: { zone: 'mc', note: 'Ветер в спину' }, 3: { zone: 'bl' } }
    });
    check(host.hidden === false, 'после данных закладка появляется');
    check(host.querySelector('.pin-tab') && !host.classList.contains('is-open'),
        'в свёрнутом режиме видна только закладка');
    const tab = host.querySelector('.pin-tab');
    check(tab.getAttribute('aria-expanded') === 'false', 'у закладки aria-expanded=false');
    check(tab.textContent.indexOf('1') !== -1, 'на закладке номер открытой лунки');
    const sheet = host.querySelector('.pin-sheet');
    check(sheet && sheet.getAttribute('aria-hidden') === 'true', 'панель свёрнута (aria-hidden=true)');
    check(sheet.textContent.indexOf('Центр грина') !== -1, 'панель показывает подпись зоны');
    check(sheet.textContent.indexOf('Ветер в спину') !== -1, 'заметка к лунке видна игроку');
    check(sheet.textContent.indexOf('Ветер') !== -1 && sheet.textContent.indexOf('Обновлено') !== -1,
        'панель сообщает, когда позиция обновлена');

    // Делегированный обработчик закладки (data-act) — как в js/ui-events.js.
    win.pestovoPinExpand('sc-pin-panel');
    check(host.classList.contains('is-open') && tab.getAttribute('aria-expanded') === 'true',
        'тап по закладке разворачивает панель');
    check(sheet.getAttribute('aria-hidden') === 'false', 'развёрнутая панель доступна для скринридера');

    win.pestovoPinCollapse('sc-pin-panel');
    check(!host.classList.contains('is-open') && tab.getAttribute('aria-expanded') === 'false',
        'кнопка «Свернуть» возвращает свёрнутый режим');

    // Свайп влево — развернуть, свайп вправо — свернуть.
    const swipeTarget = host;
    swipe(win, swipeTarget, -120);
    check(host.classList.contains('is-open'), 'свайп влево разворачивает панель');
    swipe(win, swipeTarget, 120);
    check(!host.classList.contains('is-open'), 'свайп вправо сворачивает панель');
    // Вертикальное движение свайпом не считается: страница должна скроллиться.
    touch(win, swipeTarget, 'touchstart', 300, 300);
    touch(win, swipeTarget, 'touchend', 260, 460);
    check(!host.classList.contains('is-open'), 'вертикальный жест не открывает панель');

    // Esc закрывает развёрнутую панель.
    win.pestovoPinExpand('sc-pin-panel');
    win.document.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    check(!host.classList.contains('is-open'), 'Esc сворачивает панель');

    // Любая лунка раунда: панель переключается вместе с открытой лункой.
    win.pestovoPinPanelHole('scorer', 3);
    check(host.querySelector('.pin-tab').textContent.indexOf('3') !== -1,
        'панель следует за открытой лункой раунда');
    check(host.querySelector('.pin-sheet').textContent.indexOf('Дальняя левая') !== -1,
        'на новой лунке показана её зона');
    win.pestovoPinPanelHole('scorer', 2);
    check(host.hidden === false, 'лунка без своей позиции тоже показывает закладку');
    check(host.querySelector('.pin-tab').textContent.indexOf('2') !== -1,
        'номер лунки на закладке обновился');
    check(host.querySelector('.pin-sheet__zone').textContent.indexOf('Центр грина') !== -1,
        'для неотмеченной лунки — центр грина по умолчанию');

    // Выключенная настройка убирает закладку у всех.
    win.pestovoPinPositionsApply({ enabled: false, holes: { 1: { zone: 'mc' } } });
    check(host.hidden === true, 'выключенная настройка скрывает закладку');

    // Смена языка перерисовывает подписи.
    win.pestovoPinPositionsApply({ enabled: true, holes: { 1: { zone: 'mc' } } });
    win.pestovoPinPanelHole('scorer', 1);
    win.currentLang = 'en';
    win.pestovoPinPositionsApply(win.pestovoPinPositions());
    check(host.querySelector('.pin-sheet').textContent.indexOf('Middle centre') !== -1,
        'при переключении на EN подпись зоны переводится');

    // Экран ввода скрыт — панель не висит поверх пустой страницы (на живой
    // странице это делает MutationObserver на контейнере экрана).
    const gate = win.document.getElementById('gate');
    gate.classList.add('hidden');
    win.pestovoPinPositionsApply(win.pestovoPinPositions());
    check(host.hidden === true, 'панель скрывается вместе с экраном ввода счёта');
    gate.classList.remove('hidden');
    win.pestovoPinPositionsApply(win.pestovoPinPositions());
    check(host.hidden === false, 'панель возвращается вместе с экраном ввода счёта');
})();

// ── 6b. Офлайн-кэш: последняя позиция видна и без сети ───────────────────
(function testOfflineCache() {
    const win = makeEnv(
        '<div class="pin-panel" id="sc-pin-panel" data-pin-panel data-pin-source="scorer"' +
        ' data-pin-gate="gate" data-pin-hole="4"></div>'
    );
    win.pestovoPinPositionsApply({ enabled: true, updatedAt: Date.now(), holes: { 4: { zone: 'fr' } } });
    check(win.localStorage.getItem('pestovo_pin_positions') !== null,
        'применённые пин-позиции кладутся в локальный кэш (нужен без сети)');
    // Имитация «холодного» старта: новый документ, база не отвечает.
    const offline = makeEnv(
        '<div class="pin-panel" id="sc-pin-panel" data-pin-panel data-pin-source="scorer"' +
        ' data-pin-gate="gate" data-pin-hole="4"></div>'
    );
    offline.localStorage.setItem('pestovo_pin_positions', JSON.stringify({ enabled: true, holes: { 4: { zone: 'fr' } } }));
    // Модуль грузится заново — так же, как при открытии страницы без сети.
    offline.eval(read('js/pin-position.js'));
    offline.pestovoPinMountPanels();
    offline.pestovoPinPanelHole('scorer', 4);
    const host = panelHost(offline, 'sc-pin-panel');
    check(host.hidden === false, 'без ответа базы панель показывает кэш, а не пустоту');
    check(host.querySelector('.pin-sheet').textContent.indexOf('Ближняя правая') !== -1,
        'из кэша поднимается правильная зона лунки');
})();

// ── 7. Админка: черновик, сохранение, применение ─────────────────────────
(async function testAdmin() {
    const adminHtml = read('admin.html');
    const section = new JSDOM(adminHtml).window.document.getElementById('tab-pinpositions');
    const dom = new JSDOM('<!doctype html><html lang="ru"><body>' + section.outerHTML + '</body></html>',
        { runScripts: 'outside-only', url: 'https://club.example/admin.html' });
    const win = dom.window;
    win.currentLang = 'ru';
    win.escapeHtml = function (value) {
        return String(value == null ? '' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;')
            .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    };
    win.toast = function () {};
    win.vib = function () {};
    win.holePar = function () { return 4; };
    win.fmtTime = function () { return '10:00'; };
    const writes = [];
    const listeners = {};
    win.db = {
        ref: function (pathName) {
            return {
                set: function (value) {
                    writes.push({ path: pathName, value: JSON.parse(JSON.stringify(value)) });
                    return Promise.resolve();
                },
                on: function (event, cb) { listeners[pathName] = cb; }
            };
        }
    };
    win.bindRealtimeValue = function (key, ref, render) { listeners[pestovoKey(key)] = render; };
    function pestovoKey(key) { return key; }
    win.localStorage.clear();
    win.eval(read('js/pin-position.js'));
    // ui-events.js — делегирование data-act: перетаскивание флажка на схеме
    // приходит именно оттуда (pointerdown на #pin-pos-preview-green).
    win.eval(read('js/ui-events.js'));
    win.eval(read('js/admin-pin-positions.js'));

    const doc = win.document;
    win.pinAdminInit();
    check(doc.querySelectorAll('#pin-pos-holes .pin-pos-hole').length === 18,
        'редактор рисует все 18 лунок');
    check(doc.querySelectorAll('#pin-pos-grid .pin-pos-zone').length === 9,
        'редактор рисует сетку 3×3');
    check(doc.querySelector('#pin-pos-holes .pin-pos-hole.is-active').getAttribute('data-arg') === '1',
        'по умолчанию открыта первая лунка');
    check(doc.getElementById('pin-pos-zone-label').textContent === 'Центр грина',
        'новая лунка по умолчанию — центр грина');

    // Visibility is a global setting and is committed immediately, without
    // writing the editor's other fields or waiting for the positions save button.
    win.pinAdminSetEnabled(false);
    await new Promise(resolve => setTimeout(resolve, 0));
    check(writes.some(item => item.path === 'settings/pin_positions/enabled' && item.value === false),
        'выключение плашки сразу сохраняется отдельным глобальным флагом');
    check(win.pestovoPinPositions().enabled === false && doc.getElementById('pin-pos-enabled').checked === false,
        'выключение сразу применяется локально и отражается в переключателе');
    check(doc.getElementById('pin-pos-dirty').hidden === true,
        'переключение плашки не помечает редактор позиций как несохранённый');
    win.pinAdminSetEnabled(true);
    await new Promise(resolve => setTimeout(resolve, 0));
    check(writes.some(item => item.path === 'settings/pin_positions/enabled' && item.value === true),
        'включение плашки сразу сохраняется для всех');
    check(win.pestovoPinPositions().enabled === true,
        'включение сразу применяется на экране игрока');

    win.pinAdminSelectHole(7);
    check(doc.getElementById('pin-pos-hole-title').textContent === 'Лунка 7',
        'выбор лунки переключает активную (номер в заголовке)');
    win.pinAdminSetZone('bl');
    check(doc.getElementById('pin-pos-zone-label').textContent === 'Дальняя левая',
        'выбор зоны обновляет подпись и превью');
    check(doc.getElementById('pin-pos-preview-marker').style.top !== '',
        'маркер в превью двигается вместе с зоной');
    win.pinAdminSetHoleNote('Флажок за бункером');
    win.pinAdminSetNote('Сегодня грин быстрый');
    win.pinAdminSetEnabled(false);
    await new Promise(resolve => setTimeout(resolve, 0));
    check(doc.getElementById('pin-pos-dirty').hidden === false &&
        win.pinAdminPayload().holes[7].zone === 'bl' && win.pinAdminPayload().note === 'Сегодня грин быстрый',
        'глобальное выключение сразу сохраняется, не теряя несохранённые позиции');
    win.pinAdminSetEnabled(true);
    await new Promise(resolve => setTimeout(resolve, 0));
    check(doc.getElementById('pin-pos-dirty').hidden === false,
        'несохранённые правки остаются отмечены после переключения плашки');

    win.pinAdminSave();
    await new Promise(resolve => setTimeout(resolve, 0));
    const saved = writes.find(item => item.path === 'settings/pin_positions');
    check(!!saved, 'сохранение пишет settings/pin_positions');
    check(saved.value.enabled === true && saved.value.holes[7].zone === 'bl',
        'в базе остаётся выбранная зона');
    check(saved.value.holes[7].note === 'Флажок за бункером', 'заметка к лунке сохраняется');
    check(saved.value.note === 'Сегодня грин быстрый', 'общая подсказка сохраняется');
    check(!saved.value.holes[1], 'лунки без изменений в базу не пишутся');

    // ── Ввод в поля размеров (регрессия 1.142.1) ──────────────────────
    // Раньше черновик хранил только «валидное измерение целиком», и
    // перерисовка после первого же нажатия клавиши обнуляла поля: набрать
    // 8,5 было невозможно — каждое следующее поле стирало предыдущее.
    const typeInto = (id, text) => {
        const el = doc.getElementById(id);
        el.value = '';
        for (const ch of text) {
            el.value += ch;
            el.dispatchEvent(new win.Event('input', { bubbles: true }));
            el.dispatchEvent(new win.Event('change', { bubbles: true }));
            win.pinAdminSetMeasure(id.replace('pin-pos-', ''));
        }
        return el.value;
    };
    win.pinAdminSelectHole(9);
    check(typeInto('pin-pos-up', '8,5') === '8,5', 'набор «8,5» в UP не стирается на каждом символе');
    check(typeInto('pin-pos-side', '-3,5') === '-3,5', 'отрицательный SIDE набирается с минусом');
    check(typeInto('pin-pos-depth', '31') === '31', 'DEPTH остаётся в поле после ввода');
    check(typeInto('pin-pos-width', '26') === '26', 'WIDTH остаётся в поле после ввода');
    check(doc.getElementById('pin-pos-up').value === '8,5' &&
        doc.getElementById('pin-pos-depth').value === '31',
        'после ввода всех чисел ранее заполненные поля не обнулились');

    const typedPayload = win.pinAdminPayload();
    const typedMeasure = typedPayload.holes[9] && typedPayload.holes[9].measure;
    check(typedMeasure && typedMeasure.up === 8.5 && typedMeasure.side === -3.5 &&
        typedMeasure.depth === 31 && typedMeasure.width === 26,
        'набранные числа попадают в сохраняемое измерение');
    const hintText = doc.getElementById('pin-pos-measure-hint').textContent;
    check(hintText.indexOf('Флажок 8.5 м от переднего края') !== -1,
        'подсказка под полями объясняет получившееся положение: ' + hintText);

    // Переключение лунки: у каждой лунки свои числа, ничего не теряется.
    win.pinAdminSelectHole(10);
    check(doc.getElementById('pin-pos-up').value === '',
        'у лунки без чисел поля пустые');
    win.pinAdminSelectHole(9);
    check(doc.getElementById('pin-pos-up').value === '8,5' &&
        doc.getElementById('pin-pos-side').value === '-3,5',
        'возврат на лунку показывает её числа, а не пустоту');
    check(win.pinAdminPayload().holes[9].measure.up === 8.5,
        'после переключения лунок числа остаются в сохранении');

    // Неполный набор чисел не уходит в базу как измерение.
    win.pinAdminSelectHole(11);
    typeInto('pin-pos-up', '5');
    typeInto('pin-pos-depth', '30');
    check(!win.pinAdminPayload().holes[11] || !win.pinAdminPayload().holes[11].measure,
        'без SIDE измерение не сохраняется (нужны все три числа)');
    check(doc.getElementById('pin-pos-measure-hint').textContent.indexOf('Нужны все три числа') !== -1,
        'подсказка говорит, какого числа не хватает');

    // ── SIDE свободно, буква L/R — метка (1.144.0) ───────────────────
    // Админ сам решает, как записать сторону: со знаком или без. Буква L/R
    // НЕ переписывает число — она только уточняет сторону и уходит в базу
    // отдельным полем sideLetter.
    win.pinAdminSelectHole(12);
    typeInto('pin-pos-up', '7');
    typeInto('pin-pos-depth', '30');
    typeInto('pin-pos-width', '24');
    typeInto('pin-pos-side', '3,5');
    check(doc.getElementById('pin-pos-side').value === '3,5',
        'SIDE принимает число без минуса');
    check(doc.getElementById('pin-pos-side-r').getAttribute('aria-pressed') === 'false' &&
        doc.getElementById('pin-pos-side-l').getAttribute('aria-pressed') === 'false',
        'без метки буквы не подсвечиваются — сторону задаёт само число');
    win.pinAdminSetSideLetter('R');
    check(doc.getElementById('pin-pos-side').value === '3,5',
        'нажатие R не переписывает число в поле');
    check(win.pinAdminPayload().holes[12].sideLetter === 'R',
        'метка R сохраняется отдельным полем sideLetter');
    check(win.pinAdminPayload().holes[12].measure.side === 3.5,
        'число стороны остаётся тем, что набрал админ');
    check(doc.getElementById('pin-pos-side-l').getAttribute('aria-pressed') === 'false',
        'подсвечена только выбранная буква');
    win.pinAdminSetSideLetter('L');
    check(doc.getElementById('pin-pos-side').value === '3,5' &&
        win.pinAdminPayload().holes[12].sideLetter === 'L',
        'смена метки на L тоже не трогает число');
    check(doc.getElementById('pin-pos-side-caption').textContent.indexOf('3,5 L') !== -1,
        'подпись читается как «3,5 L», хотя в поле 3,5');
    win.pinAdminSetSideLetter('L');
    check(!win.pinAdminPayload().holes[12].sideLetter,
        'повторное нажатие снимает метку — сторона снова по знаку числа');
    check(!Object.prototype.hasOwnProperty.call(win.pinAdminPayload().holes[12], 'sideMode'),
        'в базе нет служебного поля режима — только число и метка');
    // Минус по-прежнему работает как способ задать сторону.
    typeInto('pin-pos-side', '-3,5');
    check(doc.getElementById('pin-pos-side-caption').textContent.indexOf('3,5 L') !== -1,
        'отрицательное число без метки читается как «3,5 L»');
    // Метка сильнее знака: админ так и сказал.
    win.pinAdminSetSideLetter('R');
    check(doc.getElementById('pin-pos-side-caption').textContent.indexOf('3,5 R') !== -1,
        'явная метка R важнее знака минус в поле');

    // ── Отсчёт UP от центра грина (1.144.0) ──────────────────────────
    win.pinAdminSelectHole(15);
    typeInto('pin-pos-depth', '30');
    typeInto('pin-pos-width', '20');
    typeInto('pin-pos-side', '0');
    typeInto('pin-pos-up', '4');
    win.pinAdminSetFromCenter(true);
    check(win.pinAdminDraftOrLoad().holes[15].fromCenter === true,
        'переключатель «от центра» запоминается у лунки в черновике');
    const centerMeasure = win.pinAdminPayload().holes[15].measure;
    check(centerMeasure && centerMeasure.fromCenter === true && centerMeasure.up === 4,
        'измерение с fromCenter уходит в сохраняемое значение');
    const centerPoint = win.pinMeasurePoint(centerMeasure);
    check(Math.abs(centerPoint.y - 0.3667) < 0.01,
        'UP=4 при DEPTH=30 от центра — это 36.7% высоты схемы (а не 86.7%)');
    check(doc.getElementById('pin-pos-up-hint').textContent === 'назад от центра',
        'подпись под UP меняется на «назад от центра»');
    // Половина глубины — предел: за задний край флажок не ставится.
    typeInto('pin-pos-up', '20');
    check(!win.pinAdminPayload().holes[15].measure,
        'UP больше половины DEPTH при отсчёте от центра не сохраняется');
    check(doc.getElementById('pin-pos-measure-hint').textContent.indexOf('половина DEPTH') !== -1,
        'подсказка объясняет предел половины глубины');
    win.pinAdminSetFromCenter(false);
    check(win.pinAdminPayload().holes[15].measure &&
        !win.pinAdminPayload().holes[15].measure.fromCenter,
        'выключение «от центра» возвращает отсчёт от переднего края');

    // ── Флажок на схеме перетаскиванием (1.143.0) ─────────────────────
    // Точка — то, что админ поставил пальцем; она главнее чисел, иначе
    // картинка и цифры противоречили бы друг другу.
    const green = doc.getElementById('pin-pos-preview-green');
    check(!!green && green.getAttribute('data-pd-act') === 'pinAdminDragStart',
        'схема грина в превью принимает жест через data-pd-act (только pointerdown)');
    // Общий data-act на pointerdown — двойное срабатывание: кнопки с data-act
    // получали бы действие и на нажатии, и на клике (в админке это ломало
    // «Отменить» в другой вкладке).
    check(green.getAttribute('data-act') === null,
        'на схеме нет общего data-act — иначе клик и нажатие сработают дважды');
    green.getBoundingClientRect = function () {
        return { left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100 };
    };
    const pointer = function (type, x, y) {
        const event = new win.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
        event.pointerId = 1;
        return event;
    };
    win.pinAdminSelectHole(13);
    green.dispatchEvent(pointer('pointerdown', 120, 30));
    const markerStyle = doc.getElementById('pin-pos-preview-marker').style;
    check(markerStyle.left === '60%' && markerStyle.top === '30%',
        'нажатие на схеме ставит флажок в точку нажатия: ' + markerStyle.left + '/' + markerStyle.top);
    check(!!win.pinAdminDraftOrLoad().holes[13].point,
        'точка запоминается в черновике лунки');
    doc.dispatchEvent(pointer('pointermove', 40, 80));
    doc.dispatchEvent(pointer('pointerup', 40, 80));
    const dragged = win.pinAdminDraftOrLoad().holes[13].point;
    check(dragged && Math.abs(dragged.x - 0.2) < 0.01 && Math.abs(dragged.y - 0.8) < 0.01,
        'перетаскивание двигает флажок за пальцем: ' + JSON.stringify(dragged));
    check(win.pinAdminPayload().holes[13].point &&
        Math.abs(win.pinAdminPayload().holes[13].point.x - dragged.x) < 0.001,
        'точка уходит в сохраняемое значение лунки');
    check(doc.getElementById('pin-pos-preview-marker').classList.contains('is-exact'),
        'поставленная вручную точка выделяется на превью');
    check(doc.getElementById('pin-pos-point-clear').hidden === false,
        'появляется кнопка «Убрать точку»');

    // С DEPTH и WIDTH точка пересчитывает UP и SIDE — цифры не врут.
    win.pinAdminSelectHole(14);
    typeInto('pin-pos-depth', '30');
    typeInto('pin-pos-width', '20');
    win.pinAdminSetPoint({ x: 0.75, y: 0.5 }, true);
    const synced = win.pinAdminDraftOrLoad().holes[14].measure;
    check(synced && synced.up === 15 && synced.side === 5,
        'UP и SIDE пересчитываются из точки по DEPTH и WIDTH: ' + JSON.stringify(synced));
    check(doc.getElementById('pin-pos-up').value === '15' &&
        doc.getElementById('pin-pos-side').value === '5',
        'пересчитанные числа видны в полях');
    win.pinAdminClearPoint();
    check(win.pinAdminDraftOrLoad().holes[14].point === null,
        '«Убрать точку» возвращает флажок к числам');
    check(win.pinAdminPayload().holes[14].point === undefined,
        'удалённая точка не уходит в базу');
    check(typeof saved.value.updatedAt === 'number' && saved.value.updatedAt > 0,
        'сохранение проставляет время обновления');
    // Подтверждение сохранения: до наших правок текст был от первого
    // сохранения, теперь проверяем именно последнее.
    win.pinAdminSave();
    await new Promise(resolve => setTimeout(resolve, 0));
    check(doc.getElementById('pin-pos-status').textContent.indexOf('сохранены') !== -1,
        'администратор видит подтверждение сохранения: ' + doc.getElementById('pin-pos-status').textContent);
    check(win.pestovoPinPositions().holes[7].zone === 'bl',
        'сохранённые позиции сразу видны на этом экране (живое применение)');

    // Выключение показывается игрокам пустой панелью.
    win.pinAdminSetEnabled(false);
    win.pinAdminSave();
    await new Promise(resolve => setTimeout(resolve, 0));
    check(writes.filter(item => item.path === 'settings/pin_positions').pop().value.enabled === false,
        'выключение «Показывать игрокам» уходит в базу');

    // «Все лунки — в центр» очищает явные значения.
    win.pinAdminSelectHole(7);
    win.pinAdminSetZone('fr');
    win.pinAdminResetAll();
    win.pinAdminSave();
    await new Promise(resolve => setTimeout(resolve, 0));
    const reset = writes.filter(item => item.path === 'settings/pin_positions').pop().value;
    check(Object.keys(reset.holes).length === 0, 'сброс в центр не оставляет записей по лункам');

    // Подписка админки идёт через общий реестр (без дублей слушателей).
    check(!!listeners['pin-positions-admin'] || !!listeners['pin-positions'],
        'подписка на пин-позиции зарегистрирована через bindRealtimeValue()');
})()
    .then(function () {
        // ── 8. Качество схемы грина (1.144.0) ────────────────────────────
    (function testImageQuality() {
        const win = makeEnv();
        const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
        // Лимит поднят: раньше 900 000 символов резали всё, что чётче 900 px.
        check(win.PIN_GREEN_IMAGE_MAX_CHARS >= 1500000,
            'лимит схемы поднят до 1.8 МБ — чёткие картинки не отбрасываются');
        const bigEnough = win.normalizePinGreenImage({
            url: 'data:image/jpeg;base64,' + 'A'.repeat(1200000)
        });
        check(!!bigEnough, 'схема на 1.2 МБ больше не отбрасывается как слишком большая');
        check(win.normalizePinGreenImage({ url: 'data:image/jpeg;base64,' + 'A'.repeat(1900000) }) === '',
            'схема больше лимита по-прежнему отбрасывается');
        check(win.normalizePinGreenImage(png) === png, 'обычная схема принимается');

        const adminSrc = read('js/admin-pin-positions.js');
        check(/PIN_ADMIN_IMAGE_FULL_SIDE\s*=\s*2400/.test(adminSrc),
            'по умолчанию схема сжимается до 2400 px по длинной стороне (было 900)');
        check(/PIN_ADMIN_IMAGE_QUALITY\s*=\s*0\.92/.test(adminSrc),
            'качество JPEG поднято до 0.92 (было 0.82)');
        const adminHtml = read('admin.html');
        check(adminHtml.indexOf('id="pin-pos-image-quality"') !== -1 &&
            /value="max"/.test(adminHtml) && /value="compact"/.test(adminHtml),
            'в форме есть выбор «максимально чётко / компактнее»');
        check(adminHtml.indexOf('id="pin-pos-image-recompress"') !== -1,
            'уже загруженную схему можно пережать кнопкой «Сделать крупнее»');
        const css = read('css/style.css');
        check(/\.pin-preview__sheet\{[^}]*max-width:420px/.test(css),
            'превью схемы стало крупнее (420px вместо 230px)');
    })();

    // ── 9. CSS: закладка у правого края, тач-цель, светлая тема ──────
        const css = read('css/style.css');
        check(/\.pin-panel\s*\{[^}]*position:\s*fixed[^}]*right:\s*0/.test(css),
            'панель закреплена у правого края и не участвует в раскладке');
        check(/\.pin-tab\s*\{[^}]*width:\s*44px/.test(css), 'закладка — тач-цель 44px');
        check(/\.pin-panel\.is-open \.pin-sheet\s*\{[^}]*translateX\(0\)/.test(css),
            'развёрнутая панель выезжает слева от закладки');
        check(/\.pin-panel\.is-open \.pin-tab\s*\{[^}]*translateX\(100%\)/.test(css),
            'при развороте закладка уезжает за край');
        check(css.indexOf('body.sun-mode .pin-sheet') !== -1, 'светлая тема описана для панели');
        check(css.indexOf('prefers-reduced-motion') !== -1 && css.indexOf('.pin-tab,.pin-sheet{transition:none;}') !== -1,
            'анимация отключается при prefers-reduced-motion');
        check(/\.pin-sheet__collapse\s*\{[^}]*min-height:\s*44px/.test(css),
            'кнопка «Свернуть» — тач-цель 44px');
        check(/\.pin-sheet\s*\{[^}]*max-height:calc\(100dvh/.test(css) && /\.pin-sheet\s*\{[^}]*overflow-y:auto/.test(css),
            'на низком экране панель прокручивается внутри себя, а не выходит за окно');
        check(/\.pin-sheet\s*\{[^}]*visibility:hidden/.test(css),
            'свёрнутая панель не ловит тапы под закладкой (visibility:hidden)');
        check(/\.pin-panel\.is-open \.pin-sheet\s*\{[^}]*visibility:visible/.test(css),
            'развёрнутая панель снова видима и кликабельна');

        // ── 10. Размеры грина UP / SIDE / DEPTH и схема картинкой ────────
        (function testMeasurements() {
            const win = makeEnv(
                '<div class="pin-panel" id="sc-pin-panel" data-pin-panel data-pin-source="scorer"' +
                ' data-pin-gate="gate" data-pin-hole="1"></div>'
            );
            win.pestovoPinPositionsApply({
                enabled: true, updatedAt: 1730000000000,
                holes: { 1: { zone: 'mc', measure: { up: 7.5, side: -4, depth: 30, width: 24 } } }
            });
            win.pestovoPinMountPanels();
            win.pestovoPinPanelHole('scorer', 1);
            const host = panelHost(win, 'sc-pin-panel');
            const sheet = host.querySelector('.pin-sheet');

            check(sheet.querySelector('.pin-measure') !== null, 'панель показывает числа UP/SIDE/DEPTH');
            check(sheet.querySelectorAll('.pin-measure__row').length === 4,
                'UP, SIDE, DEPTH и WIDTH — четыре значения');
            check(sheet.textContent.indexOf('7.5') !== -1 && sheet.textContent.indexOf('30.0') !== -1,
                'числа выводятся с одной десятой метра');
            check(sheet.querySelector('.pin-sheet__words').textContent.indexOf('7.5 м от переднего края') !== -1,
                'положение описано словами: сколько метров вперёд');
            check(sheet.querySelector('.pin-sheet__words').textContent.indexOf('левее центральной линии') !== -1,
                'SIDE со знаком минус читается как «левее центральной линии»');
            check(sheet.querySelector('.pin-measure').textContent.indexOf('4,0 L') !== -1,
                'SIDE в таблице чисел читается как «4,0 L», а не «-4.0»');
            check(win.pinSideText(4.6) === '4,6 R' && win.pinSideText(-4.6) === '4,6 L' &&
                win.pinSideText(0) === 'C',
                'сторона форматируется числом и буквой L/R, ноль — как C (центр)');

            // Точка флажка: UP/DEPTH = 0.25 вглубь → y=0.75 на схеме (перед снизу),
            // SIDE −4 при WIDTH 24 → x = 0.5 − 4/24 = 0.333.
            const flag = sheet.querySelector('.pin-green__flag');
            check(flag !== null, 'флажок на схеме рисуется отдельным маркером');
            const fx = parseFloat(flag.style.left);
            const fy = parseFloat(flag.style.top);
            check(Math.abs(fx - 33.3) < 0.6, 'SIDE переводится в долю ширины грина (33.3%)');
            check(Math.abs(fy - 75.0) < 0.6, 'UP от переднего края переводится в глубину схемы (75%)');
            check(sheet.querySelectorAll('.pin-green__cell.is-pin').length >= 1 &&
                sheet.querySelectorAll('.pin-green__cell.is-pin i').length === 0,
                'зона 3×3 остаётся подсветкой, но флажок больше не дублируется в ней');

            // Без WIDTH: глубина считается, сторона — по центру.
            win.pestovoPinPositionsApply({
                enabled: true,
                holes: { 2: { zone: 'mc', measure: { up: 15, side: 5, depth: 30 } } }
            });
            win.pestovoPinPanelHole('scorer', 2);
            const f2 = host.querySelector('.pin-green__flag');
            check(Math.abs(parseFloat(f2.style.left) - 50) < 0.6,
                'без WIDTH флажок стоит по центру ширины');
            check(Math.abs(parseFloat(f2.style.top) - 50) < 0.6,
                'половина глубины — середина схемы');

            // Измерение важнее зоны: зона «дальняя левая» не сдвигает флажок.
            win.pestovoPinPositionsApply({
                enabled: true,
                holes: { 3: { zone: 'bl', measure: { up: 3, side: 0, depth: 30, width: 30 } } }
            });
            win.pestovoPinPanelHole('scorer', 3);
            check(Math.abs(parseFloat(host.querySelector('.pin-green__flag').style.top) - 90) < 0.6,
                'при заданных числах зона 3×3 не подменяет положение флажка');

            // Схема грина картинкой: data:URL принимается, флажок ложится поверх.
            const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
            win.pestovoPinPositionsApply({
                enabled: true,
                holes: { 4: { zone: 'mc', measure: { up: 6, side: 0, depth: 24, width: 20 }, image: png } }
            });
            win.pestovoPinPanelHole('scorer', 4);
            const green = host.querySelector('.pin-green');
            check(green.classList.contains('pin-green--photo'), 'со схемой панель переключается на картинку');
            check(green.querySelector('.pin-green__img').getAttribute('src') === png,
                'картинка схемы подставляется в панель');
            check(green.querySelector('.pin-green__flag') !== null, 'флажок остаётся поверх картинки');
            check(green.querySelector('.pin-green__tee') === null,
                'на картинке не рисуется эллипс-заглушка и подпись «ти»');

            // Ручная точка админа главнее чисел: перетащенный на схеме флажок
            // должен встать ровно туда, куда его поставили, даже если числа
            // говорят другое.
            win.pestovoPinPositionsApply({
                enabled: true,
                holes: { 8: {
                    zone: 'mc',
                    measure: { up: 6, side: 0, depth: 24, width: 20 },
                    point: { x: 0.12, y: 0.88 },
                    image: png
                } }
            });
            win.pestovoPinPanelHole('scorer', 8);
            const pinned = host.querySelector('.pin-green__flag');
            check(Math.abs(parseFloat(pinned.style.left) - 12) < 0.6 &&
                Math.abs(parseFloat(pinned.style.top) - 88) < 0.6,
                'ручная точка со схемы ставит флажок игрока ровно туда же (12%/88%)');

            // Точка работает и без чисел: картинка + точка — полноценная позиция.
            win.pestovoPinPositionsApply({
                enabled: true,
                holes: { 9: { zone: 'mc', image: png, point: { x: 0.5, y: 0.25 } } }
            });
            win.pestovoPinPanelHole('scorer', 9);
            const pointOnly = host.querySelector('.pin-green__flag');
            check(Math.abs(parseFloat(pointOnly.style.top) - 25) < 0.6,
                'точка без чисел тоже ставит флажок на схеме');
            check(host.querySelector('.pin-measure') === null,
                'без чисел таблица метров не показывается — только точка на схеме');

            // Отсчёт от центра грина: UP — метры назад от центра.
            win.pestovoPinPositionsApply({
                enabled: true,
                holes: { 12: { zone: 'mc', measure: { up: 4, side: 0, depth: 30, width: 20, fromCenter: true } } }
            });
            win.pestovoPinPanelHole('scorer', 12);
            const fromCenterFlag = host.querySelector('.pin-green__flag');
            check(Math.abs(parseFloat(fromCenterFlag.style.top) - 36.7) < 0.6,
                'UP от центра: 4 м при DEPTH 30 — это 36.7% сверху, а не 86.7%');
            check(host.querySelector('.pin-measure').textContent.indexOf('ОТ ЦЕНТРА') !== -1,
                'панель подписывает UP как «ОТ ЦЕНТРА», а не «UP»');
            check(host.querySelector('.pin-sheet__words').textContent.indexOf('назад от центра грина') !== -1,
                'словами: «назад от центра грина», а не «от переднего края»');

            // Метка стороны: число без минуса + L/R читается как «3,5 L».
            win.pestovoPinPositionsApply({
                enabled: true,
                holes: { 13: { zone: 'mc', sideLetter: 'L', measure: { up: 8, side: 3.5, depth: 30, width: 20 } } }
            });
            win.pestovoPinPanelHole('scorer', 13);
            check(host.querySelector('.pin-measure').textContent.indexOf('3,5 L') !== -1,
                'метка L показывает SIDE как «3,5 L» при положительном числе');
            check(host.querySelector('.pin-sheet__words').textContent.indexOf('левее центральной линии') !== -1,
                'и словами — левее центральной линии');
            check(win.normalizePinPositions({ holes: { 14: { zone: 'mc', measure: { up: 5, side: -5, depth: 30 }, sideLetter: 'x' } } })
                .holes[14].sideLetter === undefined,
                'мусорная метка стороны отбрасывается');

            // Мусор в точке отбрасывается, а не превращается в флажок в углу.
            const withJunkPoint = win.normalizePinPositions({
                holes: { 10: { zone: 'mc', point: { x: 'abc', y: 50 } } }
            });
            check(!withJunkPoint.holes[10].point && !withJunkPoint.holes[10].measure,
                'битая точка отбрасывается, а не превращается в флажок в углу');
            const clamped = win.normalizePinPositions({
                holes: { 11: { zone: 'mc', point: { x: 140, y: -20 } } }
            });
            check(clamped.holes[11].point.x === 1 && clamped.holes[11].point.y === 0,
                'точка за пределами схемы зажимается в 0..1');

            // Мусор в числах не должен ломать панель.
            const dirty = win.normalizePinPositions({
                holes: {
                    5: { zone: 'mc', measure: { up: 99, side: 0, depth: 10 } },
                    6: { zone: 'mc', measure: { up: 3, side: 'abc', depth: 10 } },
                    // Только непроверенная схема: опасная ссылка должна быть
                    // отброшена, а сама зона — остаться рабочей.
                    7: { zone: 'mc', image: 'javascript' + ':alert(1)' },
                    8: { zone: 'mc', measure: { up: 9, side: 0, depth: 10, fromCenter: true } }
                }
            });
            check(dirty.holes[5] && dirty.holes[5].measure && dirty.holes[5].measure.up === 99,
                'UP больше DEPTH сохраняется (пар-3: отсчёт может выходить за задний край грина)');
            check(dirty.holes[8] === undefined,
                'отсчёт от центра дальше заднего края (UP > DEPTH/2) отбрасывается как опечатка');
            check(dirty.holes[6] === undefined, 'нечисловой SIDE — измерение отбрасывается');
            check(dirty.holes[7] !== undefined && dirty.holes[7].image === undefined,
                'опасная ссылка вместо картинки отбрасывается, запись остаётся');
            check(win.normalizePinGreenImage('http://example.com/green.jpg') === '',
                'схемы по http не принимаются — только https и data:image');

            // Полярность SIDE: + вправо, − влево.
            check(win.pinSideRatio({ width: 20, side: 5 }) > 0.5, 'SIDE с плюсом — правая половина грина');
            check(win.pinSideRatio({ width: 20, side: -5 }) < 0.5, 'SIDE с минусом — левая половина грина');
            check(win.pinDepthRatio({ depth: 40, up: 0 }) === 0, 'UP=0 — передний край');
            check(win.pinDepthRatio({ depth: 40, up: 40 }) === 1, 'UP=DEPTH — задний край');
        })();

        // ── 11. Админка: поля размеров и загрузка схемы ───────────────────
        (function testMeasureAdmin() {
            const adminHtml = read('admin.html');
            const doc = new JSDOM(adminHtml).window.document;
            const section = doc.getElementById('tab-pinpositions');
            ['pin-pos-up', 'pin-pos-side', 'pin-pos-depth', 'pin-pos-width'].forEach(function (id) {
                const el = section.querySelector('#' + id);
                check(el !== null, 'в админке есть поле ' + id);
                check(el.getAttribute('inputmode') === 'decimal', id + ': числовая клавиатура на телефоне');
                check(el.getAttribute('data-act') === 'pinAdminSetMeasure', id + ': правка идёт через общий обработчик');
            });
            const file = section.querySelector('#pin-pos-image-input');
            check(file !== null && file.getAttribute('type') === 'file', 'в админке есть загрузка схемы грина');
            check(file.getAttribute('accept').indexOf('image/png') !== -1, 'принимаются только изображения');
            check(file.getAttribute('data-act') === 'pinAdminImageChosen' && file.getAttribute('data-self') === '1',
                'выбор файла передаёт сам input обработчику');
            check(section.querySelector('.pin-preview__green') !== null &&
                section.querySelector('.pin-preview__green').id === 'pin-pos-preview-green',
                'превью игрока в админке принимает картинку схемы');
            check(!/\son(change|click|input)=/i.test(section.outerHTML), 'в разметке редактора нет inline-обработчиков');

            ["'up'", "'side'", "'depth'", "'width'"].forEach(function (field) {
                check(section.innerHTML.indexOf('data-arg="' + field.slice(1, -1) + '"') !== -1,
                    'поле ' + field + ' знает, какое число правит');
            });
        })();

        // ── 12. Скрипты страниц подключают панель до отрисовки шапки ──────
        ['js/scorer.js', 'js/marker.js', 'js/live.js'].forEach(function (file) {
            const src = read(file);
            check(src.indexOf('pestovoPinPanelHole(') !== -1,
                file + ': панель синхронизируется с текущей лункой');
        });

        console.log('PASS: ' + passed.length + ' проверок пин-позиции (свёрнутая закладка, свайп, админка)');
    })
    .catch(function (error) {
        console.error('FAIL: ' + error.message);
        process.exit(1);
    });
