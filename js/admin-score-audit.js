// Журнал фактически подтверждённых сервером действий со счётом (30 дней).
(function(root) {
    var cache = {};
    var seq = 0;
    function el(id) { return document.getElementById(id); }
    function en() { return root.currentLang === 'en'; }
    function esc(x) { return typeof root.escapeHtml === 'function' ? root.escapeHtml(String(x == null ? '' : x)) : String(x == null ? '' : x).replace(/[&<>"']/g, function(c) { return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }
    function localDay(ts) { var d = new Date(ts); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
    function name(x) { return String(x || '').toLocaleLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim(); }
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
    function read(day) {
        if (cache[day]) return Promise.resolve(cache[day]);
        return root.db.ref('scoreAudit/' + day).once('value').then(function(sn) { return (cache[day] = sn.val() || {}); });
    }
    function render(list, opts) {
        opts = opts || {};
        var q = name(el('sa-search') && el('sa-search').value);
        var selected = el('sa-date') && el('sa-date').value;
        var entries = list.filter(function(e) {
            if (e.at < Date.now() - 30 * 86400000) return false;
            if (selected && localDay(e.at) !== selected) return false;
            var fio = name(e.playerName), id = name(e.playerId);
            return !q || id.indexOf(q) !== -1 || q.split(' ').every(function(part) { return fio.indexOf(part) !== -1; });
        }).sort(function(a, b) { return b.at - a.at || String(b.id).localeCompare(String(a.id)); });
        var target = el('sa-results'); if (!target) return;
        var labels = en() ? { score:'Player score',marker:'Marker confirmation',studio:'Tournament score',entered:'Entered',corrected:'Corrected',cleared:'Cleared',saved_again:'Saved again' }
            : { score:'Счёт игрока',marker:'Счёт маркера',studio:'Счёт турнира',entered:'Ввёл',corrected:'Исправил',cleared:'Удалил',saved_again:'Повторно сохранил' };
        if (!entries.length) {
            // Пустой список — это несколько разных случаев, и их нельзя
            // показывать одинаково. Главный теперь такой: серверный аудит
            // (scoreAudit) пишут только Cloud Functions, а их на проде нет —
            // значит смотреть надо в appLogs/scores, откуда мы УЖЕ читаем.
            // Поэтому «пусто» означает либо «за эту дату правок не было»,
            // либо «нет прав на чтение журнала», и это разные тексты.
            var hint;
            if (opts.readFailed) {
                hint = en()
                    ? 'Could not read the score events from the app log — reading appLogs/scores requires an administrator session and deployed database rules.'
                    : 'Не удалось прочитать события счёта из журнала приложения — для чтения appLogs/scores нужна сессия администратора и развёрнутые правила БД.';
            } else if (opts.fromAppLogs) {
                hint = en()
                    ? 'Score events are read from the app log (appLogs/scores), where every hole change is written from the device. No changes for the chosen filters — try «All 30 days» or clear the search.'
                    : 'События счёта читаются из журнала приложения (appLogs/scores), куда каждая правка лунки пишется с устройства. За выбранные условия правок нет — попробуйте «Все 30 дней» или очистите поиск.';
            } else {
                hint = en()
                    ? 'No actions found for these filters.'
                    : 'По выбранным условиям действий не найдено.';
            }
            target.innerHTML = '<p class="empty">' + (en() ? 'No actions found for these filters.' : 'По выбранным условиям действий не найдено.') + '</p>' +
                '<p style="color:var(--muted);font-size:12px;margin:0;">' + hint + '</p>';
            return;
        }
        var sourceNote = opts.fromAppLogs
            ? (en() ? ' actions (from the app log, written on the device)' : ' действий (из журнала приложения, записаны с устройства)')
            : (en() ? ' actions (server confirmed)' : ' действий (подтверждены сервером)');
        target.innerHTML = '<p style="color:var(--muted);font-size:12px;">' + entries.length + sourceNote + '</p>' + entries.slice(0, 1000).map(function(e) {
            var when = new Date(e.at).toLocaleString(en() ? 'en-GB' : 'ru-RU');
            var value = e.oldScore == null ? '—' : esc(e.oldScore);
            var next = e.newScore == null ? '—' : esc(e.newScore);
            return '<div class="card" style="padding:12px;margin:8px 0;border-left:3px solid var(--gold);">' +
                '<b>' + esc(e.playerName || e.playerId) + '</b> <small>' + esc(e.playerId) + '</small> · ' +
                esc(labels[e.action] || e.action) + ': <strong>' + value + ' → ' + next + '</strong> · ' +
                (en() ? 'Hole ' : 'Лунка ') + esc(e.hole) + '<br>' +
                '<small>' + esc(when) + ' · ' + esc(labels[e.kind] || e.kind) + ' · ' +
                (e.tournamentDayId ? (en() ? 'Tournament day ' : 'День турнира ') + esc(e.tournamentDayId) : (en() ? 'Round ' : 'Раунд ') + esc(e.roundId || '—')) +
                '</small>' + (e.queuedAt && Math.abs(e.at - e.queuedAt) > 60000 ? '<br><small>' + (en() ? 'Entered offline: ' : 'Введено на устройстве: ') + esc(new Date(e.queuedAt).toLocaleString(en() ? 'en-GB' : 'ru-RU')) + '</small>' : '') +
                '<br><small>' + (en() ? 'By: ' : 'Кто: ') + esc(e.actorLabel || '—') +
                (e.actorType === 'qr' ? (en() ? ' · QR identity unverified' : ' · личность по QR не подтверждена') : '') +
                (e.actorType === 'unverified-direct' ? (en() ? ' · legacy direct write, author unverified' : ' · старая прямая запись, автор не подтверждён') : '') +
                '</small></div>';
        }).join('') + (entries.length > 1000 ? '<p>Показана первая 1000 записей. Уточните дату и поиск.</p>' : '');
    }
    var last = [];
    // ── События счёта из журнала приложения (узел appLogs/scores) ─────────
    // Почему это нужно. Узел scoreAudit наполняют ТОЛЬКО Cloud Functions. На
    // проде они не задеплоены (сознательное решение: всё работает без
    // функций), поэтому журнал счёта был пуст всегда — даже когда счёт
    // вводят. События при этом писались: js/score-write.js на каждую правку
    // лунки вызывает pestovoLogScores → appLogs/scores со старым и новым
    // значением. Просто эта вкладка туда не смотрела.
    //
    // Приводим запись appLogs к тому же виду, что и scoreAudit, чтобы
    // отрисовать тем же render(): игрок, лунка, было → стало, кто и когда.
    var SCORE_ACTIONS = {
        'score.entered': 'entered', 'score.corrected': 'corrected',
        'score.cleared': 'cleared', 'score.saved_again': 'saved_again'
    };
    function fromAppLogs() {
        if (!root.db || typeof root.db.ref !== 'function') return Promise.resolve([]);
        // Берём последние события категории «Счёт». Ограничиваем по времени
        // в render() так же, как серверные: журнал счёта — про 30 дней.
        return root.db.ref('appLogs/scores').limitToLast(500).once('value').then(function(sn) {
            var val = sn.val() || {};
            return Object.keys(val).map(function(id) {
                var e = val[id];
                if (!e || typeof e.at !== 'number') return null;
                var action = SCORE_ACTIONS[e.action] || null;
                // Интересуют только правки счёта, а не служебные записи
                // очереди/синхронизации — у них нет игрока и лунки.
                if (!action || !e.playerId) return null;
                return {
                    id: id,
                    at: e.at,
                    action: action,
                    kind: e.kind || 'score',
                    playerId: e.playerId,
                    playerName: e.playerName || e.playerId,
                    hole: e.hole,
                    oldScore: e.oldScore,
                    newScore: e.newScore,
                    roundId: e.roundId || '',
                    tournamentDayId: e.tournamentId || '',
                    actorLabel: e.actorName || (e.actorType === 'qr' ? (en() ? 'QR access' : 'доступ по QR') : '—'),
                    actorType: e.actorType || 'account'
                };
            }).filter(Boolean);
        }).catch(function() {
            // Нет прав на чтение appLogs — это не повод показать пустоту:
            // возвращаем null, чтобы вызывающий код сказал об этом прямо.
            return null;
        });
    }

    root.saLoad = function() {
        var date = el('sa-date'), result = el('sa-results');
        if (!date || !result) return;
        if (!date.value && !date.dataset.initialized) { date.value = localDay(Date.now()); date.dataset.initialized = '1'; }
        var days = daysFor(date.value);
        if (!days.length) { result.textContent = en() ? 'Choose a date from the last 30 days.' : 'Выберите дату за последние 30 дней.'; return; }
        var token = ++seq;
        result.textContent = en() ? 'Loading actions…' : 'Загрузка действий…';
        Promise.all(days.map(read)).then(function(snaps) {
            if (token !== seq) return;
            var found = {};
            snaps.forEach(function(s) { Object.keys(s || {}).forEach(function(id) { found[id] = s[id]; }); });
            var serverEntries = Object.keys(found).map(function(id) { return found[id]; }).filter(function(e) { return e && typeof e.at === 'number'; });
            // Серверные записи есть — показываем их. Нет — берём события из
            // журнала приложения, где правки лунок пишутся с устройства.
            if (serverEntries.length) { last = serverEntries; render(last); return; }
            return fromAppLogs().then(function(local) {
                if (token !== seq) return;
                last = local || [];
                render(last, { fromAppLogs: true, readFailed: local === null });
            });
        }).catch(function(err) { if (token === seq) result.textContent = '❌ ' + (err && err.message || err); });
    };
    root.saFilter = function() { render(last); };
    // Reload clears stale cache so recent events appear without a hard reload.
    root.saRefresh = function() { cache = {}; root.saLoad(); };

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
