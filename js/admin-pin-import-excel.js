// js/admin-pin-import-excel.js — импорт пин-позиций из Excel и PDF
//
// Поддерживаемые форматы:
// - Excel (.xlsx, .xls) — через SheetJS
// - PDF (.pdf) — через PDF.js
//
// Формат таблицы:
// HOLE | ON | SIDE | Depth | HOLE | ON | SIDE | Depth
// 1    | 9  | 7L   | 27    | 10   | 11 | 9L   | 27
// ...
//
// Распознаёт только одну таблицу (первую найденную), игнорирует остальные
// если на листе несколько копий (обычно 4 для печати).

'use strict';

// CDN для библиотек
var SHEETJS_CDN = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
var PDFJS_CDN = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js';

// Состояние
var pinImportExcelState = {
    processing: false,
    progress: 0
};

// Загрузить SheetJS
function pinImportExcelLoadSheetJS() {
    return new Promise(function (resolve, reject) {
        if (typeof window.XLSX !== 'undefined') {
            resolve(window.XLSX);
            return;
        }
        var script = document.createElement('script');
        script.src = SHEETJS_CDN;
        script.onload = function () {
            if (typeof window.XLSX !== 'undefined') {
                resolve(window.XLSX);
            } else {
                reject(new Error('SheetJS не загрузился'));
            }
        };
        script.onerror = function () { reject(new Error('Не удалось загрузить SheetJS')); };
        document.head.appendChild(script);
    });
}

// Загрузить PDF.js
function pinImportExcelLoadPDFJS() {
    return new Promise(function (resolve, reject) {
        if (typeof window.pdfjsLib !== 'undefined') {
            resolve(window.pdfjsLib);
            return;
        }
        var script = document.createElement('script');
        script.src = PDFJS_CDN;
        script.onload = function () {
            if (typeof window.pdfjsLib !== 'undefined') {
                // Настроить worker
                window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';
                resolve(window.pdfjsLib);
            } else {
                reject(new Error('PDF.js не загрузился'));
            }
        };
        script.onerror = function () { reject(new Error('Не удалось загрузить PDF.js')); };
        document.head.appendChild(script);
    });
}

// Показать статус
function pinImportExcelStatus(message, kind) {
    var el = document.getElementById('pin-import-excel-status');
    if (el) {
        el.textContent = message || '';
        el.className = 'pin-import-excel-status' + (kind ? ' is-' + kind : '');
    }
    var progress = document.getElementById('pin-import-excel-progress');
    if (progress) {
        if (pinImportExcelState.progress > 0 && pinImportExcelState.progress < 100) {
            progress.style.width = pinImportExcelState.progress + '%';
            progress.hidden = false;
        } else {
            progress.hidden = true;
        }
    }
}

// Обработчик выбора файла
function pinImportExcelFileChosen(input) {
    var file = null;
    if (input && input.files && input.files.length) {
        file = input.files[0];
    }
    if (!file) return;

    var fileName = file.name.toLowerCase();

    if (fileName.endsWith('.xlsx') || fileName.endsWith('.xls')) {
        pinImportExcelProcessExcel(file);
    } else if (fileName.endsWith('.pdf')) {
        pinImportExcelProcessPDF(file);
    } else {
        pinImportExcelStatus('Поддерживаются только Excel (.xlsx, .xls) и PDF (.pdf)', 'error');
    }

    if (input) {
        try { input.value = ''; } catch (e) { /* не критично */ }
    }
}

