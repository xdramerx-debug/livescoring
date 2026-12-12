// js/admin-pin-positions.js — редактор пин-позиций в админ-панели.
//
// Что это. На каждую лунку администратор выбирает зону грина (3×3: ближняя /
// середина / дальняя × левая / центр / правая), при желании — заметку («флажок
// за бункером, ветер в спину») и общую подсказку на весь раунд. Игрок видит это
// в сворачиваемой панели на экране ввода счёта (js/pin-position.js).
//
// Где хранится. settings/pin_positions:
//   {
//     enabled: true,              // выключено → закладка не показывается никому
//     note: '',                   // общая подсказка клуба
//     updatedAt: 1730000000000,   // время последнего сохранения
//     updatedBy: 'Имя админа',
//     holes: {
//       7: {
//         zone: 'mc',                        // зона 3×3 — запасной вариант
//         note: 'Ветер в спину',
//         measure: { up: 8, side: -2.5, depth: 31, width: 26 },  // метры
//         point: { x: 0.42, y: 0.61 },       // флажок, перетащенный на схеме
//         image: 'data:image/jpeg;base64,…'  // схема грина (≤ 900 px)
//       }, …
//     }
//   }
// UP — вперёд от переднего края, SIDE — в сторону от центральной линии
// (+ вправо, − влево), DEPTH — глубина грина. WIDTH — ширина грина: без неё
// SIDE нельзя перевести в положение на картинке, и панель покажет только
// глубину. Изображение сжимается в браузере (canvas → JPEG) и лежит прямо в
// базе: отдельного Firebase Storage в проекте нет, а схема — одна картинка
// на лунку, загружаемая раз в сезон.
// Точка point — флажок, поставленный прямо на картинке перетаскиванием: она
// главнее чисел при отрисовке, потому что админ видит свою схему и знает,
// куда именно попал флажок. Числа при этом остаются: по ним игрок читает
// «сколько метров вперёд и в какую сторону».
// Сторона вводится числом и буквой L/R («3,5 R» = 3.5 м вправо от центральной
// линии). В базе по-прежнему одно число side: +вправо, −влево, поэтому буква —
// способ ввода, а не второе поле.
// Читают все (settings открыт на чтение в database.rules.json), пишет только
// администратор — ветка /settings целиком закрыта на запись админом.
//
// Черновик. Правки копятся локально и уходят в базу одной кнопкой
// «Сохранить»; до сохранения живой экран игрока не меняется.
// Значение по умолчанию для лунки без записи — центр грина: панель на экране
// ввода показывает именно центр, поэтому «нет записи» и «явно выбран центр»
// выглядят одинаково.

'use strict';

var PIN_ADMIN_HOLES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18];
var pinAdminDraft = null;
var pinAdminDirty = false;
var pinAdminSaving = false;
var pinAdminEnabledSaving = false;
var pinAdminSavingObserved = false;
var pinAdminActiveHole = 1;

function pinAdminLangEn() {
    return typeof currentLang !== 'undefined' && currentLang === 'en';
}
function pinAdminRu(ru, en) {
    return pinAdminLangEn() ? en : ru;
}
function pinAdminGet(id) {
    try { return document.getElementById(id); } catch (e) { return null; }
}

function pinAdminClone(value) {
    return JSON.parse(JSON.stringify(value));
}

function pinMeasureClone(measure) {
    if (!measure) return null;
    var out = { depth: measure.depth, up: measure.up, side: measure.side, width: measure.width };
    if (measure.fromCenter) out.fromCenter = true;
    return out;
}

// Черновик из сохранённого значения. Заполняем все 18 лунок: редактор должен
// показывать зону для каждой лунки, а не пустоту.
function pinAdminDraftFrom(value) {
    var normalized = normalizePinPositions(value);
    var draft = pinAdminClone(normalized);
    draft.displayMode = (normalized && normalized.displayMode) || 'full';
    var holes = {};
    PIN_ADMIN_HOLES.forEach(function (h) {
        var pin = normalized.holes[h];
        var measure = pin && pin.measure ? pinMeasureClone(pin.measure) : null;
        holes[h] = {
            zone: pin ? pin.zone : 'mc',
            note: pin ? pin.note : '',
            measure: measure,
            // Сырые строки полей: из базы — из чисел, чтобы админ видел
            // «8,5», а не «8.5», и мог продолжить правку с того же места.
            rawMeasure: measure ? pinAdminMeasureFieldValues({ measure: measure }) : null,
            // Точка флажка на схеме (доли 0..1): админ поставил её пальцем.
            point: pin && pin.point ? { x: pin.point.x, y: pin.point.y } : null,
            // Отсчёт UP от центра грина (удобно на пар-3) и буква-метка SIDE.
            fromCenter: !!(measure && measure.fromCenter),
            sideLetter: pin && pin.sideLetter ? normalizeSideLetter(pin.sideLetter) : '',
            image: pin && pin.image ? pin.image : '',
            explicit: !!pin,
            // Оригинальное ON значение со знаком (например "+1", "-2", "6+")
            on: (pin && pin.on) || undefined
        };
    });
    draft.holes = holes;
    return draft;
}

function pinAdminDraftOrLoad() {
    if (pinAdminDraft) return pinAdminDraft;
    pinAdminDraft = pinAdminDraftFrom(typeof pestovoPinPositions === 'function'
        ? pestovoPinPositions() : null);
    return pinAdminDraft;
}

function pinAdminActivePin() {
    var draft = pinAdminDraftOrLoad();
    return draft.holes[pinAdminActiveHole] || { zone: 'mc', note: '', explicit: false };
}

function pinAdminStatus(text, kind) {
    var el = pinAdminGet('pin-pos-status');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'pin-pos-status' + (kind ? ' is-' + kind : '');
}

function pinAdminSetDisplayMode(mode) {
    var validModes = ['full', 'compact', 'text', 'minimal', 'card', 'sport', 'tournament'];
    if (validModes.indexOf(mode) === -1) return;
    var draft = pinAdminDraftOrLoad();
    draft.displayMode = mode;
    pinAdminDirty = true;
    renderPinPositionsAdmin();
    pinAdminStatus(
        pinAdminRu('Режим отображения изменён. Сохраните пин-позиции.',
                   'Display mode changed. Save pin positions.'), 'info');
    console.log('[pin-admin] Display mode set to:', mode);
}

// Регистрация в системе actions
if (typeof pestovoOnAction === 'function') {
    pestovoOnAction('pinAdminSetDisplayMode', pinAdminSetDisplayMode);
}

function pinAdminSetEnabled(enabled) {
    var draft = pinAdminDraftOrLoad();
    if (pinAdminEnabledSaving) return;
    var previous = draft.enabled !== false;
    var next = !!enabled;
    if (previous === next) return;
    var hadUnsavedChanges = pinAdminDirty;
    draft.enabled = next;
    pinAdminEnabledSaving = true;
    renderPinPositionsAdmin();

    // Visibility is a global switch, so apply it immediately rather than
    // making the admin press the separate “save pin positions” button.
    if (typeof db === 'undefined' || !db) {
        draft.enabled = previous;
        pinAdminEnabledSaving = false;
        pinAdminDirty = hadUnsavedChanges;
        pinAdminStatus(pinAdminRu(
            'Нет соединения с базой — настройка не изменена.',
            'Database is unavailable — the setting was not changed.'), 'error');
        renderPinPositionsAdmin();
        return;
    }

    db.ref(PIN_POSITIONS_PATH + '/enabled').set(next).then(function () {
        var current = typeof pestovoPinPositions === 'function'
            ? pestovoPinPositions() : normalizePinPositions(null);
        var updated = pinAdminClone(current);
        updated.enabled = next;
        if (typeof pestovoPinPositionsApply === 'function') pestovoPinPositionsApply(updated);
        // Preserve any edits to hole positions which were already waiting to be
        // saved; only the visibility switch itself is committed immediately.
        draft.enabled = next;
        pinAdminDirty = hadUnsavedChanges;
        pinAdminStatus(pinAdminRu(
            next ? 'Плашка включена для всех игроков.' : 'Плашка выключена для всех игроков.',
            next ? 'Pin position tab enabled for all players.' : 'Pin position tab disabled for all players.'), 'success');
    }).catch(function (error) {
        console.warn('[pin-admin] visibility update failed', error);
        draft.enabled = previous;
        pinAdminDirty = hadUnsavedChanges;
        pinAdminStatus(pinAdminRu(
            'Не удалось изменить настройку. Проверьте соединение и права администратора.',
            'Could not change the setting. Check the connection and administrator rights.'), 'error');
    }).then(function () {
        pinAdminEnabledSaving = false;
        renderPinPositionsAdmin();
    });
}

function pinAdminSetNote(value) {
    var draft = pinAdminDraftOrLoad();
    draft.note = String(value || '').slice(0, 280);
    pinAdminDirty = true;
}

