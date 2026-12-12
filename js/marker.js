var mkRid = null, mkPid = null, mkRound = null;
var mkHole = 1, mkScore = 0, mkScores = {}, mkPScores = {};
var mkChanging = false;
var mkDraft = false; // Do not overwrite local input on unrelated round snapshots.
var mkSaving = false;
var mkPaceTimer = null;

function mkGet(id){ try{ return document.getElementById(id); }catch(e){ return null; } }

document.addEventListener('pestovo-stableford-default-change', function() {
    if (mkRound && typeof updDisp === 'function') updDisp();
});

document.addEventListener('DOMContentLoaded', function() {
    if (typeof initNav === 'function') initNav();
    var p = new URLSearchParams(window.location.search);
    mkRid = p.get('round'); mkPid = p.get('player');
    if (!mkRid || !mkPid) {
        var errEl = mkGet('mk-err'); if (errEl) errEl.classList.remove('hidden');
        return;
    }
    if (!(typeof pestovoQrAuthPending !== 'undefined' && pestovoQrAuthPending)) loadMk();
    if (mkPaceTimer) { clearInterval(mkPaceTimer); mkPaceTimer = null; }
    mkPaceTimer = setInterval(function() {
        if (mkRound && typeof renderPaceAssistant === 'function' && typeof isBatterySaverEnabled === 'function') {
            try{ renderPaceAssistant('mk-pace-assistant', mkRound); }catch (e) { console.warn("[silent]", e); }
        }
    }, (typeof isBatterySaverEnabled === 'function' && isBatterySaverEnabled()) ? 60000 : 30000);
});

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('pagehide', function() {
        if (mkPaceTimer) { clearInterval(mkPaceTimer); mkPaceTimer = null; }
    });
}

// Хук готовности авторизации: navAuth вызывается базовой onAuthReady (js/utils.js),
// здесь только загрузка данных раунда маркера (аудит 2026-10, п.13).
pestovoOnAuthReady(function (user, data) {
    if (user && mkRid && mkPid && !(typeof pestovoQrAuthPending !== 'undefined' && pestovoQrAuthPending)) loadMk();
});

var mkLoadStarted = false;
var mkScoresLoaded = false;
function mkSelectResumeHole() {
    if (mkChanging || mkSaving || mkDraft || !mkRound || !mkRound.players || !mkRound.players[mkPid]) return;
    var order = getRoundOrder(mkRound);
    var resume = typeof getSavedResumeHole === 'function' ? getSavedResumeHole(mkRid, mkPid, order, mkRound.players[mkPid]) : null;
    mkHole = resume || order.find(function(h) { return !(parseInt(mkScores[h], 10) >= 1); }) || order[order.length - 1];
}
function loadMk() {
    if (mkLoadStarted) return;
    mkLoadStarted = true;
    if (typeof db === 'undefined') {
        var errEl = mkGet('mk-err'); if (errEl) errEl.classList.remove('hidden');
        return;
    }
    db.ref('rounds/' + mkRid).on('value', function(sn) {
        mkRound = sn.val();
        if (!mkRound || !mkRound.players || !mkRound.players[mkPid]) {
            var e1 = mkGet('mk-err'); if (e1) e1.classList.remove('hidden');
            var b1 = mkGet('mk-body'); if (b1) b1.classList.add('hidden');
            return;
        }
        var e2 = mkGet('mk-err'); if (e2) e2.classList.add('hidden');
        var b2 = mkGet('mk-body'); if (b2) b2.classList.remove('hidden');

        var pl = mkRound.players[mkPid];
        var playerTee = (pl && pl.tee) || (mkRound && mkRound.tee) || 'wh';
        var prefix = (typeof t === 'function' ? t('marker_for') : 'Marker for');
        var titleEl = mkGet('mk-title'); if (titleEl) titleEl.textContent = prefix + ': ' + (pl.name || (typeof t === 'function' ? t('player') : 'Player'));
        var subEl = mkGet('mk-sub'); if (subEl) subEl.textContent = (typeof t === 'function' ? t('tee_select') : 'Tee') + ': ' + (typeof pestovoTeeLabel === 'function' ? pestovoTeeLabel(playerTee) : playerTee);
        mkPScores = pl.scores || {};
        if (typeof renderPaceAssistant === 'function') { try{ renderPaceAssistant('mk-pace-assistant', mkRound); }catch (e) { console.warn("[silent]", e); } }
        if (typeof listenForOfficialCallState === 'function') {
            try{
                listenForOfficialCallState({
                    roundId: mkRid,
                    playerId: mkPid,
                    prefix: 'mk',
                    canEdit: true,
                    hole: function() { return mkHole; },
                    playerName: 'Marker (' + (pl.name || 'Player') + ')',
                    flightMembers: []
                });
            }catch (e) { console.warn("[silent]", e); }
        }

        mkSelectResumeHole();

        // Во время ввода/записи полную перерисовку не запускаем (см. scorer.js):
        // каждый set() возвращается в listener и на быстрых нажатиях замораживал страницу.
        if (!mkChanging && !mkSaving) {
            if (typeof buildHoles === 'function') buildHoles();
            if (!mkDraft && typeof renderHole === 'function') renderHole();
            if (typeof renderSum === 'function') renderSum();
            if (typeof checkVerify === 'function') checkVerify();
        }
    });

    try{
        db.ref('markers/' + mkRid + '/' + mkPid).on('value', function(sn) {
            var first = !mkScoresLoaded;
            mkScores = sn.val() || {};
            mkScoresLoaded = true;
            if (mkRound && mkRound.players && mkRound.players[mkPid] && !mkDraft && !mkChanging && !mkSaving) {
                if (first) mkSelectResumeHole();
                renderHole();
            }
            if (typeof buildHoles === 'function') buildHoles();
            if (typeof renderSum === 'function') renderSum();
            if (typeof checkVerify === 'function') checkVerify();
        });
    }catch (e) { console.warn("[silent]", e); }
}

