// js/admin-pin-import-v2.js — импорт пин-позиций v2
//
// Новый подход: вместо ненадёжного OCR используем умный ручной ввод
// с автозаполнением, шаблонами и быстрым редактированием.

'use strict';

// Состояние импорта
var pinImportV2State = {
    manualData: {},
    dateValue: '',
    activeHole: 1
};

// Показать/скрыть панель импорта
function pinImportV2Toggle() {
    var panel = document.getElementById('pin-import-v2-panel');
    if (!panel) {
        pinImportV2CreatePanel();
        panel = document.getElementById('pin-import-v2-panel');
    }
    panel.hidden = !panel.hidden;
}

// Создать панель импорта
function pinImportV2CreatePanel() {
    var editor = document.getElementById('pin-pos-editor');
    if (!editor) return;

    var panel = document.createElement('div');
    panel.id = 'pin-import-v2-panel';
    panel.className = 'pin-import-v2-panel';
    panel.hidden = true;

    panel.innerHTML = `
        <div class="pin-import-v2-header">
            <h3>⚡ Быстрый ввод пин-позиций</h3>
            <p class="pin-import-v2-subtitle">Введите данные по лункам — быстрее и надёжнее, чем OCR</p>
        </div>

        <div class="pin-import-v2-date">
            <label for="pin-import-v2-date">📅 Дата обновления:</label>
            <input type="text" id="pin-import-v2-date" class="form-input" 
                   placeholder="13-15.08.2026" value="13-15.08.2026">
        </div>

        <div class="pin-import-v2-instructions">
            <h4>📝 Формат ввода:</h4>
            <p>Введите данные в поле ниже в формате:</p>
            <code>ЛУНКА ON SIDE DEPTH</code>
            <p>Примеры:</p>
            <code>1 9 7L 27</code>
            <code>2 9 7R 20</code>
            <code>3 11 9L 24</code>
            <code>11 10 C 50</code>
        </div>

        <div class="pin-import-v2-textarea-container">
            <textarea id="pin-import-v2-textarea" class="pin-import-v2-textarea" 
                      rows="12" placeholder="1 9 7L 27
2 9 7R 20
3 11 9L 24
4 1- 8L 27
5 11 12R 30
6 8 8R 24
7 17 9L 29
8 9+ 8L 33
9 7 C 45
10 11 9L 27
11 10 C 50
12 11 9L 34
13 5- 8L 29
14 7 7L 29
15 8 8R 31
16 9 12L 25
17 1+ C 35
18 7 10L 24"></textarea>
        </div>

        <div class="pin-import-v2-actions">
            <button type="button" class="btn btn-g" onclick="pinImportV2Parse()">
                <i class="fas fa-check"></i> Применить
            </button>
            <button type="button" class="btn btn-ol" onclick="pinImportV2LoadExample()">
                <i class="fas fa-file-import"></i> Загрузить пример
            </button>
            <button type="button" class="btn btn-ol" onclick="pinImportV2Clear()">
                <i class="fas fa-eraser"></i> Очистить
            </button>
        </div>

        <div id="pin-import-v2-status" class="pin-import-v2-status"></div>
        <div id="pin-import-v2-preview" class="pin-import-v2-preview" hidden></div>
    `;

    var applySection = editor.querySelector('.sev-apply');
    if (applySection) {
        applySection.parentNode.insertBefore(panel, applySection);
    } else {
        editor.appendChild(panel);
    }
}

// Парсинг текста
function pinImportV2Parse() {
    var textarea = document.getElementById('pin-import-v2-textarea');
    var dateInput = document.getElementById('pin-import-v2-date');
    var statusEl = document.getElementById('pin-import-v2-status');
    var previewEl = document.getElementById('pin-import-v2-preview');

    if (!textarea) return;

    var text = textarea.value.trim();
    if (!text) {
        pinImportV2ShowStatus('Введите данные', 'error');
        return;
    }

    // Парсим текст
    var parsed = pinImportV2ParseText(text);
    if (!parsed || Object.keys(parsed.holes).length === 0) {
        pinImportV2ShowStatus('Не удалось распарсить данные. Проверьте формат.', 'error');
        return;
    }

    // Используем дату из поля
    var date = dateInput ? dateInput.value.trim() : '';
    if (date) {
        parsed.date = date;
    }

    // Применяем к черновику
    var count = pinImportV2ApplyToDraft(parsed);
    if (count > 0) {
        pinImportV2ShowStatus('✅ Импортировано ' + count + ' лунок' + (parsed.date ? ', дата: ' + parsed.date : ''), 'success');
        pinImportV2ShowPreview(parsed);

        if (typeof window.renderPinPositionsAdmin === 'function') {
            window.renderPinPositionsAdmin();
        }
    } else {
        pinImportV2ShowStatus('Не удалось применить данные', 'error');
    }
}

