// js/pin-position.js — пин-позиция лунки (где стоит флажок на грине).
//
// Зачем. Игроку на экране ввода счёта нужно знать положение флажка, чтобы
// выбрать клюшку и линию атаки. Показывать это постоянно нельзя: экран ввода
// счёта и без того плотный, и лишний блок мешает основному действию — вводу
// числа ударов. Поэтому позиция живёт в сворачиваемой панели у правого края:
// в свёрнутом виде это узкая «закладка» с флажком и номером лунки, разворот —
// свайп влево (или тап по закладке), сворачивание — свайп вправо, крестик,
// кнопка «Свернуть», Esc или тап мимо панели.
//
// Кто задаёт позиции. Администратор в админ-панели (вкладка «Пин-позиции»,
// js/admin-pin-positions.js). На каждую лунку можно задать:
//   • зону грина 3×3 (передняя/середина/дальняя × левая/центр/правая);
//   • точные размеры грина в метрах — UP (глубина от переднего края),
//     SIDE (ширина) и DEPTH (глубина грина от переднего до заднего края).
//     Из них считается положение флажка: вперёд от переднего края (UP)
//     и в сторону от центральной линии (SIDE). PLAYER PIN задаётся так же,
//     как в приложениях измерения грина, поэтому админу не нужно пересчитывать
//     координаты вручную;
//   • схему грина — загруженное изображение с точкой «передний край», и
//     тогда флажок рисуется поверх картинки по тем же числам.
// Необязательная заметка («флажок за бункером, ветер в спину») — на лунку и
// на весь раунд.
// Хранится всё в settings/pin_positions — читают все (settings открыт на
// чтение в database.rules.json), пишет только админ. Благодаря шине settings
// (js/utils.js) подписка одна на всю ветку, отдельного Listen-а нет.
//
// Панель не участвует в разметке карточки ввода и не попадает в раскладку
// (position: fixed): свайп по лункам, клавиатура счёта и кнопка «Сохранить»
// работают как раньше, ничего не сдвигается.

'use strict';

var PIN_POSITIONS_PATH = 'settings/pin_positions';

// Режимы отображения пин-позиции для игроков
var PIN_DISPLAY_MODES = {
    full: { ru: 'Полный', en: 'Full', desc: 'Схема + таблица + текст' },
    compact: { ru: 'Компактный', en: 'Compact', desc: 'Только схема и зона' },
    text: { ru: 'Текстовый', en: 'Text', desc: 'Только текст без схемы' },
    minimal: { ru: 'Минимальный', en: 'Minimal', desc: 'Только значок флага' },
    card: { ru: 'Карточный', en: 'Card', desc: 'Крупная карточка с зоной' },
    sport: { ru: 'Спортивный', en: 'Sport', desc: 'Как в гольф-приложениях' },
    tournament: { ru: 'Турнирная карточка', en: 'Tournament', desc: 'Таблица всех лунок с логотипом' }
};
var PIN_DISPLAY_MODE_DEFAULT = 'full';

function pinGetDisplayMode() {
    // Режим берётся из настроек пин-позиций (задаётся админом в базе)
    if (typeof pinPositionsState !== 'undefined' && pinPositionsState && pinPositionsState.displayMode) {
        var mode = pinPositionsState.displayMode;
        if (mode && PIN_DISPLAY_MODES[mode]) return mode;
    }
    return PIN_DISPLAY_MODE_DEFAULT;
}

// Устанавливает режим (вызывается админкой — записывает в базу)
function pinSetDisplayMode(mode) {
    if (!PIN_DISPLAY_MODES[mode]) return;
    if (typeof db === 'undefined' || !db) return;
    db.ref(PIN_POSITIONS_PATH).update({ displayMode: mode });
}

// Зоны грина: f/m/b — ближняя к ти / середина / дальняя часть,
// l/c/r — левая / центр / правая. x,y — положение флажка на схеме (0..1).
var PIN_ZONES = ['fl', 'fc', 'fr', 'ml', 'mc', 'mr', 'bl', 'bc', 'br'];
var PIN_ZONE_META = {
    fl: { ru: 'Ближняя левая', en: 'Front left', x: 0.29, y: 0.71 },
    fc: { ru: 'Ближняя середина', en: 'Front middle', x: 0.50, y: 0.75 },
    fr: { ru: 'Ближняя правая', en: 'Front right', x: 0.71, y: 0.71 },
    ml: { ru: 'Середина слева', en: 'Middle left', x: 0.26, y: 0.50 },
    mc: { ru: 'Центр грина', en: 'Middle centre', x: 0.50, y: 0.50 },
    mr: { ru: 'Середина справа', en: 'Middle right', x: 0.74, y: 0.50 },
    bl: { ru: 'Дальняя левая', en: 'Back left', x: 0.31, y: 0.29 },
    bc: { ru: 'Дальняя середина', en: 'Back middle', x: 0.50, y: 0.25 },
    br: { ru: 'Дальняя правая', en: 'Back right', x: 0.69, y: 0.29 }
};

// ── Размеры грина: UP / SIDE / DEPTH ──────────────────────────────────────
//
// Админ вводит те же числа, что показывает приложение для измерения грина:
//   UP    — насколько флажок отстоит от ПЕРЕДНЕГО края грина (вперёд), метры;
//   SIDE  — насколько флажок смещён от центральной линии, метры.
//           Знак: + вправо, − влево (когда смотришь с ти на грин);
//   DEPTH — глубина грина от переднего края до заднего, метры.
// Ширина грина нужна, чтобы перевести SIDE в долю картинки: её задаёт
// WIDTH (сторона влево + вправо от центральной линии). Без WIDTH панель
// показывает положение по UP/DEPTH, а SIDE — только числом.
//
// Что из этого получается: точные координаты флажка на схеме в долях (0..1),
// где x — слева направо, y — от переднего края (0) к заднему (1). Если чисел
// нет, работает прежняя зона 3×3 — она и есть запасной вариант.
var PIN_MEASURE_DEFAULTS = { depth: 30, width: 24 };
// Допустимые диапазоны, метры. SIDE — единственное число со знаком
// (+ вправо / − влево), поэтому у него минимум отрицательный.
var PIN_MEASURE_RANGE = {
    depth: { min: 1, max: 120 },
    up: { min: -60, max: 120 },
    side: { min: -60, max: 60 },
    width: { min: 0, max: 120 }
};

function pinNumberOrNull(value, range) {
    if (value === null || value === undefined || value === '') return null;
    var num = typeof value === 'number' ? value : parseFloat(String(value).replace(',', '.'));
    if (!isFinite(num)) return null;
    if (range) {
        if (num < range.min || num > range.max) return null;
    } else if (num < 0) {
        return null;
    }
    return Math.round(num * 10) / 10;
}

