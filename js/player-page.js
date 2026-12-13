// js/player-page.js — отдельная страница профиля игрока (player.html?id=…).
//
// Зачем. Профиль игрока жил в модалке поверх любой страницы
// (openPlayerProfileModal, js/utils.js) — длинный список раундов упирался в
// модалку, ссылку на профиль нельзя было отправить. Теперь у каждого профиля
// своя страница: постоянный адрес player.html?id=<uid>, шапка с аватаром и
// HCP, плитки статистики по играм, достижения и полная история раундов.
// Все точки входа (строки «Все раунды», «Игроки», nav-профиль, live-списки)
// по-прежнему зовут data-act="openPlayerProfileModal" — эта функция теперь
// ведёт сюда (см. js/utils.js).
'use strict';

document.addEventListener('DOMContentLoaded', function () {
    if (typeof initNav === 'function') initNav();
    var params = new URLSearchParams(window.location.search || '');
    loadPlayerProfilePage(params.get('id') || '', params.get('round') || '');
});

// Firebase отвечает асинхронно, а страница рисуется сразу: свой профиль нужно
// перечитать после авторизации. Иначе не сработает автоматическое обновление
// гандикапа (pestovoAutoSyncHcp пишет только свой uid) и «Редактировать».
if (typeof pestovoOnAuthReady === 'function') {
    pestovoOnAuthReady(function (u, d) {
        if (!u || !d) return;
        var params = new URLSearchParams(window.location.search || '');
        var id = params.get('id') || '';
        if (!id || String(u.uid) !== String(id)) return;
        // Гандикап мог только что обновиться из базы: перерисовываем профиль
        // ПОСЛЕ записи, иначе на экране осталось бы старое значение.
        var wait = (typeof pestovoAutoSyncHcp === 'function')
            ? pestovoAutoSyncHcp({ profile: Object.assign({}, d) }).catch(function () { return null; })
            : Promise.resolve(null);
        wait.then(function () { loadPlayerProfilePage(id, params.get('round') || ''); });
    });
}

// Назад: на страницу, с которой пришли (иначе — на «Игроки»).
function ppGoBack() {
    if (window.history && window.history.length > 1) window.history.back();
    else window.location.href = 'players.html';
}

function loadPlayerProfilePage(playerId, roundId) {
    var root = document.getElementById('pp-body');
    if (!root) return;
    if (!playerId) { renderPlayerProfileError(root); return; }
    if (typeof db === 'undefined' || !db) { renderPlayerProfileError(root); return; }
    root.innerHTML = '<div class="loading"><div class="spinner"></div></div>';

    var userPromise = db.ref('usersPublic/' + playerId).once('value')
        .then(function (sn) { return sn.val(); }).catch(function () { return null; });
    var roundPromise = roundId
        ? db.ref('rounds/' + roundId).once('value').then(function (sn) { return sn.val(); }).catch(function () { return null; })
        : Promise.resolve(null);

    Promise.all([userPromise, roundPromise]).then(function (res) {
        var u = res[0];
        var rd = res[1];

        // Гость без usersPublic: поднимаем профиль из данных раунда —
        // как это делала модалка (js/utils.js, openPlayerProfileModal).
        if (!u && rd && rd.players && rd.players[playerId]) {
            var p = rd.players[playerId];
            var displayName = (typeof playerDisplayName === 'function') ? playerDisplayName(p, playerId) : (p.name || '—');
            u = {
                name: displayName !== '—' ? displayName : ((currentLang === 'en') ? 'Guest' : 'Гость'),
                handicap: (p.exactHcpRaw != null && p.exactHcpRaw !== '') ? p.exactHcpRaw : (p.exactHcp == null ? null : p.exactHcp),
                gender: p.gender || 'men',
                isGuest: true,
                roundsPlayed: 1
            };
        }

        if (!u) { renderPlayerProfileError(root); return; }

        // Свой профиль: сначала подтягиваем свежий гандикап из базы клуба.
        // Ночная пересборка обновляет HI в базе, а профиль раньше оставался
        // старым, пока игрок сам не нажмёт «Обновить гандикап из АГР». Теперь
        // профиль забирает значение сам и показывает изменение «было → стало»
        // (v1.196.0). Чужой профиль не трогаем — пишем только свой uid.
        var meId = (typeof currentUser !== 'undefined' && currentUser && currentUser.uid) ? String(currentUser.uid) : '';
        var selfSync = (meId && meId === String(playerId) && typeof pestovoAutoSyncHcp === 'function')
            ? pestovoAutoSyncHcp({
                profile: Object.assign({}, u, (typeof currentUserData !== 'undefined' && currentUserData) || {})
            }).then(function (res) {
                return (res && res.user) ? res.user : u;
            }).catch(function () { return u; })
            : Promise.resolve(u);

        // Читаем историю раундов напрямую из rounds (открыт для гостей),
        // а не из users/$uid/history (требует авторизации).
        return selfSync.then(function (merged) {
            u = merged || u;
            return loadPlayerHistoryFromRounds(playerId);
        }).then(function(allRounds) {
            // Тихий ремонт собственной истории: раунд уже виден в профиле
            // (список собран из rounds), а записи в users/<uid>/history могло не
            // быть — так выглядели групповые раунды, где за игрока вводил
            // маркер. Счётчики «Раундов»/лучшие результаты подтягиваются туда же.
            try { pestovoSyncPlayerHistoryEntries(playerId, allRounds); } catch (e) { console.warn('[silent]', e); }
            renderPlayerProfilePage(root, playerId, u, rd, allRounds);
            if (allRounds.length > 0 && typeof pestovoInitProfileHistory === 'function') {
                pestovoInitProfileHistory(playerId, u, allRounds);
            }
        });
    }).catch(function () {
        renderPlayerProfileError(root);
    });
}

