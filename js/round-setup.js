// ═════════════════════════════════════════════════════════════════
// ЕДИНЫЙ БЛОК «СОЗДАНИЕ РАУНДА» (v1.69.0)
// ─────────────────────────────────────────────────────────────────
// Вместо двух вкладок «Одиночный раунд» / «Групповой раунд» — одна
// форма: параметры (время, лунки, формат) + список игроков. Игроков
// добавляет кнопка «Добавить игрока» (1–6 человек).
//
// v1.126.0: создание раунда тоже одно — pestovoCreateRound() в js/live.js.
// Режим выводится из состава формы, а не выбирается вручную:
//   • 1 игрок    → mode='solo'  (ввод счёта без маркера);
//   • 2+ игроков → mode='group' (двойной ввод, маркеры по кругу).
// Экран ввода счёта после старта тоже один (setup-round.html).
//
// Один аккордеон для всех. Совместимость сохранённых настроек — getRoundSetupView().
var SETUP_MAX_PLAYERS = 6;
var setupPlayerOrder = [1];  // индексы карточек игроков, в порядке формы
var setupPlayerSeq = 1;      // счётчик следующего индекса
var setupWizardStep = 1;     // текущий шаг (вариант «По шагам»)

function setupVariant() {
    return (typeof getRoundSetupView === 'function') ? getRoundSetupView() : '1';
}

// Варианты с аккордеоном (остальные — всё видно сразу)
function setupIsAccordion() {
    var v = setupVariant();
    return v === '1' || v === '5';
}

// Индексы игроков в порядке, в котором они стоят в форме.
function setupPlayerIndices() {
    return setupPlayerOrder.slice();
}

