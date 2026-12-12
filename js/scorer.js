// isScoreKioskUrl()/applyScoreKiosk() вынесены в js/score-kiosk.js —
// общая реализация для scorer.html и setup-round.html (аудит 2026-10, п.13).
var scRid = null, scPid = null, scRound = null;
var scHole = 1, scScore = 0, scMarker = {};
var scChanging = false;
var scDraft = false; // Do not overwrite local input on unrelated round snapshots.
var scSaving = false;
var scPaceTimer = null;

function scGet(id){ try{ return document.getElementById(id); }catch(e){ return null; } }


document.addEventListener('pestovo-stableford-default-change', function() {
    if (!scRound) return;
    if (typeof updateScStablefordToggle === 'function') updateScStablefordToggle();
    if (typeof updDisp === 'function') updDisp();
});

document.addEventListener('DOMContentLoaded', function() {
    if (typeof initNav === 'function') initNav();
    applyScoreKiosk();
    var p = new URLSearchParams(window.location.search);
    scRid = p.get('round'); scPid = p.get('player');
    if (!scRid || !scPid) {
        var errEl = scGet('sc-err');
        if (errEl) errEl.classList.remove('hidden');
        return;
    }
    if (!(typeof pestovoQrAuthPending !== 'undefined' && pestovoQrAuthPending)) loadSc();
    if (scPaceTimer) { clearInterval(scPaceTimer); scPaceTimer = null; }
    scPaceTimer = setInterval(function() {
        if (scRound && typeof renderPaceAssistant === 'function' && typeof isBatterySaverEnabled === 'function') {
            try { renderPaceAssistant('sc-pace-assistant', scRound); }catch (e) { console.warn("[silent]", e); }
        }
    }, (typeof isBatterySaverEnabled === 'function' && isBatterySaverEnabled()) ? 60000 : 30000);
});

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('pagehide', function() {
        if (scPaceTimer) { clearInterval(scPaceTimer); scPaceTimer = null; }
    });
}

// Хук готовности авторизации: navAuth вызывается базовой onAuthReady (js/utils.js),
// здесь только загрузка данных раунда игрока (аудит 2026-10, п.13).
pestovoOnAuthReady(function (user, data) {
    if (user && scRid && scPid && !(typeof pestovoQrAuthPending !== 'undefined' && pestovoQrAuthPending)) loadSc();
});

