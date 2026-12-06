// js/admin-club-base.js — локальная база клуба в админке.
//
// Три вещи в одном месте (вкладка RUSGOLF → карточка «База клуба»):
//   1. обновление базы по запросу — тянем состав клуба из реестра АГР прямо
//      сейчас, без ожидания ночного расписания;
//   2. настройки автообновления (settings/rusgolf/auto): включено, время по
//      Москве, клуб. Само расписание живёт в GitHub Actions
//      (.github/workflows/agr-club-registry.yml), настройка его документирует;
//   3. добавление игроков клуба в список игроков сайта — тем же путём, что и
//      кнопка «Добавить» в результатах поиска АГР (js/admin-agr.js).
//
// Зависимости: PestovoRusgolf (клиент АГР), PestovoAgrRegistry (файл базы),
// rgCreateNewPlayerFromAgr/rgFindLocalMatch/rgUpdateHcpOf (js/admin-agr.js),
// db (Realtime Database), toast.
(function (root) {
    'use strict';

    var SETTINGS_PATH = 'settings/rusgolf/auto';
    var CLUBS_PATH = 'settings/rusgolf/clubs';
    var REGISTRY_PATH = 'js/agr-registry.js';
    var DEFAULTS = { enabled: true, time: '00:00', club: 'Пестово' };
    var MAX_PAGES = 40;

    // ── активный клуб ────────────────────────────────────────────────────
    // Каждый клуб — отдельная база: свой файл (js/agr-registry.js у Пестово,
    // js/clubs/<key>.js у остальных), своя запись в settings/rusgolf/clubs/<key>,
    // свои настройки и своя страница (clubs.html?club=<key>).
    // Пестово — основной клуб: на его ключ привязаны исторические ключи
    // localStorage и поле club в карточке.
    var MAIN_KEY = 'pestovo';

    function storageGet(key) {
        try { return localStorage.getItem(key); } catch (e) { return null; }
    }
    function storageSet(key, value) {
        try { localStorage.setItem(key, value); } catch (e) { console.warn('[silent]', e); }
    }

    /** Ключ клуба для путей: то же правило, что в сборщике. */
    function clubKey(club) {
        var map = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z',
            и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's',
            т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y',
            ь: '', э: 'e', ю: 'yu', я: 'ya' };
        var slug = String(club || '').toLowerCase().split('').map(function (ch) {
            if (/[a-z0-9]/.test(ch)) return ch;
            return map[ch] !== undefined ? map[ch] : '-';
        }).join('').replace(/-+/g, '-').replace(/^-|-$/g, '');
        return slug || 'club';
    }

    function normClub(name) {
        return String(name || '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
    }

    /** Активный клуб: ?club=<key> в адресе, иначе последний выбранный, иначе Пестово. */
    function activeKey() {
        var fromUrl = '';
        try {
            fromUrl = new URLSearchParams(root.location.search).get('club') || '';
        } catch (e) { fromUrl = ''; }
        return fromUrl || storageGet('pestovo_rg_active_club') || MAIN_KEY;
    }

    function setActiveKey(key) {
        if (!key) return;
        storageSet('pestovo_rg_active_club', key);
    }

    /** Запись клуба в локальном списке (может быть не загружена файлом). */
    function clubMeta(key) {
        var map = root.PestovoAgrRegistries || {};
        var fromFile = map[key];
        var local = localClubs()[key];
        if (fromFile) {
            return {
                key: key,
                club: fromFile.club || (local && local.club) || key,
                file: fromFile.file || (local && local.file) || '',
                loaded: true
            };
        }
        if (local) {
            return { key: key, club: local.club || key, file: local.file || '', loaded: false };
        }
        return { key: key, club: key, file: '', loaded: false };
    }

    /** Список клубов: загруженные файлом + добавленные в админке. */
    function localClubs() {
        try {
            return JSON.parse(storageGet('pestovo_rg_clubs') || '{}') || {};
        } catch (e) { return {}; }
    }

    function saveLocalClubs(map) {
        storageSet('pestovo_rg_clubs', JSON.stringify(map || {}));
    }

    /** Все клубы для выпадающего списка. */
    function allClubs() {
        var out = {};
        out[MAIN_KEY] = { key: MAIN_KEY, club: DEFAULTS.club, file: 'js/agr-registry.js', main: true };
        Object.keys(localClubs()).forEach(function (k) { out[k] = Object.assign({}, out[k], localClubs()[k]); });
        var map = root.PestovoAgrRegistries || {};
        Object.keys(map).forEach(function (k) {
            out[k] = Object.assign({}, out[k], {
                key: k, club: map[k].club || (out[k] && out[k].club) || k,
                file: map[k].file || (out[k] && out[k].file) || '', loaded: true
            });
        });
        return out;
    }

    /** Реестр активного клуба (или null, если файл не подключён). */
    function currentRegistry() {
        var map = root.PestovoAgrRegistries || {};
        var key = currentKey;
        if (map[key]) return map[key];
        if (key === MAIN_KEY && root.PestovoAgrRegistry) return root.PestovoAgrRegistry;
        return null;
    }

    function currentMeta() { return clubMeta(currentKey); }

    var currentKey = activeKey();
    var pendingFile = '';

    // Настройки живут и на сервере (settings/rusgolf/clubs/<key>/auto), и
    // локально — чтобы карточка открывалась мгновенно и работала без сети.
    // У каждого клуба свои ключи: у Пестово — исторические pestovo_rg_auto_*,
    // у остальных — pestovo_rg_auto_<key>_*, иначе переключение клуба меняло
    // бы чужие настройки.
    function lsKey(name) { return 'pestovo_rg_auto_' + name; }
    function clubLsKey(name) {
        return currentKey === MAIN_KEY ? lsKey(name) : lsKey(currentKey + '_' + name);
    }

    function autoPath() {
        return currentKey === MAIN_KEY ? SETTINGS_PATH : 'settings/rusgolf/clubs/' + currentKey + '/auto';
    }

    function getSettings() {
        var out = { enabled: DEFAULTS.enabled, time: DEFAULTS.time, club: currentMeta().club || DEFAULTS.club };
        ['enabled', 'time', 'club'].forEach(function (key) {
            try {
                var v = localStorage.getItem(clubLsKey(key));
                if (v !== null && v !== '') out[key] = (key === 'enabled') ? v === '1' : v;
            } catch (e) { console.warn('[silent]', e); }
        });
        // Новый клуб только что создан: имя всегда берём из карточки клуба,
        // а не из старых настроек.
        if (!out.club) out.club = currentMeta().club || DEFAULTS.club;
        return out;
    }

    function setSettingsLocal(cfg) {
        try {
            localStorage.setItem(clubLsKey('enabled'), cfg.enabled ? '1' : '0');
            localStorage.setItem(clubLsKey('time'), cfg.time);
            localStorage.setItem(clubLsKey('club'), cfg.club);
        } catch (e) { console.warn('[silent]', e); }
    }

    // ── переключение и создание клубов ───────────────────────────────────

    /**
     * Сохранённые новые клубы (кроме Пестово) — из settings/rusgolf/clubs.
     * Файл базы у них появляется только после первой сборки, поэтому список
     * держим отдельно: иначе созданный клуб пропадал бы при перезагрузке.
     */
    function loadClubsFromServer() {
        if (typeof db === 'undefined') return Promise.resolve(null);
        return db.ref(CLUBS_PATH).once('value').then(function (sn) {
            var v = sn && typeof sn.val === 'function' ? sn.val() : null;
            if (!v) return null;
            var local = localClubs();
            Object.keys(v).forEach(function (key) {
                if (key === MAIN_KEY) return;
                var item = v[key] || {};
                local[key] = {
                    key: key,
                    club: item.club || (item.auto && item.auto.club) || local[key] && local[key].club || key,
                    file: item.file || (local[key] && local[key].file) || '',
                    createdAt: item.createdAt || (local[key] && local[key].createdAt) || 0
                };
            });
            saveLocalClubs(local);
            return local;
        }).catch(function () { return null; });
    }

    function renderClubSelect() {
        var select = document.getElementById('rg-club-select');
        if (!select) return;
        var clubs = allClubs();
        var keys = Object.keys(clubs).sort(function (a, b) {
            if (a === MAIN_KEY) return -1;
            if (b === MAIN_KEY) return 1;
            return String(clubs[a].club).localeCompare(String(clubs[b].club), 'ru');
        });
        var html = keys.map(function (key) {
            var c = clubs[key];
            var mark = c.loaded ? '' : ' — ' + t('нет базы', 'no base');
            return '<option value="' + esc(key) + '"' + (key === currentKey ? ' selected' : '') + '>' +
                esc(c.club) + mark + '</option>';
        }).join('');
        select.innerHTML = html;
        select.value = currentKey;
    }

    /** Сменить активный клуб: перерисовать карточку под него. */
    function rgClubSwitch(which) {
        var key = which && which.value !== undefined ? which.value : which;
        if (!key || key === currentKey) return;
        currentKey = String(key);
        setActiveKey(currentKey);
        lastDiff = null;
        playersQuery = '';
        playersShown = PLAYERS_PAGE;
        var searchEl = document.getElementById('rg-club-search');
        if (searchEl) searchEl.value = '';
        var progressEl = document.getElementById('rg-club-progress');
        if (progressEl) progressEl.innerHTML = '';
        // Сначала подтягиваем файл базы (если он есть), потом показываем.
        loadClubFile(currentMeta().file).then(function () {
            renderClubSelect();
            loadAutoSettings();
        });
    }

    /** Создать клуб: имя → ключ → запись в settings/rusgolf/clubs. */
    function rgClubCreate(title) {
        var data = title && title.value !== undefined ? title : null;
        var input = data || document.getElementById('rg-club-new-name');
        var name = ((input && input.value) || '').trim();
        if (!name) {
            if (typeof toast === 'function') {
                toast(t('Введите название клуба', 'Enter the club name'), 'warn');
            }
            return;
        }
        var key = clubKey(name);
        var clubs = allClubs();
        var local = localClubs();
        var clash = Object.keys(clubs).filter(function (k) { return k === key; });
        if (clash.length && normClub(clubs[clash[0]].club) !== normClub(name)) {
            if (typeof toast === 'function') {
                toast(t('Похожее название уже есть: ', 'A similar club already exists: ') + clubs[clash[0]].club, 'error');
            }
            return;
        }
        var file = 'js/clubs/' + key + '.js';
        local[key] = { key: key, club: name, file: file, createdAt: Date.now() };
        saveLocalClubs(local);
        if (typeof db !== 'undefined') {
            db.ref(CLUBS_PATH + '/' + key).update({
                club: name, key: key, file: file, createdAt: Date.now(),
                createdBy: (typeof currentUserData !== 'undefined' && currentUserData && currentUserData.name) || ''
            }).catch(function () { /* офлайн — локально уже создан */ });
        }
        if (input) input.value = '';
        currentKey = key;
        setActiveKey(key);
        renderClubSelect();
        loadAutoSettings();
        if (typeof toast === 'function') {
            toast('✅ ' + t('Клуб создан: ', 'Club created: ') + name +
                '. ' + t('Нажмите «Обновить базу по запросу».', 'Press “Refresh the base now”.'), 'success');
        }
        var progressEl = document.getElementById('rg-club-progress');
        if (progressEl) {
            progressEl.innerHTML = '<div style="font-size:12px;color:var(--muted);padding:8px 0;">' +
                esc(t('Базы ещё нет — обновите её по запросу, и она появится отдельным файлом ' + file + '.',
                    'No base yet — refresh it on demand and it will be written to ' + file + '.')) + '</div>';
        }
    }

    /** Загрузить файл базы клуба (для клубов, добавленных в админке). */
    function loadClubFile(file) {
        if (!file || !root.document || !root.document.createElement) return Promise.resolve(false);
        var map = root.PestovoAgrRegistries || {};
        if (map[currentKey] && map[currentKey].people && map[currentKey].people.length) {
            return Promise.resolve(true);
        }
        return new Promise(function (resolve) {
            var script = root.document.createElement('script');
            script.src = file + '?t=' + Date.now();
            script.async = true;
            script.onload = function () {
                if (script.parentNode) script.parentNode.removeChild(script);
                resolve(true);
            };
            script.onerror = function () {
                // Файла ещё нет — это нормально для только что созданного клуба.
                if (script.parentNode) script.parentNode.removeChild(script);
                resolve(false);
            };
            (root.document.head || root.document.body).appendChild(script);
        });
    }

    function isEn() {
        return typeof currentLang !== 'undefined' && currentLang === 'en';
    }
    function t(ru, en) { return isEn() ? en : ru; }

    function esc(v) {
        return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    // ───────────────────────── состояние базы ─────────────────────────

    /** Что сейчас в файле базы (сколько игроков, когда обновлено). */
    function registryInfo() {
        var reg = currentRegistry();
        if (!reg || !reg.people) return { count: 0, updatedAt: '', newest: '', club: '', history: [] };
        return {
            count: reg.people.length,
            updatedAt: reg.updatedAt || '',
            newest: reg.newestHcpDate || '',
            club: reg.club || '',
            history: reg.history || []
        };
    }

    function renderState() {
        var el = document.getElementById('rg-club-state');
        if (!el) return;
        var info = registryInfo();
        var label = t('В базе', 'In the base');
        var upd = info.updatedAt
            ? t(' · обновлено ', ' · updated ') + esc(info.updatedAt)
            : '';
        var newest = info.newest
            ? t(' · свежайший HI от ', ' · newest HI ') + esc(info.newest)
            : '';
        el.innerHTML = info.count
            ? '<b style="color:var(--gold);">' + esc(info.count) + '</b> ' + label + upd + newest
            : '<span style="color:var(--red);">' + t('База не загружена — обновите по запросу.', 'Base is not loaded — refresh it.') + '</span>';
    }

    /**
     * Перечитать файл базы после обновления.
     *
     * Страница админки живёт долго, а js/agr-registry.js уже загружен в память:
     * без перезагрузки файла мы бы показывали старые цифры. Грузим с меткой
     * времени, чтобы браузер и Service Worker не отдали копию из кэша.
     */
    function reloadRegistry() {
        return new Promise(function (resolve) {
            if (!root.document || !root.document.createElement) { resolve(false); return; }
            var script = root.document.createElement('script');
            script.src = REGISTRY_PATH + '?t=' + Date.now();
            script.async = true;
            script.onload = function () {
                if (script.parentNode) script.parentNode.removeChild(script);
                resolve(true);
            };
            script.onerror = function () {
                if (script.parentNode) script.parentNode.removeChild(script);
                resolve(false);
            };
            (root.document.head || root.document.body).appendChild(script);
        });
    }

    // ─────────────────────── обновление по запросу ───────────────────────

    // Один проход по составу клуба. АГР ищет по клубу через ?search=, отдаёт
    // страницы по 50 человек; берём максимум MAX_PAGES.
    function fetchClubRows(club, onPage) {
        var client = root.PestovoRusgolf;
        var base = (client && client.SEARCH_BASE) || 'https://hcp.rusgolf.ru/public/player/ru/?search=';
        var target = base + encodeURIComponent(club);
        var all = [];
        var seen = {};
        var pages = 0;
        var failedPages = 0;

        function collect(rows) {
            (rows || []).forEach(function (r) {
                var key = String(r.number || '').replace(/\s+/g, '').toUpperCase();
                if (!key || seen[key]) return;
                seen[key] = true;
                // hcp — уже число из клиента (null, если HI нет), hcpDisplay —
                // как в реестре («14,2», «+2,2» или «—»).
                all.push({ number: key, fio: r.fio, gender: r.gender,
                    hcp: (r.hcp === undefined ? r.hcpDisplay : r.hcp),
                    display: r.hcpDisplay,
                    hcpDate: r.hcpDate });
            });
        }

        function load(url) {
            return new Promise(function (resolve, reject) {
                var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
                var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 15000);
                root.fetch(url, { signal: ctrl ? ctrl.signal : undefined })
                    .then(function (res) {
                        clearTimeout(timer);
                        if (!res.ok) throw new Error('HTTP ' + res.status);
                        return res.text();
                    })
                    .then(function (text) {
                        var parsed = client && client.parseResults ? client.parseResults(text) : { rows: [] };
                        resolve({ text: text, rows: parsed.rows || [] });
                    })
                    .catch(function (err) { clearTimeout(timer); reject(err); });
            });
        }

        // Прокси: тот же набор, что у клиента (js/rusgolf-client.js).
        function viaProxy(url) {
            var proxies = (client && client.buildProxyList) ? client.buildProxyList() : [];
            var i = 0;
            function next() {
                if (i >= proxies.length) return Promise.reject(new Error('нет канала к АГР'));
                var p = proxies[i++];
                return load(p.build(url)).catch(next);
            }
            return next();
        }

        function first() {
            // Сначала прямой запрос (сайт АГР отдаёт CORS только части браузеров),
            // затем прокси клиента.
            return load(target).catch(function () { return viaProxy(target); });
        }

        var totalPages = 1;
        onPage = typeof onPage === 'function' ? onPage : function () {};

        return first().then(function (res) {
            collect(res.rows);
            pages = 1;
            totalPages = Math.max(1, totalPagesFrom(res.text));
            onPage(pages, totalPages, all.length);
            // Пагинация: листаем, пока приходят новые люди.
            function step() {
                if (pages >= MAX_PAGES) return Promise.resolve();
                var nextUrl = target + '&page=' + (pages + 1);
                return load(nextUrl).catch(function () { return viaProxy(nextUrl); })
                    .then(function (r2) {
                        var before = all.length;
                        collect(r2.rows);
                        if (all.length === before) return; // новых нет — конец
                        pages++;
                        onPage(pages, totalPages, all.length);
                        return step();
                    })
                    .catch(function (err) {
                        // Страница не открылась: состав неполный, «ушедших»
                        // считать нельзя. Обход всё равно заканчиваем — лучше
                        // сохранить то, что есть, чем потерять всё.
                        failedPages++;
                        console.warn('[club] страница ' + (pages + 1) + ' не открылась:', err && err.message);
                    });
            }
            return step().then(function () {
                // Дополнительно к ошибкам страниц: если последняя страница
                // пагинации так и не была прочитана, обход тоже неполный.
                var complete = failedPages === 0 && pages >= totalPages;
                return { rows: all, complete: complete, pages: pages, totalPages: totalPages };
            });
        });
    }

    var refreshing = false;
    var lastDiff = null;

    /**
     * Прогресс обновления базы.
     *
     * Полоса заполняется по страницам пагинации АГР, а не «крутится»: у клуба
     * несколько страниц, и по проценту видно, что процесс идёт, а не завис.
     * Последние проценты отданы сохранению — оно тоже заметно на слабом
     * устройстве, когда игроков сотни.
     */
    function progress(opts) {
        var el = document.getElementById('rg-club-progress');
        if (!el) return;
        var o = opts || {};
        var pct = Math.max(0, Math.min(100, Math.round(o.percent || 0)));
        var error = !!o.error;
        var barColor = error ? 'var(--red)'
            : (pct >= 100 ? '#2ecc71' : 'linear-gradient(90deg,var(--gold),var(--gold-l))');
        var label = o.label || t('Читаю реестр АГР…', 'Reading AGR registry…');

        el.innerHTML =
            '<div class="rg-progress-wrap" style="margin-top:12px;">' +
                '<div class="rg-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100"' +
                    ' aria-valuenow="' + pct + '" aria-label="' + esc(label) + '">' +
                    '<div class="rg-progress-fill" style="width:' + pct + '%;background:' + barColor + ';"></div>' +
                '</div>' +
                '<div class="rg-progress-text" style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;">' +
                    '<span>' + esc(label) + '</span>' +
                    '<span style="color:' + (error ? 'var(--red)' : 'var(--gold)') + ';font-weight:700;">' + pct + '%</span>' +
                '</div>' +
            '</div>';
    }

    /** Номер последней страницы пагинации «…?page=N» в ответе АГР. */
    function totalPagesFrom(text) {
        var max = 0;
        var re = /[?&]page=(\d+)/g;
        var m;
        while ((m = re.exec(String(text || '')))) {
            var n = Number(m[1]);
            if (n > max && n <= MAX_PAGES) max = n;
        }
        return max;
    }

    /** Сохранить полученный состав в базу сайта. */
    /** Изменения между старой и новой базой — по номеру карты, как в сборщике. */
    function diffPeople(before, after) {
        var oldMap = {};
        var newMap = {};
        (before || []).forEach(function (p) { oldMap[p.number] = p; });
        (after || []).forEach(function (p) { newMap[p.number] = p; });
        var added = [];
        var removed = [];
        var hcpChanged = [];
        after.forEach(function (p) {
            var prev = oldMap[p.number];
            if (!prev) {
                added.push({ number: p.number, fio: p.fio, hcp: p.hcpRaw, hcpDate: p.hcpDate });
            } else if (String(prev.hcpRaw) !== String(p.hcpRaw)) {
                hcpChanged.push({ number: p.number, fio: p.fio, from: prev.hcpRaw, to: p.hcpRaw,
                    hcpDate: p.hcpDate });
            }
        });
        before.forEach(function (p) {
            if (!newMap[p.number]) removed.push({ number: p.number, fio: p.fio, hcp: p.hcpRaw });
        });
        return { added: added, removed: removed, hcpChanged: hcpChanged };
    }

    var HISTORY_LIMIT = 30;

    function saveClubRows(rows, club, opts) {
        var options = opts || {};
        // Приводим к формату файла базы: строка на игрока.
        var merged = {};
        var activeReg = currentRegistry();
        var current = (activeReg && activeReg.people) || [];
        var before = current.map(function (p) { return p; });
        current.forEach(function (p) {
            merged[p.number] = [p.number, p.fio, p.gender === 'women' ? 'w' : 'm', p.hcpRaw, p.hcpDate];
        });
        rows.forEach(function (r) {
            // Знак «+» (гандикап лучше скрэтча, например +2,2) клиент теряет,
            // превращая в число 2.2 — берём его из исходного написания.
            var hcpRaw = fmtHcp(r.hcp, r.display);
            merged[r.number] = [r.number, r.fio, r.gender === 'women' ? 'w' : 'm', hcpRaw, r.hcpDate || ''];
        });

        // Кто реально ушёл из клуба, решаем только при полном обходе и не
        // больше пятой части состава: неоткрывшаяся страница или сбой разбора
        // иначе вычеркнули бы из базы живых людей. Членство в АГР не
        // продлевается молча — такие игроки остаются, просто без свежего HI.
        var seenNow = {};
        rows.forEach(function (r) { seenNow[r.number] = true; });
        var gone = current.filter(function (p) { return !seenNow[p.number]; });
        var bulkLimit = Math.max(5, Math.round(current.length * 0.2));
        var canRemove = options.complete === true && gone.length <= bulkLimit;
        if (canRemove) gone.forEach(function (p) { delete merged[p.number]; });

        var list = Object.keys(merged).map(function (k) { return merged[k]; })
            .sort(function (a, b) { return a[1].localeCompare(b[1], 'ru'); });

        var people = list.map(function (r) {
            return { number: r[0], fio: r[1], gender: r[2] === 'w' ? 'women' : 'men',
                hcpRaw: r[3], hcpDate: r[4] };
        });
        // Журнал: обновление по запросу тоже должно оставлять след, иначе
        // «изменения» видны только у ночной сборки.
        var diff = diffPeople(before, people);
        if (!canRemove) diff.removed = [];
        var changed = diff.added.length || diff.removed.length || diff.hcpChanged.length;
        var history = ((activeReg && activeReg.history) || []).slice();
        if (changed) {
            history.unshift({
                at: new Date().toISOString().slice(0, 10),
                source: 'manual',
                total: people.length,
                added: diff.added,
                removed: diff.removed,
                hcpChanged: diff.hcpChanged
            });
            history = history.slice(0, HISTORY_LIMIT);
        }
        lastDiff = changed ? diff : null;

        // Публикуем в память сразу: остальные части сайта (поиск, добавление)
        // увидят обновлённую базу без перезагрузки страницы.
        var key = options.key || currentKey;
        var meta = clubMeta(key);
        var entry = {
            people: people,
            club: club,
            updatedAt: new Date().toISOString().slice(0, 10),
            newestHcpDate: list.map(function (r) { return r[4]; }).filter(Boolean).sort().pop() || '',
            history: history,
            key: key,
            file: meta.file || ''
        };
        root.PestovoAgrRegistries = root.PestovoAgrRegistries || {};
        root.PestovoAgrRegistries[key] = entry;
        // Пестово дополнительно остаётся историческим глобалом: на него
        // смотрят страницы setup-round/tournaments и клиент АГР.
        if (key === MAIN_KEY) root.PestovoAgrRegistry = entry;

        var payload = {
            club: club,
            key: key,
            updatedAt: Date.now(),
            updatedBy: (typeof currentUserData !== 'undefined' && currentUserData && currentUserData.name) || '',
            players: people,
            history: history,
            file: meta.file || ''
        };
        if (typeof db === 'undefined') return Promise.resolve(payload);
        // База клуба на сервере: её читают другие устройства и админы.
        // Пестово пишется и в старый путь clubBase — на него смотрят прошивки
        // в кэше и внешние читатели.
        return db.ref('settings/rusgolf/clubs/' + key).set(payload)
            .then(function () {
                return key === MAIN_KEY
                    ? db.ref('settings/rusgolf/clubBase').set(payload).catch(function () { return null; })
                    : null;
            })
            .then(function () { return payload; });
    }

    function fmtHcp(v, display) {
        // Пустой гандикап в реестре АГР бывает «—», «-» или «»: в базе сайта
        // это всегда «-», иначе значение не пройдёт проверку реестра.
        var shown = display === undefined ? '' : String(display).trim();
        if (v === null || v === undefined) {
            return (shown === '' || shown === '-' || shown === '—' || shown === '–') ? '-' : shown;
        }
        var raw = String(v).trim();
        if (raw === '' || raw === '-' || raw === '—' || raw === '–') return '-';
        var n = Number(raw.replace(',', '.'));
        if (isNaN(n)) return shown || raw;
        var plus = /^\+/.test(raw) || /^\+/.test(shown);
        var text = String(Math.abs(n)).replace('.', ',');
        return (plus ? '+' : (n < 0 ? '-' : '')) + text;
    }

    /** Кнопка «Обновить базу по запросу». */
    function rgClubRefreshNow() {
        if (refreshing) return;
        var club = currentMeta().club || DEFAULTS.club;

        refreshing = true;
        var btn = document.getElementById('rg-club-refresh-btn');
        var btnHtml = btn ? btn.innerHTML : '';
        if (btn) {
            btn.disabled = true;
            btn.setAttribute('aria-busy', 'true');
        }
        // 100% по страницам — это не конец: сборка и сохранение занимают ещё
        // заметное время, поэтому фазы идут отдельными процентами.
        progress({ percent: 3, label: t('Запрашиваю реестр АГР…', 'Requesting the AGR registry…') });
        if (typeof toast === 'function') {
            toast(t('⏳ Читаю реестр АГР…', '⏳ Reading AGR registry…'), 'info');
        }

        fetchClubRows(club, function (page, total, found) {
            // 5…85% — чтение страниц: первая страница уже отдала всего.
            var share = total > 0 ? Math.min(1, page / total) : 1;
            // Потолок чтения — 85%: остальное честно отдано сохранению, иначе
            // полоса показывала бы 100% ещё до записи в базу.
            progress({
                percent: 5 + Math.round(share * 80),
                label: t('Читаю реестр АГР — страница ', 'Reading AGR registry — page ') +
                    page + ' ' + t('из', 'of') + ' ' + total +
                    ' · ' + t('найдено ', 'found ') + found
            });
            if (btn) {
                btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> ' + page + '/' + total;
            }
        })
            .then(function (result) {
                var rows = result.rows || [];
                if (!rows.length) throw new Error(t('в реестре АГР не нашлось игроков клуба', 'no club players found in AGR'));
                progress({
                    percent: 90,
                    label: t('Сохраняю базу клуба…', 'Saving the club base…') +
                        ' · ' + t('игроков: ', 'players: ') + rows.length
                });
                return saveClubRows(rows, club, { complete: result.complete });
            })
            .then(function (payload) {
                renderState();
                renderPlayers();
                renderChanges();
                var d = lastDiff;
                // Метка прогресса — обычный текст (внутри она экранируется),
                // поэтому дифф пишем словами, без разметки.
                var delta = d
                    ? ' · +' + d.added.length + ' / −' + d.removed.length + ' / HI ' + d.hcpChanged.length
                    : ' · ' + t('изменений нет', 'no changes');
                progress({
                    percent: 100,
                    label: '✓ ' + t('База обновлена: ', 'Base updated: ') + payload.players.length +
                        ' ' + t('игроков', 'players') + ' · ' + esc(club) + delta
                });
                if (typeof toast === 'function') {
                    toast('✅ ' + t('База клуба обновлена: ', 'Club base updated: ') + payload.players.length +
                        (d ? ' (+' + d.added.length + ' / −' + d.removed.length +
                            ' / HI ' + d.hcpChanged.length + ')' : ''), 'success');
                }
                if (typeof vib === 'function') vib([40, 30, 40]);
            })
            .catch(function (err) {
                var msg = (err && err.message) || String(err);
                progress({
                    percent: 100,
                    error: true,
                    label: '⚠ ' + t('Не удалось обновить базу: ', 'Failed to update the base: ') + msg
                });
                if (typeof toast === 'function') {
                    toast('⚠️ ' + t('Не удалось обновить базу клуба', 'Failed to update club base'), 'error');
                }
            })
            .then(function () {
                refreshing = false;
                if (btn) {
                    btn.disabled = false;
                    btn.removeAttribute('aria-busy');
                    if (btnHtml) btn.innerHTML = btnHtml;
                }
            });
    }

    // ───────────────────────── игроки клуба и изменения ─────────────────────────

    var PLAYERS_PAGE = 60;      // сколько строк показывать за раз
    var playersShown = PLAYERS_PAGE;
    var playersQuery = '';
    var clubTab = 'players';

    /** Открыть вкладку «Игроки клуба» или «Изменения». */
    function rgClubShowTab(which) {
        clubTab = which === 'changes' ? 'changes' : 'players';
        var playersPanel = document.getElementById('rg-club-tab-players-panel');
        var changesPanel = document.getElementById('rg-club-tab-changes-panel');
        var playersBtn = document.getElementById('rg-club-tab-players');
        var changesBtn = document.getElementById('rg-club-tab-changes');
        if (playersPanel) playersPanel.hidden = clubTab !== 'players';
        if (changesPanel) changesPanel.hidden = clubTab !== 'changes';
        [ [playersBtn, 'players'], [changesBtn, 'changes'] ].forEach(function (pair) {
            var btn = pair[0];
            if (!btn) return;
            var active = pair[1] === clubTab;
            // Показываем выбор состоянием, а не только цветом: кнопки-вкладки.
            btn.setAttribute('aria-pressed', active ? 'true' : 'false');
            btn.style.borderColor = active ? 'var(--gold)' : '';
            btn.style.color = active ? 'var(--gold)' : '';
        });
        if (clubTab === 'players') renderPlayers();
        else renderChanges();
    }

    function hcpClass(raw) {
        if (raw === '-' || raw === '' || raw === undefined || raw === null) return 'var(--muted)';
        if (/^\+/.test(String(raw))) return '#2ecc71';
        return 'var(--gold)';
    }

    function renderPlayers() {
        var wrap = document.getElementById('rg-club-players');
        var more = document.getElementById('rg-club-players-more');
        var countEl = document.getElementById('rg-club-count');
        if (!wrap) return;
        var reg = currentRegistry() || {};
        var all = reg.people || [];
        if (countEl) countEl.textContent = all.length ? '(' + all.length + ')' : '';

        if (!all.length) {
            wrap.innerHTML = '<p style="color:var(--red);font-size:13px;">' +
                esc(t('База пуста — обновите её по запросу.', 'The base is empty — refresh it.')) + '</p>';
            if (more) more.innerHTML = '';
            return;
        }

        var q = playersQuery.trim().toLowerCase().replace(/ё/g, 'е');
        var list = all.filter(function (p) {
            if (!q) return true;
            var hay = (String(p.fio || '') + ' ' + String(p.number || '')).toLowerCase().replace(/ё/g, 'е');
            return hay.indexOf(q) !== -1;
        });

        if (!list.length) {
            wrap.innerHTML = '<p style="color:var(--muted);font-size:13px;">' +
                esc(t('Никого не нашлось по запросу «' + playersQuery + '».', 'Nobody matches “' + playersQuery + '”.')) + '</p>';
            if (more) more.innerHTML = '';
            return;
        }

        var slice = list.slice(0, playersShown);
        var rows = slice.map(function (p) {
            var hcp = (p.hcpRaw === undefined || p.hcpRaw === null || p.hcpRaw === '') ? '-' : p.hcpRaw;
            var women = p.gender === 'women';
            return '<div style="display:flex;align-items:center;gap:10px;padding:7px 4px;border-bottom:1px solid var(--border);font-size:13px;">' +
                '<span style="flex:0 0 40px;color:' + (women ? '#e8a0b4' : 'var(--muted)') + ';font-size:11px;font-weight:700;">' +
                    (women ? 'Ж' : 'М') + '</span>' +
                '<span style="flex:1 1 auto;color:var(--white);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' +
                    esc(p.fio) + '</span>' +
                '<span style="flex:0 0 auto;color:var(--muted);font-size:11px;">' + esc(p.number) + '</span>' +
                '<span style="flex:0 0 52px;text-align:right;font-weight:800;color:' + hcpClass(hcp) + ';">' + esc(hcp) + '</span>' +
                '<span style="flex:0 0 74px;text-align:right;color:var(--muted);font-size:11px;">' + esc(p.hcpDate || '') + '</span>' +
            '</div>';
        }).join('');

        wrap.innerHTML = rows;
        if (more) {
            more.innerHTML = list.length > slice.length
                ? '<button type="button" class="btn btn-og btn-sm" data-act="rgClubShowMorePlayers">' +
                    t('Показать ещё ', 'Show more ') + '(' + (list.length - slice.length) + ')</button>'
                : '<span style="font-size:12px;color:var(--muted);">' +
                    t('Показано ', 'Shown ') + slice.length + ' ' + t('из', 'of') + ' ' + list.length + '</span>';
        }
    }

    function reRenderPlayers() {
        playersQuery = (function () {
            var el = document.getElementById('rg-club-search');
            return el && el.value ? el.value : '';
        })();
        playersShown = PLAYERS_PAGE;
        renderPlayers();
    }

    // data-ev="input" передаёт событие последним аргументом — на всякий случай
    // читаем значение прямо из него. Поле поиска одно, поэтому текущее
    // значение — всегда то, что в поле.
    function rgClubShowMorePlayers() {
        playersShown += PLAYERS_PAGE;
        renderPlayers();
    }

    function fmtChangeList(items, line) {
        if (!items || !items.length) return '';
        return '<div style="margin-bottom:12px;">' + items.map(function (it) {
            return '<div style="font-size:13px;padding:4px 0;color:var(--white);">' + line(it) + '</div>';
        }).join('') + '</div>';
    }

    function renderChanges() {
        var wrap = document.getElementById('rg-club-changes');
        var badge = document.getElementById('rg-club-changes-badge');
        if (!wrap) return;
        var info = registryInfo();
        var hist = info.history || [];
        var last = hist.length ? hist[0] : null;
        var lastCount = last
            ? (last.added || []).length + (last.removed || []).length + (last.hcpChanged || []).length
            : 0;
        if (badge) badge.textContent = lastCount ? '(' + lastCount + ')' : '';

        if (!hist.length) {
            wrap.innerHTML = '<p style="color:var(--muted);font-size:13px;">' +
                esc(t('Изменений пока не было: база совпадает с реестром АГР с момента последней сборки.',
                    'No changes yet: the base matches the AGR registry since the last build.')) + '</p>';
            return;
        }

        var html = '<p style="color:var(--muted);font-size:12px;margin:0 0 10px;">' +
            esc(t('Журнал последних обновлений (и ночных, и по запросу). Сравнение идёт по номеру карты.',
                'Log of recent updates (nightly and on demand). Compared by card number.')) + '</p>';

        hist.slice(0, 10).forEach(function (entry) {
            var when = esc(entry.at || '');
            var src = entry.source === 'auto' ? t('авто', 'auto') : t('по запросу', 'on demand');
            var n = (entry.added || []).length;
            var r = (entry.removed || []).length;
            var c = (entry.hcpChanged || []).length;
            var head = n || r || c
                ? ' <span style="color:#2ecc71;">+' + n + '</span>' +
                  ' <span style="color:var(--red);">−' + r + '</span>' +
                  ' <span style="color:var(--gold);">HI ' + c + '</span>'
                : ' ' + t('без изменений', 'no changes');
            html += '<details style="border:1px solid var(--border);border-radius:10px;padding:8px 10px;margin-bottom:8px;">' +
                '<summary style="cursor:pointer;font-size:13px;color:var(--white);font-weight:700;">' +
                    when + ' · ' + src + head + '</summary>' +
                '<div style="margin-top:10px;">' +
                fmtChangeList(entry.hcpChanged, function (it) {
                    return '🎯 <b>' + esc(it.fio) + '</b>: ' +
                        '<span style="color:var(--muted);">' + esc(it.from) + '</span> → ' +
                        '<span style="color:var(--gold);font-weight:700;">' + esc(it.to) + '</span>' +
                        (it.hcpDate ? '<span style="color:var(--muted);font-size:11px;"> (' + esc(it.hcpDate) + ')</span>' : '');
                }) +
                fmtChangeList(entry.added, function (it) {
                    return '<span style="color:#2ecc71;">＋</span> <b>' + esc(it.fio) + '</b>' +
                        (it.hcp && it.hcp !== '-' ? ' · HI ' + esc(it.hcp) : '') +
                        '<span style="color:var(--muted);font-size:11px;"> ' + esc(it.number) + '</span>';
                }) +
                fmtChangeList(entry.removed, function (it) {
                    return '<span style="color:var(--red);">－</span> <b>' + esc(it.fio) + '</b>' +
                        '<span style="color:var(--muted);font-size:11px;"> ' + esc(it.number) + '</span>';
                }) +
                '</div></details>';
        });
        wrap.innerHTML = html;
    }

    // ──────────────────────── настройки автообновления ────────────────────────

    function replaceAll(text, search, value) {
        return String(text).split(search).join(value);
    }

    /**
     * То же расписание внутри репозитория.
     *
     * GitHub Actions — единственное место, где ежедневная пересборка реально
     * работает (браузер админа по ночам закрыт). Поэтому настройка не просто
     * хранится: она правит cron в файле workflow, который бот затем коммитит.
     * Если прав нет (или файла нет) — не падаем, просто сообщаем.
     */
    function saveWorkflowSchedule(time) {
        if (typeof db === 'undefined') return Promise.resolve(false);
        var parts = String(time || '00:00').split(':');
        var hh = parseInt(parts[0], 10) || 0;
        var mm = parseInt(parts[1], 10) || 0;
        // Москва = UTC+3 (без перехода на летнее время).
        var utcH = (hh - 3 + 24) % 24;
        var cron = mm + ' ' + utcH + ' * * *';

        return db.ref('settings/rusgolf/auto').once('value').then(function () {
            return fetch('https://api.github.com/repos/xdramerx-debug/livescoring/contents/.github/workflows/agr-club-registry.yml', {
                headers: { Accept: 'application/vnd.github+json' }
            });
        }).then(function (res) {
            if (!res.ok) throw new Error('workflow недоступен');
            return res.json();
        }).then(function (file) {
            var text = atob(String(file.content || '').replace(/\n/g, ''));
            var updated = text.replace(/- cron: '[^']*'/, "- cron: '" + cron + "'");
            if (updated === text) return false;
            return fetch('https://api.github.com/repos/xdramerx-debug/livescoring/contents/.github/workflows/agr-club-registry.yml', {
                method: 'PUT',
                headers: { Accept: 'application/vnd.github+json' },
                body: JSON.stringify({
                    message: 'АГР: расписание автообновления — ' + time + ' МСК',
                    content: btoa(unescape(encodeURIComponent(updated))),
                    sha: file.sha
                })
            }).then(function (r2) {
                if (!r2.ok) throw new Error('нет прав на изменение workflow');
                return true;
            });
        }).catch(function (e) {
            console.warn('[rg auto] расписание не изменено:', e && e.message);
            return false;
        });
    }

    function rgClubSaveAuto() {
        var enabledEl = document.getElementById('rg-auto-enabled');
        var timeEl = document.getElementById('rg-auto-time');
        var clubEl = document.getElementById('rg-auto-club');
        var cfg = {
            enabled: !!(enabledEl && enabledEl.checked),
            time: (timeEl && timeEl.value) || DEFAULTS.time,
            club: ((clubEl && clubEl.value.trim()) || currentMeta().club || DEFAULTS.club)
        };
        setSettingsLocal(cfg);
        var status = document.getElementById('rg-auto-status');
        if (typeof db !== 'undefined') {
            db.ref(autoPath()).update({
                enabled: cfg.enabled, time: cfg.time, club: cfg.club,
                updatedAt: Date.now(),
                updatedBy: (typeof currentUserData !== 'undefined' && currentUserData && currentUserData.name) || ''
            }).catch(function () { /* офлайн — локальные значения уже сохранены */ });
        }
        if (!cfg.enabled) {
            if (status) status.textContent = '✓ ' + t('автообновление выключено', 'auto-update off');
            if (typeof toast === 'function') toast('✅ ' + t('Автообновление выключено', 'Auto-update disabled'), 'success');
            return;
        }
        if (currentKey !== MAIN_KEY) {
            // Новые клубы обновляются по кнопке, а не по расписанию — так
            // решено, чтобы один медленный клуб не задерживал остальные.
            if (status) {
                status.textContent = '✓ ' + t('сохранено: клуб обновляется по кнопке',
                    'saved: this club updates on demand');
            }
            return;
        }
        saveWorkflowSchedule(cfg.time).then(function (changed) {
            if (status) {
                status.textContent = changed
                    ? '✓ ' + t('расписание обновлено на ', 'schedule set to ') + cfg.time + ' МСК'
                    : '✓ ' + t('сохранено (расписание на сервере)', 'saved (schedule on the server)');
            }
        });
        if (typeof toast === 'function') {
            toast('✅ ' + t('Настройки автообновления сохранены', 'Auto-update settings saved'), 'success');
        }
    }

    function loadAutoSettings() {
        var cfg = getSettings();
        var enabledEl = document.getElementById('rg-auto-enabled');
        var timeEl = document.getElementById('rg-auto-time');
        var clubEl = document.getElementById('rg-auto-club');
        // Поля с названием больше нет: клуб выбирается списком, а его имя
        // приходит из базы. Держим совместимость со старой разметкой.
        var clubInput = document.getElementById('rg-club-name');
        if (enabledEl) enabledEl.checked = cfg.enabled;
        if (timeEl) timeEl.value = cfg.time;
        if (clubEl) clubEl.value = cfg.club;
        if (clubInput) clubInput.value = cfg.club;

        // Автообновление есть только у Пестово: у остальных клубов база
        // пересобирается кнопкой, поэтому блок настроек скрываем, а не
        // показываем переключатель, который ничего не делает.
        var autoBlock = document.getElementById('rg-auto-block');
        var autoNote = document.getElementById('rg-auto-manual-note');
        if (autoBlock) autoBlock.hidden = currentKey !== MAIN_KEY;
        if (autoNote) autoNote.hidden = currentKey === MAIN_KEY;

        renderClubSelect();
        renderState();
        renderPlayers();
        renderChanges();
        rgClubShowTab(clubTab);
        if (typeof db === 'undefined') return;
        db.ref(autoPath()).once('value').then(function (sn) {
            var v = sn && typeof sn.val === 'function' ? sn.val() : null;
            if (!v) return;
            var merged = {
                enabled: v.enabled === undefined ? cfg.enabled : !!v.enabled,
                time: v.time || cfg.time,
                club: v.club || cfg.club
            };
            setSettingsLocal(merged);
            if (enabledEl) enabledEl.checked = merged.enabled;
            if (timeEl) timeEl.value = merged.time;
            if (clubEl) clubEl.value = merged.club;
            if (clubInput && !clubInput.value.trim()) clubInput.value = merged.club;
        }).catch(function () { /* без сети показываем локальные */ });
    }

    // ─────────────────── добавление игроков клуба на сайт ───────────────────

    function rgClubAddAll() {
        var reg = currentRegistry();
        if (!reg || !reg.people || !reg.people.length) {
            if (typeof toast === 'function') {
                toast(t('База клуба пуста — сначала обновите её', 'Club base is empty — refresh it first'), 'warn');
            }
            return;
        }
        if (typeof rgCreateNewPlayerFromAgr !== 'function' || typeof rgFindLocalMatch !== 'function') {
            if (typeof toast === 'function') {
                toast(t('Модуль игроков АГР не загружен', 'AGR players module is not loaded'), 'error');
            }
            return;
        }
        // Только те, у кого есть гандикап: без HI запись на сайте бессмысленна.
        var pool = reg.people.filter(function (p) { return p.hcpRaw && p.hcpRaw !== '-'; });
        var added = 0;
        var updated = 0;
        var skipped = 0;

        pool.forEach(function (p) {
            var r = {
                number: p.number,
                fio: p.fio,
                firstName: (p.fio.split(' ')[1] || ''),
                middleName: (p.fio.split(' ').slice(2).join(' ') || ''),
                lastName: (p.fio.split(' ')[0] || ''),
                gender: p.gender,
                hcp: root.PestovoRusgolf ? root.PestovoRusgolf.parseHcpValue(p.hcpRaw) : Number(String(p.hcpRaw).replace(',', '.')),
                hcpDate: p.hcpDate
            };
            if (r.hcp === null || isNaN(r.hcp)) { skipped++; return; }
            var existing = rgFindLocalMatch(r);
            if (existing) {
                // Уже есть на сайте — только освежаем гандикап, без дублей.
                rgUpdateHcpOf(existing.id, r, existing.data);
                updated++;
                return;
            }
            rgCreateNewPlayerFromAgr(r);
            added++;
        });

        var el = document.getElementById('rg-club-progress');
        if (el) {
            el.innerHTML = '<div style="font-size:13px;color:#2ecc71;padding:8px 0;">' +
                '✓ ' + t('Добавлено: ', 'Added: ') + added +
                ' · ' + t('обновлено: ', 'updated: ') + updated +
                (skipped ? ' · ' + t('без HI: ', 'no HI: ') + skipped : '') + '</div>';
        }
        if (typeof toast === 'function') {
            toast('✅ ' + t('Игроки клуба: добавлено ', 'Club players: added ') + added +
                t(', обновлено ', ', updated ') + updated, 'success');
        }
        if (typeof loadAdmPlayers === 'function') loadAdmPlayers();
        if (typeof syncKnownPlayersCache === 'function') syncKnownPlayersCache();
    }

    // Регистрируем действия для делегирования data-act (js/ui-events.js).
    if (typeof pestovoOnAction === 'function') {
        pestovoOnAction('rgClubRefreshNow', rgClubRefreshNow);
        pestovoOnAction('rgClubSaveAuto', rgClubSaveAuto);
        pestovoOnAction('rgClubAddAll', rgClubAddAll);
        pestovoOnAction('rgClubShowTab', rgClubShowTab);
        pestovoOnAction('rgClubShowMorePlayers', rgClubShowMorePlayers);
        // Ввод в поиске: data-act="rgClubFilterPlayers" + data-ev="input".
        pestovoOnAction('rgClubFilterPlayers', reRenderPlayers);
        // Клубы: выбор активного и создание нового (несколько баз на сайте).
        pestovoOnAction('rgClubSwitch', rgClubSwitch);
        pestovoOnAction('rgClubCreate', rgClubCreate);
    }

    root.rgClubRefreshNow = rgClubRefreshNow;
    root.rgClubSaveAuto = rgClubSaveAuto;
    root.rgClubAddAll = rgClubAddAll;
    root.rgClubLoadSettings = loadAutoSettings;
    root.rgClubShowTab = rgClubShowTab;
    root.rgClubFilterPlayers = reRenderPlayers;
    root.rgClubShowMorePlayers = rgClubShowMorePlayers;
    root.rgClubRenderPlayers = renderPlayers;
    root.rgClubRenderChanges = renderChanges;
    root.rgClubReloadRegistry = reloadRegistry;
    root.rgClubRegistryInfo = registryInfo;
    root.rgClubSwitch = rgClubSwitch;
    root.rgClubCreate = rgClubCreate;
    root.rgClubActiveKey = function () { return currentKey; };
    root.rgClubAllClubs = allClubs;
})(typeof window !== 'undefined' ? window : this);