// Обработка Excel файла
function pinImportExcelProcessExcel(file) {
    pinImportExcelState.processing = true;
    pinImportExcelState.progress = 0;
    pinImportExcelStatus('Читаем Excel файл...', 'info');

    pinImportExcelLoadSheetJS().then(function (XLSX) {
        pinImportExcelStatus('Парсим данные...', 'info');

        return new Promise(function (resolve, reject) {
            var reader = new FileReader();
            reader.onload = function (e) {
                try {
                    var data = new Uint8Array(e.target.result);
                    var workbook = XLSX.read(data, { type: 'array' });
                    resolve(workbook);
                } catch (err) {
                    reject(err);
                }
            };
            reader.onerror = function () { reject(new Error('Не удалось прочитать файл')); };
            reader.readAsArrayBuffer(file);
        });
    }).then(function (workbook) {
        // Выводим все листы для диагностики
        console.log('[pin-import-excel] Available sheets:', workbook.SheetNames);

        // Ищем именно Sheet1 (регистронезависимо)
        var sheetName = null;
        for (var i = 0; i < workbook.SheetNames.length; i++) {
            if (workbook.SheetNames[i].toLowerCase() === 'sheet1') {
                sheetName = workbook.SheetNames[i];
                break;
            }
        }
        // Если Sheet1 не найден — берём лист не "Диаграмма*" и не пустой
        if (!sheetName) {
            for (var i = 0; i < workbook.SheetNames.length; i++) {
                if (workbook.SheetNames[i].toLowerCase().indexOf('диаграмма') === -1 &&
                    workbook.SheetNames[i].toLowerCase().indexOf('chart') === -1) {
                    sheetName = workbook.SheetNames[i];
                    break;
                }
            }
        }
        // Иначе — последний лист
        if (!sheetName) {
            sheetName = workbook.SheetNames[workbook.SheetNames.length - 1];
        }
        
        var worksheet = workbook.Sheets[sheetName];

        console.log('[pin-import-excel] Using sheet:', sheetName);
        console.log('[pin-import-excel] Sheet range:', worksheet['!ref']);

        // Выводим ВСЕ ключи worksheet для полной диагностики
        var allKeys = Object.keys(worksheet).filter(function(k) { return k.charAt(0) !== '!'; });
        console.log('[pin-import-excel] Total cell keys:', allKeys.length);
        console.log('[pin-import-excel] First 50 keys:', allKeys.slice(0, 50));
        console.log('[pin-import-excel] All keys with values:');
        allKeys.forEach(function(key) {
            var val = worksheet[key].v;
            console.log('[pin-import-excel]   ', key, '=', val, '(type:', worksheet[key].t, ')');
        });
        
        // Выводим объединённые ячейки
        if (worksheet['!merges']) {
            console.log('[pin-import-excel] Merged cells:', worksheet['!merges']);
        }

        // Вспомогательная функция для чтения значения ячейки
        function getCell(cellRef) {
            var cell = worksheet[cellRef];
            if (!cell) return '';
            return cell.v !== undefined ? cell.v : '';
        }

        // Читаем данные по точным координатам
        var holes = {};
        var dateFound = null;

        console.log('[pin-import-excel] Reading cells by coordinates...');

        // Лунки 1-9: B13-B21 (hole), C13-C21 (on), D13-D21 (side), E13-E21 (depth)
        for (var i = 0; i < 9; i++) {
            var rowNum = 13 + i;
            var holeNum = i + 1;
            
            var hole = getCell('B' + rowNum);
            var on = getCell('C' + rowNum);
            var side = getCell('D' + rowNum);
            var depth = getCell('E' + rowNum);

            console.log('[pin-import-excel] Hole', holeNum, ':', hole, on, side, depth);

            if (hole || on || side || depth) {
                var sideData = pinImportExcelParseSide(String(side));
                if (sideData && depth !== '') {
                    holes[holeNum] = {
                        side: sideData.side,
                        sideLetter: sideData.letter,
                        depth: parseFloat(depth) || 0,
                        on: String(on)
                    };
                }
            }
        }

        // Лунки 10-18: F13-F21 (hole), G13-G21 (on), H13-H21 (side), I13-I21 (depth)
        for (var i = 0; i < 9; i++) {
            var rowNum = 13 + i;
            var holeNum = i + 10;
            
            var hole = getCell('F' + rowNum);
            var on = getCell('G' + rowNum);
            var side = getCell('H' + rowNum);
            var depth = getCell('I' + rowNum);

            console.log('[pin-import-excel] Hole', holeNum, ':', hole, on, side, depth);

            if (hole || on || side || depth) {
                var sideData = pinImportExcelParseSide(String(side));
                if (sideData && depth !== '') {
                    holes[holeNum] = {
                        side: sideData.side,
                        sideLetter: sideData.letter,
                        depth: parseFloat(depth) || 0,
                        on: String(on)
                    };
                }
            }
        }

        console.log('[pin-import-excel] Parsed holes:', Object.keys(holes).length);

        var parsed = { holes: holes, date: dateFound };

        if (Object.keys(holes).length === 0) {
            pinImportExcelStatus('Не удалось найти данные. Проверьте формат Excel файла.', 'error');
            return;
        }

        // Применяем
        var count = pinImportExcelApplyToDraft(parsed);
        if (count > 0) {
            pinImportExcelStatus('✅ Импортировано ' + count + ' лунок' + (parsed.date ? ', дата: ' + parsed.date : ''), 'success');
            pinImportExcelShowPreview(parsed);

            if (typeof window.renderPinPositionsAdmin === 'function') {
                window.renderPinPositionsAdmin();
            }
        } else {
            pinImportExcelStatus('Не удалось применить данные', 'error');
        }
    }).catch(function (error) {
        console.warn('[pin-import-excel] Excel processing failed', error);
        pinImportExcelStatus('Ошибка обработки Excel: ' + error.message, 'error');
    }).then(function () {
        pinImportExcelState.processing = false;
        pinImportExcelState.progress = 100;
    });
}

// Обработка PDF файла
function pinImportExcelProcessPDF(file) {
    pinImportExcelState.processing = true;
    pinImportExcelState.progress = 0;
    pinImportExcelStatus('Читаем PDF файл...', 'info');

    pinImportExcelLoadPDFJS().then(function (pdfjsLib) {
        pinImportExcelStatus('Извлекаем текст из PDF...', 'info');

        return file.arrayBuffer().then(function (buffer) {
            return pdfjsLib.getDocument({ data: buffer }).promise;
        });
    }).then(function (pdf) {
        // Извлекаем текст со всех страниц
        var textPromises = [];
        for (var i = 1; i <= pdf.numPages; i++) {
            textPromises.push(
                pdf.getPage(i).then(function (page) {
                    return page.getTextContent().then(function (textContent) {
                        return textContent.items.map(function (item) {
                            return {
                                text: item.str,
                                x: item.transform[4],
                                y: item.transform[5]
                            };
                        });
                    });
                })
            );
        }

        return Promise.all(textPromises);
    }).then(function (pages) {
        // Объединяем все элементы в один массив
        var allItems = [];
        pages.forEach(function (pageItems) {
            allItems = allItems.concat(pageItems);
        });

        // Парсим данные из позиций текста
        var parsed = pinImportExcelParsePDFItems(allItems);

        if (!parsed || Object.keys(parsed.holes).length === 0) {
            pinImportExcelStatus('Не удалось найти данные по лункам в PDF. Попробуйте Excel.', 'error');
            pinImportExcelShowManualInput();
            return;
        }

        // Применяем
        var count = pinImportExcelApplyToDraft(parsed);
        if (count > 0) {
            pinImportExcelStatus('✅ Импортировано ' + count + ' лунок' + (parsed.date ? ', дата: ' + parsed.date : ''), 'success');
            pinImportExcelShowPreview(parsed);

            if (typeof window.renderPinPositionsAdmin === 'function') {
                window.renderPinPositionsAdmin();
            }
        } else {
            pinImportExcelStatus('Не удалось применить данные', 'error');
        }
    }).catch(function (error) {
        console.warn('[pin-import-excel] PDF processing failed', error);
        pinImportExcelStatus('Ошибка обработки PDF: ' + error.message + '. Попробуйте Excel.', 'error');
    }).then(function () {
        pinImportExcelState.processing = false;
        pinImportExcelState.progress = 100;
    });
}

