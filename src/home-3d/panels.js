// src/home-3d/panels.js — HTML-слой 3D-вида: плавающие панели контента,
// HUD-кнопки видов, бейджи лунок и модалка счётной картотеки.
//
// Панели — обычный DOM поверх WebGL-канваса: их позиция каждый кадр
// пересчитывается проекцией трёхмерного «якоря» (как маркеры на карте),
// поэтому они выглядят парящими в сцене, но остаются полноценными
// интерактивными элементами (скролл, кнопки, ссылки, data-act).
'use strict';

import * as THREE from 'three';
import {
    t, currentLang, digest, cloneSourceHtml, cloneTourSources,
    liveBodyHtml, recentBodyHtml, heroBodyHtml, hudInfoHtml,
    scorecardHtml, findRound
} from './data.js';

const RING_R = 900;

const PANELS = [
    { id: 'hero', icon: 'fa-golf-ball-tee', titleKey: 'brand_name' },
    { id: 'live', icon: 'fa-tower-broadcast', titleKey: 'sec_now_playing' },
    { id: 'recent', icon: 'fa-flag-checkered', titleKey: 'sec_recent_results' },
    { id: 'course', icon: 'fa-flag', titleKey: 'sec_course_card' },
    { id: 'stats', icon: 'fa-chart-simple', titleKey: 'sec_club_stats' },
    { id: 'tour', icon: 'fa-trophy', titleKey: 'sec_active_tournament' }
];

const VIEWS = [
    { id: 'overview', icon: 'fa-map', labelKey: 'h3d_overview' },
    { id: 'hero', icon: 'fa-golf-ball-tee', labelKey: 'brand_name' },
    { id: 'live', icon: 'fa-tower-broadcast', labelKey: 'sec_now_playing' },
    { id: 'recent', icon: 'fa-flag-checkered', labelKey: 'sec_recent_results' },
    { id: 'course', icon: 'fa-flag', labelKey: 'sec_course_card' },
    { id: 'stats', icon: 'fa-chart-simple', labelKey: 'sec_club_stats' },
    { id: 'tour', icon: 'fa-trophy', labelKey: 'sec_active_tournament' }
];