// Точка на схеме грина, поставленная админом вручную (перетаскиванием флажка
// на картинке). Хранится в долях 0..1: x — слева направо, y — СВЕРХУ вниз,
// как на картинке. Это не замена числам UP/SIDE/DEPTH, а уточнение: числа
// говорят, где флажок на грине, а точка — куда именно попал палец админа на
// этой конкретной схеме. Точка всегда главнее расчёта по числам.
function pinFractionOrNull(value) {
    if (value === null || value === undefined || value === '') return null;
    var num = typeof value === 'number' ? value : parseFloat(String(value).replace(',', '.'));
    if (!isFinite(num)) return null;
    num = Math.max(0, Math.min(1, num));
    return Math.round(num * 1000) / 1000;
}

function pinPointOrNull(raw) {
    if (!raw || typeof raw !== 'object') return null;
    // Доли 0..1: x — слева направо, y — сверху вниз. Значения вне диапазона
    // (админ утащил флажок за край, битая запись в базе) зажимаем, а не
    // отбрасываем: флажок в углу лучше, чем пропавшая позиция.
    // pinNumberOrNull округляет до десятых — для метров это верно, а для
    // долей схемы слишком грубо (0.12 превратилось бы в 0.1), поэтому здесь
    // свой разбор: до тысячных.
    var x = pinFractionOrNull(raw.x);
    var y = pinFractionOrNull(raw.y);
    if (x === null || y === null) return null;
    return { x: x, y: y };
}

function pinMeasureOrNull(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var depth = pinNumberOrNull(raw.depth, PIN_MEASURE_RANGE.depth);
    var up = pinNumberOrNull(raw.up, PIN_MEASURE_RANGE.up);
    var side = pinNumberOrNull(raw.side, PIN_MEASURE_RANGE.side);
    // Ширина необязательна; 0 и отрицательная — то же, что «не задана».
    var width = pinNumberOrNull(raw.width, PIN_MEASURE_RANGE.width);
    if (width !== null && !(width > 0)) width = null;
    if (depth === null || up === null || side === null) return null;
    // Отсчёт «от центра грина»: UP — метры НАЗАД от центра к заднему краю,
    // SIDE — метры в сторону от центральной линии. Так удобнее на пар-3, где
    // флажок ставят «середина и немного назад», а не «12 метров от переднего
    // края». В базе храним именно эти два числа и флаг fromCenter, а в точку
    // на схеме переводим уже здесь.
    if (raw.fromCenter === true) {
        if (up > depth / 2) return null;
        return { depth: depth, up: up, side: side, width: width, fromCenter: true };
    }
    // UP может быть отрицательным (ближе к ти чем передний край) или больше глубины
    // (дальше заднего края) — такое значение принимаем как есть для пар 3.
    return { depth: depth, up: up, side: side, width: width };
}

// Доля по глубине: 0 — передний край, 1 — задний.
function pinDepthRatio(measure) {
    if (!measure || !measure.depth) return null;
    // От центра: 0.5 — центр грина, + вперёд к заднему краю.
    var r = measure.fromCenter
        ? 0.5 + measure.up / measure.depth
        : measure.up / measure.depth;
    return Math.max(0, Math.min(1, r));
}

// Доля по ширине: 0.5 — центральная линия. Без WIDTH ширину не знаем.
function pinSideRatio(measure) {
    if (!measure || measure.width === null || measure.width === undefined) return null;
    var half = measure.width / 2;
    if (!(half > 0)) return null;
    return Math.max(0, Math.min(1, 0.5 + measure.side / (2 * half)));
}

// Итоговая точка флажка для лунки: ручная точка (админ перетащил флажок на
// схеме) главнее чисел, числа — главнее зоны 3×3. Возвращает {x, y, exact}:
// exact = true, когда положение задано не зоной, а данными.
function pinMarkPoint(pin) {
    if (!pin) return { x: null, y: null, exact: false };
    if (pin.point) return { x: pin.point.x, y: pin.point.y, exact: true };
    var point = pinMeasurePoint(pin.measure || null);
    if (point) return { x: point.x, y: point.y, exact: true };
    return { x: null, y: null, exact: false };
}

// Точка на схеме. null, если лунка не измерена: тогда рисуем зону 3×3.
function pinMeasurePoint(measure) {
    var rx = pinSideRatio(measure);
    var ry = pinDepthRatio(measure);
    if (ry === null) return null;
    // Схема грина на экране — эллипс с передним краем внизу: y=0 в данных
    // (передний край) соответствует y=1 на картинке. Переворачиваем.
    return { x: rx === null ? 0.5 : rx, y: 1 - ry };
}

function pinMeasureText(measure) {
    if (!measure) return '';
    var en = pinPanelLangEn();
    var parts = [
        (measure.fromCenter ? (en ? 'FROM CENTRE ' : 'ОТ ЦЕНТРА ') : 'UP ') +
            measure.up.toFixed(1) + (en ? ' m' : ' м'),
        'SIDE ' + pinSideText(measure.side),
        'DEPTH ' + measure.depth.toFixed(1) + (en ? ' m' : ' м')
    ];
    return parts.join(' · ');
}

// ── Сторона: число и буква-метка L/R ─────────────────────────────────────
//
// Админ сам решает, как записать сторону: можно «3,5», можно «-3,5», можно
// «3,5» и нажать букву. Поэтому буква здесь — ПОДПИСЬ, а не преобразование
// числа: она не переписывает поле и не меняет знак, а уточняет, в какую
// сторону смотрит админ, когда он записал число без знака.
//
// Число в базе остаётся одним (side), знак — по умолчанию им и задаётся;
// буква хранится отдельной меткой sideLetter ('L' / 'R') и нужна только
// тогда, когда числа без знака недостаточно. Старые записи без метки
// читаются по знаку, как раньше.
function normalizeSideLetter(value) {
    var letter = typeof value === 'string' ? value.trim().toUpperCase() : '';
    return letter === 'L' || letter === 'R' ? letter : '';
}

// Метка стороны для лунки: явная метка админа, иначе — по знаку числа.
function pinSideLetter(side, letter) {
    var mark = normalizeSideLetter(letter);
    if (mark) return mark;
    if (side === null || side === undefined || !isFinite(side)) return '';
    if (Math.abs(side) < 0.05) return '';      // ровно центр — буквы нет
    return side > 0 ? 'R' : 'L';
}

// Число стороны без знака, если направление уже задано буквой: «3,5 L»
// читается лучше, чем «−3,5 L».
function pinSideAbsText(side) {
    if (side === null || side === undefined || !isFinite(side)) return '';
    return Math.abs(side).toFixed(1).replace('.', ',');
}

