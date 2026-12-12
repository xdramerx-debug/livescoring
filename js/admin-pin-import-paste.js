// js/admin-pin-import-paste.js — импорт пин-позиций через вставку данных из консоли
//
// Когда автоматический парсинг Excel не работает, пользователь может:
// 1. Открыть консоль (F12)
// 2. Скопировать данные из логов [pin-import-excel]
// 3. Вставить их в специальное поле
// 4. Парсер разберёт их и заполнит пин-позиции

'use strict';

// Показать панель вставки данных
function pinImportPasteToggle() {
    var panel = document.getElementById('pin-import-paste-panel');
    if (!panel) {
        pinImportPasteCreatePanel();
        panel = document.getElementById('pin-import-paste-panel');
    }
    panel.hidden = !panel.hidden;
}

// Создать панель вставки
function pinImportPasteCreatePanel() {
    var editor = document.getElementById('pin-pos-editor');
    if (!editor) return;

    var panel = document.createElement('div');
    panel.id = 'pin-import-paste-panel';
    panel.className = 'pin-import-paste-panel';
    panel.hidden = true;

    panel.innerHTML = `
        <div class="pin-import-paste-header">
            <h3>📋 Вставка данных из консоли</h3>
            <p class="pin-import-paste-subtitle">Если автоматический импорт не работает, скопируйте данные из консоли (F12) и вставьте сюда</p>
        </div>

        <div class="pin-import-paste-instructions">
            <h4>Как использовать:</h4>
            <ol>
                <li>Откройте консоль браузера (F12 или Ctrl+Shift+I)</li>
                <li>Перейдите на вкладку "Console"</li>
                <li>Нажмите "📄 Импорт из Excel/PDF" и выберите файл</li>
                <li>Скопируйте строки которые начинаются с <code>[pin-import-excel] Row</code> или <code>[pin-import-excel] Pattern row</code></li>
                <li>Вставьте данные в поле ниже</li>
                <li>Нажмите "Применить"</li>
            </ol>
        </div>

        <div class="pin-import-paste-date">
            <label for="pin-import-paste-date">📅 Дата обновления:</label>
            <input type="text" id="pin-import-paste-date" class="form-input" placeholder="25-30.09.2026" value="25-30.09.2026">
        </div>

        <div class="pin-import-paste-textarea-container">
            <label for="pin-import-paste-textarea">Данные из консоли:</label>
            <textarea id="pin-import-paste-textarea" class="pin-import-paste-textarea" 
                      rows="15" placeholder="[pin-import-excel] Row 12 : [&quot;HOLE&quot;,&quot;ON&quot;,&quot;SIDE&quot;,&quot;Depth&quot;,&quot;HOLE&quot;,&quot;ON&quot;,&quot;SIDE&quot;,&quot;Depth&quot;]
[pin-import-excel] Row 13 : [1,10,&quot;8L&quot;,27,10,10,&quot;6L&quot;,27]
[pin-import-excel] Row 14 : [2,14,&quot;9L&quot;,20,11,11,&quot;7R&quot;,50]
..."></textarea>
        </div>

        <div class="pin-import-paste-actions">
            <button type="button" class="btn btn-g" data-act="pinImportPasteParse">
                <i class="fas fa-check"></i> Применить
            </button>
            <button type="button" class="btn btn-ol" data-act="pinImportPasteLoadExample">
                <i class="fas fa-file-import"></i> Загрузить пример
            </button>
            <button type="button" class="btn btn-ol" data-act="pinImportPasteClear">
                <i class="fas fa-eraser"></i> Очистить
            </button>
        </div>

        <div id="pin-import-paste-status" class="pin-import-paste-status"></div>
        <div id="pin-import-paste-preview" class="pin-import-paste-preview" hidden></div>
    `;

    var applySection = editor.querySelector('.sev-apply');
    if (applySection) {
        applySection.parentNode.insertBefore(panel, applySection);
    } else {
        editor.appendChild(panel);
    }
}

