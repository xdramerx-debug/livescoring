#!/usr/bin/env node
/**
 * Regression tests for the shared, flexible score-entry display settings.
 * Old numbered score-entry presets and per-variant saving are intentionally gone.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { JSDOM } = require('jsdom');
const ROOT = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const passed = [];
function check(condition, message) { assert.ok(condition, message); passed.push(message); }
function section(html, id) {
    const dom = new JSDOM(html);
    const node = dom.window.document.getElementById(id);
    assert(node, 'admin.html includes #' + id);
    return node.outerHTML;
}

(async function main() {
    const admin = read('admin.html');
    const setup = new JSDOM(read('setup-round.html')).window.document;
    const scorer = new JSDOM(read('scorer.html')).window.document;
    const app = new JSDOM('<!doctype html><html><body>' + [
        section(admin, 'tab-scoreentry'), section(admin, 'tab-tncards'),
        ...Array.from(setup.querySelectorAll('.score-entry')).map(node => node.outerHTML),
        scorer.querySelector('.score-entry').outerHTML
    ].join('\n') + '</body></html>', { runScripts: 'outside-only', url: 'https://example.test/admin.html' });
    const win = app.window, doc = win.document;
    win.currentLang = 'ru';
    win.toast = function() {};
    win.vib = function() {};
    const writes = [], listeners = {};
    win.db = { ref: pathName => ({
        set: value => { writes.push({ path: pathName, value: JSON.parse(JSON.stringify(value)) }); return Promise.resolve(); },
        on: (event, callback) => { listeners[pathName] = callback; },
        once: () => Promise.resolve({ val: () => null })
    }) };

    ['ui-events', 'course-config', 'format', 'dom', 'i18n', 'utils', 'admin-entry-preview', 'admin-display'].forEach(file => {
        win.eval(read('js/' + file + '.js'));
    });

    const scoreDefaults = win.normalizePestovoDisplaySettings('scoring', {
        order: ['holes', 'holes', 'invalid'], visible: { input: false, myScore: false, par: false }
    });
    check(scoreDefaults.visible.input === true && scoreDefaults.visible.myScore === true,
        'score input and My score panel remain required');
    check(scoreDefaults.visible.par === false && scoreDefaults.order.join(',') === 'holes,info,input',
        'score display visibility and order are normalized');
    // v1.128.0: вид экрана, акцент и размер цифр — часть тех же настроек.
    check(scoreDefaults.layout === 'classic' && scoreDefaults.accent === 'gold' && scoreDefaults.scoreSize === 'normal',
        'score-entry view falls back to classic/gold/normal when nothing is saved');
    const scoreLayout = win.normalizePestovoDisplaySettings('scoring', {
        layout: 'neon', accent: 'azure', scoreSize: 'xl', order: ['input', 'holes', 'info'], visible: {}
    });
    check(scoreLayout.layout === 'neon' && scoreLayout.accent === 'azure' && scoreLayout.scoreSize === 'xl',
        'valid view, accent and digit size survive normalization');
    const brokenLayout = win.normalizePestovoDisplaySettings('scoring', {
        layout: 'st-scoring-v5', accent: 'pink', scoreSize: 'huge', order: ['info'], visible: {}
    });
    check(brokenLayout.layout === 'classic' && brokenLayout.accent === 'gold' && brokenLayout.scoreSize === 'normal',
        'unknown layout, accent or size fall back to defaults instead of breaking the screen');
    check(win.PESTOVO_SCORE_DISPLAY_LAYOUTS.length === 10,
        'ten score-entry layouts are declared for the admin panel');
    check(JSON.stringify(win.PESTOVO_SCORE_DISPLAY_LAYOUTS) ===
        JSON.stringify(['classic', 'compact', 'large', 'zen', 'glass', 'neon', 'sand', 'scoreboard', 'cards', 'split']),
        'layout keys stay stable (admins and stored settings rely on them)');
    const tournamentDefaults = win.normalizePestovoDisplaySettings('tournaments', {
        layout: 'old-five-style', order: ['archive', 'archive', 'invalid'], visible: { search: false }
    });
    check(tournamentDefaults.layout === 'cards' && tournamentDefaults.order.join(',') === 'archive,active,upcoming',
        'tournament defaults replace the removed numeric layouts');
    check(tournamentDefaults.visible.search === false && tournamentDefaults.visible.toolbar === true,
        'tournament elements normalize with global defaults');

    win.renderPestovoDisplayAdmin('scoring', true);
    win.renderPestovoDisplayAdmin('tournamentScoring', true);
    check(doc.querySelectorAll('#score-entry-display-elements input[data-screen-display-toggle="scoring"]').length === win.PESTOVO_SCORE_DISPLAY_KEYS.length,
        'score-entry editor renders a toggle for every screen element');
    check(doc.querySelectorAll('#tn-score-display-elements input[data-screen-display-toggle="tournamentScoring"]').length === win.PESTOVO_SCORE_DISPLAY_KEYS.length,
        'tournament QR editor renders a toggle for every screen element');
    check(doc.querySelector('#score-entry-display-elements input[data-display-key="input"]').disabled &&
        doc.querySelector('#score-entry-display-elements input[data-display-key="myScore"]').disabled,
        'required score-entry blocks are visibly locked in the editor');
    // v1.193.0: состояние матча/команды — отдельный элемент экрана, админ
    // может его скрыть; по умолчанию он включён.
    check(!!doc.querySelector('#score-entry-display-elements input[data-display-key="matchState"]'),
        'the match / team state strip has its own visibility toggle in the admin panel');
    check(win.normalizePestovoDisplaySettings('scoring', {}).visible.matchState === true,
        'the match / team state strip is visible by default');
    check(!doc.getElementById('score-entry-list') && !doc.getElementById('score-entry-show') &&
        !doc.querySelector('[id^="v5-scoring-"]'), 'old numbered score-entry controls are removed');
    check(doc.querySelectorAll('#score-entry-display-layouts .score-layout-tile').length === 10,
        'admin renders ten layout tiles with live mini-previews');
    check(doc.querySelectorAll('#score-entry-display-accent .score-accent-swatch').length === 5,
        'admin renders five accent swatches');
    check(doc.querySelectorAll('#score-entry-display-size .score-size-btn').length === 3,
        'admin renders three digit-size options');
    check(doc.querySelectorAll('#score-entry-display-layouts .score-layout-tile[aria-pressed="true"]').length === 1,
        'exactly one layout tile is pressed');
    win.setPestovoScoreLayout('scoring', 'sand');
    win.setPestovoScoreAccent('scoring', 'crimson');
    win.setPestovoScoreSize('scoring', 'large');
    check(doc.querySelector('#score-entry-display-layouts .is-active').getAttribute('data-score-layout') === 'sand' &&
        doc.querySelector('#score-entry-display-accent .is-active').getAttribute('data-score-accent') === 'crimson' &&
        doc.querySelector('#score-entry-display-size .is-active').getAttribute('data-score-size') === 'large',
        'layout, accent and size pickers update the draft');
    check(doc.querySelector('#score-entry-display-preview .entry-preview-head, #score-entry-display-preview .screen-display-preview-summary'),
        'admin preview falls back to a labelled summary without the removed synthetic mock');
    check(doc.querySelector('#score-entry-display-preview').innerHTML.indexOf('entry-preview') !== -1 ||
        doc.querySelector('#score-entry-display-preview').innerHTML.indexOf('Мобильный предпросмотр') !== -1,
        'admin preview keeps the mobile preview panel or its explicit fallback');
    check(!doc.querySelector('.score-entry[data-entry-preview]'),
        'admin no longer renders a synthetic score-entry mock');
    win.setPestovoScoreLayout('scoring', 'nonsense');
    check(doc.querySelector('#score-entry-display-layouts .is-active').getAttribute('data-score-layout') === 'sand',
        'unknown layout values are rejected by the picker');

    win.setPestovoDisplaySettings('scoring', {
        order: ['holes', 'input', 'info'], visible: { par: false, distance: false, markerScore: false, input: false, myScore: false }
    });
    // v1.126.0: на странице раунда один экран ввода счёта (соло и группа
    // вместе) + отдельный скорерский на scorer.html.
    // Живой макет в админ-панели тоже несёт класс .score-entry — реальные
    // экраны помечаем отдельно: у макета есть data-entry-preview.
    const roots = Array.from(doc.querySelectorAll('.score-entry:not([data-entry-preview])'));
    check(roots.length === 2, 'real unified round and QR score-entry markup is included');
    check(doc.querySelectorAll('.score-entry[data-entry-preview]').length === 0,
        'admin no longer shows a synthetic preview mock (real page iframe instead)');
    roots.forEach(root => {
        check(root.querySelector('[data-entry-block="holes"]') === root.children[0],
            'shared block order is applied to a live score-entry screen');
        check(root.querySelector('[data-display-key="par"]').getAttribute('data-display-hidden') === 'true',
            'element visibility hides par on the live score-entry screen');
        check(root.querySelector('[data-display-key="input"]').hasAttribute('data-display-hidden') === false,
            'required input remains visible on every live score-entry screen');
    });
    check(roots.every(root => root.querySelector('[data-display-key="distance"]').getAttribute('data-display-hidden') === 'true'),
        'individual nested hole fields can be hidden');
    check(doc.querySelector('#marker-input-container').getAttribute('data-display-hidden') === 'true',
        'marker score panel visibility is applied');
    check(doc.querySelector('#dual-score-panel').getAttribute('data-display-marker-hidden') === 'true',
        'the dual-score panel collapses cleanly when marker input is hidden');

    win.setPestovoDisplaySettings('tournamentScoring', {
        order: ['input', 'info', 'holes'], visible: { par: true, distance: false, markerScore: true }
    });
    win.pestovoApplyScoringDisplay({ tournamentId: 'cup-2026' });
    const effectiveOrder = Array.from(doc.querySelector('#dual-score-panel').closest('.score-entry').children)
        .filter(node => node.hasAttribute('data-entry-block')).map(node => node.getAttribute('data-entry-block'));
    check(effectiveOrder.join(',') === 'input,info,holes', 'tournament QR round uses its independent block order');
    check(doc.querySelector('#play-par').closest('[data-display-key="par"]').getAttribute('data-display-hidden') !== 'true' &&
        doc.querySelector('#play-dist').closest('[data-display-key="distance"]').getAttribute('data-display-hidden') === 'true',
        'tournament visibility overrides the shared score-entry visibility');
    check(!doc.getElementById('dual-score-panel').hasAttribute('data-display-marker-hidden'),
        'tournament override restores marker panel layout');

    // A changed setting is written to the shared Firebase path, not to per-view records.
    win.renderPestovoDisplayAdmin('scoring', true);
    win.setPestovoDisplayDraftVisible('scoring', 'pace', false);
    win.savePestovoDisplaySettings('scoring');
    await new Promise(resolve => setTimeout(resolve, 0));
    const sharedSave = writes.find(item => item.path === 'settings/scoring_display');
    check(!!sharedSave && sharedSave.value.visible.pace === false && sharedSave.value.visible.input === true,
        'global score-entry settings save atomically to settings/scoring_display');
    check(!writes.some(item => /scoring_(?:variants|view|order|show|active)/.test(item.path)),
        'legacy score-entry variant paths are never written');

    win.resetPestovoDisplaySettings('tournamentScoring');
    await new Promise(resolve => setTimeout(resolve, 0));
    const resetSave = writes.find(item => item.path === 'settings/tournament_scoring_display');
    check(!!resetSave && resetSave.value.order === null && Object.keys(resetSave.value.visible).length === 0,
        'tournament QR settings can be reset to inherit the global score-entry display');

    // Сохранённый вид применяется к реальным экранам и уходит в общий путь.
    win.setPestovoDisplaySettings('scoring', {
        layout: 'scoreboard', accent: 'violet', scoreSize: 'xl', order: ['info', 'holes', 'input'], visible: {}
    });
    doc.querySelectorAll('.score-entry:not([data-entry-preview])').forEach(root => {
        check(root.getAttribute('data-entry-layout') === 'scoreboard' &&
            root.getAttribute('data-entry-accent') === 'violet' &&
            root.getAttribute('data-entry-size') === 'xl',
            'saved view, accent and size land on the live score-entry root');
    });
    win.setPestovoScoreLayout('scoring', 'glass');
    win.setPestovoScoreAccent('scoring', 'emerald');
    win.setPestovoScoreSize('scoring', 'large');
    win.savePestovoDisplaySettings('scoring');
    await new Promise(resolve => setTimeout(resolve, 0));
    const viewSave = writes.filter(item => item.path === 'settings/scoring_display').pop();
    check(!!viewSave && viewSave.value.layout === 'glass' && viewSave.value.accent === 'emerald' &&
        viewSave.value.scoreSize === 'large',
        'view settings are saved together with visibility and order in settings/scoring_display');

    // Регрессия: в одиночном раунде панель маркера не должна показываться.
    // Причина прошлого бага — .dual-half{display:flex} ниже .hidden в файле.
    const styles = read('css/style.css');
    const halfRule = styles.indexOf('.dual-half{');
    const halfHiddenRule = styles.indexOf('.dual-half.hidden');
    check(halfRule !== -1 && halfHiddenRule !== -1 && halfHiddenRule > halfRule,
        'a .dual-half.hidden rule exists and comes after .dual-half{display:flex}');
    check(/\.dual-half\.hidden\s*\{[^}]*display\s*:\s*none\s*!important/.test(styles),
        'the hidden marker panel is really display:none (not overridden by flex)');
    check(styles.includes('.dual-score-split-panel.single') && styles.includes(':has(.dual-half--mark.hidden)'),
        'single-player panels collapse to one column in every layout');
    // classic — базовый вид без переопределений, у него своего блока нет.
    ['compact', 'large', 'zen', 'glass', 'neon', 'sand', 'scoreboard', 'cards', 'split'].forEach(key => {
        check(styles.includes('.score-entry[data-entry-layout="' + key + '"]'),
            'CSS ships the "' + key + '" layout');
    });

    const pageAttrs = ['setup-round.html', 'scorer.html'].map(file => new JSDOM(read(file)).window.document);
    pageAttrs.forEach(page => {
        check(page.querySelectorAll('.score-entry [data-screen-display="scoring"]').length > 0,
            'display settings are attached to real elements in ' + (page.querySelector('#dual-score-panel') ? 'setup-round.html' : 'scorer.html'));
        check(page.querySelectorAll('.score-entry [data-entry-block]').length === 3,
            'all score-entry screens expose the three reorderable blocks');
    });
    check(!/data-entry-view|data-entry-hide|st-scoring-v[2-5]/.test(read('css/style.css')),
        'legacy score-entry variant selectors are removed from CSS');

    // ── 1.191.0: принудительный раздельный счёт на телефоне ────────────────
    // settings/scoring_display.mobileSplit = auto | split | stacked.
    check(JSON.stringify(win.PESTOVO_SCORE_MOBILE_SPLIT_MODES) === JSON.stringify(['auto', 'split', 'stacked']),
        'mobile split modes are declared for the admin panel');
    check(win.normalizePestovoDisplaySettings('scoring', {}).mobileSplit === 'auto',
        'mobile split defaults to auto — the phone keeps stacking the two scores');
    check(win.normalizePestovoDisplaySettings('scoring', { mobileSplit: 'split' }).mobileSplit === 'split',
        'a forced split mode survives normalization');
    check(win.normalizePestovoDisplaySettings('scoring', { mobileSplit: 'sideways' }).mobileSplit === 'auto',
        'unknown mobile split values fall back to auto instead of breaking the screen');
    win.renderPestovoDisplayAdmin('scoring', true);
    check(doc.querySelectorAll('#score-entry-display-mobile-split .score-split-btn').length === 3,
        'admin renders three mobile split options');
    check(doc.querySelector('#score-entry-display-mobile-split .score-split-btn[aria-pressed="true"]').getAttribute('data-score-mobile-split') === 'auto',
        'auto is pressed by default');
    win.setPestovoScoreMobileSplit('scoring', 'split');
    check(doc.querySelector('#score-entry-display-mobile-split .is-active').getAttribute('data-score-mobile-split') === 'split',
        'choosing a mode updates the admin draft');
    win.setPestovoScoreMobileSplit('scoring', 'diagonal');
    check(doc.querySelector('#score-entry-display-mobile-split .is-active').getAttribute('data-score-mobile-split') === 'split',
        'unknown modes are rejected by the picker');
    win.setPestovoDisplaySettings('scoring', {
        layout: 'classic', accent: 'gold', scoreSize: 'normal', mobileSplit: 'split',
        order: ['info', 'holes', 'input'], visible: {}
    });
    check(doc.querySelectorAll('.score-entry:not([data-entry-preview])').length > 0 &&
        Array.from(doc.querySelectorAll('.score-entry:not([data-entry-preview])'))
            .every(root => root.getAttribute('data-entry-mobile-split') === 'split'),
        'the forced split mode lands on every live score-entry screen');
    win.savePestovoDisplaySettings('scoring');
    await new Promise(resolve => setTimeout(resolve, 0));
    const splitSave = writes.filter(item => item.path === 'settings/scoring_display').pop();
    check(!!splitSave && splitSave.value.mobileSplit === 'split',
        'the mobile split mode is saved with the shared score-entry settings');
    check(!!splitSave && splitSave.value.accent === 'emerald' && splitSave.value.scoreSize === 'large',
        'saving one more option never drops the other score-entry settings');
    // css/pr164.css — неизменяемый снимок исторического дизайна (его побайтово
    // проверяет tools/test-pr164-style.js), новые правила живут в адаптере.
    const adapter = read('css/pr164-adapter.css');
    check(/\.score-entry\[data-entry-mobile-split="split"\]/.test(adapter) &&
        /\.score-entry\[data-entry-mobile-split="stacked"\]/.test(adapter),
        'CSS ships forced split and forced stacked modes');
    check(/\.score-split-btn\b/.test(read('css/style.css')), 'CSS ships the admin split-mode buttons');
    check(read('admin.html').includes('id="score-entry-display-mobile-split"'),
        'admin.html exposes the mobile split selector on the score-entry tab');
    console.log('PASS: flexible score-entry settings — ' + passed.length + ' checks');
    app.window.close();
})().catch(error => { console.error(error); process.exit(1); });