var scLoadStarted = false;
function loadSc() {
    if (scLoadStarted) return;
    scLoadStarted = true;
    if (typeof db === 'undefined') {
        var errEl = scGet('sc-err');
        if (errEl) errEl.classList.remove('hidden');
        return;
    }
    db.ref('rounds/' + scRid).on('value', function(sn) {
        scRound = sn.val();
        if (typeof pestovoApplyScreenDisplaySettings === 'function') pestovoApplyScreenDisplaySettings(scRound);
        if (!scRound || !scRound.players || !scRound.players[scPid]) {
            var e1 = scGet('sc-err'); if (e1) e1.classList.remove('hidden');
            var b1 = scGet('sc-body'); if (b1) b1.classList.add('hidden');
            return;
        }
        var e2 = scGet('sc-err'); if (e2) e2.classList.add('hidden');
        var b2 = scGet('sc-body'); if (b2) b2.classList.remove('hidden');

        var pl = scRound.players[scPid];
        if (pl && !pl.joined) {
            try {
                db.ref('rounds/' + scRid + '/players/' + scPid + '/joined').set(true);
                db.ref('rounds/' + scRid + '/players/' + scPid + '/joinedAt').set(Date.now());
            } catch (e) { console.warn("[silent]", e); }
        }
        applyScoreKiosk();
        if (typeof updateScStablefordToggle === 'function') updateScStablefordToggle();
        var playerTee = (pl && pl.tee) || (scRound && scRound.tee) || 'wh';
        var langIsEn = (typeof currentLang !== 'undefined' && currentLang === 'en');
        var scorePrefix = langIsEn ? 'Score: ' : 'Счёт: ';
        var playerLabel = scorePrefix + (pl.name || (typeof t === 'function' ? t('player') : 'Player'));
        var tnName = (typeof roundTournamentName === 'function') ? roundTournamentName(scRound) : (scRound.tournamentName || '');
        var titleEl = scGet('sc-title');
        if (titleEl) titleEl.textContent = tnName || playerLabel;
        var subEl = scGet('sc-sub');
        if (subEl) {
            var bits = [];
            if (tnName) bits.push(escapeHtml(playerLabel));
            bits.push(escapeHtml(typeof pestovoRoundFormatBadge === 'function' ? pestovoRoundFormatBadge(scRound, 'Stroke') : (scRound.format || 'Stroke')));
            bits.push((typeof t === 'function' ? t('tee_select') : 'Tee') + ': ' + (typeof fmtTeePill === 'function' ? fmtTeePill(playerTee) : escapeHtml(playerTee)));
            subEl.innerHTML = bits.join(' · ');
        }
        if (typeof updateRoundEventBanner === 'function') updateRoundEventBanner(scRound);
        if (typeof renderInfo === 'function') renderInfo();
        // Состояние матча/команды на QR-экране игрока (v1.193.0) — тот же
        // компактный вид, что и на экране игры (setup-round.html).
        var mpStrip = scGet('sc-match-strip');
        if (mpStrip) {
            mpStrip.innerHTML = (typeof pestovoRoundStateStripHTML === 'function') ? pestovoRoundStateStripHTML(scRound) : '';
        }
        if (typeof renderPaceAssistant === 'function') { try{ renderPaceAssistant('sc-pace-assistant', scRound); }catch (e) { console.warn("[silent]", e); } }
        if (typeof listenForOfficialCallState === 'function') {
            try{
                listenForOfficialCallState({
                    roundId: scRid,
                    playerId: scPid,
                    prefix: 'sc',
                    canEdit: true,
                    hole: function() { return scHole; },
                    playerName: function() { return pl.name || 'Player'; },
                    flightMembers: []
                });
            }catch (e) { console.warn("[silent]", e); }
        }

        if (!scChanging && !scSaving && !scDraft) {
            var order = (typeof getRoundOrder === 'function' ? getRoundOrder(scRound) : [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18]);
            var scores = pl.scores || {};
            var savedResumeHole = (typeof getSavedResumeHole === 'function' ? getSavedResumeHole(scRid, scPid, order, pl) : null);
            if (savedResumeHole) {
                scHole = savedResumeHole;
            } else {
                var found = false;
                for (var i = 0; i < order.length; i++) {
                    if (!(parseInt(scores[order[i]]) >= 1)) { scHole = order[i]; found = true; break; }
                }
                if (!found) scHole = order[order.length - 1];
            }
        }

        // Во время активного ввода счёта (scChanging) и пока идёт запись в базу
        // (scSaving) полную перерисовку не запускаем: каждый set() в Firebase
        // прилетает обратно в этот listener, и на быстрых нажатиях цепочка
        // «запись → value → перерисовка ×3 блоков» замораживала страницу на телефоне.
        if (!scChanging && !scSaving) {
            if (typeof buildHoles === 'function') buildHoles();
            if (!scDraft && typeof renderHole === 'function') renderHole();
            if (typeof renderCard === 'function') renderCard();
        }
    });

    try {
        db.ref('markers/' + scRid + '/' + scPid).on('value', function(sn) {
            scMarker = sn.val() || {};
            if (typeof buildHoles === 'function') buildHoles();
            if (typeof checkVerify === 'function') checkVerify();
        });
    } catch (e) { console.warn("[silent]", e); }
}

function renderInfo() {
    var el = scGet('sc-info');
    if (!el) return;
    var startLbl = (typeof t === 'function' ? t('start') : 'Start');
    var holeLbl = (typeof t === 'function' ? t('hole') : 'Hole');
    var pl = scRound && scRound.players && scRound.players[scPid];
    var playerTee = (pl && pl.tee) || (scRound && scRound.tee) || 'wh';
    try {
        el.innerHTML =
            '<div><b>' + startLbl + ':</b> ' + (typeof fmtTime === 'function' ? fmtTime(scRound.startTime) : '') + ' · <b>' + holeLbl + ':</b> ' + escapeHtml(scRound.startHole || 1) + '</div>' +
            '<div><b>' + (typeof t === 'function' ? t('tee_select') : 'Tee') + ':</b> ' + (typeof fmtTeePill === 'function' ? fmtTeePill(playerTee) : escapeHtml(playerTee)) + '</div>';
    } catch (e) { console.warn("[silent]", e); }
}

