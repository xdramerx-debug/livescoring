// src/home-3d/main.js — точка входа 3D-вида главной (three.js).
//
// Отвечает за:
//   1. Вкладки «Классика / 3D-вид»: классические секции оборачиваются в
//      #home-view-classic и просто прячутся — их разметка и рендеры
//      продолжают работать как раньше (данные, und подписки, data-act).
//   2. Ленивую инициализацию 3D-сцены при первом открытии вкладки.
//   3. Цикл рендера, орбитальную камеру, переходы по видам, рейкаст кликов.
//   4. Синхронизацию контента: хуки вокруг классических рендеров +
//      MutationObserver + таймер — панели обновляются теми же данными.
'use strict';

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { createWorld } from './scene.js';
import { createPanels } from './panels.js';
import { collect, t } from './data.js';

const STORE_KEY = 'pestovo_home_view';

// Пресеты камеры: позиция и точка взгляда для каждого вида.
const CAMERA_VIEWS = {
    overview: { pos: [0, 660, 1380], tgt: [0, 45, 0] },
    hero: { pos: [0, 400, 860], tgt: [0, 70, 0] },
    live: { pos: [640, 340, 780], tgt: [40, 40, 80] },
    recent: { pos: [-700, 380, 720], tgt: [-40, 40, 0] },
    course: { pos: [0, 1050, 460], tgt: [0, 0, 60] },
    stats: { pos: [-540, 540, -800], tgt: [0, 60, 0] },
    tour: { pos: [780, 440, -660], tgt: [0, 60, 0] }
};

let classicWrapper = null;
let section3d = null;
let currentView = 'classic';
let app = null;            // состояние 3D-приложения
let appFailed = false;
let dirty = true;
let forceNext = false;
let rafId = 0;
let lastTs = 0;
let lastRefreshTs = 0;

