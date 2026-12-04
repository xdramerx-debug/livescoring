// js/admin-pin-import.js — импорт пин-позиций из изображения.
//
// Что это. Администратор загружает фото или скриншот пин-позишн (таблицу с
// данными по лункам: номер, ON, SIDE, DEPTH). Модуль распознаёт текст через
// Tesseract.js, парсит таблицу и автоматически заполняет черновик пин-позиций
// в админке. Также извлекается дата обновления из изображения.
//
// Как работает.
// 1. Админ нажимает «Импортировать из фото» в секции пин-позиций.
// 2. Выбирает файл (PNG, JPEG) или вводит данные вручную.
// 3. Tesseract.js распознаёт текст (загружается с CDN) или админ вводит данные.
// 4. Парсер ищет таблицу с колонками HOLE, ON, SIDE, DEPTH.
// 5. Данные раскладываются по лункам 1-18 в черновик.
// 6. Админ проверяет и сохраняет как обычно.
//
// Формат таблицы (как на фото Пестово):
//   HOLE | ON | SIDE | Depth | HOLE | ON | SIDE | Depth
//   1    | 9  | 7L   | 27    | 10   | 11 | 9L   | 27
//   ...
//
// Колонки:
//   HOLE  — номер лунки (1-18)
//   ON    — расстояние до начала грин в ярдах (не используется в пин-позициях,
//           но может быть полезно для справки)
//   SIDE  — позиция флага: число + буква (7L, 9L, 12R, C и т.д.)
//           Число — метры от центральной линии, L/R — лево/право
//   DEPTH — глубина грина в метрах
//
// Зона грина определяется по SIDE:
//   - Если SIDE = C или пусто → центр (mc)
//   - Если число < 3 и L/R → ближняя часть (fl/fr)
//   - Если число 3-6 и L/R → середина (ml/mr)
//   - Если число > 6 и L/R → дальняя часть (bl/br)
//   - Точное положение задаётся через UP/SIDE/DEPTH в метрах

'use strict';

// Режим импорта: 'auto' (OCR), 'manual' (ручной ввод)
var pinImportMode = 'auto';

// Состояние импорта
var pinImportState = {
    processing: false,
    progress: 0,
    message: '',
    parsedData: null,
    dateFound: null
};

// CDN для Tesseract.js (используем jsdelivr как запасной вариант)
var TESSERACT_CDN = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
var TESSERACT_CDN_FALLBACK = 'https://unpkg.com/tesseract.js@5/dist/tesseract.min.js';

// Языки для распознавания (русский + английский)
var TESSERACT_LANGS = 'rus+eng';

// Загрузить Tesseract.js динамически
function pinImportLoadTesseract() {
    return new Promise(function (resolve, reject) {
        if (typeof window.Tesseract !== 'undefined') {
            resolve(window.Tesseract);
            return;
        }

        // Пробуем первый CDN
        var script = document.createElement('script');
        script.src = TESSERACT_CDN;
        script.onload = function () {
            if (typeof window.Tesseract !== 'undefined') {
                resolve(window.Tesseract);
            } else {
                tryFallback();
            }
        };
        script.onerror = function () {
            tryFallback();
        };

        // Запасной CDN
        function tryFallback() {
            var fallback = document.createElement('script');
            fallback.src = TESSERACT_CDN_FALLBACK;
            fallback.onload = function () {
                if (typeof window.Tesseract !== 'undefined') {
                    resolve(window.Tesseract);
                } else {
                    reject(new Error('Tesseract.js не загрузился'));
                }
            };
            fallback.onerror = function () {
                reject(new Error('Не удалось загрузить Tesseract.js с обоих CDN'));
            };
            document.head.appendChild(fallback);
        }

        document.head.appendChild(script);
    });
}

// Показать статус импорта
function pinImportStatus(message, kind) {
    var el = document.getElementById('pin-import-status');
    if (el) {
        el.textContent = message || '';
        el.className = 'pin-import-status' + (kind ? ' is-' + kind : '');
    }
    var progress = document.getElementById('pin-import-progress');
    if (progress) {
        if (pinImportState.progress > 0 && pinImportState.progress < 100) {
            progress.style.width = pinImportState.progress + '%';
            progress.hidden = false;
        } else {
            progress.hidden = true;
        }
    }
}