function updateScStablefordToggle() {
    var toggle = scGet('sc-stableford-toggle');
    var control = scGet('sc-stableford-control');
    if (!toggle) return;
    var player = scRound && scRound.players ? scRound.players[scPid] : null;
    if (typeof isPlayerStablefordDisplayEnabled === 'function') toggle.checked = isPlayerStablefordDisplayEnabled(player);
    toggle.disabled = !player || (scRound && scRound.status !== 'active');
    if (control) control.classList.toggle('is-disabled', toggle.disabled);
}

function toggleScStablefordDisplay(enabled) {
    var player = scRound && scRound.players ? scRound.players[scPid] : null;
    if (!scRid || !scPid || !player || (scRound && scRound.status !== 'active')) return;
    enabled = !!enabled;
    player.stablefordDisplay = enabled;
    if (typeof updDisp === 'function') updDisp();
    updateScStablefordToggle();
    if (typeof db !== 'undefined') {
        db.ref('rounds/' + scRid + '/players/' + scPid + '/stablefordDisplay').set(enabled).catch(function(error) {
            console.warn('[Stableford] Cannot save personal display setting', error);
            if (typeof toast === 'function') toast((typeof currentLang !== 'undefined' && currentLang === 'en' ? 'Could not save the Stableford setting' : 'Не удалось сохранить настройку Stableford'), 'error');
        });
    }
}

// Разметка кнопок — общая (pestovoBuildHoles в js/score-display.js), состояния
// считает страница: у игрока «ввёл / не ввёл» — это его собственный счёт,
// дальше он ждёт подтверждения маркера.
function buildHoles() {
    if (!scRound || !scRound.players || !scRound.players[scPid]) return;
    var scPlayer = scRound.players[scPid] || {};
    var scores = scPlayer.scores || {};
    pestovoBuildHoles({
        el: scGet('sc-holes'),
        round: scRound,
        currentHole: scHole,
        fieldHcp: scPlayer.fieldHcp !== undefined ? scPlayer.fieldHcp : ((scRound && scRound.fieldHcp) || 0),
        go: 'goSc',
        playerScore: function(h) { return scores[h]; },
        markerScore: function(h) { return scMarker[h]; },
        stateClass: function(h, s, ms) {
            // confirmed — зелёная, mismatch — мигает красным, счёт введён без подтверждения — мигает серым
            var cls = '';
            if (s >= 1 && ms >= 1 && s === ms) cls += ' verified';
            else if (s >= 1 && ms >= 1) cls += ' mismatch';
            else if (s >= 1) cls += ' pending';
            // Текущая лунка без введённого счёта мигает серым (как в основном вводе).
            if (h === scHole && !(s >= 1)) cls += ' cur-blink';
            return cls;
        }
    });
}

function goSc(h) {
    if (scSaving) return;
    h = Number(h);
    if (!Number.isInteger(h) || h < 1 || h > 18) return;
    if (typeof getRoundOrder === 'function' && getRoundOrder(scRound).indexOf(h) < 0) return;
    scChanging = true;
    scDraft = false;
    scHole = h; scScore = 0;
    if (typeof rememberResumeHole === 'function') rememberResumeHole(scRid, scPid, h);
    if (typeof renderHole === 'function') renderHole();
    if (typeof buildHoles === 'function') buildHoles();
    if (typeof checkVerify === 'function') checkVerify();
    setTimeout(function() { scChanging = false; }, 100);
}

// Реализация — js/score-display.js (общая с marker.js); здесь подстановка
// глобалов страницы игрока: в шапке ещё дальность до лунки (по чашке игрока)
// и дедлайн, а без игрока в раунде счёт не выставляется (strict).
function renderHole() {
    var pl = scRound && scRound.players && scRound.players[scPid];
    pestovoRenderHole({
        hole: scHole,
        round: scRound,
        pid: scPid,
        get: scGet,
        ids: { hole: 'sc-hole', par: 'sc-par', dist: 'sc-dist', dl: 'sc-dl' },
        tee: (pl && pl.tee) || (scRound && scRound.tee) || 'wh',
        strict: true,
        setScore: function (v) { scScore = v; },
        update: updDisp
    });
    // Пин-позиция справа: панель всегда показывает открытую лунку.
    if (typeof pestovoPinPanelHole === 'function') pestovoPinPanelHole('scorer', scHole);
}