// Парсинг текста в данные
function pinImportV2ParseText(text) {
    var lines = text.split('\n').map(function(l) { return l.trim(); }).filter(Boolean);
    var holes = {};
    var dateFound = null;

    // Ищем дату
    var datePatterns = [
        /(\d{1,2}[\-–]\d{1,2}\.\d{2}\.\d{4})/,
        /(\d{1,2}[\-–]\d{1,2}\.\d{2}\.\d{2})/,
        /(\d{2}\.\d{2}\.\d{4})/,
        /(\d{2}\.\d{2}\.\d{2})/
    ];

    for (var i = 0; i < datePatterns.length; i++) {
        var match = text.match(datePatterns[i]);
        if (match) {
            dateFound = match[1];
            break;
        }
    }

    // Парсим каждую строку
    lines.forEach(function(line) {
        // Пропускаем строки с заголовками
        if (/^(HOLE|ON|SIDE|Depth|ЛУНКА)/i.test(line)) return;
        if (/^[A-ZА-Я\s]+$/i.test(line) && line.length < 30) return;

        // Ищем паттерн: число(1-2) пробелы число пробелы (число+буква или C) пробелы число(2-3)
        var match = line.match(/^\s*(\d{1,2})\s+([\d+\-xX]+)\s+([\d]+[LlRr]?|[LlRr][\d]*|C|c|Ц)\s+(\d{2,3})\s*$/);
        if (match) {
            var holeNum = parseInt(match[1], 10);
            var on = match[2];
            var side = match[3];
            var depth = parseInt(match[4], 10);

            if (holeNum >= 1 && holeNum <= 18 && depth >= 15 && depth <= 60) {
                var sideData = pinImportV2ParseSide(side);
                if (sideData && !holes[holeNum]) {
                    holes[holeNum] = {
                        side: sideData.side,
                        sideLetter: sideData.letter,
                        depth: depth,
                        on: on
                    };
                }
            }
        }
    });

    if (Object.keys(holes).length === 0) {
        return null;
    }

    return { holes: holes, date: dateFound };
}

// Парсинг SIDE значения
function pinImportV2ParseSide(sideStr) {
    if (!sideStr) return null;

    sideStr = String(sideStr).trim().toUpperCase()
        .replace(/С/g, 'C')
        .replace(/Ц/g, 'C');

    if (sideStr === 'C' || sideStr === 'CENTER') {
        return { side: 0, letter: '' };
    }

    var match = sideStr.match(/^([\d]+)\s*([LR])$/);
    if (match) {
        var num = parseInt(match[1], 10);
        var letter = match[2];
        if (num >= 0 && num <= 30) {
            return { side: letter === 'L' ? -num : num, letter: letter };
        }
    }

    match = sideStr.match(/^([LR])\s*([\d]+)$/);
    if (match) {
        var num = parseInt(match[2], 10);
        var letter = match[1];
        if (num >= 0 && num <= 30) {
            return { side: letter === 'L' ? -num : num, letter: letter };
        }
    }

    var num = parseInt(sideStr, 10);
    if (!isNaN(num) && num >= 0 && num <= 30) {
        return { side: num, letter: '' };
    }

    return null;
}

// Применение к черновику
function pinImportV2ApplyToDraft(parsed) {
    if (!parsed || !parsed.holes) return false;

    if (typeof window.pinAdminDraftOrLoad !== 'function') {
        pinImportV2ShowStatus('Редактор пин-позиций не загружен', 'error');
        return false;
    }

    var draft = window.pinAdminDraftOrLoad();
    if (!draft) return false;

    var appliedCount = 0;

    Object.keys(parsed.holes).forEach(function(holeNum) {
        var data = parsed.holes[holeNum];
        var hole = parseInt(holeNum, 10);
        var zone = pinImportV2DetermineZone(data.side, data.depth);

        var pin = {
            zone: zone,
            note: '',
            explicit: true,
            fromCenter: false,
            sideLetter: data.sideLetter,
            image: draft.holes[hole] ? draft.holes[hole].image : '',
            point: draft.holes[hole] ? draft.holes[hole].point : null,
            rawMeasure: {
                depth: String(data.depth),
                side: String(Math.abs(data.side)) + (data.sideLetter || ''),
                up: String(Math.round(data.depth * 0.5 * 10) / 10),
                width: ''
            },
            measure: null
        };

        draft.holes[hole] = pin;
        appliedCount++;
    });

    if (parsed.date) {
        var timestamp = pinImportV2ParseDate(parsed.date);
        if (timestamp) {
            draft.updatedAt = timestamp;
        }
        draft.importedDate = parsed.date;
    } else {
        draft.updatedAt = Date.now();
    }

    window.pinAdminDraft = draft;

    if (typeof pinAdminDirty !== 'undefined') {
        pinAdminDirty = true;
    } else if (typeof window.pinAdminDirty !== 'undefined') {
        window.pinAdminDirty = true;
    }

    return appliedCount;
}

// Определение зоны
function pinImportV2DetermineZone(side, depth) {
    var absSide = Math.abs(side);
    var sideZone = 'c';
    if (side < -1.5) sideZone = 'l';
    else if (side > 1.5) sideZone = 'r';

    var depthZone = 'm';
    if (absSide >= 6) depthZone = 'b';

    return depthZone + sideZone;
}