// Предобработка изображения для улучшения OCR
// Конвертация в grayscale, повышение контраста, бинаризация
function pinImportPreprocessImage(file) {
    return new Promise(function (resolve, reject) {
        if (!file) {
            reject(new Error('Файл не предоставлен'));
            return;
        }

        var img = new Image();
        img.onload = function () {
            try {
                var canvas = document.createElement('canvas');
                var ctx = canvas.getContext('2d');

                // Устанавливаем размер canvas
                canvas.width = img.width;
                canvas.height = img.height;

                // Рисуем изображение
                ctx.drawImage(img, 0, 0);

                // Получаем данные пикселей
                var imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
                var data = imageData.data;

                // Шаг 1: Конвертация в grayscale
                for (var i = 0; i < data.length; i += 4) {
                    var gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
                    data[i] = gray;
                    data[i + 1] = gray;
                    data[i + 2] = gray;
                }

                // Шаг 2: Повышение контраста
                var contrast = 1.5; // Коэффициент контраста (1.0 = без изменений)
                var intercept = 128 * (1 - contrast);
                for (var i = 0; i < data.length; i += 4) {
                    data[i] = data[i] * contrast + intercept;
                    data[i + 1] = data[i + 1] * contrast + intercept;
                    data[i + 2] = data[i + 2] * contrast + intercept;
                }

                // Шаг 3: Бинаризация (пороговое значение)
                var threshold = 128;
                for (var i = 0; i < data.length; i += 4) {
                    var avg = (data[i] + data[i + 1] + data[i + 2]) / 3;
                    var value = avg > threshold ? 255 : 0;
                    data[i] = value;
                    data[i + 1] = value;
                    data[i + 2] = value;
                }

                // Применяем обработанные данные
                ctx.putImageData(imageData, 0, 0);

                // Конвертируем в Blob
                canvas.toBlob(function (blob) {
                    if (blob) {
                        resolve(blob);
                    } else {
                        reject(new Error('Не удалось обработать изображение'));
                    }
                }, 'image/png');
            } catch (e) {
                reject(e);
            }
        };

        img.onerror = function () {
            reject(new Error('Не удалось загрузить изображение'));
        };

        img.src = URL.createObjectURL(file);
    });
}

// Распознать текст из изображения
function pinImportRecognize(file) {
    pinImportState.processing = true;
    pinImportState.progress = 0;
    pinImportStatus('Загружаем распознаватель...', 'info');

    return pinImportLoadTesseract().then(function (Tesseract) {
        pinImportStatus('Предобрабатываем изображение...', 'info');
        return pinImportPreprocessImage(file).then(function (processedFile) {
            pinImportStatus('Распознаём текст (предобработанный)...', 'info');

            return Tesseract.recognize(processedFile, TESSERACT_LANGS, {
                logger: function (m) {
                    if (m.status === 'recognizing text') {
                        pinImportState.progress = Math.round(m.progress * 50); // 0-50%
                        pinImportStatus('Распознаём текст... ' + pinImportState.progress + '%', 'info');
                    }
                }
            });
        }).then(function (result) {
            var text = result.data.text;

            // Проверяем, удалось ли распознать данные
            var testParse = pinImportParseText(text);
            if (testParse && Object.keys(testParse.holes).length >= 5) {
                // Отлично, предобработанный вариант сработал
                return text;
            }

            // Если предобработанный не дал результата, пробуем оригинал
            pinImportStatus('Пробуем оригинальное изображение...', 'info');
            return Tesseract.recognize(file, TESSERACT_LANGS, {
                logger: function (m) {
                    if (m.status === 'recognizing text') {
                        pinImportState.progress = 50 + Math.round(m.progress * 50); // 50-100%
                        pinImportStatus('Распознаём оригинал... ' + pinImportState.progress + '%', 'info');
                    }
                }
            }).then(function (result2) {
                return result2.data.text;
            });
        });
    }).then(function (result) {
        pinImportState.processing = false;
        pinImportState.progress = 100;
        pinImportStatus('Текст распознан', 'success');
        return result;
    }).catch(function (error) {
        pinImportState.processing = false;
        pinImportState.progress = 0;
        console.warn('[pin-import] recognition failed', error);
        pinImportStatus('Ошибка распознавания: ' + error.message, 'error');
        return null;
    });
}