// Нормализация данных: разбивает склеенные ячейки по \n
// (бывает когда Excel файл имеет объединённые ячейки или специфичный формат)
function pinImportExcelNormalizeData(jsonData) {
    if (!jsonData || !Array.isArray(jsonData)) return jsonData;

    // Проверяем есть ли склеенные данные
    var hasNewlines = false;
    for (var i = 0; i < jsonData.length; i++) {
        var row = jsonData[i];
        if (!row || !Array.isArray(row)) continue;
        for (var j = 0; j < row.length; j++) {
            if (typeof row[j] === 'string' && row[j].indexOf('\n') !== -1) {
                hasNewlines = true;
                break;
            }
        }
        if (hasNewlines) break;
    }

    if (!hasNewlines) {
        console.log('[pin-import-excel] No newlines in data, returning as is');
        return jsonData;
    }

    console.log('[pin-import-excel] Found newlines, normalizing...');

    var result = [];

    for (var i = 0; i < jsonData.length; i++) {
        var row = jsonData[i];
        if (!row || !Array.isArray(row)) continue;

        // Ищем склеенную ячейку
        var mergedCell = null;
        var extraCell = null;

        for (var j = 0; j < row.length; j++) {
            if (typeof row[j] === 'string' && row[j].indexOf('\n') !== -1) {
                mergedCell = row[j];
                if (j + 1 < row.length && row[j + 1] !== null && row[j + 1] !== undefined && row[j + 1] !== '') {
                    extraCell = row[j + 1];
                }
                break;
            }
        }

        if (mergedCell) {
            // Разбиваем по \n
            var parts = mergedCell.split('\n');
            if (extraCell !== null) {
                parts.push(String(extraCell));
            }

            console.log('[pin-import-excel] Split parts:', parts);

            // Данные идут в обратном порядке: Depth, SIDE, ON, HOLE
            // Разворачиваем массив
            parts.reverse();
            console.log('[pin-import-excel] Reversed:', parts);

            // Теперь порядок: HOLE, ON, SIDE, Depth, HOLE, ON, SIDE, Depth
            // Берём по 8 элементов на строку
            for (var p = 0; p < parts.length; p += 8) {
                var chunk = parts.slice(p, p + 8);
                if (chunk.length >= 4) {
                    // Дополняем до 8 если нужно
                    while (chunk.length < 8) chunk.push('');
                    result.push(chunk);
                    console.log('[pin-import-excel] Created row:', chunk);
                }
            }
        } else {
            result.push(row);
        }
    }

    console.log('[pin-import-excel] Normalized from', jsonData.length, 'rows to', result.length, 'rows');
    return result;
}

