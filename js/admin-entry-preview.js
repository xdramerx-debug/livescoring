// js/admin-entry-preview.js — мобильный предпросмотр экрана игры в админке (1.189.0).
//
// Зачем. До 1.189.0 админка показывала «макет» экрана ввода счёта, собранный
// отдельной разметкой (pestovoScoreEntryMockHTML): он не совпадал с настоящим
// setup-round.html (иная структура, нет #save-hole-btn и панели клавиатуры) и
// не имел ширины телефона, поэтому правила @media(max-width:560px) в нём не
// срабатывали. Админ видел одно, игрок на телефоне — другое.
//
// Теперь предпросмотр — это НАСТОЯЩАЯ страница setup-round.html в iframe
// шириной телефона: та же разметка (#active-scoring-view), тот же список CSS в
// том же порядке, те же медиазапросы. Мы только:
//   1. заполняем заглушками то, что на телефоне пишет js/live.js (лунки, имена,
//      счёт, темп игры, сводка группы), не меняя разметку;
//   2. применяем черновик настроек админки (компоновка, акцент, размер цифр,
//      порядок блоков, видимость элементов) теми же атрибутами, что и
//      pestovoApplyScoringDisplay в js/utils.js.
//
// Поэтому предпросмотр нельзя «разъехать» с телефоном: изменился
// setup-round.html или CSS — предпросмотр это покажет без правок здесь.
(function () {
    'use strict';

    var TEMPLATE_URL = 'setup-round.html';
    var WIDTHS = [360, 390, 430];
    var STAGE_HEIGHT = 720;
    var MODES = { group: 'group', single: 'single' };

    var watchStage = null;
    var templateCache = null;
    var templateLoading = null;
    // Черновики обоих редакторов экрана ввода: 'scoring' и 'tournamentScoring'.
    var drafts = {};
    var view = { width: 390, mode: MODES.group, scope: 'scoring' };

    function isEn() {
        return typeof currentLang !== 'undefined' && currentLang === 'en';
    }
    function txt(ru, en) { return isEn() ? en : ru; }
    function escapeAttr(value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    // ── Шаблон: настоящая страница, прочитанная один раз ──────────────────
    function loadTemplate() {
        if (templateCache) return Promise.resolve(templateCache);
        if (templateLoading) return templateLoading;
        // jsdom/офлайн: без fetch предпросмотр просто не рисуется, панель
        // остаётся со сводкой — страница админки работать не перестаёт.
        if (typeof fetch !== 'function') return Promise.resolve(null);
        templateLoading = fetch(TEMPLATE_URL, { credentials: 'same-origin', cache: 'no-store' })
            .then(function (response) {
                if (!response.ok) throw new Error('HTTP ' + response.status);
                return response.text();
            })
            .then(function (text) {
                var doc = new DOMParser().parseFromString(text, 'text/html');
                var scoring = doc.getElementById('active-scoring-view');
                if (!scoring) throw new Error('нет #active-scoring-view');
                scoring.classList.remove('hidden');
                var main = doc.getElementById('pv-main');
                var nav = doc.getElementById('main-nav');
                var head = doc.getElementById('page-head');
                templateCache = {
                    styles: Array.prototype.map.call(
                        doc.querySelectorAll('link[rel="stylesheet"]'),
                        function (link) { return link.getAttribute('href'); }
                    ).filter(Boolean),
                    inline: Array.prototype.map.call(doc.querySelectorAll('head style'), function (style) {
                        return style.textContent;
                    }),
                    bodyClass: doc.body ? doc.body.className : 'round-setup-page score-compact',
                    mainClass: main ? main.className : 'container',
                    mainStyle: main ? (main.getAttribute('style') || '') : '',
                    nav: nav ? nav.outerHTML : '',
                    head: head ? head.outerHTML : '',
                    scoring: scoring.outerHTML
                };
                return templateCache;
            })
            .catch(function (error) {
                templateLoading = null;
                console.warn('[entry-preview] не удалось прочитать ' + TEMPLATE_URL, error);
                return null;
            });
        return templateLoading;
    }

    function previewDocument(template) {
        // Ровно тот же набор и порядок CSS, что в <head> setup-round.html:
        // style → theme-v2 → product-ux → design-presets → entry-scorecard →
        // шрифты → clarity → pr164 → pr164-adapter.
        var links = template.styles.map(function (href) {
            return '<link rel="stylesheet" href="' + escapeAttr(href) + '">';
        }).join('');
        return '<!DOCTYPE html><html lang="' + (isEn() ? 'en' : 'ru') + '"><head><meta charset="utf-8">' +
            '<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">' +
            links +
            '<style>' + template.inline.join('\n') + '</style>' +
            '<style>' +
                '*,*::before,*::after{transition:none!important;animation:none!important;scroll-behavior:auto!important;}' +
                'html,body{overflow-x:hidden;}' +
                '.pv-skip-link{display:none!important;}' +
            '</style>' +
            '</head><body class="' + escapeAttr(template.bodyClass) + ' round-active is-entry-preview">' +
            template.nav + template.head +
            '<main class="' + escapeAttr(template.mainClass) + '" id="pv-main" style="' + escapeAttr(template.mainStyle) + '">' +
                template.scoring +
            '</main></body></html>';
    }

    // ── Заглушки вместо данных раунда (структура js/live.js) ──────────────
    function holeParOf(hole) {
        return typeof holePar === 'function' ? holePar(hole) : 4;
    }
    function resultClass(score, par) {
        if (typeof holeResClass === 'function') return holeResClass(score, par);
        return '';
    }
    function scoreSquareHTML(score, par) {
        var n = parseInt(score, 10) || 0;
        var cls = resultClass(n, par);
        return '<span class="entry-score-square' + (cls ? ' sq-' + cls.slice(2) : '') + '">' +
            '<span class="score-gross">' + (n > 0 ? n : '—') + '</span></span>';
    }
    function fillDemoData(doc, lang) {
        var en = lang === 'en';
        var hole = 4;
        var par = holeParOf(hole);
        var nav = doc.getElementById('play-holes-nav');
        if (nav) {
            var out = '';
            for (var h = 1; h <= 18; h++) {
                var done = h < hole;
                var holePar = holeParOf(h);
                var cls = 'hole-btn';
                if (h === hole) cls += ' active cur-blink';
                if (done) cls += ' verified';
                out += '<button type="button" class="' + cls + '" tabindex="-1" aria-label="' +
                    (en ? 'Hole ' : 'Лунка ') + h + '">' +
                    '<span class="entry-hole-number">' + h + '<small>' + (en ? 'Par ' : 'Пар ') + holePar + '</small></span>' +
                    scoreSquareHTML(done ? holePar + 1 : 0, holePar) +
                '</button>';
            }
            nav.innerHTML = out;
        }
        var label = doc.getElementById('my-player-name-title');
        if (label) label.textContent = (en ? 'My score: ' : 'Мой счёт: ') + (en ? 'Ivan Petrov' : 'Иван Петров');
        var markLabel = doc.getElementById('mark-player-name');
        if (markLabel) markLabel.textContent = (en ? "Player's score: " : 'Счёт игрока: ') + (en ? 'Anna Petrova' : 'Анна Петрова');
        var myDisp = doc.getElementById('my-disp');
        if (myDisp) myDisp.innerHTML = scoreSquareHTML(3, par);
        var markDisp = doc.getElementById('mark-disp');
        if (markDisp) markDisp.innerHTML = scoreSquareHTML(4, par);
        var verify = doc.getElementById('play-verify-status');
        if (verify) {
            verify.innerHTML = '<div class="verify-ok">✅ ' + (en
                ? 'Hole ' + hole + ' score confirmed & finalized by both sides (4)'
                : 'Счёт на лунке ' + hole + ' подтверждён и зафиксирован обеими сторонами (4 уд.)') + '</div>';
        }
        var pace = doc.getElementById('group-pace-assistant');
        if (pace) {
            pace.innerHTML = '<div class="pace-assistant pace-state-ok" style="--pace-color:#2ecc71;">' +
                '<div class="pace-assistant-header"><strong><i class="fas fa-stopwatch"></i> ' +
                    (en ? 'Pace of play' : 'Темп игры') + '</strong>' +
                    '<span class="pace-status-label">' + (en ? 'on schedule' : 'в графике') + '</span></div>' +
                '<div class="pace-assistant-grid">' +
                    '<div><span>' + (en ? 'Current hole' : 'Текущая лунка') + '</span><b>№' + hole + '</b></div>' +
                    '<div><span>' + (en ? 'Completed' : 'Пройдено') + '</span><b>3/18</b></div>' +
                    '<div><span>' + (en ? 'Delay' : 'Отставание') + '</span><b>+0</b></div>' +
                '</div>' +
                '<div class="pace-assistant-deadline"><i class="fas fa-clock"></i> ' +
                    (en ? 'Hole deadline' : 'Дедлайн лунки') + ': <b>11:42</b></div>' +
            '</div>';
        }
        var compact = doc.getElementById('play-group-summary-compact');
        if (compact) {
            compact.innerHTML =
                '<div class="gs-compact-row"><span class="gs-compact-name">' + (en ? 'Ivan Petrov' : 'Иван Петров') + '</span>' +
                    '<span class="gs-compact-score"><b>19</b><span class="s-ov">+1</span></span></div>' +
                '<div class="gs-compact-row"><span class="gs-compact-name">' + (en ? 'Anna Petrova' : 'Анна Петрова') + '</span>' +
                    '<span class="gs-compact-score"><b>18</b><span class="s-ev">E</span></span></div>';
        }
        var holeEl = doc.getElementById('play-hole');
        if (holeEl) holeEl.textContent = String(hole);
        var parEl = doc.getElementById('play-par');
        if (parEl) parEl.textContent = String(par);
        var distEl = doc.getElementById('play-dist');
        if (distEl) distEl.textContent = '356';
        var deadlineEl = doc.getElementById('play-deadline');
        if (deadlineEl) deadlineEl.textContent = '11:42';
        // Компактная шапка раунда: на телефоне её пишет updateScoringHeader.
        var title = doc.getElementById('page-title');
        if (title) title.textContent = (en ? 'Pestovo • Hole ' : 'Пестово • Лунка ') + hole;
        var sub = doc.getElementById('page-sub');
        if (sub) {
            sub.innerHTML = '<span class="scoring-progress"><i class="fas fa-flag"></i> ' + hole + '/18</span>' +
                '<span class="scoring-hole-meta">Par <b>' + par + '</b> <span style="opacity:.45">•</span> 356 ' +
                (en ? 'm' : 'м') + '</span>';
        }
    }

    // ── Настройки админки внутри предпросмотра ────────────────────────────
    function effectiveDraftScope(scope) {
        return scope === 'tournamentScoring' ? 'tournamentScoring' : 'scoring';
    }
    function currentDraft(scope) {
        var key = effectiveDraftScope(scope);
        return drafts[key] || drafts.scoring || null;
    }
    function applyOrder(doc, order) {
        var list = Array.isArray(order) && order.length ? order : ['info', 'holes', 'input'];
        doc.querySelectorAll('.score-entry:not([data-entry-preview])').forEach(function (root) {
            var blocks = Array.prototype.slice.call(root.children).filter(function (element) {
                return element.hasAttribute('data-entry-block');
            });
            list.map(function (key) {
                return blocks.filter(function (element) { return element.getAttribute('data-entry-block') === key; })[0];
            }).filter(Boolean).forEach(function (element) { root.appendChild(element); });
        });
    }
    function applyVisibility(doc, visible) {
        visible = visible || {};
        doc.querySelectorAll('[data-screen-display="scoring"][data-display-key]').forEach(function (element) {
            var key = element.getAttribute('data-display-key');
            var show = key === 'input' || key === 'myScore' ? true : visible[key] !== false;
            if (show) element.removeAttribute('data-display-hidden');
            else element.setAttribute('data-display-hidden', 'true');
        });
    }
    function applyMode(doc, mode) {
        var panel = doc.getElementById('dual-score-panel');
        var marker = doc.getElementById('marker-input-container');
        if (!panel || !marker) return;
        if (mode === MODES.single) {
            marker.classList.add('hidden');
            panel.classList.add('single');
        } else {
            marker.classList.remove('hidden');
            panel.classList.remove('single');
        }
    }
    function translateFrame(doc) {
        if (!isEn() || typeof I18N === 'undefined' || !I18N.en) return;
        var dict = I18N.en;
        doc.querySelectorAll('[data-i18n]').forEach(function (element) {
            var value = dict[element.getAttribute('data-i18n')];
            if (value) element.textContent = value;
        });
        ['title', 'aria-label', 'placeholder'].forEach(function (attr) {
            doc.querySelectorAll('[data-i18n-' + attr + ']').forEach(function (element) {
                var value = dict[element.getAttribute('data-i18n-' + attr)];
                if (value) element.setAttribute(attr, value);
            });
        });
    }
    function applyState(frame, scope) {
        var doc = frame && frame.contentDocument;
        if (!doc || !doc.body) return;
        var draft = currentDraft(scope) || {};
        var lang = isEn() ? 'en' : 'ru';
        fillDemoData(doc, lang);
        translateFrame(doc);
        doc.body.setAttribute('data-score-input', 'stepper');
        doc.querySelectorAll('.score-entry:not([data-entry-preview])').forEach(function (root) {
            root.setAttribute('data-entry-layout', draft.layout || 'classic');
            root.setAttribute('data-entry-accent', draft.accent || 'gold');
            root.setAttribute('data-entry-size', draft.scoreSize || 'normal');
            // Раздельный счёт на телефоне — сразу в кадре, до сохранения.
            root.setAttribute('data-entry-mobile-split', draft.mobileSplit || 'auto');
        });
        applyOrder(doc, draft.order);
        applyVisibility(doc, draft.visible);
        var dualPanel = doc.getElementById('dual-score-panel');
        if (dualPanel) {
            if (draft.visible && draft.visible.markerScore === false) dualPanel.setAttribute('data-display-marker-hidden', 'true');
            else dualPanel.removeAttribute('data-display-marker-hidden');
        }
        applyMode(doc, view.mode);
        // Как applyNavHeight на телефоне: отступы страницы считаются от реальной
        // высоты компактной шапки, иначе sticky-заголовок уедет на 14px.
        try {
            var nav = doc.getElementById('main-nav');
            if (nav) doc.documentElement.style.setProperty('--nav-h', nav.getBoundingClientRect().height + 'px');
        } catch (e) { console.warn('[entry-preview] nav height', e); }
    }

    // ── Разметка предпросмотра ────────────────────────────────────────────
    function toolbarHTML() {
        var widths = WIDTHS.map(function (width) {
            return '<button type="button" class="entry-preview__btn' + (view.width === width ? ' is-active' : '') + '"' +
                ' aria-pressed="' + (view.width === width ? 'true' : 'false') + '"' +
                ' data-act="setPestovoEntryPreviewWidth" data-arg="' + width + '">' + width + ' px</button>';
        }).join('');
        var modes = [
            ['group', txt('Групповой раунд', 'Group round')],
            ['single', txt('Одиночный раунд', 'Single round')]
        ].map(function (item) {
            return '<button type="button" class="entry-preview__btn' + (view.mode === item[0] ? ' is-active' : '') + '"' +
                ' aria-pressed="' + (view.mode === item[0] ? 'true' : 'false') + '"' +
                ' data-act="setPestovoEntryPreviewMode" data-arg="' + item[0] + '">' + item[1] + '</button>';
        }).join('');
        return '<div class="entry-preview__toolbar">' +
            '<div class="entry-preview__group" role="group" aria-label="' + escapeAttr(txt('Ширина экрана телефона', 'Phone screen width')) + '">' + widths + '</div>' +
            '<div class="entry-preview__group" role="group" aria-label="' + escapeAttr(txt('Режим раунда', 'Round mode')) + '">' + modes + '</div>' +
        '</div>';
    }
    function headHTML() {
        return '<div class="entry-preview__head"><i class="fas fa-mobile-screen" aria-hidden="true"></i> ' +
            escapeAttr(txt('Так экран игры выглядит на телефоне игрока', 'How the game screen looks on a player phone')) +
        '</div>';
    }

    // Узкий экран админки (телефон самого админа) уже корпуса телефона:
    // масштабируем корпус, чтобы он влезал целиком, а не обрезался справа.
    // Внутри iframe при этом остаётся настоящая ширина 360/390/430px, поэтому
    // медиазапросы по-прежнему считаются от правильного размера.
    function fitDevice(device) {
        var stage = device.querySelector('.entry-preview__stage');
        var phone = device.querySelector('.entry-phone');
        if (!stage || !phone) return;
        phone.style.transform = '';
        phone.style.transformOrigin = '';
        stage.style.height = '';
        stage.style.justifyContent = '';
        var available = stage.clientWidth;
        var needed = phone.offsetWidth;
        if (!available || !needed || needed <= available) return;
        // Вписываем корпус по левому верхнему углу: содержимое не обрезается
        // ни слева (центрирование сжатого блока), ни справа (переполнение).
        var scale = Math.max(0.5, available / needed);
        phone.style.transformOrigin = 'top left';
        phone.style.transform = 'scale(' + scale + ')';
        stage.style.justifyContent = 'flex-start';
        stage.style.height = Math.ceil(phone.offsetHeight * scale) + 'px';
    }
    function fitAll() {
        devices().forEach(fitDevice);
    }

    function devices() {
        return Array.prototype.slice.call(document.querySelectorAll('.entry-preview'));
    }

    function refresh(scope) {
        devices().forEach(function (device) {
            var host = device.closest('[data-entry-preview-host]');
            var hostScope = host ? host.getAttribute('data-entry-preview-host') : 'scoring';
            if (scope && hostScope !== scope) return;
            var frame = device.querySelector('iframe');
            if (frame) applyState(frame, hostScope);
        });
    }

    function syncToolbar() {
        devices().forEach(function (device) {
            device.querySelectorAll('[data-act="setPestovoEntryPreviewWidth"]').forEach(function (button) {
                var active = parseInt(button.getAttribute('data-arg'), 10) === view.width;
                button.classList.toggle('is-active', active);
                button.setAttribute('aria-pressed', active ? 'true' : 'false');
            });
            device.querySelectorAll('[data-act="setPestovoEntryPreviewMode"]').forEach(function (button) {
                var active = button.getAttribute('data-arg') === view.mode;
                button.classList.toggle('is-active', active);
                button.setAttribute('aria-pressed', active ? 'true' : 'false');
            });
            var frame = device.querySelector('iframe');
            if (frame) {
                frame.style.width = view.width + 'px';
                var screen = frame.parentElement;
                if (screen) screen.style.width = view.width + 'px';
            }
            // Ширина телефона изменилась — пересчитываем масштаб корпуса.
            if (typeof fitDevice === 'function') fitDevice(device);
        });
    }

    // Публичное API для js/admin-display.js.
    // pestovoEntryPreviewUpdate — перерисовать предпросмотр под текущий черновик.
    function updatePreview(scope, draft) {
        if (scope) drafts[effectiveDraftScope(scope)] = draft || null;
        refresh(scope && scope === 'tournamentScoring' ? 'tournamentScoring' : null);
    }
    function setWidth(width) {
        width = parseInt(width, 10);
        if (WIDTHS.indexOf(width) === -1) return;
        view.width = width;
        syncToolbar();
        if (typeof vib === 'function') vib(15);
    }
    function setMode(mode) {
        if (!MODES[mode]) return;
        view.mode = mode;
        syncToolbar();
        refresh();
        if (typeof vib === 'function') vib(15);
    }

    window.pestovoEntryPreviewUpdate = updatePreview;
    window.pestovoEntryPreviewHosts = function (scope) {
        return scope === 'scoring' ? 'score-entry-display-preview' : 'tn-score-display-preview';
    };
    // Возвращает разметку телефона для панели предпросмотра. Админ-панель
    // вставляет её рядом со сводкой: iframe создаётся один раз на вкладку, и
    // дальше настройки применяются к нему напрямую (см. pestovoMountEntryPreview).
    window.pestovoEntryPreviewHTML = function () {
        return '<div class="entry-preview">' + headHTML() + toolbarHTML() +
            '<div class="entry-preview__stage"></div>' +
            '<p class="entry-preview__hint">' + escapeAttr(txt(
                'Настоящий экран ввода счёта (setup-round.html) в ширине телефона: те же блоки, отступы и медиазапросы, что у игрока. Настройки выше применяются к предпросмотру сразу, до сохранения.',
                'The real score-entry screen (setup-round.html) at phone width: same blocks, spacing and media queries as for players. The settings above apply to the preview immediately, before saving'
            )) + '</p></div>';
    };
    // Создаёт iframe внутри уже вставленной разметки (один раз) и сразу
    // применяет к нему черновик. Повторные вызовы только обновляют настройки.
    window.pestovoMountEntryPreview = function (scope) {
        var key = effectiveDraftScope(scope);
        var host = document.getElementById(key === 'tournamentScoring' ? 'tn-score-display-preview' : 'score-entry-display-preview');
        if (!host) return;
        host.setAttribute('data-entry-preview-host', key);
        var device = host.querySelector('.entry-preview');
        if (!device) return;
        var stage = device.querySelector('.entry-preview__stage');
        if (stage && stage.querySelector('iframe')) {
            applyState(stage.querySelector('iframe'), key);
            syncToolbar();
            return;
        }
        loadTemplate().then(function (template) {
            if (!template) {
                if (stage) {
                    stage.innerHTML = '<p class="entry-preview__error">' + escapeAttr(txt(
                        'Не удалось загрузить setup-round.html для предпросмотра.',
                        'Could not load setup-round.html for the preview.'
                    )) + '</p>';
                }
                return;
            }
            if (!stage || stage.querySelector('iframe')) return;
            var phone = document.createElement('div');
            phone.className = 'entry-phone';
            var screen = document.createElement('div');
            screen.className = 'entry-phone__screen';
            screen.style.width = view.width + 'px';
            var iframe = document.createElement('iframe');
            iframe.className = 'entry-phone__frame';
            iframe.title = txt('Предпросмотр экрана игры на телефоне', 'Phone preview of the game screen');
            iframe.setAttribute('data-entry-preview-frame', key);
            iframe.style.width = view.width + 'px';
            iframe.style.height = STAGE_HEIGHT + 'px';
            iframe.addEventListener('load', function () {
                applyState(iframe, key);
                fitDevice(host.querySelector('.entry-preview'));
            });
            iframe.srcdoc = previewDocument(template);
            screen.appendChild(iframe);
            phone.appendChild(screen);
            stage.appendChild(phone);
            if (typeof watchStage === 'function') watchStage(stage);
            fitDevice(host.querySelector('.entry-preview'));
            // Первый кадр раскладки: ширина stage окончательная только после
            // того, как браузер посчитал flex-контейнер.
            if (typeof requestAnimationFrame === 'function') {
                requestAnimationFrame(function () { fitDevice(host.querySelector('.entry-preview')); });
            }
        });
    };
    // Запасной текст, если скрипт предпросмотра не подключён (старый кэш):
    // панель не должна оставаться пустой без объяснения.
    window.pestovoEntryPreviewUnavailable = function () {
        return '<p class="entry-preview__error">' + escapeAttr(txt(
            'Мобильный предпросмотр недоступен: обновите страницу админки (Ctrl/Cmd+Shift+R).',
            'The phone preview is unavailable: reload the admin page (Ctrl/Cmd+Shift+R).'
        )) + '</p>';
    };
    window.setPestovoEntryPreviewWidth = setWidth;
    window.setPestovoEntryPreviewMode = setMode;
    window.pestovoEntryPreviewApply = function () { refresh(); };
    window.pestovoEntryPreviewRefreshLanguage = function () { refresh(); };

    // Пересчёт масштаба корпуса при изменении окна/колонки админки.
    if (typeof window.addEventListener === 'function') window.addEventListener('resize', fitAll);
    if (typeof ResizeObserver === 'function') {
        var stageObserver = new ResizeObserver(function () { fitAll(); });
        watchStage = function (stage) { try { stageObserver.observe(stage); } catch (e) { console.warn('[entry-preview] observe', e); } };
    }

    // Кнопки предпросмотра — через делегирование (data-act), как весь админ-UI.
    if (typeof pestovoOnAction === 'function') {
        // Аргументы приходят из data-arg — их ровно один (ширина или режим).
        pestovoOnAction('setPestovoEntryPreviewWidth', function (width) { setWidth(width); });
        pestovoOnAction('setPestovoEntryPreviewMode', function (mode) { setMode(mode); });
    }
})();