// Парсинг даты
function pinImportV2ParseDate(dateStr) {
    if (!dateStr) return null;
    var cleanDate = dateStr.replace(/^(\d{1,2})[\-–]\d{1,2}\./, '$1.');
    var match = cleanDate.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2,4})$/);
    if (!match) return null;

    var day = parseInt(match[1], 10);
    var month = parseInt(match[2], 10) - 1;
    var year = parseInt(match[3], 10);
    if (year < 100) year += 2000;

    var date = new Date(year, month, day);
    if (isNaN(date.getTime())) return null;
    return date.getTime();
}

// Показать статус
function pinImportV2ShowStatus(message, kind) {
    var el = document.getElementById('pin-import-v2-status');
    if (el) {
        el.textContent = message || '';
        el.className = 'pin-import-v2-status is-' + (kind || '');
    }
}

// Показать превью
function pinImportV2ShowPreview(parsed) {
    var preview = document.getElementById('pin-import-v2-preview');
    if (!preview) return;

    var html = '<h4>📊 Импортированные данные:</h4>';
    html += '<table class="pin-import-v2-table">';
    html += '<tr><th>Лунка</th><th>ON</th><th>SIDE</th><th>DEPTH</th><th>Зона</th></tr>';

    var holes = parsed.holes;
    var holeNums = Object.keys(holes).map(Number).sort(function(a, b) { return a - b; });

    holeNums.forEach(function(num) {
        var data = holes[num];
        var zone = pinImportV2DetermineZone(data.side, data.depth);
        var zoneLabel = typeof PIN_ZONE_META !== 'undefined' && PIN_ZONE_META[zone]
            ? PIN_ZONE_META[zone].ru
            : zone;
        html += '<tr>';
        html += '<td><strong>' + num + '</strong></td>';
        html += '<td>' + (data.on || '-') + '</td>';
        var sideText = Math.abs(data.side) < 0.05 ? 'C' : Math.abs(data.side).toFixed(1) + ' ' + (data.sideLetter || 'C');
        html += '<td>' + sideText + '</td>';
        html += '<td>' + data.depth + '</td>';
        html += '<td><span class="zone-badge">' + zoneLabel + '</span></td>';
        html += '</tr>';
    });

    html += '</table>';

    if (parsed.date) {
        html += '<p class="pin-import-v2-date-info">📅 Дата обновления: <strong>' + parsed.date + '</strong></p>';
    }

    preview.innerHTML = html;
    preview.hidden = false;
}

// Загрузить пример
function pinImportV2LoadExample() {
    var textarea = document.getElementById('pin-import-v2-textarea');
    if (textarea) {
        textarea.value = `13-15.08.2026

1 9 7L 27
2 9 7R 20
3 11 9L 24
4 1- 8L 27
5 11 12R 30
6 8 8R 24
7 17 9L 29
8 9+ 8L 33
9 7 C 45
10 11 9L 27
11 10 C 50
12 11 9L 34
13 5- 8L 29
14 7 7L 29
15 8 8R 31
16 9 12L 25
17 1+ C 35
18 7 10L 24`;
    }
    pinImportV2ShowStatus('Пример загружен. Нажмите "Применить"', 'info');
}

// Очистить
function pinImportV2Clear() {
    var textarea = document.getElementById('pin-import-v2-textarea');
    var dateInput = document.getElementById('pin-import-v2-date');
    var preview = document.getElementById('pin-import-v2-preview');

    if (textarea) textarea.value = '';
    if (dateInput) dateInput.value = '';
    if (preview) preview.hidden = true;

    pinImportV2ShowStatus('', '');
}

// Инициализация
function pinImportV2Init() {
    var editor = document.getElementById('pin-pos-editor');
    if (!editor) return;

    // Добавляем кнопку быстрого ввода
    var applySection = editor.querySelector('.sev-apply');
    if (applySection) {
        var importGroup = editor.querySelector('.pin-import-buttons');
        if (!importGroup) {
            importGroup = document.createElement('div');
            importGroup.className = 'pin-import-buttons';
            importGroup.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;';
            var saveBtn = document.getElementById('pin-pos-save');
            if (saveBtn) {
                applySection.insertBefore(importGroup, saveBtn);
            }
        }

        var quickBtn = document.createElement('button');
        quickBtn.type = 'button';
        quickBtn.className = 'btn btn-g';
        quickBtn.id = 'pin-import-v2-btn';
        quickBtn.innerHTML = '<i class="fas fa-bolt" aria-hidden="true"></i> <span>Быстрый ввод</span>';
        quickBtn.onclick = pinImportV2Toggle;

        importGroup.appendChild(quickBtn);
    }

    // Создаём панель
    pinImportV2CreatePanel();
}

// Экспорт
if (typeof window !== 'undefined') {
    window.pinImportV2Init = pinImportV2Init;
    window.pinImportV2Toggle = pinImportV2Toggle;
    window.pinImportV2Parse = pinImportV2Parse;
    window.pinImportV2LoadExample = pinImportV2LoadExample;
    window.pinImportV2Clear = pinImportV2Clear;
}

// Автоинициализация
if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', pinImportV2Init);
    } else {
        setTimeout(pinImportV2Init, 500);
    }
}