function pinAdminSelectHole(hole) {
    var h = parseInt(hole, 10);
    if (PIN_ADMIN_HOLES.indexOf(h) === -1) return;
    pinAdminActiveHole = h;
    renderPinPositionsAdmin();
}

function pinAdminSetZone(zone) {
    if (PIN_ZONES.indexOf(String(zone)) === -1) return;
    var draft = pinAdminDraftOrLoad();
    var pin = draft.holes[pinAdminActiveHole] || { zone: 'mc', note: '' };
    pin.zone = String(zone);
    pin.explicit = true;
    draft.holes[pinAdminActiveHole] = pin;
    pinAdminDirty = true;
    if (typeof vib === 'function') vib(15);
    renderPinPositionsAdmin();
}

function pinAdminSetHoleNote(value) {
    var draft = pinAdminDraftOrLoad();
    var pin = draft.holes[pinAdminActiveHole] || { zone: 'mc', note: '' };
    pin.note = String(value || '').slice(0, 120);
    pin.explicit = true;
    draft.holes[pinAdminActiveHole] = pin;
    pinAdminDirty = true;
}

// ── Размеры грина ─────────────────────────────────────────────────────────
//
// Админ вводит метры, а не координаты: UP/SIDE/DEPTH — те же числа, что
// показывает приложение для измерения грина. Пустое поле = неизвестно;
// позиция считается заданной, когда есть UP, SIDE и DEPTH. UP больше DEPTH —
// явная опечатка, такую позицию не сохраняем.

function pinAdminMeasureInput(field) {
    return pinAdminGet('pin-pos-' + field);
}

// Сырое значение поля, как его видит админ. Черновик хранит именно сырьё:
// если писать в черновик только «валидное измерение целиком», то при наборе
// первого числа (8 → 8, → 8,5) перерисовка обнуляла поля, и ввести данные
// было невозможно — каждое следующее поле стирало предыдущее.
function pinAdminMeasureRaw(field) {
    var el = pinAdminMeasureInput(field);
    if (!el) return null;
    var raw = String(el.value == null ? '' : el.value).trim().slice(0, 8);
    return raw === '' ? null : raw;
}

// Буква стороны — подпись, а не преобразование числа: админ сам решает, писать
// «3,5», «-3,5» или «3,5» + L. Нажатие L/R только запоминает метку и НЕ
// переписывает поле — иначе админ не мог бы выставить сторону так, как хочет.
// Метка уходит в базу отдельным полем sideLetter и уточняет чтение SIDE.
function pinAdminSetSideLetter(letter) {
    var mark = normalizeSideLetter(letter);
    if (!mark) return;
    var draft = pinAdminDraftOrLoad();
    var pin = draft.holes[pinAdminActiveHole] || { zone: 'mc', note: '', measure: null, image: '' };
    // Повторное нажатие на ту же букву снимает метку: сторона снова читается
    // по знаку числа, как в старых записях.
    pin.sideLetter = pin.sideLetter === mark ? '' : mark;
    pin.explicit = true;
    draft.holes[pinAdminActiveHole] = pin;
    pinAdminDirty = true;
    pinAdminRefreshMeasureFeedback();
}

// Переключатель «от переднего края / от центра грина». Само число UP не
// пересчитываем: админ видит подсказку и сам решает, что вписать.
function pinAdminSetFromCenter(fromCenter) {
    var draft = pinAdminDraftOrLoad();
    var pin = draft.holes[pinAdminActiveHole] || { zone: 'mc', note: '', measure: null, image: '' };
    pin.fromCenter = !!fromCenter;
    pin.explicit = true;
    if (pin.rawMeasure) pin.measure = pinAdminMeasureFromRaw(pin.rawMeasure, pin.fromCenter);
    draft.holes[pinAdminActiveHole] = pin;
    pinAdminDirty = true;
    pinAdminRefreshMeasureFeedback();
}

// Черновик сырых полей лунки: { up, side, depth, width } в виде строк.
function pinAdminMeasureRawFromInputs() {
    var raw = {};
    ['up', 'side', 'depth', 'width'].forEach(function (field) {
        var value = pinAdminMeasureRaw(field);
        if (value !== null) raw[field] = value;
    });
    return Object.keys(raw).length ? raw : null;
}

// Строки для полей из черновика. Сырьё важнее разобранного измерения: пока
// админ печатает, в поле должно оставаться ровно то, что он набрал.
function pinAdminMeasureFieldValues(pin) {
    var raw = (pin && pin.rawMeasure) || null;
    var measure = (pin && pin.measure) || null;
    var out = {};
    ['up', 'side', 'depth', 'width'].forEach(function (field) {
        if (raw && raw[field] !== undefined && raw[field] !== null) {
            out[field] = String(raw[field]);
        } else if (measure && measure[field] !== null && measure[field] !== undefined) {
            out[field] = String(measure[field]).replace('.', ',');
        } else {
            out[field] = '';
        }
    });
    return out;
}

// Полное измерение из сырых строк. null — если заполнено не всё нужное.
// fromCenter — отсчёт UP от центра грина (тогда UP не может быть больше
// половины глубины: за задний край флажок не ставится).
function pinAdminMeasureFromRaw(raw, fromCenter) {
    if (!raw) return null;
    var depth = pinNumberOrNull(raw.depth, PIN_MEASURE_RANGE.depth);
    var up = pinNumberOrNull(raw.up, PIN_MEASURE_RANGE.up);
    var side = pinNumberOrNull(raw.side, PIN_MEASURE_RANGE.side);
    var width = pinNumberOrNull(raw.width, PIN_MEASURE_RANGE.width);
    if (width !== null && !(width > 0)) width = null;
    if (depth === null || up === null || side === null) return null;
    if (fromCenter) {
        if (up > depth / 2) return null;
        return { depth: depth, up: up, side: side, width: width, fromCenter: true };
    }
    if (up > depth) return null;
    return { depth: depth, up: up, side: side, width: width };
}

// Подсказка под полями: что сейчас получается и что мешает.
function pinAdminMeasureHint() {
    var pin = pinAdminActivePin();
    var raw = pin.rawMeasure || null;
    var fromCenter = !!pin.fromCenter;
    var measure = pinAdminMeasureFromRaw(raw, fromCenter);
    var anyFilled = !!raw;
    if (!anyFilled) return pinAdminRu(
        'Необязательно. Заполните UP, SIDE и DEPTH — тогда флажок встанет по числам, а не по зоне 3×3.',
        'Optional. Fill UP, SIDE and DEPTH — then the flag is placed by the numbers instead of the 3×3 zone.');
    if (!measure) {
        var up = raw ? pinNumberOrNull(raw.up, PIN_MEASURE_RANGE.up) : null;
        var depth = raw ? pinNumberOrNull(raw.depth, PIN_MEASURE_RANGE.depth) : null;
        if (up !== null && depth !== null && fromCenter && up > depth / 2) {
            return pinAdminRu(
                'От центра до заднего края — только половина DEPTH: уменьшите UP или переключитесь на отсчёт от переднего края.',
                'From the centre to the back edge is only half of DEPTH: reduce UP or switch to the front-edge reference.');
        }
        if (up !== null && depth !== null && !fromCenter && up > depth) {
            return pinAdminRu(
                'UP больше DEPTH — такого не бывает: флажок не может стоять дальше заднего края.',
                'UP is greater than DEPTH: the flag cannot stand past the back edge.');
        }
        return pinAdminRu(
            'Нужны все три числа: UP, SIDE и DEPTH. Сейчас позиция считается по зоне 3×3.',
            'All three numbers are required: UP, SIDE and DEPTH. The position uses the 3×3 zone for now.');
    }
    var text = pinMeasureWords(measure, pin.sideLetter);
    if (measure.width === null || measure.width === undefined) {
        text += ' · ' + pinAdminRu(
            'WIDTH не задан — на схеме покажем только глубину, по центру.',
            'WIDTH is not set — the layout shows depth only, in the centre.');
    }
    return text;
}

// Правка одного числа. Черновик обновляем, но НЕ перерисовываем форму: иначе
// фокус и курсор терялись бы на каждом нажатии клавиши. Обновляем только
// подсказку, миниатюру и флаг «есть несохранённые изменения».
function pinAdminSetMeasure(field) {
    if (['up', 'side', 'depth', 'width'].indexOf(field) === -1) return;
    var draft = pinAdminDraftOrLoad();
    var pin = draft.holes[pinAdminActiveHole] || { zone: 'mc', note: '', measure: null, image: '' };
    pin.rawMeasure = pinAdminMeasureRawFromInputs();
    // Сохраняем оригинальное значение UP со знаком в pin.on
    // (например "+1", "-2", "6+") для отображения в турнирной карточке
    if (field === 'up') {
        var upInput = pinAdminMeasureInput('up');
        var upValue = upInput ? upInput.value.trim() : '';
        if (upValue && /[+-]/.test(upValue)) {
            pin.on = upValue;
        } else if (pin.on && /[+-]/.test(pin.on)) {
            // Убираем знак из pin.on если его нет во введённом значении
            delete pin.on;
        }
    }
    pin.measure = pinAdminMeasureFromRaw(pin.rawMeasure, pin.fromCenter);
    if (pin.measure) pin.explicit = true;
    draft.holes[pinAdminActiveHole] = pin;
    pinAdminDirty = true;
    pinAdminRefreshMeasureFeedback();
}