// Парсинг данных из Excel (массив массивов)
// Берёт данные только из ПЕРВОЙ таблицы (первого блока), игнорирует остальные 3 копии
function pinImportExcelParseData(jsonData) {
    if (!jsonData || !Array.isArray(jsonData)) return null;

    var holes = {};
    var dateFound = null;

    console.log('[pin-import-excel] Starting parse, total rows:', jsonData.length);

    // ШАГ 0: Проверяем специфичный формат Excel с объединёнными ячейками
    // Формат: ['6L\n10\n10\n27\n8L\n10\n1', 27] — массив из 2 элементов
    var hasMergedFormat = false;
    for (var i = 0; i < jsonData.length; i++) {
        var row = jsonData[i];
        if (!row || !Array.isArray(row)) continue;
        // Проверяем что это массив из 2 элементов где первый содержит \n
        if (row.length === 2 && typeof row[0] === 'string' && row[0].indexOf('\n') !== -1) {
            hasMergedFormat = true;
            break;
        }
    }

    if (hasMergedFormat) {
        console.log('[pin-import-excel] Detected merged cells format, parsing...');
        return pinImportExcelParseMergedFormat(jsonData);
    }

    // Отладка: выводим структуру данных в консоль
    for (var i = 0; i < Math.min(25, jsonData.length); i++) {
        console.log('[pin-import-excel] Row', i, ':', JSON.stringify(jsonData[i]));
    }

    // ШАГ 1: Ищем дату в первых строках (до таблицы)
    for (var i = 0; i < Math.min(20, jsonData.length); i++) {
        var row = jsonData[i];
        if (!row || !Array.isArray(row)) continue;
        var rowText = row.join(' ');
        var dateMatch = rowText.match(/(\d{1,2}[\-–]\d{1,2}\.\d{2}\.\d{4})/);
        if (dateMatch) {
            dateFound = dateMatch[1];
            console.log('[pin-import-excel] Found date:', dateFound);
            break;
        }
    }

    // ШАГ 2: Находим ПЕРВУЮ строку заголовка таблицы (содержит "HOLE")
    var headerRowIdx = -1;
    for (var i = 0; i < jsonData.length; i++) {
        var row = jsonData[i];
        if (!row || !Array.isArray(row)) continue;

        for (var j = 0; j < row.length; j++) {
            var cell = String(row[j] || '').toUpperCase().trim();
            if (cell === 'HOLE' || cell === 'ЛУНКА') {
                headerRowIdx = i;
                console.log('[pin-import-excel] Found header at row', i, ':', row);
                break;
            }
        }
        if (headerRowIdx !== -1) break; // Нашли первый заголовок — стоп
    }

    if (headerRowIdx === -1) {
        // Не нашли заголовок — пробуем искать по паттерну данных
        console.log('[pin-import-excel] Header not found, using pattern-based parsing');
        return pinImportExcelParseByPattern(jsonData, dateFound);
    }

    // ШАГ 3: Читаем данные после первого заголовка
    // Берём ровно 9 строк данных (лунки 1-9 в первой половине, 10-18 во второй)
    // Пропускаем пустые строки, останавливаемся при втором заголовке "HOLE"
    var dataRowsFound = 0;
    var k = headerRowIdx + 1;

    console.log('[pin-import-excel] Starting data parse from row', k);

    while (k < jsonData.length && dataRowsFound < 9) {
        var dataRow = jsonData[k];

        console.log('[pin-import-excel] Processing row', k, ':', JSON.stringify(dataRow));

        // Пропускаем пустые строки
        if (!dataRow || !Array.isArray(dataRow) || dataRow.length === 0) {
            console.log('[pin-import-excel] Skipping empty row', k);
            k++;
            continue;
        }

        // Проверяем что все ячейки не пустые (настоящая строка данных)
        var hasData = false;
        for (var j = 0; j < dataRow.length; j++) {
            if (dataRow[j] !== null && dataRow[j] !== undefined && dataRow[j] !== '') {
                hasData = true;
                break;
            }
        }
        if (!hasData) {
            console.log('[pin-import-excel] Skipping row with no data', k);
            k++;
            continue;
        }

        // Проверяем что это не второй заголовок (начало следующей таблицы)
        var isFirstCellHole = false;
        for (var j = 0; j < dataRow.length; j++) {
            var cell = String(dataRow[j] || '').toUpperCase().trim();
            if (cell === 'HOLE' || cell === 'ЛУНКА') {
                isFirstCellHole = true;
                break;
            }
        }
        if (isFirstCellHole) {
            console.log('[pin-import-excel] Found second header at row', k, '- stopping');
            break; // Начало следующей таблицы — стоп
        }

        // Проверяем что первая ячейка — номер лунки (1-9)
        // Может быть числом 1 или строкой "1"
        var firstCell = dataRow[0];
        var holeNum = parseInt(firstCell, 10);

        console.log('[pin-import-excel] First cell:', firstCell, '-> holeNum:', holeNum);

        if (isNaN(holeNum) || holeNum < 1 || holeNum > 9) {
            console.log('[pin-import-excel] Skipping row - first cell is not hole number 1-9');
            k++;
            continue; // Не строка данных, пропускаем
        }

        // Парсим строку данных
        // Формат: HOLE | ON | SIDE | Depth | HOLE | ON | SIDE | Depth
        // Индексы:   0     1     2      3       4     5     6      7

        console.log('[pin-import-excel] Parsing row', k, 'for holes', holeNum, 'and', holeNum + 9);

        // Первая половина (лунки 1-9)
        var parsed1 = pinImportExcelParseRow(dataRow, 0);
        if (parsed1) {
            holes[parsed1.holeNum] = parsed1;
            console.log('[pin-import-excel] Parsed hole', parsed1.holeNum, ':', parsed1);
        }

        // Вторая половина (лунки 10-18) — если есть
        if (dataRow.length >= 8) {
            var parsed2 = pinImportExcelParseRow(dataRow, 4);
            if (parsed2) {
                holes[parsed2.holeNum] = parsed2;
                console.log('[pin-import-excel] Parsed hole', parsed2.holeNum, ':', parsed2);
            }
        }

        dataRowsFound++;
        k++;
    }

    console.log('[pin-import-excel] Total parsed holes:', Object.keys(holes).length);
    console.log('[pin-import-excel] All holes:', holes);

    if (Object.keys(holes).length === 0) {
        return null;
    }

    return { holes: holes, date: dateFound };
}

