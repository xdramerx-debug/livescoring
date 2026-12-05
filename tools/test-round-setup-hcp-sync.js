#!/usr/bin/env node
// Regression coverage for the RUSGOLF handicap refresh on setup-round.
// Кнопка «RUSGOLF» видна сразу после ввода имени и фамилии у ЛЮБОЙ карточки,
// поиск идёт по ФИО (как в админке), при нескольких совпадениях — выбор игрока.
'use strict';
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const html = '<!doctype html><html><body><div id="player-slots">' +
    '<div class="setup-player-card" data-pidx="1"><span id="spc-avatar-1"></span><span id="spc-meta-1"></span>' +
    '<input id="pl-name-1" value="Иван"><input id="pl-last-1" value="Иванов"><input type="hidden" id="pl-mid-1" value=""><input id="pl-uid-1" value="user-1">' +
    '<select id="pl-gender-1"><option value="men" selected>Men</option><option value="women">Women</option></select>' +
    '<select id="pl-tee-1"><option value="bl" selected>Blue</option></select>' +
    '<input id="pl-hcp-1" value="15.0"><input id="pl-field-1" value="16">' +
    '<span class="spc-hcp-slot spc-hcp-slot-head"></span><div class="spc-hcp-slot spc-hcp-slot-body"><button type="button" id="pl-hcp-refresh-1" class="setup-hcp-refresh"><span class="setup-hcp-refresh-text">Refresh</span></button></div>' +
    '<div class="spc-hcp-status hidden" id="pl-hcp-status-1"></div></div>' +
    '<div class="setup-player-card" data-pidx="2"><span id="spc-avatar-2"></span><span id="spc-meta-2"></span>' +
    '<input id="pl-name-2" value="Пётр"><input id="pl-last-2" value="Петров"><input type="hidden" id="pl-mid-2" value=""><input id="pl-uid-2" value="">' +
    '<select id="pl-gender-2"><option value="men" selected>Men</option><option value="women">Women</option></select>' +
    '<select id="pl-tee-2"><option value="bl" selected>Blue</option></select>' +
    '<input id="pl-hcp-2" value=""><input id="pl-field-2" value="">' +
    '<span class="spc-hcp-slot spc-hcp-slot-head"></span><div class="spc-hcp-slot spc-hcp-slot-body"><button type="button" id="pl-hcp-refresh-2" class="setup-hcp-refresh hidden"><span class="setup-hcp-refresh-text">Refresh</span></button></div>' +
    '<div class="spc-hcp-status hidden" id="pl-hcp-status-2"></div></div>' +
    '</div></body></html>';
const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://test.local/setup-round.html' });
const win = dom.window;
win.currentUser = { uid: 'user-1' };
win.currentUserData = { uid: 'user-1', firstName: 'Иван', lastName: 'Иванов', gender: 'men', handicap: 15 };
win.currentLang = 'ru';
win.t = key => key;
win.escapeHtml = value => String(value == null ? '' : value);
win.toast = (message, kind) => { win.__toasts.push({ message, kind }); };
win.__toasts = [];
win.__updates = [];
win.__logs = [];
win.__calcCalls = [];
win.fmtExactHcp = value => Number(value).toFixed(1);
win.calcPlayerFieldHcp = idx => {
    win.__calcCalls.push(idx);
    const field = win.document.getElementById('pl-field-' + idx);
    if (field) field.value = '12';
};
win.db = { ref: p => ({
    update: value => { win.__updates.push({ path: p, value }); return Promise.resolve(); },
    once: () => Promise.resolve({ exists: () => p === 'usersPublic/user-1' })
}) };
win.pestovoLogHcpChange = entry => { win.__logs.push(entry); return Promise.resolve(true); };
// Настоящий клиент RUSGOLF: проверяем и общий разбор ФИО, и поиск по вариантам запроса.
win.eval(fs.readFileSync(path.join(ROOT, 'js/rusgolf-client.js'), 'utf8'));
let rowsForQuery = () => [{ fio: 'Иванов Иван Иванович', number: 'RG-001', hcp: 8.3, gender: 'men', hcpDate: '2026-10-01' }];
win.PestovoRusgolf.fetchViaProxy = query => {
    win.__queries.push(query);
    return Promise.resolve({ rows: rowsForQuery(query), proxy: 'test' });
};
win.__queries = [];
win.eval(fs.readFileSync(path.join(ROOT, 'js/round-setup.js'), 'utf8'));
// Основная часть теста проверяет серверный транспорт (proxy): так работает
// админка и аварийный режим страницы раунда. Режим «IP игрока» — отдельным
// блоком ниже, потому что он ходит напрямую в АГР, а не через fetchViaProxy.
win.eval("setupSetAgrMode('proxy')");