// Точечное обновление того, что зависит от чисел и точки, без перерисовки
// полей: фокус и курсор должны остаться там, где их поставил админ.
function pinAdminRefreshMeasureFeedback() {
    var pin = pinAdminActivePin();
    var measure = pinAdminMeasureFromRaw(pin.rawMeasure || null, pin.fromCenter);
    var hint = pinAdminGet('pin-pos-measure-hint');
    if (hint) hint.textContent = pinAdminMeasureHint();
    var clear = pinAdminGet('pin-pos-measure-clear');
    if (clear) clear.hidden = !(pin.rawMeasure || pin.measure);
    var mark = pinMarkPoint({ point: pin.point || null, measure: measure });
    var meta = PIN_ZONE_META[pin.zone] || PIN_ZONE_META.mc;
    var marker = pinAdminGet('pin-pos-preview-marker');
    if (marker) {
        marker.style.left = ((mark.exact ? mark.x : meta.x) * 100).toFixed(1) + '%';
        marker.style.top = ((mark.exact ? mark.y : meta.y) * 100).toFixed(1) + '%';
    }
    pinAdminRefreshSideUI(pin);
    pinAdminRefreshPointHint(pin);
    pinAdminRefreshCenterUI(pin);
    var dirtyNote = pinAdminGet('pin-pos-dirty');
    if (dirtyNote) dirtyNote.hidden = !pinAdminDirty;
}

// Переключатель «от центра» и подпись под UP: точечно, без перерисовки формы,
// чтобы фокус оставался в поле и галочка не «прыгала».
function pinAdminRefreshCenterUI(pin) {
    var fromCenter = !!(pin && pin.fromCenter);
    var checkbox = pinAdminGet('pin-pos-from-center');
    if (checkbox) checkbox.checked = fromCenter;
    var hint = pinAdminGet('pin-pos-up-hint');
    if (hint) {
        hint.textContent = fromCenter
            ? pinAdminRu('назад от центра', 'back from the centre')
            : pinAdminRu('вперёд', 'forward');
    }
    var field = pinAdminGet('pin-pos-up');
    if (field) field.placeholder = fromCenter ? '4,0' : '8,0';
}

// Буквы L/R — это метки к числу SIDE, а не переключатель знака: нажатие
// подсвечивает букву и уходит в базу отдельным полем, само число не трогается.
function pinAdminRefreshSideUI(pin) {
    var raw = pin && pin.rawMeasure ? pin.rawMeasure : null;
    var side = raw ? pinNumberOrNull(raw.side, PIN_MEASURE_RANGE.side) : null;
    var mark = pin && pin.sideLetter ? pin.sideLetter : '';
    ['L', 'R'].forEach(function (name) {
        var btn = pinAdminGet('pin-pos-side-' + name.toLowerCase());
        if (btn) btn.setAttribute('aria-pressed', mark === name ? 'true' : 'false');
    });
    var free = pinAdminGet('pin-pos-side-free');
    if (free) free.hidden = !!mark;
    var caption = pinAdminGet('pin-pos-side-caption');
    if (caption) {
        if (side === null) {
            caption.textContent = pinAdminRu(
                'Пишите как удобно: 3,5 или -3,5. Буква L/R — необязательная метка стороны.',
                'Write it your way: 3.5 or -3.5. The L/R letter is an optional side label.');
        } else {
            var asText = pinSideText(side, mark);
            var phrase = pinSidePhrase(side, mark);
            caption.textContent = pinAdminRu(
                'Сейчас: ' + asText + ' — ' + phrase + (mark ? ' (буква ' + mark + ')' : ' (по знаку числа)'),
                'Now: ' + asText + ' — ' + phrase + (mark ? ' (letter ' + mark + ')' : ' (by the sign of the number)'));
        }
    }
}

function pinAdminRefreshPointHint(pin) {
    var hint = pinAdminGet('pin-pos-point-hint');
    if (hint) {
        if (pin && pin.point) {
            hint.textContent = pinAdminRu(
                '✅ Флажок поставлен на схеме вручную — игрок увидит его именно здесь. Числа выше остаются подсказкой.',
                '✅ The flag is set on the layout by hand — the player sees it exactly here. The numbers above stay as a hint.');
        } else if (pin && pin.image) {
            hint.textContent = pinAdminRu(
                'Нажмите на схему или перетащите флажок — точка сохранится вместе с лункой. Без точки флажок стоит по числам UP/SIDE/DEPTH.',
                'Tap the layout or drag the flag — the point is saved with the hole. Without a point the flag follows UP/SIDE/DEPTH.');
        } else {
            hint.textContent = pinAdminRu(
                'Загрузите схему грина, чтобы поставить флажок прямо на картинке. Пока её нет — флажок ставится перетаскиванием по эллипсу.',
                'Upload a green layout to place the flag right on the picture. Without it you can still drag the flag on the ellipse.');
        }
    }
    var reset = pinAdminGet('pin-pos-point-clear');
    if (reset) reset.hidden = !(pin && pin.point);
    var marker = pinAdminGet('pin-pos-preview-marker');
    if (marker) marker.classList.toggle('is-exact', !!(pin && pin.point));
}

// ── Флажок на схеме: клик и перетаскивание ────────────────────────────────
//
// Админ видит свою картинку грина и ставит флажок пальцем. Координаты пишем
// в доли 0..1 от прямоугольника схемы — в тех же единицах, в которых их
// читает панель игрока (js/pin-position.js), поэтому точка совпадает 1:1.
// Если числа UP/SIDE/DEPTH уже заданы, пересчитываем UP и SIDE по точке:
// цифры и картинка не должны противоречить друг другу.
function pinAdminPointFromEvent(event) {
    var green = pinAdminGet('pin-pos-preview-green');
    if (!green || !event) return null;
    var rect = green.getBoundingClientRect ? green.getBoundingClientRect() : null;
    if (!rect || !(rect.width > 0) || !(rect.height > 0)) return null;
    var clientX = event.clientX;
    var clientY = event.clientY;
    if (clientX === undefined && event.touches && event.touches[0]) {
        clientX = event.touches[0].clientX;
        clientY = event.touches[0].clientY;
    }
    if (clientX === undefined || clientY === undefined) return null;
    return pinPointOrNull({
        x: (clientX - rect.left) / rect.width,
        y: (clientY - rect.top) / rect.height
    });
}

// Пересчёт UP и SIDE по точке: глубина и ширина грина уже известны, значит
// «палец на 30% вверх от переднего края» — это конкретные метры.
function pinAdminMeasureFromPoint(raw, point, fromCenter) {
    if (!point) return null;
    var depth = raw ? pinNumberOrNull(raw.depth, PIN_MEASURE_RANGE.depth) : null;
    var width = raw ? pinNumberOrNull(raw.width, PIN_MEASURE_RANGE.width) : null;
    if (depth === null || width === null || !(width > 0)) return null;
    // UP от переднего края — доля глубины; от центра — смещение от середины.
    var ratio = Math.round((1 - point.y) * 1000) / 1000;
    var up = Math.round((fromCenter ? (ratio - 0.5) * depth : ratio * depth) * 10) / 10;
    if (up < 0) up = 0;
    var side = Math.round((point.x - 0.5) * width * 10) / 10;
    return { up: up, side: side };
}

function pinAdminSetPoint(point, silent) {
    // Через pinPointOrNull: он зажимает точку в 0..1 и округляет до тысячных,
    // иначе от шага стрелками в базе копились бы хвосты вида 0.44000000000006.
    point = pinPointOrNull(point);
    if (!point) return;
    var draft = pinAdminDraftOrLoad();
    var pin = draft.holes[pinAdminActiveHole] || { zone: 'mc', note: '', measure: null, image: '' };
    pin.point = { x: point.x, y: point.y };
    pin.explicit = true;
    // Числа подтягиваем к точке, но только когда глубина и ширина уже заданы:
    // иначе метры выдумывались бы из воздуха, а админ не понял бы, откуда они.
    var raw = Object.assign({}, pin.rawMeasure || {});
    var synced = pinAdminMeasureFromPoint(raw, pin.point, pin.fromCenter);
    if (synced) {
        raw.up = String(synced.up).replace('.', ',');
        raw.side = String(synced.side).replace('.', ',');
        ['up', 'side'].forEach(function (field) {
            var el = pinAdminMeasureInput(field);
            if (!el || document.activeElement === el) return;
            if (el.value !== raw[field]) el.value = raw[field];
        });
        pin.rawMeasure = raw;
        pin.measure = pinAdminMeasureFromRaw(raw, pin.fromCenter);
    }
    draft.holes[pinAdminActiveHole] = pin;
    pinAdminDirty = true;
    pinAdminRefreshMeasureFeedback();
    if (!silent && typeof vib === 'function') vib(10);
}