// Парсить распознанный текст и извлечь данные по лункам
// Возвращает: { holes: {1: {side, depth, sideLetter, up}, ...}, date: '...' }
function pinImportParseText(text) {
    if (!text) return null;

    var holes = {};
    var dateFound = null;

    // Ищем дату в различных форматах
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

    // Предобработка текста: исправляем типичные OCR ошибки
    // Важно: делаем это ДО разбиения на строки
    var processedText = text;

    // Исправляем частые ошибки OCR для чисел и букв
    // I → 1 (когда стоит отдельно или в начале числа)
    processedText = processedText.replace(/\bI(?=\d)/g, '1');
    processedText = processedText.replace(/(?<=\s)I(?=\s)/g, '1');
    // l → L (строчная L в SIDE значениях)
    processedText = processedText.replace(/(\d)l\b/g, '$1L');
    // O → 0
    processedText = processedText.replace(/\bO\b/g, '0');
    // Убираем лишние символы которые могут появиться от бликов
    processedText = processedText.replace(/[|├┤┬┴┼│─━]/g, ' ');

    var lines = processedText.split('\n').map(function (l) { return l.trim(); }).filter(Boolean);

    // СТРАТЕГИЯ 1: Ищем табличный формат с разделителями
    // Формат: "1  9  7L  27" или "1 | 9 | 7L | 27"
    lines.forEach(function (line) {
        // Разбиваем по множественным пробелам или разделителям
        var parts = line.split(/[\|\t]{1,}| {2,}/).map(function (p) { return p.trim(); }).filter(Boolean);

        // Ищем паттерн: номер лунки (1-18) + данные
        for (var i = 0; i < parts.length; i++) {
            var part = parts[i].replace(/[,\s]/g, '');
            var holeNum = parseInt(part, 10);

            // Проверяем что это номер лунки 1-18
            if (holeNum >= 1 && holeNum <= 18 && part === String(holeNum)) {
                // Нужно ещё 3 значения: ON, SIDE, DEPTH
                if (i + 3 < parts.length) {
                    var on = parts[i + 1];
                    var side = parts[i + 2];
                    var depth = parts[i + 3];

                    // Проверяем DEPTH - должно быть число 10-99
                    var depthNum = parseFloat(depth.replace(/[,\s]/g, '.'));
                    if (!isNaN(depthNum) && depthNum >= 15 && depthNum <= 60) {
                        var sideData = pinImportParseSide(side);
                        if (sideData && !holes[holeNum]) {
                            holes[holeNum] = {
                                side: sideData.side,
                                sideLetter: sideData.letter,
                                depth: depthNum,
                                on: on
                            };
                        }
                    }
                }
            }
        }
    });

    // СТРАТЕГИЯ 2: Если нашли мало лунок, ищем более свободный формат
    // "1 9 7L 27" где разделители - любые пробелы
    if (Object.keys(holes).length < 10) {
        lines.forEach(function (line) {
            // Ищем последовательность: число(1-2 цифры) пробелы число пробелы (число+буква или C) пробелы число(2-3 цифры)
            var regex = /\b(\d{1,2})\s+([\d+\-xX]+)\s+([\d]+[LlRr]?|C|c|Ц|center)\s+(\d{2,3})\b/g;
            var m;
            while ((m = regex.exec(line)) !== null) {
                var holeNum = parseInt(m[1], 10);
                var depth = parseInt(m[4], 10);

                if (holeNum >= 1 && holeNum <= 18 && depth >= 15 && depth <= 60 && !holes[holeNum]) {
                    var sideData = pinImportParseSide(m[3]);
                    if (sideData) {
                        holes[holeNum] = {
                            side: sideData.side,
                            sideLetter: sideData.letter,
                            depth: depth,
                            on: m[2]
                        };
                    }
                }
            }
        });
    }

    // СТРАТЕГИЯ 3: Совсем свободный поиск по всему тексту
    // Ищем паттерны вида "7L 27" или "9L 27" рядом с номером лунки
    if (Object.keys(holes).length < 5) {
        // Разбиваем текст на токены
        var tokens = processedText.split(/[\s\|\t\n]+/).filter(Boolean);

        for (var i = 0; i < tokens.length - 2; i++) {
            var token = tokens[i];

            // Проверяем что это SIDE значение (число + L/R или C)
            var sideData = pinImportParseSide(token);
            if (sideData) {
                // Следующий токен должен быть DEPTH (2-3 цифры)
                var nextToken = tokens[i + 1];
                var depthNum = parseInt(nextToken, 10);

                if (!isNaN(depthNum) && depthNum >= 15 && depthNum <= 60) {
                    // Ищем номер лунки в предыдущих токенах (на расстоянии 1-3 токена)
                    for (var j = 1; j <= 3 && i - j >= 0; j++) {
                        var prevToken = tokens[i - j].replace(/[,\s]/g, '');
                        var holeNum = parseInt(prevToken, 10);

                        if (holeNum >= 1 && holeNum <= 18 && prevToken === String(holeNum) && !holes[holeNum]) {
                            // ON - это токен между hole и side
                            var on = '';
                            for (var k = 1; k < j; k++) {
                                if (tokens[i - k]) {
                                    on = tokens[i - k];
                                    break;
                                }
                            }

                            holes[holeNum] = {
                                side: sideData.side,
                                sideLetter: sideData.letter,
                                depth: depthNum,
                                on: on
                            };
                            break;
                        }
                    }
                }
            }
        }
    }

    // СТРАТЕГИЯ 4: Если всё ещё мало, ищем просто пары SIDE+DEPTH
    // и назначаем лунки по порядку
    if (Object.keys(holes).length < 5) {
        var foundPairs = [];
        var regex = /\b([\d]+[LlRr]|[LlRr][\d]+|C|c|Ц)\s+(\d{2,3})\b/g;
        var m;
        while ((m = regex.exec(processedText)) !== null) {
            var sideData = pinImportParseSide(m[1]);
            var depth = parseInt(m[2], 10);
            if (sideData && depth >= 15 && depth <= 60) {
                foundPairs.push({ side: sideData.side, sideLetter: sideData.letter, depth: depth });
            }
        }

        // Если нашли 18 пар, назначаем по порядку
        if (foundPairs.length >= 18) {
            for (var h = 1; h <= 18; h++) {
                var pair = foundPairs[h - 1];
                if (pair && !holes[h]) {
                    holes[h] = {
                        side: pair.side,
                        sideLetter: pair.sideLetter,
                        depth: pair.depth,
                        on: ''
                    };
                }
            }
        }
    }

    if (Object.keys(holes).length === 0) {
        return null;
    }

    return { holes: holes, date: dateFound };
}