// Разметка кнопок — общая (pestovoBuildHoles в js/score-display.js), состояния
// считает страница: у маркера «ввёл / не ввёл» — это его собственный счёт,
// потому что именно он подтверждает счёт игрока.
function buildHoles() {
    if (!mkRound) return;
    var mkPlayer = (mkRound && mkRound.players && mkRound.players[mkPid]) || {};
    pestovoBuildHoles({
        el: mkGet('mk-holes'),
        round: mkRound,
        currentHole: mkHole,
        fieldHcp: mkPlayer.fieldHcp !== undefined ? mkPlayer.fieldHcp : ((mkRound && mkRound.fieldHcp) || 0),
        go: 'goMk',
        playerScore: function(h) { return mkPScores[h]; },
        markerScore: function(h) { return mkScores[h]; },
        stateClass: function(h, ps, ms) {
            // confirmed — зелёная, mismatch — мигает красным, введён один счёт — мигает серым
            var cls = '';
            if (ps >= 1 && ms >= 1 && ps === ms) cls += ' verified';
            else if (ps >= 1 && ms >= 1) cls += ' mismatch';
            else if (ms >= 1 || ps >= 1) cls += ' pending';
            // Текущая лунка, где маркер ещё не ввёл счёт, мигает серым.
            if (h === mkHole && !(ms >= 1)) cls += ' cur-blink';
            return cls;
        }
    });
}

function goMk(h) {
    if (mkSaving) return;
    h = Number(h);
    if (!Number.isInteger(h) || h < 1 || h > 18) return;
    if (typeof getRoundOrder === 'function' && getRoundOrder(mkRound).indexOf(h) < 0) return;
    mkChanging = true;
    mkDraft = false;
    mkHole = h; mkScore = 0;
    buildHoles();
    if (typeof rememberResumeHole === 'function') rememberResumeHole(mkRid, mkPid, h);
    if (typeof renderHole === 'function') renderHole();
    if (typeof checkVerify === 'function') checkVerify();
    setTimeout(function() { mkChanging = false; }, 100);
}