let failures = 0, checks = 0;
function check(condition, message) {
    checks++;
    if (!condition) { failures++; console.error('FAIL:', message); }
    else console.log('ok:', message);
}
function wait(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

(async function run() {
    // Кнопка АГР переезжает: свёрнута — в шапку, раскрыта — под поля имени.
    win.eval('setupWatchCardState(); setupPlaceAllRefreshBtns()');
    const card1 = win.document.querySelector('[data-pidx="1"]');
    const btn1 = win.document.getElementById('pl-hcp-refresh-1');
    card1.classList.remove('open');
    await wait(5);
    check(btn1.parentNode.classList.contains('spc-hcp-slot-head'), 'свёрнутая карточка: кнопка АГР в шапке');
    card1.classList.add('open');
    await wait(5);
    check(btn1.parentNode.classList.contains('spc-hcp-slot-body'), 'раскрытая карточка: кнопка АГР под полями имени и фамилии');
    card1.classList.remove('open');
    await wait(5);
    check(btn1.parentNode.classList.contains('spc-hcp-slot-head'), 'после сворачивания кнопка возвращается в шапку');

    win.eval('markSetupPlayerMeta(1)');
    win.eval('markSetupPlayerMeta(2)');
    check(win.document.getElementById('pl-hcp-refresh-1').classList.contains('hidden') === false,
        'у своей карточки кнопка видна, когда введены имя и фамилия');
    check(win.document.getElementById('pl-hcp-refresh-2').classList.contains('hidden') === false,
        'у карточки другого игрока кнопка тоже видна сразу после ввода имени и фамилии');

    win.eval('refreshSetupPlayerHandicap(1)');
    await wait(20);
    // АГР ищет по фамилии, поэтому первым запросом идёт именно она, а полное
    // «Имя Фамилия» — следующим вариантом (см. queryVariants).
    check(win.__queries[0] === 'Иванов', 'первый запрос в RUSGOLF — фамилия (сайт ищет по фамилии)');
    // Полное «Имя Фамилия» тоже в списке вариантов (пробуется, если по
    // фамилии не нашлось); первый запрос уже сматчился, поэтому проверяем
    // сам список, а не журнал запросов.
    check(win.PestovoRusgolf.queryVariants('Иван Иванов', 'Иванов').indexOf('Иван Иванов') !== -1,
        'полное «Имя Фамилия» остаётся в списке вариантов поиска');
    check(win.document.getElementById('pl-mid-1').value === 'Иванович', 'отчество из RUSGOLF записывается скрыто');
    check(win.__updates.some(item => item.path === 'users/user-1' && item.value.middleName === 'Иванович'), 'отчество своей карточки сохраняется в профиль');
    check(win.document.getElementById('pl-hcp-1').value === '8.3', 'точное совпадение подставляет гандикап (регистр/порядок ФИО не важны)');
    check(win.__updates.some(item => item.path === 'users/user-1' && item.value.handicap === 8.3 && item.value.hcpSource === 'rusgolf'), 'гандикап своей карточки сохраняется в профиль');
    check(win.__updates.some(item => item.path === 'usersPublic/user-1' && item.value.handicap === 8.3), 'публичный профиль получает обновление');
    check(win.__calcCalls.includes(1), 'полевой гандикап пересчитывается после синхронизации');
    check(win.__toasts.some(item => item.kind === 'success'), 'показывается подтверждение');
    check(!win.document.getElementById('pl-hcp-refresh-1').disabled, 'кнопка снова активна после завершения');

    // Смена ФИО прячет кнопку (нужны имя и фамилия) и снова показывает после ввода.
    win.document.getElementById('pl-name-2').value = 'Пётр';
    win.document.getElementById('pl-last-2').value = '';
    win.eval('markSetupPlayerMeta(2)');
    check(win.document.getElementById('pl-hcp-refresh-2').classList.contains('hidden'), 'одно слово — кнопка скрыта');
    win.document.getElementById('pl-last-2').value = 'Петров';
    win.eval('markSetupPlayerMeta(2)');
    check(!win.document.getElementById('pl-hcp-refresh-2').classList.contains('hidden'), 'введена фамилия — кнопка снова видна');
    win.document.getElementById('pl-name-2').value = 'Пётр';
    win.document.getElementById('pl-last-2').value = 'Петров';
    win.eval('markSetupPlayerMeta(2)');
    check(!win.document.getElementById('pl-hcp-refresh-2').classList.contains('hidden'), 'после ввода имени и фамилии кнопка снова видна');

    // Чужая (гостевая) карточка: гандикап подставляется в форму, профиль не трогаем.
    rowsForQuery = () => [{ fio: 'Петров Пётр', number: 'RG-777', hcp: 12.4, gender: 'men' }];
    const beforeUpdates = win.__updates.length;
    win.eval('refreshSetupPlayerHandicap(2)');
    await wait(20);
    check(win.document.getElementById('pl-hcp-2').value === '12.4', 'гандикап чужой карточки подставляется в форму раунда');
    check(win.__updates.length === beforeUpdates, 'профиль другого игрока не перезаписывается');
    check(win.__logs.some(entry => entry.source === 'rusgolf-form' && entry.newHcp === 12.4), 'изменение попадает в журнал гандикапов (форма раунда)');

    // Поиск перебирает варианты запроса: «Фамилия Имя» находят друг друга.
    rowsForQuery = () => [];
    let seen = [];
    win.PestovoRusgolf.fetchViaProxy = query => {
        seen.push(query);
        win.__queries.push(query);
        if (query === 'Петров Пётр') return Promise.resolve({ rows: [{ fio: 'Петров Пётр', number: 'RG-777', hcp: 12.4, gender: 'men' }] });
        return Promise.resolve({ rows: [] });
    };
    win.document.getElementById('pl-hcp-2').value = '';
    win.eval('refreshSetupPlayerHandicap(2)');
    await wait(20);
    check(seen.length >= 2, 'если прямой запрос пуст, перебираются варианты написания ФИО');
    check(win.document.getElementById('pl-hcp-2').value === '12.4', 'гандикап найден по варианту запроса');

    // Несколько совпадений → окно выбора, как список результатов в админке.
    rowsForQuery = () => [
        { fio: 'Петров Пётр', number: 'RG-002', hcp: 6.1, gender: 'men' },
        { fio: 'Петров Пётр', number: 'RG-003', hcp: 7.2, gender: 'men' }
    ];
    win.PestovoRusgolf.fetchViaProxy = query => { win.__queries.push(query); return Promise.resolve({ rows: rowsForQuery(query) }); };
    win.document.getElementById('pl-hcp-2').value = '';
    win.eval('refreshSetupPlayerHandicap(2)');
    await wait(20);
    check(!!win.document.getElementById('setup-hcp-picker'), 'при нескольких совпадениях открывается выбор игрока');
    check(win.document.getElementById('pl-hcp-2').value === '', 'без выбора игрока гандикап не подставляется');
    check(win.document.querySelectorAll('#setup-hcp-picker .setup-hcp-choice').length === 2, 'в списке выбора показаны все найденные игроки');
    win.eval('pickSetupHcpCandidate(2, 1)');
    await wait(20);
    check(win.document.getElementById('pl-hcp-2').value === '7.2', 'выбранный игрок подставляет свой гандикап');
    check(!win.document.getElementById('setup-hcp-picker'), 'окно выбора закрывается после выбора');

    // Пустой результат — понятное предупреждение, ничего не меняется.
    rowsForQuery = () => [];
    win.document.getElementById('pl-hcp-2').value = '';
    win.eval('refreshSetupPlayerHandicap(2)');
    await wait(20);
    check(win.document.getElementById('pl-hcp-2').value === '', 'при отсутствии совпадений гандикап не меняется');
    check(win.__toasts.some(item => item.kind === 'warn' && item.message.indexOf('не удалось найти') !== -1),
        'сообщение «гандикап не удалось найти» — без ссылки на сайт АГР');

    // «Формы имён» включены в админке: Наташа ≠ Наталия при выключенном
    // автоприменении → игрок предлагается на выбор (как блок «выберите
    // нужного игрока» в админке), а не подставляется молча.
    win.eval(fs.readFileSync(path.join(ROOT, 'js/name-variants.js'), 'utf8'));
    win.NameVariants.setMode('B');
    win.NameVariants.setAutoApply(false);
    win.document.getElementById('pl-name-2').value = 'Наташа Смирнова';
    win.document.getElementById('pl-hcp-2').value = '';
    rowsForQuery = () => [{ fio: 'Смирнова Наталия Петровна', number: 'RG-900', hcp: 21.6, gender: 'women', hcpDate: '2026-09-01' }];
    win.PestovoRusgolf.fetchViaProxy = query => { win.__queries.push(query); return Promise.resolve({ rows: rowsForQuery(query) }); };
    win.eval('refreshSetupPlayerHandicap(2)');
    await wait(20);
    check(!!win.document.getElementById('setup-hcp-picker'), 'формы имён: один неточный кандидат предлагается на выбор');
    check(win.document.getElementById('pl-hcp-2').value === '', 'формы имён: без подтверждения гандикап не подставляется');
    win.eval('pickSetupHcpCandidate(2, 0)');
    await wait(20);
    check(win.document.getElementById('pl-hcp-2').value === '21.6', 'формы имён: выбранный вариант подставляет гандикап');
    win.NameVariants.setMode('off');

    // Без имени и фамилии поиск не запускается.
    win.document.getElementById('pl-name-2').value = 'Пётр';
    win.document.getElementById('pl-last-2').value = '';
    const beforeQueries = win.__queries.length;
    win.eval('refreshSetupPlayerHandicap(2)');
    await wait(5);
    check(win.__queries.length === beforeQueries, 'поиск не запускается без имени и фамилии');

    // ── Сбой АГР: игрок ничего не открывает, окна «поиск на сайте АГР» нет ──
    win.document.getElementById('pl-name-2').value = 'Пётр';
    win.document.getElementById('pl-last-2').value = 'Петров';
    win.eval('markSetupPlayerMeta(2)');
    let confirmCalls = 0;
    win.confirm = () => { confirmCalls++; return true; };
    let openedTabs = 0;
    win.open = () => { openedTabs++; return null; };
    win.PestovoRusgolf.fetchViaProxy = () => Promise.reject(new Error('RUSGOLF недоступен. Попробуйте позже.'));
    win.eval('refreshSetupPlayerHandicap(2)');
    await wait(30);
    check(!win.document.getElementById('setup-agr-sheet'), 'окно ручного поиска на сайте АГР больше не открывается');
    check(confirmCalls === 0 && openedTabs === 0, 'никаких window.confirm/window.open: игрок не уводится на сайт АГР');
    check(!win.document.getElementById('pl-hcp-refresh-2').disabled, 'после ошибки кнопка АГР разблокирована');
    const status2 = win.document.getElementById('pl-hcp-status-2');
    check(status2 && status2.classList.contains('is-warn') &&
        status2.textContent.indexOf('вручную') !== -1 && !status2.querySelector('a'),
        'в карточке — короткое сообщение без ссылки на АГР');
    check(win.__toasts.some(item => item.kind === 'warn' && item.message.indexOf('вручную') !== -1),
        'игроку предлагают ввести гандикап вручную');

    // Таймаут по дедлайну — тоже тихо: сообщение в карточке, кнопка активна.
    win.PestovoRusgolf.fetchViaProxy = () => new Promise(() => {});
    win.eval('SETUP_HCP_LOOKUP_DEADLINE_MS = 40;');
    win.eval('refreshSetupPlayerHandicap(2)');
    await wait(90);
    check(!win.document.getElementById('setup-agr-sheet'), 'таймаут ответа АГР не открывает окно ручного поиска');
    check(!win.document.getElementById('pl-hcp-refresh-2').disabled, 'после таймаута кнопка снова активна');
    win.eval('SETUP_HCP_LOOKUP_DEADLINE_MS = 20000;');

    // Синхронное исключение клиента не оставляет кнопку навсегда в «Поиск…».
    const realSearch = win.PestovoRusgolf.searchByName;
    win.PestovoRusgolf.searchByName = () => { throw new Error('sync failure'); };
    win.eval('refreshSetupPlayerHandicap(2)');
    await wait(20);
    check(!win.document.getElementById('pl-hcp-refresh-2').disabled, 'синхронный сбой клиента разблокирует кнопку');
    check(!win.document.getElementById('setup-agr-sheet'), 'синхронный сбой клиента не показывает ссылку на АГР');
    win.PestovoRusgolf.searchByName = realSearch;

    // ── Режим «IP игрока»: на setup-round запрос идёт напрямую из браузера ──
    win.eval(fs.readFileSync(path.join(ROOT, 'js/rusgolf-client.js'), 'utf8'));
    win.eval(fs.readFileSync(path.join(ROOT, 'js/round-setup.js'), 'utf8'));
    const directUrls = [];
    win.fetch = url => {
        directUrls.push(url);
        return Promise.resolve({
            ok: true,
            status: 200,
            text: () => Promise.resolve('<table><tr><th>Номер</th><th>Фамилия, Имя, Отчество</th><th>Пол</th><th>HI</th><th>Дата</th></tr>' +
                '<tr><td>RG 555001</td><td>Петров Пётр Петрович</td><td>Мужской</td><td>9.4</td><td>2026-11-01</td></tr></table>')
        });
    };
    let serverCalls = 0;
    win.pestovoFunctions = () => { serverCalls++; return Promise.reject(new Error('functions must not be used in direct mode')); };
    win.PestovoRusgolf.setMode('direct');
    win.document.getElementById('pl-name-2').value = 'Пётр';
    win.document.getElementById('pl-last-2').value = 'Петров';
    win.document.getElementById('pl-hcp-2').value = '';
    win.eval('markSetupPlayerMeta(2)');
    win.eval('refreshSetupPlayerHandicap(2)');
    await wait(60);
    check(directUrls.some(u => u.startsWith('https://hcp.rusgolf.ru/public/player/ru/?search=')),
        'запрос к АГР уходит напрямую из браузера игрока (его IP)');
    check(directUrls.every(u => u.indexOf('allorigins') === -1 && u.indexOf('r.jina.ai') === -1 && u.indexOf('codetabs') === -1),
        'публичные CORS-прокси в режиме direct не используются');
    check(serverCalls === 0, 'серверная функция rusgolfSearch в режиме direct не вызывается');
    check(win.document.getElementById('pl-hcp-2').value === '9.4', 'гандикап из прямого ответа АГР подставлен в карточку');

    // Режим proxy доступен админу как аварийный (например, из сети клуба).
    win.PestovoRusgolf.setMode('proxy');
    check(win.PestovoRusgolf.getMode() === 'proxy', 'режим подключения к АГР переключается настройкой');

    // ── Мобильный сценарий: сообщение + свой тап «Повторить» в карточке ──
    win.PestovoRusgolf.setMode('proxy');
    const realSearchByName = win.PestovoRusgolf.searchByName;
    win.PestovoRusgolf.searchByName = () => Promise.reject(new Error('network blocked'));
    win.document.getElementById('pl-name-2').value = 'Пётр';
    win.document.getElementById('pl-last-2').value = 'Петров';
    win.eval('refreshSetupPlayerHandicap(2)');
    // Общий бюджет поиска в тесте сокращён, но волна каналов доходит до
    // конца только после своих таймаутов — ждём с запасом.
    await wait(1500);
    const statusEl = win.document.getElementById('pl-hcp-status-2');
    const retryBtn = statusEl && statusEl.querySelector('.spc-hcp-status-retry');
    check(!!retryBtn, 'в карточке есть свой тап «Повторить» (кнопка обновления может быть свёрнута в шапку)');
    check(!!retryBtn && retryBtn.getAttribute('data-act') === 'refreshSetupPlayerHandicap' && retryBtn.getAttribute('data-arg') === '2',
        '«Повторить» запускает тот же поиск для той же карточки');
    check(!!retryBtn && retryBtn.getAttribute('data-stop') === '1',
        '«Повторить» не переключает карточку (data-stop)');
    win.PestovoRusgolf.searchByName = realSearchByName;
    // Офлайн (PWA без сети) — отдельное сообщение, а не «АГР недоступен».
    const realOnLine = Object.getOwnPropertyDescriptor(win.navigator, 'onLine');
    Object.defineProperty(win.navigator, 'onLine', { configurable: true, get: () => false });
    win.document.getElementById('pl-hcp-2').value = '';
    win.eval('refreshSetupPlayerHandicap(2)');
    await wait(40);
    const offlineStatus = win.document.getElementById('pl-hcp-status-2');
    check(!!offlineStatus && /интернет/i.test(offlineStatus.textContent),
        'без сети игрок видит «нет интернета», а не «АГР недоступен»');
    if (realOnLine) Object.defineProperty(win.navigator, 'onLine', realOnLine);
    else delete win.navigator.onLine;

    // Переходов на сайт АГР больше нет: ни функции открытия вкладки, ни окна.
    check(typeof win.openAgrInNewTab === 'undefined', 'перехода на сайт АГР из формы раунда больше нет');
    check(typeof win.setupAgrSameTab === 'undefined' && typeof win.copySetupAgrLink === 'undefined',
        'обработчиков «скопировать/открыть ссылку АГР» в форме раунда больше нет');
    check(!win.document.getElementById('setup-agr-sheet'), 'окно ручного поиска АГР не создаётся');

    console.log('\n' + (failures ? 'FAILED ' + failures + ' / ' + checks : 'Passed ' + checks + ' checks'));
    process.exit(failures ? 1 : 0);
})().catch(error => { console.error(error); process.exit(1); });
