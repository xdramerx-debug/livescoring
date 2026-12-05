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

    return '<div class="' + cls + '" data-pidx="' + idx + '">' + head + '<div class="spc-fields">' + body + '</div></div>';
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

// Перерисовка карточек игроков.
// preserve=true — сохранить уже введённые значения (смена языка, добавление
// и удаление игроков) — пользователь ничего не теряет.
function renderSetupPlayers(preserve) {
    var el = document.getElementById('player-slots');
    if (!el) return;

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
var SETUP_HCP_LOOKUP_DEADLINE_MS = 30000;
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
    var label = button.querySelector('.setup-hcp-refresh-text');
    if (label) label.textContent = running ? (currentLang === 'en' ? 'Searching…' : 'Поиск…') : (currentLang === 'en' ? 'Update handicap from RGA' : 'Обновить гандикап из АГР');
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

    if (typeof currentUserData !== 'undefined' && currentUserData) {
        currentUserData.handicap = hcp;
        currentUserData.hcpSource = 'rusgolf';
        currentUserData.hcpUpdatedAt = Date.now();
        if (row.number) currentUserData.rusgolfNumber = row.number;
        if (row.hcpDate) currentUserData.rusgolfHcpDate = row.hcpDate;
    }
    var stamp = Date.now();
    var fields = { handicap: hcp, hcpSource: 'rusgolf', hcpUpdatedAt: stamp };
    if (row.number) fields.rusgolfNumber = row.number;
    if (row.hcpDate) fields.rusgolfHcpDate = row.hcpDate;
    if (middleName) fields.middleName = middleName;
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
        return '<button type="button" class="setup-hcp-choice" title="' + escapeHtml(setupRusgolfRowLabel(row)) + '" data-act="pickSetupHcpCandidate" data-arg="' + idx + '" data-arg2="' + i + '">' +
            '<span class="setup-hcp-choice__name">' + escapeHtml(row.fio || '') + '</span>' +
            '<span class="setup-hcp-choice__meta">' + escapeHtml(details.join(' · ')) + '</span>' +
            '<span class="setup-hcp-choice__hcp">' + escapeHtml(row.hcp != null ? fmtExactHcp(row.hcp) : '—') + '</span>' +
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

function pickSetupHcpCandidate(idx, index) {
    idx = parseInt(idx, 10);
    index = parseInt(index, 10);
    var rows = setupHcpCandidates[idx] || [];
    var row = rows[index];
    closeSetupHcpPicker();
    if (!row) return;
    if (typeof vib === 'function') vib(15);
    applySetupRusgolfRow(idx, row).then(function (result) {
        if (typeof toast === 'function') {
            toast((currentLang === 'en' ? '✅ RUSGOLF handicap filled in: ' : '✅ Гандикап из RUSGOLF подставлен: ') + fmtExactHcp(result.hcp), 'success');
        }
    }).catch(function (error) {
        console.warn('[setup hcp rusgolf]', error);
        if (typeof toast === 'function') toast((currentLang === 'en' ? 'Could not save the RUSGOLF handicap: ' : 'Не удалось сохранить гандикап RUSGOLF: ') + (error && error.message || error), 'error');
    });
}

function refreshSetupPlayerHandicap(idx) {
    idx = parseInt(idx, 10);
    if (setupHcpRefreshRunning[idx]) return;
    var genderEl = document.getElementById('pl-gender-' + idx);
    var button = document.getElementById('pl-hcp-refresh-' + idx);

    // Поиск по имени и фамилии — как в админ-панели (вкладка RUSGOLF).
    var query = setupGetFullName(idx);
    if (query.split(/\s+/).filter(Boolean).length < 2) {
        if (typeof toast === 'function') toast(currentLang === 'en' ? 'Enter first and last name.' : 'Укажите имя и фамилию.', 'warn');
        return;
    }
    var rusgolf = window.PestovoRusgolf;
    if (!rusgolf || typeof rusgolf.searchByName !== 'function') {
        if (typeof toast === 'function') toast(currentLang === 'en' ? 'Rusgolf sync is unavailable on this page.' : 'Синхронизация с RUSGOLF на этой странице недоступна.', 'error');
        return;
    }

    var expectedGender = genderEl && genderEl.value ? genderEl.value : '';
    // Номер RUSGOLF известен только для своей карточки — служит подсказкой
    // при выборе между несколькими совпадениями.
    var ownNumber = setupIsOwnRow(idx) && typeof currentUserData !== 'undefined' && currentUserData
        ? String(currentUserData.rusgolfNumber || '').replace(/\s+/g, '').toUpperCase() : '';

    setupHcpRefreshRunning[idx] = true;
    syncSetupHcpRefreshButton(idx);
    if (button) button.setAttribute('title', currentLang === 'en' ? 'Searching RUSGOLF…' : 'Поиск в RUSGOLF…');

    var timer = null;
    var deadline = new Promise(function (resolve, reject) {
        timer = setTimeout(function () {
            reject(new Error(currentLang === 'en'
                ? 'RUSGOLF did not answer in time. Try again or enter the handicap manually.'
                : 'RUSGOLF не ответил вовремя. Попробуйте ещё раз или введите гандикап вручную.'));
        }, SETUP_HCP_LOOKUP_DEADLINE_MS);
    });
    var lookup = rusgolf.searchByName(query, { timeoutMs: 8000, gender: expectedGender, number: ownNumber });

    Promise.race([lookup, deadline]).then(function (result) {
        if (!result || result.status === 'none' || !result.matches.length) {
            if (typeof toast === 'function') {
                toast(currentLang === 'en'
                    ? 'No RUSGOLF match was found. Check the name and try again.'
                    : 'Совпадение в RUSGOLF не найдено. Проверьте ФИО и попробуйте ещё раз.', 'warn');
            }
            return null;
        }
        if (result.status === 'ambiguous') {
            openSetupHcpPicker(idx, result.matches);
            return null;
        }
        return applySetupRusgolfRow(idx, result.unique);
    }).then(function (result) {
        if (result && typeof toast === 'function') {
            var value = fmtExactHcp(result.hcp);
            if (result.saved) {
                toast((currentLang === 'en' ? '✅ RUSGOLF handicap saved to your profile: ' : '✅ Гандикап из RUSGOLF сохранён в профиле: ') + value, 'success');
            } else {
                toast((currentLang === 'en' ? '✅ RUSGOLF handicap filled in: ' : '✅ Гандикап из RUSGOLF подставлен: ') + value, 'success');
            }
        }
    }).catch(function (error) {
        console.warn('[setup hcp rusgolf]', error);
        var msg = (error && error.message) || String(error || '');
        if (typeof toast === 'function') toast((currentLang === 'en' ? 'Could not sync RUSGOLF: ' : 'Не удалось синхронизировать RUSGOLF: ') + msg, 'error');
        // Fallback: все транспорты недоступны — предложить открыть АГР вручную.
        var isUnavailable = /недоступ|unavailable|proxies|timeout/i.test(msg);
        if (isUnavailable) {
            var agrUrl = 'https://hcp.rusgolf.ru/public/player/ru/?search=' + encodeURIComponent(query || '');
            // Сохраняем данные формы перед переходом
            saveSetupFormState();
            var promptMsg = (typeof currentLang !== 'undefined' && currentLang === 'en')
                ? 'Open AGR search in a new tab? You can copy the handicap manually.'
                : 'Открыть поиск в АГР в новой вкладке? Гандикап можно будет ввести вручную.';
            if (typeof window !== 'undefined' && window.confirm(promptMsg)) {
                openAgrInNewTab(agrUrl);
            }
        }
    }).then(function () {
        if (timer) clearTimeout(timer);
        setupHcpRefreshRunning[idx] = false;
        syncSetupHcpRefreshButton(idx);
        if (button) button.setAttribute('title', t('refresh_hcp_from_rusgolf'));
    });
}

// Сохранение состояния формы setup-round в sessionStorage
function saveSetupFormState() {
    try {
        var cards = document.querySelectorAll('#player-slots .setup-player-card');
        var state = { savedAt: Date.now(), players: [] };
        cards.forEach(function (card) {
            var idx = card.getAttribute('data-pidx');
            if (!idx) return;
            var nameEl = document.getElementById('pl-name-' + idx);
            var lastEl = document.getElementById('pl-last-' + idx);
            var genderEl = document.getElementById('pl-gender-' + idx);
            var teeEl = document.getElementById('pl-tee-' + idx);
            var hcpEl = document.getElementById('pl-hcp-' + idx);
            state.players.push({
                idx: idx,
                name: nameEl ? nameEl.value : '',
                last: lastEl ? lastEl.value : '',
                gender: genderEl ? genderEl.value : 'men',
                tee: teeEl ? teeEl.value : 'bl',
                hcp: hcpEl ? hcpEl.value : ''
            });
        });
        sessionStorage.setItem('pestovo_setup_draft', JSON.stringify(state));
    } catch (e) { console.warn('[setup] save draft failed', e); }
}

// Восстановление состояния формы setup-round из sessionStorage
function restoreSetupFormState() {
    try {
        var raw = sessionStorage.getItem('pestovo_setup_draft');
        if (!raw) return false;
        var state = JSON.parse(raw);
        if (!state || !state.players || !state.players.length) return false;
        // Не восстанавливаем слишком старые данные (> 30 минут)
        if (Date.now() - state.savedAt > 30 * 60 * 1000) {
            sessionStorage.removeItem('pestovo_setup_draft');
            return false;
        }
        state.players.forEach(function (p) {
            var nameEl = document.getElementById('pl-name-' + p.idx);
            var lastEl = document.getElementById('pl-last-' + p.idx);
            var genderEl = document.getElementById('pl-gender-' + p.idx);
            var teeEl = document.getElementById('pl-tee-' + p.idx);
            var hcpEl = document.getElementById('pl-hcp-' + p.idx);
            if (nameEl && p.name) nameEl.value = p.name;
            if (lastEl && p.last) lastEl.value = p.last;
            if (genderEl && p.gender) genderEl.value = p.gender;
            if (teeEl && p.tee) teeEl.value = p.tee;
            if (hcpEl && p.hcp) {
                hcpEl.value = p.hcp;
                // Пересчитать полевой гандикап
                if (typeof calcPlayerFieldHcp === 'function') {
                    try { calcPlayerFieldHcp(p.idx); } catch (e) { /* ignore */ }
                }
            }
        });
        sessionStorage.removeItem('pestovo_setup_draft');
        return true;
    } catch (e) { console.warn('[setup] restore draft failed', e); return false; }
}

// Открытие АГР в новой вкладке надёжным способом
function openAgrInNewTab(url) {
    try {
        // Способ 1: window.open (может не работать в PWA)
        var opened = window.open(url, '_blank', 'noopener,noreferrer');
        if (opened && !opened.closed && typeof opened.closed !== 'undefined') {
            console.log('[AGR] Opened in new tab');
            return true;
        }
    } catch (e) { 
        console.warn('[AGR] window.open failed', e);
    }
    
    try {
        // Способ 2: создание <a> элемента с target="_blank"
        var a = document.createElement('a');
        a.href = url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        console.log('[AGR] Clicked link element');
        return true;
    } catch (e) { 
        console.warn('[AGR] link click failed', e);
    }
    
    // Способ 3: показать URL для ручного копирования
    var copyMsg = (typeof currentLang !== 'undefined' && currentLang === 'en')
        ? 'Copy this link and open in your browser:\n\n' + url
        : 'Скопируйте ссылку и откройте в браузере:\n\n' + url;
    
    var result = window.prompt(copyMsg, url);
    if (result !== null) {
        // Пользователь нажал OK — пытаемся скопировать в буфер
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(url);
                if (typeof toast === 'function') {
                    toast(currentLang === 'en' ? 'Link copied!' : 'Ссылка скопирована!', 'success');
                }
            }
        } catch (e) { 
            console.warn('[AGR] clipboard failed', e);
        }
    }
    return false;
}

// Режим сопоставления форм имён задаётся в админке (settings/nameMatching);
// подтягиваем его, чтобы поиск в форме раунда совпадал с поиском в админке.
(function setupInitNameVariants() {
    try {
        if (typeof NameVariants !== 'undefined' && NameVariants && typeof NameVariants.loadStored === 'function') {
            NameVariants.loadStored(window);
        }
    } catch (e) { console.warn('[silent]', e); }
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
        if (card) markSetupPlayerMeta(parseInt(card.getAttribute('data-pidx'), 10));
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
    note.innerHTML = '<i class="fas fa-circle-exclamation" aria-hidden="true"></i> ' + escapeHtml(message);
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
        if (!p.get('round')) initUnifiedSetup();
    } catch (e) { console.warn('[silent]', e); }

    // Восстановление черновика формы после возврата из АГР
    setTimeout(function() {
        if (restoreSetupFormState()) {
            if (typeof toast === 'function') {
                toast(currentLang === 'en' ? 'Form restored from previous session' : 'Данные формы восстановлены', 'success');
            }
        }
    }, 500);
});
