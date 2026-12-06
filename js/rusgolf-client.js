// Shared Rusgolf AГР transport/parser used by the admin and round setup.
// Keep the network/proxy behaviour in one place so both flows interpret the
// official directory's HTML and r.jina.ai markdown responses identically.
//
// Два режима загрузки (см. «Режим «IP игрока»» ниже):
//   • прокси/сервер  — как раньше: Cloud Function rusgolfSearch + публичные
//     CORS-прокси. Запрос к АГР делает чужой сервер.
//   • прямой (direct) — браузер САМ обращается к hcp.rusgolf.ru: запрос уходит
//     с IP игрока, который нажал «Обновить гандикап из АГР». Ни прокси, ни
//     Cloud Function не участвуют. Включается настройкой админа
//     settings/rusgolf/mode = 'direct' (или localStorage pestovo_rg_mode),
//     а на странице раунда — по умолчанию (см. js/round-setup.js).
(function (root) {
    'use strict';

    var SEARCH_BASE = 'https://hcp.rusgolf.ru/public/player/ru/?search=';

    // ── Режим подключения к АГР ─────────────────────────────────────────
    // 'direct'   — прямой запрос из браузера игрока (его собственный IP).
    // 'proxy'    — серверная функция + публичные CORS-прокси (по умолчанию,
    //              обратная совместимость для админки).
    // 'fallback' — сначала прямой запрос, затем прокси (админ может включить,
    //              если из сети клуба АГР не отвечает напрямую).
    var MODES = ['direct', 'proxy', 'fallback'];
    var MODE_KEY = 'pestovo_rg_mode';
    var mode = 'proxy';
    // Откуда взят текущий режим: 'default' | 'stored' | 'server'.
    // Нужно, чтобы страница раунда включала «IP игрока» только когда
    // администратор ничего не выбрал сам.
    var modeOrigin = 'default';

    function normalizeMode(value) {
        var v = String(value || '').trim().toLowerCase();
        return MODES.indexOf(v) !== -1 ? v : '';
    }

    function getMode() { return mode; }

    function setMode(value, origin) {
        var v = normalizeMode(value);
        if (v) {
            mode = v;
            modeOrigin = origin || 'stored';
        }
        return mode;
    }

    /** Режим задан явно (настройкой админа), а не взят по умолчанию. */
    function hasStoredMode() { return modeOrigin !== 'default'; }

    function getModeOrigin() { return modeOrigin; }

    /** Режим из localStorage (админка дублирует настройку локально). */
    function loadStoredMode(scope) {
        scope = scope || root;
        try {
            if (scope && scope.localStorage) {
                var stored = normalizeMode(scope.localStorage.getItem(MODE_KEY));
                if (stored) { mode = stored; modeOrigin = 'stored'; }
            }
        } catch (e) { /* хранилище недоступно */ }
        return mode;
    }

    /**
     * Общая настройка settings/rusgolf/mode (её задаёт администратор).
     * Узел settings читается без авторизации, поэтому режим знает и гость.
     */
    function loadServerMode(scope) {
        scope = scope || root;
        var db = scope && scope.db;
        if (!db || typeof db.ref !== 'function') return Promise.resolve(mode);
        return Promise.resolve()
            .then(function () { return db.ref('settings/rusgolf/mode').once('value'); })
            .then(function (snapshot) {
                var val = snapshot && typeof snapshot.val === 'function' ? snapshot.val() : null;
                var v = normalizeMode(val);
                if (!v) return mode;
                mode = v;
                modeOrigin = 'server';
                try {
                    if (scope.localStorage) scope.localStorage.setItem(MODE_KEY, v);
                } catch (e) { /* приватный режим */ }
                return mode;
            })
            .catch(function () { return mode; });
    }

    function parseHcpValue(value) {
        var cleaned = String(value || '').replace(/\u00a0/g, '').replace(/\s+/g, '');
        if (!cleaned || cleaned === '—' || cleaned === '-') return null;
        cleaned = cleaned.replace(',', '.');
        var num = cleaned.charAt(0) === '+'
            ? -Math.abs(parseFloat(cleaned.substring(1)))
            : parseFloat(cleaned);
        return isNaN(num) ? null : num;
    }

    function makeResult(number, fio, gender, hcp, hcpDate) {
        var parts = String(fio || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
        return {
            number: String(number || '').replace(/\s+/g, '').toUpperCase(),
            fio: String(fio || '').replace(/\s+/g, ' ').trim(),
            lastName: parts[0] || '',
            firstName: parts[1] || '',
            middleName: parts.slice(2).join(' ') || '',
            nameParts: parts,
            gender: /^ж/i.test(String(gender || '').trim()) ? 'women' : 'men',
            genderRaw: String(gender || '').trim(),
            hcp: parseHcpValue(hcp),
            hcpDisplay: String(hcp || '').trim() || '—',
            hcpDate: String(hcpDate || '').trim()
        };
    }

    function parseHtmlTable(html) {
        if (!root.DOMParser) return { valid: false, rows: [] };
        var doc = new root.DOMParser().parseFromString(String(html || ''), 'text/html');
        var tables = doc.querySelectorAll('table');
        var rows = [];
        var foundHeader = false;
        tables.forEach(function (table) {
            var trs = table.querySelectorAll('tr');
            if (!trs.length) return;
            var headerText = (trs[0].textContent || '').toLowerCase();
            if (headerText.indexOf('фамилия') === -1 && headerText.indexOf('фио') === -1) return;
            foundHeader = true;
            trs.forEach(function (tr, index) {
                if (index === 0) return;
                var cells = tr.querySelectorAll('td');
                if (cells.length < 4) return;
                var number = (cells[0].textContent || '').trim();
                if (!/^[A-Za-z]{2}\s?\d{3,}$/.test(number)) return;
                rows.push(makeResult(number, cells[1].textContent, cells[2].textContent,
                    cells[3].textContent, cells[4] ? cells[4].textContent : ''));
            });
        });
        return { valid: foundHeader, rows: rows };
    }

    function parseMarkdownTable(text) {
        var lines = String(text || '').split(/\r?\n/);
        var hasHeader = lines.some(function (line) {
            return /^\|\s*№/.test(line) || (line.indexOf('Фамилия, Имя, Отчество') !== -1 && line.charAt(0) === '|');
        });
        if (!hasHeader) return { valid: false, rows: [] };
        var rows = [];
        lines.forEach(function (line) {
            if (line.charAt(0) !== '|') return;
            var cells = line.split('|').map(function (cell) { return cell.trim(); });
            if (cells.length >= 5 && /^[A-Za-z]{2}\s?\d{3,}$/.test(cells[1]) && /муж|жен/i.test(cells[3])) {
                rows.push(makeResult(cells[1], cells[2], cells[3], cells[4], cells[5] || ''));
            }
        });
        return { valid: true, rows: rows };
    }

    function parseResults(text) {
        if (!text) return { valid: false, rows: [] };
        var value = String(text);
        if (value.indexOf('<table') !== -1 || value.indexOf('<html') !== -1) {
            var html = parseHtmlTable(value);
            if (html.valid) return html;
        }
        return parseMarkdownTable(value);
    }

    // ── Локальный реестр своего клуба ────────────────────────────────────
    // js/agr-registry.js держит список гольфистов «Пестово» из реестра АГР.
    // Для своих игроков он отвечает мгновенно и без сети, поэтому стоит
    // первым каналом: кнопка «Обновить гандикап из АГР» перестаёт зависеть от
    // публичных прокси, которые то живы, то нет («работает через раз»).
    /**
     * Локальные реестры клубов.
     *
     * Раньше база была одна (Пестово) и лежала в PestovoAgrRegistry. Теперь
     * клубов может быть несколько: каждый файл кладёт себя в общий список
     * PestovoAgrRegistries (js/clubs/<key>.js), а PestovoAgrRegistry остаётся
     * ссылкой на Пестово для совместимости.
     */
    function registries() {
        var map = root.PestovoAgrRegistries;
        var list = [];
        if (map && typeof map === 'object') {
            Object.keys(map).forEach(function (key) {
                var reg = map[key];
                if (reg && reg.people && reg.people.length) list.push(reg);
            });
        }
        if (!list.length && root.PestovoAgrRegistry && root.PestovoAgrRegistry.people &&
            root.PestovoAgrRegistry.people.length) {
            list.push(root.PestovoAgrRegistry);
        }
        return list;
    }

    /** Активный клуб — тот, чья страница открыта. */
    function activeRegistry() {
        var key = root.PESTOVO_CLUB || (root.document && root.document.documentElement &&
            root.document.documentElement.getAttribute('data-club')) || '';
        var map = root.PestovoAgrRegistries || {};
        if (key && map[key]) return map[key];
        return registries()[0] || null;
    }

    // Строки всех клубов: поиск одного человека может понадобиться из чужой
    // базы (гость из другого клуба), а номер карты уникален во всём АГР.
    function registryRows() {
        var rows = [];
        registries().forEach(function (reg) {
            if (!reg._rows) {
                reg._rows = reg.people.map(function (person) {
                    var row = makeResult(person.number, person.fio,
                        person.gender === 'women' ? 'Жен.' : 'Муж.',
                        person.hcpRaw, person.hcpDate);
                    row.club = reg.club || '';
                    return row;
                });
            }
            rows = rows.concat(reg._rows);
        });
        return rows;
    }

    /** Сколько игроков в загруженных локальных реестрах (0 — файлы не подключены). */
    function registrySize() { return registryRows().length; }

    // ── Сопоставление ФИО ────────────────────────────────────────────────
    // Одни и те же правила используют админка (js/admin-agr.js) и форма
    // создания раунда: сравнение по частям ФИО в любом порядке («Иван Иванов»
    // = «Иванов Иван Иванович»), а при включённых «Формах имён»
    // (js/name-variants.js, настройка settings/nameMatching) — ещё и формы
    // имени: Наташа = Наталья = Наталия.
    function normalizeName(value) {
        return String(value || '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/gi, ' ').replace(/\s+/g, ' ').trim();
    }

    function nameTokens(value) {
        var normalized = normalizeName(value);
        return normalized ? normalized.split(' ').filter(Boolean) : [];
    }

    function rowNameParts(row) {
        row = row || {};
        var parts = [];
        if (row.fio) parts = nameTokens(row.fio);
        if (!parts.length) parts = nameTokens([row.lastName, row.firstName, row.middleName].filter(Boolean).join(' '));
        return parts;
    }

    /**
     * Насколько ФИО из базы АГР подходит к введённому запросу:
     *   'strong' — совпали имя и фамилия (порядок слов не важен);
     *   'loose'  — совпала фамилия, а имя отличается формой/написанием
     *              (Наташа ≠ Наталья при выключенном автоприменении) — такого
     *              игрока нужно подтвердить вручную, как в админке;
     *   null     — не подходит.
     */
    function matchKind(query, row) {
        var local = nameTokens(query);
        var remote = rowNameParts(row);
        if (local.length < 2 || remote.length < 2) return null;

        // При запросе из 2 слов (имя+фамилия) отчество remote не участвует в
        // матчинге: иначе "Сергей Петров" ошибочно совпадает с "Волощук Сергей
        // Петрович" (отчество "Петрович" похоже на фамилию запроса).
        var remoteCore = (local.length === 2 && remote.length >= 3) ? remote.slice(0, 2) : remote;
        var remoteCoreFull = remoteCore.join(' ');

        var nm = (typeof root.NameVariants !== 'undefined' && root.NameVariants) ? root.NameVariants : null;
        var variant = null;
        if (nm && typeof nm.match === 'function' && nm.isOn && nm.isOn()) {
            variant = nm.match(local[0], local[local.length - 1], remoteCore[0], remoteCore[1] || '',
                local.join(' '), remoteCoreFull);
        }

        var everyLocalInRemote = local.every(function (token) { return remoteCore.indexOf(token) !== -1; });
        var remoteMainInLocal = remote.slice(0, 2).every(function (token) { return local.indexOf(token) !== -1; });
        if (everyLocalInRemote || remoteMainInLocal || variant === 'strong') return 'strong';

        // Fallback: точное совпадение всех токенов запроса в полном ФИО remote,
        // но только если ни один токен запроса не совпал ИСКЛЮЧИТЕЛЬНО с
        // отчеством (index >= 2). Это сохраняет защиту от ложного "Петров"~"Петрович".
        if (local.length === 2 && remote.length >= 3) {
            var everyInFull = local.every(function (token) { return remote.indexOf(token) !== -1; });
            var patronymicOnly = local.some(function (token) {
                return remote.indexOf(token) >= 2 && remoteCore.indexOf(token) === -1;
            });
            if (everyInFull && !patronymicOnly) return 'strong';
        }

        return variant === 'loose' ? 'loose' : null;
    }

    /** Сильное совпадение: в ФИО из базы есть и имя, и фамилия запроса. */
    function namesMatch(query, row) {
        return matchKind(query, row) === 'strong';
    }

    /**
     * Варианты запроса к АГР.
     *
     * Порядок важен. Сайт АГР ищет по ФАМИЛИИ (и по номеру карты), а не по
     * строке «Имя Фамилия»: запрос «Сергей Петров» отдаёт пустую таблицу,
     * «Петров» — находит игрока. Раньше первым шёл ввод как есть, и на каждый
     * такой заведомо пустой запрос тратился целый проход по всем каналам —
     * до фамилии очередь не доходила, а игрок видел «не удалось найти».
     * Поэтому сначала — самое вероятное (фамилия), потом остальное.
     */
    function queryVariants(query, lastNameHint, numberHint) {
        // В запрос идёт исходное написание (регистр сохраняем), нормализация — только для длины.
        var raw = String(query || '').trim().split(/\s+/).filter(Boolean);
        var out = [];
        var push = function (value) {
            var v = String(value || '').trim();
            if (v && out.indexOf(v) === -1) out.push(v);
        };
        var longest = raw.slice().sort(function (a, b) { return b.length - a.length; })[0];
        // Номер карты АГР — самый однозначный запрос из всех (ровно один игрок),
        // если он уже известен из профиля.
        push(numberHint);
        // Фамилия из формы раунда — самый точный вариант по ФИО.
        push(lastNameHint);
        if (raw.length >= 2) {
            if (longest && longest.length >= 3) push(longest);
            push(raw.slice().reverse().join(' '));
        }
        push(String(query || '').trim());
        return out;
    }

    function dedupeRows(rows) {
        var seen = {}, out = [];
        (rows || []).forEach(function (row) {
            if (!row) return;
            var key = String(row.number || '') || (normalizeName(row.fio) + '|' + row.hcp);
            if (seen[key]) return;
            seen[key] = true;
            out.push(row);
        });
        return out;
    }

    // opts: { timeoutMs, gender, number, mode, budgetMs }
    // mode: 'fallback' (по умолчанию: сервер + браузер игрока параллельно,
    //       затем свой прокси и публичные посредники) | 'direct' (только
    //       браузер игрока) | 'proxy' (только сервер и посредники)
    // budgetMs: общий бюджет времени на весь поиск (по умолчанию 25 с).
    // → { rows, matches, unique, status: 'ok'|'none'|'ambiguous', queries,
    //     transport, debug }
    //
    // Почему параллельно и с бюджетом: раньше транспорты перебирались строго
    // по очереди со своими таймаутами (25 с × 3 варианта ФИО), и на телефоне
    // кнопка висела 30–70 секунд, а потом писала «недоступен». При этом сайт
    // АГР в браузере открывался: читать его мешает CORS, а не сеть. Теперь
    // серверная функция (ей CORS не мешает) и прямой запрос из браузера
    // стартуют одновременно, выигрывает первый ответ.
    var DEFAULT_BUDGET_MS = 25000;

    function searchByName(query, opts) {
        opts = opts || {};
        var variants = queryVariants(query, opts.lastName, opts.number);
        if (!variants.length) {
            return Promise.resolve({ rows: [], matches: [], unique: null, status: 'none', queries: [], transport: 'none', debug: [] });
        }
        var wanted = normalizeMode(opts.mode) || mode;
        var budgetMs = (opts.budgetMs > 0) ? opts.budgetMs : DEFAULT_BUDGET_MS;
        var debug = [];
        var usedTransport = '';
        var found = [];
        // Написание, на котором нашлись совпадения: по нему же решаем, точное
        // это совпадение или нет (см. matchKind ниже).
        var matchedVariant = '';
        // Офлайн (в PWA это обычный случай — приложение открывается без сети)
        // отличается от «АГР не отвечает»: игроку нужно другое сообщение.
        if (typeof root.navigator !== 'undefined' && root.navigator && root.navigator.onLine === false) {
            var offlineError = rgError('offline', root.currentLang === 'en' ? 'offline' : 'нет сети');
            offlineError.debug = debug;
            throw offlineError;
        }
        // Сколько каналов реально ответили (даже пустой таблицей). Нужно, чтобы
        // отличать «ответили, но игрока нет» от «не ответил никто»: во втором
        // случае перебирать другие написания ФИО бессмысленно и дорого.
        var answeredCount = 0;

        // Транспорт из публичного API: страницы и тесты могут подменить
        // PestovoRusgolf.fetchViaProxy, поиск по ФИО продолжит работать.
        var baseTransport = (root.PestovoRusgolf && root.PestovoRusgolf.fetchViaProxy) || fetchViaProxy;
        // Страница/тесты могут подменить fetchViaProxy своим транспортом —
        // тогда он идёт отдельным каналом, а не подменяет всю схему.
        var overriddenProxy = typeof baseTransport === 'function' && baseTransport !== fetchViaProxy;

        // Полный список транспортов. Каждый — независимый канал: запускаются
        // одновременно, выигрывает первый, у которого есть совпадение по ФИО.
        var ALL = {
            // Локальный реестр клуба: без сети, мгновенно. Ищется по всем
            // написаниям сразу (подстрока по ФИО и номеру карты), поэтому
            // дальше идти не нужно, если игрок найден здесь.
            local: function (variant, tIdx, tOpts) {
                var rows = registryRows();
                if (!rows.length) return Promise.reject(new Error('no local registry'));
                void variant; void tIdx; void tOpts;
                usedTransport = usedTransport || 'local';
                return Promise.resolve({ rows: rows, proxy: 'local-registry', local: true });
            },
            server: function (variant, tIdx, tOpts) {
                return fetchViaServer(variant, tOpts).then(function (r) { usedTransport = usedTransport || 'server'; return r; });
            },
            custom: function (variant, tIdx, tOpts) {
                return fetchViaCustomProxy(variant, tOpts).then(function (r) { usedTransport = usedTransport || 'custom-proxy'; return r; });
            },
            direct: function (variant, tIdx, tOpts) {
                return fetchDirect(variant, tOpts).then(function (r) {
                    usedTransport = usedTransport || ((r && r.proxy === 'server') ? 'server' : 'direct');
                    return r;
                });
            },
            // Публичные CORS-посредники — отдельным каналом (раньше были спрятаны
            // внутри fetchViaProxy и до них доходило только последовательно).
            public: function (variant, tIdx, tOpts) {
                if (typeof root.fetch !== 'function') return Promise.reject(new Error('fetch unavailable'));
                return fetchViaPublicProxies(variant, tIdx, tOpts).then(function (r) { usedTransport = usedTransport || 'proxy'; return r; });
            },
            // JSONP-канал: грузится тегом <script>, поэтому не зависит ни от CORS,
            // ни от того, загрузился ли SDK функций (частая причина отказа в PWA).
            jsonp: function (variant, tIdx, tOpts) {
                if (!root.document || typeof root.document.createElement !== 'function') {
                    return Promise.reject(new Error('no document'));
                }
                return fetchViaJsonp(SEARCH_BASE + encodeURIComponent(variant), tOpts && tOpts.timeoutMs)
                    .then(function (r) { usedTransport = usedTransport || 'jsonp'; return r; });
            },
            // Резервный «старый» путь целиком (своя логика внутри fetchViaProxy) —
            // подключается только если всё остальное промолчало.
            proxy: function (variant, tIdx, tOpts) {
                return baseTransport(variant, tIdx, tOpts).then(function (r) { usedTransport = usedTransport || 'proxy'; return r; });
            }
        };

        // ВСЕ каналы стартуют одновременно (одна волна).
        //
        // В 1.178.0 здесь было две волны: публичные прокси ждали, пока
        // закончится первая волна. Это оказалось регрессией: серверная функция
        // не задеплоена, браузерный канал упирается в CORS и добивает остаток
        // таймаута на <script> — и прокси, которые раньше работали параллельно
        // с сервером (и давали ответ на компьютере), уже не успевали в бюджет.
        // Кнопка перестала работать везде. Теперь снова как в рабочей версии:
        // всё параллельно, у каждого канала свой короткий таймаут, выигрывает
        // первый с совпадением по ФИО.
        function plan() {
            if (wanted === 'direct') return ['direct'];
            // Страница или тесты подменили fetchViaProxy своим транспортом —
            // у него своя логика (админка, мок), и он единственный канал.
            if (overriddenProxy) return ['proxy'];
            // В режиме 'proxy' браузер игрока намеренно не участвует: так этот
            // режим и задумывался (админка, сеть клуба без прямого доступа),
            // но публичные прокси — часть этого режима.
            // Локальный реестр — первым и в любом режиме: он не зависит ни от
            // CORS, ни от деплоя функций, ни от публичных прокси.
            return (wanted === 'proxy')
                ? ['local', 'server', 'custom', 'public', 'jsonp', 'proxy']
                : ['local', 'server', 'direct', 'custom', 'public', 'jsonp'];
        }

        // Номер карты АГР — самодостаточный признак: если он известен, игрока
        // надо находить по нему даже когда ФИО в форме записано иначе (или с
        // опечаткой). Раньше номер только подсказывал выбор между уже
        // найденными по имени, поэтому ошибка в фамилии при известном номере
        // давала «игрок не найден».
        function numberMatch(row) {
            if (!opts.number || !row) return false;
            var want = String(opts.number).replace(/\s+/g, '').toUpperCase();
            return String(row.number || '').replace(/\s+/g, '').toUpperCase() === want;
        }

        function matchesOf(rows) {
            return (rows || []).filter(function (row) {
                if (!row) return false;
                if (numberMatch(row)) return true;
                return row.hcp != null && !!matchKind(query, row);
            });
        }

        function recordFailure(variant, name, error) {
            var kind = classifyError(error);
            // «своего прокси нет» и «функции нет» — не сбои сети, а отсутствие
            // канала: в журнале помечаем отдельно, чтобы не путать.
            var message = String((error && error.message) || error || '');
            if (name === 'custom' && message === 'no custom proxy') return;
            debug.push({ variant: variant, transport: name, kind: kind, message: message });
        }

        /**
         * Один проход по каналам для одного написания ФИО.
         *
         * Раньше здесь были «параллельные» сервер+браузер и строгая очередь для
         * остальных. На телефоне это и ломалось: серверной функции может не быть,
         * прямой fetch упирается в CORS, script-тег висит до собственного
         * таймаута — и очередь до прокси просто не доходила за отведённое время.
         * Теперь каналы внутри волны стартуют одновременно, каждый со своим
         * коротким таймаутом, а результат берётся от первого, где нашлось
         * совпадение по ФИО.
         */
        function raceOn(names, variant, tOpts) {
            return new Promise(function (resolve) {
                if (!names.length) { resolve(null); return; }
                var done = false;
                var pending = names.length;
                // Отдельный предохранитель волны: если один канал завис (на
                // телефоне это обычное дело — <script> на чужой домен может
                // висеть минутами), волна не должна держать всю кнопку до
                // общего бюджета. По этому таймеру переходим к следующей.
                var waveTimer = setTimeout(function () {
                    if (done) return;
                    done = true;
                    resolve(null);
                }, (tOpts && tOpts.timeoutMs > 0 ? tOpts.timeoutMs : 8000) + 1200);
                var finish = function (value) {
                    clearTimeout(waveTimer);
                    resolve(value);
                };
                names.forEach(function (name) {
                    Promise.resolve()
                        .then(function () { return ALL[name](variant, 0, tOpts); })
                        .then(function (result) {
                            if (done) return;
                            var m = matchesOf(result && result.rows);
                            // Пустой <script>-ответ данными не считается.
                            if (!(result && result.empty)) answeredCount++;
                            pending--;
                            if (m.length) {
                                done = true;
                                matchedVariant = variant;
                                found = found.concat(m);
                                finish(result);
                                return;
                            }
                            if (pending === 0) { done = true; finish(null); }
                        })
                        .catch(function (error) {
                            recordFailure(variant, name, error);
                            pending--;
                            if (!done && pending === 0) { done = true; finish(null); }
                        });
                });
            });
        }

        function quest(variant) {
            // Свой прокси админа редко настроен и отвечает мгновенно — ему
            // можно и секунду. Публичные прокси и сервер — тоже коротко, чтобы
            // не съедать бюджет одним медленным каналом.
            var tOpts = { timeoutMs: Math.max(2500, Math.min(6000, budgetMs)) };
            var answeredBefore = answeredCount;
            return raceOn(plan(), variant, tOpts).then(function (result) {
                if (result || found.length) return result;
                // false = «каналы ответили данными, игрока нет» (тогда имеет
                // смысл другое написание ФИО), null = «данных не пришло ни от
                // кого». Пустой ответ <script>-канала и все CORS-ошибки — это
                // не «ответ», поэтому повторяем набор каналов на следующем
                // написании, а не сдаёмся на первом же.
                return answeredCount > answeredBefore ? false : null;
            });
        }

        /**
         * «Никто не ответил» — это сбой связи, а не «игрок не найден». Если
         * среди написаний ФИО остались ещё не опрошенные (например, ещё не
         * пробовали полное «Имя Фамилия»), даём им шанс: на мобильной сети один
         * канал может отказать на «Воробьев» и ответить на «Владимир Воробьев».
         */
        function retryMissingSpellings() {
            var left = variants.filter(function (v) { return tried.indexOf(v) === -1; });
            if (!left.length) return Promise.resolve(null);
            // Каждое написание помечаем опробованным ДО запроса: иначе при
            // очередном «никто не ответил» список «осталось попробовать» не
            // уменьшался и рекурсия шла бесконечно (OOM в тестах).
            var variant = left[0];
            tried.push(variant);
            return quest(variant).then(function (result) {
                if (found.length) return result;
                return retryMissingSpellings();
            });
        }

        // Перебор написаний ФИО. Останавливаемся, когда нашлись совпадения.
        // Если же ни один канал НЕ ответил (null), следующее написание
        // бессмысленно: оно упрётся в те же мёртвые каналы и просто съест
        // бюджет — на этом и висел телефон. Поэтому в таком случае сразу
        // выходим и отдаём ошибку наверх.
        var tried = [];
        function runVariants(index) {
            if (index >= variants.length) return Promise.resolve(false);
            tried.push(variants[index]);
            return Promise.resolve()
                .then(function () { return quest(variants[index]); })
                .then(function (result) {
                    if (found.length) return true;
                    if (result === null) return retryMissingSpellings().then(function (late) {
                        return !!(late && found.length);
                    });
                    // Ответ был, но игрока нет — пробуем другое написание.
                    return runVariants(index + 1);
                });
        }

        var work = Promise.resolve().then(function () { return runVariants(0); }).then(function () {
            return true;
        });

        var budgetTimer = null;
        var budget = new Promise(function (resolve) {
            budgetTimer = setTimeout(function () {
                var err = rgError('timeout', root.currentLang === 'en' ? 'timeout' : 'таймаут');
                err.debug = debug;
                resolve(err);
            }, budgetMs);
        });

        return Promise.race([work, budget]).then(function (res) {
            clearTimeout(budgetTimer);
            if (res && res.__rgKind === 'timeout') {
                // Успели что-то найти до дедлайна — этого достаточно.
                if (!found.length) throw res;
            }
            var matches = dedupeRows(found);
            if (opts.gender) {
                var byGender = matches.filter(function (row) { return !row.gender || row.gender === opts.gender; });
                if (byGender.length) matches = byGender;
            }
            if (opts.number) {
                var normalizedNumber = String(opts.number).replace(/\s+/g, '').toUpperCase();
                var byNumber = matches.filter(function (row) {
                    return String(row.number || '').replace(/\s+/g, '').toUpperCase() === normalizedNumber;
                });
                if (byNumber.length) matches = byNumber;
            }
            // Точные совпадения — первыми: человек выбирает из понятного списка,
            // как в админке (вкладка «RUSGOLF» → «Найти»).
            // Сравниваем с написанием, которое реально дало ответ: если игрок
            // найден по фамилии «Анохина», то сверять надо с «Анохина», а не
            // с исходным «Имя Фамилия» из формы — иначе точное совпадение
            // превращалось в «выберите из списка» на ровном месте.
            // «Сильное» совпадение ищем по обоим написаниям: вариант мог быть
            // одной фамилией (по ней matchKind всегда слабый — нужно минимум
            // два слова), тогда точность определяется исходным ФИО.
            var strongOf = function (q) {
                return matches.filter(function (row) { return matchKind(q, row) === 'strong'; });
            };
            var exact = matchedVariant ? strongOf(matchedVariant) : [];
            if (!exact.length) exact = strongOf(query);
            // Совпадение по номеру карты — точное по определению: номер
            // уникален, ФИО при этом может быть записано иначе.
            matches.forEach(function (row) {
                if (numberMatch(row) && exact.indexOf(row) === -1) exact.push(row);
            });
            var matchQuery = exact.length ? (matchKind(query, exact[0]) === 'strong' ? query : (matchedVariant || query)) : (matchedVariant || query);
            matches.sort(function (a, b) {
                var ka = matchKind(matchQuery, a) === 'strong' ? 0 : 1;
                var kb = matchKind(matchQuery, b) === 'strong' ? 0 : 1;
                return ka - kb;
            });
            var unique = exact.length === 1 ? exact[0] : null;
            return {
                rows: dedupeRows(found),
                matches: matches,
                exact: exact,
                unique: unique,
                status: !matches.length ? 'none' : (unique ? 'ok' : 'ambiguous'),
                queries: variants,
                // Через что реально получен ответ: 'server' (наша функция),
                // 'custom-proxy' (прокси админа), 'direct' (браузер игрока,
                // его IP), 'proxy' (публичные посредники).
                transport: usedTransport || 'none',
                // Почему не ответили предыдущие транспорты (для консоли).
                debug: debug
            };
        }, function (error) {
            clearTimeout(budgetTimer);
            throw error;
        });
    }

    function buildProxyList() {
        var proxies = [];
        var custom = '';
        try { custom = (root.localStorage.getItem('pestovo_rg_proxy') || '').trim(); } catch (e) { /* storage is optional */ }
        if (custom && custom.indexOf('{url}') !== -1) {
            proxies.push({ name: 'custom', build: function (target) { return custom.replace('{url}', encodeURIComponent(target)); } });
        }
        // Порядок — по реальной вероятности ответа из браузера.
        //
        // corsproxy.org и everyorigin убраны: в консоли они стабильно падают с
        // «No 'Access-Control-Allow-Origin' header» — они не отдают CORS вообще,
        // то есть как transport их нельзя использовать в принципе, только зря
        // занимали бюджет.
        proxies.push({ name: 'r.jina.ai', build: function (target) { return 'https://r.jina.ai/' + target; } });
        proxies.push({ name: 'codetabs', build: function (target) { return 'https://api.codetabs.com/v1/proxy?quest=' + encodeURIComponent(target); } });
        proxies.push({ name: 'allorigins-raw', build: function (target) { return 'https://api.allorigins.win/raw?url=' + encodeURIComponent(target); } });
        proxies.push({ name: 'cors.isomorphic-git', build: function (target) { return 'https://cors.isomorphic-git.org/' + target; } });
        proxies.push({ name: 'thingproxy', build: function (target) { return 'https://thingproxy.freeboard.io/fetch/' + target; } });
        proxies.push({ name: 'whateverorigin', build: function (target) { return 'https://cors-anywhere.herokuapp.com/' + target; } });
        return proxies;
    }

    // JSONP — обходит CORS (загружается как <script>). Основной fallback для github.io.
    function fetchViaJsonp(target, timeoutMs) {
        function jsonpOnce(name, buildUrl) {
            return new Promise(function (resolve, reject) {
                var done = false;
                var cbName = '__pestovoRusgolfJsonp_' + Date.now() + '_' + Math.floor(Math.random() * 1000000);
                var script = root.document && root.document.createElement ? root.document.createElement('script') : null;
                var timer = setTimeout(function () { cleanup(); if (!done) { done = true; reject(new Error('jsonp timeout')); } }, timeoutMs || 12000);
                function cleanup() {
                    clearTimeout(timer);
                    try { delete root[cbName]; } catch (e) { root[cbName] = undefined; }
                    if (script && script.parentNode) script.parentNode.removeChild(script);
                }
                root[cbName] = function (data) {
                    if (done) return;
                    done = true;
                    cleanup();
                    var contents = '';
                    if (data && typeof data === 'object') contents = data.contents || data.body || data.responseText || '';
                    else if (typeof data === 'string') contents = data;
                    if (!contents) { reject(new Error('jsonp empty')); return; }
                    var parsed = parseResults(contents);
                    if (!parsed.valid) { reject(new Error('jsonp unparseable')); return; }
                    resolve({ rows: parsed.rows, proxy: name });
                };
                if (!script) { cleanup(); reject(new Error('no document')); return; }
                script.src = buildUrl(cbName);
                script.onerror = function () { if (done) return; done = true; cleanup(); reject(new Error('jsonp error')); };
                (root.document.head || root.document.body || root.document.documentElement).appendChild(script);
            });
        }
        // JSONP грузится тегом <script>: CORS не нужен вовсе. Поэтому здесь и
        // allorigins /get с callback, и codetabs (он умеет отдавать JSON с
        // callback). Именно этот канал спасает, когда fetch-прокси блокируются.
        var endpoints = [
            { name: 'allorigins-jsonp', url: function (cb) { return 'https://api.allorigins.win/get?url=' + encodeURIComponent(target) + '&callback=' + encodeURIComponent(cb); } },
            { name: 'allorigins-jsonp2', url: function (cb) { return 'https://api.allorigins.win/get?url=' + encodeURIComponent(target) + '&callback=' + encodeURIComponent(cb) + '&disableCache=true'; } },
            { name: 'codetabs-jsonp', url: function (cb) { return 'https://api.codetabs.com/v1/proxy?quest=' + encodeURIComponent(target) + '&callback=' + encodeURIComponent(cb); } }
        ];
        return new Promise(function (resolve, reject) {
            var failed = 0;
            var done = false;
            endpoints.forEach(function (ep) {
                jsonpOnce(ep.name, ep.url).then(function (r) { if (!done) { done = true; resolve(r); } }).catch(function () {
                    failed++;
                    if (!done && failed >= endpoints.length) { done = true; reject(new Error('jsonp all failed')); }
                });
            });
        });
    }

    // ── Прямой запрос к АГР из браузера игрока ───────────────────────────
    // Главный смысл: запрос к hcp.rusgolf.ru уходит с IP того, кто нажал
    // кнопку, — ни наш сервер, ни публичные прокси его не пересылают.
    // Сайт АГР обычно не отдаёт CORS-заголовки, поэтому:
    //   1) пробуем обычный fetch (если АГР/сеть разрешают CORS — ответ сразу);
    //   2) если нет — грузим адрес как <script> (JSONP/script-тег): так
    //      cross-origin ресурс тянет сам браузер игрока, а не сервер;
    //   3) если в HTML-таблицу не пускают и скрипт useless — остаётся
    //      серверная функция, но её вызывает только явный fallback.
    var directCache = {};

    function directTimeout(opts) {
        return (opts && opts.timeoutMs > 0) ? opts.timeoutMs : 12000;
    }

    // ── Классификация ошибок ────────────────────────────────────────────────
    // Главная путаница, которая и давала игроку «АГР недоступен», когда сайт
    // на телефоне открывается: браузер физически не может ПРОЧИТАТЬ чужой
    // сайт без CORS-заголовков (TypeError: Failed to fetch), и это не «АГР
    // недоступен», а «браузеру не разрешили прочитать ответ». Различаем:
    //   'network' — запрос вообще не ушёл (нет сети, DNS, таймаут);
    //   'cors'    — запрос ушёл, ответ не читается (обычное поведение АГР);
    //   'http'    — сайт ответил ошибкой;
    //   'empty'   — сайт ответил страницей без таблицы результатов.
    function classifyError(error) {
        var message = String((error && error.message) || error || '');
        if (error && error.__rgKind) return error.__rgKind;
        if (/HTTP \d+/.test(message)) return 'http';
        if (/unparseable|empty|no results/i.test(message)) return 'empty';
        if (/timeout|aborted|AbortError|network|Failed to fetch|Load failed|CORS/i.test(message)) return 'network';
        return 'network';
    }

    function rgError(kind, message) {
        var err = new Error(message || kind);
        err.__rgKind = kind;
        return err;
    }

    // В Safari (iOS, в т.ч. PWA) вызов fetch, снятого с window без привязки,
    // падает с «Illegal invocation». На десктопном Chrome это работает, поэтому
    // канал выглядел «живым» только там. Привязываем всегда.
    function rootFetch() {
        if (typeof root.fetch !== 'function') return null;
        // Привязываем КАЖДЫЙ раз: fetch могут подменить (полифилл, тесты,
        // Service Worker-обвязка), и закэшированная привязка указывала бы на
        // старую функцию.
        try { return root.fetch.bind(root); } catch (e) { return root.fetch; }
    }

    function fetchDirectOnce(target, timeoutMs) {
        var fetchFn = rootFetch();
        if (!fetchFn) return Promise.reject(new Error('fetch unavailable'));
        var controller = typeof root.AbortController === 'function' ? new root.AbortController() : null;
        var timer = setTimeout(function () { if (controller) controller.abort(); }, timeoutMs);
        var init = controller ? { signal: controller.signal, credentials: 'omit', mode: 'cors' } : { credentials: 'omit', mode: 'cors' };
        return Promise.resolve()
            .then(function () { return fetchFn(target, init); })
            .then(function (response) {
                if (!response || !response.ok) throw new Error('HTTP ' + (response && response.status));
                return response.text();
            })
            .then(function (text) {
                var parsed = parseResults(text);
                if (!parsed.valid) throw new Error('unparseable direct response');
                return { rows: parsed.rows, proxy: 'direct' };
            })
            .finally(function () { clearTimeout(timer); });
    }

    /**
     * Только НАША серверная функция (Cloud Function rusgolfSearch). Никаких
     * сторонних прокси: данные идёт наш сервер → сайт АГР. Нужна как тихий
     * запасной путь, если сайт АГР не разрешил прямой запрос из браузера.
     * -> { rows, proxy: 'server' }
     */
    // Регион функции (firebase.functions() по умолчанию us-central1).
    var FUNCTION_ORIGIN = 'https://us-central1-livescore-b77e4.cloudfunctions.net/';

    /**
     * Вызов callable-функции обычным fetch (формат протокола callable:
     * POST {data:{…}} → {result:{…}}). Нужен как страховка: в PWA на iOS
     * бандл firebase-functions-compat иногда не догружается (офлайн-старт,
     * блокировка сторонних скриптов), и тогда pestovoFunctions() отклоняется —
     * раньше это навсегда убивало серверный канал. Заголовок Authorization
     * берём у текущей сессии Firebase, как это делает сам SDK.
     */
    function serverViaHttp(query, timeoutMs) {
        var fetchFn = rootFetch();
        if (!fetchFn) return Promise.reject(rgError('unavailable', 'fetch unavailable'));
        var tokenPromise = Promise.resolve();
        try {
            var user = root.auth && root.auth.currentUser;
            if (user && typeof user.getIdToken === 'function') tokenPromise = user.getIdToken();
        } catch (e) { tokenPromise = Promise.resolve(); }
        var controller = typeof root.AbortController === 'function' ? new root.AbortController() : null;
        var timer = setTimeout(function () { if (controller) controller.abort(); }, timeoutMs || 12000);
        return tokenPromise
            .catch(function () { return null; })
            .then(function (token) {
                var headers = { 'Content-Type': 'application/json' };
                if (token) headers.Authorization = 'Bearer ' + token;
                return fetchFn(FUNCTION_ORIGIN + 'rusgolfSearch', {
                    method: 'POST',
                    headers: headers,
                    body: JSON.stringify({ data: { query: query } }),
                    signal: controller ? controller.signal : undefined
                });
            })
            .then(function (response) {
                return response.json().catch(function () { return null; }).then(function (json) {
                    if (response.status === 404) throw rgError('unavailable', 'rusgolfSearch is not deployed');
                    if (!response.ok) {
                        var message = String((json && json.error && json.error.message) || ('HTTP ' + response.status));
                        if (response.status === 401 || response.status === 403) throw rgError('auth', message);
                        throw new Error(message);
                    }
                    return json;
                });
            })
            .then(function (json) {
                var html = json && json.result && json.result.html;
                var parsed = parseResults(html);
                if (!parsed.valid) throw rgError('empty', 'unparseable server response');
                return { rows: parsed.rows, proxy: 'server' };
            })
            .finally(function () { clearTimeout(timer); });
    }

    function fetchViaServer(query, opts) {
        var fnFactory = typeof root.pestovoFunctions === 'function' ? root.pestovoFunctions : null;
        var q = String(query || '').trim();
        if (!q) return Promise.reject(rgError('empty', 'empty query'));
        var timeoutMs = (opts && opts.timeoutMs > 0) ? opts.timeoutMs : 12000;
        // Если SDK функций недоступен — не сдаёмся, а идём в функцию напрямую.
        if (!fnFactory) return serverViaHttp(q, timeoutMs);
        return Promise.resolve()
            .then(function () { return fnFactory(); })
            .then(function (fns) { return fns.httpsCallable('rusgolfSearch')({ query: q }); })
            .then(function (res) {
                var parsed = parseResults(res && res.data && res.data.html);
                if (!parsed.valid) throw rgError('empty', 'unparseable server response');
                return { rows: parsed.rows, proxy: 'server' };
            }, function (error) {
                // not-found = функция не задеплоена — это отдельный, самый
                // вероятный случай (workflow деплоил только hosting).
                var code = String((error && error.code) || '');
                var message = String((error && error.message) || '');
                if (/not-found|NOT_FOUND/i.test(code + ' ' + message)) {
                    throw rgError('unavailable', 'rusgolfSearch is not deployed');
                }
                // SDK не загрузился/не инициализировался — пробуем тот же вызов
                // напрямую по HTTP, прежде чем считать канал мёртвым.
                if (/функци.*не загрузился|not available|unavailable|failed-precondition|network-request-failed/i.test(code + ' ' + message)
                    || /firebase\.functions/i.test(message)) {
                    return serverViaHttp(q, timeoutMs);
                }
                throw error;
            });
    }

    // Прокси администратора (settings/rusgolf/proxy, localStorage pestovo_rg_proxy):
    // шаблон вида https://my-proxy.example.com/?target={url}. Ставится первым
    // среди «посредников» — если клуб поднял свой прокси, публичные не нужны.
    function fetchViaCustomProxy(query, opts) {
        var custom = '';
        try { custom = (root.localStorage.getItem('pestovo_rg_proxy') || '').trim(); } catch (e) { /* storage optional */ }
        if (!custom || custom.indexOf('{url}') === -1) return Promise.reject(new Error('no custom proxy'));
        var target = SEARCH_BASE + encodeURIComponent(String(query || '').trim());
        var fetchFn = rootFetch();
        if (!fetchFn) return Promise.reject(new Error('fetch unavailable'));
        var controller = typeof root.AbortController === 'function' ? new root.AbortController() : null;
        var timeoutMs = (opts && opts.timeoutMs > 0) ? opts.timeoutMs : 15000;
        var timer = setTimeout(function () { if (controller) controller.abort(); }, timeoutMs);
        return Promise.resolve()
            .then(function () { return fetchFn(custom.replace('{url}', encodeURIComponent(target)), controller ? { signal: controller.signal } : undefined); })
            .then(function (response) {
                if (!response || !response.ok) throw new Error('HTTP ' + (response && response.status));
                return response.text();
            })
            .then(function (text) {
                var parsed = parseResults(text);
                if (!parsed.valid) throw new Error('unparseable proxy response');
                return { rows: parsed.rows, proxy: 'custom-proxy' };
            })
            .finally(function () { clearTimeout(timer); });
    }

    /**
     * Запрос к АГР напрямую из браузера пользователя (его IP).
     * opts: { timeoutMs, cacheMs, allowServerFallback }
     * Порядок в режиме direct:
     *   1) fetch из браузера игрока (его IP) — основной путь;
     *   2) если сайт АГР не отдал CORS-заголовки — тот же адрес грузит
     *      браузер игрока тегом <script> (запрос всё равно с его IP);
     *   3) и только если браузер не смог вовсе — тихо спросим нашу
     *      серверную функцию, чтобы игрок всё равно увидел гандикап.
     * Игроку ни на одном шаге ничего не показывается и никуда не предлагается
     * переходить — никаких прокси и ссылок «зайдите на сайт АГР».
     * -> { rows, proxy: 'direct' | 'direct-cache' | 'direct-script' | 'server' }
     */
    function fetchDirect(query, opts) {
        var q = String(query || '').trim();
        if (!q) return Promise.reject(new Error('empty query'));
        var cacheMs = (opts && opts.cacheMs >= 0) ? opts.cacheMs : 60 * 1000;
        var cached = directCache[q];
        if (cached && cacheMs && Date.now() - cached.at < cacheMs) {
            return Promise.resolve({ rows: cached.rows, proxy: 'direct-cache' });
        }
        // Внутри searchByName сервер идёт отдельным транспортом ДО браузера,
        // поэтому по умолчанию из fetchDirect его повторно не зовём.
        var allowServer = !!(opts && opts.allowServerFallback === true);
        var target = SEARCH_BASE + encodeURIComponent(q);
        var remember = function (result) {
            directCache[q] = { rows: result.rows, at: Date.now() };
            return result;
        };
        return fetchDirectOnce(target, directTimeout(opts)).then(remember, function () {
            // Первый путь не прошёл (CORS/сеть) — пробуем script-тег: браузер
            // игрока сам обращается к АГР, просто без чтения HTML-ответа.
            return fetchDirectViaScript(target, Math.min(2000, directTimeout(opts))).then(function (result) {
                if (result && result.rows && result.rows.length) return remember(result);
                // Ответа-таблицы нет: страница АГР отработала, но её HTML
                // браузеру не прочитать (CORS). Это НЕ сбой соединения:
                // возвращаем пустой результат, и searchByName сам решит,
                // куда идти дальше (сервер он уже пробовал параллельно).
                return result;
            }, function (err) {
                // Даже script-тег не загрузился — вот это уже «нет соединения».
                if (!allowServer) throw err;
                return fetchViaServer(q).then(remember);
            });
        });
    }

    /**
     * Загрузка страницы АГР тегом <script>. Если АГР отдаёт JSON/JSONP —
     * разберём его; если HTML — ответ не читается (это не ошибка: запрос
     * уже был сделан с IP игрока), сообщаем наверх пустым результатом,
     * чтобы вызывающий код не показывал игроку никаких «зайдите на сайт».
     */
    function fetchDirectViaScript(target, timeoutMs) {
        return new Promise(function (resolve, reject) {
            if (!root.document || typeof root.document.createElement !== 'function') {
                reject(new Error('no document')); return;
            }
            var done = false;
            var script = root.document.createElement('script');
            // Мобильная сеть медленная: раньше тег висел 12 секунд и один этот
            // канал съедал весь бюджет поиска, так что очередь до прокси не
            // доходила. Ограничиваем его тем же коротким таймаутом, что и fetch.
            var timer = setTimeout(function () { finish(new Error('direct script timeout')); },
                (timeoutMs > 0) ? timeoutMs : 12000);
            function finish(err, value) {
                if (done) return;
                done = true;
                clearTimeout(timer);
                if (script.parentNode) script.parentNode.removeChild(script);
                if (err) reject(err); else resolve(value);
            }
            script.async = true;
            script.src = target;
            // ВАЖНО: onload у тега <script> на чужой домен срабатывает и тогда,
            // когда загрузился не скрипт, а HTML-страница АГР: браузер молча
            // ничего не исполняет. Данных такой «ответ» не несёт, поэтому
            // помечаем его как пустой и не даём поиску принять это за
            // «канал ответил, игрока нет» — иначе одна эта ветка обрывала
            // весь поиск, хотя прокси в этот момент ещё работали.
            script.onload = function () { finish(null, { rows: [], proxy: 'direct-script', empty: true }); };
            script.onerror = function () { finish(new Error('direct script error')); };
            try {
                (root.document.head || root.document.body || root.document.documentElement).appendChild(script);
            } catch (e) { finish(e); }
        });
    }

    // Сначала пробуем серверную функцию rusgolfSearch (без CORS). При успехе
    // прокси не трогаем. При сбое/отсутствии — fetch-прокси и JSONP параллельно.
    function fetchViaProxy(query, attempt, opts) {
        var fnFactory = typeof root.pestovoFunctions === 'function' ? root.pestovoFunctions : null;
        var q = String(query || '').trim();
        var target = SEARCH_BASE + encodeURIComponent(q);
        var perProxyMs = (opts && opts.timeoutMs > 0) ? opts.timeoutMs : 25000;
        if (!q) return Promise.reject(new Error('empty query'));

        // opts.direct === true — явный запрос «с IP игрока», без прокси.
        if (opts && opts.direct) return fetchDirect(q, opts);

        function fallback() {
            return new Promise(function (resolve, reject) {
                var failed = 0;
                var done = false;
                var attempts = [
                    fetchViaPublicProxies(query, attempt, opts),
                    fetchViaJsonp(target, perProxyMs)
                ];
                attempts.forEach(function (p) {
                    Promise.resolve(p).then(function (result) {
                        if (done) return;
                        done = true;
                        resolve(result);
                    }).catch(function () {
                        failed++;
                        if (!done && failed >= attempts.length) {
                            done = true;
                            reject(new Error(root.currentLang === 'en'
                                ? 'RUSGOLF is unavailable. Try again later.'
                                : 'RUSGOLF недоступен. Попробуйте позже.'));
                        }
                    });
                });
            });
        }

        if (!fnFactory) return fallback();
        return Promise.resolve()
            .then(function () { return fnFactory(); })
            .then(function (fns) { return fns.httpsCallable('rusgolfSearch')({ query: q }); })
            .then(function (res) {
                var parsed = parseResults(res && res.data && res.data.html);
                if (!parsed.valid) throw new Error('unparseable server response');
                return { rows: parsed.rows, proxy: 'server' };
            })
            .catch(function () { return fallback(); });
    }

    function fetchViaPublicProxies(query, attempt, opts) {
        opts = opts || {};
        var perProxyMs = opts.timeoutMs > 0 ? opts.timeoutMs : 25000;
        var target = SEARCH_BASE + encodeURIComponent(String(query || '').trim());
        var proxies = buildProxyList();
        var fetchFn = rootFetch();
        if (!fetchFn) return Promise.reject(new Error('Fetch is unavailable'));
        if (!proxies.length) return Promise.reject(new Error('No Rusgolf proxies configured'));
        return new Promise(function (resolve, reject) {
            var done = false;
            var failed = 0;
            var controllers = [];
            var timers = [];
            function finish() {
                controllers.forEach(function (c) { if (c) { try { c.abort(); } catch (e) { /* уже завершён */ } } });
                timers.forEach(function (t) { clearTimeout(t); });
            }
            proxies.forEach(function (proxy) {
                var controller = typeof root.AbortController === 'function' ? new root.AbortController() : null;
                controllers.push(controller);
                timers.push(setTimeout(function () { if (controller) controller.abort(); }, perProxyMs));
                fetchFn(proxy.build(target), { signal: controller ? controller.signal : undefined })
                    .then(function (response) {
                        if (!response.ok) throw new Error('HTTP ' + response.status);
                        return response.text();
                    })
                    .then(function (text) {
                        var parsed = parseResults(text);
                        if (!parsed.valid) throw new Error('unparseable response');
                        if (done) return;
                        done = true;
                        finish();
                        resolve({ rows: parsed.rows, proxy: proxy.name });
                    })
                    .catch(function () {
                        failed++;
                        if (!done && failed >= proxies.length) {
                            done = true;
                            finish();
                            reject(new Error(root.currentLang === 'en'
                                ? 'All Rusgolf search proxies are unavailable.'
                                : 'Все прокси поиска АГР недоступны.'));
                        }
                    });
            });
        });
    }

    root.PestovoRusgolf = {
        SEARCH_BASE: SEARCH_BASE,
        MODES: MODES,
        getMode: getMode,
        setMode: setMode,
        hasStoredMode: hasStoredMode,
        getModeOrigin: getModeOrigin,
        loadStoredMode: loadStoredMode,
        loadServerMode: loadServerMode,
        parseHcpValue: parseHcpValue,
        makeResult: makeResult,
        parseResults: parseResults,
        normalizeName: normalizeName,
        nameTokens: nameTokens,
        namesMatch: namesMatch,
        queryVariants: queryVariants,
        registryRows: registryRows,
        registrySize: registrySize,
        registries: registries,
        activeRegistry: activeRegistry,
        searchByName: searchByName,
        buildProxyList: buildProxyList,
        fetchViaServer: fetchViaServer,
        serverViaHttp: serverViaHttp,
        fetchViaCustomProxy: fetchViaCustomProxy,
        fetchDirect: fetchDirect,
        fetchViaProxy: fetchViaProxy
    };
})(typeof window !== 'undefined' ? window : globalThis);