// Имя и фамилия — два поля («Имя» = pl-name-N, «Фамилия» = pl-last-N).
// Полное ФИО собирается из них: им пользуются поиск в RUSGOLF, валидация и
// создание раунда.
function setupGetFullName(idx) {
    var f = document.getElementById('pl-name-' + idx);
    var l = document.getElementById('pl-last-' + idx);
    return ((f ? f.value : '') + ' ' + (l ? l.value : '')).replace(/\s+/g, ' ').trim();
}
// Раскладывает строку «Имя Фамилия» по двум полям (первое слово — имя).
function setupSetFullName(idx, full) {
    var parts = String(full || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
    var f = document.getElementById('pl-name-' + idx);
    var l = document.getElementById('pl-last-' + idx);
    if (f) f.value = parts[0] || '';
    if (l) l.value = parts.slice(1).join(' ');
}
window.setupGetFullName = setupGetFullName;
window.setupSetFullName = setupSetFullName;

// Локальное экранирование: round-setup.js может отработать раньше utils.js
// (или в изолированных тестах без него) — окно АГР не должно падать на escapeHtml.
function setupEsc(value) {
    if (typeof escapeHtml === 'function') return escapeHtml(value);
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
}

function setupIsEn() {
    return typeof currentLang !== 'undefined' && currentLang === 'en';
}

// Данные всех игроков формы (для единого создания раунда).
function getSetupPlayers() {
    var out = [];
    setupPlayerIndices().forEach(function(idx) {
        var g = function(id) { var e = document.getElementById(id); return e ? e.value : ''; };
        out.push({
            idx: idx,
            uid: g('pl-uid-' + idx),
            name: setupGetFullName(idx),
            middleName: g('pl-mid-' + idx),
            gender: g('pl-gender-' + idx) || 'men',
            tee: g('pl-tee-' + idx) || 'bl',
            hcpStr: g('pl-hcp-' + idx)
        });
    });
    return out;
}

// ─────────────────────────── МАРКАП ───────────────────────────

// Карточка игрока (варианты 1, 2, 4, 5).
function setupPlayerCardHtml(idx, opts) {
    opts = opts || {};
    var isEn = false;
    try { isEn = currentLang === 'en'; } catch (e) { isEn = false; }
    var open = !!opts.open;
    var rich = !!opts.rich;
    var you = !!opts.you;

    var cls = 'setup-player-card spc' + (rich ? ' spc-rich' : '') + (open ? ' open' : '');
    var head =
        '<div class="setup-player-head" role="button" tabindex="0" aria-expanded="' + (open ? 'true' : 'false') + '">' +
            '<span class="spc-main">' +
                '<span class="spc-title"><i class="fas fa-user"></i> ' + t('player') + ' #' + idx + (you ? ' <em class="spc-you">(' + t('you') + ')</em>' : '') + '</span>' +
                '<span class="spc-line"><span class="spc-hcp-slot spc-hcp-slot-head"></span><span class="spc-meta" id="spc-meta-' + idx + '"></span></span>' +
            '</span>' +
            (!opts.first
                ? '<button type="button" class="spc-remove" title="' + t('remove_player_btn') + '" aria-label="' + t('remove_player_btn') + '" data-act="removeSetupPlayer" data-arg="' + idx + '"><i class="fas fa-user-minus"></i></button>'
                : '') +
            '<i class="fas fa-chevron-down" aria-hidden="true"></i>' +
        '</div>';

    var refreshBtn =
        '<button type="button" id="pl-hcp-refresh-' + idx + '" class="setup-hcp-refresh setup-hcp-refresh-body hidden" data-act="refreshSetupPlayerHandicap" data-stop="1" data-arg="' + idx + '" title="' + t('refresh_hcp_from_rusgolf') + '" aria-label="' + t('refresh_hcp_from_rusgolf') + '" aria-hidden="true"><i class="fas fa-rotate"></i><span class="setup-hcp-refresh-text">' + (isEn ? 'Update handicap from RGA' : 'Обновить гандикап из АГР') + '</span></button>';
    var body =
        '<div class="form-row">' +
            '<div class="form-group" style="flex:1 1 140px;position:relative;"><label>' + t('first_name') + '</label>' +
                '<input type="text" id="pl-name-' + idx + '" class="form-input" autocomplete="off" placeholder="' + (isEn ? 'John' : 'Имя') + '">' +
                '<input type="hidden" id="pl-uid-' + idx + '" value="">' +
                '<input type="hidden" id="pl-mid-' + idx + '" value="">' +
            '</div>' +
            '<div class="form-group" style="flex:1 1 140px;"><label>' + t('last_name') + '</label><input type="text" id="pl-last-' + idx + '" class="form-input" placeholder="' + (isEn ? 'Doe' : 'Фамилия') + '"></div>' +
        '</div>' +
        '<div class="spc-hcp-slot spc-hcp-slot-body">' + refreshBtn + '</div>' +
        '<div class="form-row">' +
            '<div class="form-group" style="flex:1 1 80px;"><label>' + t('gender_label') + '</label><select id="pl-gender-' + idx + '" class="form-input" data-act="onPlayerGenderOrTeeChange" data-arg="' + idx + '"><option value="men">' + t('men') + '</option><option value="women">' + t('women') + '</option></select></div>' +
            '<div class="form-group" style="flex:1 1 80px;"><label>' + t('tee_select') + '</label><select id="pl-tee-' + idx + '" class="form-input" data-act="calcPlayerFieldHcp" data-arg="' + idx + '"><option value="bk">' + t('tee_opt_bk') + '</option><option value="bl" selected>' + t('tee_opt_bl') + '</option><option value="wh">' + t('tee_opt_wh') + '</option><option value="rd">' + t('tee_opt_rd') + '</option></select></div>' +
        '</div>' +
        '<div class="form-row">' +
            '<div class="form-group" style="flex:1 1 90px;"><label class="setup-hcp-label"><span>' + t('exact_hcp') + '</span></label><input type="text" inputmode="decimal" id="pl-hcp-' + idx + '" class="form-input" placeholder="+2.4 / 12.4" data-act="calcPlayerFieldHcp" data-arg="' + idx + '"></div>' +
            '<div class="form-group" style="flex:1 1 90px;"><label>' + t('field_auto') + '</label><input type="text" id="pl-field-' + idx + '" class="form-input" readonly placeholder="—"></div>' +
        '</div>';

    // Статус поиска АГР — прямой ребёнок карточки (между шапкой и .spc-fields):
    // виден и у раскрытой, и у свёрнутой карточки, в отличие от тоста у верхнего
    // края экрана, который на телефоне уходит за пределы видимости.
    var status = '<div class="spc-hcp-status hidden" id="pl-hcp-status-' + idx + '" aria-live="polite"></div>';
    return '<div class="' + cls + '" data-pidx="' + idx + '">' + head + status + '<div class="spc-fields">' + body + '</div></div>';
}

// ──────────────────────── РЕНДЕР СЛОТОВ ────────────────────────

// Автозаполнение из списка зарегистрированных (как в прежней вкладке группы).
function setupPlayerOnSelect(idx) {
    return function(matchedUser) {
        var nEl = document.getElementById('pl-name-' + idx);
        var uEl = document.getElementById('pl-uid-' + idx);
        var midEl = document.getElementById('pl-mid-' + idx);
        var gEl = document.getElementById('pl-gender-' + idx);
        var tEl = document.getElementById('pl-tee-' + idx);
        var hEl = document.getElementById('pl-hcp-' + idx);

        var parts = (typeof resolvePlayerNameParts === 'function')
            ? resolvePlayerNameParts(matchedUser)
            : matchedUser;
        if (nEl) nEl.value = parts.firstName || '';
        var lEl = document.getElementById('pl-last-' + idx);
        if (lEl) lEl.value = parts.lastName || '';
        if (uEl) uEl.value = matchedUser.uid;
        if (midEl) midEl.value = parts.middleName || '';
        if (gEl) gEl.value = matchedUser.gender;
        if (tEl) {
            if (matchedUser.defaultTee) tEl.value = matchedUser.defaultTee;
            else if (matchedUser.gender === 'women') tEl.value = 'rd';
            else tEl.value = 'bl';
        }
        if (hEl) hEl.value = fmtExactHcp(matchedUser.handicap);
        if (typeof calcPlayerFieldHcp === 'function') calcPlayerFieldHcp(idx);
        if (typeof markSetupPlayerMeta === 'function') markSetupPlayerMeta(idx);
        var selectedCard = nEl && nEl.closest('.setup-player-card');
        if (selectedCard && setupIsAccordion()) {
            selectedCard.classList.remove('open');
            var selectedHead = selectedCard.querySelector('.setup-player-head');
            if (selectedHead) selectedHead.setAttribute('aria-expanded', 'false');
        }
        if (typeof toast === 'function') toast('👤 ' + (currentLang === 'en' ? 'Selected player: ' : 'Выбран игрок: ') + matchedUser.name + ' (' + fmtExactHcp(matchedUser.handicap) + ' HCP)', 'info');
    };
}

function setupPlayerOnClear(idx) {
    return function() {
        var uEl = document.getElementById('pl-uid-' + idx);
        var hEl = document.getElementById('pl-hcp-' + idx);
        var fEl = document.getElementById('pl-field-' + idx);
        if (uEl) uEl.value = '';
        if (hEl) hEl.value = '';
        if (fEl) fEl.value = '';
        if (typeof markSetupPlayerMeta === 'function') markSetupPlayerMeta(idx);
    };
}

// Черновик формы после ухода на сайт АГР (см. saveSetupFormState). Читаем из
// sessionStorage один раз и применяем на первом же рендере слотов: раньше
// восстановление шло по setTimeout(500мс) и проигрывало гонку асинхронной
// перерисовке после загрузки usersPublic на медленной мобильной сети.
var setupDraftLoaded = false;
var setupPendingDraft = null;
function setupTakePendingDraft() {
    if (setupDraftLoaded) return setupPendingDraft;
    setupDraftLoaded = true;
    try {
        var raw = sessionStorage.getItem('pestovo_setup_draft');
        if (!raw) return null;
        sessionStorage.removeItem('pestovo_setup_draft');
        var state = JSON.parse(raw);
        if (!state || !state.players || !state.players.length) return null;
        if (!state.savedAt || Date.now() - state.savedAt > 30 * 60 * 1000) return null;
        setupPendingDraft = state;
    } catch (e) {
        setupPendingDraft = null;
        console.warn('[setup] restore draft failed', e);
    }
    return setupPendingDraft;
}

// Перерисовка карточек игроков.
// preserve=true — сохранить уже введённые значения (смена языка, добавление
// и удаление игроков) — пользователь ничего не теряет.
function renderSetupPlayers(preserve) {
    var el = document.getElementById('player-slots');
    if (!el) return;

    var draft = setupTakePendingDraft();
    if (draft) {
        var order = [];
        var byIdx = {};
        draft.players.forEach(function (p) {
            var n = parseInt(p && p.idx, 10);
            if (!isFinite(n) || n <= 0 || byIdx[n] || order.length >= SETUP_MAX_PLAYERS) return;
            byIdx[n] = true;
            order.push(n);
        });
        if (order.length) {
            setupPlayerOrder = order;
            setupPlayerSeq = Math.max(setupPlayerSeq, Math.max.apply(null, order));
        }
    }

    var saved = {};
    if (preserve) {
        setupPlayerIndices().forEach(function(idx) {
            var card = el.querySelector('[data-pidx="' + idx + '"]');
            var g = function(id) { var e = document.getElementById(id); return e ? e.value : ''; };
            saved[idx] = {
                hasCard: !!card,
                uid: g('pl-uid-' + idx),
                name: g('pl-name-' + idx),
                last: g('pl-last-' + idx),
                mid: g('pl-mid-' + idx),
                gender: g('pl-gender-' + idx),
                tee: g('pl-tee-' + idx),
                hcp: g('pl-hcp-' + idx),
                open: card ? card.classList.contains('open') : null
            };
        });
    }

    var isYou = !!(typeof currentUser !== 'undefined' && currentUser);
    var html = '';
    setupPlayerIndices().forEach(function(idx, pos) {
        var s = saved[idx] || {};
        var open = (s.open !== null && s.open !== undefined) ? s.open : (pos === 0);
        html += setupPlayerCardHtml(idx, { open: open, first: pos === 0, you: pos === 0 && isYou, name: ((s.name || '') + ' ' + (s.last || '')).trim() });
    });
    el.innerHTML = html;
    setupWatchCardState();
    setupPlaceAllRefreshBtns();

    // Поиск/автозаполнение зарегистрированных игроков по имени
    setupPlayerIndices().forEach(function(idx) {
        var nEl = document.getElementById('pl-name-' + idx);
        if (nEl && typeof initPlayerSearchAutofill === 'function') {
            initPlayerSearchAutofill({
                searchInputId: 'pl-name-' + idx,
                onSelect: setupPlayerOnSelect(idx),
                onClear: setupPlayerOnClear(idx)
            });
        }
    });

    // Восстановление введённых значений
    if (preserve) {
        setupPlayerIndices().forEach(function(idx) {
            var s = saved[idx];
            if (!s) return;
            var g = function(id) { return document.getElementById(id); };
            if (g('pl-uid-' + idx)) g('pl-uid-' + idx).value = s.uid || '';
            if (g('pl-name-' + idx)) g('pl-name-' + idx).value = s.name || '';
            if (g('pl-last-' + idx)) g('pl-last-' + idx).value = s.last || '';
            if (g('pl-mid-' + idx)) g('pl-mid-' + idx).value = s.mid || '';
            if (s.gender && g('pl-gender-' + idx)) g('pl-gender-' + idx).value = s.gender;
            if (s.tee && g('pl-tee-' + idx)) g('pl-tee-' + idx).value = s.tee;
            if (g('pl-hcp-' + idx)) g('pl-hcp-' + idx).value = s.hcp || '';
        });
    }

    // Дефолты от текущего пользователя (первая карточка = создатель)
    applyUnifiedUserDefaults();

    // Черновик из АГР важнее автодефолтов профиля: возвращаем введённые ФИО,
    // uid, ти, гандикапы и раскрытую карточку.
    if (draft) {
        draft.players.forEach(function (p) {
            var idx = parseInt(p.idx, 10);
            if (setupPlayerOrder.indexOf(idx) === -1) return;
            var g = function(id) { return document.getElementById(id); };
            if (g('pl-uid-' + idx)) g('pl-uid-' + idx).value = p.uid || '';
            if (g('pl-name-' + idx)) g('pl-name-' + idx).value = p.name || '';
            if (g('pl-last-' + idx)) g('pl-last-' + idx).value = p.last || '';
            if (g('pl-mid-' + idx)) g('pl-mid-' + idx).value = p.mid || '';
            if (p.gender && g('pl-gender-' + idx)) g('pl-gender-' + idx).value = p.gender;
            if (p.tee && g('pl-tee-' + idx)) g('pl-tee-' + idx).value = p.tee;
            if (g('pl-hcp-' + idx)) g('pl-hcp-' + idx).value = p.hcp || '';
            var card = el.querySelector('[data-pidx="' + idx + '"]');
            if (card && setupIsAccordion()) {
                var open = p.open !== undefined ? !!p.open : setupPlayerOrder.length === 1;
                card.classList.toggle('open', open);
                var h = card.querySelector('.setup-player-head');
                if (h) h.setAttribute('aria-expanded', open ? 'true' : 'false');
            }
        });
        // Если первая карточка в черновике — не сам вошедший игрок, не оставляем
        // его uid из applyUnifiedUserDefaults(): markSetupPlayerMeta ниже
        // проставит uid обратно только при совпадении ФИО с профилем.
        try {
            var firstUid = document.getElementById('pl-uid-' + setupPlayerOrder[0]);
            if (firstUid && typeof setupIsOwnRow === 'function' && !setupIsOwnRow(setupPlayerOrder[0])) firstUid.value = draft.players[0].uid || '';
        } catch (e) { console.warn('[silent]', e); }
        var st = draft.settings || {};
        var rangeEl = document.getElementById('grp-range');
        if (st.range && rangeEl) {
            rangeEl.value = st.range;
            var holeEl = document.getElementById('grp-hole');
            if (holeEl && typeof buildStartHoleOptions === 'function') buildStartHoleOptions(holeEl, rangeEl.value);
        }
        if (st.hole && document.getElementById('grp-hole')) document.getElementById('grp-hole').value = st.hole;
        if (st.format && document.getElementById('grp-format')) document.getElementById('grp-format').value = st.format;
        if (st.time && document.getElementById('grp-time')) document.getElementById('grp-time').value = st.time;
        setupPlaceAllRefreshBtns();
        setTimeout(function () {
            if (typeof toast === 'function') {
                toast(setupIsEn() ? 'Form restored after AGR search' : 'Данные формы восстановлены', 'info');
            }
        }, 0);
    }

    // Метаданные: аватары, цвет ТИ, полевой гандикап
    setupPlayerIndices().forEach(function(idx) {
        markSetupPlayerMeta(idx);
        if (typeof calcPlayerFieldHcp === 'function') calcPlayerFieldHcp(idx);
    });

    el.querySelectorAll('.form-group').forEach(function (group) {
        var label = group.querySelector('label');
        var input = group.querySelector('input:not([type="hidden"]), select');
        if (label && input && input.id) label.setAttribute('for', input.id);
    });
    bindSetupSlotsMeta();
    if (typeof bindPlayerSlotsAccordion === 'function') bindPlayerSlotsAccordion();
    updateUnifiedChrome();

    // Мобильный степпер «Параметры → Игроки → Старт» (кроме мастера)
    try { if (typeof ensurePlayerWizardSteps === 'function') ensurePlayerWizardSteps(setupPlayerOrder.length); } catch (e) { console.warn('[silent]', e); }
    // applyUnifiedStep() в не-мастерских вариантах раскрывает все секции
    // и прячет мастер-бар — важно при живой смене вида админом.
    applyUnifiedStep();
    try { if (typeof updateGroupTimingPreview === 'function') updateGroupTimingPreview(); } catch (e) { console.warn('[silent]', e); }
}

// ──────────────── ДОБАВЛЕНИЕ / УДАЛЕНИЕ ИГРОКОВ ────────────────

function addSetupPlayer() {
    if (setupPlayerOrder.length >= SETUP_MAX_PLAYERS) {
        if (typeof toast === 'function') toast(t('max_players_msg'), 'warn');
        return;
    }
    setupPlayerSeq += 1;
    setupPlayerOrder.push(setupPlayerSeq);
    renderSetupPlayers(true);

    var last = setupPlayerOrder[setupPlayerOrder.length - 1];
    // В аккордеоне раскрываем новую карточку, остальные сворачиваем
    if (setupIsAccordion()) {
        var cards = document.querySelectorAll('#player-slots .setup-player-card');
        for (var i = 0; i < cards.length; i++) {
            var open = parseInt(cards[i].getAttribute('data-pidx'), 10) === last;
            cards[i].classList.toggle('open', open);
            var h = cards[i].querySelector('.setup-player-head');
            if (h) h.setAttribute('aria-expanded', open ? 'true' : 'false');
        }
    }
    var inp = document.getElementById('pl-name-' + last);
    if (inp) {
        try { inp.focus(); } catch (e) { /* игнорируем */ }
        try { inp.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) { /* игнорируем */ }
    }
    // Мастер: новый игрок виден на шаге 2

    if (typeof vib === 'function') vib(15);
}

function removeSetupPlayer(idx) {
    idx = parseInt(idx, 10);
    if (setupPlayerOrder.length <= 1) {
        if (typeof toast === 'function') toast(t('min_players_msg'), 'warn');
        return;
    }
    setupPlayerOrder = setupPlayerOrder.filter(function(x) { return x !== idx; });
    renderSetupPlayers(true);
    if (typeof vib === 'function') vib(15);
}

// ──────────────── МЕТА: АВАТАР И ЦВЕТ ТИ ────────────────

// Кнопка «Обновить гандикап из АГР» живёт в одном месте, но её положение
// зависит от состояния карточки: свёрнута — под именем в шапке, раскрыта —
// под полями имени и фамилии.
function setupPlaceRefreshBtn(idx) {
    var btn = document.getElementById('pl-hcp-refresh-' + idx);
    var card = document.querySelector('#player-slots [data-pidx="' + idx + '"]');
    if (!btn || !card) return;
    var slot = card.querySelector(card.classList.contains('open') ? '.spc-hcp-slot-body' : '.spc-hcp-slot-head');
    if (slot && btn.parentNode !== slot) slot.appendChild(btn);
}
function setupPlaceAllRefreshBtns() {
    var cards = document.querySelectorAll('#player-slots [data-pidx]');
    for (var i = 0; i < cards.length; i++) setupPlaceRefreshBtn(cards[i].getAttribute('data-pidx'));
}
var setupSlotsObserver = null;
function setupWatchCardState() {
    var el = document.getElementById('player-slots');
    if (!el || setupSlotsObserver || typeof MutationObserver !== 'function') return;
    setupSlotsObserver = new MutationObserver(function (records) {
        records.forEach(function (rec) {
            var card = rec.target && rec.target.closest ? rec.target.closest('[data-pidx]') : null;
            if (card) setupPlaceRefreshBtn(card.getAttribute('data-pidx'));
        });
    });
    setupSlotsObserver.observe(el, { subtree: true, attributes: true, attributeFilter: ['class'] });
}

function markSetupPlayerMeta(idx) {
    var el = document.getElementById('player-slots');
    if (!el) return;
    var card = el.querySelector('[data-pidx="' + idx + '"]');
    if (!card) return;
    var nEl = document.getElementById('pl-name-' + idx);
    var tEl = document.getElementById('pl-tee-' + idx);
    var name = setupGetFullName(idx);
    var tee = tEl ? tEl.value : 'bl';

    var title = card.querySelector('.spc-title');
    if (title && name) title.textContent = name;
    var meta = document.getElementById('spc-meta-' + idx);
    if (meta) {
        var hEl = document.getElementById('pl-hcp-' + idx);
        var fEl = document.getElementById('pl-field-' + idx);
        var parts = [];
        if (tee && typeof t === 'function') parts.push(t('tee_' + tee));
        if (hEl && hEl.value) parts.push('HCP ' + hEl.value);
        if (hEl && hEl.value && typeof fmtFieldHcp === 'function' && fEl && fEl.value) parts.push(fEl.value + ' ' + (currentLang === 'en' ? 'field' : 'поля'));
        meta.textContent = parts.join(' · ');
    }

    ['bk', 'bl', 'wh', 'rd'].forEach(function(x) { card.classList.remove('spc-tee-' + x); });
    card.classList.add('spc-tee-' + tee);
    syncSetupHcpRefreshButton(idx);
}

var setupHcpRefreshRunning = {};
// Найденные в RUSGOLF строки по карточкам формы — для окна выбора игрока.
var setupHcpCandidates = {};
// Общий дедлайн поиска в RUSGOLF: кнопка не может «висеть» дольше этого срока.
var SETUP_HCP_LOOKUP_DEADLINE_MS = 18000;
// Общий бюджет внутри клиента АГР (параллельные каналы + перебор ФИО).
var SETUP_HCP_SEARCH_BUDGET_MS = 15000;
// Прокси поиска АГР задаёт администратор (settings/rusgolf/proxy). Страница
// раунда тоже должна её использовать: иначе поиск идёт только через публичные
// прокси и часто недоступен.
function setupLoadRgProxy() {
    try {
        if (typeof db === 'undefined' || !db || typeof db.ref !== 'function') return;
        db.ref('settings/rusgolf/proxy').once('value').then(function (sn) {
            var v = sn && typeof sn.val === 'function' ? sn.val() : null;
            if (!v) return;
            try { localStorage.setItem('pestovo_rg_proxy', String(v)); } catch (e) { console.warn('[silent]', e); }
        }).catch(function (e) { console.warn('[silent]', e); });
    } catch (e) { console.warn('[silent]', e); }
}
function setupHcpNameValue(idx) {
    return setupGetFullName(idx);
}
// Строка принадлежит текущему пользователю: выбран из подсказок (uid совпадает)
// либо введено его собственное ФИО вручную — тогда uid проставляется сразу.
function setupIsOwnRow(idx) {
    var user = typeof currentUser !== 'undefined' && currentUser ? currentUser : null;
    var myUid = user ? String(user.uid || '') : '';
    var uidEl = document.getElementById('pl-uid-' + idx);
    if (!myUid || !uidEl) return false;
    var profile = typeof currentUserData !== 'undefined' && currentUserData ? currentUserData : null;
    if (!profile) return false;
    var ownFio = [profile.lastName, profile.firstName, profile.middleName].filter(Boolean).join(' ');
    // A uid can remain in the hidden field after the user edits a selected
    // player's name. Never treat that row as the signed-in user unless its
    // current name still matches the profile; otherwise a lookup for someone
    // else could overwrite the account's handicap.
    if (setupHcpNameTokensCount(setupHcpNameValue(idx)) < 2 || !setupRusgolfNameMatches(setupHcpNameValue(idx), { fio: ownFio })) return false;
    if (uidEl.value && uidEl.value !== myUid) return false;
    if (uidEl.value !== myUid) uidEl.value = myUid;
    return true;
}
function setupHcpNameTokensCount(value) {
    return String(value || '').trim().split(/\s+/).filter(Boolean).length;
}
function setupParseHcpInput(value) {
    var cleaned = String(value || '').replace(/\u00a0/g, '').replace(/\s+/g, '').replace(',', '.');
    if (!cleaned || cleaned === '-' || cleaned === '—') return null;
    var num = cleaned.charAt(0) === '+' ? -Math.abs(parseFloat(cleaned.substring(1))) : parseFloat(cleaned);
    return isFinite(num) ? num : null;
}
// Кнопка «RUSGOLF»: видна сразу после ввода имени и фамилии (2+ слова) —
// у любой карточки формы. Поиск идёт по ФИО, как в админ-панели
// («RUSGOLF» → «Найти»), карточка № не требуется.
function syncSetupHcpRefreshButton(idx) {
    var button = document.getElementById('pl-hcp-refresh-' + idx);
    if (!button) return;
    setupPlaceRefreshBtn(idx);
    var running = !!setupHcpRefreshRunning[idx];
    // Строка с ФИО самого игрока по-прежнему привязывается к его аккаунту
    // (uid заполняется сразу) — от этого зависит запись гандикапа в профиль.
    try { setupIsOwnRow(idx); } catch (e) { console.warn('[silent]', e); }
    var visible = running || setupHcpNameTokensCount(setupHcpNameValue(idx)) >= 2;
    button.classList.toggle('hidden', !visible);
    button.disabled = running;
    button.setAttribute('aria-hidden', visible ? 'false' : 'true');
    button.setAttribute('aria-busy', running ? 'true' : 'false');
    button.classList.toggle('is-loading', running);
    var btnTitle = running
        ? (setupIsEn() ? 'Searching RUSGOLF…' : 'Поиск в RUSGOLF…')
        : (typeof t === 'function' ? t('refresh_hcp_from_rusgolf') : 'Обновить гандикап из АГР');
    button.setAttribute('title', btnTitle);
    button.setAttribute('aria-label', btnTitle);
    var label = button.querySelector('.setup-hcp-refresh-text');
    if (label) label.textContent = running ? (setupIsEn() ? 'Searching…' : 'Поиск…') : (setupIsEn() ? 'Update handicap from RGA' : 'Обновить гандикап из АГР');
}

// Статус поиска прямо в карточке игрока: на телефоне короткий тост вверху
// страницы легко пропустить (карточки 2–4 ниже экрана), а здесь сообщение
// остаётся на месте, пока игрок не изменил ФИО. Ссылок на сайт АГР нет:
// переход на hcp.rusgolf.ru — это то поведение, которое просили убрать.
function setSetupHcpStatus(idx, kind, message) {
    var el = document.getElementById('pl-hcp-status-' + idx);
    if (!el) return;
    if (!kind) {
        el.className = 'spc-hcp-status hidden';
        el.innerHTML = '';
        return;
    }
    var icon = kind === 'loading' ? 'fa-spinner fa-spin'
        : kind === 'success' ? 'fa-circle-check'
        : kind === 'error' ? 'fa-triangle-exclamation' : 'fa-circle-info';
    // На телефоне кнопка обновления бывает свёрнута в шапку карточки, поэтому
    // рядом с сообщением об ошибке — свой тап «Повторить»: не нужно искать,
    // куда нажать второй раз.
    var retry = (kind === 'warn' || kind === 'error')
        ? '<button type="button" class="spc-hcp-status-retry" data-act="refreshSetupPlayerHandicap" data-stop="1" data-arg="' + idx + '">' +
            '<i class="fas fa-rotate-right" aria-hidden="true"></i>' +
            '<span>' + (setupIsEn() ? 'Try again' : 'Повторить') + '</span></button>'
        : '';
    var html = '<i class="fas ' + icon + '" aria-hidden="true"></i>' +
        '<span class="spc-hcp-status-msg">' + setupEsc(message || '') + '</span>' + retry;
    el.className = 'spc-hcp-status is-' + kind;
    el.innerHTML = html;
}

// Скрываем подсказки автозаполнения и убираем фокус с поля имени: на телефоне
// открытая клавиатура и выпадающий список перекрывают карточку и результат поиска.
function setupCloseSlotAutocompletes() {
    try {
        var active = document.activeElement;
        if (active && active.closest && active.closest('#player-slots') && typeof active.blur === 'function') active.blur();
        var lists = document.querySelectorAll('#player-slots .autocomplete-suggestions');
        for (var i = 0; i < lists.length; i++) {
            lists[i].style.display = 'none';
            lists[i].classList.add('hidden');
        }
    } catch (e) { console.warn('[silent]', e); }
}

// Серверная функция rusgolfSearch требует Firebase-сессию (анонимная тоже
// подходит — см. functions/index.js). На телефоне игрок часто открывает форму
// без входа в аккаунт: без анонимной сессии вызов функции сразу отклонялся,
// оставались только нестабильные публичные CORS-прокси. Подписываем анонимно
// по требованию; если Anonymous Auth выключен — просто идём дальше на прокси.
var setupAnonAuthPromise = null;
/**
 * Ждать анонимный вход перед поиском НЕ нужно: это была чистая задержка на
 * телефоне (до 5 секунд), пока кнопка показывала «Идём поиск…». Вход стартует
 * параллельно поиску — серверный канал прочитает токен, когда он появится, а
 * прямой канал и прокси от сессии не зависят вовсе.
 */
function setupEnsureLookupAuth() {
    try {
        if (typeof currentUser !== 'undefined' && currentUser && currentUser.uid) return Promise.resolve();
        if (typeof auth === 'undefined' || !auth || typeof auth.signInAnonymously !== 'function') return Promise.resolve();
        if (auth.currentUser && auth.currentUser.uid) return Promise.resolve();
        if (!setupAnonAuthPromise) {
            setupAnonAuthPromise = Promise.resolve()
                .then(function () { return auth.signInAnonymously(); })
                .catch(function (err) { console.warn('[setup hcp] anonymous auth unavailable', err); });
        }
        return Promise.resolve();
    } catch (e) {
        return Promise.resolve();
    }
}

// ── Сохранённые базы всех клубов ──────────────────────────────────────────
// Страница грузит только базу Пестово (js/agr-registry.js). Базы остальных
// клубов («Агаларов» и т.п.) собираются в админке и живут снимком в Realtime
// Database; кнопка «Обновить гандикап из АГР» их не видела — игрок из чужого
// клуба, уже сохранённого в базе, получал «не найден». Подтягиваем все
// известные базы клубов из RTDB (js/club-store.js) при открытии страницы
// и дожидаемся их перед поиском.
var setupClubBasesPromise = null;
// Общая верхняя планка ожидания гидратации на кнопке: на медленной сети
// поиск не должен падать «не успел» из-за чужой базы.
var SETUP_CLUB_BASES_WAIT_MS = 2500;

function setupEnsureClubBases() {
    if (setupClubBasesPromise) return setupClubBasesPromise;
    // Страховка от сетевого ступора целиком (loadFile без таймаута):
    // не позже SETUP_CLUB_BASES_WAIT_MS поиск продолжает с тем, что есть.
    setupClubBasesPromise = new Promise(function (resolve) {
        var done = false;
        var finish = function (value) { if (!done) { done = true; resolve(value); } };
        var store = (typeof window !== 'undefined') ? window.ClubBaseStore : null;
        if (!store) { finish(false); return; }
        var timer = (typeof setTimeout === 'function')
            ? setTimeout(function () { finish(true); }, SETUP_CLUB_BASES_WAIT_MS)
            : null;
        var mainKey = store.MAIN_KEY || 'pestovo';
        var local = {};
        try {
            local = JSON.parse((window.localStorage && window.localStorage.getItem('pestovo_rg_clubs')) || '{}') || {};
        } catch (e) { local = {}; }
        var indexP = (typeof store.readClubsIndex === 'function') ? store.readClubsIndex() : Promise.resolve({});
        indexP.then(function (index) {
            index = index || {};
            var keys = {};
            Object.keys(local).forEach(function (k) { keys[k] = true; });
            Object.keys(index).forEach(function (k) { keys[k] = true; });
            keys[mainKey] = true;
            var jobs = Object.keys(keys).map(function (key) {
                if (key === mainKey) {
                    // Файл основной базы страница уже загрузила — сверяем с RTDB.
                    return store.sync(key).catch(function () { return null; });
                }
                var file = (local[key] && local[key].file) || (index[key] && index[key].file) || ('js/clubs/' + key + '.js');
                return store.loadFile(file).catch(function () { return false; })
                    .then(function () { return store.sync(key).catch(function () { return null; }); });
            });
            return Promise.all(jobs);
        }).then(function () {
            if (timer) clearTimeout(timer);
            finish(true);
        }, function (err) {
            if (timer) clearTimeout(timer);
            console.warn('[setup] базы клубов не загружены', err);
            finish(false);
        });
    });
    return setupClubBasesPromise;
}

function setupNormalizeHcpName(value) {
    return String(value || '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/gi, ' ').replace(/\s+/g, ' ').trim();
}

// Сравнение ФИО — общие правила (js/rusgolf-client.js), те же, что в админке:
// порядок «Имя Фамилия» / «Фамилия Имя Отчество» не важен, формы имён
// (Наташа = Наталья) учитываются, если администратор включил их в админке.
// Fallback ниже работает, даже если js/rusgolf-client.js не загрузился.
function setupRusgolfNameMatches(query, remote) {
    if (window.PestovoRusgolf && typeof window.PestovoRusgolf.namesMatch === 'function') {
        return window.PestovoRusgolf.namesMatch(query, remote);
    }
    var localTokens = setupNormalizeHcpName(query).split(' ').filter(Boolean);
    var remoteTokens = setupNormalizeHcpName(remote && (remote.fio || [remote.lastName, remote.firstName, remote.middleName].filter(Boolean).join(' '))).split(' ').filter(Boolean);
    if (localTokens.length < 2 || remoteTokens.length < 2) return false;
    return localTokens.every(function (token) { return remoteTokens.indexOf(token) !== -1; }) ||
        remoteTokens.slice(0, 2).every(function (token) { return localTokens.indexOf(token) !== -1; });
}

function setupRusgolfRowLabel(row) {
    var name = row.fio || [row.lastName, row.firstName].filter(Boolean).join(' ');
    var parts = [name];
    if (row.number) parts.push(row.number);
    if (row.hcp != null) parts.push('HI ' + fmtExactHcp(row.hcp));
    return parts.join(' · ');
}

function setupHcpNameForLog(idx, row) {
    return (row && row.fio) || setupHcpNameValue(idx);
}

// Заполняет поле гандикапа найденным значением. Свою карточку дополнительно
// сохраняем в профиль (users/<uid>), чужую — только в форму раунда.
// Отчество строки RUSGOLF: поле middleName, а если его нет — третье слово ФИО
// (в АГР порядок «Фамилия Имя Отчество»).
function setupRowMiddleName(row) {
    if (!row) return '';
    if (row.middleName) return String(row.middleName).trim();
    var parts = String(row.fio || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
    return parts.slice(2).join(' ');
}
function applySetupRusgolfRow(idx, row) {
    var hcpEl = document.getElementById('pl-hcp-' + idx);
    var hcp = row ? Number(row.hcp) : NaN;
    if (!isFinite(hcp)) throw new Error(currentLang === 'en' ? 'The RUSGOLF handicap is invalid.' : 'В RUSGOLF указан некорректный гандикап.');
    var prevHcp = hcpEl ? setupParseHcpInput(hcpEl.value) : null;
    var changed = prevHcp == null || Math.abs(prevHcp - hcp) > 0.0001;

    if (hcpEl) hcpEl.value = fmtExactHcp(hcp);
    if (typeof calcPlayerFieldHcp === 'function') calcPlayerFieldHcp(idx);
    if (typeof markSetupPlayerMeta === 'function') markSetupPlayerMeta(idx);

    // Отчество из RUSGOLF заполняем скрыто (поля в форме нет). Записываем
    // всегда: пустое значение стирает отчество предыдущего игрока этой карточки.
    var middleName = setupRowMiddleName(row);
    var midHidden = document.getElementById('pl-mid-' + idx);
    if (midHidden) midHidden.value = middleName;

    var own = setupIsOwnRow(idx);
    var user = typeof currentUser !== 'undefined' && currentUser ? currentUser : null;
    var myUid = user ? String(user.uid || '') : '';
    var logIt = function () {
        if (!changed || typeof pestovoLogHcpChange !== 'function') return Promise.resolve(false);
        return pestovoLogHcpChange({
            playerUid: own ? myUid : '',
            playerName: setupHcpNameForLog(idx, row),
            oldHcp: prevHcp,
            newHcp: hcp,
            source: own ? 'rusgolf-self' : 'rusgolf-form'
        });
    };

    if (!own || typeof db === 'undefined' || !db || !myUid) {
        return logIt().then(function () { return { hcp: hcp, saved: false }; });
    }

    // Запись через общий помощник (js/utils.js): он же кладёт в профиль
    // hcpPrev/hcpPrevAt, чтобы в профиле было видно изменение «было → стало»
    // (v1.196.0). Для ручного обновления из базы hcpAuto не ставим.
    var prevData = (typeof currentUserData !== 'undefined' && currentUserData) ? currentUserData : null;
    var fields = (typeof pestovoHcpUpdateFields === 'function')
        ? pestovoHcpUpdateFields(prevData, hcp, { source: 'rusgolf' })
        : { handicap: hcp, hcpSource: 'rusgolf', hcpUpdatedAt: Date.now() };
    if (row.number) fields.rusgolfNumber = row.number;
    if (row.hcpDate) fields.rusgolfHcpDate = row.hcpDate;
    if (middleName) fields.middleName = middleName;
    if (prevData) Object.keys(fields).forEach(function (key) { prevData[key] = fields[key]; });
    return db.ref('users/' + myUid).update(fields).then(function () {
        // Публичный профиль — best effort: старые записи без usersPublic не блокируют обновление.
        return db.ref('usersPublic/' + myUid).once('value').then(function (snapshot) {
            if (!snapshot || !snapshot.exists || !snapshot.exists()) return null;
            return db.ref('usersPublic/' + myUid).update(fields).catch(function (error) { console.warn('[setup hcp public sync]', error); });
        }).catch(function (error) { console.warn('[setup hcp public sync]', error); });
    }).then(logIt).then(function () { return { hcp: hcp, saved: true }; });
}

// ── Выбор игрока, если в RUSGOLF несколько совпадений (как список в админке) ──
function setupHcpPickerHtml(idx, rows) {
    var isEn = currentLang === 'en';
    var items = rows.map(function (row, i) {
        var details = [];
        if (row.number) details.push(row.number);
        details.push(row.gender === 'women' ? (isEn ? 'Female' : 'Жен.') : (isEn ? 'Male' : 'Муж.'));
        if (row.hcpDate) details.push((isEn ? 'updated ' : 'обновлён ') + row.hcpDate);
        return '<button type="button" class="setup-hcp-choice" title="' + setupEsc(setupRusgolfRowLabel(row)) + '" data-act="pickSetupHcpCandidate" data-arg="' + idx + '" data-arg2="' + i + '">' +
            '<span class="setup-hcp-choice__name">' + setupEsc(row.fio || '') + '</span>' +
            '<span class="setup-hcp-choice__meta">' + setupEsc(details.join(' · ')) + '</span>' +
            '<span class="setup-hcp-choice__hcp">' + setupEsc(row.hcp != null ? fmtExactHcp(row.hcp) : '—') + '</span>' +
            '</button>';
    }).join('');
    return '<div class="setup-hcp-picker" id="setup-hcp-picker" role="dialog" aria-modal="true" data-act="pestovoBackdrop" data-ev="1" data-arg="closeSetupHcpPicker" aria-label="' + (isEn ? 'Choose the player from RUSGOLF' : 'Выберите игрока из RUSGOLF') + '">' +
        '<div class="setup-hcp-picker__card">' +
        '<h3>' + (isEn ? 'Several players found' : 'Найдено несколько игроков') + '</h3>' +
        '<p>' + (isEn ? 'Choose the right one — the handicap will be filled in automatically.' : 'Выберите нужного — гандикап подставится автоматически.') + '</p>' +
        '<div class="setup-hcp-picker__list">' + items + '</div>' +
        '<button type="button" class="btn btn-ol btn-block" data-act="closeSetupHcpPicker">' + (isEn ? 'Cancel' : 'Отмена') + '</button>' +
        '</div></div>';
}

var setupHcpPickerEscBound = false;
function openSetupHcpPicker(idx, rows) {
    if (!rows || !rows.length) return;
    setupCloseSlotAutocompletes();
    closeSetupAgrFallback();
    setupHcpCandidates[idx] = rows;
    closeSetupHcpPicker();
    var host = document.createElement('div');
    host.innerHTML = setupHcpPickerHtml(idx, rows);
    document.body.appendChild(host.firstChild);
    if (!setupHcpPickerEscBound) {
        setupHcpPickerEscBound = true;
        document.addEventListener('keydown', function (event) {
            if (event && event.key === 'Escape') closeSetupHcpPicker();
        });
    }
    var first = document.querySelector('#setup-hcp-picker .setup-hcp-choice');
    if (first && typeof first.focus === 'function') first.focus();
}

function closeSetupHcpPicker() {
    var el = document.getElementById('setup-hcp-picker');
    if (el && el.parentNode) el.parentNode.removeChild(el);
}

function setupNotifyHcpApplied(idx, result) {
    if (!result) return;
    var value = fmtExactHcp(result.hcp);
    setSetupHcpStatus(idx, 'success', result.saved
        ? (setupIsEn() ? 'RUSGOLF handicap saved to profile: ' + value : 'Гандикап из АГР сохранён в профиле: ' + value)
        : (setupIsEn() ? 'RUSGOLF handicap filled in: ' + value : 'Гандикап из АГР подставлен: ' + value));
    if (typeof toast === 'function') {
        toast((result.saved
            ? (setupIsEn() ? '✅ RUSGOLF handicap saved to your profile: ' : '✅ Гандикап из RUSGOLF сохранён в профиле: ')
            : (setupIsEn() ? '✅ RUSGOLF handicap filled in: ' : '✅ Гандикап из RUSGOLF подставлен: ')) + value, 'success');
    }
}

function pickSetupHcpCandidate(idx, index) {
    idx = parseInt(idx, 10);
    index = parseInt(index, 10);
    var rows = setupHcpCandidates[idx] || [];
    var row = rows[index];
    closeSetupHcpPicker();
    if (!row) return;
    if (typeof vib === 'function') vib(15);
    applySetupRusgolfRow(idx, row).then(function (result) {
        setupNotifyHcpApplied(idx, result);
    }).catch(function (error) {
        console.warn('[setup hcp rusgolf]', error);
        var msg = (setupIsEn() ? 'Could not save the RUSGOLF handicap: ' : 'Не удалось сохранить гандикап RUSGOLF: ') + (error && error.message || error);
        setSetupHcpStatus(idx, 'error', msg);
        if (typeof toast === 'function') toast(msg, 'error');
    });
}

// ── Режим запроса к АГР на странице раунда: «IP игрока» ─────────────────
// Главное требование: поиск в базе АГР делает браузер самого игрока, а не
// наш сервер и не сторонние CORS-прокси. Поэтому на setup-round по умолчанию
// включён режим direct (см. js/rusgolf-client.js) — запрос уходит на
// hcp.rusgolf.ru с IP нажавшего кнопку.
// Порядок поиска (js/rusgolf-client.js) от самого надёжного к запасным:
//   1) Cloud Function rusgolfSearch — сервер читает сайт АГР, CORS не мешает;
//   2) свой прокси администратора, если задан;
//   3) прямой запрос из браузера игрока (его IP);
//   4) публичные CORS-посредники.
// Раньше первым шёл прямой запрос: браузер не может прочитать чужой сайт без
// CORS-заголовков, и при недоступной серверной функции (она не деплоилась)
// игрок видел «АГР недоступен», хотя сайт на телефоне открывался нормально.
// Администратор по-прежнему может выбрать режим в админке (settings/rusgolf/mode):
// 'fallback' (по умолчанию), 'direct' (только браузер игрока) или 'proxy'.
var SETUP_AGR_MODE = 'fallback';
var setupAgrModePromise = null;
// Режим, выбранный администратором (settings/rusgolf/mode/localStorage),
// имеет приоритет. Если он ничего не выбирал — «IP игрока».
function setupAgrMode() {
    var client = typeof window !== 'undefined' ? window.PestovoRusgolf : null;
    if (!client) return SETUP_AGR_MODE;
    if (typeof client.hasStoredMode === 'function' && !client.hasStoredMode()) return SETUP_AGR_MODE;
    if (typeof client.getMode === 'function') return client.getMode();
    return SETUP_AGR_MODE;
}
function setupInitAgrMode() {
    var client = typeof window !== 'undefined' ? window.PestovoRusgolf : null;
    if (!client || typeof client.setMode !== 'function') return Promise.resolve(SETUP_AGR_MODE);
    if (setupAgrModePromise) return setupAgrModePromise;
    try { if (typeof client.loadStoredMode === 'function') client.loadStoredMode(window); } catch (e) { console.warn('[silent]', e); }
    setupAgrModePromise = Promise.resolve()
        .then(function () { return client.loadServerMode ? client.loadServerMode(window) : client.getMode(); })
        .then(function () { return setupAgrMode(); })
        .catch(function () { return setupAgrMode(); });
    return setupAgrModePromise;
}

// Тесты и консоль могут переопределить режим на странице раунда.
function setupSetAgrMode(mode) {
    var client = typeof window !== 'undefined' ? window.PestovoRusgolf : null;
    if (client && typeof client.setMode === 'function') return client.setMode(mode, 'stored');
    SETUP_AGR_MODE = mode;
    return mode;
}

function refreshSetupPlayerHandicap(idx) {
    idx = parseInt(idx, 10);
    if (setupHcpRefreshRunning[idx]) return;
    var genderEl = document.getElementById('pl-gender-' + idx);

    // Поиск по имени и фамилии — как в админ-панели (вкладка RUSGOLF).
    var query = setupGetFullName(idx);
    if (query.split(/\s+/).filter(Boolean).length < 2) {
        if (typeof toast === 'function') toast(setupIsEn() ? 'Enter first and last name.' : 'Укажите имя и фамилию.', 'warn');
        return;
    }
    var rusgolf = window.PestovoRusgolf;
    if (!rusgolf || typeof rusgolf.searchByName !== 'function') {
        var noClient = setupIsEn()
            ? 'Automatic handicap lookup is unavailable. Enter the handicap manually.'
            : 'Автопоиск гандикапа недоступен. Введите гандикап вручную.';
        setSetupHcpStatus(idx, 'warn', noClient);
        if (typeof toast === 'function') toast(noClient, 'warn');
        return;
    }

    setupCloseSlotAutocompletes();
    if (typeof vib === 'function') vib(10);
    var expectedGender = genderEl && genderEl.value ? genderEl.value : '';
    // Номер RUSGOLF известен только для своей карточки — служит подсказкой
    // при выборе между несколькими совпадениями.
    var ownNumber = setupIsOwnRow(idx) && typeof currentUserData !== 'undefined' && currentUserData
        ? String(currentUserData.rusgolfNumber || '').replace(/\s+/g, '').toUpperCase() : '';

    // Синхронно блокируем кнопку и показываем состояние: повторный тап во время
    // поиска игнорируется, а игрок сразу видит отклик в самой карточке.
    setupHcpRefreshRunning[idx] = true;
    syncSetupHcpRefreshButton(idx);
    setSetupHcpStatus(idx, 'loading', setupIsEn() ? 'Searching the handicap database…' : 'Идёт поиск в базе АГР…');

    var timer = null;
    var deadline = new Promise(function (resolve, reject) {
        timer = setTimeout(function () {
            var err = new Error(setupIsEn()
                ? 'RUSGOLF did not answer in time. Try again or enter the handicap manually.'
                : 'RUSGOLF не ответил вовремя. Попробуйте ещё раз или введите гандикап вручную.');
            err.code = 'timeout';
            reject(err);
        }, SETUP_HCP_LOOKUP_DEADLINE_MS);
    });
    // Promise.resolve().then(...) страхует от синхронного исключения в клиенте:
    // без него кнопка оставалась заблокированной («Поиск…») до перезагрузки.
    // Режим «IP игрока»: ищем напрямую из браузера, анонимная сессия и
    // серверная функция для этого не нужны. В режимах proxy/fallback —
    // прежний путь с анонимным входом для Cloud Function.
    // Сессия для серверного канала поднимается ФОНОМ: поиск не ждёт входа.
    setupEnsureLookupAuth();
    // Свежая версия скрипта: в PWA страница долго живёт на старых ассетах из
    // кэша Service Worker, и кнопка «Обновить гандикап» работала кодом версии,
    // где канал ещё не был починен. Это безопасно: sw.js обновляется в фоне, а
    // новая версия активируется сразу (skipWaiting + clients.claim).
    try {
        if (typeof navigator !== 'undefined' && navigator.serviceWorker && typeof navigator.serviceWorker.getRegistration === 'function') {
            navigator.serviceWorker.getRegistration()
                .then(function (reg) { return reg && typeof reg.update === 'function' ? reg.update() : null; })
                .catch(function () { /* офлайн — обновимся при следующем запуске */ });
        }
    } catch (e) { console.warn('[silent]', e); }

    // Базы клубов ждём ДО поиска: игрок из сохранённой базы любого клуба
    // находится локальным каналом мгновенно и без сети — но только если база
    // успела загрузиться.
    var lookup = setupEnsureClubBases().then(function () { return setupInitAgrMode(); }).then(function (mode) {
        // Фамилию передаём отдельно: АГР ищет по фамилии, и запрос «Сергей
        // Петров» там пустой — поиск должен начинать с «Петров».
        var lastEl = document.getElementById('pl-last-' + idx);
        return rusgolf.searchByName(query, {
            timeoutMs: 8000,
            budgetMs: SETUP_HCP_SEARCH_BUDGET_MS,
            gender: expectedGender,
            number: ownNumber,
            lastName: lastEl ? String(lastEl.value || '').trim() : '',
            mode: mode === 'direct' ? 'direct' : mode
        });
    });

    var finish = function () {
        if (timer) clearTimeout(timer);
        setupHcpRefreshRunning[idx] = false;
        syncSetupHcpRefreshButton(idx);
    };

    Promise.race([lookup, deadline]).then(function (result) {
        if (!result || result.status === 'none' || !result.matches.length) {
            // Никаких ссылок «поищите на сайте АГР»: игрок вводит ФИО так,
            // как оно записано в базе АГР, или гандикап вручную.
            var notFound = setupIsEn()
                ? 'Handicap was not found automatically. Check the name spelling or enter it manually.'
                : 'Гандикап не удалось найти автоматически. Проверьте написание ФИО или введите его вручную.';
            setSetupHcpStatus(idx, 'warn', notFound);
            if (typeof toast === 'function') {
                toast(notFound, 'warn', { duration: 6000 });
            }
            if (typeof console !== 'undefined' && console.info) {
                console.info('[setup hcp] AGR answered, no match for', query, result && result.transport);
            }
            return null;
        }
        if (result.status === 'ambiguous') {
            setSetupHcpStatus(idx, null);
            openSetupHcpPicker(idx, result.matches);
            return null;
        }
        return applySetupRusgolfRow(idx, result.unique);
    }).then(function (result) {
        setupNotifyHcpApplied(idx, result);
    }).catch(function (error) {
        // Сбой скрытый: игрок видит только короткое сообщение в карточке и
        // может повторить поиск или ввести гандикап руками. Окно «откройте
        // сайт АГР» больше не показывается — переходов на чужой сайт нет.
        console.warn('[setup hcp rusgolf]', error);
        openSetupAgrFallback(idx, query, error);
    }).then(finish, finish);
}

// Сохранение состояния формы setup-round в sessionStorage перед уходом в АГР
function saveSetupFormState() {
    try {
        var cards = document.querySelectorAll('#player-slots .setup-player-card');
        var val = function (id) { var e = document.getElementById(id); return e ? e.value : ''; };
        var state = {
            savedAt: Date.now(),
            settings: {
                time: val('grp-time'),
                range: val('grp-range'),
                hole: val('grp-hole'),
                format: val('grp-format')
            },
            players: []
        };
        cards.forEach(function (card) {
            var idx = card.getAttribute('data-pidx');
            if (!idx) return;
            state.players.push({
                idx: idx,
                uid: val('pl-uid-' + idx),
                name: val('pl-name-' + idx),
                last: val('pl-last-' + idx),
                mid: val('pl-mid-' + idx),
                gender: val('pl-gender-' + idx) || 'men',
                tee: val('pl-tee-' + idx) || 'bl',
                hcp: val('pl-hcp-' + idx),
                open: card.classList.contains('open')
            });
        });
        sessionStorage.setItem('pestovo_setup_draft', JSON.stringify(state));
    } catch (e) { console.warn('[setup] save draft failed', e); }
}

// ── Поиск АГР полностью в фоне: игрок никуда не уходит ───────────────────
// Раньше при сбое синхронизации открывалось окно «Поиск на сайте АГР» со
// ссылкой на hcp.rusgolf.ru: игрок уходил на чужой сайт, искал себя руками и
// сам вписывал гандикап. Теперь всё делает кнопка «Обновить гандикап из АГР»:
// запрос к АГР идёт из браузера самого игрока (его IP), ответ разбирается в
// фоне, в карточку подставляется только найденный гандикап. Никаких ссылок,
// вкладок и всплывающих окон «зайдите на сайт АГР» на странице раунда нет.
//
// Функция оставлена ради обратной совместимости (тесты/консоль/старая
// разметка): вместо окна — короткое сообщение в карточке игрока, без ссылки.
function openSetupAgrFallback(idx, query, reason) {
    var isEn = setupIsEn();
    // Сообщение зависит от причины, а не «недоступен» на всё подряд: на
    // телефоне в PWA игроку нужно понять, что именно произошло и что делать.
    var debug = (reason && reason.debug) || [];
    var kinds = {};
    debug.forEach(function (item) { if (item && item.kind) kinds[item.kind] = (kinds[item.kind] || 0) + 1; });
    var kind = reason && reason.__rgKind;
    var msg;
    if (!reason) {
        msg = isEn ? 'Handicap not found automatically. Enter it manually or try again.'
            : 'Гандикап не удалось найти автоматически. Введите его вручную или попробуйте ещё раз.';
    } else if (kind === 'offline' || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        msg = isEn
            ? 'No internet connection. Enter the handicap manually — the lookup will work once you are back online.'
            : 'Нет подключения к интернету. Введите гандикап вручную — поиск заработает, когда связь вернётся.';
    } else if (kinds.auth || kind === 'auth') {
        msg = isEn
            ? 'Lookup needs a Firebase session, which is blocked in this browser. Turn off private mode or enable cookies and try again.'
            : 'Для поиска нужна сессия Firebase, а браузер её блокирует. Отключите приватный режим или разрешите cookies и попробуйте снова.';
    } else if (kind === 'timeout' && kinds.network) {
        msg = isEn
            ? 'The AGR site did not answer from this network. Enter the handicap manually or try again later.'
            : 'Сайт АГР не ответил из этой сети. Введите гандикап вручную или попробуйте ещё раз позже.';
    } else {
        msg = isEn ? 'AGR is unavailable right now. Enter the handicap manually or try again.'
            : 'АГР сейчас недоступен. Введите гандикап вручную или попробуйте ещё раз.';
    }
    console.warn('[setup hcp] AGR lookup failed silently', reason || '');
    setSetupHcpStatus(idx, 'warn', msg /* без query: ссылки на АГР больше нет */);
    // Тост — на случай, если карточки статуса на странице нет (старая разметка
    // из кэша PWA): игрок всё равно узнает, что делать дальше.
    if (!document.getElementById('pl-hcp-status-' + idx) && typeof toast === 'function') toast(msg, 'warn', { duration: 6000 });
}

// Заглушка для старых обработчиков (окно ручного поиска удалено): если из
// кэша PWA пришла разметка старого окна, убираем её при открытии выбора.
function closeSetupAgrFallback() {
    var el = document.getElementById('setup-agr-sheet');
    if (el && el.parentNode) el.parentNode.removeChild(el);
}


// Режим сопоставления форм имён задаётся в админке (settings/nameMatching);
// подтягиваем его, чтобы поиск в форме раунда совпадал с поиском в админке.
(function setupInitNameVariants() {
    try {
        if (typeof NameVariants !== 'undefined' && NameVariants && typeof NameVariants.loadStored === 'function') {
            NameVariants.loadStored(window);
        }
    } catch (e) { console.warn('[silent]', e); }
    // Режим «IP игрока» включаем сразу при загрузке страницы: клиент АГР
    // лежит отдельным скриптом и к моменту первого тапа уже готов.
    try { setupInitAgrMode(); } catch (e) { console.warn('[silent]', e); }
    try { setupEnsureClubBases(); } catch (e) { console.warn('[silent]', e); }
})();

// Одиночный делегированный обработчик: ввод имени/ТИ обновляет аватар и цвет.
function bindSetupSlotsMeta() {
    var el = document.getElementById('player-slots');
    if (!el || el._unifMetaBound) return;
    el._unifMetaBound = true;
    el.addEventListener('input', function(e) {
        var target = e.target;
        if (!target || !target.closest) return;
        var card = target.closest('[data-pidx]');
        if (!card) return;
        var idx = parseInt(card.getAttribute('data-pidx'), 10);
        if (target.id && /^(pl-name-|pl-last-|pl-hcp-)/.test(target.id) && !setupHcpRefreshRunning[idx]) {
            setSetupHcpStatus(idx, null);
        }
        markSetupPlayerMeta(idx);
    });
    el.addEventListener('change', function(e) {
        var target = e.target;
        if (!target || !target.closest) return;
        var card = target.closest('[data-pidx]');
        if (card) markSetupPlayerMeta(parseInt(card.getAttribute('data-pidx'), 10));
    });
}

// ──────────────── ДЕФОЛТЫ ТЕКУЩЕГО ПОЛЬЗОВАТЕЛЯ ────────────────
// Первая карточка = создатель раунда. Заполняем пустые поля профилем
// (пока пользователь ничего не ввёл — его данные не затираем).
function applyUnifiedUserDefaults() {
    if (typeof currentUser === 'undefined' || !currentUser || typeof currentUserData === 'undefined' || !currentUserData) return;
    var el = document.getElementById('player-slots');
    if (!el || !el.querySelector('[data-pidx]')) return;
    var first = setupPlayerOrder[0];
    if (!first) return;
    var g = function(id) { return document.getElementById(id); };

    var p1Name = g('pl-name-' + first);
    var p1Last = g('pl-last-' + first);
    if (p1Name && !p1Name.value && !(p1Last && p1Last.value)) {
        if (currentUserData.firstName || currentUserData.lastName) {
            p1Name.value = currentUserData.firstName || '';
            if (p1Last) p1Last.value = currentUserData.lastName || '';
        } else {
            setupSetFullName(first, currentUserData.name || '');
        }
    }
    if (g('pl-uid-' + first)) g('pl-uid-' + first).value = currentUser.uid;
    if (g('pl-mid-' + first) && !g('pl-mid-' + first).value) g('pl-mid-' + first).value = currentUserData.middleName || '';
    var gEl = g('pl-gender-' + first);
    if (gEl && !gEl.value && currentUserData.gender) gEl.value = currentUserData.gender;
    // ТИ: предпочитаемый игроком (дефолт формы — синий; если профиль
    // задаёт ТИ — применяем, его можно сменить вручную).
    var tEl = g('pl-tee-' + first);
    if (tEl && currentUserData.defaultTee) tEl.value = currentUserData.defaultTee;
    var hEl = g('pl-hcp-' + first);
    if (hEl && !hEl.value && currentUserData.handicap != null) hEl.value = fmtExactHcp(currentUserData.handicap);
    if (typeof calcPlayerFieldHcp === 'function') calcPlayerFieldHcp(first);
    if (typeof markSetupPlayerMeta === 'function') markSetupPlayerMeta(first);
}

// ──────────────── СЧЁТЧИК / РЕЖИМ / КНОПКИ ────────────────

function updateUnifiedChrome() {
    var n = setupPlayerOrder.length;
    var badge = document.getElementById('unified-count-badge');
    if (badge) badge.textContent = String(n);
    var note = document.getElementById('unified-mode-note');
    if (note) {
        note.innerHTML = n === 1
            ? '<i class="fas fa-user"></i> ' + t('mode_note_solo')
            : '<i class="fas fa-users"></i> ' + t('mode_note_group');
    }
    var addBtn = document.getElementById('unified-add-btn');
    if (addBtn) addBtn.classList.toggle('is-max', n >= SETUP_MAX_PLAYERS);
}

// ──────────────────────── СТАРТ ────────────────────────
// Одна кнопка для любого состава: режим (соло/группа) выводит сама
// функция создания по числу заполненных карточек игроков.
// ── v1.129.0 · INLINE-ВАЛИДАЦИЯ ──
// Ошибка появляется рядом с полем и снимается, как только игрок начал
// исправлять: тост улетает, а подсветка остаётся на месте.
function setupClearFieldErrors() {
    var slots = document.getElementById('player-slots');
    if (!slots) return;
    var invalid = slots.querySelectorAll('.is-invalid');
    for (var i = 0; i < invalid.length; i++) invalid[i].classList.remove('is-invalid');
    var notes = slots.querySelectorAll('.pv-field-error');
    for (var j = 0; j < notes.length; j++) {
        if (notes[j].parentNode) notes[j].parentNode.removeChild(notes[j]);
    }
}

function setupMarkFieldError(input, message) {
    if (!input) return;
    input.classList.add('is-invalid');
    input.setAttribute('aria-invalid', 'true');
    var note = document.createElement('p');
    note.className = 'pv-field-error';
    note.setAttribute('role', 'alert');
    note.innerHTML = '<i class="fas fa-circle-exclamation" aria-hidden="true"></i> ' + setupEsc(message);
    if (input.parentNode) input.parentNode.appendChild(note);
}

// Возвращает true, если можно стартовать. Правила те же, что в
// pestovoCreateRound (имя обязательно; соло требует точный гандикап), но
// показаны у полей, а не только тостом.
function setupValidateInline() {
    setupClearFieldErrors();
    var players = getSetupPlayers();
    var hasNameError = false;
    var hasHcpError = false;
    var firstInvalid = null;
    players.forEach(function (p) {
        var nameEl = document.getElementById('pl-name-' + p.idx);
        var hcpEl = document.getElementById('pl-hcp-' + p.idx);
        if (nameEl) nameEl.removeAttribute('aria-invalid');
        if (hcpEl) hcpEl.removeAttribute('aria-invalid');
        // «12345» — не имя: требуем хотя бы одну нецифру. Иначе раунд
        // создавался с игроком «12345» (находка аудита 2026-10).
        var nameStr = String(p.name || '').trim();
        if (!nameStr || !/[^\d\s.,+-]/.test(nameStr)) {
            hasNameError = true;
            setupMarkFieldError(nameEl, t('pv_err_name'));
            if (!firstInvalid) firstInvalid = nameEl;
        }
        if (players.length === 1 && !String(p.hcpStr || '').trim()) {
            hasHcpError = true;
            setupMarkFieldError(hcpEl, t('pv_err_hcp'));
            if (!firstInvalid) firstInvalid = hcpEl;
        }
    });
    if (hasNameError || hasHcpError) {
        if (firstInvalid) {
            try { firstInvalid.focus({ preventScroll: true }); } catch (e) { console.warn('[silent]', e); }
            try { firstInvalid.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { console.warn('[silent]', e); }
        }
        if (typeof vib === 'function') vib(20);
        return false;
    }
    return true;
}

function startUnifiedRound() {
    if (!setupValidateInline()) return;
    if (typeof pestovoCreateRound === 'function') {
        pestovoCreateRound();
        return;
    }
    // Резерв (страница со старым набором скриптов).
    if (setupPlayerOrder.length <= 1) {
        if (typeof startSolo === 'function') startSolo();
    } else if (typeof startGroup === 'function') {
        startGroup();
    }
}

// ──────────────── МАСТЕР «ПО ШАГАМ» (вариант 5) ────────────────

function applyUnifiedStep() {
    document.querySelectorAll('.unified-sec').forEach(function (section) { section.classList.remove('hidden'); });
    var wizard = document.getElementById('unified-wizard');
    if (wizard) wizard.classList.add('hidden');
    var summary = document.getElementById('unified-summary');
    if (summary) summary.classList.add('hidden');
}

// Compatibility for previously cached setup pages; there are no wizard steps now.
function unifiedStepNext() { applyUnifiedStep(); }
function unifiedStepPrev() { applyUnifiedStep(); }
function initUnifiedSetup() {
    var el = document.getElementById('setup');
    if (!el || el.classList.contains('hidden')) return;
    try {
        var q = new URLSearchParams(window.location.search);
        // Ссылки старого вида ?mode=group (QR/история) — сразу готовим
        // второго игрока, чтобы сценарий «групповой раунд» сохранялся.
        if (q.get('mode') === 'group' && setupPlayerOrder.length < 2) {
            setupPlayerSeq += 1;
            setupPlayerOrder.push(setupPlayerSeq);
        }
    } catch (e) { /* игнорируем */ }

    if (setupVariant() === '5') applyUnifiedStep();
    // Первый проход — сразу (форма не пустая), а showGroupSetup
    // достроит слоты после асинхронной загрузки пользователей.
    renderSetupPlayers(true);
    if (typeof showGroupSetup === 'function') showGroupSetup();
}

// Ошибка снимается сразу при вводе — не нужно жать «Начать раунд» повторно.
document.addEventListener('input', function (event) {
    var el = event.target;
    if (!el || !el.id) return;
    if (el.id.indexOf('pl-name-') !== 0 && el.id.indexOf('pl-last-') !== 0 && el.id.indexOf('pl-hcp-') !== 0) return;
    if (!el.classList.contains('is-invalid')) return;
    var group = el.closest ? el.closest('.form-group') : null;
    if (group) {
        var note = group.querySelector('.pv-field-error');
        if (note && note.parentNode) note.parentNode.removeChild(note);
    }
    el.classList.remove('is-invalid');
    el.removeAttribute('aria-invalid');
});

document.addEventListener('DOMContentLoaded', function() {
    // Админский вариант блока «Создание раунда» (5 видов) — живая подписка.
    try {
        if (typeof pestovoBindView5 === 'function') pestovoBindView5('roundsetup', function() {
            try { syncView5BodyClasses(); } catch (e) { console.warn('[silent]', e); }
            var s = document.getElementById('setup');
            if (s && !s.classList.contains('hidden') && typeof renderSetupPlayers === 'function') renderSetupPlayers(true);
        });
    } catch (e) { console.warn('[silent]', e); }

    setupLoadRgProxy();
    try {
        var p = new URLSearchParams(window.location.search);
        // Черновик после возврата из АГР подхватывает сам renderSetupPlayers()
        // (setupTakePendingDraft) — без гонки с асинхронной загрузкой пользователей.
        if (!p.get('round')) initUnifiedSetup();
    } catch (e) { console.warn('[silent]', e); }
});