// Парсить SIDE значение (например: "7L", "12R", "9L", "C", "3.5L")
// Возвращает: { side: число_метров, letter: 'L'/'R'/'' }
// Устойчив к типичным OCR ошибкам
function pinImportParseSide(sideStr) {
    if (!sideStr) return null;

    sideStr = String(sideStr).trim();

    // Нормализация: убираем лишние символы, приводим к верхнему регистру
    sideStr = sideStr.toUpperCase()
        .replace(/[^0-9LRСЦ.+\-]/g, '')  // Оставляем только цифры, L, R, точки, знаки
        .replace(/С/g, 'C')  // Кириллическая С → латинская C
        .replace(/Ц/g, 'C');  // Кириллическая Ц → C

    if (!sideStr) return null;

    // C или CENTER = центр
    if (sideStr === 'C' || sideStr === 'CENTER' || sideStr === 'ЦЕНТР') {
        return { side: 0, letter: '' };
    }

    // Формат: число + буква (7L, 12R, 3.5L, 7l)
    var match = sideStr.match(/^([\d]+(?:[.,][\d]+)?)\s*([LR])$/i);
    if (match) {
        var num = parseFloat(match[1].replace(',', '.'));
        var letter = match[2].toUpperCase();
        if (!isNaN(num) && num >= 0 && num <= 30) {
            var side = letter === 'L' ? -num : num;
            return { side: side, letter: letter };
        }
    }

    // Формат: буква + число (L7, R12)
    match = sideStr.match(/^([LR])\s*([\d]+(?:[.,][\d]+)?)$/i);
    if (match) {
        var num = parseFloat(match[2].replace(',', '.'));
        var letter = match[1].toUpperCase();
        if (!isNaN(num) && num >= 0 && num <= 30) {
            var side = letter === 'L' ? -num : num;
            return { side: side, letter: letter };
        }
    }

    // Формат: просто число (центр, но с числом - редкость)
    var num = parseFloat(sideStr.replace(',', '.'));
    if (!isNaN(num) && num >= 0 && num <= 30) {
        return { side: num, letter: '' };
    }

    // Формат: число с знаком (+7, -3)
    match = sideStr.match(/^([+\-])([\d]+)$/);
    if (match) {
        var num = parseInt(match[2], 10);
        if (num >= 0 && num <= 30) {
            var side = match[1] === '-' ? -num : num;
            return { side: side, letter: num > 0 ? 'R' : (num < 0 ? 'L' : '') };
        }
    }

    return null;
}