// Реализация — js/score-display.js (общая со scorer.js); здесь только
// подстановка глобалов страницы маркера: у маркера в шапке только номер
// лунки и пар, ни дальности, ни дедлайна нет.
function renderHole() {
    pestovoRenderHole({
        hole: mkHole,
        round: mkRound,
        pid: mkPid,
        get: mkGet,
        ids: { hole: 'mk-hole', par: 'mk-par' },
        scores: mkScores,
        setScore: function (v) { mkScore = v; },
        update: updDisp
    });
    // Пин-позиция справа: панель всегда показывает открытую лунку.
    if (typeof pestovoPinPanelHole === 'function') pestovoPinPanelHole('marker', mkHole);
}

function adjMk(d) {
    if (mkSaving) return;
    d = parseInt(d, 10);
    if (!Number.isFinite(d)) return;
    mkDraft = true;
    mkScore = Math.max(1, Math.min(20, mkScore + d));
    if (typeof vib === 'function') vib();
    if (typeof updDisp === 'function') updDisp();
    if (typeof animateScoreElement === 'function') animateScoreElement('mk-disp');
}

// Реализация — js/score-display.js (общая со scorer.js); здесь только
// подстановка глобалов страницы маркера.
function updDisp() {
    if (typeof pestovoUpdScoreDisplay !== 'function') return;
    pestovoUpdScoreDisplay({
        hole: mkHole,
        round: mkRound,
        pid: mkPid,
        score: mkScore,
        get: mkGet,
        dispId: 'mk-disp',
        resultId: 'mk-result'
    });
}

// Состояния сверки общие с scorer.js (pestovoCheckVerify в js/score-display.js);
// здесь — подписи маркера и третье состояние «игрок ввёл, ждём подтверждения».
function checkVerify() {
    var langIsEn = (typeof currentLang !== 'undefined' && currentLang === 'en');
    pestovoCheckVerify({
        box: mkGet('mk-verify'),
        playerScore: mkPScores[mkHole],
        markerScore: mkScores[mkHole],
        matched: function (n) { return langIsEn ? 'Matched: ' + n : 'Совпадает: ' + n + ' уд.'; },
        playerLabel: function (n) { return (langIsEn ? 'Player: ' : 'Игрок: ') + esc(n); },
        markerLabel: function (n) { return (langIsEn ? 'Marker: ' : 'Маркер: ') + esc(n); },
        waiting: function (n) {
            return langIsEn ? 'Player entered: ' + esc(n) + '. Awaiting confirmation.'
                : 'Игрок ввёл: ' + esc(n) + '. Ожидает подтверждения';
        }
    });
}

function mkSetSaving(on) {
    mkSaving = !!on;
    var btn = mkGet('mk-save-btn');
    if (btn) btn.disabled = !!on;
}

// Игрок, за которого вводит маркер, уже сдал карточку — подтверждение по
// закрытой карточке не принимается (см. scorer.js).
function mkTargetClosed() {
    if (!mkRound || !mkPid || !mkRound.players || !mkRound.players[mkPid]) return true;
    if (typeof isPlayerFinishedRound === 'function' && isPlayerFinishedRound(mkRound, mkPid)) return true;
    if (typeof isRoundOpenForScoring === 'function') return !isRoundOpenForScoring(mkRound, Date.now(), mkPid);
    return false;
}

// Пояснение, почему ввод закрыт. Раунд, созданный стартовым листом заранее,
// до старта закрыт — это не «игрок уже сдал карточку», а «ввод откроется со
// стартом» (QR со счётной карточки сканируют чаще всего именно до старта).
// Та же логика и тот же текст, что в scClosedMessage() (js/scorer.js).
function mkClosedMessage() {
    var isEn = (typeof currentLang !== 'undefined' && currentLang === 'en');
    if (typeof toast !== 'function') return;
    if (typeof isRoundGatedByStart === 'function' && isRoundGatedByStart(mkRound, Date.now())) {
        var at = (typeof fmtTime === 'function' && mkRound && mkRound.startTime) ? fmtTime(mkRound.startTime) : '';
        toast(isEn
            ? '⏳ The round starts at ' + at + ' — score entry opens at the start time.'
            : '⏳ Раунд стартует в ' + at + ' — ввод счёта откроется со стартом.', 'info');
        return;
    }
    toast(isEn
        ? '🔒 This player has already finished the round — the card is closed.'
        : '🔒 Игрок уже завершил раунд — карточка закрыта.', 'info');
}