function adjSc(d) {
    if (scSaving) return;
    d = parseInt(d, 10);
    if (!Number.isFinite(d)) return;
    scDraft = true;
    scScore = Math.max(1, Math.min(20, scScore + d));
    if (typeof vib === 'function') vib();
    if (typeof updDisp === 'function') updDisp();
    if (typeof animateScoreElement === 'function') animateScoreElement('sc-disp');
}

// Реализация — js/score-display.js (общая с marker.js); здесь только
// подстановка глобалов страницы игрока.
function updDisp() {
    if (typeof pestovoUpdScoreDisplay !== 'function') return;
    pestovoUpdScoreDisplay({
        hole: scHole,
        round: scRound,
        pid: scPid,
        score: scScore,
        get: scGet,
        dispId: 'sc-disp',
        resultId: 'sc-result'
    });
}

// Состояния сверки общие с marker.js (pestovoCheckVerify в js/score-display.js);
// здесь — подписи игрока. Ожидание маркера отдельным блоком НЕ показываем —
// только уведомление 3 сек при сохранении, поэтому waiting не передаём.
function checkVerify() {
    var box = scGet('sc-verify');
    if (!box) return;
    if (!scRound || !scRound.players || !scRound.players[scPid]) return;
    var scores = scRound.players[scPid].scores || {};
    var langIsEn = (typeof currentLang !== 'undefined' && currentLang === 'en');
    pestovoCheckVerify({
        box: box,
        playerScore: scores[scHole],
        markerScore: scMarker[scHole],
        matched: function (n) { return langIsEn ? 'Confirmed by marker: ' + n : 'Подтверждено маркером: ' + n + ' уд.'; },
        playerLabel: function (n) { return (langIsEn ? 'You: ' : 'Вы: ') + n; },
        markerLabel: function (n) { return (langIsEn ? 'Marker: ' : 'Маркер: ') + n; }
    });
}

function scSetSaving(on) {
    scSaving = !!on;
    var btn = scGet('sc-save-btn');
    if (btn) btn.disabled = !!on;
}

// Карточка игрока закрыта (он завершил раунд, в т.ч. досрочно) — ввод по нему
// больше не принимается: иначе «доигрывающая» группа получала правки в уже
// сданную карточку, и результат переставал совпадать с протоколом.
function scTargetClosed() {
    if (!scRound || !scPid || !scRound.players || !scRound.players[scPid]) return true;
    if (typeof isPlayerFinishedRound === 'function' && isPlayerFinishedRound(scRound, scPid)) return true;
    if (typeof isRoundOpenForScoring === 'function') return !isRoundOpenForScoring(scRound, Date.now(), scPid);
    return false;
}

function scClosedMessage() {
    var isEn = (typeof currentLang !== 'undefined' && currentLang === 'en');
    // Раунд, созданный протоколом заранее, до старта закрыт — это не «игрок
    // уже завершил», а «ввод откроется со стартом» (QR со карточки сканируют
    // до старта чаще всего).
    if (typeof isRoundGatedByStart === 'function' && isRoundGatedByStart(scRound, Date.now())) {
        var at = (typeof fmtTime === 'function' && scRound && scRound.startTime) ? fmtTime(scRound.startTime) : '';
        if (typeof toast === 'function') toast(isEn
            ? '⏳ The round starts at ' + at + ' — score entry opens at the start time.'
            : '⏳ Раунд стартует в ' + at + ' — ввод счёта откроется со стартом.', 'info');
        return;
    }
    if (typeof toast === 'function') toast(isEn
        ? '🔒 This player has already finished the round — the card is closed.'
        : '🔒 Игрок уже завершил раунд — карточка закрыта.', 'info');
}

// Сообщаем результат последней операции отдельно от временных toast-уведомлений.
function scSaveStatus(ru, en) {
    var el = scGet('sc-save-status');
    if (el) el.textContent = (typeof currentLang !== 'undefined' && currentLang === 'en') ? en : ru;
}