function esc(s) {
    return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

export function createPanels(ctx) {
    const { panelLayer, markerLayer, hudLayer, modalEl } = ctx;

    let focus = null;            // null = обзор (кольцо панелей)
    let lastDigest = '';
    let onFocusChange = null;

    const els = {};              // id → .h3d-panel
    const anchors = {};          // id → {x,y,z} мировой якорь панели
    const badges = [];           // 18 бейджей лунок
    const tmpV4 = new THREE.Vector4();
    const tmpV3 = new THREE.Vector3();

    // ── Построение панелей ──────────────────────────────────────────────
    PANELS.forEach((def) => {
        const panel = document.createElement('div');
        panel.className = 'h3d-panel';
        panel.dataset.h3dPanel = def.id;
        panel.innerHTML =
            '<div class="h3d-panel-hd" data-act="h3dFocus" data-arg="' + def.id + '" role="button" tabindex="0">' +
            '<span class="h3d-panel-ico"><i class="fas ' + def.icon + '" aria-hidden="true"></i></span>' +
            '<h2>' + esc(t(def.titleKey)) + '</h2>' +
            '<span class="h3d-panel-aux" data-h3d-aux></span>' +
            '</div>' +
            '<div class="h3d-panel-bd" data-h3d-body></div>';
        panelLayer.appendChild(panel);
        els[def.id] = panel;
    });

    // ── Бейджи лунок ────────────────────────────────────────────────────
    for (let n = 1; n <= 18; n++) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'h3d-hole-badge';
        b.dataset.act = 'h3dFocus';
        b.dataset.arg = 'live';
        b.innerHTML = '<span class="h3d-badge-n">' + n + '</span>';
        b.title = (currentLang() === 'en' ? 'Hole ' : 'Лунка ') + n;
        markerLayer.appendChild(b);
        badges.push(b);
    }

    // ── HUD ─────────────────────────────────────────────────────────────
    const topbar = document.createElement('div');
    topbar.className = 'h3d-topbar';
    const views = document.createElement('div');
    views.className = 'h3d-views';
    VIEWS.forEach((v) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'h3d-viewbtn' + (v.id === 'overview' ? ' is-active' : '');
        btn.dataset.act = 'h3dFocus';
        btn.dataset.arg = v.id;
        btn.dataset.h3dView = v.id;
        btn.innerHTML = '<i class="fas ' + v.icon + '" aria-hidden="true"></i> ' + esc(t(v.labelKey));
        if (v.id === 'tour') btn.classList.add('hidden');
        views.appendChild(btn);
    });
    const topright = document.createElement('div');
    topright.className = 'h3d-topright';
    const liveinfo = document.createElement('div');
    liveinfo.className = 'h3d-liveinfo';
    const exit = document.createElement('button');
    exit.type = 'button';
    exit.className = 'h3d-viewbtn h3d-exit';
    exit.dataset.act = 'setHomeView';
    exit.dataset.arg = 'classic';
    exit.innerHTML = '<i class="fas fa-table-cells-large" aria-hidden="true"></i> ' + esc(t('view_classic'));
    topright.appendChild(liveinfo);
    topright.appendChild(exit);
    topbar.appendChild(views);
    topbar.appendChild(topright);
    hudLayer.appendChild(topbar);

    const hint = document.createElement('div');
    hint.className = 'h3d-hint';
    hint.textContent = t('h3d_drag_hint');
    hudLayer.appendChild(hint);

    // ── Раскладка кольца ────────────────────────────────────────────────
    function visiblePanelIds() {
        return PANELS.map((p) => p.id).filter((id) => {
            if (id === 'tour') return els.tour.dataset.hasContent === '1';
            return true;
        });
    }

    function layoutRing() {
        const ids = focus ? [focus] : visiblePanelIds();
        const n = ids.length || 1;
        // Полшага со сдвигом: ни одна панель не встаёт точно в центр кадра —
        // остров остаётся виден между панелями.
        const startA = -Math.PI / n;
        ids.forEach((id, i) => {
            const a = startA + (i / n) * Math.PI * 2;
            anchors[id] = {
                x: Math.sin(a) * RING_R,
                // Ближние к камере панели поднимаем выше — иначе они
                // проваливаются под нижний край сцены.
                y: 300 + (i % 2) * 110 + Math.cos(a) * 140,
                z: Math.cos(a) * RING_R
            };
        });
    }

    // ── Фокус (докинг панели) ───────────────────────────────────────────
    function setFocus(viewId, skipCallback) {
        const id = (viewId === 'overview' || !viewId) ? null : viewId;
        if (id && !els[id]) return focus;
        focus = id;

        PANELS.forEach((def) => {
            const el = els[def.id];
            const has = def.id === 'tour' ? el.dataset.hasContent === '1' : true;
            el.classList.toggle('is-docked', focus === def.id);
            const show = focus ? (focus === def.id) : has;
            el.classList.toggle('is-visible', show);
            el.classList.remove('is-dim');
            if (show && !focus) el.classList.add('is-visible');
        });

        document.querySelectorAll('[data-h3d-view]').forEach((btn) => {
            const active = focus ? btn.dataset.h3dView === focus : btn.dataset.h3dView === 'overview';
            btn.classList.toggle('is-active', active);
        });

        layoutRing();
        if (!skipCallback && onFocusChange) onFocusChange(focus);
        return focus;
    }

    function updateTourVisibility(hasContent) {
        const el = els.tour;
        const prev = el.dataset.hasContent;
        el.dataset.hasContent = hasContent ? '1' : '0';
        const btn = document.querySelector('[data-h3d-view="tour"]');
        if (btn) btn.classList.toggle('hidden', !hasContent);
        if (!hasContent && focus === 'tour') setFocus('overview', true);
        // В режиме обзора панель появляется, как только в ней есть контент
        // (setFocus на старте её ещё не знал).
        if (!focus) el.classList.toggle('is-visible', hasContent);
        if ((prev === '1') !== !!hasContent) layoutRing();
    }

    // ── Обновление контента ─────────────────────────────────────────────
    function refresh(state, force) {
        const courseSrc = cloneSourceHtml('course-card');
        const statsSrc = cloneSourceHtml('club-stats');
        const tour = cloneTourSources();
        const tourHtml = (tour.mine ? '<div class="h3d-clone">' + tour.mine + '</div>' : '') +
            (tour.tn ? '<div class="h3d-clone">' + tour.tn + '</div>' : '');
        const tourEmpty = !tour.mine && !tour.tn;

        const d = digest(state, [courseSrc, statsSrc, tourHtml].join('|'));
        if (!force && d === lastDigest) return false;
        lastDigest = d;

        // Герой
        els.hero.querySelector('[data-h3d-body]').innerHTML = heroBodyHtml(state);
        // Сейчас на поле
        els.live.querySelector('[data-h3d-body]').innerHTML = liveBodyHtml(state);
        // Последние результаты
        els.recent.querySelector('[data-h3d-body]').innerHTML = recentBodyHtml(state);
        // Поле клуба (клон классической разметки)
        els.course.querySelector('[data-h3d-body]').innerHTML =
            courseSrc ? '<div class="h3d-clone">' + courseSrc + '</div>' :
                '<div class="h3d-empty"><i class="fas fa-flag" aria-hidden="true"></i>' + esc(t('course_card_sub')) + '</div>';
        // Клуб в цифрах
        els.stats.querySelector('[data-h3d-body]').innerHTML =
            statsSrc ? '<div class="h3d-clone">' + statsSrc + '</div>' :
                '<div class="h3d-empty"><i class="fas fa-chart-simple" aria-hidden="true"></i>…</div>';
        // Турниры и мои раунды
        els.tour.querySelector('[data-h3d-body]').innerHTML = tourHtml ||
            '<div class="h3d-empty"><i class="fas fa-trophy" aria-hidden="true"></i>…</div>';
        updateTourVisibility(!tourEmpty);

        // Счётчики HUD
        liveinfo.innerHTML = hudInfoHtml(state);

        // Бейджи лунок
        badges.forEach((b, idx) => {
            const n = idx + 1;
            const count = state.activity.counts[n] || 0;
            const busy = count > 0;
            b.classList.toggle('is-busy', busy);
            let cnt = b.querySelector('.h3d-badge-cnt');
            if (busy) {
                if (!cnt) {
                    cnt = document.createElement('span');
                    cnt.className = 'h3d-badge-cnt';
                    b.appendChild(cnt);
                }
                cnt.textContent = String(count);
            } else if (cnt) {
                cnt.remove();
            }
        });

        if (!focus) layoutRing();
        return true;
    }

    // ── Проекция: панели и бейджи каждый кадр ───────────────────────────
    function projectPoint(x, y, z, camera, w, h) {
        tmpV4.set(x, y, z, 1);
        tmpV4.applyMatrix4(camera.matrixWorldInverse);
        if (tmpV4.z > -1) return { behind: true }; // за камерой / очень близко
        tmpV4.applyMatrix4(camera.projectionMatrix);
        if (tmpV4.w <= 0) return { behind: true };
        const ndcX = tmpV4.x / tmpV4.w;
        const ndcY = tmpV4.y / tmpV4.w;
        tmpV3.set(x, y, z);
        const dist = camera.position.distanceTo(tmpV3);
        return {
            behind: false,
            x: (ndcX * 0.5 + 0.5) * w,
            y: (-ndcY * 0.5 + 0.5) * h,
            dist
        };
    }

    function frame(camera, w, h) {
        // Панели (в докинге их позицией управляет CSS): сначала проецируем,
        // затем разводим, чтобы карточки не ложились друг на друга.
        const placed = [];
        PANELS.forEach((def) => {
            const el = els[def.id];
            if (el.classList.contains('is-docked')) return;
            if (!el.classList.contains('is-visible')) return;
            const a = anchors[def.id];
            if (!a) return;
            const p = projectPoint(a.x, a.y, a.z, camera, w, h);
            if (p.behind) { el.classList.remove('is-visible'); return; }
            const s = Math.max(0.26, Math.min(0.72, 760 / Math.max(1, p.dist)));
            const pw = (el.offsetWidth || 470) * s;
            const ph = (el.offsetHeight || 420) * s;
            placed.push({ el, s, w: pw, h: ph, x: p.x, y: p.y });
        });

        // Раздвижение: несколько проходов попарного расталкивания по оси
        // наименьшего перекрытия + удержание внутри сцены.
        const MARGIN = 10;
        for (let iter = 0; iter < 4; iter++) {
            let moved = false;
            for (let i = 0; i < placed.length; i++) {
                for (let j = i + 1; j < placed.length; j++) {
                    const A = placed[i], B = placed[j];
                    const ox = (A.w + B.w) / 2 + MARGIN - Math.abs(A.x - B.x);
                    const oy = (A.h + B.h) / 2 + MARGIN - Math.abs(A.y - B.y);
                    if (ox <= 0 || oy <= 0) continue;
                    moved = true;
                    if (ox < oy) {
                        const push = (A.x <= B.x ? -1 : 1) * ox / 2;
                        A.x += push; B.x -= push;
                    } else {
                        const push = (A.y <= B.y ? -1 : 1) * oy / 2;
                        A.y += push; B.y -= push;
                    }
                }
            }
            placed.forEach((P) => {
                const halfW = P.w / 2 + 6, halfH = P.h / 2 + 6;
                P.x = Math.max(halfW, Math.min(w - halfW, P.x));
                P.y = Math.max(halfH, Math.min(h - halfH, P.y));
            });
            if (!moved) break;
        }

        placed.forEach((P) => {
            P.el.style.transform =
                'translate(' + P.x.toFixed(1) + 'px,' + P.y.toFixed(1) + 'px) scale(' + P.s.toFixed(3) + ') translate(-50%,-50%)';
        });

        // Бейджи лунок
        for (let n = 1; n <= 18; n++) {
            const b = badges[n - 1];
            const a = ctx.holeAnchor(n);
            const p = projectPoint(a.x, a.y, a.z, camera, w, h);
            if (p.behind) { b.classList.add('is-behind'); continue; }
            b.classList.remove('is-behind');
            const s = Math.max(0.55, Math.min(1.5, 950 / Math.max(1, p.dist)));
            b.style.transform =
                'translate(' + p.x.toFixed(1) + 'px,' + p.y.toFixed(1) + 'px) scale(' + s.toFixed(3) + ') translate(-50%,-50%)';
        }
    }

    // ── Модалка счётной карточки ────────────────────────────────────────
    function openScorecard(roundId) {
        const r = findRound(roundId);
        if (!r || !modalEl) return;
        const body = scorecardHtml(roundId);
        if (!body) return;

        const fmtDate = typeof window !== 'undefined' && typeof window.fmtDate === 'function'
            ? window.fmtDate : null;
        const dateStr = fmtDate ? fmtDate(r.completedAt || r.createdAt || r.startTime) : '';
        let names = [];
        const players = r.players || {};
        const nameFn = typeof window !== 'undefined' && typeof window.privacyDisplayName === 'function'
            ? window.privacyDisplayName : null;
        Object.entries(players).forEach(([pid, p]) => {
            if (!p) return;
            names.push(nameFn ? (nameFn(p, pid) || '—') : (p.name || '—'));
        });

        modalEl.innerHTML =
            '<div class="h3d-modal-dialog">' +
            '<div class="h3d-modal-hd">' +
            '<div style="flex:1 1 auto;min-width:0;">' +
            '<h3><i class="fas fa-table-cells-large" aria-hidden="true"></i> ' +
            esc(dateStr || t('sec_recent_results')) + '</h3>' +
            '<div class="h3d-modal-sub">' + esc(names.join(', ')) + '</div>' +
            '</div>' +
            '<button type="button" class="h3d-modal-x" data-act="h3dCloseModal" aria-label="' + esc(t('ui_a7a4033657')) + '">' +
            '<i class="fas fa-xmark" aria-hidden="true"></i></button>' +
            '</div>' +
            '<div class="h3d-modal-bd">' + body + '</div>' +
            '<div class="h3d-modal-ft">' +
            '<button type="button" class="btn btn-ol btn-sm" data-act="h3dCloseModal">' +
            '<i class="fas fa-xmark" aria-hidden="true"></i> ' + esc(t('ui_a7a4033657')) + '</button>' +
            '<a class="btn btn-g btn-sm" href="setup-round.html?round=' + esc(roundId) + '">' +
            esc(t('h3d_open_round')) + ' <i class="fas fa-arrow-right" aria-hidden="true"></i></a>' +
            '</div>' +
            '</div>';
        modalEl.classList.remove('hidden');
        document.addEventListener('keydown', escHandler, true);
    }

    function closeScorecard() {
        if (!modalEl || modalEl.classList.contains('hidden')) return;
        modalEl.classList.add('hidden');
        modalEl.innerHTML = '';
        document.removeEventListener('keydown', escHandler, true);
    }

    function escHandler(e) {
        if (e.key === 'Escape') { e.stopPropagation(); closeScorecard(); }
    }

    function setOnFocusChange(fn) { onFocusChange = fn; }

    // Начальное состояние: обзор, все панели кольцом.
    layoutRing();
    setFocus('overview', true);

    return { refresh, frame, setFocus, openScorecard, closeScorecard, setOnFocusChange, getFocus: () => focus };
}