function renderPlayerProfileError(root) {
    var en = currentLang === 'en';
    root.innerHTML = '<div class="card" style="padding:34px 20px;text-align:center;">' +
        '<div style="font-size:38px;margin-bottom:10px;">🏌️</div>' +
        '<p style="color:var(--muted);margin:0 0 16px;">' + (en ? 'Player profile not found' : 'Профиль игрока не найден') + '</p>' +
        '<button type="button" class="btn btn-og btn-sm" data-act="ppGoBack"><i class="fas fa-arrow-left"></i> ' + (en ? 'Back' : 'Назад') + '</button>' +
        '</div>';
}

// Читает историю раундов напрямую из rounds (открыт для чтения всем),
// а не из users/$uid/history (требует авторизации).
function loadPlayerHistoryFromRounds(playerId) {
    if (typeof db === 'undefined' || !db) return Promise.resolve([]);
    return db.ref('rounds').once('value').then(function(sn) {
        var rounds = sn.val() || {};
        var history = [];
        Object.keys(rounds).forEach(function(rid) {
            var r = rounds[rid];
            if (!r || !r.players || !r.players[playerId]) return;
            if (r.status !== 'completed') return;
            var p = r.players[playerId];
            if (!p) return;
            // Карточку участника мог вести маркер: тогда своих счётов у него нет,
            // а введённые маркером лежат в p.markerScores[markedBy]. Раунд
            // обязан попасть в профиль КАЖДОМУ участнику, поэтому считаем по
            // фактически заполненной карточке (pestovoRoundPlayerStats).
            var eff = (typeof pestovoRoundPlayerStats === 'function') ? pestovoRoundPlayerStats(r, playerId, p) : null;
            var scores = eff ? eff.scores : (p.scores || {});
            var order = (typeof getRoundOrder === 'function') ? getRoundOrder(r) : undefined;
            var stats = eff ? eff.stats : ((typeof calcRoundStats === 'function')
                ? calcRoundStats(scores, p.fieldHcp || 0, p.exactHcp || 0, order)
                : null);
            if (!stats || !stats.gross) return;
            // Тот же формат, что и при записи истории. ID раунда не является
            // push-ключом в users/$uid/history и не годится для удаления.
            var entry = roundHistoryEntry(rid, r, p, stats, scores, playerId);
            entry.date = r.completedAt || r.startTime || r.createdAt || 0;
            history.push(entry);
        });
        history.sort(function(a, b) { return (b.date || 0) - (a.date || 0); });
        return history;
    });
}