// «3,5 R» / «3,5 L» / «-3,5» / «C» — как SIDE читается на поле.
// Если сторона 0 — показываем «C» (центр).
function pinSideText(side, letter) {
    if (side === null || side === undefined || !isFinite(side)) return '';
    if (Math.abs(side) < 0.05) return 'C';
    var mark = pinSideLetter(side, letter);
    if (!mark) return side.toFixed(1).replace('.', ',');
    return pinSideAbsText(side) + ' ' + mark;
}

// Сторона словами: для экрана игрока и подсказки в админке.
function pinSidePhrase(side, letter) {
    var en = pinPanelLangEn();
    if (side === null || side === undefined || !isFinite(side)) return '';
    var mark = pinSideLetter(side, letter);
    // Явная метка админа важнее знака и величины: он так и сказал — L или R.
    if (mark === 'R' && (!normalizeSideLetter(letter) ? Math.abs(side) > 1.5 : true)) {
        return en ? 'right of the centre line' : 'правее центральной линии';
    }
    if (mark === 'L' && (!normalizeSideLetter(letter) ? Math.abs(side) > 1.5 : true)) {
        return en ? 'left of the centre line' : 'левее центральной линии';
    }
    if (Math.abs(side) <= 1.5) return en ? 'centre' : 'по центру';
    if (mark === 'R') return en ? 'right of the centre line' : 'правее центральной линии';
    if (mark === 'L') return en ? 'left of the centre line' : 'левее центральной линии';
    return en ? 'centre' : 'по центру';
}

// Куда смотрит флажок словами: сначала «сколько вперёд», потом сторона —
// так игрок читает это на поле, а не как таблицу координат.
function pinMeasureWords(measure, sideLetter) {
    if (!measure) return '';
    var en = pinPanelLangEn();
    var depthWord;
    var ratio = pinDepthRatio(measure) === null ? 0.5 : pinDepthRatio(measure);
    if (ratio < 0.34) depthWord = en ? 'front' : 'ближняя часть';
    else if (ratio > 0.66) depthWord = en ? 'back' : 'дальняя часть';
    else depthWord = en ? 'middle' : 'середина';
    var sideWord = pinSidePhrase(measure.side, sideLetter);
    var head = measure.fromCenter
        ? (en
            ? 'Flag ' + measure.up.toFixed(1) + ' m back from the centre, ' + depthWord
            : 'Флажок ' + measure.up.toFixed(1) + ' м назад от центра грина, ' + depthWord)
        : (en
            ? 'Flag ' + measure.up.toFixed(1) + ' m from the front, ' + depthWord
            : 'Флажок ' + measure.up.toFixed(1) + ' м от переднего края, ' + depthWord);
    return head + ', ' + sideWord;
}

// Схема грина картинкой. Принимаем data:URL (загружено админом, сжато до
// 900 px) и https: — всё остальное отбрасываем: чужие схемы с непроверенным
// протоколом игроку на поле не нужны.
var PIN_GREEN_IMAGE_MAX_CHARS = 1800000;

