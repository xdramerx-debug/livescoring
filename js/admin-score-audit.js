// Журнал фактически подтверждённых сервером действий со счётом (30 дней).
(function(root) {
    var cache = {};
    var seq = 0;
    function el(id) { return document.getElementById(id); }
    function en() { return root.currentLang === 'en'; }
    function esc(x) { return typeof root.escapeHtml === 'function' ? root.escapeHtml(String(x == null ? '' : x)) : String(x == null ? '' : x).replace(/[&<>"']/g, function(c) { return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }
    function daysFor(day) {
        var out = [];
        if (day) {
            var base = Date.parse(day + 'T00:00:00Z');
            if (!isFinite(base) || base > Date.now() + 86400000 || base < Date.now() - 31 * 86400000) return [];
            // Day in the browser's time zone can span two UTC partitions.
            [-1, 0, 1].forEach(function(delta) { out.push(new Date(base + delta * 86400000).toISOString().slice(0, 10)); });
        } else {
            for (var i = 0; i <= 30; i++) out.push(new Date(Date.now() - i * 86400000).toISOString().slice(0, 10));
        }
        return out;
    }
    // ── Журнал счёта: список РАУНДОВ, а не плоский поток событий ──────────
    // Как это читает администратор на разборе: «вот раунд, вот кто играл,
    // заходим и смотрим, что правили». Плоский поток правок этого не даёт —
    // по нему не видно ни раунда, ни состава, ни типа игры.
    //
    // Источник — appLogs/scores. Узел scoreAudit пишут только Cloud Functions,
    // а на проде их нет, поэтому он всегда пуст; события же пишутся с
    // устройства на каждую правку лунки (js/score-write.js → pestovoLogScores).
    // Если серверный аудит всё-таки появится, он тоже попадёт в общий список:
    // события объединяются по roundId и показываются в том же раунде.
    var SCORE_ACTIONS = {
        'score.entered': 'entered', 'score.corrected': 'corrected',
        'score.cleared': 'cleared', 'score.saved_again': 'saved_again'
    };
    var rounds = [];       // [{roundId, at, format, mode, players:{pid:name}, events:[…]}]
    var opened = {};       // roundId → раскрыт
    var lastSource = '';   // 'appLogs' | 'scoreAudit' | оба

    function norm(x) { return String(x || '').toLocaleLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim(); }

    function actorLabel(e) {
        if (e.actorName) return e.actorName;
        if (e.actorType === 'qr') return en() ? 'QR access (unverified)' : 'доступ по QR (не подтверждён)';
        if (e.actorType === 'unverified-direct') return en() ? 'legacy write (unverified)' : 'старая запись (не подтверждён)';
        return '—';
    }

    // Событие appLogs → единый вид с событиями scoreAudit
    function fromAppLog(id, e) {
        var action = SCORE_ACTIONS[e.action];
        if (!action || !e.playerId) return null;
        return {
            id: id, at: e.at, action: action, kind: e.kind || 'score',
            playerId: e.playerId, playerName: e.playerName || e.playerId,
            hole: e.hole, oldScore: e.oldScore, newScore: e.newScore,
            roundId: e.roundId || '', tournamentId: e.tournamentId || '',
            actorLabel: actorLabel(e), actorType: e.actorType || 'account',
            src: 'appLogs'
        };
    }

    function readAppLogs() {
        if (!root.db || typeof root.db.ref !== 'function') return Promise.resolve([]);
        // Категория «Счёт» целиком: правки счёта за всё время, что есть в базе.
        // Ограничение по времени применяется при показе, а не при чтении:
        // иначе старые раунды никогда не попадут в список.
        return root.db.ref('appLogs/scores').limitToLast(2000).once('value').then(function(sn) {
            var val = sn.val() || {};
            return Object.keys(val).map(function(k) { return fromAppLog(k, val[k]); }).filter(Boolean);
        }).catch(function() { return null; }); // null = нет прав, это не «пусто»
    }

    function readScoreAudit() {
        if (!root.db || typeof root.db.ref !== 'function') return Promise.resolve([]);
        // Серверный аудит разложен по дням. Читаем последние 31 день, но
        // каждый день отдельно: отсутствие прав на ОДИН день не должно
        // ронять весь журнал (раньше Promise.all падал целиком).
        var days = daysFor('');
        return Promise.all(days.map(function(d) {
            return root.db.ref('scoreAudit/' + d).once('value')
                .then(function(sn) { return sn.val() || {}; })
                .catch(function() { return null; });
        })).then(function(snaps) {
            var out = [];
            snaps.forEach(function(s) {
                Object.keys(s || {}).forEach(function(id) {
                    var e = s[id];
                    if (!e || typeof e.at !== 'number') return;
                    out.push({
                        id: id, at: e.at, action: e.action || 'entered', kind: e.kind || 'score',
                        playerId: e.playerId, playerName: e.playerName || e.playerId,
                        hole: e.hole, oldScore: e.oldScore, newScore: e.newScore,
                        roundId: e.roundId || '', tournamentId: e.tournamentDayId || '',
                        actorLabel: e.actorLabel || '—', actorType: e.actorType || 'account',
                        src: 'scoreAudit'
                    });
                });
            });
            return out;
        });
    }

    // Собираем раунды: ключ — roundId. Всё, что не удалось привязать к
    // раунду (старые турнирные записи), попадает в «без раунда», а не теряется.
    function groupByRound(events) {
        var map = {}, order = [];
        events.forEach(function(e) {
            var rid = e.roundId || '__none__';
            if (!map[rid]) {
                map[rid] = { roundId: rid === '__none__' ? '' : rid, at: 0, events: [], players: {}, format: '', mode: '' };
                order.push(rid);
            }
            var r = map[rid];
            r.events.push(e);
            if (e.at > r.at) r.at = e.at;
            if (e.playerId) r.players[e.playerId] = e.playerName || e.playerId;
        });
        return order.map(function(k) { return map[k]; }).sort(function(a, b) { return b.at - a.at; });
    }

    // Дополняем раунды тем, чего нет в событиях: дата начала, тип игры,
    // полный состав. Читаем сами раунды — их видно админу.
    function enrich(list) {
        var ids = list.map(function(r) { return r.roundId; }).filter(Boolean);
        if (!ids.length || !root.db) return Promise.resolve(list);
        return Promise.all(ids.map(function(rid) {
            return root.db.ref('rounds/' + rid).once('value')
                .then(function(sn) { return [rid, sn.val()]; })
                .catch(function() { return [rid, null]; });
        })).then(function(pairs) {
            var info = {};
            pairs.forEach(function(p) { info[p[0]] = p[1]; });
            list.forEach(function(r) {
                var d = info[r.roundId];
                if (!d) return;
                r.format = d.format || '';
                r.mode = d.mode || '';
                r.startTime = d.startTime || d.createdAt || 0;
                r.status = d.status || '';
                // Полный состав — из раунда, а не только те, кто правил счёт.
                Object.keys(d.players || {}).forEach(function(pid) {
                    var p = d.players[pid] || {};
                    r.players[pid] = p.name || [p.lastName, p.firstName].filter(Boolean).join(' ') || pid;
                });
            });
            return list;
        });
    }

    function fmtDate(ts) {
        if (!ts) return '—';
        var d = new Date(ts);
        return d.toLocaleDateString(en() ? 'en-GB' : 'ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' }) +
            ' ' + d.toLocaleTimeString(en() ? 'en-GB' : 'ru-RU', { hour: '2-digit', minute: '2-digit' });
    }

    function roundRow(r) {
        var players = Object.keys(r.players).map(function(pid) {
            return esc(r.players[pid]);
        }).join(', ') || (en() ? 'no players' : 'нет участников');
        var type = r.format || (r.mode === 'solo' ? (en() ? 'Solo' : 'Соло') : (en() ? 'Group' : 'Группа'));
        var isOpen = !!opened[r.roundId];
        var changed = {};
        r.events.forEach(function(e) { changed[e.playerId] = true; });
        return '<div class="card" style="padding:12px;margin:8px 0;border-left:3px solid var(--gold);">' +
            '<div style="display:flex;gap:12px;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;">' +
                '<div style="min-width:220px;flex:1;">' +
                    '<b>' + (r.roundId ? esc(r.roundId) : (en() ? 'No round' : 'Без раунда')) + '</b>' +
                    '<br><small style="color:var(--muted);">' +
                        (en() ? 'Date: ' : 'Дата: ') + esc(fmtDate(r.startTime || r.at)) +
                        ' · ' + (en() ? 'Game: ' : 'Тип игры: ') + '<b>' + esc(type) + '</b>' +
                        (r.status ? ' · ' + esc(r.status) : '') +
                    '</small>' +
                    '<br><small>' + (en() ? 'Players: ' : 'Участники: ') + players + '</small>' +
                '</div>' +
                '<div style="text-align:right;">' +
                    '<small style="color:var(--muted);">' + r.events.length + (en() ? ' changes' : ' правок') +
                        (Object.keys(changed).length ? ' · ' + Object.keys(changed).length + (en() ? ' players' : ' игроков') : '') +
                    '</small><br>' +
                    '<button type="button" class="btn btn-ol btn-sm" style="margin-top:6px;" data-act="saToggle" data-arg="' + esc(r.roundId || '__none__') + '">' +
                        (isOpen ? (en() ? 'Hide log' : 'Скрыть логи') : (en() ? 'Round log' : 'Логи раунда')) +
                    '</button>' +
                '</div>' +
            '</div>' +
            (isOpen ? roundLog(r) : '') +
        '</div>';
    }

    function roundLog(r) {
        var labels = en()
            ? { score: 'Player score', marker: 'Marker', studio: 'Tournament', entered: 'Entered', corrected: 'Corrected', cleared: 'Cleared', saved_again: 'Saved again' }
            : { score: 'Счёт игрока', marker: 'Маркер', studio: 'Турнир', entered: 'Ввёл', corrected: 'Исправил', cleared: 'Удалил', saved_again: 'Повторно' };
        var list = r.events.slice().sort(function(a, b) { return b.at - a.at; });
        return '<div style="margin-top:10px;border-top:1px solid rgba(0,0,0,.08);padding-top:8px;">' +
            list.slice(0, 400).map(function(e) {
                return '<div style="padding:6px 0;border-bottom:1px solid rgba(0,0,0,.05);font-size:13px;">' +
                    '<b>' + esc(e.playerName || e.playerId) + '</b> · ' +
                    (en() ? 'hole ' : 'лунка ') + esc(e.hole) + ': ' +
                    '<strong>' + (e.oldScore == null ? '—' : esc(e.oldScore)) + ' → ' + (e.newScore == null ? '—' : esc(e.newScore)) + '</strong> · ' +
                    esc(labels[e.action] || e.action) + ' · ' + esc(labels[e.kind] || e.kind) +
                    '<br><small style="color:var(--muted);">' + esc(fmtDate(e.at)) + ' · ' +
                    (en() ? 'by ' : 'кто: ') + esc(e.actorLabel) +
                    (e.actorType === 'qr' ? (en() ? ' · QR unverified' : ' · QR не подтверждён') : '') +
                    '</small></div>';
            }).join('') +
            (list.length > 400 ? '<p style="color:var(--muted);font-size:12px;">' + (en() ? 'First 400 changes shown.' : 'Показаны первые 400 правок.') + '</p>' : '') +
        '</div>';
    }

    function renderRounds(list, opts) {
        opts = opts || {};
        var target = el('sa-results'); if (!target) return;
        var q = norm(el('sa-search') && el('sa-search').value);
        var range = el('sa-range') ? Number(el('sa-range').value) : 0;
        var from = range ? Date.now() - range * 86400000 : 0;

        var shown = list.filter(function(r) {
            if (from && (r.startTime || r.at) < from) return false;
            if (!q) return true;
            var hay = norm(r.roundId) + ' ' + norm(r.format) + ' ' + norm(r.mode);
            Object.keys(r.players).forEach(function(pid) { hay += ' ' + norm(r.players[pid]) + ' ' + norm(pid); });
            return q.split(' ').every(function(part) { return hay.indexOf(part) !== -1; });
        });

        if (!shown.length) {
            var hint;
            if (opts.readFailed) {
                hint = en()
                    ? 'Could not read the score log (appLogs/scores). Reading it requires an administrator session and deployed database rules.'
                    : 'Не удалось прочитать журнал счёта (appLogs/scores). Для чтения нужна сессия администратора и развёрнутые правила БД.';
            } else {
                hint = en()
                    ? 'No rounds with score changes for these filters. Try a wider period or clear the search.'
                    : 'Нет раундов с правками счёта за выбранные условия. Попробуйте больший период или очистите поиск.';
            }
            target.innerHTML = '<p class="empty">' + (en() ? 'Nothing found.' : 'Ничего не найдено.') + '</p>' +
                '<p style="color:var(--muted);font-size:12px;margin:0;">' + hint + '</p>';
            return;
        }

        var total = shown.reduce(function(n, r) { return n + r.events.length; }, 0);
        target.innerHTML = '<p style="color:var(--muted);font-size:12px;">' +
            shown.length + (en() ? ' rounds · ' : ' раундов · ') + total + (en() ? ' changes' : ' правок') +
            (lastSource ? ' · ' + (lastSource === 'appLogs'
                ? (en() ? 'source: app log (written on devices)' : 'источник: журнал приложения, записан с устройств')
                : (en() ? 'source: server audit' : 'источник: серверный аудит')) : '') +
            '</p>' + shown.map(roundRow).join('');
    }

    root.saToggle = function(rid) {
        opened[rid] = !opened[rid];
        renderRounds(rounds, { readFailed: lastSource === '' });
    };

    root.saLoad = function() {
        var result = el('sa-results');
        if (!result) return;
        var token = ++seq;
        result.textContent = en() ? 'Loading score rounds…' : 'Загрузка раундов…';
        Promise.all([readAppLogs(), readScoreAudit()]).then(function(res) {
            if (token !== seq) return;
            var appLog = res[0], audit = res[1] || [];
            var events = (appLog || []).concat(audit);
            lastSource = appLog === null ? 'scoreAudit'
                : (audit.length ? 'both' : 'appLogs');
            var grouped = groupByRound(events);
            rounds = grouped;
            return enrich(grouped).then(function(list) {
                if (token !== seq) return;
                renderRounds(list, { readFailed: appLog === null && !audit.length });
            });
        }).catch(function(err) {
            if (token === seq) result.textContent = '❌ ' + (err && err.message || err);
        });
    };
    root.saFilter = function() { renderRounds(rounds, { readFailed: lastSource === '' }); };
    root.saRefresh = function() { cache = {}; opened = {}; root.saLoad(); };

    // ── Ошибки клиентов (узел errorReports) ──
    // reportError() в js/firebase-config.js пишет сюда сбои с устройств игроков;
    // до этого они оседали только в консоли браузера и до разработчика не
    // доходили. Чтение разрешено правилами только админу/мастер-сессии.
    var erSeq = 0;
    function erGroup(list) {
        // Одна и та же ошибка с разных устройств — одна строка со счётчиком,
        // иначе список тонет в повторах.
        var map = {}, order = [];
        list.forEach(function(e) {
            var key = (e.ctx || '') + '|' + (e.msg || '');
            if (!map[key]) { map[key] = { ctx: e.ctx || '', msg: e.msg || '', stack: e.stack || '', n: 0, last: 0, first: Infinity, pages: {}, vers: {}, uids: {} }; order.push(key); }
            var g = map[key];
            g.n++;
            if (e.ts > g.last) { g.last = e.ts; if (e.stack) g.stack = e.stack; }
            if (e.ts < g.first) g.first = e.ts;
            if (e.page) g.pages[e.page] = (g.pages[e.page] || 0) + 1;
            if (e.ver) g.vers[e.ver] = (g.vers[e.ver] || 0) + 1;
            if (e.uid) g.uids[e.uid] = (g.uids[e.uid] || 0) + 1;
        });
        return order.map(function(k) { return map[k]; }).sort(function(a, b) { return b.last - a.last; });
    }
    function erRender(list) {
        var target = el('er-results'); if (!target) return;
        if (!list.length) {
            target.innerHTML = '<p class="empty">' + (en() ? 'No client errors reported.' : 'Сообщений об ошибках нет.') + '</p>';
            return;
        }
        var groups = erGroup(list);
        target.innerHTML = '<p style="color:var(--muted);font-size:12px;">' +
            (en() ? groups.length + ' unique errors, ' + list.length + ' reports (last 200)'
                  : groups.length + ' уникальных ошибок, ' + list.length + ' сообщений (последние 200)') + '</p>' +
            groups.slice(0, 100).map(function(g, i) {
                var when = new Date(g.last).toLocaleString(en() ? 'en-GB' : 'ru-RU');
                var pages = Object.keys(g.pages).map(function(p) { return esc(p) + '×' + g.pages[p]; }).join(', ');
                var vers = Object.keys(g.vers).map(function(v) { return esc(v); }).join(', ');
                var ids = 'er-stack-' + i;
                return '<div class="card" style="padding:12px;margin:8px 0;border-left:3px solid var(--danger,#c0392b);">' +
                    '<b>×' + g.n + '</b> ' + esc(g.msg) + '<br><small style="color:var(--muted);">' + when +
                    (g.ctx ? ' · ' + esc(g.ctx) : '') +
                    (pages ? ' · ' + (en() ? 'pages' : 'страницы') + ': ' + pages : '') +
                    (vers ? ' · v' + vers : '') +
                    ' · uid: ' + Object.keys(g.uids).length +
                    '</small>' +
                    (g.stack ? '<br><button type="button" class="btn btn-ol btn-sm" style="margin-top:6px;" data-act="pestovoToggleHidden" data-arg="' + escapeHtml(ids) + '">' + (en() ? 'Stack' : 'Стек') + '</button>' +
                        '<pre id="' + ids + '" class="hidden" style="white-space:pre-wrap;font-size:11px;margin-top:6px;max-height:220px;overflow:auto;">' + esc(g.stack) + '</pre>' : '') +
                    '</div>';
            }).join('');
    }
    root.erLoad = function() {
        var result = el('er-results');
        if (!result) return;
        if (typeof root.db === 'undefined' || !root.db) { result.textContent = en() ? 'Database not available.' : 'База недоступна.'; return; }
        var token = ++erSeq;
        result.textContent = en() ? 'Loading errors…' : 'Загрузка ошибок…';
        root.db.ref('errorReports').orderByChild('ts').limitToLast(200).once('value').then(function(sn) {
            if (token !== erSeq) return;
            var val = sn.val() || {};
            var list = Object.keys(val).map(function(k) { return val[k]; }).filter(function(e) { return e && typeof e.ts === 'number'; });
            erRender(list);
        }).catch(function(err) {
            if (token !== erSeq) return;
            // permission-denied означает, что правила с узлом errorReports ещё
            // не задеплоены (root .read: false) — объясняем, а не пугаем кодом.
            result.innerHTML = '<p class="empty">❌ ' + esc(err && err.message || err) + '</p>' +
                (err && /permission/i.test(String(err.code || err.message))
                    ? '<p style="color:var(--muted);font-size:12px;">' + (en() ? 'Deploy database rules: firebase deploy --only database' : 'Задеплойте правила БД: firebase deploy --only database') + '</p>'
                    : '');
        });
    };
    root.erClear = function() {
        if (!root.confirm((en() ? 'Delete all client error reports?' : 'Удалить все сообщения об ошибках клиентов?'))) return;
        root.db.ref('errorReports').remove().then(function() { root.erLoad(); })
            .catch(function(err) { root.toast('❌ ' + (err && err.message || err), 'error'); });
    };
})(typeof window !== 'undefined' ? window : this);