// Парсинг формата с объединёнными ячейками Excel
// Каждая строка содержит 2 лунки: HOLE1, ON1, SIDE1, Depth1, HOLE2, ON2, SIDE2, Depth2
function pinImportExcelParseMergedFormat(jsonData) {
    console.log('[pin-import-excel] Parsing merged cells format');
    var holes = {};
    var dateFound = null;

    // Ищем дату в первых строках
    for (var i = 0; i < Math.min(20, jsonData.length); i++) {
        var row = jsonData[i];
        if (!row || !Array.isArray(row)) continue;
        var rowText = row.join(' ');
        var dateMatch = rowText.match(/(\d{1,2}[\-–]\d{1,2}\.\d{2}\.\d{4})/);
        if (dateMatch) {
            dateFound = dateMatch[1];
            console.log('[pin-import-excel] Found date:', dateFound);
            break;
        }
    }

    // Обрабатываем каждую строку
    for (var i = 0; i < jsonData.length; i++) {
        var row = jsonData[i];
        if (!row || !Array.isArray(row)) continue;

        console.log('[pin-import-excel] Processing row', i, ':', row);

        // Собираем все значения из строки в плоский массив
        var rowValues = [];
        for (var j = 0; j < row.length; j++) {
            var cell = row[j];
            
            if (typeof cell === 'string') {
                // Если ячейка содержит \n — разбиваем
                if (cell.indexOf('\n') !== -1) {
                    var parts = cell.split('\n');
                    for (var k = 0; k < parts.length; k++) {
                        var val = parts[k].trim();
                        if (val !== '') {
                            rowValues.push(val);
                        }
                    }
                } else {
                    var val = cell.trim();
                    if (val !== '') {
                        rowValues.push(val);
                    }
                }
            } else if (cell !== null && cell !== undefined && cell !== '') {
                // Числовые значения
                rowValues.push(String(cell));
            }
        }

        console.log('[pin-import-excel] Row values:', rowValues);

        // Проверяем что в строке 8 значений (2 лунки по 4 значения)
        if (rowValues.length < 8) continue;

        // Берём первые 8 значений
        var values = rowValues.slice(0, 8);

        // Первая лунка: HOLE, ON, SIDE, Depth
        var hole1 = parseInt(values[0], 10);
        var on1 = values[1];
        var side1 = values[2];
        var depth1 = parseFloat(values[3]);

        // Вторая лунка: HOLE, ON, SIDE, Depth
        var hole2 = parseInt(values[4], 10);
        var on2 = values[5];
        var side2 = values[6];
        var depth2 = parseFloat(values[7]);

        console.log('[pin-import-excel] Parsed:', hole1, on1, side1, depth1, '|', hole2, on2, side2, depth2);

        // Добавляем первую лунку если валидна
        if (!isNaN(hole1) && hole1 >= 1 && hole1 <= 18 && !holes[hole1]) {
            var sideData1 = pinImportExcelParseSide(side1);
            if (sideData1 && !isNaN(depth1) && depth1 >= 15 && depth1 <= 60) {
                holes[hole1] = {
                    side: sideData1.side,
                    sideLetter: sideData1.letter,
                    depth: depth1,
                    on: on1
                };
                console.log('[pin-import-excel] Added hole', hole1, ':', holes[hole1]);
            }
        }

        // Добавляем вторую лунку если валидна
        if (!isNaN(hole2) && hole2 >= 1 && hole2 <= 18 && !holes[hole2]) {
            var sideData2 = pinImportExcelParseSide(side2);
            if (sideData2 && !isNaN(depth2) && depth2 >= 15 && depth2 <= 60) {
                holes[hole2] = {
                    side: sideData2.side,
                    sideLetter: sideData2.letter,
                    depth: depth2,
                    on: on2
                };
                console.log('[pin-import-excel] Added hole', hole2, ':', holes[hole2]);
            }
        }

        // Если набрали 18 лунок — стоп
        if (Object.keys(holes).length >= 18) break;
    }

    if (Object.keys(holes).length === 0) {
        console.log('[pin-import-excel] No holes found in merged format');
        return null;
    }

    return { holes: holes, date: dateFound };
}

// Запасной парсинг: если не нашли заголовок, ищем по паттерну данных
function pinImportExcelParseByPattern(jsonData, dateFound) {
    console.log('[pin-import-excel] Using pattern-based parsing');
    var holes = {};

    // Ищем строки где есть число 1-18 и число 15-60 (depth)
    for (var i = 0; i < jsonData.length; i++) {
        var row = jsonData[i];
        if (!row || !Array.isArray(row)) continue;

        console.log('[pin-import-excel] Pattern row', i, ':', row);

        // Ищем в строке число 1-18 (номер лунки)
        for (var j = 0; j < row.length; j++) {
            var cell = row[j];
            var holeNum = parseInt(cell, 10);

            if (isNaN(holeNum) || holeNum < 1 || holeNum > 18) continue;

            // Проверяем что рядом есть другие данные
            if (j + 3 >= row.length) continue;

            // Пытаемся распарсить строку
            var parsed = pinImportExcelParseRow(row, j);
            if (parsed && !holes[parsed.holeNum]) {
                holes[parsed.holeNum] = parsed;
                console.log('[pin-import-excel] Pattern found hole', parsed.holeNum, ':', parsed);
            }
        }

        // Если набрали 18 лунок — стоп
        if (Object.keys(holes).length >= 18) break;
    }

    if (Object.keys(holes).length === 0) {
        return null;
    }

    return { holes: holes, date: dateFound };
}

// Парсинг одной строки данных начиная с указанного offset
// offset=0 — первая половина (лунки 1-9), offset=4 — вторая половина (лунки 10-18)
// Возвращает объект с данными или null если не удалось распарсить
function pinImportExcelParseRow(row, offset) {
    if (!row || row.length < offset + 4) {
        console.log('[pin-import-excel] Row too short:', row.length, '<', offset + 4);
        return null;
    }

    var holeCell = row[offset];
    var onCell = row[offset + 1];
    var sideCell = row[offset + 2];
    var depthCell = row[offset + 3];

    console.log('[pin-import-excel] Parsing cells:', {
        hole: holeCell,
        on: onCell,
        side: sideCell,
        depth: depthCell
    });

    // Номер лунки: может быть числом (1) или строкой ("1")
    var holeNum = parseInt(holeCell, 10);
    if (isNaN(holeNum) || holeNum < 1 || holeNum > 18) {
        console.log('[pin-import-excel] Invalid hole number:', holeCell, '->', holeNum);
        return null;
    }

    // Depth: должен быть числом 15-60
    var depth = parseFloat(depthCell);
    if (isNaN(depth) || depth < 15 || depth > 60) {
        console.log('[pin-import-excel] Invalid depth:', depthCell, '->', depth);
        return null;
    }

    // ON: может быть числом (9) или строкой ("1-", "9+", "7+")
    // Сохраняем как строку для отображения
    var on = onCell !== null && onCell !== undefined ? String(onCell) : '';

    // SIDE: парсим значение (7L, 9R, C, "7+", "1-" и т.д.)
    var sideData = pinImportExcelParseSide(sideCell);
    if (!sideData) {
        console.log('[pin-import-excel] Invalid side:', sideCell);
        return null;
    }

    console.log('[pin-import-excel] Successfully parsed hole', holeNum, ':', {
        on: on,
        side: sideData.side,
        sideLetter: sideData.letter,
        depth: depth
    });

    return {
        holeNum: holeNum,
        side: sideData.side,
        sideLetter: sideData.letter,
        depth: depth,
        on: on
    };
}

