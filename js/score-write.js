// Единственный клиентский маршрут для счёта: сервер проверяет доступ и
// атомарно фиксирует значение + событие. Без сети очередь хранит неизменный
// requestId, а не имитирует успешное серверное сохранение.
// При недоступности Cloud Functions (не задеплоены, internal, unavailable,
// network) предусмотрен надёжный fallback прямой записи в Realtime Database,
// чтобы счёт не зависал на устройстве.
(function(root) {
    function uid() {
        if (root.crypto && root.crypto.randomUUID) return root.crypto.randomUUID().replace(/-/g, '_');
        // UUID fallback for older browsers, still generated with crypto.
        var arr = new Uint8Array(20);
        if (!root.crypto || !root.crypto.getRandomValues) throw new Error('Secure random unavailable');
        root.crypto.getRandomValues(arr);
        return Array.from(arr).map(function(n) { return n.toString(16).padStart(2, '0'); }).join('');
    }
    // Бандл Cloud Functions грузится по требованию (js/firebase-config.js):
    // если он недоступен, счёт уходит прямым путём в базу — см. send().
    function client() {
        if (typeof root.pestovoFunctions !== 'function') {
            return Promise.reject(new Error('Score server is unavailable'));
        }
        return root.pestovoFunctions();
    }
    function canDirectSend() {
        return !!(root.db || (root.firebase && typeof root.firebase.database === 'function'));
    }
    function getDatabase() {
        if (root.db) return root.db;
        if (root.firebase && typeof root.firebase.database === 'function') return root.firebase.database();
        throw new Error('Score database is unavailable');
    }
    // ── Журнал правок счёта ──────────────────────────────────────────────
    // Каждая записанная, исправленная или снятая лунка должна оставлять
    // след: кто, когда, какая лунка, было → стало. Раньше это делала только
    // серверная функция (узел scoreAudit), но Cloud Functions на проде не
    // деплоятся, а прямой fallback не писал аудит вообще — то есть при
    // нормальном сохранении счёта не оставалось ничего. Теперь событие
    // пишется здесь, на устройстве, в appLogs/scores (js/log-center.js).
    //
    // Автор помечается честно: actorType 'qr' — доступ по ссылке со
    // страницы scorer/marker, личность не подтверждена (правила раунда
    // разрешают ввод по QR без входа); 'account' — пользователь вошёл в
    // аккаунт. Это ровно та разница, которая нужна при разборе спорного счёта.
    function langEn() {
        return typeof root.currentLang !== 'undefined' && root.currentLang === 'en';
    }
    function scoreWord(kind) {
        if (kind === 'marker') return langEn() ? 'marker card' : 'карта маркера';
        if (kind === 'studio') return langEn() ? 'tournament' : 'турнир';
        return langEn() ? 'player card' : 'карта игрока';
    }
    function valText(v) {
        return (v === null || v === undefined) ? '—' : String(v);
    }
    function logScoreEvents(events) {
        if (typeof root.pestovoLogScores !== 'function') return;
        (events || []).forEach(function (ev) {
            if (!ev) return;
            var action = ev.oldScore === null || ev.oldScore === undefined
                ? (ev.newScore === null || ev.newScore === undefined ? 'score.saved_again' : 'score.entered')
                : (ev.newScore === null || ev.newScore === undefined ? 'score.cleared' : 'score.corrected');
            var who = ev.actorName || (ev.actorType === 'qr' ? (langEn() ? 'QR access' : 'доступ по QR') : (langEn() ? 'no sign-in' : 'без входа'));
            var msg = (ev.playerName || ev.playerId) +
                ' · ' + (langEn() ? 'hole ' : 'лунка ') + ev.hole + ': ' +
                valText(ev.oldScore) + ' → ' + valText(ev.newScore) +
                ' · ' + scoreWord(ev.kind) + ' · ' + who;
            try {
                root.pestovoLogScores(action, msg, {
                    roundId: ev.roundId || '', tournamentId: ev.tournamentId || '',
                    playerId: ev.playerId, playerName: ev.playerName || '',
                    hole: ev.hole, oldScore: ev.oldScore, newScore: ev.newScore,
                    kind: ev.kind, actorType: ev.actorType || 'account'
                });
            } catch (e) { /* журнал не должен ломать запись счёта */ }
        });
    }
    function actorKind(action) {
        if (action && action.qrAccess) return 'qr';
        return (root.currentUser && root.currentUser.uid) ? 'account' : 'qr';
    }
    function actorName(action) {
        try {
            var d = root.currentUserData;
            var nm = d && (d.name || d.displayName || d.email);
            if (nm) return String(nm);
        } catch (e) { /* имя необязательно */ }
        return '';
    }
    function playerLabel(p, pid) {
        if (!p) return String(pid);
        return String(p.name || [p.lastName, p.firstName, p.middleName].filter(Boolean).join(' ') || pid);
    }
    function sendDirect(action) {
        var database = getDatabase();
        var now = Date.now();
        if (action.studio) {
            var tid = action.tournamentId, dayId = action.dayId, pid = action.playerId, hole = String(action.hole);
            var studioUpdates = {};
            studioUpdates['tournaments/' + tid + '/scores/' + dayId + '/' + pid + '/' + hole] = action.score;
            if (action.requestId) {
                studioUpdates['tournaments/' + tid + '/_scoreAuditIds/' + action.requestId] = now;
            }
            var studioEvents = [{
                roundId: '', tournamentId: tid, playerId: pid, playerName: '',
                hole: Number(action.hole), oldScore: null, newScore: action.score,
                kind: 'studio', actorType: actorKind(action), actorName: actorName(action)
            }];
            return database.ref().update(studioUpdates).then(function() {
                // Старое значение турнирного счёта не читалось перед записью —
                // поэтому в событии оно пустое (честнее, чем выдуманное).
                logScoreEvents(studioEvents);
                return { ok: true, fallback: true, duplicate: false, confirmedAt: now };
            });
        }
        var rid = action.roundId;
        if (!rid) return Promise.reject(new Error('Missing roundId'));
        function applyOps(players) {
            var updates = {};
            var events = []; // журнал: что именно изменилось на каждой лунке
            (action.operations || []).forEach(function(op) {
                if (!op || !op.playerId || !op.hole) return;
                var pid = op.playerId;
                var hole = String(op.hole);
                var p = (players && players[pid]) || {};
                // Старое значение — до правки; нужно и журналу, и проверке ниже.
                var before = op.kind === 'marker'
                    ? ((p.markerScores && action.actorPlayerId && p.markerScores[action.actorPlayerId] &&
                        p.markerScores[action.actorPlayerId][hole]) != null ? p.markerScores[action.actorPlayerId][hole] : null)
                    : (p.scores && p.scores[hole] != null ? p.scores[hole] : null);
                events.push({
                    roundId: rid, tournamentId: '', playerId: pid,
                    playerName: playerLabel(p, pid), hole: Number(op.hole),
                    oldScore: before, newScore: op.score, kind: op.kind || 'score',
                    actorType: actorKind(action), actorName: actorName(action)
                });
                var pScores = p.scores || {};
                var pMarkerScores = p.markerScores || {};
                if (op.kind === 'marker') {
                    var markerId = action.actorPlayerId || p.markedBy || (root.currentUser && root.currentUser.uid) || 'marker';
                    if (op.score === null) {
                        updates['rounds/' + rid + '/players/' + pid + '/markerScores/' + markerId + '/' + hole] = null;
                        updates['rounds/' + rid + '/players/' + pid + '/markerSubmitted/' + markerId + '/' + hole] = null;
                        updates['markers/' + rid + '/' + pid + '/' + hole] = null;
                    } else {
                        updates['rounds/' + rid + '/players/' + pid + '/markerScores/' + markerId + '/' + hole] = op.score;
                        updates['rounds/' + rid + '/players/' + pid + '/markerSubmitted/' + markerId + '/' + hole] = true;
                        updates['markers/' + rid + '/' + pid + '/' + hole] = op.score;
                    }
                    var myScore = pScores[hole];
                    if (myScore !== undefined && myScore !== null && op.score !== null) {
                        updates['rounds/' + rid + '/players/' + pid + '/verified/' + hole] = (myScore === op.score);
                    }
                } else {
                    if (op.score === null) {
                        updates['rounds/' + rid + '/players/' + pid + '/scores/' + hole] = null;
                        updates['rounds/' + rid + '/players/' + pid + '/submitted/' + hole] = false;
                    } else {
                        updates['rounds/' + rid + '/players/' + pid + '/scores/' + hole] = op.score;
                        updates['rounds/' + rid + '/players/' + pid + '/submitted/' + hole] = true;
                    }
                    var markedBy = p.markedBy;
                    var markerVal = markedBy && pMarkerScores[markedBy] && pMarkerScores[markedBy][hole];
                    if (markerVal !== undefined && markerVal !== null && op.score !== null) {
                        updates['rounds/' + rid + '/players/' + pid + '/verified/' + hole] = (markerVal === op.score);
                    } else if (!markedBy && op.score !== null) {
                        // Маркера нет (одиночный раунд): счёт финальный сразу.
                        updates['rounds/' + rid + '/players/' + pid + '/verified/' + hole] = true;
                    }
                }
                if (!(p.holeTimes && p.holeTimes[hole])) {
                    updates['rounds/' + rid + '/players/' + pid + '/holeTimes/' + hole] = now;
                }
            });
            if (action.requestId) {
                updates['rounds/' + rid + '/_scoreAuditIds/' + action.requestId] = now;
            }
            return database.ref().update(updates).then(function() {
                logScoreEvents(events);
                return { ok: true, fallback: true, duplicate: false, confirmedAt: now };
            });
        }
        return database.ref('rounds/' + rid + '/players').once('value').then(function(snapshot) {
            return applyOps(snapshot.val() || {});
        }).catch(function() {
            return applyOps({});
        });
    }
    function actorId(roundId, id) {
        if (id) return id;
        try {
            var query = new URLSearchParams(root.location.search);
            var fromQr = query.get('as') || query.get('player');
            if (fromQr) return fromQr;
            var saved = localStorage.getItem('pestovo_acting_as_' + roundId);
            return saved || (root.currentUser && root.currentUser.uid) || null;
        } catch (e) { return (root.currentUser && root.currentUser.uid) || null; }
    }
    function send(action) {
        function tryCallable() {
            return client().then(function(functions) {
                return functions.httpsCallable(action.studio ? 'studioScoreWrite' : 'scoreWrite')(action);
            }).then(function(result) {
                return result.data;
            });
        }
        return tryCallable().catch(function(err) {
            var code = String(err && err.code || '').replace(/^functions\//, '').toLowerCase().replace(/_/g, '-');
            var isServerDown = !code || ['unavailable','internal','not-found','unknown','deadline-exceeded','unimplemented'].indexOf(code) >= 0;
            if (isServerDown && canDirectSend() && (typeof navigator === 'undefined' || navigator.onLine)) {
                // Прямая запись в базу — обход серверной проверки. В scoreAudit
                // такие записи помечаются 'legacy_direct_write', а здесь отметим
                // сам факт переключения: если он случается часто, функции не
                // задеплоены или падают.
                if (typeof root.pestovoLogScores === 'function') {
                    root.pestovoLogScores('score.direct', (root.currentLang === 'en'
                            ? 'Score written straight to the database — the server function is unavailable' + (code ? ' (' + code + ')' : '')
                            : 'Счёт записан напрямую в базу — серверная функция недоступна' + (code ? ' (' + code + ')' : '')),
                        { roundId: action.roundId || '', tournamentId: action.tournamentId || '', hole: Number(action.hole) || 0, code: code || 'no-code', studio: !!action.studio });
                }
                return sendDirect(action).catch(function(directErr) {
                    // Прямая запись отказала. Показываем ЕЁ причину, а не
                    // исходный CORS/'internal' от функции: иначе в логе
                    // видно 'internal' и настоящий отказ правил (какой
                    // именно узел не пустил) теряется — так и потерялась
                    // причина permission_denied на markers/….
                    throw directErr || err;
                });
            }
            throw err;
        });
    }
    root.pestovoScoreSend = send;
    root.pestovoScoreSendDirect = sendDirect;
    function pending() {
        return typeof root.hasPendingScoreActions === 'function' && root.hasPendingScoreActions();
    }
    function transient(err) {
        var code = String(err && err.code || '').replace(/^functions\//, '').toLowerCase().replace(/_/g, '-');
        return ['unavailable','deadline-exceeded','internal','unknown','resource-exhausted','aborted'].indexOf(code) >= 0 ||
            (!code && (typeof navigator !== 'undefined' && !navigator.onLine ||
                /network|failed to fetch|timeout|connection/i.test(String(err && err.message || ''))));
    }
    function queue(action) {
        if (typeof root.queueOfflineScoreAction !== 'function' || !root.queueOfflineScoreAction(action)) {
            if (typeof root.pestovoLogScores === 'function') {
                root.pestovoLogScores('score.queue.fail', (root.currentLang === 'en' ? 'Score could not be queued (storage is full or unavailable)' : 'Счёт не удалось поставить в очередь (хранилище недоступно или переполнено)'),
                    { roundId: action.roundId || '', hole: Number(action.hole) || 0, offline: true });
            }
            return Promise.reject(new Error('Cannot store pending score'));
        }
        if (typeof root.pestovoLogScores === 'function') {
            var ops = action.operations || [];
            var what = action.studio ? ((root.currentLang === 'en' ? 'tournament · hole ' : 'турнир · лунка ') + action.hole)
                : (ops.length + (root.currentLang === 'en' ? ' hole(s)' : ' лунк(и)'));
            root.pestovoLogScores('score.queue', (root.currentLang === 'en' ? 'Score saved on the device, waiting for the server: ' : 'Счёт сохранён на устройстве, ждём сервер: ') + what,
                { roundId: action.roundId || '', tournamentId: action.tournamentId || '', holes: ops.length, offline: true, studio: !!action.studio });
        }
        if (typeof root.toast === 'function') root.toast(root.currentLang === 'en' ? '📡 Score queued; awaiting server confirmation' : '📡 Счёт в очереди — ждём подтверждения сервера', 'warn');
        // Once a queued action exists, all later actions must be replayed in order.
        if (typeof root.syncOfflineScores === 'function' && typeof navigator !== 'undefined' && navigator.onLine) {
            setTimeout(root.syncOfflineScores, 0);
        }
        return Promise.resolve({offline:true});
    }
    var tail = Promise.resolve();
    function submit(action) {
        // Serialize attempts in this tab; a failed first attempt must join the
        // queue before the second action can overtake it on the server.
        var result = tail.then(function() {
            if ((typeof navigator !== 'undefined' && !navigator.onLine) || pending()) return queue(action);
            return send(action).catch(function(err) {
                if (transient(err)) return queue(action);
                if (typeof root.pestovoLogScores === 'function') {
                    root.pestovoLogScores('score.fail', (root.currentLang === 'en' ? 'Score was not saved: ' : 'Счёт не сохранён: ') +
                        String((err && (err.code || err.message)) || err),
                        { roundId: action.roundId || '', tournamentId: action.tournamentId || '', hole: Number(action.hole) || 0, code: String((err && err.code) || '') });
                }
                throw err;
            });
        });
        tail = result.then(function() {}, function() {});
        return result;
    }
    root.pestovoStudioScoreWrite = function(tournamentId, dayId, playerId, hole, score) {
        var action = {studio:true,tournamentId:tournamentId,dayId:dayId,playerId:playerId,
            hole:Number(hole),score:score,requestId:uid(),queuedAt:Date.now(),
            authUid:(root.currentUser&&root.currentUser.uid)||null};
        return submit(action);
    };
    root.pestovoScoreWrite = function(roundId, operations, actingId) {
        var action = {
            roundId: roundId, operations: operations, actorPlayerId: actorId(roundId, actingId),
            qrAccess: !!(root.location && /(?:^|\/)(?:scorer|marker|setup-round)\.html$/.test(root.location.pathname || '') &&
                new URLSearchParams(root.location.search || '').get('round') === roundId &&
                (new URLSearchParams(root.location.search || '').has('as') || new URLSearchParams(root.location.search || '').has('player'))),
            requestId: uid(), queuedAt: Date.now(),
            authUid: (root.currentUser && root.currentUser.uid) || null
        };
        return submit(action);
    };
})(typeof window !== 'undefined' ? window : this);
