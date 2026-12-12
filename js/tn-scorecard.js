// Tournament player card: tournament metadata and totals wrap the shared
// renderClubScorecard screen renderer. The five styles are managed in the
// dedicated admin tab via settings/scorecard_view, just like all other screens.
// Вариант оформления берётся только из settings/scorecard_view (вкладка
// «Отображение карточек» в админке): прежние legacy-рендеры V1/V2/V3 и
// локальный переключатель внутри модалки удалены как мёртвый код (аудит 2026-10).
// Data comes from the same rounds snapshot as the tournament leaderboard.
'use strict';

var tnScState = {
    tnId: null,
    key: null,
    cards: {}        // tnId → { fioKey: cardData }
};

function tnScL(ru, en) {
    return (typeof currentLang !== 'undefined' && currentLang === 'en') ? en : ru;
}
function tnScEsc(v) {
    if (typeof escapeHtml === 'function') return escapeHtml(v == null ? '' : String(v));
    return String(v == null ? '' : v).replace(/[&<>"']/g, function(c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
}
function tnScNum(v) {
    var n = parseInt(v, 10);
    return isNaN(n) ? 0 : n;
}
function tnScHcp(v) {
    return (typeof fmtExactHcp === 'function') ? fmtExactHcp(v) : String(v == null ? '—' : v);
}
function tnScOrder(round) {
    if (typeof getRoundOrder === 'function') {
        try { return getRoundOrder(round); } catch (e) { console.warn("[silent]", e); }
    }
    return (typeof roundHoles === 'function') ? roundHoles(round && round.startHole, round && round.holeRange) : [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18];
}
function tnScPar(h) { return (typeof holePar === 'function') ? holePar(h) : 4; }
function tnScSi(h) { return (typeof holeHcp === 'function') ? holeHcp(h) : h; }
function tnScStrokes(fieldHcp, si) {
    // Сколько ударов «снимает» гандикап на этой лунке (WHS-деление по индексу).
    var fh = tnScNum(fieldHcp);
    if (fh > 0) return Math.floor(fh / 18) + (si <= (fh % 18) ? 1 : 0);
    if (fh < 0) {
        var abs = Math.abs(fh);
        return -(Math.floor(abs / 18) + ((19 - si) <= (abs % 18) ? 1 : 0));
    }
    return 0;
}
function tnScNet(strokes, par, si, fieldHcp) {
    if (typeof calcNettScore === 'function') {
        try { return calcNettScore(strokes, par, si, fieldHcp); } catch (e) { console.warn("[silent]", e); }
    }
    return strokes - tnScStrokes(fieldHcp, si);
}
function tnScStbl(strokes, h, fieldHcp) {
    if (typeof stablefordField === 'function') {
        try { return stablefordField(strokes, h, fieldHcp); } catch (e) { console.warn("[silent]", e); }
    }
    return 0;
}
function tnScFmtPlus(v) {
    if (v === null || v === undefined || isNaN(v)) return '—';
    return v > 0 ? '+' + v : (v === 0 ? 'E' : String(v));
}

// ── Реестр карточек открытого лидерборда ──
function tnScSetCards(tnId, map) {
    tnScState.cards[tnId] = map || {};
}
function tnScGetCard(tnId, key) {
    var map = tnScState.cards[tnId] || {};
    return map[key] || null;
}

// Открытая карточка должна перерисовываться, когда админ сменил вариант
// (global listener в utils.js) или когда пришли новые счета.
function tnScRerender() {
    if (!tnScState.tnId || !tnScState.key) return;
    var modal = (typeof document !== 'undefined') ? document.getElementById('tnsc-modal') : null;
    if (!modal || modal.classList.contains('hidden')) return;
    var card = tnScGetCard(tnScState.tnId, tnScState.key);
    var body = document.getElementById('tnsc-body');
    if (!body) return;
    if (!card) {
        body.innerHTML = '<div class="tnsc-empty">' + tnScL('Счётная карточка уже недоступна — закройте окно и откройте лидерборд заново.', 'Scorecard is no longer available — reopen the leaderboard.') + '</div>';
        return;
    }
    body.innerHTML = tnScRender(card);
}

// ── Оболочка модалки ──
function tnScOpen(tnId, key) {
    var card = tnScGetCard(tnId, key);
    var modal = document.getElementById('tnsc-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'tnsc-modal';
        modal.className = 'modal hidden';
        modal.innerHTML =
            '<div class="modal-bg" data-act="tnScClose"></div>' +
            '<div class="modal-body tnsc-modal-body">' +
            '<div class="modal-top-bar">' +
            '<button type="button" class="btn btn-og btn-sm modal-back-btn" data-act="tnScClose"><i class="fas fa-arrow-left"></i> ' + tnScL('Назад', 'Back') + '</button>' +
            '<button type="button" class="modal-close-btn" data-act="tnScClose">×</button>' +
            '</div>' +
            '<div id="tnsc-body" class="tnsc-scroll"></div>' +
            '</div>';
        if (document.body) document.body.appendChild(modal);
    }
    tnScState.tnId = tnId;
    tnScState.key = key;
    var body = document.getElementById('tnsc-body');
    if (body) body.innerHTML = card ? tnScRender(card)
        : '<div class="tnsc-empty">' + tnScL('Счётная карточка не найдена.', 'Scorecard not found.') + '</div>';
    modal.classList.remove('hidden');
    if (body) body.scrollTop = 0;
    try { if (typeof vib === 'function') vib(20); } catch (e) { console.warn("[silent]", e); }
}
function tnScClose() {
    var modal = document.getElementById('tnsc-modal');
    if (modal) modal.classList.add('hidden');
    tnScState.tnId = null;
    tnScState.key = null;
}
// Esc закрывает карточку (как и другие модалки сайта).
if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('keydown', function(ev) {
        if (ev && (ev.key === 'Escape' || ev.keyCode === 27)) {
            var m = document.getElementById('tnsc-modal');
            if (m && !m.classList.contains('hidden')) tnScClose();
        }
    });
}

// ── Шапка карточки (общая для всех вариантов) ──
function tnScHeadHtml(card, variant) {
    var switcher = ''; // Screen card style is managed in the dedicated admin tab.
    var meta = '';
    if (card.divName) meta += '<span class="tnsc-chip tnsc-chip-div"><i class="fas fa-layer-group"></i> ' + tnScL('Группа:', 'Group:') + ' ' + tnScEsc(card.divName) + '</span>';
    if (card.groupLabel) meta += '<span class="tnsc-chip tnsc-chip-flight"><i class="fas fa-users"></i> ' + tnScEsc(card.groupLabel) + (card.startHole ? ' · ' + tnScL('лунка ', 'hole ') + card.startHole : '') + '</span>';
    if (card.startTimeTxt) meta += '<span class="tnsc-chip"><i class="fas fa-clock"></i> ' + tnScEsc(card.startTimeTxt) + '</span>';
    if (card.teeTxt) meta += '<span class="tnsc-chip">' + tnScL('ТИ:', 'Tees:') + ' ' + tnScEsc(card.teeTxt) + '</span>';
    if (card.markerName) meta += '<span class="tnsc-chip"><i class="fas fa-user-check"></i> ' + tnScL('маркирует: ', 'marks: ') + tnScEsc(card.markerName) + '</span>';

    // Точный (HI) и полевой (игровой) гандикап показываются всегда вместе;
    // при срезке HI (✂) — рядом с точным.
    var fieldPart = (card.fieldHcp !== null && card.fieldHcp !== undefined && card.fieldHcp !== '')
        ? ' · ' + tnScL('Полевой', 'Course') + ' <b>' + (typeof fmtFieldHcp === 'function' ? fmtFieldHcp(card.fieldHcp) : card.fieldHcp) + '</b>'
        : '';
    var hcpLine = '';
    if (card.hcpRaw !== null && card.hcpRaw !== undefined && card.effHcp !== null && card.effHcp !== undefined &&
        Math.abs(parseFloat(card.effHcp) - parseFloat(card.hcpRaw)) >= 0.05) {
        hcpLine = '<span class="tnsc-hcp">' + tnScL('Точный', 'Exact') + ' <b>' + tnScHcp(card.hcpRaw) + '</b>' +
            ' <span class="tnsc-cut">✂ ' + tnScHcp(card.effHcp) + '</span>' + fieldPart + '</span>';
    } else {
        hcpLine = '<span class="tnsc-hcp">' + tnScL('Точный', 'Exact') + ' <b>' + tnScHcp(card.effHcp != null ? card.effHcp : card.hcpRaw) + '</b>' +
            fieldPart + '</span>';
    }

    return '<div class="tnsc-head">' +
        '<div class="tnsc-head-main">' +
        '<div class="tnsc-name">' + tnScEsc(card.name || '—') + (card.position ? ' <span class="tnsc-pos">' + (card.position === 1 ? '🥇' : card.position === 2 ? '🥈' : card.position === 3 ? '🥉' : '') + ' ' + card.position + '</span>' : '') + '</div>' +
        '<div class="tnsc-sub">' + tnScEsc(card.tournamentName || '') + (card.dateTxt ? ' · ' + tnScEsc(card.dateTxt) : '') + ' · ' + tnScEsc((typeof pestovoRoundFormatBadge === 'function') ? pestovoRoundFormatBadge(card, 'Stroke Play') : (card.format || 'Stroke Play')) + '</div>' +
        '<div class="tnsc-meta">' + meta + '</div>' +
        '</div>' +
        '<div class="tnsc-head-right">' + hcpLine + switcher + '</div>' +
        '</div>';
}
// ── Итоговая строка (общая) ──
function tnScTotalsHtml(card) {
    var t = card.totals || {};
    function tile(label, value, cls) {
        return '<div class="tnsc-tile' + (cls ? ' ' + cls : '') + '"><span>' + label + '</span><b>' + value + '</b></div>';
    }
    return '<div class="tnsc-tiles">' +
        tile(tnScL('Лунок', 'Holes'), (t.holes || 0) + '/' + (t.holeCount || 18), '') +
        tile(tnScL('Гросс', 'Gross'), (t.gross || 0) + (t.toPar !== null && t.toPar !== undefined ? ' (' + tnScFmtPlus(t.toPar) + ')' : ''), '') +
        tile(tnScL('Нетто', 'Net'), (t.net || 0) + (t.netToPar !== null && t.netToPar !== undefined ? ' (' + tnScFmtPlus(t.netToPar) + ')' : ''), 'tnsc-tile-net') +
        tile(tnScL('Стейблфорд', 'Stableford'), (t.stbl || 0), 'tnsc-tile-stbl') +
        tile(tnScL('Бёрди · Иглы', 'Birdies · Eagles'), (t.birdies || 0) + ' · ' + (t.eagles || 0), '') +
        '</div>';
}

// Собирает «игровые» данные раунда для одного игрока.
function tnScRoundBlock(rd, opts) {
    opts = opts || {};
    var scores = rd.scores || {};
    var order = tnScOrder(rd.round || {});
    var gross = 0, parSum = 0, netSum = 0, stbl = 0, birdies = 0, eagles = 0;
    var best = null;
    order.forEach(function(h) {
        var s = tnScNum(scores[h]);
        if (s <= 0) return;
        var par = tnScPar(h);
        gross += s; parSum += par;
        netSum += tnScNet(s, par, tnScSi(h), rd.fieldHcp);
        stbl += tnScStbl(s, h, rd.fieldHcp);
        var d = s - par;
        if (d === -1) birdies++;
        if (d <= -2) eagles++;
        if (!best || d < best.diff) best = { hole: h, diff: d };
    });
    var holesPlayed = order.filter(function(h) { return tnScNum(scores[h]) > 0; }).length;
    var bestText = '', bestNote = '';
    if (best) {
        var diff = best.diff;
        bestText = (diff === 0 ? tnScL('пар', 'par') : diff < 0 ? (diff === -1 ? tnScL('бёрди', 'birdie') : tnScL('игл', 'eagle')) : (diff === 1 ? tnScL('боги', 'bogey') : '+' + diff));
        bestNote = tnScL('PAR ' + tnScPar(best.hole) + ' · счёт ' + tnScNum(scores[best.hole]), 'PAR ' + tnScPar(best.hole) + ' · score ' + tnScNum(scores[best.hole]));
    }
    return {
        order: order,
        tee: rd.tee || (rd.round && rd.round.tee),
        round: rd.round,
        scores: scores,
        fieldHcp: rd.fieldHcp,
        startHole: tnScNum((rd.round && rd.round.startHole) || 1) || 1,
        label: rd.label || '',
        totals: {
            holes: holesPlayed, gross: gross, par: parSum, toPar: holesPlayed ? gross - parSum : null,
            net: netSum, netToPar: holesPlayed ? netSum - parSum : null, stbl: stbl,
            birdies: birdies, eagles: eagles
        },
        best: best ? { hole: best.hole, text: bestText, note: bestNote } : null,
        holeHcpNotes: ''
    };
}

// ── Сборка модалки ──
function tnScRender(card) {
    var variant = getRoundScorecardView();
    var roundsHtml = card.rounds.map(function(rd) {
        return renderClubScorecard({ name: card.name, tee: rd.tee, scores: rd.scores, fieldHcp: rd.fieldHcp }, rd.round || {}, { order: rd.order, label: rd.label });
    }).join('');

    var foot = '';
    if (card.cutNote) foot += '<div class="tnsc-note"><i class="fas fa-scissors"></i> ' + tnScEsc(card.cutNote) + '</div>';
    if (card.markerNote) foot += '<div class="tnsc-note"><i class="fas fa-user-check"></i> ' + tnScEsc(card.markerNote) + '</div>';
    foot += '<div class="tnsc-foot">' + tnScL('Пестово · лайв-скоринг', 'Pestovo · live scoring') +
        (card.roundLabelPrefix ? ' · ' + tnScEsc(card.roundLabelPrefix) : '') + '</div>';

    return '<div class="tnsc-wrap tnsc-v' + variant + '">' +
        tnScHeadHtml(card, variant) +
        tnScTotalsHtml(card) +
        '<div class="tnsc-rounds">' + roundsHtml + '</div>' +
        foot +
        '</div>';
}

if (typeof window !== 'undefined') {
    window.tnScOpen = tnScOpen;
    window.tnScClose = tnScClose;
    window.tnScSetCards = tnScSetCards;
    window.tnScGetCard = tnScGetCard;
    window.tnScRender = tnScRender;
    window.tnScRerender = tnScRerender;
    window.tnScRoundBlock = tnScRoundBlock;
}