function saveSc() {
    if (scScore < 1) { if (typeof toast === 'function' && typeof t === 'function') toast(t('msg_score_min'), 'error'); return; }
    if (scRound && scRound.paused) { toast(t('round_paused'), 'error'); return; }
    if (scTargetClosed()) { scClosedMessage(); return; }
    // Защита от «пулемётного» нажатия кнопки: пока запись в базу не завершилась,
    // повторные вызовы игнорируем. Раньше каждый тап запускал свой saveSc →
    // несколько параллельных set() и перерисовок, что вешало страницу на телефоне.
    if (scSaving) return;
    var parForGuard = typeof holePar === 'function' ? holePar(scHole) : 4;
    if (typeof pestovoConfirmUnusualScore === 'function' && !saveSc._confirmed &&
        typeof pestovoScoreIsUnusual === 'function' && pestovoScoreIsUnusual(scScore, parForGuard)) {
        var check = { rid: scRid, pid: scPid, hole: scHole, score: scScore };
        pestovoConfirmUnusualScore(check.score, parForGuard, check.hole).then(function (ok) {
            if (!ok || check.rid !== scRid || check.pid !== scPid || check.hole !== scHole || check.score !== scScore) return;
            saveSc._confirmed = true;
            try { saveSc(); } finally { saveSc._confirmed = false; }
        });
        return;
    }
    scSaving = true;
    scSetSaving(true);
    scSaveStatus('Отправляем счёт…', 'Sending score…');
    scChanging = true;
    var savedScore = scScore;
    var savedHole = scHole;
    var scQueued = false;
    var setPromise = pestovoScoreWrite(scRid, [{kind:'score',playerId:scPid,hole:savedHole,score:savedScore}], scPid);
    setPromise.then(function(res) {
        scDraft = false;
        var wentOffline = res && res.offline;
        if (wentOffline) { scQueued = true; return null; }
        if (typeof recordHoleCompletionTime === 'function') return recordHoleCompletionTime(scRid, scPid, savedHole, Date.now());
        return null;
    }).then(function() {
        if (scQueued) {
            scSaveStatus('Лунка ' + savedHole + ': счёт сохранён на устройстве и поставлен в очередь отправки.', 'Hole ' + savedHole + ': score saved on this device and queued for sending.');
            var pendingOrder = getRoundOrder(scRound);
            var pendingIdx = pendingOrder.indexOf(savedHole);
            if (pendingIdx >= 0 && pendingIdx < pendingOrder.length - 1) { scHole = pendingOrder[pendingIdx + 1]; scScore = 0; }
            if (typeof rememberResumeHole === 'function') rememberResumeHole(scRid, scPid, scHole);
            renderHole(); buildHoles(); renderCard();
            scChanging = false; scSetSaving(false);
            return;
        }
        scSaveStatus('Лунка ' + savedHole + ': счёт принят сервером.', 'Hole ' + savedHole + ': score accepted by the server.');
        if (scRound && scRound.players && scRound.players[scPid]) {
            scRound.players[scPid].scores = scRound.players[scPid].scores || {};
            scRound.players[scPid].scores[savedHole] = savedScore;
            scRound.players[scPid].holeTimes = scRound.players[scPid].holeTimes || {};
            if (!(parseInt(scRound.players[scPid].holeTimes[savedHole]) > 0)) {
                scRound.players[scPid].holeTimes[savedHole] = Date.now();
            }
        }
        var ms = parseInt(scMarker[savedHole]) || 0;
        var langIsEn = (typeof currentLang !== 'undefined' && currentLang === 'en');
        if (ms >= 1 && ms === savedScore) {
            scSaveStatus('Лунка ' + savedHole + ': сохранено на сервере, подтверждено маркером.', 'Hole ' + savedHole + ': saved on server, confirmed by marker.');

            if (typeof toast === 'function') toast(langIsEn ? ('✅ <b>Hole ' + escapeHtml(savedHole) + ' confirmed:</b> ' + escapeHtml(savedScore)) : ('✅ <b>Лунка ' + escapeHtml(savedHole) + ' подтверждена:</b> ' + escapeHtml(savedScore) + ' уд.'), 'success', { html: true });
            if (typeof vib === 'function') vib([50, 50]);
        } else if (ms >= 1 && ms !== savedScore) {
            scSaveStatus('Лунка ' + savedHole + ': сохранено на сервере, счёт не совпадает — проверьте.', 'Hole ' + savedHole + ': saved on server, mismatch — please check.');

            if (typeof toast === 'function') toast(langIsEn ? ('⚠️ <b>Mismatch on hole ' + escapeHtml(savedHole) + '!</b><br>You: <b>' + escapeHtml(savedScore) + '</b>, marker: <b>' + escapeHtml(ms) + '</b>') : ('⚠️ <b>Несовпадение на лунке ' + escapeHtml(savedHole) + '!</b><br>Вы: <b>' + escapeHtml(savedScore) + '</b>, маркер: <b>' + escapeHtml(ms) + '</b>'), 'error', { html: true });
        } else if (scRound.players[scPid].markedBy) {
            scSaveStatus('Лунка ' + savedHole + ': сохранено на сервере, ждём маркера.', 'Hole ' + savedHole + ': saved on server, waiting for marker.');
            if (typeof toast === 'function') toast(langIsEn ? ('⏳ <b>Hole ' + escapeHtml(savedHole) + ':</b> your score <b>' + escapeHtml(savedScore) + '</b> is saved. Waiting for marker.') : ('⏳ <b>Лунка ' + escapeHtml(savedHole) + ':</b> ваш счёт <b>' + escapeHtml(savedScore) + '</b> сохранён. Ждём маркера.'), 'info', { html: true });
            if (typeof vib === 'function') vib();
        }
        var par = (typeof holePar === 'function' ? holePar(savedHole) : 4);
        if (savedScore === 1 || (savedScore - par) <= -1) {
            if (typeof triggerVictoryConfetti === 'function') triggerVictoryConfetti();
        }
        var noticeEl = scGet('sc-notice');
        if (noticeEl && typeof buildTimingNotice === 'function') noticeEl.innerHTML = buildTimingNotice(scRound.startTime, scRound.startHole, savedHole, scRound);
        var order = (typeof getRoundOrder === 'function' ? getRoundOrder(scRound) : [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18]);
        var idx = order.indexOf(savedHole);
        if (idx >= 0 && idx < order.length - 1) { scHole = order[idx + 1]; scScore = 0; }
        if (typeof rememberResumeHole === 'function') rememberResumeHole(scRid, scPid, scHole);
        if (typeof renderHole === 'function') renderHole();
        if (typeof buildHoles === 'function') buildHoles();
        if (typeof renderCard === 'function') renderCard();
        if (typeof renderPaceAssistant === 'function') { try{ renderPaceAssistant('sc-pace-assistant', scRound); }catch (e) { console.warn("[silent]", e); } }
        setTimeout(function() { scChanging = false; }, 200);
        scSetSaving(false);
    }).catch(function(err){
        console.error('[scorer] save failed', err);
        scChanging = false;
        scSetSaving(false);
        scSaveStatus('Не удалось подтвердить сохранение. Проверьте счёт перед повторной отправкой.', 'Could not confirm saving. Check the score before sending again.');
        if (typeof toast === 'function') toast(typeof currentLang !== 'undefined' && currentLang === 'en' ? 'Could not save score' : 'Ошибка сохранения', 'error');
    });
}

function renderCard() {
    var el = scGet('sc-card');
    if (!el) return;
    if (!scRound || !scRound.players || !scRound.players[scPid]) return;
    el.innerHTML = renderClubScorecard(scRound.players[scPid], scRound, { playerId: scPid, showMarker: true });
}

// Общая часть — pestovoCallOfficial() в js/official-call.js. Здесь только
// данные игрока: в оповещение он уходит под своим именем.
function callOfficial(type) {
    if (!scRound || !scPid) return;
    var pName = (scRound.players[scPid] && scRound.players[scPid].name) || 'Player';
    return pestovoCallOfficial({
        type: type,
        roundId: scRid,
        playerId: scPid,
        prefix: 'sc',
        hole: function() { return scHole; },
        playerName: pName,
        canEdit: true
    });
}