function mkSaveStatus(ru, en) {
    var el = mkGet('mk-save-status');
    if (el) el.textContent = typeof currentLang !== 'undefined' && currentLang === 'en' ? en : ru;
}

function saveMk() {
    if (mkScore < 1) { if (typeof toast === 'function' && typeof t === 'function') toast(t('msg_score_min'), 'error'); return; }
    // Защита от «пулемётного» нажатия кнопки (см. scorer.js).
    if (mkSaving) return;
    if (mkRound && mkRound.paused) { toast(t('round_paused'), 'error'); return; }
    if (mkTargetClosed()) { mkClosedMessage(); return; }
    var parForGuard = typeof holePar === 'function' ? holePar(mkHole) : 4;
    if (typeof pestovoConfirmUnusualScore === 'function' && !saveMk._confirmed &&
        typeof pestovoScoreIsUnusual === 'function' && pestovoScoreIsUnusual(mkScore, parForGuard)) {
        var check = { rid: mkRid, pid: mkPid, hole: mkHole, score: mkScore };
        pestovoConfirmUnusualScore(check.score, parForGuard, check.hole).then(function (ok) {
            if (!ok || check.rid !== mkRid || check.pid !== mkPid || check.hole !== mkHole || check.score !== mkScore) return;
            saveMk._confirmed = true;
            try { saveMk(); } finally { saveMk._confirmed = false; }
        });
        return;
    }
    mkSaving = true;
    mkSetSaving(true);
    mkSaveStatus('Отправляем счёт…', 'Sending score…');
    mkChanging = true;
    var savedScore = mkScore;
    var savedHole = mkHole;
    var markerActor = (mkRound.players[mkPid] && mkRound.players[mkPid].markedBy) ||
        (typeof currentUser !== 'undefined' && currentUser && currentUser.uid) || null;
    var p = pestovoScoreWrite(mkRid, [{kind:'marker',playerId:mkPid,hole:savedHole,score:savedScore}], markerActor);
    p.then(function(res) {
        mkDraft = false;
        if (res && res.offline) {
            mkSaveStatus('Лунка ' + savedHole + ': сохранено на устройстве, ожидает отправки.', 'Hole ' + savedHole + ': saved on this device, waiting to send.');
            var pendingOrder = getRoundOrder(mkRound);
            var pendingIdx = pendingOrder.indexOf(savedHole);
            if (pendingIdx >= 0 && pendingIdx < pendingOrder.length - 1) { mkHole = pendingOrder[pendingIdx + 1]; mkScore = 0; }
            if (typeof rememberResumeHole === 'function') rememberResumeHole(mkRid, mkPid, mkHole);
            renderHole(); buildHoles(); renderSum();
            mkChanging = false; mkSetSaving(false);
            return;
        }
        mkScores[savedHole] = savedScore;
        var ps = parseInt(mkPScores[savedHole]) || 0;
        var langIsEn = (typeof currentLang !== 'undefined' && currentLang === 'en');
        if (ps >= 1 && ps === savedScore) {
            mkSaveStatus('Лунка ' + savedHole + ': сохранено на сервере, счёт совпадает с игроком.', 'Hole ' + savedHole + ': saved on server, matches the player.');

            if (typeof toast === 'function') toast(langIsEn ? ('✅ <b>Hole ' + escapeHtml(savedHole) + ' confirmed:</b> ' + escapeHtml(savedScore)) : ('✅ <b>Лунка ' + escapeHtml(savedHole) + ' подтверждена:</b> ' + escapeHtml(savedScore) + ' уд.'), 'success', { html: true });
            if (typeof vib === 'function') vib([50, 50]);
        } else if (ps >= 1) {
            mkSaveStatus('Лунка ' + savedHole + ': сохранено на сервере, счёт не совпадает — проверьте.', 'Hole ' + savedHole + ': saved on server, mismatch — please check.');

            if (typeof toast === 'function') toast(langIsEn ? ('⚠️ <b>Mismatch on hole ' + escapeHtml(savedHole) + '!</b><br>Player: <b>' + escapeHtml(ps) + '</b>, marker (you): <b>' + escapeHtml(savedScore) + '</b>') : ('⚠️ <b>Несовпадение на лунке ' + escapeHtml(savedHole) + '!</b><br>Игрок: <b>' + escapeHtml(ps) + '</b>, маркер (вы): <b>' + escapeHtml(savedScore) + '</b>'), 'error', { html: true });
        } else {
            mkSaveStatus('Лунка ' + savedHole + ': сохранено на сервере, ждём игрока.', 'Hole ' + savedHole + ': saved on server, waiting for player.');
            if (typeof toast === 'function') toast(langIsEn ? ('👁️ <b>Hole ' + escapeHtml(savedHole) + ':</b> marker score <b>' + escapeHtml(savedScore) + '</b> saved. Waiting for player.') : ('👁️ <b>Лунка ' + escapeHtml(savedHole) + ':</b> счёт маркера <b>' + escapeHtml(savedScore) + '</b> сохранён. Ждём игрока.'), 'info', { html: true });
            if (typeof vib === 'function') vib();
        }
        var order = (typeof getRoundOrder === 'function' ? getRoundOrder(mkRound) : [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18]);
        var idx = order.indexOf(savedHole);
        if (idx >= 0 && idx < order.length - 1) { mkHole = order[idx + 1]; mkScore = 0; }
        if (typeof rememberResumeHole === 'function') rememberResumeHole(mkRid, mkPid, mkHole);
        if (typeof renderHole === 'function') renderHole();
        if (typeof buildHoles === 'function') buildHoles();
        if (typeof renderSum === 'function') renderSum();
        if (typeof checkVerify === 'function') checkVerify();
        setTimeout(function() { mkChanging = false; }, 200);
        mkSetSaving(false);
    }).catch(function(err){
        console.error('[marker] save failed', err);
        mkSaveStatus('Не удалось подтвердить сохранение. Проверьте счёт перед повторной отправкой.', 'Could not confirm saving. Check the score before sending again.');
        mkChanging = false;
        mkSetSaving(false);
        if (typeof toast === 'function') toast('Ошибка сохранения', 'error');
    });
}