function reduceMotion() {
    try {
        return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (e) { return false; }
}

function storeSet(key, val) {
    try { localStorage.setItem(key, val); } catch (e) { console.warn('[silent]', e); }
}
function storeGet(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
}

// ── Вкладки ────────────────────────────────────────────────────────────
function ensureWrapper() {
    const main = document.getElementById('pv-main');
    if (!main) return null;
    if (classicWrapper && classicWrapper.isConnected) return classicWrapper;
    const existing = document.getElementById('home-view-classic');
    if (existing) { classicWrapper = existing; return existing; }

    const nodes = Array.prototype.slice.call(main.children).filter((n) => !n.hasAttribute('data-h3d-ui'));
    const wrap = document.createElement('div');
    wrap.id = 'home-view-classic';
    if (nodes.length) main.insertBefore(wrap, nodes[0]);
    else main.appendChild(wrap);
    nodes.forEach((n) => wrap.appendChild(n));
    classicWrapper = wrap;
    return wrap;
}

function setHomeView(view) {
    const next = (view === '3d') ? '3d' : 'classic';
    currentView = next;
    storeSet(STORE_KEY, next);

    const wrap = ensureWrapper();
    if (wrap) wrap.classList.toggle('hidden', next === '3d');

    section3d = section3d || document.getElementById('home-3d');
    if (section3d) section3d.classList.toggle('hidden', next !== '3d');

    const tabClassic = document.getElementById('h3d-tab-classic');
    const tab3d = document.getElementById('h3d-tab-3d');
    if (tabClassic) {
        tabClassic.classList.toggle('is-active', next === 'classic');
        tabClassic.setAttribute('aria-selected', next === 'classic' ? 'true' : 'false');
    }
    if (tab3d) {
        tab3d.classList.toggle('is-active', next === '3d');
        tab3d.setAttribute('aria-selected', next === '3d' ? 'true' : 'false');
    }

    if (next === '3d') {
        if (!app && !appFailed) init3D();
        if (app) {
            app.resizeApp();
            dirty = true;
            startLoop();
            // Панель могла открыться до готовности классических данных.
            app.refreshNow(true);
        }
    } else {
        stopLoop();
    }
    return next;
}

// ── Ошибки WebGL ───────────────────────────────────────────────────────
function showFallback() {
    const el = document.getElementById('h3d-fallback');
    if (!el) return;
    el.innerHTML = '<div class="h3d-fallback-card">' +
        '<i class="fas fa-triangle-exclamation" aria-hidden="true"></i>' +
        '<p>' + escText(t('h3d_webgl_error')) + '</p>' +
        '<button type="button" class="btn btn-g" data-act="setHomeView" data-arg="classic">' +
        '<i class="fas fa-table-cells-large" aria-hidden="true"></i> ' + escText(t('view_classic')) + '</button>' +
        '</div>';
    el.classList.remove('hidden');
    const loading = document.getElementById('h3d-loading');
    if (loading) loading.classList.add('is-done');
}

function escText(s) {
    return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

// ── Инициализация 3D ───────────────────────────────────────────────────
function init3D() {
    if (app || appFailed) return app;
    const stage = document.getElementById('h3d-stage');
    const canvasLayer = document.getElementById('h3d-canvas-layer');
    const markerLayer = document.getElementById('h3d-marker-layer');
    const panelLayer = document.getElementById('h3d-panel-layer');
    const hudLayer = document.getElementById('h3d-hud-layer');
    const modalEl = document.getElementById('h3d-modal');
    if (!stage || !canvasLayer || !panelLayer || !hudLayer || !modalEl) return null;

    try {
        const world = createWorld(canvasLayer);
        const panels = createPanels({
            panelLayer, markerLayer, hudLayer, modalEl,
            holeAnchor: world.holeAnchor
        });

        // ── Камера и управление ──
        const controls = new OrbitControls(world.camera, world.renderer.domElement);
        controls.enableDamping = true;
        controls.dampingFactor = 0.08;
        controls.enablePan = false;
        controls.minDistance = 360;
        controls.maxDistance = 2600;
        controls.minPolarAngle = 0.12;
        controls.maxPolarAngle = 1.46;
        controls.rotateSpeed = 0.7;
        controls.zoomSpeed = 0.85;
        controls.autoRotateSpeed = 0.3;
        controls.target.set(0, 60, 0);
        controls.update();

        // ── Переходы камеры ──
        let tween = null;
        let manualPause = false;   // после ручного вращения авто-орбиту не навязываем
        let hoverPause = false;    // курсор на панели/HUD — вращение мешает кликам
        const gotoView = (viewId) => {
            const preset = CAMERA_VIEWS[viewId] || CAMERA_VIEWS.overview;
            const toPos = new THREE.Vector3(preset.pos[0], preset.pos[1], preset.pos[2]);
            const toTgt = new THREE.Vector3(preset.tgt[0], preset.tgt[1], preset.tgt[2]);
            if (reduceMotion()) {
                world.camera.position.copy(toPos);
                controls.target.copy(toTgt);
                controls.update();
                tween = null;
                return;
            }
            tween = {
                fromPos: world.camera.position.clone(),
                fromTgt: controls.target.clone(),
                toPos, toTgt,
                t0: performance.now(),
                dur: 1100
            };
            controls.enabled = false;
        }
        controls.addEventListener('start', () => { tween = null; controls.enabled = true; });

        panels.setOnFocusChange((focusId) => { gotoView(focusId || 'overview'); });

        // Наведение на панель или HUD приостанавливает авто-вращение:
        // неподвижные карточки легко нажать.
        [panelLayer, hudLayer].forEach((layer) => {
            layer.querySelectorAll('.h3d-panel, .h3d-viewbtn, .h3d-chip, .h3d-hole-badge').forEach((el) => {
                el.addEventListener('pointerenter', () => { hoverPause = true; });
                el.addEventListener('pointerleave', () => { hoverPause = false; });
            });
        });

        // ── Размер сцены ──
        let sizeW = 0, sizeH = 0;
        const resizeApp = () => {
            const rect = stage.getBoundingClientRect();
            const w = Math.max(1, Math.round(rect.width));
            const h = Math.max(1, Math.round(rect.height));
            if (w === sizeW && h === sizeH) return;
            sizeW = w; sizeH = h;
            world.resize(w, h);
        };
        if (typeof ResizeObserver === 'function') {
            new ResizeObserver(() => resizeApp()).observe(stage);
        }
        window.addEventListener('resize', resizeApp);
        resizeApp();

        // ── Данные: хуки вокруг классических рендеров ──
        ['renderHomeLiveRounds', 'renderHomeRecentResults', 'renderPrivacySensitiveHome'].forEach((name) => {
            const orig = window[name];
            if (typeof orig === 'function' && !orig.__h3dWrapped) {
                window[name] = function () {
                    const r = orig.apply(this, arguments);
                    dirty = true;
                    return r;
                };
                window[name].__h3dWrapped = true;
            }
        });

        // Наблюдатель за блоками классического вида: их HTML клонируется
        // в панели (карта поля, цифры клуба, турниры, мои раунды).
        if (typeof MutationObserver === 'function') {
            const obs = new MutationObserver(() => { dirty = true; });
            ['live-rounds', 'recent-results', 'club-stats', 'course-card',
                'live-tournament-rounds', 'my-active-rounds-container',
                'course-holes-strip', 'pv-chip-live-count', 'pv-chip-all-count', 'pv-chip-mine-count'
            ].forEach((id) => {
                const el = document.getElementById(id);
                if (obs && el) obs.observe(el, { childList: true, subtree: true, characterData: true });
            });
            // Смена языка перерисовывает панели через t().
            obs.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
        }

        // Страховка: раз в 2.5 с сверяем состояние даже без мутаций.
        setInterval(() => { dirty = true; }, 2500);

        // ── Клики по сцене ──
        const raycaster = new THREE.Raycaster();
        const ndc = new THREE.Vector2();
        let downPt = null;
        const canvas = world.renderer.domElement;
        canvas.addEventListener('pointerdown', (e) => { downPt = { x: e.clientX, y: e.clientY }; });
        canvas.addEventListener('pointerup', (e) => {
            if (!downPt) return;
            const moved = Math.hypot(e.clientX - downPt.x, e.clientY - downPt.y);
            downPt = null;
            if (moved > 6) return;
            const hit = pickAt(e.clientX, e.clientY);
            if (hit) h3dFocus(hit);
        });
        let lastHover = 0;
        canvas.addEventListener('pointermove', (e) => {
            const now = performance.now();
            if (now - lastHover < 140) return;
            lastHover = now;
            canvas.style.cursor = pickAt(e.clientX, e.clientY) ? 'pointer' : '';
        });
        const pickAt = (clientX, clientY) => {
            const rect = canvas.getBoundingClientRect();
            ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
            ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
            raycaster.setFromCamera(ndc, world.camera);
            const hits = raycaster.intersectObjects(world.pickables, false);
            return (hits.length && hits[0].object.userData && hits[0].object.userData.h3dAction)
                ? hits[0].object.userData.h3dAction : null;
        };

        // ── Контент ──
        let activitySig = '';
        const refreshNow = (force) => {
            if (!app) return;
            const state = collect();
            const sig = JSON.stringify([state.activity.counts, state.activity.playersByHole]);
            if (sig !== activitySig) {
                activitySig = sig;
                world.setActivity(state.activity);
            }
            panels.refresh(state, force || forceNext);
            forceNext = false;
        };

        app = {
            world, panels, controls, refreshNow, resizeApp,
            gotoView,
            step(ts) {
                const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
                const reduced = reduceMotion();

                if (dirty && ts - lastRefreshTs > 400) {
                    dirty = false;
                    lastRefreshTs = ts;
                    refreshNow(false);
                }

                if (tween) {
                    const k = Math.min(1, (ts - tween.t0) / tween.dur);
                    const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
                    world.camera.position.lerpVectors(tween.fromPos, tween.toPos, e);
                    controls.target.lerpVectors(tween.fromTgt, tween.toTgt, e);
                    if (k >= 1) { tween = null; controls.enabled = true; }
                }

                const overview = !panels.getFocus();
                controls.autoRotate = overview && !reduced && !tween && !hoverPause && !manualPause;
                controls.update(dt);

                world.update(ts / 1000, dt, reduced);
                panels.frame(world.camera, sizeW || stage.clientWidth, sizeH || stage.clientHeight);
                world.render();
            }
        };

        // Первый кадр — убираем экран загрузки.
        app.step(performance.now());
        const loading = document.getElementById('h3d-loading');
        if (loading) {
            loading.classList.add('is-done');
            setTimeout(() => { if (loading.parentNode) loading.parentNode.removeChild(loading); }, 600);
        }

        canvas.addEventListener('webglcontextlost', (e) => {
            e.preventDefault();
            stopLoop();
            showFallback();
        });

        installActions();
        return app;
    } catch (err) {
        console.error('[h3d] init failed', err);
        appFailed = true;
        showFallback();
        installActions();
        return null;
    }
}

// ── Цикл рендера ───────────────────────────────────────────────────────
function frame(ts) {
    rafId = 0;
    if (currentView !== '3d' || !app) return;
    if (document.hidden) return;
    lastTs = ts;
    try {
        app.step(ts);
    } catch (err) {
        console.error('[h3d] frame error', err);
        stopLoop();
        return;
    }
    rafId = requestAnimationFrame(frame);
}

function startLoop() {
    if (rafId || !app) return;
    lastTs = 0;
    rafId = requestAnimationFrame(frame);
}

function stopLoop() {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
}

document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopLoop();
    else if (currentView === '3d' && app) startLoop();
});

// ── Действия для ui-events (data-act) ─────────────────────────────────
function h3dFocus(viewId) {
    if (!app) return;
    const id = (viewId === 'overview' || !viewId) ? 'overview' : viewId;
    app.panels.setFocus(id);
    app.gotoView(id);
    dirty = true;
}

function h3dOpenScorecard(roundId) {
    if (app) app.panels.openScorecard(String(roundId));
}

function h3dCloseModal() {
    if (app) app.panels.closeScorecard();
}

function h3dModalBackdrop(ev) {
    // Закрываем только клик по самому фону модалки (как pestovoBackdrop).
    if (ev && ev.target === this) h3dCloseModal();
}

function installActions() {
    window.setHomeView = setHomeView;
    window.h3dFocus = h3dFocus;
    window.h3dOpenScorecard = h3dOpenScorecard;
    window.h3dCloseModal = h3dCloseModal;
    window.h3dModalBackdrop = h3dModalBackdrop;
}

// ── Старт ──────────────────────────────────────────────────────────────
function boot() {
    installActions();
    ensureWrapper();
    const saved = storeGet(STORE_KEY);
    setHomeView(saved === '3d' ? '3d' : 'classic');
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
} else {
    boot();
}