function renderPlayerProfilePage(root, playerId, u, rd, allRounds) {
    var en = currentLang === 'en';
    var isMe = (typeof currentUser !== 'undefined' && currentUser && currentUser.uid === playerId);
    var gIcon = u.gender === 'women' ? '👩' : '👨';
    var roundsWord = en ? 'rounds' : 'раундов';
    var hTag = en ? 'h' : 'л';

    // ── Шапка профиля: аватар, имя, HCP, ТИ, счётчики ──────────────────
    var hcpSync = (typeof buildHcpProfileSyncHtml === 'function') ? buildHcpProfileSyncHtml(u) : { meta: null, banner: '' };
    // Без даты обновления профиль всё равно показывает гандикап: значение
    // берём из записи игрока, а если его там нет — из базы клуба АГР
    // (v1.196.2). Раньше здесь был ноль-гандикап «0,0» у гостей из раундов.
    var hcpDisp = (typeof pestovoHcpDisplay === 'function')
        ? pestovoHcpDisplay(u)
        : { text: (u.handicap != null ? fmtExactHcp(u.handicap) : '—'), title: '', fromBase: false, shortDate: '' };
    var plainHcpSpan = '<span' + (hcpDisp.title ? ' title="' + escapeHtml(hcpDisp.title) + '"' : '') +
        '><i class="fas fa-golf-ball"></i> HCP: ' + hcpDisp.text + '</span>';
    var profileAvatarHtml = fmtUserAvatar(u, 96);
    if (hcpSync.meta !== null && typeof getHcpBadgeVariant === 'function' && getHcpBadgeVariant() === '3') {
        profileAvatarHtml = hcpAvatarWrapHtml(profileAvatarHtml, getHcpSyncInfo(u));
    }

    var html = '<div class="pp-topbar">' +
        '<button type="button" class="btn btn-og btn-sm" data-act="ppGoBack"><i class="fas fa-arrow-left"></i> ' + (en ? 'Back' : 'Назад') + '</button>' +
        '</div>';

    html += '<div class="card pp-hero">';
    html += '<div class="pp-hero-avatar">' + profileAvatarHtml + '</div>';
    html += '<div class="pp-hero-main">';
    html += '<div class="pp-name">' + gIcon + ' ' + escapeHtml((typeof privacyDisplayName === 'function') ? privacyDisplayName(u, playerId) : (u.name || '')) + '</div>';
    html += '<div class="pp-meta">';
    html += hcpSync.meta !== null ? hcpSync.meta : plainHcpSpan;
    if (u.defaultTee) html += '<span><i class="fas fa-golf-ball-tee"></i> Tee: ' + fmtTeePill(u.defaultTee) + '</span>';
    // Счётчик не может быть меньше числа раундов, реально показанных в профиле:
    // у второго участника группового раунда usersPublic.roundsPlayed мог
    // остаться старым (агрегаты чужого аккаунта правилами не пишутся).
    var shownRounds = allRounds.length;
    html += '<span><i class="fas fa-flag"></i> ' + Math.max(u.roundsPlayed || 0, shownRounds) + ' ' + roundsWord + '</span>';
    if (u.bestGross) html += '<span><i class="fas fa-trophy"></i> Gross (18' + hTag + '): ' + u.bestGross + '</span>';
    html += '</div>';
    if (hcpSync.banner) html += hcpSync.banner;
    // Изменение гандикапа: «12,4 ↓ 12,1 · 13.12.26 · ночная база клуба».
    // Живёт в профиле до следующего изменения значения (v1.196.0).
    if (typeof buildHcpChangeHtml === 'function') {
        var hcpChange = buildHcpChangeHtml(u);
        if (hcpChange) html += hcpChange;
    }
    if (isMe) {
        html += '<div class="pp-actions">' +
            '<button type="button" class="btn btn-og btn-sm" data-act="renderProfileEditForm" data-arg="' + escapeHtml(playerId) + '"><i class="fas fa-user-pen"></i> ' + t('edit_profile') + '</button>' +
            '</div>';
    }
    html += '</div></div>';

    // ── Плитки статистики по играм ─────────────────────────────────────
    var played = allRounds.length;
    var bestGross = null, bestStable = null, birdies = 0, eagles = 0, hio = 0, holes = 0;
    allRounds.forEach(function (r) {
        birdies += (r.birdies || 0);
        eagles += (r.eagles || 0);
        hio += (r.holeInOne || 0);
        holes += (r.holes || 0);
        if (r.holes === 18 && !r.pickups && r.gross) {
            if (bestGross === null || r.gross < bestGross) bestGross = r.gross;
        }
        if (r.holes === 18 && r.stablefordField != null) {
            if (bestStable === null || r.stablefordField > bestStable) bestStable = r.stablefordField;
        }
    });
    function ppTile(val, lbl) {
        return '<div class="pp-tile"><div class="pp-tile-val">' + val + '</div><div class="pp-tile-lbl">' + lbl + '</div></div>';
    }
    html += '<div class="pp-tiles">';
    html += ppTile(played, en ? 'Rounds' : 'Раундов');
    html += ppTile(bestGross != null ? bestGross : '—', en ? 'Best Gross (18' + hTag + ')' : 'Лучший Gross (18' + hTag + ')');
    html += ppTile(bestStable != null ? bestStable : '—', en ? 'Best Stableford' : 'Лучший Стаблфорд');
    html += ppTile(birdies, en ? 'Birdies' : 'Берди');
    html += ppTile(eagles + (hio ? ' 🎯' + hio : ''), en ? 'Eagles' : 'Иглы');
    html += ppTile(holes, en ? 'Holes played' : 'Сыграно лунок');
    html += '</div>';

    // ── Счётная карточка конкретного раунда (?round=…) ─────────────────
    if (rd && rd.players && rd.players[playerId]) {
        var roundPlayer = rd.players[playerId];
        var roundPlayerTee = (roundPlayer && roundPlayer.tee) || (rd && rd.tee) || 'wh';
        html += '<div class="card pp-section" style="padding:16px 18px;">';
        html += '<h3><i class="fas fa-table"></i> ' + (en ? 'Round Scorecard' : 'Счётная карточка раунда') +
            ' (' + pestovoRoundFormatBadge(rd, 'Stroke') + ' · ' + t('tee_select') + ': ' + fmtTeePill(roundPlayerTee) + ')</h3>';
        // Матч/команда одной строкой: у ЗАВЕРШЁННОГО матчевого раунда первой
        // строкой идёт исход (v1.195.0), у идущего — состояние матча. В профиле
        // по ссылке ?round=… раунд известен целиком.
        var ppOutcome = (typeof pestovoMatchOutcomeStripHTML === 'function') ? pestovoMatchOutcomeStripHTML(rd) : '';
        if (ppOutcome) {
            html += '<div class="pp-outcome" style="margin:6px 0 10px;">' + ppOutcome + '</div>';
        } else if (typeof pestovoRoundStateStripHTML === 'function') {
            var ppStrip = pestovoRoundStateStripHTML(rd);
            if (ppStrip) html += '<div class="lwl-mp-strip" style="margin:6px 0 10px;">' + ppStrip + '</div>';
        }
        if (typeof generatePestovoScorecardHTML === 'function') {
            html += generatePestovoScorecardHTML(roundPlayer, rd, { compact: true });
        }
        html += '</div>';
    }

    // ── Достижения и статистика ────────────────────────────────────────
    if (played > 0 && typeof renderTrophyCabinet === 'function') {
        html += '<div class="card pp-section" style="padding:16px 18px;">';
        html += '<h3><i class="fas fa-award"></i> ' + (en ? 'Achievements and statistics' : 'Достижения и статистика') + '</h3>';
        html += renderTrophyCabinet(u, allRounds);
        if (typeof renderScoringDistributionBar === 'function') html += renderScoringDistributionBar(allRounds);
        html += '</div>';
    }

    // ── История раундов: вкладки, фильтры, карточки ────────────────────
    html += '<div class="card pp-section" style="padding:16px 18px;">';
    html += '<h3><i class="fas fa-history"></i> ' + t('round_history') + ' (' + played + ')</h3>';
    html += '<div id="pr-history-root" data-player-id="' + escapeHtml(playerId) + '"></div>';
    if (played === 0) {
        html += '<p style="color:var(--muted);margin:6px 0 0;">' + (en ? 'No rounds in history yet' : 'В истории пока нет раундов') + '</p>';
    }
    html += '</div>';

    root.innerHTML = html;
    try {
        var nameForTitle = (typeof privacyDisplayName === 'function') ? privacyDisplayName(u, playerId) : (u.name || '');
        document.title = nameForTitle + ' — ' + t('brand_name');
    } catch (e) { console.warn('[silent]', e); }
}