function pinAdminClearPoint() {
    var draft = pinAdminDraftOrLoad();
    var pin = draft.holes[pinAdminActiveHole] || { zone: 'mc', note: '', measure: null, image: '' };
    pin.point = null;
    draft.holes[pinAdminActiveHole] = pin;
    pinAdminDirty = true;
    pinAdminRefreshMeasureFeedback();
    pinAdminStatus(pinAdminRu(
        'Точка на схеме убрана — флажок снова стоит по числам или по зоне 3×3.',
        'The point on the layout is cleared — the flag follows the numbers or the 3×3 zone again.'), 'info');
}

// Живое перетаскивание. Слушатели вешаются на время жеста и снимаются в
// конце, поэтому обычный скролл админки не ломается.
var pinAdminDragCleanup = null;

function pinAdminDragStart(event) {
    // data-act висит и на pointerdown, и на click: после отпускания пальца
    // браузер присылает click, и жест запускался бы заново — точка прыгала бы
    // за курсором без нажатия. Реагируем только на начало жеста.
    var type = event && event.type;
    if (type !== 'pointerdown' && type !== 'mousedown' && type !== 'touchstart') return;
    var point = pinAdminPointFromEvent(event);
    if (!point) return;
    if (event.cancelable) event.preventDefault();
    pinAdminSetPoint(point, true);
    stopPinAdminDrag();
    var move = function (e) {
        var next = pinAdminPointFromEvent(e);
        if (!next) return;
        if (e.cancelable) e.preventDefault();
        pinAdminSetPoint(next, true);
    };
    var end = function () { stopPinAdminDrag(); pinAdminSetPoint(pinAdminActivePin().point || null); };
    pinAdminDragCleanup = function () {
        document.removeEventListener('pointermove', move, true);
        document.removeEventListener('pointerup', end, true);
        document.removeEventListener('pointercancel', end, true);
        var green = pinAdminGet('pin-pos-preview-green');
        if (green) green.classList.remove('is-dragging');
    };
    var green = pinAdminGet('pin-pos-preview-green');
    if (green) green.classList.add('is-dragging');
    document.addEventListener('pointermove', move, true);
    document.addEventListener('pointerup', end, true);
    document.addEventListener('pointercancel', end, true);
}

// Клавиатура: схема — тоже поле ввода. Стрелки двигают флажок на 2% (с
// Shift — на 10%), Enter/Space ставит его в центр. Без этого админ без мыши
// вообще не смог бы задать точку.
function pinAdminPointKey(event) {
    if (!event) return;
    var pin = pinAdminActivePin();
    var current = pin.point || { x: 0.5, y: 0.5 };
    var step = event.shiftKey ? 0.1 : 0.02;
    var next = null;
    if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') next = { x: 0.5, y: 0.5 };
    else if (event.key === 'ArrowLeft') next = { x: current.x - step, y: current.y };
    else if (event.key === 'ArrowRight') next = { x: current.x + step, y: current.y };
    else if (event.key === 'ArrowUp') next = { x: current.x, y: current.y - step };
    else if (event.key === 'ArrowDown') next = { x: current.x, y: current.y + step };
    if (!next) return;
    if (event.preventDefault) event.preventDefault();
    pinAdminSetPoint(next, true);
}

function stopPinAdminDrag() {
    if (!pinAdminDragCleanup) return;
    var cleanup = pinAdminDragCleanup;
    pinAdminDragCleanup = null;
    cleanup();
}

// Сброс чисел у лунки: позиция снова считается по зоне 3×3.
function pinAdminClearMeasure() {
    var draft = pinAdminDraftOrLoad();
    var pin = draft.holes[pinAdminActiveHole] || { zone: 'mc', note: '', measure: null, image: '' };
    pin.measure = null;
    pin.rawMeasure = null;
    pin.fromCenter = false;
    pin.sideLetter = '';
    // Точка на схеме перекрывает числа: если её оставить, «очистить числа»
    // визуально ничего не изменит. Поэтому чистим и её.
    pin.point = null;
    draft.holes[pinAdminActiveHole] = pin;
    pinAdminDirty = true;
    renderPinPositionsAdmin();
    pinAdminStatus(pinAdminRu(
        'Числа лунки очищены — работает зона 3×3. Не забудьте сохранить.',
        'Hole numbers cleared — the 3×3 zone is used. Remember to save.'), 'info');
}

// ── Схема грина картинкой ────────────────────────────────────────────────
//
// Отдельного Firebase Storage в проекте нет, а схема грина — одна картинка
// на лунку, которую меняют раз в сезон. Поэтому сжимаем её в браузере
// (canvas → JPEG, длинная сторона ≤ 900 px) и кладём data:URL прямо в
// settings/pin_positions рядом с числами. Это держит размер базы
// предсказуемым (~60–120 КБ на лунку) и не требует новых правил и биллинга.

// Схема грина должна оставаться читаемой: 900 px по длинной стороне мылили
// номера и подписи на скриншотах, поэтому по умолчанию 1600 px и JPEG 0.92.
// Лимит символов — 1.8 МБ data:URL: одна картинка на лунку, 18 лунок ≈ 32 МБ,
// что для Realtime Database уже много, поэтому есть выбор «как в файле» и
// кнопка «крупнее/компактнее» в самой форме.
var PIN_ADMIN_IMAGE_MAX_SIDE = 1600;
var PIN_ADMIN_IMAGE_QUALITY = 0.92;
var PIN_ADMIN_IMAGE_QUALITY_FALLBACK = 0.78;
var PIN_ADMIN_IMAGE_MAX_CHARS = 1800000;
var PIN_ADMIN_IMAGE_FULL_SIDE = 2400;

function pinAdminImageTooBig() {
    pinAdminStatus(pinAdminRu(
        'Картинка получилась слишком большой. Попробуйте файл поменьше или другую схему.',
        'The image is too large. Try a smaller file or another layout.'), 'error');
}

// Пережатие в браузере. Колбэк получает data:URL или null, если файл не
// похож на изображение. quality — 'max' (максимальное разрешение и качество)
// или 'compact' (меньше файл); по умолчанию 'max': схема важнее размера.
function pinAdminPrepareImage(file, callback, quality) {
    if (!file) { callback(null); return; }
    var mode = quality === 'compact' ? 'compact' : 'max';
    var maxSide = mode === 'compact' ? PIN_ADMIN_IMAGE_MAX_SIDE : PIN_ADMIN_IMAGE_FULL_SIDE;
    if (!/^image\/(png|jpe?g|webp)$/i.test(file.type || '')) {
        pinAdminStatus(pinAdminRu(
            'Нужен файл PNG, JPEG или WebP.',
            'A PNG, JPEG or WebP file is required.'), 'error');
        callback(null);
        return;
    }
    if (typeof FileReader === 'undefined' || typeof Image === 'undefined') { callback(null); return; }
    var reader = new FileReader();
    reader.onerror = function () { callback(null); };
    reader.onload = function (e) {
        var img = new Image();
        img.onerror = function () { callback(null); };
        img.onload = function () {
            var w = img.width || img.naturalWidth || 0;
            var h = img.height || img.naturalHeight || 0;
            if (!w || !h) { callback(null); return; }
            var scale = Math.min(1, maxSide / Math.max(w, h));
            var cw = Math.max(1, Math.round(w * scale));
            var ch = Math.max(1, Math.round(h * scale));
            var qualities = mode === 'compact'
                ? [PIN_ADMIN_IMAGE_QUALITY, PIN_ADMIN_IMAGE_QUALITY_FALLBACK, 0.6]
                : [PIN_ADMIN_IMAGE_QUALITY, 0.85, PIN_ADMIN_IMAGE_QUALITY_FALLBACK];
            try {
                var canvas = document.createElement('canvas');
                canvas.width = cw;
                canvas.height = ch;
                var ctx = canvas.getContext('2d');
                // Белая подложка: у PNG с прозрачностью JPEG иначе почернеет.
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, cw, ch);
                ctx.drawImage(img, 0, 0, cw, ch);
                var dataUrl = '';
                for (var i = 0; i < qualities.length; i++) {
                    dataUrl = canvas.toDataURL('image/jpeg', qualities[i]);
                    if (dataUrl && dataUrl.length <= PIN_ADMIN_IMAGE_MAX_CHARS) break;
                    dataUrl = '';
                }
                if (!dataUrl) {
                    // Не влезло даже в сжатом виде — уменьшаем вдвое и пробуем ещё.
                    var halfW = Math.max(1, Math.round(cw / 2));
                    var halfH = Math.max(1, Math.round(ch / 2));
                    var small = document.createElement('canvas');
                    small.width = halfW;
                    small.height = halfH;
                    var sctx = small.getContext('2d');
                    sctx.fillStyle = '#ffffff';
                    sctx.fillRect(0, 0, halfW, halfH);
                    sctx.drawImage(canvas, 0, 0, halfW, halfH);
                    dataUrl = small.toDataURL('image/jpeg', PIN_ADMIN_IMAGE_QUALITY_FALLBACK);
                    if (!dataUrl || dataUrl.length > PIN_ADMIN_IMAGE_MAX_CHARS) dataUrl = '';
                }
                if (!dataUrl) {
                    pinAdminImageTooBig();
                    callback(null);
                    return;
                }
                callback(dataUrl);
            } catch (err) {
                console.warn('[pin-admin] image encode failed', err);
                callback(null);
            }
        };
        img.src = e.target.result;
    };
    reader.readAsDataURL(file);
}