// Парсинг PDF элементов
function pinImportExcelParsePDFItems(items) {
    if (!items || !Array.isArray(items)) return null;

    var holes = {};
    var dateFound = null;

    // Группируем элементы по строкам (по Y координате)
    var rows = {};
    items.forEach(function (item) {
        var y = Math.round(item.y / 5) * 5; // Округляем до 5 пикселей
        if (!rows[y]) rows[y] = [];
        rows[y].push(item);
    });

    // Сортируем строки по Y (сверху вниз)
    var sortedYs = Object.keys(rows).map(Number).sort(function (a, b) { return b - a; });

    // Ищем дату в первых строках
    for (var i = 0; i < Math.min(10, sortedYs.length); i++) {
        var rowItems = rows[sortedYs[i]];
        var rowText = rowItems.map(function (item) { return item.text; }).join(' ');
        var dateMatch = rowText.match(/(\d{1,2}[\-–]\d{1,2}\.\d{2}\.\d{4})/);
        if (dateMatch) {
            dateFound = dateMatch[1];
            break;
        }
    }

    // Ищем таблицу
    var foundTable = false;
    for (var i = 0; i < sortedYs.length; i++) {
        var rowItems = rows[sortedYs[i]];
        var rowText = rowItems.map(function (item) { return item.text; }).join(' ').toUpperCase();

        // Проверяем что это заголовок таблицы
        if (rowText.indexOf('HOLE') !== -1 || rowText.indexOf('ЛУНКА') !== -1) {
            foundTable = true;

            // Берём следующие 9 строк
            var dataRows = 0;
            for (var j = i + 1; j < sortedYs.length && dataRows < 9; j++) {
                var dataItems = rows[sortedYs[j]];

                // Сортируем элементы по X (слева направо)
                dataItems.sort(function (a, b) { return a.x - b.x; });

                // Группируем в ячейки (по X координате)
                var cells = [];
                var currentCell = '';
                var lastX = -100;

                dataItems.forEach(function (item) {
                    if (item.x - lastX > 20) {
                        if (currentCell) cells.push(currentCell);
                        currentCell = item.text;
                    } else {
                        currentCell += item.text;
                    }
                    lastX = item.x;
                });
                if (currentCell) cells.push(currentCell);

                // Парсим ячейки
                if (cells.length >= 4) {
                    var holeNum = parseInt(cells[0], 10);
                    var side = cells[2];
                    var depth = parseFloat(cells[3]);

                    if (holeNum >= 1 && holeNum <= 9 && !isNaN(depth) && depth >= 15 && depth <= 60) {
                        var sideData = pinImportExcelParseSide(side);
                        if (sideData && !holes[holeNum]) {
                            holes[holeNum] = {
                                side: sideData.side,
                                sideLetter: sideData.letter,
                                depth: depth,
                                on: cells[1] || ''
                            };
                        }
                    }
                }

                // Вторая половина таблицы (лунки 10-18)
                if (cells.length >= 8) {
                    var holeNum2 = parseInt(cells[4], 10);
                    var side2 = cells[6];
                    var depth2 = parseFloat(cells[7]);

                    if (holeNum2 >= 10 && holeNum2 <= 18 && !isNaN(depth2) && depth2 >= 15 && depth2 <= 60) {
                        var sideData2 = pinImportExcelParseSide(side2);
                        if (sideData2 && !holes[holeNum2]) {
                            holes[holeNum2] = {
                                side: sideData2.side,
                                sideLetter: sideData2.letter,
                                depth: depth2,
                                on: cells[5] || ''
                            };
                        }
                    }
                }

                dataRows++;
            }

            break; // Нашли одну таблицу, выходим
        }
    }

    if (Object.keys(holes).length === 0) {
        return null;
    }

    return { holes: holes, date: dateFound };
}

// Парсинг SIDE значения
// Поддерживает: 7L, 12R, C, "7+", "1-", "Ц", кириллические варианты
function pinImportExcelParseSide(sideVal) {
    if (sideVal === null || sideVal === undefined) return null;

    var sideStr = String(sideVal).trim().toUpperCase()
        .replace(/\s+/g, '')  // Убираем пробелы
        .replace(/С/g, 'C')   // Кириллическая С → латинская C
        .replace(/Ц/g, 'C');  // Кириллическая Ц → C

    if (!sideStr || sideStr === 'C' || sideStr === 'CENTER') {
        return { side: 0, letter: '' };
    }

    // Формат: число + буква (7L, 12R, 3L)
    var match = sideStr.match(/^([\d]+)\s*([LR])$/);
    if (match) {
        var num = parseInt(match[1], 10);
        var letter = match[2];
        if (num >= 0 && num <= 30) {
            return { side: letter === 'L' ? -num : num, letter: letter };
        }
    }

    // Формат: буква + число (L7, R12)
    match = sideStr.match(/^([LR])\s*([\d]+)$/);
    if (match) {
        var num = parseInt(match[2], 10);
        var letter = match[1];
        if (num >= 0 && num <= 30) {
            return { side: letter === 'L' ? -num : num, letter: letter };
        }
    }

    // Формат: число со знаком (+7, -3, 7+, 1-)
    // В пин-позишн знак "+" или "-" после числа обычно означает "больше" или "меньше"
    // Но дляSIDE это может быть просто число без буквы стороны
    match = sideStr.match(/^([\d]+)[+\-]$/);
    if (match) {
        var num = parseInt(match[1], 10);
        if (num >= 0 && num <= 30) {
            // Без буквы стороны — просто число
            return { side: num, letter: '' };
        }
    }

    match = sideStr.match(/^[+\-]([\d]+)$/);
    if (match) {
        var num = parseInt(match[1], 10);
        if (num >= 0 && num <= 30) {
            return { side: sideStr.charAt(0) === '-' ? -num : num, letter: '' };
        }
    }

    // Просто число
    var num = parseInt(sideStr, 10);
    if (!isNaN(num) && num >= 0 && num <= 30) {
        return { side: num, letter: '' };
    }

    return null;
}

