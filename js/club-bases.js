// js/club-bases.js — страница «Базы клубов» (club-bases.html).
//
// Зачем: клубов с отдельными базами из АГР стало больше одного, и просить
// администратора открывать каждую базу по отдельности неудобно. Здесь все
// известные клубы на одном экране: сколько игроков, когда база обновлялась,
// откуда она (файл репозитория или снимок в базе данных) — и отдельная
// кнопка «Обновить» у каждого клуба.
//
// Страница читает оба носителя базы (js/club-store.js): файл и снимок в
// Realtime Database, — побеждает более свежий. Кнопки видит только
// администратор: обновление пишет в базу данных, и без прав оно и так
// отклонится правилами, просто с менее понятной ошибкой.
(function (root) {
    'use strict';

    var MAIN_KEY = 'pestovo';
    var LS_CLUBS = 'pestovo_rg_clubs';
    var state = { clubs: [], busy: '' };

    function esc(v) {
        return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }
    function isEn() { return typeof currentLang !== 'undefined' && currentLang === 'en'; }
    function t(ru, en) { return isEn() ? en : ru; }
    function el(id) { return root.document.getElementById(id); }
    function store() { return root.ClubBaseStore || null; }

    /* ── кто смотрим: администратор может обновлять, остальные — читают ── */
    function computeAdmin() {
        try {
            var d = root.currentUserData;
            if (d && (d.admin === true || d.role === 'admin')) return true;
        } catch (e) { console.warn('[silent]', e); }
        try {
            return typeof root.pestovoMasterSessionActive === 'function' && root.pestovoMasterSessionActive();
        } catch (e) { return false; }
    }
    function isAdmin() { return computeAdmin(); }

    /* ── откуда берётся список клубов ── */

    function readLocalClubs() {
        try { return JSON.parse(root.localStorage.getItem(LS_CLUBS) || '{}') || {}; }
        catch (e) { return {}; }
    }
    function writeLocalClubs(map) {
        try { root.localStorage.setItem(LS_CLUBS, JSON.stringify(map || {})); }
        catch (e) { console.warn('[silent]', e); }
    }

    /** Свежак серверного индекса подливаем в локальный список — чтобы клубы,
     *  созданные на другом устройстве, появлялись здесь без ручных действий. */
    function mergeServerClubs(index) {
        var local = readLocalClubs();
        var changed = false;
        Object.keys(index || {}).forEach(function (key) {
            if (key === MAIN_KEY) return;
            var item = index[key] || {};
            var cur = local[key] || {};
            var club = item.club || cur.club || key;
            var file = item.file || cur.file || ('js/clubs/' + key + '.js');
            if (!cur.club || cur.club !== club || cur.file !== file) {
                local[key] = {
                    key: key, club: club, file: file,
                    createdAt: item.createdAt || cur.createdAt || 0
                };
                changed = true;
            }
        });
        if (changed) writeLocalClubs(local);
        return local;
    }

    function mainClubName(map) {
        var fileEntry = map && map[MAIN_KEY];
        return (fileEntry && fileEntry.club) || t('Пестово', 'Pestovo');
    }

    /** Собрать общий список: основной клуб + локальные + серверные + файлов. */
    function collectClubs(serverIndex, map) {
        var out = {};
        out[MAIN_KEY] = {
            key: MAIN_KEY,
            club: mainClubName(map),
            file: 'js/agr-registry.js',
            main: true
        };
        var local = readLocalClubs();
        Object.keys(local).forEach(function (key) {
            if (key === MAIN_KEY) return;
            out[key] = {
                key: key,
                club: local[key].club || key,
                file: local[key].file || ('js/clubs/' + key + '.js'),
                main: false
            };
        });
        Object.keys(serverIndex || {}).forEach(function (key) {
            if (key === MAIN_KEY) return;
            var item = serverIndex[key] || {};
            out[key] = out[key] || {
                key: key,
                club: item.club || key,
                file: item.file || ('js/clubs/' + key + '.js'),
                main: false
            };
        });
        Object.keys(map || {}).forEach(function (key) {
            if (out[key]) return;
            out[key] = {
                key: key,
                club: (map[key] && map[key].club) || key,
                file: (map[key] && map[key].file) || (key === MAIN_KEY ? 'js/agr-registry.js' : 'js/clubs/' + key + '.js'),
                main: key === MAIN_KEY
            };
        });
        return Object.keys(out).map(function (k) { return out[k]; }).sort(function (a, b) {
            if (a.main) return -1;
            if (b.main) return 1;
            return String(a.club).localeCompare(String(b.club), 'ru');
        });
    }

    /* ── отрисовка ── */

    function fmtUpdated(entry) {
        var ms = store() ? store().entryTime(entry || {}) : 0;
        if (!ms) return '';
        var d = new Date(ms);
        if (isNaN(d.getTime())) return '';
        return d.toISOString().slice(0, 10);
    }

    function rowMetaText(entry) {
        if (!entry || !entry.people || !entry.people.length) {
            return t('База ещё не собрана — нажмите «Обновить».', 'No base yet — press “Refresh”.');
        }
        var parts = [t('Игроков: ', 'Players: ') + entry.people.length];
        var upd = fmtUpdated(entry);
        if (upd) parts.push(t('обновлено ', 'updated ') + upd);
        if (entry.newestHcpDate) parts.push(t('свежий HI от ', 'newest HI ') + entry.newestHcpDate);
        return parts.join(' · ');
    }

    function sourceText(source) {
        if (source === 'rtdb') return t('источник: снимок в базе данных', 'source: realtime database snapshot');
        if (source === 'file') return t('источник: файл репозитория', 'source: repository file');
        return '';
    }

    function rowHtml(club, entry, source) {
        var name = esc(club.club || club.key);
        var badge = club.main
            ? '<span class="club-bases-badge">' + esc(t('основной', 'main')) + '</span>' : '';
        var admin = isAdmin();
        var openUrl = 'clubs.html?club=' + encodeURIComponent(club.key);
        return '<div class="club-bases-row" data-key="' + esc(club.key) + '">'
            + '<div class="club-bases-info">'
            +   '<div class="club-bases-name">' + name + badge + '</div>'
            +   '<div class="club-bases-meta">' + esc(rowMetaText(entry)) + '</div>'
            +   '<div class="club-bases-source">' + esc(sourceText(source)) + '</div>'
            +   '<div class="club-bases-progress"></div>'
            + '</div>'
            + '<div class="club-bases-actions">'
            +   '<a class="btn btn-og btn-sm" href="' + esc(openUrl) + '"><i class="fas fa-arrow-right"></i> ' +
                    esc(t('Открыть', 'Open')) + '</a>'
            +   '<button type="button" class="btn btn-g btn-sm club-bases-refresh"' +
                    (admin ? '' : ' hidden') +
                    ' data-key="' + esc(club.key) + '">' +
                    '<i class="fas fa-rotate"></i> ' + esc(t('Обновить', 'Refresh')) + '</button>'
            + '</div>'
            + '</div>';
    }

    function renderList() {
        var wrap = el('club-bases-list');
        if (!wrap) return;
        var html = state.clubs.map(function (club) {
            var map = root.PestovoAgrRegistries || {};
            var entry = map[club.key] || null;
            var source = entry && entry.source ? entry.source : '';
            return rowHtml(club, entry, source);
        }).join('');
        wrap.innerHTML = html;
        var empty = el('club-bases-empty');
        if (empty) empty.hidden = state.clubs.length > 0;
        var adminNote = el('club-bases-admin-note');
        if (adminNote) adminNote.hidden = isAdmin();
        var createAll = el('club-bases-create-all');
        if (createAll) createAll.hidden = !isAdmin();
        wrap.querySelectorAll('.club-bases-refresh').forEach(function (btn) {
            btn.addEventListener('click', function () { startRefresh(btn.getAttribute('data-key')); });
        });
    }

    function setRowProgress(key, percent, label, opts) {
        var row = root.document.querySelector('.club-bases-row[data-key="' + key + '"]');
        var box = row && row.querySelector('.club-bases-progress');
        if (!box) return;
        var o = opts || {};
        var pct = Math.max(0, Math.min(100, Math.round(percent || 0)));
        var barColor = o.error ? 'var(--red)'
            : (pct >= 100 && o.done ? '#2ecc71' : 'linear-gradient(90deg,var(--gold),var(--gold-l))');
        box.innerHTML =
            '<div class="rg-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100"' +
                ' aria-valuenow="' + pct + '" aria-label="' + esc(label || '') + '">' +
                '<div class="rg-progress-fill" style="width:' + pct + '%;background:' + barColor + ';"></div>' +
            '</div>' +
            '<div class="rg-progress-text"><span>' + esc(label || '') + '</span>' +
                '<span style="color:' + (o.error ? 'var(--red)' : 'var(--gold)') + ';font-weight:700;">' + pct + '%</span></div>';
    }

    function setStatus(msg, isError) {
        var elStatus = el('club-bases-status');
        if (!elStatus) return;
        elStatus.textContent = msg || '';
        elStatus.style.color = isError ? 'var(--red)' : 'var(--muted)';
    }

    /* ── обновление одного клуба ── */

    function startRefresh(key) {
        if (!key || state.busy) return;
        var refresh = root.rgClubRefreshBase;
        if (typeof refresh !== 'function') {
            setStatus(t('Модуль обновления базы не загрузился — обновите страницу.',
                'The base update module failed to load — reload the page.'), true);
            return;
        }
        state.busy = key;
        var row = root.document.querySelector('.club-bases-row[data-key="' + key + '"]');
        if (row) row.classList.add('is-busy');
        root.document.querySelectorAll('.club-bases-refresh').forEach(function (b) { b.disabled = true; });
        setStatus('');

        refresh(key, {
            onProgress: function (pct, label) { setRowProgress(key, pct, label, {}); }
        }).then(function (out) {
            var payload = out.payload || { players: [] };
            var d = out.diff;
            var delta = d
                ? ' +' + d.added.length + ' / −' + d.removed.length + ' / HI ' + d.hcpChanged.length
                : '';
            // Сначала перерисовываем список (свежие цифры в строке), потом
            // возвращаем полосу «готово» — renderList() пересоздаёт её пустой.
            renderList();
            setRowProgress(key, 100,
                '✓ ' + t('База обновлена: ', 'Base updated: ') + payload.players.length +
                    ' ' + t('игроков', 'players') + delta,
                { done: true });
            setStatus(t('Клуб «' + (out.club || key) + '»: база обновлена.',
                'Club “' + (out.club || key) + '”: the base was updated.'));
            if (typeof root.toast === 'function') {
                root.toast('✅ ' + t('База клуба обновлена: ', 'Club base updated: ') +
                    payload.players.length, 'success');
            }
        }).catch(function (err) {
            var msg = (err && err.message) || String(err);
            setRowProgress(key, 100, '⚠ ' + t('Не удалось обновить базу: ', 'Failed to update the base: ') + msg,
                { error: true });
            setStatus(t('Не удалось обновить базу клуба «' + key + '»: ', 'Failed to update the base for “' + key + '”: ') + msg, true);
            if (typeof root.toast === 'function') {
                root.toast('⚠️ ' + t('Не удалось обновить базу клуба', 'Failed to update club base'), 'error');
            }
        }).then(function () {
            state.busy = '';
            if (row) row.classList.remove('is-busy');
            root.document.querySelectorAll('.club-bases-refresh').forEach(function (b) { b.disabled = false; });
        });
    }

    /* ── «Создать и добавить все базы»: весь каталог АГР одним нажатием ── */

    function startCreateAll() {
        if (state.busy) return;
        var ensure = root.rgClubEnsureAllBases;
        if (typeof ensure !== 'function') {
            setStatus(t('Модуль обновления базы не загрузился — обновите страницу.',
                'The base update module failed to load — reload the page.'), true);
            return;
        }
        var total = root.rgClubAgrCatalog ? root.rgClubAgrCatalog().length : 0;
        var msg = t('Будут созданы недостающие клубы (до ' + total + ' шт.) и обновлены все их базы из реестра АГР. ' +
                'Это займёт несколько минут; не закрывайте страницу. Продолжить?',
            'Missing clubs (up to ' + total + ') will be created and all their bases will be rebuilt from the AGR registry. ' +
                'This takes a few minutes; keep the page open. Continue?');
        if (typeof root.confirm === 'function' && !root.confirm(msg)) return;

        state.busy = '__all__';
        var ca = el('club-bases-create-all');
        if (ca) ca.disabled = true;
        root.document.querySelectorAll('.club-bases-refresh').forEach(function (b) { b.disabled = true; });
        setStatus(t('Создаю клубы и обновляю базы…', 'Creating clubs and rebuilding bases…'));

        var doneCount = 0;
        var failedCount = 0;
        var doneLabel = {};
        var finish = function () {
            state.busy = '';
            if (ca) ca.disabled = false;
            root.document.querySelectorAll('.club-bases-refresh').forEach(function (b) { b.disabled = false; });
        };

        ensure({
            onPlan: function (p) {
                // Клубы уже созданы: перерисовываем список, чтобы новые строки появились.
                state.clubs = collectClubs({}, root.PestovoAgrRegistries || {});
                renderList();
                setStatus(t('Создано клубов: ' + p.create + ' из ' + p.total + ' · обновляю базы по очереди…',
                    'Clubs created: ' + p.create + ' of ' + p.total + ' · rebuilding bases one by one…'));
            },
            onClubStart: function (item, index, total) {
                setStatus(t('Клуб ' + (index + 1) + ' из ' + total + ': «' + item.club + '»…',
                    'Club ' + (index + 1) + ' of ' + total + ': “' + item.club + '”…'));
            },
            onProgress: function (key, pct, label) { setRowProgress(key, pct, label, {}); },
            onClubDone: function (res) {
                doneCount++;
                if (!res.ok) failedCount++;
                doneLabel[res.key] = res;
                if (res.ok) {
                    setRowProgress(res.key, 100,
                        '✓ ' + (res.players || 0) + ' ' + t('игроков', 'players') +
                            (res.created ? ' · ' + t('клуб создан', 'club created') : ''),
                        { done: true });
                } else {
                    setRowProgress(res.key, 100, '⚠ ' + (res.error || ''), { error: true });
                }
            },
            onDone: function (summary) {
                state.clubs = collectClubs({}, root.PestovoAgrRegistries || {});
                renderList();
                Object.keys(doneLabel).forEach(function (key) {
                    var res = doneLabel[key];
                    if (res.ok) {
                        setRowProgress(key, 100,
                            '✓ ' + (res.players || 0) + ' ' + t('игроков', 'players') +
                                (res.created ? ' · ' + t('клуб создан', 'club created') : ''),
                            { done: true });
                    } else {
                        setRowProgress(key, 100, '⚠ ' + (res.error || ''), { error: true });
                    }
                });
                var failed = (summary.failed || []);
                setStatus(t('Готово: баз обновлено: ' + (summary.updated || []).length +
                        ', создано клубов: ' + (summary.created || []).length +
                        ', ошибок: ' + failed.length +
                        (failed.length ? ' (' + failed.map(function (f) { return f.club; }).join(', ') + ')' : ''),
                    'Done: bases updated: ' + (summary.updated || []).length +
                        ', clubs created: ' + (summary.created || []).length +
                        ', failures: ' + failed.length +
                        (failed.length ? ' (' + failed.map(function (f) { return f.club; }).join(', ') + ')' : '')),
                    failed.length > 0);
                if (typeof root.toast === 'function') {
                    root.toast(failed.length
                        ? ('⚠️ ' + t('Готово, но с ошибками: ', 'Done, with failures: ') + failed.length)
                        : ('✅ ' + t('Все базы созданы и обновлены: ', 'All bases created and updated: ') + (summary.updated || []).length),
                        failed.length ? 'error' : 'success');
                }
            }
        }).then(finish, finish);
    }

    /* ── загрузка страницы ── */

    function loadClubs(clubs) {
        return Promise.all((clubs || []).map(function (club) {
            var s = store();
            if (!s) return Promise.resolve(null);
            return s.loadFile(club.file).catch(function () { return false; }).then(function () {
                return withTimeout(s.sync(club.key), 6000, null);
            });
        }));
    }

    function withTimeout(promise, ms, fallback) {
        return new Promise(function (resolve) {
            var done = false;
            var timer = root.setTimeout(function () {
                if (done) return;
                done = true;
                resolve(fallback);
            }, ms);
            promise.then(function (value) {
                if (done) return;
                done = true;
                try { root.clearTimeout(timer); } catch (e) { /* noop */ }
                resolve(value);
            }, function () {
                if (done) return;
                done = true;
                try { root.clearTimeout(timer); } catch (e) { /* noop */ }
                resolve(fallback);
            });
        });
    }

    function boot() {
        // Кнопка «Создать и добавить все базы» — только администратору.
        var createAll = el('club-bases-create-all');
        if (createAll && !createAll._bound) {
            createAll._bound = true;
            createAll.hidden = !isAdmin();
            createAll.addEventListener('click', startCreateAll);
        }
        // Первый рендер — сразу из локальных знаний (файлы клубов и localStorage):
        // страница не должна ждать сеть, чтобы показать список.
        var local = collectClubs({}, root.PestovoAgrRegistries || {});
        state.clubs = local;
        renderList();
        var s = store();
        // Загрузка файлов клуба и серверный индекс идут НЕЗАВИСИМО: база Пестово
        // видна сразу после парсинга файла, не дожидаясь Realtime Database.
        loadClubs(local).then(function () {
            state.clubs = collectClubs({}, root.PestovoAgrRegistries || {});
            renderList();
        });
        // Серверный индекс может не ответить (нет сети/firebase) — не ждём его вечно.
        var indexP = s ? withTimeout(s.readClubsIndex(), 6000, {}) : Promise.resolve({});
        indexP.then(function (index) {
            index = index || {};
            // Клубы, созданные на других устройствах, подтягиваем из RTDB —
            // файлов у них может не быть вовсе.
            mergeServerClubs(index);
            var full = collectClubs(index, root.PestovoAgrRegistries || {});
            var known = {};
            local.forEach(function (club) { known[club.key] = true; });
            var added = full.filter(function (club) { return !known[club.key]; });
            return loadClubs(added).then(function () { return index; });
        }).then(function (index) {
            state.clubs = collectClubs(index || {}, root.PestovoAgrRegistries || {});
            renderList();
        }).catch(function (err) {
            console.warn('[club-bases]', err);
        });
    }

    // Firebase дёргает единую точку onAuthReady (js/utils.js): регистрируем
    // свой хук через реестр, странице он нужен, чтобы показать кнопки только
    // администратору (до этого момента они скрыты).
    if (typeof pestovoOnAuthReady === 'function') {
        pestovoOnAuthReady(function () { renderList(); });
    }

    if (root.document && root.document.readyState !== 'loading') boot();
    else if (root.document && root.document.addEventListener) {
        root.document.addEventListener('DOMContentLoaded', boot);
    }

    // Запасной вариант, если onAuthReady почему-то не сработал: через пару
    // секунд просто пересчитаем права (sessionStorage-флаг мастера виден сразу).
    try {
        root.setTimeout(function () { renderList(); }, 3000);
    } catch (e) { console.warn('[silent]', e); }
})(typeof window !== 'undefined' ? window : this);