// Файл выбран в <input type="file">. Кнопка «Сохранить» отправит его в базу
// вместе с числами — отдельного «загрузить» нет, чтобы не было двух шагов.
function pinAdminImageQualityMode() {
    var input = pinAdminGet('pin-pos-image-quality');
    return input && input.value === 'compact' ? 'compact' : 'max';
}

function pinAdminImageChosen(input) {
    var file = null;
    if (input && input.files && input.files.length) file = input.files[0];
    if (!file) return;
    pinAdminStatus(pinAdminRu('Готовим схему грина…', 'Preparing the green layout…'), 'info');
    pinAdminPrepareImage(file, function (dataUrl) {
        if (!dataUrl) {
            if (input) { try { input.value = ''; } catch (e) { /* не критично */ } }
            return;
        }
        var draft = pinAdminDraftOrLoad();
        var pin = draft.holes[pinAdminActiveHole] || { zone: 'mc', note: '', measure: null, image: '' };
        pin.image = dataUrl;
        pin.explicit = true;
        draft.holes[pinAdminActiveHole] = pin;
        pinAdminDirty = true;
        if (input) { try { input.value = ''; } catch (e) { /* не критично */ } }
        renderPinPositionsAdmin();
        pinAdminStatus(pinAdminRu(
            'Схема грина добавлена к лунке ' + pinAdminActiveHole + ' — сохраните пин-позиции.',
            'Green layout added to hole ' + pinAdminActiveHole + ' — save the pin positions.'), 'info');
    }, pinAdminImageQualityMode());
}

// Пережать уже загруженную схему заново: «максимально чётко» или «компактнее».
// Полезно, когда картинка загружена раньше (900 px) и выглядит мыльной.
function pinAdminRecompressImage(quality) {
    var pin = pinAdminActivePin();
    if (!pin.image) return;
    var mode = quality === 'compact' ? 'compact' : 'max';
    pinAdminStatus(pinAdminRu('Пережимаем схему…', 'Re-encoding the layout…'), 'info');
    var done = function (dataUrl) {
        if (!dataUrl) return;
        var draft = pinAdminDraftOrLoad();
        var entry = draft.holes[pinAdminActiveHole] || { zone: 'mc', note: '', image: '' };
        entry.image = dataUrl;
        entry.explicit = true;
        draft.holes[pinAdminActiveHole] = entry;
        pinAdminDirty = true;
        renderPinPositionsAdmin();
        pinAdminStatus(pinAdminRu(
            'Схема пережата (' + Math.round(dataUrl.length / 1024) + ' КБ) — сохраните пин-позиции.',
            'Layout re-encoded (' + Math.round(dataUrl.length / 1024) + ' KB) — save the pin positions.'), 'info');
    };
    // Из data:URL обратно в файл — тот же путь сжатия, что и при загрузке.
    try {
        var bin = atob(String(pin.image).split(',')[1] || '');
        var bytes = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        var file = new File([bytes], 'green.jpg', { type: 'image/jpeg' });
        pinAdminPrepareImage(file, done, mode);
    } catch (e) {
        console.warn('[pin-admin] recompress failed', e);
        pinAdminStatus(pinAdminRu('Не удалось пережать схему.', 'Could not re-encode the layout.'), 'error');
    }
}

function pinAdminClearImage() {
    var draft = pinAdminDraftOrLoad();
    var pin = draft.holes[pinAdminActiveHole] || { zone: 'mc', note: '', measure: null, image: '' };
    pin.image = '';
    draft.holes[pinAdminActiveHole] = pin;
    pinAdminDirty = true;
    renderPinPositionsAdmin();
}

// «Центр на всех лунках» — самый частый сценарий нового дня: флажок в центре,
// дальше админ правит только те лунки, где флажок перенесли.
function pinAdminResetAll() {
    var draft = pinAdminDraftOrLoad();
    PIN_ADMIN_HOLES.forEach(function (h) {
        draft.holes[h] = {
            zone: 'mc', note: '', measure: null, rawMeasure: null, point: null,
            fromCenter: false, sideLetter: '', image: '', explicit: false
        };
    });
    pinAdminDirty = true;
    pinAdminStatus(pinAdminRu(
        '⬜ Все лунки сброшены в центр грина — не забудьте сохранить.',
        '⬜ All holes reset to the middle of the green — remember to save.'), 'info');
    renderPinPositionsAdmin();
}

function pinAdminPayload() {
    var draft = pinAdminDraftOrLoad();
    var holes = {};
    PIN_ADMIN_HOLES.forEach(function (h) {
        var pin = draft.holes[h];
        if (!pin || !PIN_ZONE_META[pin.zone]) return;
        // Не записываем лунки, где ничего не меняли: «нет записи» = центр,
        // а лишние ключи в базе только путают при следующем дежурстве.
        var measure = pinMeasureClone(pin.measure);
        // Если measure нет но есть rawMeasure (после импорта Excel) — конвертируем
        if (!measure && pin.rawMeasure) {
            measure = pinAdminMeasureFromRaw(pin.rawMeasure, pin.fromCenter);
        }
        if (!pin.explicit && pin.zone === 'mc' && !pin.note && !measure && !pin.image && !pin.point) return;
        var entry = { zone: pin.zone, note: pin.note || '' };
        if (measure) {
            if (pin.fromCenter) measure.fromCenter = true;
            entry.measure = measure;
        }
        // Сохраняем оригинальное ON значение со знаком (например "+1", "-2")
        // для правильного отображения в турнирной карточке
        if (pin.on !== undefined && pin.on !== null && pin.on !== '') {
            entry.on = String(pin.on);
        }
        if (pin.image) entry.image = pin.image;
        if (pin.point) entry.point = { x: pin.point.x, y: pin.point.y };
        if (pin.sideLetter) entry.sideLetter = pin.sideLetter;
        holes[h] = entry;
    });
    return {
        enabled: draft.enabled !== false,
        note: String(draft.note || '').slice(0, 280),
        displayMode: draft.displayMode || 'full',
        updatedAt: Date.now(),
        updatedBy: pinAdminUserName(),
        holes: holes
    };
}

function pinAdminUserName() {
    try {
        if (typeof currentUserData !== 'undefined' && currentUserData && currentUserData.name) {
            return String(currentUserData.name).slice(0, 80);
        }
        if (typeof currentUser !== 'undefined' && currentUser && currentUser.email) {
            return String(currentUser.email).slice(0, 80);
        }
    } catch (e) { console.warn('[pin-admin] user lookup failed', e); }
    return '';
}