// ==========================================
// РЕМОНТ ИСТОРИИ ПРОФИЛЯ
// ==========================================
// Список раундов профиля собирается из rounds (открыты на чтение всем), а
// счётчики и «лучшие» результаты живут в users/<uid>. Групповой раунд, где
// карточку игрока вёл маркер, мог попасть в список, но не в users/<uid>/history:
// запись истории не создавалась вовсе (см. pestovoPlayerRoundScores в
// js/utils.js). Тогда же расходятся и счётчики.
//
// Дописываем недостающие записи — идемпотентно, по roundId. Писать можно
// только в свой профиль (владелец) или админу; для чужого не-админского
// профиля чтение истории правилами не разрешено, поэтому функция просто
// ничего не делает (ошибка гасится).
function pestovoSyncPlayerHistoryEntries(playerId, entries) {
    if (typeof db === 'undefined' || !db) return Promise.resolve(false);
    var isMe = (typeof currentUser !== 'undefined' && currentUser && currentUser.uid === playerId);
    var isAdmin = (typeof pestovoIsAdminViewer === 'function') ? !!pestovoIsAdminViewer() : false;
    if (!isMe && !isAdmin) return Promise.resolve(false);
    if (!entries || !entries.length) return Promise.resolve(false);
    return db.ref('users/' + playerId + '/history').once('value').then(function (sn) {
        var hist = (sn && sn.val()) || {};
        var known = {};
        var bestG = null, bestS = null;
        Object.keys(hist).forEach(function (k) {
            var r = hist[k];
            if (!r || typeof r !== 'object') return;
            if (r.roundId) known[r.roundId] = true;
            if (r.holes !== 18) return;
            if (!r.pickups && r.gross) { if (bestG === null || r.gross < bestG) bestG = r.gross; }
            if (r.stablefordField) { if (bestS === null || r.stablefordField > bestS) bestS = r.stablefordField; }
        });
        var missing = entries.filter(function (e) { return e && e.roundId && !known[e.roundId]; });
        if (!missing.length) return false;
        var updates = {};
        missing.forEach(function (e) {
            var key = db.ref('users/' + playerId + '/history').push().key;
            updates['users/' + playerId + '/history/' + key] = e;
            known[e.roundId] = true;
            if (e.holes === 18) {
                if (!e.pickups && e.gross && (bestG === null || e.gross < bestG)) bestG = e.gross;
                if (e.stablefordField && (bestS === null || e.stablefordField > bestS)) bestS = e.stablefordField;
            }
        });
        var total = Object.keys(known).length;
        updates['users/' + playerId + '/roundsPlayed'] = total;
        updates['users/' + playerId + '/bestGross'] = bestG;
        updates['users/' + playerId + '/bestStableford'] = bestS;
        return db.ref().update(updates).then(function () {
            // Зеркало usersPublic: карточки игроков читают агрегаты оттуда.
            return db.ref('usersPublic/' + playerId).update({
                roundsPlayed: total, bestGross: bestG, bestStableford: bestS
            }).catch(function () {}).then(function () { return true; });
        }).catch(function () { return false; });
    }).catch(function () { return false; });
}