// Применение к черновику
function pinImportExcelApplyToDraft(parsed) {
    if (!parsed || !parsed.holes) return false;

    if (typeof window.pinAdminDraftOrLoad !== 'function') {
        pinImportExcelStatus('Редактор пин-позиций не загружен', 'error');
        return false;
    }

    var draft = window.pinAdminDraftOrLoad();
    if (!draft) return false;

    var appliedCount = 0;

    Object.keys(parsed.holes).forEach(function (holeNum) {
        var data = parsed.holes[holeNum];
        var hole = parseInt(holeNum, 10);
        var zone = pinImportExcelDetermineZone(data.side, data.depth);

        // Парсим ON значение (может быть "10", "4-", "6+", "10L" и т.д.)
        var onValue = String(data.on || '').trim();
        var onNumber = parseFloat(onValue.replace(/[A-Z]+$/i, '').replace(/[+-]$/, ''));
        
        var pin = {
            zone: zone,
            note: '',
            explicit: true,
            fromCenter: false,
            sideLetter: data.sideLetter,
            image: draft.holes[hole] ? draft.holes[hole].image : '',
            point: draft.holes[hole] ? draft.holes[hole].point : null,
            on: onValue,
            rawMeasure: {
                depth: String(data.depth),
                side: String(Math.abs(data.side)) + (data.sideLetter || ''),
                up: !isNaN(onNumber) ? String(onNumber) : String(Math.round(data.depth * 0.5 * 10) / 10),
                width: '',
                on: onValue
            },
            measure: null
        };

        draft.holes[hole] = pin;
        appliedCount++;
    });

    if (parsed.date) {
        var timestamp = pinImportExcelParseDate(parsed.date);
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
function pinImportExcelDetermineZone(side, depth) {
    var absSide = Math.abs(side);
    var sideZone = 'c';
    if (side < -1.5) sideZone = 'l';
    else if (side > 1.5) sideZone = 'r';

    var depthZone = 'm';
    if (absSide >= 6) depthZone = 'b';

    return depthZone + sideZone;
}

// Парсинг даты
function pinImportExcelParseDate(dateStr) {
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

// Показать отладочные данные из файла
function pinImportExcelShowDebugData(jsonData) {
    var preview = document.getElementById('pin-import-excel-preview');
    if (!preview) return;

    var html = '<h4>🔍 Содержимое Excel файла:</h4>';
    html += '<p style="font-size:12px;color:var(--muted);margin-bottom:12px;">';
    html += 'Показаны все строки файла. Заголовки таблиц подсвечены жёлтым.</p>';
    html += '<div class="pin-import-excel-debug">';
    html += '<table class="pin-import-excel-debug-table">';
    html += '<tr><th>Строка</th><th>Содержимое</th></tr>';

    for (var i = 0; i < jsonData.length; i++) {
        var row = jsonData[i];
        var rowText = '';
        if (Array.isArray(row)) {
            rowText = row.map(function (cell) {
                return cell === '' || cell === null || cell === undefined ? '·' : String(cell);
            }).join(' | ');
        } else {
            rowText = String(row || '·');
        }
        var isHeader = /HOLE|ЛУНКА|Depth|SIDE/i.test(rowText);
        html += '<tr' + (isHeader ? ' class="is-header"' : '') + '>';
        html += '<td>' + (i + 1) + '</td>';
        html += '<td>' + escapeHtml(rowText) + '</td>';
        html += '</tr>';
    }

    html += '</table></div>';
    html += '<button type="button" class="btn btn-ol btn-sm" onclick="pinImportExcelCopyData()" style="margin-top:12px;">';
    html += '<i class="fas fa-copy"></i> Скопировать данные</button>';
    html += '<textarea id="pin-import-excel-raw-data" style="display:none;">' + escapeHtml(JSON.stringify(jsonData)) + '</textarea>';

    preview.innerHTML = html;
    preview.hidden = false;
}

// Показать кнопку копирования данных
function pinImportExcelShowCopyButton(jsonData) {
    var preview = document.getElementById('pin-import-excel-preview');
    if (!preview) return;

    var html = '<h4>⚠️ Не удалось распознать данные</h4>';
    html += '<p style="font-size:13px;color:var(--muted);margin:12px 0;">';
    html += 'Парсер не нашёл данные по лункам в файле. Пожалуйста, скопируйте содержимое файла ниже и отправьте разработчику для исправления парсера.</p>';
    html += '<button type="button" class="btn btn-ol" onclick="pinImportExcelCopyData()">';
    html += '<i class="fas fa-copy"></i> Скопировать содержимое файла</button>';
    html += '<textarea id="pin-import-excel-raw-data" style="display:none;">' + escapeHtml(JSON.stringify(jsonData)) + '</textarea>';
    html += '<div style="margin-top:12px;">';
    html += '<button type="button" class="btn btn-g" onclick="if(typeof pinImportV2Toggle===\'function\')pinImportV2Toggle();">';
    html += '<i class="fas fa-bolt"></i> Использовать быстрый ввод</button>';
    html += '</div>';

    preview.innerHTML = html;
    preview.hidden = false;
}

// Копировать данные в буфер обмена
function pinImportExcelCopyData() {
    var textarea = document.getElementById('pin-import-excel-raw-data');
    if (!textarea) return;

    textarea.style.display = 'block';
    textarea.select();
    textarea.setSelectionRange(0, 99999);

    try {
        document.execCommand('copy');
        pinImportExcelStatus('✅ Данные скопированы в буфер обмена', 'success');
    } catch (err) {
        pinImportExcelStatus('❌ Не удалось скопировать. Выделите текст вручную.', 'error');
    }

    textarea.style.display = 'none';
}

// Показать превью импортированных данных
function pinImportExcelShowPreview(parsed) {
    var preview = document.getElementById('pin-import-excel-preview');
    if (!preview) return;

    var html = '<h4>📊 Импортированные данные (' + Object.keys(parsed.holes).length + ' лунок):</h4>';
    html += '<table class="pin-import-excel-table">';
    html += '<tr><th>Лунка</th><th>ON</th><th>SIDE</th><th>DEPTH</th><th>Зона</th></tr>';

    var holes = parsed.holes;
    var holeNums = Object.keys(holes).map(Number).sort(function (a, b) { return a - b; });

    holeNums.forEach(function (num) {
        var data = holes[num];
        var zone = pinImportExcelDetermineZone(data.side, data.depth);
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
        html += '<p class="pin-import-excel-date-info">📅 Дата обновления: <strong>' + parsed.date + '</strong></p>';
    }

    preview.innerHTML = html;
    preview.hidden = false;
}

// Экранирование HTML
function escapeHtml(text) {
    if (!text) return '';
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

// Показать ручной ввод
function pinImportExcelShowManualInput() {
    var preview = document.getElementById('pin-import-excel-preview');
    if (!preview) return;

    var html = '<h4>✏️ Не удалось распознать данные</h4>';
    html += '<p style="font-size:13px;color:var(--muted);margin:12px 0;">';
    html += 'Попробуйте использовать функцию "⚡ Быстрый ввод" для ручного ввода данных.</p>';
    html += '<button type="button" class="btn btn-g" onclick="if(typeof pinImportV2Toggle===\'function\')pinImportV2Toggle();">';
    html += '<i class="fas fa-bolt"></i> Открыть быстрый ввод</button>';

    preview.innerHTML = html;
    preview.hidden = false;
}

// Инициализация
function pinImportExcelInit() {
    var editor = document.getElementById('pin-pos-editor');
    if (!editor) return;

    var applySection = editor.querySelector('.sev-apply');
    if (!applySection) return;

    // Ищем или создаём группу кнопок импорта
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

    // Кнопка импорта из Excel/PDF
    var importBtn = document.createElement('button');
    importBtn.type = 'button';
    importBtn.className = 'btn btn-ol';
    importBtn.innerHTML = '<i class="fas fa-file-excel" aria-hidden="true"></i> <span>Импорт из Excel/PDF</span>';
    importBtn.onclick = function () {
        var fileInput = document.getElementById('pin-import-excel-input');
        if (fileInput) fileInput.click();
    };
    importGroup.appendChild(importBtn);

    // Скрытый input для файла
    var fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.id = 'pin-import-excel-input';
    fileInput.accept = '.xlsx,.xls,.pdf';
    fileInput.hidden = true;
    fileInput.onchange = function () {
        pinImportExcelFileChosen(fileInput);
    };
    applySection.insertBefore(fileInput, importGroup);

    // Статус
    var statusEl = document.createElement('p');
    statusEl.id = 'pin-import-excel-status';
    statusEl.className = 'pin-import-excel-status';
    statusEl.role = 'status';
    statusEl.setAttribute('aria-live', 'polite');
    applySection.insertBefore(statusEl, fileInput);

    // Прогресс-бар
    var progressContainer = document.createElement('div');
    progressContainer.className = 'pin-import-excel-progress-container';
    progressContainer.style.cssText = 'width:100%;height:4px;background:#e0e0e0;border-radius:2px;margin:8px 0;overflow:hidden;';
    var progress = document.createElement('div');
    progress.id = 'pin-import-excel-progress';
    progress.className = 'pin-import-excel-progress';
    progress.style.cssText = 'width:0%;height:100%;background:#28a745;transition:width 0.3s;';
    progress.hidden = true;
    progressContainer.appendChild(progress);
    applySection.insertBefore(progressContainer, fileInput);

    // Превью
    var preview = document.createElement('div');
    preview.id = 'pin-import-excel-preview';
    preview.className = 'pin-import-excel-preview';
    preview.hidden = true;
    applySection.appendChild(preview);
}

// Экспорт
if (typeof window !== 'undefined') {
    window.pinImportExcelInit = pinImportExcelInit;
    window.pinImportExcelFileChosen = pinImportExcelFileChosen;
    window.pinImportExcelCopyData = pinImportExcelCopyData;
}

// Автоинициализация
if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', pinImportExcelInit);
    } else {
        setTimeout(pinImportExcelInit, 500);
    }
}