function pinAdminSave() {
    if (pinAdminSaving) return;
    var payload = pinAdminPayload();
    var saveBtn = pinAdminGet('pin-pos-save');
    if (typeof db === 'undefined' || !db) {
        // Без базы правки всё равно должны быть видны на этом устройстве:
        // так же ведут себя остальные настройки отображения.
        // pestovoPinPositionsApply() сам обновляет локальный кэш — игрок
        // увидит новые позиции даже без сети.
        if (typeof pestovoPinPositionsApply === 'function') pestovoPinPositionsApply(payload);
        pinAdminDirty = false;
        pinAdminStatus(pinAdminRu(
            'Сохранено только на этом устройстве: нет соединения с базой.',
            'Saved on this device only: the database is not connected.'), 'warn');
        renderPinPositionsAdmin();
        return;
    }
    pinAdminSaving = true;
    if (saveBtn) saveBtn.disabled = true;
    pinAdminStatus(pinAdminRu('Сохраняем пин-позиции…', 'Saving pin positions…'), 'info');
    if (typeof vib === 'function') vib(20);
    db.ref(PIN_POSITIONS_PATH).set(payload).then(function () {
        pinAdminDirty = false;
        if (typeof pestovoLogSettings === 'function') {
            pestovoLogSettings('pin.saved', pinAdminRu('Сохранены пин-позиции лунок', 'Pin positions saved'), { path: PIN_POSITIONS_PATH });
        }
        if (typeof pestovoPinPositionsApply === 'function') pestovoPinPositionsApply(payload);
        pinAdminStatus(pinAdminRu(
            '✅ Пин-позиции сохранены — игроки увидят их на экране ввода счёта.',
            '✅ Pin positions saved — players will see them on the score entry screen.'), 'success');
        if (typeof toast === 'function') {
            toast(pinAdminRu('✅ Пин-позиции сохранены', '✅ Pin positions saved'), 'success');
        }
    }).catch(function (error) {
        console.warn('[pin-admin] save failed', error);
        pinAdminStatus(pinAdminRu(
            'Не удалось сохранить. Проверьте соединение и права администратора.',
            'Could not save. Check the connection and administrator rights.'), 'error');
        if (typeof toast === 'function') {
            toast(pinAdminRu('Ошибка сохранения пин-позиций', 'Could not save pin positions'), 'error');
        }
    }).then(function () {
        pinAdminSaving = false;
        renderPinPositionsAdmin();
    });
}

// ── Отрисовка ─────────────────────────────────────────────────────────────

function pinAdminHoleSummary(h) {
    var draft = pinAdminDraftOrLoad();
    var pin = draft.holes[h];
    return pin ? pin.zone : 'mc';
}

function pinAdminHoleButtonsHTML() {
    var draft = pinAdminDraftOrLoad();
    return PIN_ADMIN_HOLES.map(function (h) {
        var zone = pinAdminHoleSummary(h);
        var active = h === pinAdminActiveHole;
        var meta = PIN_ZONE_META[zone] || PIN_ZONE_META.mc;
        var par = (typeof holePar === 'function') ? holePar(h) : '';
        return '<button type="button" class="pin-pos-hole' + (active ? ' is-active' : '') + '"' +
            ' aria-pressed="' + (active ? 'true' : 'false') + '"' +
            ' data-act="pinAdminSelectHole" data-arg="' + h + '"' +
            ' title="' + escapeHtml(pinZoneLabel(zone)) + '">' +
            '<span class="pin-pos-hole__num">' + h + '</span>' +
            '<span class="pin-pos-hole__dot" style="left:' + (meta.x * 100).toFixed(0) + '%;top:' + (meta.y * 100).toFixed(0) + '%"></span>' +
            (par ? '<span class="pin-pos-hole__par">' + escapeHtml(par) + '</span>' : '') +
        '</button>';
    }).join('');
}

function pinAdminGridHTML() {
    var pin = pinAdminActivePin();
    // Порядок ячеек — как смотрит игрок от ти: дальние сверху, ближние снизу.
    var rows = [['bl', 'bc', 'br'], ['ml', 'mc', 'mr'], ['fl', 'fc', 'fr']];
    return rows.map(function (row) {
        return row.map(function (zone) {
            var meta = PIN_ZONE_META[zone];
            var active = pin.zone === zone;
            return '<button type="button" class="pin-pos-zone' + (active ? ' is-active' : '') + '"' +
                ' aria-pressed="' + (active ? 'true' : 'false') + '"' +
                ' data-act="pinAdminSetZone" data-arg="' + zone + '">' +
                '<i class="fas fa-flag" aria-hidden="true"></i>' +
                '<span>' + escapeHtml(pinZoneLabel(zone)) + '</span>' +
            '</button>';
        }).join('');
    }).join('');
}

function renderPinPositionsAdmin() {
    var root = pinAdminGet('pin-pos-editor');
    if (!root) return;
    var draft = pinAdminDraftOrLoad();
    var pin = pinAdminActivePin();
    var meta = PIN_ZONE_META[pin.zone] || PIN_ZONE_META.mc;
    var updated = parseInt(draft.updatedAt, 10) || 0;
    var updatedText = '';
    if (updated) {
        var timeText = '';
        try {
            if (typeof fmtDateTime === 'function') timeText = fmtDateTime(updated);
            else if (typeof fmtTime === 'function' && typeof formatDate === 'function') {
                timeText = formatDate(new Date(updated)) + ' ' + fmtTime(updated);
            } else timeText = new Date(updated).toLocaleString();
        } catch (e) { timeText = ''; }
        updatedText = timeText
            ? pinAdminRu('Обновлено: ' + timeText, 'Updated: ' + timeText)
            : '';
    }
    var toggle = pinAdminGet('pin-pos-enabled');
    if (toggle) {
        toggle.checked = draft.enabled !== false;
        toggle.disabled = pinAdminEnabledSaving;
    }
    
    // Рендер превью режимов отображения
    pinAdminRenderModePreviews();
    var clubNote = pinAdminGet('pin-pos-note');
    if (clubNote && clubNote.value !== (draft.note || '')) clubNote.value = draft.note || '';
    var holeNote = pinAdminGet('pin-pos-hole-note');
    if (holeNote && holeNote.value !== (pin.note || '')) holeNote.value = pin.note || '';

    var holesHost = pinAdminGet('pin-pos-holes');
    if (holesHost) holesHost.innerHTML = pinAdminHoleButtonsHTML();
    var gridHost = pinAdminGet('pin-pos-grid');
    if (gridHost) gridHost.innerHTML = pinAdminGridHTML();
    var zoneLabel = pinAdminGet('pin-pos-zone-label');
    if (zoneLabel) zoneLabel.textContent = pinZoneLabel(pin.zone);
    var holeTitle = pinAdminGet('pin-pos-hole-title');
    if (holeTitle) {
        holeTitle.textContent = pinAdminRu('Лунка ' + pinAdminActiveHole, 'Hole ' + pinAdminActiveHole);
    }
    // Поля размеров грина. Источник значения — сырые строки черновика (то,
    // что админ набрал), а не разобранное измерение: иначе недонабранное
    // число (8, → 8,5) исчезало бы из поля. Поле в фокусе не трогаем вовсе —
    // перерисовка не должна отнимать курсор.
    var measure = pin.measure || null;
    var fieldValues = pinAdminMeasureFieldValues(pin);
    ['depth', 'up', 'side', 'width'].forEach(function (field) {
        var el = pinAdminMeasureInput(field);
        if (!el) return;
        if (document.activeElement === el) return;
        var next = fieldValues[field];
        if (el.value !== next) el.value = next;
    });
    var hint = pinAdminGet('pin-pos-measure-hint');
    if (hint) hint.textContent = pinAdminMeasureHint();
    var clearMeasure = pinAdminGet('pin-pos-measure-clear');
    if (clearMeasure) clearMeasure.hidden = !(pin.rawMeasure || measure);
    pinAdminRefreshSideUI(pin);
    pinAdminRefreshPointHint(pin);

    // Схема грина: превью, состояние и кнопка удаления. Флажок превью —
    // ручная точка админа, иначе расчёт по числам, иначе центр зоны.
    var mark = pinMarkPoint({ point: pin.point || null, measure: measure });
    var preview = pinAdminGet('pin-pos-preview-marker');
    if (preview) {
        preview.style.left = ((mark.exact ? mark.x : meta.x) * 100).toFixed(1) + '%';
        preview.style.top = ((mark.exact ? mark.y : meta.y) * 100).toFixed(1) + '%';
    }
    var previewGreen = pinAdminGet('pin-pos-preview-green');
    if (previewGreen) {
        var img = pinAdminGet('pin-pos-preview-img');
        if (pin.image) {
            if (!img) {
                img = document.createElement('img');
                img.id = 'pin-pos-preview-img';
                img.className = 'pin-preview__photo';
                img.alt = '';
                previewGreen.insertBefore(img, previewGreen.firstChild);
            }
            if (img.getAttribute('src') !== pin.image) img.setAttribute('src', pin.image);
            previewGreen.classList.add('has-photo');
        } else {
            if (img && img.parentNode) img.parentNode.removeChild(img);
            previewGreen.classList.remove('has-photo');
        }
    }
    var imageState = pinAdminGet('pin-pos-image-state');
    if (imageState) {
        imageState.textContent = pin.image
            ? pinAdminRu('Схема загружена (' + Math.round(pin.image.length / 1024) + ' КБ, до ' +
                PIN_ADMIN_IMAGE_FULL_SIDE + ' px) — сохраните пин-позиции.',
                'Layout uploaded (' + Math.round(pin.image.length / 1024) + ' KB, up to ' +
                PIN_ADMIN_IMAGE_FULL_SIDE + ' px) — save the pin positions.')
            : pinAdminRu('Схемы грина пока нет — покажем схематичный эллипс.',
                'No green layout yet — a schematic ellipse is shown.');
    }
    var clearImage = pinAdminGet('pin-pos-image-clear');
    if (clearImage) clearImage.hidden = !pin.image;
    var recompress = pinAdminGet('pin-pos-image-recompress');
    if (recompress) recompress.hidden = !pin.image;
    var metaLine = pinAdminGet('pin-pos-updated');
    if (metaLine) {
        metaLine.textContent = [updatedText, draft.updatedBy ? pinAdminRu('кто: ' + draft.updatedBy, 'by: ' + draft.updatedBy) : '']
            .filter(Boolean).join(' · ');
    }
    var saveBtn = pinAdminGet('pin-pos-save');
    if (saveBtn) saveBtn.disabled = pinAdminSaving;
    var dirtyNote = pinAdminGet('pin-pos-dirty');
    if (dirtyNote) dirtyNote.hidden = !pinAdminDirty;

    // Рендер сводной таблицы
    pinAdminRenderSummaryTable(draft);
}