// Определить зону 3x3 по SIDE значению
// SIDE: число метров от центральной линии (+ вправо, - влево)
// Возвращает зону: fl, fc, fr, ml, mc, mr, bl, bc, br
function pinImportDetermineZone(side, depth) {
    // Абсолютное значение SIDE
    var absSide = Math.abs(side);

    // Определяем сторону (left/center/right)
    var sideZone = 'c'; // left/center/right
    if (side < -1.5) sideZone = 'l';
    else if (side > 1.5) sideZone = 'r';

    // Определяем глубину позиции (front/middle/back)
    // Эвристика: чем больше SIDE, тем дальше флажок от центра по глубине
    // Это не идеально, но даёт разумное начальное приближение
    var depthZone = 'm'; // front/middle/back

    // Если SIDE очень маленькое (0-2), флажок скорее в центре по глубине
    // Если SIDE среднее (2-5), может быть в любой части
    // Если SIDE большое (5+), обычно дальше от ти

    if (absSide < 2) {
        depthZone = 'm'; // центр по глубине
    } else if (absSide < 4) {
        depthZone = 'm'; // всё ещё середина
    } else if (absSide < 6) {
        depthZone = 'm'; // середина или дальняя
    } else {
        // Большое смещение — обычно дальняя часть (back)
        depthZone = 'b';
    }

    return depthZone + sideZone;
}

// Заполнить черновик пин-позиций распознанными данными
function pinImportApplyToDraft(parsedData) {
    if (!parsedData || !parsedData.holes) return false;

    // Получаем текущий черновик через глобальную функцию
    if (typeof window.pinAdminDraftOrLoad !== 'function') {
        pinImportStatus('Редактор пин-позиций не загружен', 'error');
        return false;
    }

    var draft = window.pinAdminDraftOrLoad();
    if (!draft) return false;

    var appliedCount = 0;

    // Применяем данные по каждой лунке
    Object.keys(parsedData.holes).forEach(function (holeNum) {
        var data = parsedData.holes[holeNum];
        var hole = parseInt(holeNum, 10);

        // Определяем зону
        var zone = pinImportDetermineZone(data.side, data.depth);

        // Создаём запись для лунки
        var pin = {
            zone: zone,
            note: '',
            explicit: true,
            fromCenter: false,
            sideLetter: data.sideLetter,
            image: draft.holes[hole] ? draft.holes[hole].image : '',
            point: draft.holes[hole] ? draft.holes[hole].point : null,
            // Размеры грина
            rawMeasure: {
                depth: String(data.depth).replace('.', ','),
                side: String(Math.abs(data.side)).replace('.', ',') + (data.sideLetter || ''),
                up: '', // UP не указан в таблице, нужно задать вручную или вычислить
                width: ''
            },
            measure: null // Будет вычислено из rawMeasure
        };

        // Вычисляем UP как приблизительное значение (половина глубины = центр)
        // Это значение админ может уточнить
        var approxUp = Math.round(data.depth * 0.5 * 10) / 10;
        pin.rawMeasure.up = String(approxUp).replace('.', ',');

        draft.holes[hole] = pin;
        appliedCount++;
    });

    // Обновляем дату обновления
    // Если найдена дата в изображении, преобразуем её в timestamp
    if (parsedData.date) {
        var timestamp = pinImportParseDate(parsedData.date);
        if (timestamp) {
            draft.updatedAt = timestamp;
        }
        draft.importedDate = parsedData.date;
    } else {
        // Если дата не найдена, используем текущее время
        draft.updatedAt = Date.now();
    }

    // Сохраняем черновик глобально
    window.pinAdminDraft = draft;

    // Помечаем как изменённый
    // pinAdminDirty - глобальная переменная в admin-pin-positions.js
    if (typeof pinAdminDirty !== 'undefined') {
        pinAdminDirty = true;
    } else if (typeof window.pinAdminDirty !== 'undefined') {
        window.pinAdminDirty = true;
    }

    return appliedCount;
}

