// src/home-3d/data.js — сбор данных для 3D-вида главной.
//
// 3D-вид НЕ дублирует подписки на базу: он читает те же глобальные кэши,
// которые наполняет классический рендер главной (js/app.js:
// homeLastRoundsData / homeLastRecentData / homeLiveFilter и др.) и те же
// вычисляемые функции (calcRoundStats, playerCurrentHole и др.). Классический
// вид при этом остаётся владельцем данных: его рендеры продолжают идти, даже
// когда секции скрыты переключателем вкладок.
'use strict';

/** Глобальное имя классического скрипта (window-область). */
function g(name) {
    return (typeof window !== 'undefined') ? window[name] : undefined;
}

/** t() с честным фолбэком, если словарь ещё не поднялся. */
export function t(key) {
    const fn = g('t');
    if (typeof fn === 'function') return fn(key);
    return key;
}

export function currentLang() {
    return g('currentLang') === 'en' ? 'en' : 'ru';
}

function call(name, ...args) {
    const fn = g(name);
    if (typeof fn !== 'function') return undefined;
    try { return fn(...args); } catch (e) { console.warn('[h3d]', name, e); return undefined; }
}

function esc(s) {
    const fn = g('escapeHtml');
    if (typeof fn === 'function') return fn(s);
    return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

// ── Раунд: сводка для карточки ────────────────────────────────────────

function roundSummary(id, r) {
    if (!r || typeof r !== 'object') return null;
    const dedupe = g('dedupeRoundPlayersByFio');
    const players = (typeof dedupe === 'function') ? dedupe(r.players || {}) : (r.players || {});
    const order = call('getRoundOrder', r);
    const isDeleted = g('isPlayerDeleted');
    const closedFn = g('isPlayerRoundClosed');
    const statsFn = g('calcRoundStats');
    const nameFn = g('privacyDisplayName');
    if (typeof statsFn !== 'function') return null;

    const names = [];
    let bestToPar = null;
    let groupPlayed = 0;
    let stillPlaying = 0;
    let count = 0;
    let hasScores = false;

    Object.entries(players).forEach(([pid, p]) => {
        if (!p || typeof p !== 'object') return;
        if (typeof isDeleted === 'function' && isDeleted(pid, p.name)) return;
        count++;
        names.push((typeof nameFn === 'function') ? (nameFn(p, pid) || '—') : (p.name || '—'));
        let stats;
        try { stats = statsFn(p.scores || {}, p.fieldHcp || 0, p.exactHcp || 0, order); }
        catch (e) { stats = null; }
        if (!stats) return;
        if (stats.holesPlayed) hasScores = true;
        if (stats.toPar !== null && stats.toPar !== undefined &&
            (bestToPar === null || stats.toPar < bestToPar)) bestToPar = stats.toPar;
        if ((stats.holesPlayed || 0) > groupPlayed) groupPlayed = stats.holesPlayed || 0;
        const closed = (typeof closedFn === 'function') ? !!closedFn(r, pid, stats, order) : false;
        if (!closed) stillPlaying++;
    });
    if (!count) return null;

    const total = (typeof g('getRoundHoleCount') === 'function') ? g('getRoundHoleCount')(r) : 18;
    const state = r.status === 'scheduled' ? 'scheduled'
        : (stillPlaying === 0 ? 'finishing' : 'live');
    const isGroup = (r.mode === 'group') || count > 1;
    const isMine = (typeof g('isMyLiveRound') === 'function') ? !!g('isMyLiveRound')(id, r) : false;
    const tnName = (typeof g('roundTournamentName') === 'function')
        ? (g('roundTournamentName')(r) || '') : (r.tournamentName || '');

    return {
        id, r, count, names, bestToPar, groupPlayed, total, state, isGroup, isMine, tnName,
        isTn: !!(r.tournamentId || r.protocolId || tnName),
        startHole: parseInt(r.startHole, 10) || 1,
        startTime: r.startTime || r.createdAt || 0,
        hasScores
    };
}

// ── Видимые раунды: те же правила, что у renderHomeLiveRounds ──────────

function homeRoundIsPublic(r) {
    const fn = g('homeRoundIsPublic');
    if (typeof fn === 'function') return !!fn(r);
    return true;
}

function allVisibleEntries(data) {
    return Object.entries(data || {}).filter((e) => {
        if (!e || !e[1] || typeof e[1] !== 'object') return false;
        const st = e[1].status;
        if (st !== 'active' && st !== 'scheduled') return false;
        if (!homeRoundIsPublic(e[1])) return false;
        return Object.keys(e[1].players || {}).length > 0;
    });
}

// ── Загруженность лунок: логика renderCourseHolesStrip без DOM ─────────

function holeActivity(liveEntries) {
    const counts = {};
    const playersByHole = {};
    for (let h = 1; h <= 18; h++) { counts[h] = 0; playersByHole[h] = []; }
    const latestStart = { 1: 0, 10: 0 };
    let totalPlayers = 0;

    const isToday = g('isTodayTimestamp');
    const normTs = g('normalizeTimestampMs');
    const closedFn = g('isPlayerRoundClosed');
    const curHoleFn = g('playerCurrentHole');
    const statsFn = g('calcRoundStats');
    const nameFn = g('privacyDisplayName');
    const isDeleted = g('isPlayerDeleted');
    const roundPalette = ['ffd166', '8ecae6', 'f4978e', 'b5e48c', 'c77dff', 'ffc6a5', '90e0c0'];

    liveEntries.forEach(([_id, r], roundIdx) => {
        const startHole = parseInt(r.startHole, 10) || 1;
        let startTime = (typeof normTs === 'function') ? normTs(r.startTime) : (parseInt(r.startTime, 10) || 0);
        if (!startTime) startTime = parseInt(r.startTime, 10) || 0;
        if ((startHole === 1 || startHole === 10) &&
            (typeof isToday !== 'function' || isToday(startTime)) &&
            startTime > latestStart[startHole]) {
            latestStart[startHole] = startTime;
        }
        const order = call('getRoundOrder', r);
        const dedupe = g('dedupeRoundPlayersByFio');
        const players = (typeof dedupe === 'function') ? dedupe(r.players || {}) : (r.players || {});
        const color = roundPalette[roundIdx % roundPalette.length];

        Object.entries(players).forEach(([pid, p]) => {
            if (!p || typeof p !== 'object') return;
            if (typeof isDeleted === 'function' && isDeleted(pid, p.name)) return;
            if (typeof statsFn !== 'function') return;
            let stats;
            try { stats = statsFn(p.scores || {}, p.fieldHcp || 0, p.exactHcp || 0, order); }
            catch (e) { return; }
            if (!stats) return;
            if (typeof closedFn === 'function' && closedFn(r, pid, stats, order)) return;
            totalPlayers++;
            let curHole = (typeof curHoleFn === 'function')
                ? curHoleFn(r, pid, p, stats, order) : stats.currentHole;
            if (!curHole) curHole = stats.currentHole;
            if (curHole && counts[curHole] !== undefined) {
                counts[curHole]++;
                playersByHole[curHole].push({
                    color,
                    name: (typeof nameFn === 'function') ? (nameFn(p, pid) || '') : (p.name || '')
                });
            }
        });
    });

    return { counts, playersByHole, latestStart, totalPlayers };
}

// ── Сводное состояние для панелей ──────────────────────────────────────

export function collect() {
    const roundsData = g('homeLastRoundsData') || {};
    const recentData = g('homeLastRecentData') || {};
    const filter = g('homeLiveFilter') || 'live';

    const visible = allVisibleEntries(roundsData);
    const liveEntries = visible.filter((e) => e[1].status === 'active');

    const counts = {
        all: visible.length,
        live: liveEntries.length,
        mine: visible.filter((e) => (typeof g('isMyLiveRound') === 'function') && g('isMyLiveRound')(e[0], e[1])).length
    };

    let entries = filter === 'all' ? visible.slice() : liveEntries.slice();
    if (filter === 'mine') entries = entries.filter((e) => (typeof g('isMyLiveRound') === 'function') && g('isMyLiveRound')(e[0], e[1]));
    entries.sort((a, b) => (b[1].createdAt || 0) - (a[1].createdAt || 0));

    const activity = holeActivity(liveEntries);

    let recent = Object.entries(recentData).filter((e) => {
        if (!e || !e[1] || typeof e[1] !== 'object') return false;
        if (e[1].status !== 'completed') return false;
        return homeRoundIsPublic(e[1]);
    });
    recent.sort((a, b) => ((b[1].completedAt || b[1].createdAt || 0) - (a[1].completedAt || a[1].createdAt || 0)));
    recent = recent.slice(0, 5);

    return {
        filter,
        counts,
        entries,
        liveEntries,
        recent,
        activity,
        hasTournaments: entries.some((e) => !!(e[1].tournamentId || e[1].protocolId || e[1].tournamentName)) ||
            !!(g('homeActiveTnList') && (g('homeActiveTnList')() || []).length)
    };
}

/** Клонирование статического блока классического вида (карта поля, цифры…). */
export function cloneSourceHtml(sourceId) {
    const src = document.getElementById(sourceId);
    if (!src) return '';
    const tmp = document.createElement('div');
    tmp.innerHTML = src.innerHTML;
    // Дубли id недопустимы: классический DOM остаётся владельцем id.
    tmp.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
    tmp.querySelectorAll('[for]').forEach((el) => el.removeAttribute('for'));
    tmp.querySelectorAll('[aria-controls]').forEach((el) => el.removeAttribute('aria-controls'));
    return tmp.innerHTML;
}

/** «Мои активные» + турнирная сводка: клонируем без строк-раундов (в них id). */
export function cloneTourSources() {
    const mine = cloneSourceHtml('my-active-rounds-container');
    const tn = cloneSourceHtml('live-tournament-rounds');
    // Строки раундов внутри турнирного блока содержат id панелей — убираем
    // (сводка топ-3 и заголовки остаются).
    const wrap = document.createElement('div');
    wrap.innerHTML = tn;
    wrap.querySelectorAll('.htv-rounds').forEach((el) => el.remove());
    return { mine, tn: wrap.innerHTML };
}

// ── Счётная карточка в модалке ─────────────────────────────────────────

export function findRound(id) {
    if (!id) return null;
    const cached = g('cachedRoundsById');
    if (cached && cached[id]) return cached[id];
    const live = g('homeLastRoundsData');
    if (live && live[id]) return live[id];
    const recent = g('homeLastRecentData');
    if (recent && recent[id]) return recent[id];
    return null;
}

export function scorecardHtml(id) {
    const r = findRound(id);
    const fn = g('generateGroupHoleTableHTML');
    if (!r || typeof fn !== 'function') return '';
    // Классический рендер делает то же самое перед генерацией таблицы.
    r.roundId = id;
    try { return fn(r, { compact: true }); } catch (e) { console.warn('[h3d] scorecard', e); return ''; }
}

// ── HTML карточек ──────────────────────────────────────────────────────

function scoreBadge(best) {
    const cls = (typeof g('scoreClass') === 'function') ? g('scoreClass')(best) : '';
    const txt = (typeof g('fmtScore') === 'function') ? g('fmtScore')(best) : '—';
    return '<div class="h3d-card-score ' + cls + '">' + esc(txt) +
        '<small>' + esc(t('pv_to_par')) + '</small></div>';
}

function cardActsHtml(id, isMine) {
    const link = 'setup-round.html?round=' + encodeURIComponent(id);
    return '<div class="h3d-card-acts">' +
        '<button type="button" class="btn btn-ol btn-sm" data-act="h3dOpenScorecard" data-arg="' + esc(id) + '">' +
        '<i class="fas fa-table-cells-large" aria-hidden="true"></i> ' + esc(t('expand_scorecard')) + '</button>' +
        '<a class="btn btn-g btn-sm" href="' + esc(link) + '">' +
        esc(isMine ? t('continue_round') : t('h3d_open_round')) +
        ' <i class="fas fa-arrow-right" aria-hidden="true"></i></a>' +
        '</div>';
}

export function liveCardHtml(entry) {
    const [id, r] = entry;
    const s = roundSummary(id, r);
    if (!s) return '';
    const status = (typeof g('pvLiveStatusHtml') === 'function') ? g('pvLiveStatusHtml')(s.state) : '';
    const fmtTime = g('fmtTime');
    const timeStr = (typeof fmtTime === 'function') ? fmtTime(s.startTime) : '';
    const pct = s.total ? Math.min(100, Math.round((s.groupPlayed / s.total) * 100)) : 0;

    return '<article class="h3d-card' + (s.isMine ? ' is-mine' : '') + '">' +
        '<div class="h3d-card-top">' + status +
        (s.isMine ? '<span class="lwl-my"><i class="fas fa-user" aria-hidden="true"></i> ' + esc(t('my_round_tag')) + '</span>' : '') +
        (s.isTn && s.tnName ? '<span class="htv-fmt-chip"><i class="fas fa-trophy" aria-hidden="true"></i> ' + esc(s.tnName) + '</span>' : '') +
        '</div>' +
        '<div class="h3d-card-names"><i class="fas ' + (s.isGroup ? 'fa-user-group' : 'fa-user') + '" aria-hidden="true"></i> ' +
        esc(s.names.join(', ')) + '</div>' +
        scoreBadge(s.bestToPar) +
        '<div class="h3d-progress"><span style="width:' + pct + '%"></span></div>' +
        '<div class="h3d-card-meta">' +
        '<span><i class="fas fa-flag" aria-hidden="true"></i> ' + s.groupPlayed + '/' + s.total + '</span>' +
        (timeStr ? '<span><i class="fas fa-clock" aria-hidden="true"></i> ' + esc(timeStr) + '</span>' : '') +
        '<span><i class="fas fa-location-dot" aria-hidden="true"></i> ' +
        esc(t('hole')) + '&nbsp;№' + s.startHole + '</span>' +
        '</div>' +
        cardActsHtml(id, s.isMine) +
        '</article>';
}

export function recentCardHtml(entry) {
    const [id, r] = entry;
    const s = roundSummary(id, r) || {
        id, r, names: [], bestToPar: null, groupPlayed: 0, total: 18,
        state: 'done', isGroup: false, isMine: false, tnName: '', isTn: false, startHole: 1, startTime: 0
    };
    // Для завершённых раундов имена и счёт считаем заново — сводка по
    // «оставшимся в игре» для completed неприменима.
    if (!s.names.length) {
        const dedupe = g('dedupeRoundPlayersByFio');
        const players = (typeof dedupe === 'function') ? dedupe(r.players || {}) : (r.players || {});
        const nameFn = g('privacyDisplayName');
        const isDeleted = g('isPlayerDeleted');
        const statsFn = g('calcRoundStats');
        const order = call('getRoundOrder', r);
        let best = null;
        Object.entries(players).forEach(([pid, p]) => {
            if (!p) return;
            if (typeof isDeleted === 'function' && isDeleted(pid, p.name)) return;
            s.names.push((typeof nameFn === 'function') ? (nameFn(p, pid) || '—') : (p.name || '—'));
            if (typeof statsFn === 'function') {
                try {
                    const st = statsFn(p.scores || {}, p.fieldHcp || 0, p.exactHcp || 0, order);
                    if (st.toPar !== null && st.toPar !== undefined && (best === null || st.toPar < best)) best = st.toPar;
                } catch (e) { /* skip */ }
            }
        });
        s.bestToPar = best;
    }

    const fmtDate = g('fmtDate');
    const dateStr = (typeof fmtDate === 'function') ? fmtDate(r.completedAt || r.createdAt) : '';
    const completed = (typeof g('buildRoundCompletedBadgeHTML') === 'function')
        ? g('buildRoundCompletedBadgeHTML')(r)
        : '<span class="tn-status tn-d">' + (currentLang() === 'en' ? 'Completed' : 'Завершён') + '</span>';
    const format = (typeof g('pestovoRoundFormatBadge') === 'function')
        ? g('pestovoRoundFormatBadge')(r, 'Stroke Play') : esc(r.format || 'Stroke Play');

    return '<article class="h3d-card">' +
        '<div class="h3d-card-top">' + completed +
        '<span class="htv-fmt-chip">' + format + '</span></div>' +
        '<div class="h3d-card-names"><i class="fas fa-flag-checkered" aria-hidden="true"></i> ' +
        esc(dateStr) + (s.names.length ? ' · ' + esc(s.names.join(', ')) : '') + '</div>' +
        scoreBadge(s.bestToPar) +
        cardActsHtml(id, false) +
        '</article>';
}

/** Панель «Сейчас на поле»: чипы фильтра + карточки. */
export function liveBodyHtml(state) {
    const chips = [
        { key: 'live', icon: 'fa-tower-broadcast', label: t('pv_filter_live'), n: state.counts.live },
        { key: 'all', icon: 'fa-layer-group', label: t('pv_filter_all'), n: state.counts.all },
        { key: 'mine', icon: 'fa-user', label: t('pv_filter_mine'), n: state.counts.mine }
    ].map((c) =>
        '<button type="button" class="h3d-chip" data-act="setHomeLiveFilter" data-arg="' + c.key + '" ' +
        'aria-pressed="' + (state.filter === c.key ? 'true' : 'false') + '">' +
        '<i class="fas ' + c.icon + '" aria-hidden="true"></i> ' + esc(c.label) +
        '<span class="h3d-chip-count">' + c.n + '</span></button>'
    ).join('');

    let list;
    if (!state.entries.length) {
        list = '<div class="h3d-empty"><i class="fas fa-golf-ball-tee" aria-hidden="true"></i>' +
            esc(t('no_active_players')) +
            '<div><a href="setup-round.html" class="btn btn-g btn-sm">' +
            '<i class="fas fa-play" aria-hidden="true"></i> ' + esc(t('btn_start_game')) + '</a></div></div>';
    } else {
        list = state.entries.map(liveCardHtml).join('');
    }
    return '<div class="h3d-chips">' + chips + '</div>' + list;
}

export function recentBodyHtml(state) {
    if (!state.recent.length) {
        return '<div class="h3d-empty"><i class="fas fa-clock" aria-hidden="true"></i>' +
            esc(t('no_completed')) + '</div>';
    }
    return state.recent.map(recentCardHtml).join('');
}

export function heroBodyHtml(state) {
    const busyHoles = Object.values(state.activity.counts).filter((n) => n > 0).length;
    return '<div class="h3d-hero">' +
        '<img src="img/logo.png" alt="Pestovo" class="h3d-logo">' +
        '<p class="h3d-hero-sub">' + esc(t('hero_sub')) + '</p>' +
        '<h3>' + esc(t('hero_title')) + '</h3>' +
        '<p class="h3d-hero-desc">' + esc(t('hero_desc')) + '</p>' +
        '<div class="h3d-quick">' +
        '<div><b>' + state.activity.totalPlayers + '</b><span>' + esc(t('total_players_on_course')) + '</span></div>' +
        '<div><b>' + state.counts.live + '</b><span>' + esc(t('sec_now_playing')) + '</span></div>' +
        '<div><b>' + busyHoles + '</b><span>' + esc(t('field_map_title')) + '</span></div>' +
        '</div>' +
        '<div class="h3d-btnrow">' +
        '<a href="setup-round.html" class="btn btn-g"><i class="fas fa-play" aria-hidden="true"></i> ' + esc(t('btn_start_game')) + '</a>' +
        '<a href="leaderboard.html" class="btn btn-ol"><i class="fas fa-trophy" aria-hidden="true"></i> ' + esc(t('nav_leaderboard')) + '</a>' +
        '</div></div>';
}

/** Подпись для HUD: сколько игроков сейчас на поле. */
export function hudInfoHtml(state) {
    const liveDot = '<span class="live-dot" aria-hidden="true"></span>';
    return '<span>' + liveDot + esc(t('total_players_on_course')) + ': <b>' + state.activity.totalPlayers + '</b></span>' +
        '<span><i class="fas fa-tower-broadcast" aria-hidden="true"></i> ' + esc(t('sec_now_playing')) +
        ': <b>' + state.counts.live + '</b></span>';
}

/** Дайджест для пропуска перерисовок без изменений. */
export function digest(state, extras) {
    const base = JSON.stringify({
        f: state.filter,
        c: state.counts,
        e: state.entries.map(([id, r]) => [id, r.status, r.completedAt || 0, Object.keys(r.players || {}).length]),
        r: state.recent.map(([id, r]) => [id, r.completedAt || 0]),
        a: [state.activity.counts, state.activity.totalPlayers, state.activity.latestStart],
        tn: state.hasTournaments
    });
    return base + '|' + (extras || '');
}