// Рендер превью режимов отображения
function pinAdminRenderModePreviews() {
    var container = pinAdminGet('pin-mode-previews');
    if (!container) return;
    
    var draft = pinAdminDraftOrLoad();
    var currentMode = draft.displayMode || 'full';
    
    // Данные для превью (лунка 1 с типичными значениями)
    var previewData = {
        hole: 1,
        par: 4,
        zone: 'fl',
        zoneLabel: 'Дальняя левая',
        up: 6.0,
        side: 3.5,
        sideLetter: 'L',
        depth: 28
    };
    
    var modes = [
        { id: 'full', name: 'Полный', icon: 'fa-th-large' },
        { id: 'compact', name: 'Компактный', icon: 'fa-compress' },
        { id: 'text', name: 'Текстовый', icon: 'fa-font' },
        { id: 'minimal', name: 'Минимальный', icon: 'fa-minus' },
        { id: 'card', name: 'Карточный', icon: 'fa-square' },
        { id: 'sport', name: 'Спортивный', icon: 'fa-compass' },
        { id: 'tournament', name: 'Турнирная карточка', icon: 'fa-table-list' }
    ];
    
    var html = '<div class="pin-mode-previews-grid">';
    
    modes.forEach(function(mode) {
        var isActive = mode.id === currentMode;
        html += '<div class="pin-mode-preview-card' + (isActive ? ' is-active' : '') + '" data-mode="' + mode.id + '">';
        html += '<button type="button" class="pin-mode-select-btn" data-act="pinAdminSetDisplayMode" data-arg="' + mode.id + '">';
        
        // Реальное превью панели для каждого режима
        html += '<div class="pin-preview-panel pin-preview-' + mode.id + '">';
        
        if (mode.id === 'full') {
            // Полный: схема + таблица + текст
            html += '<div class="pv-header"><i class="fas fa-flag"></i> Пин-позиция</div>';
            html += '<div class="pv-hole"><b>Лунка 1</b><span>· пар 4</span></div>';
            html += '<div class="pv-green"><div class="pv-ellipse"><i class="fas fa-flag" style="color:#2ecc71;font-size:10px;position:absolute;bottom:25%;left:30%;"></i></div></div>';
            html += '<div class="pv-zone"><span class="pv-badge fl">Дальняя левая</span></div>';
            html += '<div class="pv-measure"><span>UP 6.0м</span><span>SIDE 3.5 L</span><span>DEPTH 28м</span></div>';
            html += '<div class="pv-words">Флажок 6.0 м вперёд и 3.5 м влево от центра, глубина 28 м.</div>';
        } else if (mode.id === 'compact') {
            // Компактный: только схема и зона
            html += '<div class="pv-header"><i class="fas fa-flag"></i> Пин-позиция</div>';
            html += '<div class="pv-hole"><b>Лунка 1</b><span>· пар 4</span></div>';
            html += '<div class="pv-green pv-green-large"><div class="pv-ellipse"><i class="fas fa-flag" style="color:#2ecc71;font-size:12px;position:absolute;bottom:25%;left:30%;"></i></div></div>';
            html += '<div class="pv-zone"><span class="pv-badge fl">Дальняя левая</span></div>';
        } else if (mode.id === 'text') {
            // Текстовый: только текст
            html += '<div class="pv-header"><i class="fas fa-flag"></i> Пин-позиция</div>';
            html += '<div class="pv-hole"><b>Лунка 1</b><span>· пар 4</span></div>';
            html += '<div class="pv-words pv-words-large">Флажок 6.0 м вперёд и 3.5 м влево от центра, глубина 28 м.</div>';
            html += '<div class="pv-measure"><span>UP 6.0м</span><span>SIDE 3.5 L</span><span>DEPTH 28м</span></div>';
        } else if (mode.id === 'minimal') {
            // Минимальный: только флаг и зона
            html += '<div class="pv-header"><i class="fas fa-flag"></i> Пин-позиция</div>';
            html += '<div class="pv-hole"><b>Лунка 1</b><span>· пар 4</span></div>';
            html += '<div class="pv-minimal-content"><i class="fas fa-flag" style="font-size:28px;color:#2ecc71;"></i><br><span class="pv-badge fl">Дальняя левая</span></div>';
        } else if (mode.id === 'card') {
            // Карточный: крупная карточка
            html += '<div class="pv-header"><i class="fas fa-flag"></i> Пин-позиция</div>';
            html += '<div class="pv-hole"><b>Лунка 1</b><span>· пар 4</span></div>';
            html += '<div class="pv-card-large"><i class="fas fa-flag" style="font-size:24px;color:#fff;margin-right:10px;"></i>Дальняя левая</div>';
        } else if (mode.id === 'sport') {
            // Спортивный: компас-стиль
            html += '<div class="pv-header"><i class="fas fa-flag"></i> Пин-позиция</div>';
            html += '<div class="pv-hole"><b>Лунка 1</b><span>· пар 4</span></div>';
            html += '<div class="pv-sport-content"><div class="pv-compass-circle"><i class="fas fa-flag" style="color:#fff;font-size:16px;"></i></div><span class="pv-badge fl" style="font-size:14px;">Дальняя левая</span></div>';
        } else if (mode.id === 'tournament') {
            // Турнирная карточка: таблица всех лунок
            html += '<div class="pv-header" style="background:#1e3c2b;color:#fff;padding:4px;text-align:center;"><i class="fas fa-flag"></i> GOLF CLUB</div>';
            html += '<div style="text-align:center;font-size:8px;padding:2px;color:#666;">25.08.2026</div>';
            html += '<div style="padding:4px;">';
            html += '<table style="width:100%;font-size:7px;border-collapse:collapse;">';
            html += '<tr style="background:#1e3c2b;color:#fff;"><th>H</th><th>ON</th><th>S</th><th>D</th><th>H</th><th>ON</th><th>S</th><th>D</th></tr>';
            for (var r = 0; r < 3; r++) {
                html += '<tr>';
                for (var c = 0; c < 2; c++) {
                    var hnum = r * 2 + c + 1;
                    isActive = hnum === 1;
                    html += '<td style="padding:2px;text-align:center;' + (isActive ? 'background:#f0c14b;font-weight:700;' : '') + '">' + hnum + '</td>';
                    html += '<td style="padding:2px;text-align:center;' + (isActive ? 'background:#f0c14b;' : '') + '">10</td>';
                    html += '<td style="padding:2px;text-align:center;' + (isActive ? 'background:#f0c14b;' : '') + '">8L</td>';
                    html += '<td style="padding:2px;text-align:center;' + (isActive ? 'background:#f0c14b;' : '') + '">27</td>';
                }
                html += '</tr>';
            }
            html += '</table></div>';
            html += '<div style="font-size:7px;text-align:center;color:#555;padding:4px;background:#f8f9fa;">Заделывайте дивоты и питч марки!</div>';
        }
        
        html += '</div>'; // pin-preview-panel
        
        html += '<div class="pin-mode-label"><i class="fas ' + mode.icon + '"></i> ' + mode.name + '</div>';
        html += '</button>';
        html += '</div>'; // pin-mode-preview-card
    });
    
    html += '</div>'; // pin-mode-previews-grid
    container.innerHTML = html;
}

// Сохранение режима отображения (отдельная кнопка)
function pinAdminSaveDisplayMode() {
    var draft = pinAdminDraftOrLoad();
    var mode = draft.displayMode || 'full';
    
    if (typeof db === 'undefined' || !db) {
        pinAdminStatus('Нет соединения с базой', 'error');
        return;
    }
    
    pinAdminStatus('Сохраняем режим отображения…', 'info');
    
    db.ref(PIN_POSITIONS_PATH).update({ displayMode: mode }).then(function() {
        pinAdminStatus('✅ Режим отображения сохранён для всех игроков', 'success');
        if (typeof toast === 'function') {
            toast('✅ Режим отображения обновлён', 'success');
        }
    }).catch(function(error) {
        console.warn('[pin-admin] save display mode failed', error);
        pinAdminStatus('Не удалось сохранить режим', 'error');
    });
}