function normalizePinGreenImage(raw) {
    if (typeof raw === 'string') {
        var s = raw.trim();
        if (/^data:image\/(png|jpe?g|webp);base64,[a-z0-9+/=\s]+$/i.test(s) && s.length <= PIN_GREEN_IMAGE_MAX_CHARS) return s;
        return '';
    }
    if (!raw || typeof raw !== 'object') return '';
    var url = typeof raw.url === 'string' ? raw.url.trim() : '';
    if (!url) return '';
    if (/^data:image\/(png|jpe?g|webp);base64,[a-z0-9+/=\s]+$/i.test(url) && url.length <= PIN_GREEN_IMAGE_MAX_CHARS) return url;
    if (/^https:\/\//i.test(url) && url.length <= 900) return url;
    return '';
}

function pinPanelLangEn() {
    return typeof currentLang !== 'undefined' && currentLang === 'en';
}

// Подпись зоны на языке интерфейса; неизвестная зона — пустая строка,
// чтобы битое значение в базе не превращалось в «[object Object]».
function pinZoneLabel(zone) {
    var meta = PIN_ZONE_META[zone];
    if (!meta) return '';
    return pinPanelLangEn() ? meta.en : meta.ru;
}

// Приведение значения из базы к предсказуемому виду. Всё, что не похоже на
// зону из PIN_ZONES, отбрасывается: панель показывает только проверенные
// данные, а мусор в базе не ломает экран ввода счёта.
function normalizePinPositions(value) {
    var out = { enabled: true, updatedAt: 0, updatedBy: '', note: '', importedDate: '', displayMode: 'full', holes: {} };
    if (!value || typeof value !== 'object') return out;
    if (value.enabled === false || value.enabled === 0 || value.enabled === 'false') out.enabled = false;
    out.updatedAt = parseInt(value.updatedAt, 10) || 0;
    out.updatedBy = typeof value.updatedBy === 'string' ? value.updatedBy : '';
    out.note = typeof value.note === 'string' ? value.note.slice(0, 280) : '';
    out.importedDate = typeof value.importedDate === 'string' ? value.importedDate : '';
    // Сохраняем режим отображения
    if (value.displayMode && PIN_DISPLAY_MODES[value.displayMode]) {
        out.displayMode = value.displayMode;
    }
    var holes = value.holes && typeof value.holes === 'object' ? value.holes : {};
    Object.keys(holes).forEach(function (key) {
        var h = parseInt(key, 10);
        if (!(h >= 1 && h <= 18)) return;
        var raw = holes[key];
        var zone = typeof raw === 'string'
            ? raw
            : (raw && typeof raw === 'object' ? String(raw.zone == null ? '' : raw.zone) : '');
        var note = raw && typeof raw === 'object' && typeof raw.note === 'string'
            ? raw.note.slice(0, 120) : '';
        var measure = raw && typeof raw === 'object' ? pinMeasureOrNull(raw.measure) : null;
        var image = raw && typeof raw === 'object' ? normalizePinGreenImage(raw.image) : '';
        // Ручная точка флажка (админ перетащил его на схеме). Работает и без
        // чисел: картинка + точка — уже полноценная пин-позиция.
        var point = raw && typeof raw === 'object' ? pinPointOrNull(raw.point) : null;
        // Метка стороны — отдельная подпись к числу SIDE ('L' / 'R').
        var sideLetter = raw && typeof raw === 'object' ? normalizeSideLetter(raw.sideLetter) : '';
        // Неизвестная зона — это битые данные, а не «центр»: такую запись
        // отбрасываем. Но лунка может быть описана только размерами или
        // только схемой грина — тогда зона не нужна, достаточно UP/SIDE/DEPTH.
        if (PIN_ZONES.indexOf(zone) === -1) {
            if (!measure && !image && !point && !sideLetter) return;
            zone = 'mc';
        }
        // Явно заданная зона без валидных чисел — не «лунка без данных», а
        // битая запись (например, UP > DEPTH): отбрасываем её целиком.
        if (!measure && raw && typeof raw === 'object' && raw.measure) return;
        var entry = { zone: zone, note: note };
        if (measure) entry.measure = measure;
        if (image) entry.image = image;
        if (point) entry.point = point;
        if (sideLetter) entry.sideLetter = sideLetter;
        // Сохраняем оригинальное ON значение со знаком (например "+1", "-2")
        if (raw && typeof raw === 'object' && raw.on !== undefined && raw.on !== null && raw.on !== '') {
            entry.on = String(raw.on);
        }
        // Также сохраняем rawMeasure.on для совместимости
        if (raw && typeof raw === 'object' && raw.rawMeasure && raw.rawMeasure.on) {
            if (!entry.on) entry.on = String(raw.rawMeasure.on);
        }
        out.holes[h] = entry;
    });
    return out;
}

var pinPositionsState = normalizePinPositions(null);
var pinPositionsBound = false;
// true, когда данные пришли из базы: кэш больше не должен их перекрывать.
var pinPositionsHydrated = false;
var pinPanelInstances = Object.create(null);

function pestovoPinPositions() {
    return pinPositionsState;
}

// Положение флажка для лунки. Если админ лунку не отмечал, это центр грина:
// закладка должна быть видна на любой лунке с самого начала — иначе игрок не
// знает, что фича вообще есть (а расставленные позже позиции всё равно
// приедут подпиской). null — только когда показ выключен явно.
function pestovoPinForHole(hole) {
    var h = parseInt(hole, 10);
    if (!(h >= 1 && h <= 18)) return null;
    if (!pinPositionsState.enabled) return null;
    return pinPositionsState.holes[h] || { zone: 'mc', note: '', fallback: true };
}

// Подписка на settings/pin_positions. Делегируется в bindRealtimeValue()
// (общий реестр в js/utils.js): повторный вызов не удваивает слушателя,
// а сама подписка идёт через шину /settings — одним запросом на страницу.
function pestovoPinPositionsBind() {
    if (pinPositionsBound) return;
    if (typeof db === 'undefined' || !db) return;
    if (typeof bindRealtimeValue !== 'function') return;
    pinPositionsBound = true;
    bindRealtimeValue('pin-positions', db.ref(PIN_POSITIONS_PATH), function (snapshot) {
        pestovoPinPositionsApply(snapshot && typeof snapshot.val === 'function' ? snapshot.val() : null);
    });
}

// Последнее известное состояние храним локально: на курсе связь пропадает
// регулярно, и панель должна показать флажок из кэша, а не пустоту. Пишет
// кэш и админка (сразу после сохранения), читает — каждая страница ввода.
var PIN_POSITIONS_CACHE_KEY = 'pestovo_pin_positions';

function pestovoPinPositionsApply(value) {
    pinPositionsHydrated = true;
    pinPositionsState = normalizePinPositions(value);
    try {
        localStorage.setItem(PIN_POSITIONS_CACHE_KEY, JSON.stringify(value || null));
    } catch (e) { /* приватный режим: кэш необязателен */ }
    Object.keys(pinPanelInstances).forEach(function (id) {
        renderPinPanel(pinPanelInstances[id]);
    });
}

// Офлайн-старт: пока из базы ничего не пришло, показываем последнее известное.
// Вызывается один раз при загрузке модуля — раньше, чем страница отрисует
// шапку, — и никогда не перекрывает данные, пришедшие из базы.
function pestovoPinPositionsRestoreCache() {
    if (pinPositionsHydrated) return false;
    try {
        var raw = localStorage.getItem(PIN_POSITIONS_CACHE_KEY);
        if (!raw) return false;
        var parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return false;
        pinPositionsState = normalizePinPositions(parsed);
        pinPositionsHydrated = true;
        return true;
    } catch (e) { return false; }
}

// ── Панель ────────────────────────────────────────────────────────────────

function pinFormatTime(ts) {
    if (!ts) return '';
    if (typeof fmtTime === 'function') {
        var text = fmtTime(ts);
        if (text) return text;
    }
    try {
        var d = new Date(ts);
        var hh = ('0' + d.getHours()).slice(-2);
        var mm = ('0' + d.getMinutes()).slice(-2);
        return hh + ':' + mm;
    } catch (e) { return ''; }
}

// Форматирование даты пин-позишн из формата "13-15.08.2026" в "13 - 15 августа 2026 г."
// Поддерживает форматы: ДД-ДД.ММ.ГГГГ, ДД.ММ.ГГГГ, ДД-ДД.ММ.ГГ, ДД.ММ.ГГ
function pinFormatImportedDate(dateStr) {
    if (!dateStr) return '';

    // Убираем диапазон дат, берём первую дату
    // 13-15.08.2026 → { start: 13, end: 15, month: 08, year: 2026 }
    // 13.08.2026 → { start: 13, end: null, month: 08, year: 2026 }
    var match = dateStr.match(/^(\d{1,2})(?:[-–](\d{1,2}))?\.(\d{2})\.(\d{2,4})$/);
    if (!match) return '';

    var startDay = parseInt(match[1], 10);
    var endDay = match[2] ? parseInt(match[2], 10) : null;
    var month = parseInt(match[3], 10);
    var year = parseInt(match[4], 10);

    // Если год двузначный, добавляем 2000
    if (year < 100) year += 2000;

    // Названия месяцев
    var monthsRu = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
                    'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
    var monthsEn = ['January', 'February', 'March', 'April', 'May', 'June',
                    'July', 'August', 'September', 'October', 'November', 'December'];

    if (month < 1 || month > 12) return '';

    var monthNameRu = monthsRu[month - 1];
    var monthNameEn = monthsEn[month - 1];

    // Формируем строку
    var en = pinPanelLangEn();

    if (endDay) {
        // Диапазон дат: "13 - 15 августа 2026 г."
        return en
            ? startDay + ' - ' + endDay + ' ' + monthNameEn + ' ' + year
            : startDay + ' - ' + endDay + ' ' + monthNameRu + ' ' + year + ' г.';
    } else {
        // Одна дата: "13 августа 2026 г."
        return en
            ? startDay + ' ' + monthNameEn + ' ' + year
            : startDay + ' ' + monthNameRu + ' ' + year + ' г.';
    }
}

function pinPanelGateVisible(inst) {
    var gate = inst.gate;
    if (!gate) return true;
    if (gate.hidden) return false;
    if (gate.classList && gate.classList.contains('hidden')) return false;
    return true;
}

// Разметка панели собирается заново на смену лунки/данных: это 9 ячеек и
// пара строк текста, перерисовка дешевле, чем поддержка «умного» патча.
function pinPanelHTML(id, hole, pin) {
    var en = pinPanelLangEn();
    var meta = PIN_ZONE_META[pin.zone];
    var zoneLabel = pinZoneLabel(pin.zone);
    var par = (typeof holePar === 'function') ? holePar(hole) : null;
    var measure = pin.measure || null;
    var image = pin.image || '';
    // Точка флажка: ручная точка админа, иначе — из размеров грина, иначе
    // центр зоны 3×3.
    var mark = pinMarkPoint(pin);
    var point = mark.exact ? mark : null;
    var flagX = point ? point.x : meta.x;
    var flagY = point ? point.y : meta.y;
    var cells = PIN_ZONES.map(function (zone) {
        var m = PIN_ZONE_META[zone];
        var active = zone === pin.zone;
        return '<span class="pin-green__cell' + (active ? ' is-pin' : '') + '"' +
            ' style="left:' + (m.x * 100).toFixed(1) + '%;top:' + (m.y * 100).toFixed(1) + '%"' +
            ' aria-hidden="true">' +
            (active && !point ? '<i class="fas fa-flag"></i>' : '') +
        '</span>';
    }).join('');
    // Схема грина: загруженная картинка, если она есть (флажок рисуем поверх
    // неё по тем же числам), иначе прежний эллипс-заглушка.
    var flagMark = '<span class="pin-green__flag" style="left:' + (flagX * 100).toFixed(1) + '%;top:' +
        (flagY * 100).toFixed(1) + '%" aria-hidden="true"><i class="fas fa-flag"></i></span>';
    // С картинкой флажок живёт внутри .pin-green__canvas — прямоугольника
    // самой схемы: только так его проценты совпадают с тем, что нарисовано.
    var greenBody = image
        ? '<span class="pin-green__canvas">' +
              '<img class="pin-green__img" src="' + escapeHtml(image) + '" alt="" aria-hidden="true">' +
              flagMark +
              '<span class="pin-green__frontline" aria-hidden="true"></span>' +
          '</span>' +
          '<span class="pin-green__front" aria-hidden="true">' + (en ? 'front edge at the bottom' : 'передний край — снизу') + '</span>'
        : '<span class="pin-green__ring" aria-hidden="true"></span>' + cells +
          '<span class="pin-green__tee" aria-hidden="true">' + (en ? 'tee' : 'ти') + '</span>' + flagMark;

    var updated = pinFormatTime(pinPositionsState.updatedAt);
    var importedDateText = pinFormatImportedDate(pinPositionsState.importedDate);
    var note = pin.note ? String(pin.note) : '';
    var clubNote = pinPositionsState.note ? String(pinPositionsState.note) : '';
    var measureLine = measure
        ? '<dl class="pin-measure">' +
            '<div class="pin-measure__row"><dt>' + (measure.fromCenter ? (en ? 'FROM C' : 'ОТ ЦЕНТРА') : 'UP') + '</dt><dd>' +
                measure.up.toFixed(1) + '<span>' + (en ? ' m' : ' м') + '</span></dd></div>' +
            '<div class="pin-measure__row"><dt>SIDE</dt><dd>' + pinSideText(measure.side, pin.sideLetter) +
                '<span>' + (en ? ' m' : ' м') + '</span></dd></div>' +
            '<div class="pin-measure__row"><dt>DEPTH</dt><dd>' + measure.depth.toFixed(1) + '<span>' + (en ? ' m' : ' м') + '</span></dd></div>' +
            (measure.width !== null && measure.width !== undefined
                ? '<div class="pin-measure__row"><dt>WIDTH</dt><dd>' + measure.width.toFixed(1) + '<span>' + (en ? ' m' : ' м') + '</span></dd></div>'
                : '') +
          '</dl>'
        : '';
    var words = measure ? pinMeasureWords(measure, pin.sideLetter) : '';
    var displayMode = pinGetDisplayMode();
    
    // Определяем какие элементы показывать в зависимости от режима
    var showGreen = displayMode !== 'text' && displayMode !== 'minimal' && displayMode !== 'card' && displayMode !== 'sport' && displayMode !== 'tournament';
    var showMeasure = displayMode === 'full' || displayMode === 'text';
    var showWords = displayMode === 'full' || displayMode === 'text';
    var showNote = displayMode !== 'minimal' && displayMode !== 'sport' && displayMode !== 'tournament';
    var showMeta = displayMode !== 'minimal' && displayMode !== 'sport' && displayMode !== 'tournament';
    var showZone = displayMode !== 'tournament';
    
    var sheetContent = '';
    
    if (displayMode === 'tournament') {
        // Турнирная карточка - таблица всех лунок с логотипом
        sheetContent = pinRenderTournamentCard(hole, pin);
    } else if (displayMode === 'minimal') {
        // Минимальный режим - только заголовок и кнопка закрытия
        sheetContent = '<div class="pin-sheet__hole"><b>' + (en ? 'Hole ' : 'Лунка ') + escapeHtml(hole) + '</b>' +
            (par ? '<span>· ' + (en ? 'par ' : 'пар ') + escapeHtml(par) + '</span>' : '') + '</div>' +
            '<div class="pin-sheet__zone pin-sheet__zone--large">' + 
                '<i class="fas fa-flag" style="font-size:48px;color:#2ecc71;margin:20px 0;"></i><br>' +
                escapeHtml(zoneLabel) +
                (pin.fallback ? '<span class="pin-sheet__default">' +
                    (en ? 'default position' : 'по умолчанию') + '</span>' : '') + '</div>';
    } else {
        // Остальные режимы
        sheetContent = '<div class="pin-sheet__hole"><b>' + (en ? 'Hole ' : 'Лунка ') + escapeHtml(hole) + '</b>' +
            (par ? '<span>· ' + (en ? 'par ' : 'пар ') + escapeHtml(par) + '</span>' : '') + '</div>';
        
        if (showGreen) {
            sheetContent += '<div class="pin-green' + (image ? ' pin-green--photo' : '') + '" role="img" aria-label="' +
                escapeHtml(measure
                    ? (en ? 'Green: ' + pinMeasureWords(measure, pin.sideLetter) : 'Грин: ' + pinMeasureWords(measure, pin.sideLetter))
                    : (pin.point && image
                        ? (en ? 'Green: the flag is marked on the layout' : 'Грин: флажок отмечен на схеме')
                        : (en ? 'Green layout: flag at ' + meta.en.toLowerCase() : 'Схема грина: флажок — ' + meta.ru.toLowerCase()))) + '">' +
                greenBody +
            '</div>';
        }
        
        if (showZone) {
            sheetContent += '<div class="pin-sheet__zone">' + escapeHtml(zoneLabel) +
                (pin.fallback ? '<span class="pin-sheet__default">' +
                    (en ? 'default position' : 'по умолчанию') + '</span>' : '') + '</div>';
        }
        
        if (showWords && words) {
            sheetContent += '<p class="pin-sheet__words">' + escapeHtml(words) + '</p>';
        }
        
        if (showMeasure && measureLine) {
            sheetContent += measureLine;
        }
        
        if (showNote) {
            if (note) {
                sheetContent += '<p class="pin-sheet__note"><i class="fas fa-circle-info" aria-hidden="true"></i> ' +
                    escapeHtml(note) + '</p>';
            } else if (clubNote) {
                sheetContent += '<p class="pin-sheet__note"><i class="fas fa-circle-info" aria-hidden="true"></i> ' +
                    escapeHtml(clubNote) + '</p>';
            }
        }
        
        if (showMeta) {
            sheetContent += '<p class="pin-sheet__meta">' +
                (pin.fallback
                    ? (en ? 'The administrator has not set a pin for this hole yet' : 'Флажок этой лунки ещё не отмечен — показан центр грина')
                    : '') +
                (pin.fallback ? '' : (importedDateText
                    ? (en ? 'Updated ' + escapeHtml(importedDateText) : 'Обновлено ' + escapeHtml(importedDateText))
                    : (updated
                        ? (en ? 'Updated ' + escapeHtml(updated) : 'Обновлено ' + escapeHtml(updated))
                        : (en ? 'Set by the club administrator' : 'Ставит администратор клуба')))) +
            '</p>';
        }
    }
    
    // Переключатель режимов убран — режим задаётся администратором в админ-панели для всех игроков
    
    return '' +
        '<button type="button" class="pin-tab" data-act="pestovoPinExpand" data-arg="' + escapeHtml(id) + '"' +
            ' aria-controls="' + escapeHtml(id) + '-sheet" aria-expanded="false"' +
            ' title="' + (en ? 'Swipe left to open the pin position' : 'Свайп влево — открыть пин-позицию') + '"' +
            ' aria-label="' + (en ? 'Flag position, hole ' : 'Положение флага, лунка ') + escapeHtml(hole) + '">' +
            '<span class="pin-tab__flag"><i class="fas fa-flag" aria-hidden="true"></i></span>' +
            '<span class="pin-tab__hole">' + escapeHtml(hole) + '</span>' +
            '<span class="pin-tab__hint"><i class="fas fa-chevron-left" aria-hidden="true"></i></span>' +
        '</button>' +
        '<div class="pin-sheet pin-sheet--' + displayMode + '" id="' + escapeHtml(id) + '-sheet" role="region" tabindex="-1" aria-hidden="true"' +
            ' aria-label="' + (en ? 'Flag position on green' : 'Положение флага на грине') + '">' +
            '<div class="pin-sheet__top">' +
                '<span class="pin-sheet__kicker"><i class="fas fa-flag" aria-hidden="true"></i> ' +
                    (en ? 'Flag position on green' : 'Положение флага на грине') + '</span>' +
                '<button type="button" class="pin-sheet__close" data-act="pestovoPinCollapse"' +
                    ' data-arg="' + escapeHtml(id) + '" aria-label="' + (en ? 'Collapse' : 'Свернуть') + '">' +
                    '<i class="fas fa-xmark" aria-hidden="true"></i></button>' +
            '</div>' +
            sheetContent +
            '<button type="button" class="btn btn-ol btn-block pin-sheet__collapse" data-act="pestovoPinCollapse"' +
                ' data-arg="' + escapeHtml(id) + '">' +
                '<i class="fas fa-chevron-right" aria-hidden="true"></i> ' + (en ? 'Collapse' : 'Свернуть') +
            '</button>' +
        '</div>';
}

function renderPinPanel(inst) {
    if (!inst || !inst.host) return;
    var host = inst.host;
    var hole = parseInt(inst.hole, 10) || 0;
    var pin = hole ? pestovoPinForHole(hole) : null;
    var available = !!(pin && PIN_ZONE_META[pin.zone] && hole);
    inst.available = available;
    if (!available || !pinPanelGateVisible(inst)) {
        host.hidden = true;
        inst.open = false;
        applyPinPanelState(inst);
        return;
    }
    host.hidden = false;
    var displayMode = pinGetDisplayMode();
    var langMark = (pinPanelLangEn() ? 'en' : 'ru') + ':' + hole + ':' + pin.zone + ':' +
        (pin.note || '') + ':' + pinPositionsState.updatedAt + ':' + (pinPositionsState.note || '') +
        ':' + JSON.stringify(pin.measure || null) + ':' + (pin.image ? pin.image.length : 0) +
        ':mode:' + displayMode;
    if (inst.markup !== langMark) {
        inst.markup = langMark;
        host.innerHTML = pinPanelHTML(inst.id, hole, pin);
        bindPinPanelNodes(inst);
    }
    applyPinPanelState(inst);
}

// Рендер турнирной карточки (таблица всех лунок с логотипом)
function pinRenderTournamentCard(activeHole, activePin) {
    var en = pinPanelLangEn();
    
    // Получаем дату из pinPositionsState или используем сегодняшнюю
    var dateText = '';
    if (pinPositionsState && pinPositionsState.importedDate) {
        dateText = pinPositionsState.importedDate;
    } else if (pinPositionsState && pinPositionsState.updatedAt) {
        var d = new Date(pinPositionsState.updatedAt);
        dateText = d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
    } else {
        // По умолчанию - сегодняшняя дата
        var today = new Date();
        dateText = today.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
    }
    
    // Собираем данные по всем лункам
    var holesData = [];
    for (var h = 1; h <= 18; h++) {
        var p = pestovoPinForHole(h);
        var zone = p && p.zone ? p.zone : '';
        var zoneMeta = PIN_ZONE_META[zone] || null;
        var measure = p && p.measure ? p.measure : null;
        
        var on = '';
        var side = '';
        var depth = '';
        
        if (measure) {
            // Проверяем есть ли оригинальное значение ON со знаком (из импорта)
            var rawOn = p.on || (p.rawMeasure && p.rawMeasure.on);
            if (rawOn && typeof rawOn === 'string' && /[+-]/.test(rawOn)) {
                // Используем оригинальное значение со знаком
                on = rawOn.replace(/[A-Z]+$/i, '').trim();
            } else if (measure.fromCenter === true) {
                // Добавляем знак +/- если fromCenter (пар 3)
                var upVal = measure.up !== null && measure.up !== undefined ? measure.up : 0;
                on = (upVal > 0 ? '+' : '') + String(upVal);
            } else {
                // Обычное значение без знака
                on = measure.up !== null && measure.up !== undefined ? String(measure.up) : '';
            }
            // Показываем C если sideLetter пустой или C
            if (measure.side) {
                var sideLetter = p.sideLetter || 'C';
                side = measure.side.toFixed(0) + ' ' + sideLetter;
            } else {
                side = 'C';
            }
            depth = measure.depth ? measure.depth.toFixed(0) : '';
        } else if (zoneMeta) {
            // Без точных измерений ON неизвестен, сторона — центр. В
            // PIN_ZONE_META нет полей up/side (раньше читались здесь зря).
            side = 'C';
        }
        
        holesData.push({
            hole: h,
            on: on,
            side: side,
            depth: depth,
            isActive: h === activeHole
        });
    }
    
    // Рендерим таблицу (2 колонки по 9 лунок)
    var tableHtml = '<div class="pin-tournament-table">';
    tableHtml += '<table>';
    tableHtml += '<thead><tr>';
    tableHtml += '<th class="pin-th-front">HOLE</th><th class="pin-th-front">ON</th><th class="pin-th-front">SIDE</th><th class="pin-th-front">Depth</th>';
    tableHtml += '<th class="pin-th-back">HOLE</th><th class="pin-th-back">ON</th><th class="pin-th-back">SIDE</th><th class="pin-th-back">Depth</th>';
    tableHtml += '</tr></thead>';
    tableHtml += '<tbody>';
    
    for (var row = 0; row < 9; row++) {
        var left = holesData[row];
        var right = holesData[row + 9];
        tableHtml += '<tr>';
        tableHtml += pinTournamentRow(left, 'front');
        tableHtml += pinTournamentRow(right, 'back');
        tableHtml += '</tr>';
    }
    
    tableHtml += '</tbody></table></div>';
    
    // Подсказки внизу
    var tipsHtml = '<div class="pin-tournament-tips">';
    tipsHtml += '<p>' + (en ? 'Replace divots and pitch marks!' : 'Заделывайте дивоты и питч марки!') + '</p>';
    tipsHtml += '<p><i class="fas fa-info-circle"></i> ' + (en ? 'Par 3\'s Distances are to middle of green' : 'На пар 3 расстояние до центра грина') + '</p>';
    tipsHtml += '</div>';
    
    return '<div class="pin-tournament-card">' +
        '<div class="pin-tournament-logo"><img src="img/logo.png" alt="Logo"></div>' +
        (dateText ? '<div class="pin-tournament-date">' + escapeHtml(dateText) + '</div>' : '') +
        tableHtml +
        tipsHtml +
    '</div>';
}

function pinTournamentRow(data, group) {
    // Один class-атрибут на ячейку (двойной class терялся бы у активной строки)
    // и escapeHtml: on/side/depth — строки из settings/pin_positions, on —
    // свободный текст (см. §12 журнала: stored XSS закрыт здесь).
    var cellClass = 'pin-td-' + (group || 'front') + (data.isActive ? ' pin-tournament-active' : '');
    return '<td class="' + cellClass + '"><b>' + data.hole + '</b></td>' +
           '<td class="' + cellClass + '">' + escapeHtml(data.on || '') + '</td>' +
           '<td class="' + cellClass + '">' + escapeHtml(data.side || '') + '</td>' +
           '<td class="' + cellClass + '">' + escapeHtml(data.depth || '') + '</td>';
}

// Состояние «свёрнуто/развёрнуто» живёт в классе: CSS анимирует transform,
// поэтому смена лунки не схлопывает открытую панель.
function applyPinPanelState(inst) {
    var host = inst.host;
    var open = !!inst.open && !host.hidden;
    host.classList.toggle('is-open', open);
    var tab = host.querySelector('.pin-tab');
    if (tab) {
        tab.setAttribute('aria-expanded', open ? 'true' : 'false');
        tab.tabIndex = open ? -1 : 0;
    }
    var sheet = host.querySelector('.pin-sheet');
    if (sheet) sheet.setAttribute('aria-hidden', open ? 'false' : 'true');
}

function bindPinPanelNodes(inst) {
    var host = inst.host;
    var sheet = host.querySelector('.pin-sheet');
    if (sheet) {
        // Esc и тап мимо закрывают панель: игрок всегда может вернуться к вводу
        // счёта одним движением, не ища крестик на телефоне в перчатке.
        sheet.addEventListener('keydown', function (e) {
            if (e.key === 'Escape') closePinPanel(inst);
        });
    }
}

function bindPinPanelSwipe(inst) {
    var host = inst.host;
    if (host.getAttribute('data-pin-swipe') === '1') return;
    host.setAttribute('data-pin-swipe', '1');
    var sx = 0, sy = 0, st = 0, active = false;
    host.addEventListener('touchstart', function (e) {
        if (!e.touches || e.touches.length !== 1) { active = false; return; }
        sx = e.touches[0].clientX;
        sy = e.touches[0].clientY;
        st = Date.now();
        active = true;
    }, { passive: true });
    host.addEventListener('touchend', function (e) {
        if (!active || !e.changedTouches || !e.changedTouches.length) return;
        active = false;
        var t = e.changedTouches[0];
        var dx = t.clientX - sx;
        var dy = t.clientY - sy;
        // Горизонтальный свайп не должен перебивать вертикальный скролл
        // страницы: короткие и «диагональные» движения игнорируем.
        if (Math.abs(dx) < 36 || Math.abs(dy) > Math.abs(dx) * 1.25) return;
        if (Date.now() - st > 800) return;
        // Свайп по кнопке иначе дал бы ещё и click — гасим его на 400 мс.
        inst.suppressClickUntil = Date.now() + 400;
        if (dx < 0) openPinPanel(inst);
        else closePinPanel(inst);
    }, { passive: true });
}

function openPinPanel(inst) {
    if (!inst || !inst.available) return;
    inst.open = true;
    if (!pinPanelGateVisible(inst)) { inst.open = false; }
    applyPinPanelState(inst);
    if (typeof vib === 'function') vib(12);
    var sheet = inst.host.querySelector('.pin-sheet');
    if (sheet && inst.open && typeof sheet.focus === 'function') {
        try { sheet.focus({ preventScroll: true }); } catch (e) { /* не критично */ }
    }
}

function closePinPanel(inst) {
    if (!inst) return;
    inst.open = false;
    applyPinPanelState(inst);
    var tab = inst.host.querySelector('.pin-tab');
    if (tab && typeof tab.focus === 'function') {
        try { tab.focus({ preventScroll: true }); } catch (e) { /* не критично */ }
    }
}

// Обработчики для делегирования (js/ui-events.js): data-act + data-arg=id.
function pestovoPinExpand(id) {
    var inst = pinPanelInstances[id];
    if (!inst) return;
    if (inst.suppressClickUntil && Date.now() < inst.suppressClickUntil) return;
    openPinPanel(inst);
}

function pestovoPinCollapse(id) {
    var inst = pinPanelInstances[id];
    if (!inst) return;
    if (inst.suppressClickUntil && Date.now() < inst.suppressClickUntil) return;
    closePinPanel(inst);
}

// Синхронизация с текущей лункой страницы. Страницы ввода счёта зовут её из
// своей отрисовки шапки (scorer.js / live.js / marker.js), поэтому панель
// всегда показывает ту лунку, которая сейчас открыта, — и на любой лунке
// её можно развернуть.
function pestovoPinPanelHole(source, hole) {
    var h = parseInt(hole, 10) || 0;
    Object.keys(pinPanelInstances).forEach(function (id) {
        var inst = pinPanelInstances[id];
        if (inst.source !== source) return;
        if (inst.hole === h) return;
        inst.hole = h;
        renderPinPanel(inst);
    });
}

function pinGateObserver(inst) {
    if (!inst.gate || typeof MutationObserver !== 'function') return;
    if (inst.gateObserved) return;
    inst.gateObserved = true;
    try {
        new MutationObserver(function () { renderPinPanel(inst); }).observe(inst.gate, {
            attributes: true, attributeFilter: ['class', 'hidden', 'style']
        });
    } catch (e) { console.warn('[pin] gate observer failed', e); }
}

function pestovoPinMountPanels() {
    if (typeof document === 'undefined' || !document.querySelectorAll) return;
    var hosts = document.querySelectorAll('[data-pin-panel]');
    Array.prototype.forEach.call(hosts, function (host) {
        var id = host.id || ('pin-panel-' + (Object.keys(pinPanelInstances).length + 1));
        if (pinPanelInstances[id]) return;
        host.id = id;
        var inst = {
            id: id,
            host: host,
            source: host.getAttribute('data-pin-source') || '',
            gate: document.getElementById(host.getAttribute('data-pin-gate') || ''),
            hole: parseInt(host.getAttribute('data-pin-hole'), 10) || 0,
            open: false,
            available: false,
            markup: ''
        };
        pinPanelInstances[id] = inst;
        bindPinPanelSwipe(inst);
        pinGateObserver(inst);
        renderPinPanel(inst);
    });
    pestovoPinPositionsBind();
}

function pestovoPinBoot() {
    try {
        pestovoPinMountPanels();
    } catch (e) { console.warn('[pin] mount failed', e); }
}

if (typeof document !== 'undefined') {
    // Кэш читаем сразу при загрузке модуля: к моменту отрисовки шапки
    // положение флажка уже известно, даже если сеть недоступна.
    try { pestovoPinPositionsRestoreCache(); } catch (e) { console.warn('[pin] cache failed', e); }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', pestovoPinBoot);
    else pestovoPinBoot();

    // Закрытие тапом мимо панели и по Esc — один слушатель на документ.
    // Тап мимо развёрнутой панели только закрывает её: он не должен заодно
    // менять счёт в клавиатуре под панелью (первый тап — «убрать», второй —
    // действие). Поэтому слушаем в фазе перехвата и гасим событие.
    document.addEventListener('click', function (e) {
        var handled = false;
        Object.keys(pinPanelInstances).forEach(function (id) {
            var inst = pinPanelInstances[id];
            if (!inst.open) return;
            var t = e.target;
            if (t && inst.host.contains(t)) return;
            closePinPanel(inst);
            handled = true;
        });
        if (handled) {
            if (e.stopPropagation) e.stopPropagation();
            if (e.cancelable !== false && e.preventDefault) e.preventDefault();
        }
    }, true);
    document.addEventListener('keydown', function (e) {
        if (e.key !== 'Escape') return;
        Object.keys(pinPanelInstances).forEach(function (id) {
            if (pinPanelInstances[id].open) closePinPanel(pinPanelInstances[id]);
        });
    });
    // Смена языка перерисовывает подписи зон (они собираются в JS, а не
    // через data-i18n).
    if (typeof MutationObserver === 'function' && document.documentElement) {
        try {
            new MutationObserver(function () {
                Object.keys(pinPanelInstances).forEach(function (id) {
                    pinPanelInstances[id].markup = '';
                    renderPinPanel(pinPanelInstances[id]);
                });
            }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
        } catch (e) { console.warn('[pin] lang observer failed', e); }
    }
}

if (typeof window !== 'undefined') {
    window.PIN_POSITIONS_PATH = PIN_POSITIONS_PATH;
    window.PIN_ZONES = PIN_ZONES;
    window.PIN_ZONE_META = PIN_ZONE_META;
    window.pinZoneLabel = pinZoneLabel;
    window.PIN_MEASURE_DEFAULTS = PIN_MEASURE_DEFAULTS;
    window.PIN_MEASURE_RANGE = PIN_MEASURE_RANGE;
    window.pinNumberOrNull = pinNumberOrNull;
    window.pinMeasureOrNull = pinMeasureOrNull;
    window.pinPointOrNull = pinPointOrNull;
    window.pinMarkPoint = pinMarkPoint;
    window.pinSideLetter = pinSideLetter;
    window.pinSideText = pinSideText;
    window.pinSideAbsText = pinSideAbsText;
    window.pinSidePhrase = pinSidePhrase;
    window.pinMeasurePoint = pinMeasurePoint;
    window.pinMeasureText = pinMeasureText;
    window.pinMeasureWords = pinMeasureWords;
    window.pinDepthRatio = pinDepthRatio;
    window.pinSideRatio = pinSideRatio;
    window.normalizePinGreenImage = normalizePinGreenImage;
    window.PIN_GREEN_IMAGE_MAX_CHARS = PIN_GREEN_IMAGE_MAX_CHARS;
    window.normalizeSideLetter = normalizeSideLetter;
    window.normalizePinPositions = normalizePinPositions;
    window.pestovoPinPositions = pestovoPinPositions;
    window.pestovoPinForHole = pestovoPinForHole;
    window.pestovoPinPositionsBind = pestovoPinPositionsBind;
    window.pestovoPinPositionsApply = pestovoPinPositionsApply;
    window.pestovoPinPositionsRestoreCache = pestovoPinPositionsRestoreCache;
    window.pestovoPinPanelHole = pestovoPinPanelHole;
    window.pestovoPinMountPanels = pestovoPinMountPanels;
    window.pestovoPinExpand = pestovoPinExpand;
    window.pestovoPinCollapse = pestovoPinCollapse;
    window.pinSetDisplayMode = pinSetDisplayMode;
}
