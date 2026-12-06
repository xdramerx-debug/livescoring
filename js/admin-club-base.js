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
    var REGISTRY_PATH = 'js/agr-registry.js';
    var DEFAULTS = { enabled: true, time: '00:00', club: 'Пестово' };
    var MAX_PAGES = 40;

    // Настройки живут и на сервере (settings/rusgolf/auto), и локально — чтобы
    // карточка открывалась мгновенно и работала без сети.
    function lsKey(name) { return 'pestovo_rg_auto_' + name; }

    function getSettings() {
        var out = { enabled: DEFAULTS.enabled, time: DEFAULTS.time, club: DEFAULTS.club };
        ['enabled', 'time', 'club'].forEach(function (key) {
            try {
                var v = localStorage.getItem(lsKey(key));
                if (v !== null && v !== '') out[key] = (key === 'enabled') ? v === '1' : v;
            } catch (e) { console.warn('[silent]', e); }
        });
        return out;
    }

    function setSettingsLocal(cfg) {
        try {
            localStorage.setItem(lsKey('enabled'), cfg.enabled ? '1' : '0');
            localStorage.setItem(lsKey('time'), cfg.time);
            localStorage.setItem(lsKey('club'), cfg.club);
        } catch (e) { console.warn('[silent]', e); }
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
        var reg = root.PestovoAgrRegistry;
        if (!reg || !reg.people) return { count: 0, updatedAt: '', newest: '', club: '' };
        return {
            count: reg.people.length,
            updatedAt: reg.updatedAt || '',
            newest: reg.newestHcpDate || '',
            club: reg.club || ''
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
                    });
            }
            return step().then(function () { return all; });
        });
    }

    var refreshing = false;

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
    function saveClubRows(rows, club) {
        // Приводим к формату файла базы: строка на игрока.
        var merged = {};
        var current = (root.PestovoAgrRegistry && root.PestovoAgrRegistry.people) || [];
        current.forEach(function (p) {
            merged[p.number] = [p.number, p.fio, p.gender === 'women' ? 'w' : 'm', p.hcpRaw, p.hcpDate];
        });
        rows.forEach(function (r) {
            // Знак «+» (гандикап лучше скрэтча, например +2,2) клиент теряет,
            // превращая в число 2.2 — берём его из исходного написания.
            var hcpRaw = fmtHcp(r.hcp, r.display);
            merged[r.number] = [r.number, r.fio, r.gender === 'women' ? 'w' : 'm', hcpRaw, r.hcpDate || ''];
        });
        var list = Object.keys(merged).map(function (k) { return merged[k]; })
            .sort(function (a, b) { return a[1].localeCompare(b[1], 'ru'); });

        // Публикуем в память сразу: остальные части сайта (поиск, добавление)
        // увидят обновлённую базу без перезагрузки страницы.
        root.PestovoAgrRegistry = {
            people: list.map(function (r) {
                return { number: r[0], fio: r[1], gender: r[2] === 'w' ? 'women' : 'men',
                    hcpRaw: r[3], hcpDate: r[4] };
            }),
            club: club,
            updatedAt: new Date().toISOString().slice(0, 10),
            newestHcpDate: list.map(function (r) { return r[4]; }).filter(Boolean).sort().pop() || ''
        };

        var payload = {
            club: club,
            updatedAt: Date.now(),
            updatedBy: (typeof currentUserData !== 'undefined' && currentUserData && currentUserData.name) || '',
            players: list.map(function (r) {
                return { number: r[0], fio: r[1], gender: r[2], hcpRaw: r[3], hcpDate: r[4] };
            })
        };
        if (typeof db === 'undefined') return Promise.resolve(payload);
        // База клуба на сервере: её читают другие устройства и админы.
        return db.ref('settings/rusgolf/clubBase').set(payload).then(function () { return payload; });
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
        var input = document.getElementById('rg-club-name');
        var club = (input && input.value.trim()) || getSettings().club || DEFAULTS.club;
        if (input && !input.value.trim()) input.value = club;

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
            .then(function (rows) {
                if (!rows.length) throw new Error(t('в реестре АГР не нашлось игроков клуба', 'no club players found in AGR'));
                progress({
                    percent: 90,
                    label: t('Сохраняю базу клуба…', 'Saving the club base…') +
                        ' · ' + t('игроков: ', 'players: ') + rows.length
                });
                return saveClubRows(rows, club);
            })
            .then(function (payload) {
                renderState();
                progress({
                    percent: 100,
                    label: '✓ ' + t('База обновлена: ', 'Base updated: ') + payload.players.length +
                        ' ' + t('игроков', 'players') + ' · ' + esc(club)
                });
                if (typeof toast === 'function') {
                    toast('✅ ' + t('База клуба обновлена: ', 'Club base updated: ') + payload.players.length, 'success');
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
            club: ((clubEl && clubEl.value.trim()) || DEFAULTS.club)
        };
        setSettingsLocal(cfg);
        var status = document.getElementById('rg-auto-status');
        if (typeof db !== 'undefined') {
            db.ref(SETTINGS_PATH).update({
                enabled: cfg.enabled, time: cfg.time, club: cfg.club,
                updatedAt: Date.now(),
                updatedBy: (typeof currentUserData !== 'undefined' && currentUserData && currentUserData.name) || ''
            }).catch(function () { /* офлайн — локальные значения уже сохранены */ });
        }
        // Клуб из настроек подставляем и в поле «клуб» карточки.
        var clubInput = document.getElementById('rg-club-name');
        if (clubInput && !clubInput.value.trim()) clubInput.value = cfg.club;

        if (!cfg.enabled) {
            if (status) status.textContent = '✓ ' + t('автообновление выключено', 'auto-update off');
            if (typeof toast === 'function') toast('✅ ' + t('Автообновление выключено', 'Auto-update disabled'), 'success');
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
        var clubInput = document.getElementById('rg-club-name');
        if (enabledEl) enabledEl.checked = cfg.enabled;
        if (timeEl) timeEl.value = cfg.time;
        if (clubEl) clubEl.value = cfg.club;
        if (clubInput) clubInput.value = cfg.club;
        renderState();
        if (typeof db === 'undefined') return;
        db.ref(SETTINGS_PATH).once('value').then(function (sn) {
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
        var reg = root.PestovoAgrRegistry;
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
    }

    root.rgClubRefreshNow = rgClubRefreshNow;
    root.rgClubSaveAuto = rgClubSaveAuto;
    root.rgClubAddAll = rgClubAddAll;
    root.rgClubLoadSettings = loadAutoSettings;
    root.rgClubReloadRegistry = reloadRegistry;
    root.rgClubRegistryInfo = registryInfo;
})(typeof window !== 'undefined' ? window : this);