// Регистрация сохранения режима
if (typeof pestovoOnAction === 'function') {
    pestovoOnAction('pinAdminSaveDisplayMode', pinAdminSaveDisplayMode);
}

// Рендер сводной таблицы всех лунок
function pinAdminRenderSummaryTable(draft) {
    var container = pinAdminGet('pin-pos-summary-table');
    if (!container) return;

    var holes = draft.holes || {};
    var hasData = false;
    for (var h = 1; h <= 18; h++) {
        var pin = holes[h];
        if (pin && pin.zone && pin.zone !== 'mc') {
            hasData = true;
            break;
        }
    }

    if (!hasData) {
        container.innerHTML = '';
        return;
    }

    var html = '<h3><i class="fas fa-flag" aria-hidden="true"></i> Пин-позиции всех лунок</h3>';
    html += '<div class="pin-pos-summary-grid">';

    // Первая группа: лунки 1-9 (Фронт 9)
    html += '<div class="pin-pos-summary-block">';
    html += '<h4 class="pin-pos-group-title">Фронт 9</h4>';
    html += '<table>';
    html += '<thead><tr><th>Лунка</th><th>ON</th><th>SIDE</th><th>DEPTН</th><th>Зона</th></tr></thead>';
    html += '<tbody>';
    for (var i = 1; i <= 9; i++) {
        pin = holes[i];
        var zone = (pin && pin.zone) || 'mc';
        var zoneLabel = pinZoneLabel(zone);
        var zoneClass = zone.replace(/\s+/g, '').toLowerCase();
        
        var on = '';
        var side = '';
        var depth = '';
        
        if (pin) {
            // Читаем из pin.on (прямое поле после импорта) - сохраняет знак +/-
            if (pin.on !== undefined && pin.on !== null) on = String(pin.on);
            
            // Читаем из rawMeasure или measure
            var rawOrMeasure = pin.rawMeasure || pin.measure;
            if (rawOrMeasure) {
                // ON = up в системе (если нет pin.on)
                if (!on && rawOrMeasure.up !== undefined && rawOrMeasure.up !== null) {
                    on = String(rawOrMeasure.up);
                }
                // Также проверяем rawMeasure.on для знака +/-
                if (rawOrMeasure.on !== undefined && rawOrMeasure.on !== null && /[+-]/.test(String(rawOrMeasure.on))) {
                    on = String(rawOrMeasure.on);
                }
                if (!side && rawOrMeasure.side !== undefined && rawOrMeasure.side !== null) {
                    var sideNum = parseFloat(rawOrMeasure.side);
                    // Если сторона 0 — это центр, показываем "C"
                    side = (!isNaN(sideNum) && sideNum === 0) ? 'C' : String(rawOrMeasure.side);
                }
                if (!depth && rawOrMeasure.depth !== undefined && rawOrMeasure.depth !== null) {
                    depth = String(rawOrMeasure.depth);
                }
            }
        }
        
        html += '<tr>';
        html += '<td class="hole-number">' + i + '</td>';
        html += '<td class="data-cell">' + escapeHtml(on || '—') + '</td>';
        html += '<td class="data-cell">' + escapeHtml(side || '—') + '</td>';
        html += '<td class="data-cell">' + escapeHtml(depth || '—') + '</td>';
        html += '<td class="zone-cell"><span class="zone-badge ' + escapeHtml(zoneClass) + '">' + zoneLabel + '</span></td>';
        html += '</tr>';
    }
    html += '</tbody></table></div>';

    // Вторая группа: лунки 10-18 (Бэк 9)
    html += '<div class="pin-pos-summary-block">';
    html += '<h4 class="pin-pos-group-title">Бэк 9</h4>';
    html += '<table>';
    html += '<thead><tr><th>Лунка</th><th>ON</th><th>SIDE</th><th>DEPTН</th><th>Зона</th></tr></thead>';
    html += '<tbody>';
    for (i = 10; i <= 18; i++) {
        pin = holes[i];
        zone = (pin && pin.zone) || 'mc';
        zoneLabel = pinZoneLabel(zone);
        zoneClass = zone.replace(/\s+/g, '').toLowerCase();
        
        on = '';
        side = '';
        depth = '';
        
        if (pin) {
            // Читаем из pin.on (прямое поле после импорта) - сохраняет знак +/-
            if (pin.on !== undefined && pin.on !== null) on = String(pin.on);
            
            rawOrMeasure = pin.rawMeasure || pin.measure;
            if (rawOrMeasure) {
                // ON = up в системе (если нет pin.on)
                if (!on && rawOrMeasure.up !== undefined && rawOrMeasure.up !== null) {
                    on = String(rawOrMeasure.up);
                }
                // Также проверяем rawMeasure.on для знака +/-
                if (rawOrMeasure.on !== undefined && rawOrMeasure.on !== null && /[+-]/.test(String(rawOrMeasure.on))) {
                    on = String(rawOrMeasure.on);
                }
                if (!side && rawOrMeasure.side !== undefined && rawOrMeasure.side !== null) {
                    sideNum = parseFloat(rawOrMeasure.side);
                    side = (!isNaN(sideNum) && sideNum === 0) ? 'C' : String(rawOrMeasure.side);
                }
                if (!depth && rawOrMeasure.depth !== undefined && rawOrMeasure.depth !== null) {
                    depth = String(rawOrMeasure.depth);
                }
            }
        }
        
        html += '<tr>';
        html += '<td class="hole-number">' + i + '</td>';
        html += '<td class="data-cell">' + escapeHtml(on || '—') + '</td>';
        html += '<td class="data-cell">' + escapeHtml(side || '—') + '</td>';
        html += '<td class="data-cell">' + escapeHtml(depth || '—') + '</td>';
        html += '<td class="zone-cell"><span class="zone-badge ' + escapeHtml(zoneClass) + '">' + zoneLabel + '</span></td>';
        html += '</tr>';
    }
    html += '</tbody></table></div>';

    html += '</div>';
    container.innerHTML = html;
}

function pinAdminInit() {
    var root = pinAdminGet('pin-pos-editor');
    if (!root) return;
    if (pinAdminDraft) {
        renderPinPositionsAdmin();
        return;
    }
    renderPinPositionsAdmin();
    if (typeof db === 'undefined' || !db) return;
    if (typeof bindRealtimeValue !== 'function') return;
    if (pinAdminSavingObserved) return;
    pinAdminSavingObserved = true;
    // Пока админ не начал править — показываем сохранённое значение. Черновик
    // после первой правки не перезаписываем: иначе живое обновление из базы
    // стирало бы введённое.
    bindRealtimeValue('pin-positions-admin', db.ref(PIN_POSITIONS_PATH), function (snapshot) {
        var value = snapshot && typeof snapshot.val === 'function' ? snapshot.val() : null;
        if (pinAdminDirty || pinAdminSaving) return;
        pinAdminDraft = pinAdminDraftFrom(value);
        renderPinPositionsAdmin();
    });
}

if (typeof window !== 'undefined') {
    window.pinAdminInit = pinAdminInit;
    window.renderPinPositionsAdmin = renderPinPositionsAdmin;
    window.pinAdminSetEnabled = pinAdminSetEnabled;
    window.pinAdminSetNote = pinAdminSetNote;
    window.pinAdminSelectHole = pinAdminSelectHole;
    window.pinAdminSetZone = pinAdminSetZone;
    window.pinAdminSetHoleNote = pinAdminSetHoleNote;
    window.pinAdminSetMeasure = pinAdminSetMeasure;
    window.pinAdminSetSideLetter = pinAdminSetSideLetter;
    window.pinAdminDragStart = pinAdminDragStart;
    window.stopPinAdminDrag = stopPinAdminDrag;
    window.pinAdminSetPoint = pinAdminSetPoint;
    window.pinAdminClearPoint = pinAdminClearPoint;
    window.pinAdminPointKey = pinAdminPointKey;
    window.pinAdminSetFromCenter = pinAdminSetFromCenter;
    window.pinAdminRecompressImage = pinAdminRecompressImage;
    window.pinAdminClearMeasure = pinAdminClearMeasure;
    window.pinAdminImageChosen = pinAdminImageChosen;
    window.pinAdminClearImage = pinAdminClearImage;
    window.pinAdminPrepareImage = pinAdminPrepareImage;
    window.pinAdminResetAll = pinAdminResetAll;
    window.pinAdminSave = pinAdminSave;
    window.pinAdminDraftFrom = pinAdminDraftFrom;
    window.pinAdminDraftOrLoad = pinAdminDraftOrLoad;
    window.pinAdminActivePin = pinAdminActivePin;
    window.pinAdminSetDisplayMode = pinAdminSetDisplayMode;
    window.pinAdminMeasureFieldValues = pinAdminMeasureFieldValues;
    window.pinAdminPayload = pinAdminPayload;
}