// Парсинг вставленных данных
function pinImportPasteParse() {
    var textarea = document.getElementById('pin-import-paste-textarea');
    var dateInput = document.getElementById('pin-import-paste-date');
    var statusEl = document.getElementById('pin-import-paste-status');
    var previewEl = document.getElementById('pin-import-paste-preview');

    if (!textarea) return;

    var text = textarea.value.trim();
    if (!text) {
        pinImportPasteShowStatus('Введите данные из консоли', 'error');
        return;
    }

    // Парсим текст
    var parsed = pinImportPasteParseText(text);
    if (!parsed || Object.keys(parsed.holes).length === 0) {
        pinImportPasteShowStatus('Не удалось распарсить данные. Проверьте формат.', 'error');
        return;
    }

    // Используем дату из поля
    var date = dateInput ? dateInput.value.trim() : '';
    if (date) {
        parsed.date = date;
    }

    // Применяем к черновику
    var count = pinImportPasteApplyToDraft(parsed);
    if (count > 0) {
        pinImportPasteShowStatus('✅ Импортировано ' + count + ' лунок' + (parsed.date ? ', дата: ' + parsed.date : ''), 'success');
        pinImportPasteShowPreview(parsed);

        if (typeof window.renderPinPositionsAdmin === 'function') {
            window.renderPinPositionsAdmin();
        }
    } else {
        pinImportPasteShowStatus('Не удалось применить данные', 'error');
    }
}