function renderSum() {
    var el = mkGet('mk-sum');
    if (!el) return;
    var match = 0, mis = 0, pend = 0;
    if (!mkRound || !mkRound.players || !mkRound.players[mkPid]) return;
    getRoundOrder(mkRound).forEach(function(h) {
        var ps = parseInt(mkPScores[h], 10) || 0, ms = parseInt(mkScores[h], 10) || 0;
        if (ps > 0 && ms > 0) { if (ps === ms) match++; else mis++; }
        else if (ps > 0 || ms > 0) pend++;
    });
    var player = Object.assign({}, mkRound.players[mkPid], { scores: mkPScores });
    el.innerHTML = renderClubScorecard(player, mkRound, { playerId: mkPid, showMarker: true, markerScores: mkScores }) +
        '<div style="display:flex;gap:16px;padding:12px;font-size:13px;">✅ ' + match + ' · ⚠️ ' + mis + ' · ⏳ ' + pend + '</div>';
}

// Общая часть — pestovoCallOfficial() в js/official-call.js: рассылка, тост и
// вибрация были одинаковыми во всех трёх копиях. Здесь только данные маркера:
// в оповещение он уходит с подписью «Marker (Имя)».
function callOfficial(type) {
    if (!mkRound || !mkPid) return;
    var pName = (mkRound.players[mkPid] && mkRound.players[mkPid].name) || 'Player';
    return pestovoCallOfficial({
        type: type,
        roundId: mkRid,
        playerId: mkPid,
        prefix: 'mk',
        hole: function() { return mkHole; },
        playerName: 'Marker (' + pName + ')',
        canEdit: true
    });
}