// Парсить дату из строки и вернуть timestamp
// Форматы: 13-15.08.2026, 13.08.2026, 13-15.08.26
function pinImportParseDate(dateStr) {
    if (!dateStr) return null;

    // Убираем диапазон дат, берём первую дату
    // 13-15.08.2026 → 13.08.2026
    var cleanDate = dateStr.replace(/^(\d{1,2})[\-–]\d{1,2}\./, '$1.');

    // Парсим ДД.ММ.ГГГГ или ДД.ММ.ГГ
    var match = cleanDate.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2,4})$/);
    if (!match) return null;

    var day = parseInt(match[1], 10);
    var month = parseInt(match[2], 10) - 1; // Месяцы с 0
    var year = parseInt(match[3], 10);

    // Если год двузначный, добавляем 2000
    if (year < 100) {
        year += 2000;
    }

    var date = new Date(year, month, day);
    if (isNaN(date.getTime())) return null;

    return date.getTime();
}

// Обработчик выбора файла
function pinImportFileChosen(input) {
    var file = null;
    if (input && input.files && input.files.length) {
        file = input.files[0];
    }
    if (!file) return;

    // Проверяем тип файла
    if (!/^image\/(png|jpe?g|webp)$/i.test(file.type || '')) {
        pinImportStatus('Нужен файл PNG, JPEG или WebP', 'error');
        return;
    }

    pinImportStatus('Начинаем распознавание...', 'info');

    // Распознаём текст
    pinImportRecognize(file).then(function (text) {
        if (!text) {
            pinImportStatus('Не удалось распознать текст. Попробуйте ввести данные вручную.', 'error');
            pinImportShowManualInput();
            return;
        }

        // Показываем распознанный текст для отладки
        pinImportShowRawText(text);

        // Парсим текст
        var parsed = pinImportParseText(text);
        if (!parsed || Object.keys(parsed.holes).length === 0) {
            pinImportStatus('Не удалось найти данные по лункам. Попробуйте ввести данные вручную или отредактируйте распознанный текст.', 'error');
            pinImportShowManualInput(text);
            return;
        }

        // Применяем к черновику
        var count = pinImportApplyToDraft(parsed);
        if (count > 0) {
            pinImportStatus('✅ Импортировано ' + count + ' лунок' + (parsed.date ? ', дата: ' + parsed.date : ''), 'success');

            // Показываем распознанные данные для проверки
            pinImportShowParsedData(parsed);

            // Перерисовываем админку
            if (typeof window.renderPinPositionsAdmin === 'function') {
                window.renderPinPositionsAdmin();
            }
        } else {
            pinImportStatus('Не удалось применить данные', 'error');
        }
    }).catch(function (error) {
        console.warn('[pin-import] recognition failed', error);
        pinImportStatus('OCR недоступен. Введите данные вручную.', 'error');
        pinImportShowManualInput();
    });

    // Очищаем input чтобы можно было загрузить тот же файл снова
    if (input) {
        try { input.value = ''; } catch (e) { /* не критично */ }
    }
}