// Парсинг текста из консоли Chrome DevTools
// Формат: [pin-import-excel] Pattern row N : (2) ['6L\n10\n10\n27\n8L\n10\n1', 27]
function pinImportPasteParseText(text) {
    var lines = text.split('\n').map(function(l) { return l.trim(); }).filter(Boolean);
    var holes = {};
    var dateFound = null;

    // Ищем дату
    var datePatterns = [
        /(\d{1,2}[-–]\d{1,2}\.\d{2}\.\d{4})/,
        /(\d{1,2}[-–]\d{1,2}\.\d{2}\.\d{2})/,
        /(\d{2}\.\d{2}\.\d{4})/,
        /(\d{2}\.\d{2}\.\d{2})/
    ];
    for (var i = 0; i < datePatterns.length; i++) {
        var match = text.match(datePatterns[i]);
        if (match) { dateFound = match[1]; break; }
    }

    // Парсим каждую строку консоли Chrome
    lines.forEach(function(line) {
        // Ищем паттерн: [pin-import-excel] Pattern row N : (2) ['...', 27]
        // или: [pin-import-excel] Row N : [1,10,"8L",27,...]
        var match = line.match(/\[pin-import-excel\]\s+(?:Pattern row|Row)\s+\d+\s*:\s*(?:\(\d+\)\s*)?(\[.*?\])\s*$/);
        if (!match) return;

        var arrayStr = match[1];

        // Конвертируем Python-style в JSON:
        // Одинарные кавычки → двойные, убираем \n внутри строк
        arrayStr = arrayStr
            .replace(/'/g, '"')           // ' → "
            .replace(/\\n/g, '\\n');      // оставляем \n как есть

        // Парсим JSON
        var rowData;
        try {
            rowData = JSON.parse(arrayStr);
        } catch (e) {
            console.warn('[pin-import-paste] JSON parse failed:', arrayStr, e);
            return;
        }

        if (!Array.isArray(rowData)) return;

        console.log('[pin-import-paste] Parsed row:', rowData);

        // Формат 1: стандартный [HOLE, ON, SIDE, Depth, HOLE, ON, SIDE, Depth]
        // Формат 2: склеенный ['6L\n10\n10\n27\n8L\n10\n1', 27]
        
        if (rowData.length === 2 && typeof rowData[0] === 'string' && rowData[0].indexOf('\n') !== -1) {
            // Склеенный формат: разбиваем по \n и разворачиваем
            var parts = rowData[0].split('\n');
            parts.push(String(rowData[1])); // добавляем extraCell
            parts.reverse(); // разворачиваем: было Depth...HOLE, стало HOLE...Depth
            
            console.log('[pin-import-paste] Split & reversed:', parts);

            // parts теперь: [HOLE1, ON1, SIDE1, Depth1, HOLE2, ON2, SIDE2, Depth2]
            if (parts.length >= 8) {
                // Первая половина (лунки 1-9)
                pinImportPasteProcessRow(parts, 0, holes);
                // Вторая половина (лунки 10-18)
                pinImportPasteProcessRow(parts, 4, holes);
            }
        } else if (rowData.length >= 8) {
            // Стандартный формат 8 колонок
            pinImportPasteProcessRow(rowData, 0, holes);
            pinImportPasteProcessRow(rowData, 4, holes);
        } else if (rowData.length >= 4) {
            // Одна половина (4 колонки)
            pinImportPasteProcessRow(rowData, 0, holes);
        }
    });

    if (Object.keys(holes).length === 0) {
        return null;
    }

    return { holes: holes, date: dateFound };
}

// Обработать одну половину строки (4 значения)
function pinImportPasteProcessRow(rowData, offset, holes) {
    if (rowData.length < offset + 4) return;

    var holeNum = parseInt(rowData[offset], 10);
    if (isNaN(holeNum) || holeNum < 1 || holeNum > 18) return;

    var depth = parseFloat(rowData[offset + 3]);
    if (isNaN(depth) || depth < 15 || depth > 60) return;

    var sideData = pinImportPasteParseSide(rowData[offset + 2]);
    if (!sideData) return;

    if (!holes[holeNum]) {
        holes[holeNum] = {
            side: sideData.side,
            sideLetter: sideData.letter,
            depth: depth,
            on: String(rowData[offset + 1] || '')
        };
        console.log('[pin-import-paste] Added hole', holeNum, ':', holes[holeNum]);
    }
}

// Парсинг SIDE значения
function pinImportPasteParseSide(sideVal) {
    if (sideVal === null || sideVal === undefined) return null;

    var sideStr = String(sideVal).trim().toUpperCase()
        .replace(/\s+/g, '')
        .replace(/С/g, 'C')
        .replace(/Ц/g, 'C');

    if (!sideStr || sideStr === 'C' || sideStr === 'CENTER') {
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
        num = parseInt(match[2], 10);
        letter = match[1];
        if (num >= 0 && num <= 30) {
            return { side: letter === 'L' ? -num : num, letter: letter };
        }
    }

    num = parseInt(sideStr, 10);
    if (!isNaN(num) && num >= 0 && num <= 30) {
        return { side: num, letter: '' };
    }

    return null;
}

// Применение к черновику
function pinImportPasteApplyToDraft(parsed) {
    if (!parsed || !parsed.holes) return false;

    if (typeof window.pinAdminDraftOrLoad !== 'function') {
        pinImportPasteShowStatus('Редактор пин-позиций не загружен', 'error');
        return false;
    }

    var draft = window.pinAdminDraftOrLoad();
    if (!draft) return false;

    var appliedCount = 0;

    Object.keys(parsed.holes).forEach(function(holeNum) {
        var data = parsed.holes[holeNum];
        var hole = parseInt(holeNum, 10);
        var zone = pinImportPasteDetermineZone(data.side, data.depth);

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
        var timestamp = pinImportPasteParseDate(parsed.date);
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
function pinImportPasteDetermineZone(side, depth) {
    var absSide = Math.abs(side);
    var sideZone = 'c';
    if (side < -1.5) sideZone = 'l';
    else if (side > 1.5) sideZone = 'r';

    var depthZone = 'm';
    if (absSide >= 6) depthZone = 'b';

    return depthZone + sideZone;
}

// Парсинг даты
function pinImportPasteParseDate(dateStr) {
    if (!dateStr) return null;
    var cleanDate = dateStr.replace(/^(\d{1,2})[-–]\d{1,2}\./, '$1.');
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
function pinImportPasteShowStatus(message, kind) {
    var el = document.getElementById('pin-import-paste-status');
    if (el) {
        el.textContent = message || '';
        el.className = 'pin-import-paste-status is-' + (kind || '');
    }
}

// Показать превью
function pinImportPasteShowPreview(parsed) {
    var preview = document.getElementById('pin-import-paste-preview');
    if (!preview) return;

    var html = '<h4>📊 Импортированные данные:</h4>';
    html += '<table class="pin-import-paste-table">';
    html += '<tr><th>Лунка</th><th>ON</th><th>SIDE</th><th>DEPTH</th><th>Зона</th></tr>';

    var holes = parsed.holes;
    var holeNums = Object.keys(holes).map(Number).sort(function(a, b) { return a - b; });

    holeNums.forEach(function(num) {
        var data = holes[num];
        var zone = pinImportPasteDetermineZone(data.side, data.depth);
        var zoneLabel = typeof PIN_ZONE_META !== 'undefined' && PIN_ZONE_META[zone]
            ? PIN_ZONE_META[zone].ru
            : zone;
        html += '<tr>';
        html += '<td><strong>' + num + '</strong></td>';
        html += '<td>' + escapeHtml(data.on || '-') + '</td>';
        html += '<td>' + escapeHtml(Math.abs(data.side).toFixed(1) + ' ' + (data.sideLetter || 'C')) + '</td>';
        html += '<td>' + escapeHtml(data.depth) + '</td>';
        html += '<td><span class="zone-badge">' + zoneLabel + '</span></td>';
        html += '</tr>';
    });

    html += '</table>';

    if (parsed.date) {
        html += '<p class="pin-import-paste-date-info">📅 Дата обновления: <strong>' + parsed.date + '</strong></p>';
    }

    preview.innerHTML = html;
    preview.hidden = false;
}

// Загрузить пример
function pinImportPasteLoadExample() {
    var textarea = document.getElementById('pin-import-paste-textarea');
    if (textarea) {
        textarea.value = `[pin-import-excel] Row 12 : ["HOLE","ON","SIDE","Depth","HOLE","ON","SIDE","Depth"]
[pin-import-excel] Row 13 : [1,10,"8L",27,10,10,"6L",27]
[pin-import-excel] Row 14 : [2,14,"9L",20,11,11,"7R",50]
[pin-import-excel] Row 15 : [3,8,"12R",24,12,11,"10L",34]
[pin-import-excel] Row 16 : [4,"4-","7L",27,13,"7+","8R",29]
[pin-import-excel] Row 17 : [5,21,"12L",30,14,7,"C",29]
[pin-import-excel] Row 18 : [6,12,"10L",24,15,6,"8R",31]
[pin-import-excel] Row 19 : [7,18,"7L",29,16,11,"C",25]
[pin-import-excel] Row 20 : [8,"6+","C",33,17,"1+","C",35]
[pin-import-excel] Row 21 : [9,18,"8R",45,18,10,"11L",24]`;
    }
    pinImportPasteShowStatus('Пример загружен. Нажмите "Применить"', 'info');
}

// Очистить
function pinImportPasteClear() {
    var textarea = document.getElementById('pin-import-paste-textarea');
    var dateInput = document.getElementById('pin-import-paste-date');
    var preview = document.getElementById('pin-import-paste-preview');

    if (textarea) textarea.value = '';
    if (dateInput) dateInput.value = '';
    if (preview) preview.hidden = true;

    pinImportPasteShowStatus('', '');
}

// Инициализация
function pinImportPasteInit() {
    var editor = document.getElementById('pin-pos-editor');
    if (!editor) return;

    var applySection = editor.querySelector('.sev-apply');
    if (!applySection) return;

    var importGroup = editor.querySelector('.pin-import-buttons');
    if (!importGroup) {
        importGroup = document.createElement('div');
        importGroup.className = 'pin-import-buttons';
        importGroup.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;';
        var saveBtn = document.getElementById('pin-pos-save');
        if (saveBtn) {
            applySection.insertBefore(importGroup, saveBtn);
        } else {
            applySection.insertBefore(importGroup, applySection.firstChild);
        }
    }

    var pasteBtn = document.createElement('button');
    pasteBtn.type = 'button';
    pasteBtn.className = 'btn btn-ol';
    pasteBtn.id = 'pin-import-paste-btn';
    pasteBtn.innerHTML = '<i class="fas fa-paste" aria-hidden="true"></i> <span>Вставить из консоли</span>';
    pasteBtn.onclick = pinImportPasteToggle;

    importGroup.appendChild(pasteBtn);
    pinImportPasteCreatePanel();
}

// Экспорт
if (typeof window !== 'undefined') {
    window.pinImportPasteInit = pinImportPasteInit;
    window.pinImportPasteToggle = pinImportPasteToggle;
    window.pinImportPasteParse = pinImportPasteParse;
    window.pinImportPasteLoadExample = pinImportPasteLoadExample;
    window.pinImportPasteClear = pinImportPasteClear;
}

// Автоинициализация
if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', pinImportPasteInit);
    } else {
        setTimeout(pinImportPasteInit, 500);
    }
}