// Показать распознанный текст для отладки
function pinImportShowRawText(text) {
    var preview = document.getElementById('pin-import-preview');
    if (!preview) return;

    var html = '<h4>📝 Распознанный текст:</h4>';
    html += '<pre class="pin-import-raw-text" style="background:#f8f9fa;padding:12px;border-radius:6px;font-size:11px;max-height:200px;overflow-y:auto;white-space:pre-wrap;">';
    html += escapeHtml(text);
    html += '</pre>';
    html += '<p style="font-size:11px;color:var(--muted);margin-top:8px;">';
    html += 'Если текст распознан неправильно, попробуйте сделать более чёткое фото или используйте ручной ввод.</p>';

    // Вставляем в начало превью
    preview.innerHTML = html + preview.innerHTML;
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

// Показать форму ручного ввода данных
// Если передан rawText - показываем его в textarea для редактирования
function pinImportShowManualInput(rawText) {
    var container = document.getElementById('pin-import-manual');
    if (!container) {
        // Создаём контейнер для ручного ввода
        var preview = document.getElementById('pin-import-preview');
        if (preview) {
            container = document.createElement('div');
            container.id = 'pin-import-manual';
            container.className = 'pin-import-manual';
            preview.parentNode.insertBefore(container, preview.nextSibling);
        } else {
            return;
        }
    }

    var placeholder = '1 9 7L 27\n2 9 7R 20\n3 11 9L 24\n...';

    var html = '<h4>✏️ Ручной ввод данных:</h4>';
    html += '<p style="font-size:12px;color:var(--muted);margin:8px 0;">';
    if (rawText) {
        html += 'Распознанный текст показан ниже. Отредактируйте его или введите данные вручную в формате: Лунка ON SIDE DEPTH (по одной лунке на строку)';
    } else {
        html += 'Введите данные в формате: Лунка ON SIDE DEPTH (по одной лунке на строку)';
    }
    html += '</p>';
    html += '<p style="font-size:11px;color:var(--muted);margin:4px 0;">';
    html += 'Пример: 1 9 7L 27</p>';

    if (rawText) {
        html += '<p style="font-size:11px;color:var(--muted);margin:8px 0;"><strong>Распознанный текст (отредактируйте при необходимости):</strong></p>';
    }

    html += '<textarea id="pin-import-manual-text" class="pin-import-manual-text" rows="12" placeholder="' + placeholder.replace(/\n/g, '&#10;') + '">';
    if (rawText) {
        html += escapeHtml(rawText);
    }
    html += '</textarea>';

    html += '<div style="margin-top:12px;">';
    html += '<label style="font-size:12px;display:block;margin-bottom:4px;">Дата обновления (необязательно):</label>';
    html += '<input type="text" id="pin-import-manual-date" class="form-input" placeholder="13-15.08.2026" style="max-width:300px;">';
    html += '</div>';
    html += '<div style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap;">';
    html += '<button type="button" class="btn btn-g" onclick="pinImportApplyManual()">✅ Применить</button>';
    html += '<button type="button" class="btn btn-ol" onclick="pinImportHideManual()">Отмена</button>';
    html += '</div>';

    container.innerHTML = html;
    container.hidden = false;

    // Показываем контейнер ручного ввода
    var preview = document.getElementById('pin-import-preview');
    if (preview && !rawText) {
        preview.hidden = true;
    }
}

// Скрыть форму ручного ввода
function pinImportHideManual() {
    var container = document.getElementById('pin-import-manual');
    if (container) {
        container.hidden = true;
    }
    var preview = document.getElementById('pin-import-preview');
    if (preview) {
        preview.hidden = false;
    }
}

// Применить данные из ручного ввода
function pinImportApplyManual() {
    var textarea = document.getElementById('pin-import-manual-text');
    var dateInput = document.getElementById('pin-import-manual-date');

    if (!textarea) return;

    var text = textarea.value.trim();
    if (!text) {
        pinImportStatus('Введите данные', 'error');
        return;
    }

    // Парсим текст
    var parsed = pinImportParseText(text);
    if (!parsed || Object.keys(parsed.holes).length === 0) {
        pinImportStatus('Не удалось распарсить данные. Проверьте формат.', 'error');
        return;
    }

    // Используем дату из поля если указана
    if (dateInput && dateInput.value.trim()) {
        parsed.date = dateInput.value.trim();
    }

    // Применяем к черновику
    var count = pinImportApplyToDraft(parsed);
    if (count > 0) {
        pinImportStatus('✅ Импортировано ' + count + ' лунок' + (parsed.date ? ', дата: ' + parsed.date : ''), 'success');
        pinImportHideManual();
        pinImportShowParsedData(parsed);

        if (typeof window.renderPinPositionsAdmin === 'function') {
            window.renderPinPositionsAdmin();
        }
    } else {
        pinImportStatus('Не удалось применить данные', 'error');
    }
}

// Показать распознанные данные для проверки
function pinImportShowParsedData(parsed) {
    var container = document.getElementById('pin-import-preview');
    if (!container) return;

    var html = '<h4>Распознанные данные:</h4>';
    html += '<table class="pin-import-table">';
    html += '<tr><th>Лунка</th><th>ON</th><th>SIDE</th><th>DEPTH</th><th>Зона</th></tr>';

    var holes = parsed.holes;
    var holeNums = Object.keys(holes).map(Number).sort(function (a, b) { return a - b; });

    holeNums.forEach(function (num) {
        var data = holes[num];
        var zone = pinImportDetermineZone(data.side, data.depth);
        var zoneLabel = typeof PIN_ZONE_META !== 'undefined' && PIN_ZONE_META[zone]
            ? PIN_ZONE_META[zone].ru
            : zone;
        html += '<tr>';
        html += '<td>' + num + '</td>';
        html += '<td>' + (data.on || '-') + '</td>';
        html += '<td>' + Math.abs(data.side).toFixed(1) + ' ' + (data.sideLetter || 'C') + '</td>';
        html += '<td>' + data.depth + '</td>';
        html += '<td>' + zoneLabel + '</td>';
        html += '</tr>';
    });

    html += '</table>';

    if (parsed.date) {
        html += '<p class="pin-import-date">Дата обновления: <strong>' + parsed.date + '</strong></p>';
    }

    container.innerHTML = html;
    container.hidden = false;
}

// Инициализация импорта (добавление обработчиков)
function pinImportInit() {
    // Проверяем, что мы на странице админки
    var editor = document.getElementById('pin-pos-editor');
    if (!editor) return;

    // Добавляем кнопку импорта в интерфейс
    var applySection = editor.querySelector('.sev-apply');
    if (applySection) {
        // Группа кнопок импорта
        var importGroup = document.createElement('div');
        importGroup.className = 'pin-import-buttons';
        importGroup.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;';

        // Кнопка импорта из фото
        var importBtn = document.createElement('button');
        importBtn.type = 'button';
        importBtn.className = 'btn btn-ol';
        importBtn.id = 'pin-import-btn';
        importBtn.innerHTML = '<i class="fas fa-image" aria-hidden="true"></i> <span>Импортировать из фото</span>';
        importBtn.onclick = function () {
            var fileInput = document.getElementById('pin-import-input');
            if (fileInput) fileInput.click();
        };
        importGroup.appendChild(importBtn);

        // Кнопка ручного ввода
        var manualBtn = document.createElement('button');
        manualBtn.type = 'button';
        manualBtn.className = 'btn btn-ol';
        manualBtn.id = 'pin-import-manual-btn';
        manualBtn.innerHTML = '<i class="fas fa-keyboard" aria-hidden="true"></i> <span>Ввести вручную</span>';
        manualBtn.onclick = function () {
            pinImportShowManualInput();
        };
        importGroup.appendChild(manualBtn);

        // Вставляем перед кнопкой сохранения
        var saveBtn = document.getElementById('pin-pos-save');
        if (saveBtn) {
            applySection.insertBefore(importGroup, saveBtn);
        } else {
            applySection.insertBefore(importGroup, applySection.firstChild);
        }

        // Скрытый input для файла
        var fileInput = document.createElement('input');
        fileInput.type = 'file';
        fileInput.id = 'pin-import-input';
        fileInput.accept = 'image/png,image/jpeg,image/webp';
        fileInput.hidden = true;
        fileInput.onchange = function () {
            pinImportFileChosen(fileInput);
        };
        applySection.insertBefore(fileInput, importGroup);

        // Статус импорта
        var statusEl = document.createElement('p');
        statusEl.id = 'pin-import-status';
        statusEl.className = 'pin-import-status';
        statusEl.role = 'status';
        statusEl.setAttribute('aria-live', 'polite');
        applySection.insertBefore(statusEl, fileInput);

        // Прогресс-бар
        var progressContainer = document.createElement('div');
        progressContainer.className = 'pin-import-progress-container';
        progressContainer.style.cssText = 'width:100%;height:4px;background:#e0e0e0;border-radius:2px;margin:8px 0;overflow:hidden;';
        var progress = document.createElement('div');
        progress.id = 'pin-import-progress';
        progress.className = 'pin-import-progress';
        progress.style.cssText = 'width:0%;height:100%;background:#28a745;transition:width 0.3s;';
        progress.hidden = true;
        progressContainer.appendChild(progress);
        applySection.insertBefore(progressContainer, fileInput);

        // Превью распознанных данных
        var preview = document.createElement('div');
        preview.id = 'pin-import-preview';
        preview.className = 'pin-import-preview';
        preview.hidden = true;
        preview.style.cssText = 'margin-top:16px;padding:12px;background:#f8f9fa;border-radius:6px;';
        applySection.appendChild(preview);
    }
}

// Экспортируем функции для глобального доступа
if (typeof window !== 'undefined') {
    window.pinImportInit = pinImportInit;
    window.pinImportFileChosen = pinImportFileChosen;
    window.pinImportParseText = pinImportParseText;
    window.pinImportParseSide = pinImportParseSide;
}

// Автоинициализация когда DOM готов
if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', pinImportInit);
    } else {
        // DOM уже загружен, но админка может быть ещё не отрисована
        // Ждём немного
        setTimeout(pinImportInit, 500);
    }
}
