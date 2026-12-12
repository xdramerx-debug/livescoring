document.addEventListener('DOMContentLoaded', function() { initNav(); loadTournaments(); });
// onAuthReady здесь больше не объявляется: на tournaments.html это объявление
// было мёртвым — его перекрывал root.onAuthReady из tournament-public.js,
// который подключён позже. Загрузку списка делает init() на DOMContentLoaded
// и хук V2 (аудит 2026-10, п.13).

function tGet(id){ try{ return document.getElementById(id); }catch(e){ return null; } }

// Протокол завершения турнира (PDF) виден только администратору.
// Данные о роли берутся из общего хелпера utils.js; если его нет
// (например, страница открыта без utils.js) — считаем, что это игрок.
function tnCanSeeProtocol() {
    try {
        if (typeof pestovoIsAdminViewer === 'function') return !!pestovoIsAdminViewer();
        if (typeof hasAdminPanelAccess === 'function') return !!hasAdminPanelAccess();
    } catch (e) { console.warn("[silent]", e); }
    return false;
}

// Кэш турниров для лидерборда/группировки, общий снапшот раундов и состояние панелей.
var tnCache = {};
var tnProtocols = null;
var tnLbRounds = null;
var tnLbSubscribed = false;
var tnLbOpen = {};
var tnRosterOpen = {};

// Выбор вкладки групп (заявка и лидерборд): «все», конкретная группа
// (дивизион) или «Гости». Состояние переживает перерисовки и перезагрузку.
var tnTabSel = {};
try { tnTabSel = JSON.parse(localStorage.getItem('pestovo_tn_tabs') || '{}') || {}; } catch(e) { tnTabSel = {}; }
// Гандикапные группы на карточке турнира свёрнуты по умолчанию (#8):
// список разворачивается кнопкой «Показать группы».
var tnDivsOpen = {};
function tnGetTab(tnId) { return tnTabSel[tnId] || 'all'; }
function tnSetTab(tnId, key) {
    tnTabSel[tnId] = key || 'all';
    try { localStorage.setItem('pestovo_tn_tabs', JSON.stringify(tnTabSel)); } catch (e) { console.warn("[silent]", e); }
    if (typeof tnRenderList === 'function') tnRenderList();
}

// Время старта и формат старта турнира (шотган, последовательно с 1/10 и т.д.)
// берём из сохранённого стартового протокола; если его нет — считаем по раундам.
function tnStartFormatLabel(scheme) {
    var en = currentLang === 'en';
    switch (String(scheme || '')) {
        case '10': return en ? 'Sequential · tee 10' : 'Последовательно с 10-й лунки';
        case '1-10': return en ? 'Sequential · tees 1 & 10' : 'Последовательно с 1-й и 10-й';
        case '1-10-shot': return en ? 'Shotgun · tees 1 & 10' : 'Шотган с 1-й и 10-й лунок';
        case 'all18': return en ? 'Shotgun · all 18 holes' : 'Шотган со всех 18 лунок';
        default: return en ? 'Sequential · tee 1' : 'Последовательно с 1-й лунки';
    }
}

function tnStartMetaHtml(tnId, tVal) {
    var proto = null;
    Object.keys(tnProtocols || {}).forEach(function(pid) {
        var d = tnProtocols[pid] || {};
        if (d.tournamentId === tnId && (!proto || (d.createdAt || 0) > (proto.createdAt || 0))) proto = d;
    });
    var timeStr = proto ? (proto.startTime || '') : '';
    var scheme = proto ? proto.scheme : '';
    if ((!timeStr || !scheme) && tnLbRounds) {
        var t0 = null, holes = {};
        Object.keys(tnLbRounds).forEach(function(rid) {
            var r = tnLbRounds[rid] || {};
            if (r.tournamentId !== tnId) return;
            if (r.startTime && (!t0 || r.startTime < t0)) t0 = r.startTime;
            holes[r.startHole || 1] = true;
        });
        if (!timeStr && t0) timeStr = (typeof fmtTime === 'function') ? fmtTime(t0) : '';
        if (!scheme) {
            var hs = Object.keys(holes);
            if (hs.length >= 18) scheme = 'all18';
            else if (hs.length === 2 && holes[1] && holes[10]) scheme = '1-10-shot';
            else if (hs.length === 1 && holes[10]) scheme = '10';
            else scheme = '1';
        }
    }
    if (!timeStr && !scheme) return '';
    var en = currentLang === 'en';
    var html = '<div class="tn-start-meta">';
    if (timeStr) html += '<span class="tn-meta-chip"><i class="fas fa-clock"></i> ' + (en ? 'Start: ' : 'Старт: ') + escapeHtml(timeStr) + '</span>';
    if (scheme) html += '<span class="tn-meta-chip"><i class="fas fa-flag-checkered"></i> ' + escapeHtml(tnStartFormatLabel(scheme)) + '</span>';
    html += '</div>';
    return html;
}

// Свёрнутый блок гандикапных групп на карточке турнира (#8)
function tnDivsCollapsedHtml(tnId, divisions) {
    var en = currentLang === 'en';
    var open = !!tnDivsOpen[tnId];
    var html = '<div class="tn-divs-wrap">';
    html += '<button type="button" class="tn-divs-toggle' + (open ? ' open' : '') + '" data-act="toggleTnDivs" data-arg="' + escapeHtml(tnId) + '">' +
        '<i class="fas fa-chevron-down"></i> ' +
        (open ? (en ? 'Hide groups' : 'Скрыть группы') : (en ? 'Show groups' : 'Показать группы')) +
        ' · ' + divisions.length + '</button>';
    html += '<div class="' + (open ? 'tn-divs-expanded' : 'tn-divs-collapsed') + '">';
    divisions.forEach(function(d) {
        var rg = (typeof tnDivisionRangeText === 'function') ? tnDivisionRangeText(d) : '';
        html += '<span class="tn-div-chip">' + escapeHtml(d.name || rg || '—') + '</span>';
    });
    html += '</div></div>';
    return html;
}

function toggleTnDivs(tnId) {
    tnDivsOpen[tnId] = !tnDivsOpen[tnId];
    tnRenderList();
}

// Гость турнира: заявка без аккаунта (гостевая запись формы/стартового листа).
function tnIsGuestRoster(rec) {
    if (!rec) return false;
    if (rec.guest === true) return true;
    var k = String(rec.uid || rec.key || '');
    if (k && (k.indexOf('gst_') === 0 || k.indexOf('guest_') === 0)) return true;
    return !rec.uid;
}
function tnIsGuestPlayer(pid, p) {
    if (p && p.isGuest === true) return true;
    var k = String(pid || '');
    return k.indexOf('gst_') === 0 || k.indexOf('guest_') === 0;
}

// Панель вкладок над таблицей групп: «Все · Мужчины · Девушки · … · Гости».
// Показывается только когда групп (или гостей) больше одной — иначе вкладки лишние.
function tnTabsHtml(tnId, tabs) {
    if (!tabs || tabs.length < 2) return '';
    var cur = tnGetTab(tnId);
    var en = currentLang === 'en';
    var html = '<div class="tn-tabs" role="tablist">';
    tabs.forEach(function(t) {
        if (!t || !t.count) return;
        var active = (t.key === cur) || (cur === 'all' && t.key === 'all');
        html += '<button type="button" role="tab" class="tn-tab' + (active ? ' active' : '') + '"' +
            ' aria-selected="' + (active ? 'true' : 'false') + '"' +
            ' data-act="tnSetTab" data-arg="' + escapeHtml(tnId) + '" data-arg2="' + escapeHtml(t.key) + '">' +
            (t.icon ? '<i class="fas ' + t.icon + '"></i> ' : '') +
            escapeHtml(t.label) + '<span class="tn-tab-count">' + t.count + '</span></button>';
    });
    html += '</div>';
    return html;
}

// Фильтр вкладок: «all» — всё, «__guests» — гости, иначе id дивизиона.
function tnFilterByTab(tnId, buckets, guestList) {
    var tab = tnGetTab(tnId);
    if (tab === 'all') return { show: buckets, note: '' };
    if (tab === '__guests') return { show: [{ div: null, list: (guestList || []).slice(), guestTab: true }], note: '' };
    var picked = buckets.filter(function(b) {
        var k = b.div ? (b.div.id || '') : '__none';
        return k === tab;
    });
    return { show: picked, note: '' };
}

// Заголовок группы: «Группа: Мужчины · HCP 0–12 · Синие ТИ» + счётчик.
function tnGroupHeadHtml(b, en) {
    var count = '<span class="tn-group-count">' + b.list.length + '</span><i class="fas fa-chevron-down tn-chev"></i>';
    if (b.guestTab) {
        return '<i class="fas fa-user-tie tn-group-ico"></i><span class="tn-group-kind">' + (en ? 'Group:' : 'Группа:') + '</span>' +
            '<b class="tn-group-title">' + (en ? 'Guests' : 'Гости') + '</b>' + count;
    }
    if (b.singleAll) {
        return '<i class="fas fa-layer-group tn-group-ico"></i><span class="tn-group-kind">' + (en ? 'Field:' : 'Поле:') + '</span>' +
            '<b class="tn-group-title">' + (en ? 'All players' : 'Все участники') + '</b>' + count;
    }
    if (!b.div) {
        return '<i class="fas fa-user-group tn-group-ico"></i><span class="tn-group-kind">' + (en ? 'Group:' : 'Группа:') + '</span>' +
            '<b class="tn-group-title">' + (en ? 'Without group' : 'Без группы') + '</b>' + count;
    }
    var rg = (typeof tnDivisionRangeText === 'function') ? tnDivisionRangeText(b.div) : '';
    var teeTxt = b.div.tee ? pestovoTeeLabel(b.div.tee) : '';
    var genderTxt = (typeof tnDivisionGenderText === 'function' && b.div.gender && b.div.gender !== 'all') ? tnDivisionGenderText(b.div.gender) : '';
    var ico = b.div.gender === 'women' ? 'fa-venus' : b.div.gender === 'men' ? 'fa-mars' : 'fa-layer-group';
    // Название группы ИЛИ бейджи (HCP/ТИ/пол) — но не оба сразу: названия
    // вида «Мужчины 0–12» уже содержат пол и диапазон, и бейджи рядом
    // двоили ту же информацию.
    if (b.div.name) {
        return '<i class="fas ' + ico + ' tn-group-ico"></i><span class="tn-group-kind">' + (en ? 'Group:' : 'Группа:') + '</span>' +
            '<b class="tn-group-title">' + escapeHtml(b.div.name) + '</b>' + count;
    }
    return '<i class="fas ' + ico + ' tn-group-ico"></i><span class="tn-group-kind">' + (en ? 'Group:' : 'Группа:') + '</span>' +
        '<b class="tn-group-title">' + (en ? 'Group' : 'Группа') + '</b>' +
        (rg ? '<span class="tn-group-badge"><i class="fas fa-gauge-high"></i> HCP ' + escapeHtml(rg) + '</span>' : '') +
        (teeTxt ? '<span class="tn-group-badge"><i class="fas fa-flag"></i> ' + escapeHtml(teeTxt) + '</span>' : '') +
        (genderTxt ? '<span class="tn-group-badge"><i class="fas fa-venus-mars"></i> ' + escapeHtml(genderTxt) + '</span>' : '') +
        count;
}

// Раскрытые/свёрнутые группы гандикапа (заявка и лидерборд): состояние
// переживает перерисовки и перезагрузки страницы.
var tnGroupOpen = {};
try { tnGroupOpen = JSON.parse(localStorage.getItem('pestovo_tn_groups') || '{}') || {}; } catch(e) { tnGroupOpen = {}; }
function tnGroupKey(tnId, ctx, divId) { return tnId + '|' + ctx + '|' + divId; }
function tnGroupIsOpen(tnId, ctx, divId, defaultOpen) {
    var k = tnGroupKey(tnId, ctx, divId);
    if (Object.prototype.hasOwnProperty.call(tnGroupOpen, k)) return !!tnGroupOpen[k];
    return !!defaultOpen;
}
function tnGroupSetOpen(tnId, ctx, divId, open) {
    tnGroupOpen[tnGroupKey(tnId, ctx, divId)] = !!open;
    try { localStorage.setItem('pestovo_tn_groups', JSON.stringify(tnGroupOpen)); } catch (e) { console.warn("[silent]", e); }
}
function toggleTnGroupEl(btn) {
    if (!btn) return;
    var tnId = btn.getAttribute('data-tn'), ctx = btn.getAttribute('data-ctx'), div = btn.getAttribute('data-div');
    var wrap = btn.closest ? btn.closest('.tn-group') : btn.parentNode;
    var body = wrap ? wrap.querySelector('.tn-group-body') : null;
    var nowOpen = true;
    if (body) {
        body.classList.toggle('tn-collapsed');
        nowOpen = !body.classList.contains('tn-collapsed');
    }
    if (wrap) {
        if (wrap.classList) {
            if (nowOpen) wrap.classList.add('open'); else wrap.classList.remove('open');
        }
    }
    tnGroupSetOpen(tnId, ctx, div || '', nowOpen);
}
function toggleTnAllGroups(tnId, ctx, open) {
    // Аргументы приходят из data-атрибутов, поэтому 'false' — это строка.
    open = open === true || open === 'true';
    var panelId = ctx === 'lb' ? 'tnlb-' + tnId : 'roster-' + tnId;
    var panel = tGet(panelId);
    if (!panel || !panel.querySelectorAll) return;
    var groups = panel.querySelectorAll('.tn-group');
    for (var i = 0; i < groups.length; i++) {
        var g = groups[i];
        var btn = g.querySelector('.tn-group-head');
        var body = g.querySelector('.tn-group-body');
        if (body) {
            if (open) body.classList.remove('tn-collapsed');
            else body.classList.add('tn-collapsed');
        }
        if (g.classList) {
            if (open) g.classList.add('open'); else g.classList.remove('open');
        }
        if (btn) tnGroupSetOpen(tnId, ctx, btn.getAttribute('data-div') || '', !!open);
    }
}

function loadTournaments() {
    if (typeof db === 'undefined' || !db) return;
    if (typeof bindRealtimeValue !== 'function') return;
    bindRealtimeValue('tournaments-list', db.ref('tournaments'), function(sn) {
        tnCache = (sn && sn.val && sn.val()) || {};
        tnRenderList();
    });
    // Протоколы — для обратной совместимости: старые данные хранят обрезку
    // гандикапа только в protocols/<pid>/hcpCut. Пока обрезка не перенесена
    // на турнир, группировка участников на странице турнира берёт её отсюда.
    bindRealtimeValue('tn-protocols', db.ref('protocols'), function(sn) {
        tnProtocols = (sn && sn.val && sn.val()) || {};
        tnRenderList();
    });
}

function tnRenderList() {
    var data = tnCache || {};
    // Записи прежних мастера/студии исключены; здесь показываются публичные турниры.
    var entries = Object.entries(data).filter(function(e) {
        var t = e[1] || {};
        return !t.fromWizard && !t.fromStudio && !t.wizardVersion;
    });
    var el = tGet('tn-list');
    if (!el) return;

        if (!entries.length) {
            el.innerHTML = '<div class="empty"><i class="fas fa-trophy"></i><p>' + (currentLang === 'en' ? 'No tournaments created yet' : 'Пока нет турниров') + '</p></div>';
            return;
        }
        entries.sort(function(a, b) { return (b[1].createdAt || 0) - (a[1].createdAt || 0); });

        var en = currentLang === 'en';
        var formatLabel = en ? 'Formats: ' : 'Форматы: ';
        var teeLabel = en ? 'Tees: ' : 'ТИ: ';

        var html = '';
        entries.forEach(function(e) {
            var tnId = e[0], tVal = e[1];
            var statusCls = tVal.status === 'active' ? 'tn-a' : tVal.status === 'completed' ? 'tn-d' : 'tn-u';
            var statusText = tVal.status === 'active' ? (en ? '🔴 Active' : '🔴 Активный') : tVal.status === 'completed' ? (en ? '✅ Completed' : '✅ Завершён') : (en ? '📅 Upcoming' : '📅 Предстоящий');
            // Пауза турнира (организатор остановил игру) важнее статуса «Идёт».
            if (tVal.paused && tVal.status !== 'completed') {
                statusCls = 'tn-u';
                statusText = en ? '⏸ Paused' : '⏸ На паузе';
            }
            var formatsStr = (tVal.formats || []).join(' · ') || '—';
            var teesStr = tnSafeTeeCodes(tVal.tees).map(function(code) { return pestovoTeeLabel(code); }).join(' · ');
            var divisions = (typeof tnNormalizeDivisions === 'function') ? tnNormalizeDivisions(tVal) : [];

            var regPlayers = tVal.registeredPlayers || {};
            var waitlist = tVal.waitlist || {};
            var regCount = (typeof tnDedupeRoster === 'function') ? tnDedupeRoster(regPlayers).length : Object.keys(regPlayers).length;
            var isRegistered = !!(currentUser && regPlayers[currentUser.uid]);
            // Бейдж «Вы записаны» — и по ФИО: админ мог добавить игрока
            // из ожидания под другим ключом (wl_…/user_…/гость).
            if (!isRegistered && currentUser && typeof currentUserData !== 'undefined' && currentUserData && currentUserData.name) {
                isRegistered = tnNameMatchesAny(regPlayers, currentUserData.name);
            }
            var isWaitlisted = !!(currentUser && waitlist[currentUser.uid]);
            if (!isWaitlisted && currentUser && typeof currentUserData !== 'undefined' && currentUserData && currentUserData.name) {
                isWaitlisted = tnNameMatchesAny(waitlist, currentUserData.name);
            }

            // Запись открыта ТОЛЬКО для предстоящих турниров: на активном
            // запись закрыта (уже записанные видят статичный бейдж без отмены),
            // на завершённом кнопок нет.
            var regBtn = '';
            var tnStatus = tVal.status || 'upcoming';

            // Страница турнира открывается сразу на ЛИДЕРБОРДЕ (для любого
            // турнира, а не только активного), а не на списке участников.
            // Явный выбор пользователя (открыл/закрыл панель) не трогаем.
            if (tnLbOpen[tnId] === undefined) {
                tnLbOpen[tnId] = true;
            }
            if (tnStatus === 'active') {
                if (isRegistered) {
                    regBtn = '<span style="font-size:12px;font-weight:700;color:#2ecc71;"><i class="fas fa-check-circle"></i> ' + t('registered_badge') + '</span>';
                } else {
                    regBtn = '<span style="font-size:12px;font-weight:700;color:var(--muted);"><i class="fas fa-lock"></i> ' + (en ? 'Registration closed — tournament in progress' : 'Запись закрыта — турнир идёт') + '</span>';
                }
            } else if (tnStatus === 'completed') {
                if (isRegistered) {
                    regBtn = '<span style="font-size:12px;font-weight:700;color:var(--muted);"><i class="fas fa-check-circle"></i> ' + t('registered_badge') + '</span>';
                }
            } else if (isRegistered) {
                // Подтверждён в составе — бейдж без отмены: из состава
                // игрока снимает только администратор.
                regBtn = '<span style="font-size:12px;font-weight:700;color:#2ecc71;"><i class="fas fa-check-circle"></i> ' + t('registered_badge') + '</span>';
            } else if (isWaitlisted) {
                regBtn = '<button class="btn btn-og btn-sm" data-act="cancelTournamentRegistration" data-arg="' + escapeHtml(tnId) + '" title="' + escapeHtml(en ? 'Remove from waitlist' : 'Убрать из списка ожидания') + '"><i class="fas fa-hourglass-half"></i> ' + (en ? 'On waitlist' : 'В списке ожидания') + '</button>';
            } else {
                regBtn = '<button class="btn btn-g btn-sm" data-act="openTournamentRegModal" data-arg="' + escapeHtml(tnId) + '"><i class="fas fa-user-plus"></i> ' + t('register_tournament_btn') + '</button>';
            }

            html += '<div class="tn-card">';
            html += '<div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:10px;">';
            html += '<div style="flex:1;min-width:200px;"><div class="tn-name">' + escapeHtml(tVal.name || '—') + '</div>';
            html += '<div class="tn-meta"><span><i class="fas fa-calendar"></i> ' + fmtDate((typeof tnDateTs === 'function') ? tnDateTs(tVal.date) : Date.parse(tVal.date)) + '</span></div>';
            html += '<div style="margin-top:8px;font-size:12px;color:var(--muted);">' + formatLabel + escapeHtml(formatsStr) + '</div>';
            html += '<div style="font-size:12px;color:var(--muted);">' + teeLabel + escapeHtml(teesStr) + '</div>';
            if (divisions.length && (typeof getTnGroupsVisible === 'function' ? getTnGroupsVisible() : false)) {
                // Гандикапные группы видны только когда админ включил их
                // отображение для всех (settings/tn_groups_visible).
                html += tnDivsCollapsedHtml(tnId, divisions);
            }
            // Время старта и формат старта (шотган / последовательно с 1-й / 10-й), #8
            html += tnStartMetaHtml(tnId, tVal);
            html += '<div style="font-size:12px;color:var(--gold);font-weight:700;margin-top:6px;"><i class="fas fa-users"></i> ' + t('registered_count') + ': ' + regCount + '</div>';
            html += '</div>';

            html += '<div style="display:flex;flex-direction:column;gap:8px;align-items:flex-end;">';
            html += '<span class="tn-status ' + statusCls + '">' + statusText + '</span>';
            html += regBtn;
            // Кнопка списка участников — теперь с текстом, чтобы было понятно (фикс #6).
            // На АКТИВНОМ турнире список участников скрыт для всех (#10).
            if (tnStatus !== 'active') {
                html += '<button class="btn btn-og btn-sm tn-roster-toggle" title="' + escapeHtml(en ? 'Participants' : 'Список участников') + '" data-act="toggleRosterPanel" data-arg="' + escapeHtml(tnId) + '"><i class="fas fa-list-ul"></i> ' + (en ? 'Participants' : 'Участники') + ' (' + regCount + ')</button>';
            }
            html += '<button class="btn btn-og btn-sm" data-act="toggleTnLb" data-arg="' + escapeHtml(tnId) + '"><i class="fas fa-ranking-star"></i> ' + (en ? 'Live leaderboard' : 'Live-лидерборд') + '</button>';
            if (tnStatus === 'completed' && tnCanSeeProtocol()) {
                // Протокол завершения турнира — только для администратора:
                // уведомление о его доступности и кнопка игрокам не показываются,
                // итоговые результаты они видят в лидерборде.
                html += '<button class="btn btn-g btn-sm" data-act="tnOpenProtocolModal" data-arg="' + escapeHtml(tnId) + '"><i class="fas fa-file-pdf"></i> ' + (en ? 'Results protocol (PDF)' : 'Протокол результатов (PDF)') + '</button>';
            }
            html += '</div>';

            html += '</div>';

            // Пока турнир ИДЁТ (статус «активный»), список участников прячется
            // для всех — актуальные места смотрите в live-лидерборде (#10).
            if (tnStatus !== 'active') {
                // Список участников скрыт ПО УМОЛЧАНИЮ: страница открывается
                // сразу с лидербордом выше; список — по кнопке «Участники».
                var isRosterOpen = tnRosterOpen[tnId] === true; // default false
                html += '<div id="roster-' + escapeHtml(tnId) + '" class="card-scorecard-panel' + (isRosterOpen ? '' : ' hidden') + '" style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border);">';
                html += tnRosterGroupedHtml(tnId, tVal, regPlayers, regCount);
                html += '</div>';
            }

            // Лист ожидания — отдельный от состава: заявившиеся попадают сюда,
            // администратор переносит их в турнир из админ-панели.
            if (tnStatus === 'upcoming' && Object.keys(waitlist).length) {
                html += '<div id="waitlist-' + escapeHtml(tnId) + '" style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border);">';
                html += tnWaitlistedHtml(tnId, waitlist);
                html += '</div>';
            }

            // Внутритурнирный live-лидерборд.
            html += '<div id="tnlb-' + escapeHtml(tnId) + '"' + (tnLbOpen[tnId] ? '' : ' class="hidden"') + ' style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border);"></div>';

            html += '</div>';
        });
        el.innerHTML = html;

        // Восстанавливаем открытые панели после перерисовки.
        Object.keys(tnLbOpen).forEach(function(tnId) {
            if (tnLbOpen[tnId]) {
                ensureTnLbSubscription();
                renderTnLeaderboard(tnId);
            }
        });
}

function toggleRosterPanel(tnId) {
    var panel = tGet('roster-' + tnId);
    if (panel) {
        try {
            var willBeHidden = !panel.classList.contains('hidden');
            panel.classList.toggle('hidden');
            tnRosterOpen[tnId] = !panel.classList.contains('hidden');
        } catch (e) { console.warn("[silent]", e); }
    }
}

function toggleTnLb(tnId) {
    var panel = tGet('tnlb-' + tnId);
    if (!panel) return;
    try {
        panel.classList.toggle('hidden');
        tnLbOpen[tnId] = !panel.classList.contains('hidden');
        if (tnLbOpen[tnId]) {
            ensureTnLbSubscription();
            renderTnLeaderboard(tnId);
        }
    } catch (e) { console.warn("[silent]", e); }
}

// Нормализация ФИО для сопоставления (своя кроха, без внешних зависимостей).
function tnNormName(s) {
    return String(s == null ? '' : s).toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/gi, ' ').replace(/\s+/g, ' ').trim();
}

// Коды ти, пришедшие из хранимых данных, нормализуются по закрытому списку.
// Неизвестные значения не должны попадать ни в option value, ни в HTML.
function tnSafeTeeCodes(values) {
    var codes = [];
    (Array.isArray(values) ? values : []).forEach(function(value) {
        var code = pestovoNormalizeTeeCode(value);
        if (codes.indexOf(code) === -1) codes.push(code);
    });
    return codes.length ? codes : ['wh'];
}

// Значение для inline-обработчика вида onclick="fn('…')": экранирует одновременно
// для JS-строки и для HTML-атрибута. escapeHtml здесь НЕ годится: браузер декодирует
// entity ДО компиляции JS, поэтому &#39; превращается обратно в ' и ломает строку —
// имя игрока с апострофом становилось XSS в лидерборде турнира.
function tnJsStr(v) {
    if (typeof pestovoInlineJsArg === 'function') return pestovoInlineJsArg(v);
    return String(v == null ? '' : v)
        .replace(/\\/g, '\\\\')
        .replace(/'/g, '\\u0027')
        .replace(/"/g, '\\u0022')
        .replace(/</g, '\\x3c')
        .replace(/>/g, '\\x3e')
        .replace(/\r/g, '\\r')
        .replace(/\n/g, '\\n')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029')
        .replace(/&/g, '\\u0026');
}

// Имя записи (состав/ожидание) в виде строки.
function tnRecName(rec) {
    if (!rec) return '';
    if (rec.name) return rec.name;
    return [rec.firstName, rec.middleName, rec.lastName].filter(Boolean).join(' ');
}

// Тот ли это человек, что в записях (strong-совпадение ФИО: порядок слов
// «Фамилия Имя» / «Имя Фамилия» не важен, отчество может отсутствовать).
function tnNameMatchesAny(list, name) {
    if (typeof pestovoNameInList === 'function') {
        return pestovoNameInList(name, list);
    }
    // Fallback без utils.js: точное совпадение после нормализации.
    if (!name || !list) return false;
    var myFull = tnNormName(name);
    if (!myFull) return false;
    for (var k2 in list) {
        if (tnNormName(tnRecName(list[k2])) === myFull) return true;
    }
    return false;
}

function tnFioKey(p, pid) {
    try {
        if (typeof getPlayerFioKey === 'function') {
            return getPlayerFioKey({
                name: p.name || '',
                firstName: p.firstName || '',
                lastName: p.lastName || '',
                middleName: p.middleName || ''
            }) || ('pid:' + pid);
        }
    } catch (e) { console.warn("[silent]", e); }
    return tnNormName(p.name || '') || ('pid:' + pid);
}

// Дедуп заявленных по ФИО (как было) → [{rp, pid}].
function tnDedupeRoster(regPlayers) {
    var seenFio = {};
    var out = [];
    Object.entries(regPlayers || {}).forEach(function(pe) {
        var rpid = pe[0], rp = pe[1] || {};
        if (typeof isPlayerDeleted === 'function') { try { if (isPlayerDeleted(null, rp && rp.name)) return; } catch (e) { console.warn("[silent]", e); } }
        var fioKey = tnFioKey(rp, rpid);
        if (seenFio[fioKey]) return;
        seenFio[fioKey] = true;
        out.push({ rp: rp, pid: rpid });
    });
    return out;
}

// ── Обрезка гандикапа турнира (единая со «Стартом турнира») ──
// Основной источник — tournaments/<id>/hcpCut. Для старых данных, где обрезка
// хранилась только в protocols/<pid>/hcpCut, берём её из последнего протокола.
function tnCutFromProtocols(tnId) {
    if (!tnId || !tnProtocols) return null;
    var best = null, bestTs = -1;
    Object.keys(tnProtocols).forEach(function(pid) {
        var doc = tnProtocols[pid] || {};
        if (doc.tournamentId !== tnId) return;
        if (!doc.hcpCut || typeof doc.hcpCut !== 'object') return;
        var ts = doc.updatedAt || doc.createdAt || 0;
        if (ts >= bestTs) { bestTs = ts; best = doc.hcpCut; }
    });
    return best;
}

function tnTournamentCut(tVal, tnId) {
    if (tVal && tVal.hcpCut && typeof tVal.hcpCut === 'object') return tVal.hcpCut;
    return tnCutFromProtocols(tnId);
}

// Точный гандикап с учётом обрезки (сначала процент, затем максимум по полу).
function tnEffectiveHcp(tVal, tnId, rawHcp, gender) {
    if (rawHcp === '' || rawHcp == null) return rawHcp;
    var cut = tnTournamentCut(tVal, tnId);
    if (!cut) return rawHcp;
    if (typeof tnApplyHcpCut === 'function') {
        try { return tnApplyHcpCut(rawHcp, gender || 'men', cut).effective; } catch (e) { console.warn("[silent]", e); }
    }
    return rawHcp;
}

// Группа по гандикапу с учётом обрезки турнира.
function tnDivisionForHcp(tVal, tnId, rawHcp, gender, memberRef) {
    if (typeof tnFindDivision !== 'function') return null;
    if (rawHcp === '' || rawHcp == null) return null;
    return tnFindDivision(tVal, tnEffectiveHcp(tVal, tnId, rawHcp, gender), gender, memberRef);
}

// Подсказка «✂ 38.5 → 28.0» рядом с HCP, если обрезка изменила гандикап.
function tnCutChipHtml(raw, eff) {
    if (raw == null || raw === '' || eff == null || eff === '') return '';
    var r = parseFloat(raw), e = parseFloat(eff);
    if (isNaN(r) || isNaN(e) || Math.abs(e - r) < 0.049) return '';
    var f = (typeof fmtExactHcp === 'function') ? fmtExactHcp : function(v) { return String(v); };
    var title = ('Обрезка турнира: ' + f(r) + ' → ' + f(e)).replace(/"/g, '&quot;');
    return ' <span class="hcp-chip" style="background:rgba(201,168,76,.14);border-color:rgba(201,168,76,.5);color:var(--gold);font-size:10.5px;" title="' + title + '"><i class="fas fa-scissors"></i> ' + f(r) + ' → ' + f(e) + '</span>';
}

// Список участников, сгруппированный по группам гандикапа турнира.
// Над таблицей — вкладки групп («Все · Мужчины · Девушки · … · Гости»),
// выбранные администратором дивизионы и гости видны отдельными вкладками.
// Строка одного участника для 4 вариантов оформления списка.
function tnRosterPlayerLine(en2, idx, variant, en) {
    var rp = en2.rp, rpid = en2.pid;
    var name = '<strong>' + escapeHtml(privacyDisplayName(rp, rpid)) + '</strong>';
    var hcp = (rp.handicap != null && rp.handicap !== '')
        ? fmtExactHcp(rp.handicap) + tnCutChipHtml(rp.handicap, en2.effHcp) : '—';
    var tee = fmtTeePill(rp.tee);
    if (variant === '2') {
        return '<div class="tn-roster-player-row">' +
            '<div style="color:var(--gold);">' + name + '</div>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap;font-size:12px;color:var(--muted);"><span>HCP: <b style="color:var(--text);">' + hcp + '</b></span><span>' + tee + '</span></div>' +
            '</div>';
    }
    if (variant === '3') {
        return '<div class="tn-roster-player-row">' + name +
            ' <span style="color:var(--muted);font-size:12px;">' + hcp + '</span> ' + tee + '</div>';
    }
    if (variant === '4') {
        return '<tr><td class="lb-card-main">' + name + '</td>' +
            '<td>' + hcp + '</td><td>' + tee + '</td></tr>';
    }
    return '<tr><td data-label="#">' + (idx + 1) + '</td>' +
        '<td class="lb-card-main" style="color:var(--gold);">' + name + '</td>' +
        '<td data-label="HCP">' + hcp + '</td>' +
        '<td data-label="' + (en ? 'Tee' : 'ТИ') + '">' + tee + '</td>' +
        '<td data-label="' + t('date') + '">' + fmtDate(rp.registeredAt) + '</td></tr>';
}

function tnRosterBucketHtml(list, variant, en) {
    if (variant === '2' || variant === '3') {
        var rows = list.map(function(en2) { return tnRosterPlayerLine(en2, 0, variant, en); }).join('');
        return '<div class="tn-roster-group-list">' + rows + '</div>';
    }
    if (variant === '4') {
        return '<div style="overflow-x:auto;"><table class="lb-table lb-cards tn-roster-table"><thead><tr><th>' + t('player') +
            '</th><th>HCP</th><th>' + (en ? 'Tee' : 'ТИ') + '</th></tr></thead><tbody>' +
            list.map(function(en2) { return tnRosterPlayerLine(en2, 0, '4', en); }).join('') +
            '</tbody></table></div>';
    }
    return '<div style="overflow-x:auto;"><table class="lb-table lb-cards"><thead><tr><th>#</th><th>' + t('player') +
        '</th><th>HCP</th><th>' + (en ? 'Tee' : 'ТИ') + '</th><th>' + t('date') + '</th></tr></thead><tbody>' +
        list.map(function(en2, i) { return tnRosterPlayerLine(en2, i, '1', en); }).join('') +
        '</tbody></table></div>';
}

// Список участников, сгруппированный по группам гандикапа турнира.
// Если админ выключил отображение групп (settings/tn_groups_visible),
// список выводится одним плоским блоком. Оформление (4 варианта) выбирает
// администратор в админ-меню (settings/tn_roster_variant) — действует для всех.
function tnRosterGroupedHtml(tnId, tVal, regPlayers, regCount) {
    var en = currentLang === 'en';
    if (!regCount) {
        return '<p style="font-size:12px;color:var(--muted);text-align:center;">' + (en ? 'No registered participants yet' : 'Пока нет зарегистрированных участников') + '</p>';
    }
    var groupsVisible = (typeof getTnGroupsVisible === 'function') ? getTnGroupsVisible() : false;
    var variant = (typeof getTnRosterVariant === 'function') ? getTnRosterVariant() : '1';
    if (['1', '2', '3', '4'].indexOf(String(variant)) === -1) variant = '1';
    var divisions = groupsVisible && (typeof tnNormalizeDivisions === 'function') ? tnNormalizeDivisions(tVal) : [];
    var list = tnDedupeRoster(regPlayers);

    var buckets = [];
    var byDiv = {};
    divisions.forEach(function(d) {
        var b = { div: d, list: [] };
        buckets.push(b);
        byDiv[d.id] = b;
    });
    var unassigned = { div: null, list: [] };
    var guests = { div: null, list: [], guestTab: true };

    list.forEach(function(en2) {
        var rp = en2.rp;
        var hcp = (rp.handicap != null && rp.handicap !== '') ? rp.handicap : null;
        var gender = rp.gender || 'men';
        en2.effHcp = (hcp != null) ? tnEffectiveHcp(tVal, tnId, hcp, gender) : null;
        var div = divisions.length && (typeof tnFindDivision === 'function')
            ? tnFindDivision(tVal, en2.effHcp, gender, { pid: en2.pid, name: rp.name || '' })
            : null;
        if (div && byDiv[div.id]) byDiv[div.id].list.push(en2);
        else unassigned.list.push(en2);
        if (tnIsGuestRoster(rp)) guests.list.push(en2);
    });
    if (unassigned.list.length) buckets.push(unassigned);

    // ПО ДЕФОЛТУ список — ПО ГАНДИКАПУ (меньший выше), а не по алфавиту.
    if (typeof tnSortByHandicap === 'function') {
        tnSortByHandicap(list);
        buckets.forEach(function(b) { tnSortByHandicap(b.list); });
        tnSortByHandicap(guests.list);
    }

    if (!groupsVisible) {
        return '<div class="tn-roster-v' + variant + '">' + tnRosterBucketHtml(list, variant, en) + '</div>';
    }

    var tabs = [{ key: 'all', label: en ? 'All' : 'Все', count: list.length, icon: 'fa-layer-group' }];
    buckets.forEach(function(b, bi) {
        if (!b.list.length) return;
        tabs.push({
            key: b.div ? (b.div.id || ('d' + bi)) : '__none',
            label: b.div ? (b.div.name || (en ? 'Group' : 'Группа')) : (en ? 'Without group' : 'Без группы'),
            count: b.list.length,
            icon: b.div ? (b.div.gender === 'women' ? 'fa-venus' : b.div.gender === 'men' ? 'fa-mars' : 'fa-layer-group') : 'fa-user-group'
        });
    });
    var hasGuestDiv = divisions.some(function(d) { return /гост|guest/i.test(String(d.name || '')); });
    if (guests.list.length && !hasGuestDiv) {
        tabs.push({ key: '__guests', label: en ? 'Guests' : 'Гости', count: guests.list.length, icon: 'fa-user-tie' });
    }

    var shown = tnFilterByTab(tnId, buckets, guests.list).show.filter(function(b) { return b.list.length > 0; });
    if (!shown.length) shown = buckets.filter(function(b) { return b.list.length > 0; });

    var html = '<div class="tn-roster-v' + variant + '">';
    html += tnTabsHtml(tnId, tabs);
    if (shown.length > 1) {
        html += '<div class="tn-groups-toggle">' +
            '<button type="button" class="btn btn-og btn-sm" data-act="toggleTnAllGroups" data-arg="' + escapeHtml(tnId) + '" data-arg2="roster" data-arg3="true"><i class="fas fa-angles-down"></i> ' + (en ? 'Expand all' : 'Развернуть все') + '</button>' +
            '<button type="button" class="btn btn-og btn-sm" data-act="toggleTnAllGroups" data-arg="' + escapeHtml(tnId) + '" data-arg2="roster" data-arg3="false"><i class="fas fa-angles-up"></i> ' + (en ? 'Collapse all' : 'Свернуть все') + '</button>' +
            '</div>';
    }
    shown.forEach(function(b) {
        var divId = b.guestTab ? '__guests' : (b.div ? (b.div.id || '') : '__none');
        var isOpen = tnGroupIsOpen(tnId, 'roster', divId, true);
        html += '<div class="tn-group' + (isOpen ? ' open' : '') + '">';
        html += '<button type="button" class="tn-group-head" data-tn="' + escapeHtml(tnId) + '" data-ctx="roster" data-div="' + escapeHtml(divId) + '" data-act="toggleTnGroupEl" data-self="1">' + tnGroupHeadHtml(b, en) + '</button>';
        html += '<div class="tn-group-body' + (isOpen ? '' : ' tn-collapsed') + '">';
        html += tnRosterBucketHtml(b.list, variant, en);
        html += '</div></div>';
    });
    html += '</div>';
    return html;
}

// ==========================================
// ВНУТРИТУРНИРНЫЙ LIVE-ЛИДЕРБОРД
// Одна общая подписка на раунды + перерисовка открытых панелей.
// ==========================================
function ensureTnLbSubscription() {
    if (tnLbSubscribed) return;
    if (typeof db === 'undefined' || !db || typeof bindRealtimeValue !== 'function') return;
    tnLbSubscribed = true;
    bindRealtimeValue('tn-lb-rounds', db.ref('rounds'), function(sn) {
        tnLbRounds = (sn && sn.val && sn.val()) || {};
        Object.keys(tnLbOpen).forEach(function(tnId) {
            if (tnLbOpen[tnId]) renderTnLeaderboard(tnId);
        });
    });
}

// Место в лидерборде: медали для топ-3, #N — дальше, «—» без результатов.
function tnLbPosMedal(en2) {
    var p = en2.position;
    if (p === null || p === undefined) return '';
    return p === 1 ? '🥇' : p === 2 ? '🥈' : p === 3 ? '🥉' : '';
}
function tnLbPosHtml(en2, hashPrefix) {
    var p = en2.position;
    if (p === null || p === undefined) return '<span class="tn-no-rank">—</span>';
    var medal = tnLbPosMedal(en2);
    if (medal) return medal;
    return (hashPrefix ? '#' : '') + p;
}

function tnLbSort(a, b) {
    // Игроки без результатов — ПО ГАНДИКАПУ (по умолчанию), а не по алфавиту.
    if (a.netToPar === null && b.netToPar === null) return tnLbHcpTieSort(a, b);
    if (a.netToPar === null) return 1;
    if (b.netToPar === null) return -1;
    if (a.netToPar !== b.netToPar) return a.netToPar - b.netToPar;
    var at = a.toPar === null ? 999 : a.toPar, bt = b.toPar === null ? 999 : b.toPar;
    if (at !== bt) return at - bt;
    return tnLbHcpTieSort(a, b);
}

// Тир-брейк: сначала гандикап (меньший выше), потом ФИО.
function tnLbHcpTieSort(a, b) {
    var ha = (typeof tnHcpSortValue === 'function') ? tnHcpSortValue(a) : null;
    var hb = (typeof tnHcpSortValue === 'function') ? tnHcpSortValue(b) : null;
    if (ha === null && hb === null) return (a.name || '').localeCompare(b.name || '');
    if (ha === null) return 1;
    if (hb === null) return -1;
    if (ha !== hb) return ha - hb;
    return (a.name || '').localeCompare(b.name || '');
}

// Выбор пола во вкладах лидерборда (вид 2 «По полу»): «all» | «men» | «women».
// Выбранное значение переживает перерисовки и перезагрузку.
var tnGenderSel = {};
try { tnGenderSel = JSON.parse(localStorage.getItem('pestovo_tn_gender_sel') || '{}') || {}; } catch(e) { tnGenderSel = {}; }
function tnGetGenderSel(tnId) { return tnGenderSel[tnId] || 'all'; }
function tnSetGenderSel(tnId, key) {
    tnGenderSel[tnId] = key || 'all';
    try { localStorage.setItem('pestovo_tn_gender_sel', JSON.stringify(tnGenderSel)); } catch (e) { console.warn("[silent]", e); }
    if (tnLbOpen[tnId] && typeof renderTnLeaderboard === 'function') renderTnLeaderboard(tnId);
}

// Вкладки «Все · Мужчины · Девушки» (вид разделения по полу №2).
function tnGenderTabsHtml(tnId, allCount, menCount, womenCount) {
    var en = currentLang === 'en';
    var cur = tnGetGenderSel(tnId);
    var defs = [
        { key: 'all', label: en ? 'All' : 'Все', count: allCount, icon: 'fa-layer-group' },
        { key: 'men', label: en ? 'Men' : 'Мужчины', count: menCount, icon: 'fa-mars' },
        { key: 'women', label: en ? 'Women' : 'Девушки', count: womenCount, icon: 'fa-venus' }
    ];
    var html = '<div class="tn-tabs" role="tablist" style="margin-bottom:10px;">';
    defs.forEach(function(t) {
        var active = (t.key === cur);
        html += '<button type="button" role="tab" class="tn-tab' + (active ? ' active' : '') + '"' +
            ' aria-selected="' + (active ? 'true' : 'false') + '"' +
            ' data-act="tnSetGenderSel" data-arg="' + escapeHtml(tnId) + '" data-arg2="' + escapeHtml(t.key) + '">' +
            '<i class="fas ' + t.icon + '"></i> ' + escapeHtml(t.label) +
            '<span class="tn-tab-count">' + t.count + '</span></button>';
    });
    html += '</div>';
    return html;
}

// Раздельная таблица одного пола (вид разделения по полу №3):
// свои места, свой подсчёт.
function tnGenderBoardHtml(tnId, en, title, icon, list) {
    var html = '<div class="tn-group open">';
    html += '<div class="tn-group-head" style="cursor:default;">' +
        '<i class="fas ' + icon + ' tn-group-ico"></i>' +
        '<b class="tn-group-title">' + escapeHtml(title) + '</b>' +
        '<span class="tn-group-count">' + list.length + '</span></div>';
    html += '<div class="tn-group-body">';
    if (!list.length) {
        html += '<p style="font-size:12px;color:var(--muted);text-align:center;">' +
            (en ? 'No players of this gender yet' : 'Игроков этой категории пока нет') + '</p>';
    } else {
        html += '<div style="overflow-x:auto;"><table class="lb-table tn-lb-table"><thead><tr><th>#</th><th>' + t('player') + '</th>' +
            (en ? '<th>Thru</th>' : '<th>Лунки</th>') + '<th>' + (en ? 'Gross</th>' : '<th>Гросс</th>') + '<th>±</th><th>' +
            (en ? 'Net</th>' : '<th>Нетто</th>') + '<th>' + (en ? 'Stbl</th>' : '<th>Стбл</th>') + '</tr></thead><tbody>';
        list.forEach(function(en2) {
            var posHtml = tnLbPosHtml(en2, true);
            var thru = en2.holes > 0 ? en2.holes + '/' + en2.holeCount : '—';
            html += '<tr><td><strong style="color:var(--gold);">' + posHtml + '</strong></td>' +
                '<td class="lb-card-main"><strong style="color:var(--white);">' + escapeHtml(en2.dispName) + '</strong>' +
                (en2.live ? ' <span class="tn-lb-live" style="font-size:10px;">●</span>' : '') + '</td>' +
                '<td>' + thru + '</td>' +
                '<td>' + (en2.holes > 0 ? en2.gross : '—') + '</td>' +
                '<td><strong class="' + scoreClass(en2.toPar) + '">' + fmtScore(en2.toPar) + '</strong></td>' +
                '<td>' + (en2.netToPar === null ? '—' : en2.net + ' (' + fmtScore(en2.netToPar) + ')') + '</td>' +
                '<td>' + (en2.holes > 0 ? en2.stbl : '—') + '</td></tr>';
        });
        html += '</tbody></table></div>';
    }
    html += '</div></div>';
    return html;
}

// Состояние командных раундов турнира (Скрембл / Texas Scramble /
// Greensomes) — тот же компактный вид, что и матчевые полосы (v1.193.0).
// Возвращает '' для турниров без командных раундов.
function tnTeamBoardHtml(teamRounds, en) {
    if (!teamRounds || !teamRounds.length || typeof pestovoRoundStateStripHTML !== 'function') return '';
    var html = '<div style="margin-top:12px;padding:12px;border:1px solid rgba(201,168,76,.45);border-radius:10px;background:rgba(201,168,76,.06);">';
    html += '<div style="font-size:13px;font-weight:800;color:var(--gold);margin-bottom:6px;"><i class="fas fa-people-group"></i> ' +
        (en ? 'Team rounds — current state' : 'Командные раунды — текущее состояние') + '</div>';
    teamRounds.forEach(function(r) {
        var label = r.roundName || r.protocolName || ((en ? 'Round' : 'Раунд') + (r.groupNo ? ' ' + r.groupNo : ''));
        var strip = pestovoRoundStateStripHTML(r);
        if (!strip) return;
        html += '<div style="font-size:11px;color:var(--muted);font-weight:700;margin:6px 0 4px;">' + escapeHtml(label) + '</div>' +
            '<div class="lwl-mp-strip" style="margin:0;">' + strip + '</div>';
    });
    html += '</div>';
    return html;
}

// Блок результатов MATCH PLAY (1v1 / 2v2) в лидерборде турнира:
// матчи по раундам (кто с кем, текущий счёт лунок) + сводка W/L.
function tnMatchBoardHtml(matchRounds, en) {
    if (typeof pestovoRoundMatches !== 'function') return '';
    var html = '<div style="margin-top:12px;padding:12px;border:1px solid rgba(201,168,76,.45);border-radius:10px;background:rgba(201,168,76,.06);">';
    html += '<div style="font-size:13px;font-weight:800;color:var(--gold);margin-bottom:4px;"><i class="fas fa-users"></i> ' +
        (en ? 'Match Play — match results' : 'Match Play — результаты матчей') + '</div>';
    html += '<div style="font-size:11px;color:var(--muted);margin-bottom:6px;">' +
        (en ? 'A hole is won by the side with fewer strokes (team — best ball of the pair).' : 'Лунку выигрывает сторона с меньшим числом ударов (команда — лучший удар пары).') + '</div>';

    var summary = Object.create(null);
    matchRounds.forEach(function(r) {
        var label = r.roundName || r.protocolName || ((en ? 'Round' : 'Раунд') + (r.groupNo ? ' ' + r.groupNo : ''));
        var labelTxt = label + (r.startTime ? ' · ' + fmtTime(r.startTime) : '');
        var matches = pestovoRoundMatches(r);
        html += '<div style="font-size:12px;color:var(--muted);font-weight:700;margin-top:8px;">' + escapeHtml(labelTxt) +
            (r.format === 'Match Play 2v2' ? ' <span style="font-weight:400;">· 2×2</span>' : '') + '</div>';
        if (!matches.length) {
            html += '<div style="font-size:12px;color:var(--muted);padding-left:8px;">' +
                (en ? 'No pairs in this round yet' : 'В раунде пока нет пар') + '</div>';
            return;
        }
        matches.forEach(function(m) {
            var st = m.status;
            var stateCls = st.state === 'final' ? '#2ecc71' : (st.state === 'dormie' ? '#e05a4a' : 'var(--muted)');
            [m.a, m.b].forEach(function(side) {
                side.forEach(function(p) {
                    summary[p.pid] = summary[p.pid] || { name: p.name, w: 0, l: 0 };
                });
            });
            if (st.state === 'final' && st.lead) {
                (st.lead > 0 ? m.a : m.b).forEach(function(p) { summary[p.pid].w++; });
                (st.lead > 0 ? m.b : m.a).forEach(function(p) { summary[p.pid].l++; });
            }
            html += '<div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:6px 10px;margin-top:4px;background:rgba(0,0,0,.25);border-radius:8px;font-size:13px;align-items:center;">';
            html += '<span style="font-weight:700;color:var(--text);">' + escapeHtml(m.sideAName) +
                ' <span style="color:var(--muted);font-weight:400;">vs</span> ' + escapeHtml(m.sideBName) + '</span>';
            html += '<span style="font-weight:800;color:' + stateCls + ';">' + escapeHtml(st.statusText) +
                ' <span style="font-weight:400;color:var(--muted);font-size:11px;">(' + st.holesDone + '/' + st.holeCount + ')</span></span>';
            html += '</div>';
        });
    });

    // Сводка W/L по турниру (если матчей больше одного).
    if (matchRounds.length > 1 || Object.keys(summary).length > 2) {
        var rows = Object.values(summary);
        rows.sort(function(a, b) { return (b.w - a.w) || (a.l - b.l) || a.name.localeCompare(b.name); });
        if (rows.length) {
            html += '<div style="font-size:12px;font-weight:700;color:var(--muted);margin-top:10px;">' +
                (en ? 'Tournament record (finished matches)' : 'Итоги турнира (завершённые матчи)') + '</div>';
            html += '<div style="overflow-x:auto;"><table class="lb-table tn-lb-table" style="margin-top:4px;"><thead><tr><th>' +
                t('player') + '</th><th>W</th><th>L</th></tr></thead><tbody>';
            rows.forEach(function(r) {
                html += '<tr><td class="lb-card-main">' + escapeHtml(r.name) + '</td>' +
                    '<td style="color:#2ecc71;font-weight:800;">' + r.w + '</td>' +
                    '<td style="color:#e05a4a;font-weight:800;">' + r.l + '</td></tr>';
            });
            html += '</tbody></table></div>';
        }
    }
    html += '</div>';
    return html;
}

function renderTnLeaderboard(tnId) {
    var panel = tGet('tnlb-' + tnId);
    if (!panel) return;
    var en = currentLang === 'en';
    var tVal = tnCache[tnId];
    if (!tVal) { panel.innerHTML = ''; return; }
    if (tnLbRounds === null) {
        ensureTnLbSubscription();
        panel.innerHTML = '<p style="font-size:12px;color:var(--muted);text-align:center;">' + (en ? 'Loading scores…' : 'Загрузка счёта…') + '</p>';
        return;
    }

    var divisions = (typeof tnNormalizeDivisions === 'function') ? tnNormalizeDivisions(tVal) : [];
    var agg = {};
    var anyLive = false;

    var nowTs = Date.now();
    var roundIsLive = function(r) {
        if (!r) return false;
        if (r.status === 'active') return true;
        return (typeof isRoundOpenForScoring === 'function')
            ? (String(r.status || '') === 'scheduled' && isRoundOpenForScoring(r, nowTs))
            : false;
    };
    Object.keys(tnLbRounds).forEach(function(rid) {
        var r = tnLbRounds[rid] || {};
        if (r.tournamentId !== tnId) return;
        if (roundIsLive(r)) anyLive = true;
        var order = (typeof getRoundOrder === 'function') ? getRoundOrder(r) : undefined;
        var players = (typeof dedupeRoundPlayersByFio === 'function') ? dedupeRoundPlayersByFio(r.players || {}) : (r.players || {});
        Object.keys(players).forEach(function(pid) {
            var p = players[pid] || {};
            if (typeof isPlayerDeleted === 'function') { try { if (isPlayerDeleted(pid, p.name)) return; } catch (e) { console.warn("[silent]", e); } }
            var key = (pid != null && String(pid) !== '') ? String(pid) : tnFioKey(p, pid);
            var stats;
            try {
                stats = calcRoundStats(p.scores || {}, p.fieldHcp || 0, p.exactHcp || 0, order);
            } catch(e){ return; }
            var cur = agg[key];
            if (!cur) {
                cur = agg[key] = {
                    key: key, pid: pid, name: p.name || '—',
                    gender: p.gender || '', tee: p.tee || r.tee || '',
                    hcpRaw: (p.exactHcpRaw != null ? p.exactHcpRaw : (p.exactHcp != null ? p.exactHcp : (p.handicap != null ? p.handicap : null))),
                    hcpPlayed: (p.exactHcp != null ? p.exactHcp : null),
                    fieldHcp: (p.fieldHcp != null ? p.fieldHcp : null),
                    isGuest: tnIsGuestPlayer(pid, p),
                    gross: 0, parPlayed: 0, net: 0, stbl: 0, holes: 0, holeCount: 0, live: false, upd: 0,
                    rounds: []
                };
            }
            var markerName = '';
            if (r.markerAssignments && r.markerAssignments[pid]) {
                var mtid = r.markerAssignments[pid].targetId;
                markerName = r.markerAssignments[pid].targetName ||
                    (r.players && r.players[mtid] ? (r.players[mtid].name || '') : '');
            }
            if (!markerName && p.markedBy && r.players && r.players[p.markedBy]) markerName = r.players[p.markedBy].name || '';
            cur.rounds.push({
                rid: rid,
                round: r,
                scores: p.scores || {},
                fieldHcp: p.fieldHcp || 0,
                exactHcp: p.exactHcp,
                exactHcpRaw: p.exactHcpRaw,
                tee: p.tee || r.tee || '',
                label: (r.roundName || r.protocolName || t('round') + ' ' + rid),
                groupNo: r.groupNo || null,
                startHole: r.startHole || 1,
                startTime: r.startTime || null,
                markerName: markerName,
                status: r.status || 'active',
                played: stats.holesPlayed || 0
            });
            cur.gross += stats.gross || 0;
            cur.parPlayed += stats.parPlayed || 0;
            cur.net += stats.net || 0;
            cur.stbl += stats.stablefordField || 0;
            cur.holes += stats.holesPlayed || 0;
            cur.holeCount += order ? order.length : 18;
            if (roundIsLive(r) && stats.holesPlayed > 0) cur.live = true;
            var ts = r.updatedAt || r.createdAt || 0;
            if (ts > cur.upd) cur.upd = ts;
            if (!cur.tee) cur.tee = p.tee || r.tee || '';
            if (!cur.gender && p.gender) cur.gender = p.gender;
        });
    });

    var list = Object.keys(agg).map(function(k) { return agg[k]; });
    if (!list.length) {
        panel.innerHTML = '<p style="font-size:12px;color:var(--muted);text-align:center;">' +
            (en ? 'No scores yet — results will appear here live as soon as the game starts.' : 'Счёта пока нет — результаты появятся здесь live, как только начнётся игра.') + '</p>';
        return;
    }

    var regByFio = {};
    Object.keys(tVal.registeredPlayers || {}).forEach(function(uid) {
        var rp = tVal.registeredPlayers[uid] || {};
        regByFio[tnNormName(rp.name || '')] = rp;
    });
    list.forEach(function(en2) {
        var rp = (tVal.registeredPlayers || {})[en2.pid] || regByFio[tnNormName(en2.name)] || {};
        var hcp = (rp.handicap != null && rp.handicap !== '') ? rp.handicap : en2.hcpRaw;
        var gender = (typeof pestovoNormGender === 'function')
            ? pestovoNormGender(rp.gender || en2.gender || 'men')
            : (rp.gender || en2.gender || 'men');
        en2.gender = gender;
        en2.div = tnDivisionForHcp(tVal, tnId, hcp, gender, { pid: en2.pid, name: en2.name || '' });
        en2.toPar = en2.holes > 0 ? en2.gross - en2.parPlayed : null;
        en2.netToPar = en2.holes > 0 ? en2.net - en2.parPlayed : null;
        en2.dispName = privacyDisplayName({ name: en2.name }, en2.pid);
        if (tnIsGuestRoster(rp) || en2.isGuest) en2.isGuest = true;
        en2.rp = rp;
    });

    // ── MATCH PLAY (1v1 / 2v2): матчи раундов и их результаты ──
    // Раунды турнира в матче формате считаются отдельно от зачёта на
    // удары: победитель = тот, кто взял больше лунок (команда — best ball).
    var matchRounds = [];
    // Командные раунды (скрембл и т.п.) — не матч и не зачёт на удары:
    // для них тоже показываем текущее состояние (v1.193.0).
    var teamRounds = [];
    var strokeRoundExists = false;
    Object.keys(tnLbRounds).forEach(function(rid) {
        var r = tnLbRounds[rid] || {};
        if (r.tournamentId !== tnId) return;
        if (typeof pestovoIsMatchFormat === 'function' && pestovoIsMatchFormat(r.format)) {
            matchRounds.push(r);
        } else if (typeof pestovoFormatType === 'function' && pestovoFormatType(r.format) === 'team') {
            if (r.status !== 'scheduled') teamRounds.push(r);
        } else if (r.status === 'active' || r.status === 'completed') {
            strokeRoundExists = true;
        }
    });
    matchRounds.sort(function(a, b) {
        return (a.startTime || a.createdAt || 0) - (b.startTime || b.createdAt || 0);
    });
    var onlyMatch = matchRounds.length > 0 && !strokeRoundExists;

    // Итоги матчей по игроку (W/L) — только завершённые матчи.
    var matchRecord = {};
    matchRounds.forEach(function(r) {
        (typeof pestovoRoundMatches === 'function' ? pestovoRoundMatches(r) : []).forEach(function(m) {
            if (!m.status || m.status.state !== 'final' || !m.status.lead) return;
            var won = m.status.lead > 0 ? m.a : m.b;
            var lost = m.status.lead > 0 ? m.b : m.a;
            won.forEach(function(p) {
                matchRecord[p.pid] = matchRecord[p.pid] || { w: 0, l: 0 };
                matchRecord[p.pid].w++;
            });
            lost.forEach(function(p) {
                matchRecord[p.pid] = matchRecord[p.pid] || { w: 0, l: 0 };
                matchRecord[p.pid].l++;
            });
        });
    });
    list.forEach(function(en2) {
        var rec = matchRecord[en2.pid];
        en2.matchW = rec ? rec.w : 0;
        en2.matchL = rec ? rec.l : 0;
    });

    // ── РАЗДЕЛЕНИЕ ПО ПОЛУ (3 вида, выбирает админ) ──
    // '1' — смешанный лидерборд; '2' — вкладки Все/Мужчины/Девушки с
    // отдельным счётом мест; '3' — два раздельных лидерборда.
    var gs = (typeof getTnGenderSplit === 'function') ? getTnGenderSplit() : '1';
    var menList = list.filter(function(e) { return e.gender !== 'women'; });
    var womenList = list.filter(function(e) { return e.gender === 'women'; });
    var genderSplitMode = (gs === '2' || gs === '3');

    // Места считаются только среди игроков с результатами. Игроки без
    // единственной лунки получают «—» и не занимают первых мест.
    function tnAssignPositions(arr) {
        var scored = arr.filter(function(e) { return e.holes > 0; });
        scored.forEach(function(e, i) {
            if (i === 0 || e.netToPar !== scored[i - 1].netToPar || e.toPar !== scored[i - 1].toPar) e.position = i + 1;
            else e.position = scored[i - 1].position;
        });
        arr.forEach(function(e) { if (!(e.holes > 0)) e.position = null; });
    }

    var mainList = list;
    var genderTabKey = 'all';
    if (gs === '3') {
        // Раздельные таблицы: места внутри каждого пола (повторно
        // назначаются ещё перед отрисовкой, чтобы общий «all»-счёт
        // их не затёр).
        menList.sort(tnLbSort);
        tnAssignPositions(menList);
        womenList.sort(tnLbSort);
        tnAssignPositions(womenList);
    } else if (gs === '2') {
        genderTabKey = tnGetGenderSel(tnId);
        if (genderTabKey === 'men') mainList = menList;
        else if (genderTabKey === 'women') mainList = womenList;
        else mainList = list;
    }

    var buckets = [];
    var byDiv = {};
    divisions.forEach(function(d) {
        var b = { div: d, list: [] };
        buckets.push(b);
        byDiv[d.id] = b;
    });
    var unassigned = { div: null, list: [] };
    var guests = { div: null, list: [], guestTab: true };
    mainList.forEach(function(en2) {
        if (en2.div && byDiv[en2.div.id]) byDiv[en2.div.id].list.push(en2);
        else unassigned.list.push(en2);
        if (en2.isGuest) guests.list.push(en2);
    });
    if (unassigned.list.length) buckets.push(unassigned);

    var lbTabs = [{ key: 'all', label: en ? 'All' : 'Все', count: mainList.length, icon: 'fa-layer-group' }];
    buckets.forEach(function(b, bi) {
        if (!b.list.length) return;
        lbTabs.push({
            key: b.div ? (b.div.id || ('d' + bi)) : '__none',
            label: b.div ? (b.div.name || (en ? 'Group' : 'Группа')) : (en ? 'Without group' : 'Без группы'),
            count: b.list.length,
            icon: b.div ? (b.div.gender === 'women' ? 'fa-venus' : b.div.gender === 'men' ? 'fa-mars' : 'fa-layer-group') : 'fa-user-group'
        });
    });
    var lbHasGuestDiv = divisions.some(function(d) { return /гост|guest/i.test(String(d.name || '')); });
    if (guests.list.length && !lbHasGuestDiv) {
        lbTabs.push({ key: '__guests', label: en ? 'Guests' : 'Гости', count: guests.list.length, icon: 'fa-user-tie' });
    }
    var statusLine = anyLive
        ? '<span class="tn-lb-live"><span class="tn-lb-dot"></span>' + (en ? 'LIVE — scores update instantly' : 'LIVE — счёт обновляется мгновенно') + '</span>'
        : (tVal.status === 'completed'
            ? '<span style="font-size:12px;color:#2ecc71;font-weight:700;">✅ ' + (en ? 'Final results' : 'Итоговые результаты') + '</span>'
            : '<span style="font-size:12px;color:var(--muted);">' + (en ? 'Last published scores' : 'Последние опубликованные счета') + '</span>');

    var lbVariant = '1';
    try { lbVariant = (typeof getTnLbVariant === 'function') ? getTnLbVariant() : '1'; } catch(e) { lbVariant = '1'; }
    if (['1','2','3','4','5'].indexOf(String(lbVariant)) === -1) lbVariant = '1';

    var html = '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;"><strong style="color:var(--gold);font-size:15px;"><i class="fas fa-ranking-star"></i> ' +
        (en ? 'Tournament leaderboard' : 'Лидерборд турнира') + '</strong>' + statusLine +
        '<span style="margin-left:auto;font-size:11px;color:var(--muted);background:rgba(201,168,76,0.12);padding:2px 8px;border-radius:10px;border:1px solid rgba(201,168,76,0.25);">Вариант ' + lbVariant + '/5</span></div>';

    // «Все» — один общий блок без групп (#9). Конкретную группу смотрят,
    // выбрав её вкладкой: тогда показываются только её участники.
    // Если админ выключил группы — вкладок и заголовков групп нет вообще.
    var groupsVisibleLB = (typeof getTnGroupsVisible === 'function') ? getTnGroupsVisible() : false;
    var curLbTab = groupsVisibleLB ? tnGetTab(tnId) : 'all';
    var allSorted = mainList.slice().sort(tnLbSort);
    // Общий (смешанный) пересчёт мест — не для вида 3: там свои места
    // внутри каждого пола, и смешанный их затрёт.
    if (curLbTab === 'all') {
        buckets = [{ div: null, list: allSorted, singleAll: true }];
    }
    var lbShown = curLbTab === 'all'
        ? buckets.filter(function(b) { return b.list.length > 0; })
        : tnFilterByTab(tnId, buckets, guests.list).show.filter(function(b) { return b.list.length > 0; });
    if (!lbShown.length) lbShown = buckets.filter(function(b) { return b.list.length > 0; });
    // Одна и та же запись игрока используется таблицей и модальным окном.
    // Проставляем место только после выбора видимой группы.
    if (gs !== '3') lbShown.forEach(function(b) { tnAssignPositions(b.list.sort(tnLbSort)); });
    tnScBuildCards(tnId, tVal, list);
    if (groupsVisibleLB && gs !== '3') html += tnTabsHtml(tnId, lbTabs);

    // Вид по полу №2 — вкладки «Все / Мужчины / Девушки»: места считаются
    // отдельно внутри выбранного пола (mainList уже отфильтрован).
    if (gs === '2') html += tnGenderTabsHtml(tnId, list.length, menList.length, womenList.length);

    // Результаты Match Play (1v1 / 2v2) — отдельный блок со счётом матчей.
    if (matchRounds.length) html += tnMatchBoardHtml(matchRounds, en);
    // Состояние командных раундов — компактными полосами.
    if (teamRounds.length) html += tnTeamBoardHtml(teamRounds, en);

    // Чисто матчевый турнир — зачёт на удары не применяется.
    if (onlyMatch) {
        panel.innerHTML = html;
        return;
    }

    // Вид по полу №3 — раздельные таблицы «Мужчины» и «Девушки» рядом.
    if (gs === '3') {
        // Места внутри каждого пола назначаем прямо перед отрисовкой.
        menList.sort(tnLbSort);
        tnAssignPositions(menList);
        womenList.sort(tnLbSort);
        tnAssignPositions(womenList);
        html += '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(330px,1fr));gap:12px;margin-top:8px;">';
        html += tnGenderBoardHtml(tnId, en, en ? 'Men' : 'Мужчины', 'fa-mars', menList);
        html += tnGenderBoardHtml(tnId, en, en ? 'Women' : 'Девушки', 'fa-venus', womenList);
        html += '</div>';
        panel.innerHTML = html;
        return;
    }

    if (groupsVisibleLB && lbShown.length > 1 && curLbTab !== 'all') {
        html += '<div class="tn-groups-toggle">' +
            '<button type="button" class="btn btn-og btn-sm" data-act="toggleTnAllGroups" data-arg="' + escapeHtml(tnId) + '" data-arg2="lb" data-arg3="true"><i class="fas fa-angles-down"></i> ' + (en ? 'Expand all' : 'Развернуть все') + '</button>' +
            '<button type="button" class="btn btn-og btn-sm" data-act="toggleTnAllGroups" data-arg="' + escapeHtml(tnId) + '" data-arg2="lb" data-arg3="false"><i class="fas fa-angles-up"></i> ' + (en ? 'Collapse all' : 'Свернуть все') + '</button>' +
            '</div>';
    }
    html += '<div class="tn-lb-variant tn-lb-v' + lbVariant + '"' + (curLbTab === 'all' ? ' data-single="1"' : '') + '>';
    lbShown.forEach(function(b, bi) {
        b.list.sort(tnLbSort);
        var lbDivId = b.guestTab ? '__guests' : (b.div ? (b.div.id || ('d' + bi)) : '__none');
        var lbOpen = tnGroupIsOpen(tnId, 'lb', lbDivId, true);
        // Заголовок есть и во вкладке «Все» («Все участники»), и у отдельных
        // групп; сворачиваемым он является только для конкретной группы.
        var showHead = groupsVisibleLB;
        html += '<div class="tn-group' + (lbOpen || !showHead ? ' open' : '') + '">';
        if (showHead) {
            html += '<button type="button" class="tn-group-head" data-tn="' + escapeHtml(tnId) + '" data-ctx="lb" data-div="' + escapeHtml(lbDivId) + '" data-act="toggleTnGroupEl" data-self="1">' + tnGroupHeadHtml(b, en) + '</button>';
        }
        html += '<div class="tn-group-body' + ((lbOpen || !showHead) ? '' : ' tn-collapsed') + '">';

        if (lbVariant === '3') {
            html += '<div class="tn-lb-cards-grid">';
            b.list.forEach(function(en2, i) {
                var posHtml = tnLbPosHtml(en2, true);
                var fioKey = tnJsStr(en2.key || tnFioKey({ name: en2.name }, en2.pid));
                var thru = en2.holes > 0 ? en2.holes + '/' + en2.holeCount : '—';
                html += '<div class="tn-lb-card" data-act="tnScOpen" data-arg="' + escapeHtml(tnId) + '" data-arg2="' + escapeHtml(fioKey) + '">';
                html += '<div class="tn-lb-card-top"><span class="tn-lb-card-pos">' + posHtml + '</span>' +
                    (en2.live ? '<span class="tn-lb-live"><span class="tn-lb-dot"></span>LIVE</span>' : '') +
                    '<span class="tn-lb-card-thru">' + thru + '</span></div>';
                html += '<div class="tn-lb-card-name">' + escapeHtml(en2.dispName) + '</div>';
                html += '<div class="tn-lb-card-scores">';
                html += '<div class="tn-lb-card-score"><span>' + (en ? 'Gross' : 'Гросс') + '</span><b>' + (en2.holes>0?en2.gross:'—') + '</b></div>';
                html += '<div class="tn-lb-card-score tn-lb-card-toPar"><span>±</span><b class="' + scoreClass(en2.toPar) + '">' + fmtScore(en2.toPar) + '</b></div>';
                html += '<div class="tn-lb-card-score"><span>' + (en ? 'Net' : 'Нетто') + '</span><b>' + (en2.netToPar===null?'—':en2.net+' ('+fmtScore(en2.netToPar)+')') + '</b></div>';
                html += '<div class="tn-lb-card-score"><span>' + (en ? 'Stbl' : 'Стбл') + '</span><b style="color:var(--gold);">' + (en2.holes>0?en2.stbl:'—') + '</b></div>';
                html += '</div>';
                html += '<div class="tn-lb-card-foot"><span>' + fmtTeePill(en2.tee) + '</span><span><i class="fas fa-table-list"></i> ' + (en ? 'Card' : 'Карточка') + '</span></div>';
                html += '</div>';
            });
            html += '</div>';
        } else if (lbVariant === '5') {
            html += '<div class="tn-lb-live-list">';
            b.list.forEach(function(en2, i) {
                var posHtml = tnLbPosHtml(en2, false);
                var fioKey = tnJsStr(en2.key || tnFioKey({ name: en2.name }, en2.pid));
                var progress = Math.min(100, Math.round((en2.holes/en2.holeCount)*100));
                var toParCls = scoreClass(en2.toPar);
                html += '<div class="tn-lb-live-row' + (en2.live ? ' is-live' : '') + '" data-act="tnScOpen" data-arg="' + escapeHtml(tnId) + '" data-arg2="' + escapeHtml(fioKey) + '">';
                html += '<div class="tn-lb-live-pos">' + (en2.position ? '<b>' + en2.position + '</b><span>' + tnLbPosMedal(en2) + '</span>' : '<b class="tn-no-rank">—</b>') + '</div>';
                html += '<div class="tn-lb-live-main">';
                html += '<div class="tn-lb-live-name">' + escapeHtml(en2.dispName) + '</div>';
                html += '<div class="tn-lb-live-bar"><div class="tn-lb-live-fill" style="width:' + progress + '%;"></div></div>';
                html += '<div class="tn-lb-live-meta">' + en2.holes + '/' + en2.holeCount + ' · ' + fmtTeePill(en2.tee) + (en2.rp && en2.rp.handicap!=null ? ' · HCP ' + fmtExactHcp(en2.rp.handicap) : '') + '</div>';
                html += '</div>';
                html += '<div class="tn-lb-live-scores">';
                html += '<div class="tn-lb-live-toPar ' + toParCls + '">' + (en2.holes > 0 ? fmtScore(en2.toPar) : '—') + '</div>';
                html += '<div class="tn-lb-live-gross">' + (en2.holes>0?en2.gross:'—') + '</div>';
                html += '</div>';
                html += '<div class="tn-lb-live-arrow"><i class="fas fa-chevron-right"></i></div>';
                html += '</div>';
            });
            html += '</div>';
        } else if (lbVariant === '2') {
            html += '<div style="overflow-x:auto;"><table class="lb-table tn-lb-table tn-lb-compact"><thead><tr><th>#</th><th>' + t('player') + '</th><th>' + (en ? 'Thru' : 'Лунки') + '</th><th>±</th><th></th></tr></thead><tbody>';
            b.list.forEach(function(en2, i) {
                var posHtml = tnLbPosHtml(en2, true);
                var thru = en2.holes > 0 ? en2.holes : '—';
                var fioKey = tnJsStr(en2.key || tnFioKey({ name: en2.name }, en2.pid));
                html += '<tr class="tn-lb-row" data-act="tnScOpen" data-arg="' + escapeHtml(tnId) + '" data-arg2="' + escapeHtml(fioKey) + '" title="' + (en ? 'Scorecard' : 'Счётная карточка') + '">';
                html += '<td><strong style="color:var(--gold);">' + posHtml + '</strong></td>';
                html += '<td class="lb-card-main"><strong style="color:var(--white);">' + escapeHtml(en2.dispName) + '</strong>' + (en2.live ? ' <span class="tn-lb-live" style="font-size:10px;">●</span>' : '') + '</td>';
                html += '<td>' + thru + '</td>';
                html += '<td><strong class="' + scoreClass(en2.toPar) + '">' + fmtScore(en2.toPar) + '</strong></td>';
                html += '<td class="tn-lb-card-btn"><i class="fas fa-table-list"></i></td></tr>';
            });
            html += '</tbody></table></div>';
        } else if (lbVariant === '4') {
            html += '<div style="overflow-x:auto;"><table class="lb-table tn-lb-table tn-lb-detailed"><thead><tr><th>#</th><th>' + t('player') + '</th><th>HCP</th><th>' + (en ? 'Tee' : 'ТИ') + '</th><th>' + (en ? 'Group' : 'Группа') + '</th><th>' + (en ? 'Thru' : 'Лунки') + '</th><th>' + (en ? 'Gross' : 'Гросс') + '</th><th>±</th><th>' + (en ? 'Net' : 'Нетто') + '</th><th>' + (en ? 'Stbl' : 'Стбл') + '</th><th></th></tr></thead><tbody>';
            b.list.forEach(function(en2, i) {
                var posHtml = tnLbPosHtml(en2, true);
                var thru = en2.holes > 0 ? en2.holes : '—';
                var fioKey = tnJsStr(en2.key || tnFioKey({ name: en2.name }, en2.pid));
                var hcpTxt = (en2.rp && en2.rp.handicap!=null && en2.rp.handicap!=='') ? fmtExactHcp(en2.rp.handicap) : (en2.hcpRaw!=null ? fmtExactHcp(en2.hcpRaw) : '—');
                var groupTxt = en2.div ? (en2.div.name || '') : '—';
                html += '<tr class="tn-lb-row" data-act="tnScOpen" data-arg="' + escapeHtml(tnId) + '" data-arg2="' + escapeHtml(fioKey) + '" title="' + (en ? 'Scorecard' : 'Счётная карточка') + '">';
                html += '<td><strong style="color:var(--gold);">' + posHtml + '</strong></td>';
                html += '<td class="lb-card-main"><strong style="color:var(--white);">' + escapeHtml(en2.dispName) + '</strong>' + (en2.live ? ' <span class="tn-lb-live" style="font-size:10px;">●</span>' : '') + '</td>';
                html += '<td>' + hcpTxt + '</td>';
                html += '<td>' + fmtTeePill(en2.tee) + '</td>';
                html += '<td style="font-size:11px;color:var(--muted);">' + escapeHtml(groupTxt) + '</td>';
                html += '<td>' + thru + '</td>';
                html += '<td>' + (en2.holes > 0 ? en2.gross : '—') + '</td>';
                html += '<td><strong class="' + scoreClass(en2.toPar) + '">' + fmtScore(en2.toPar) + '</strong></td>';
                html += '<td>' + (en2.netToPar === null ? '—' : en2.net + ' (' + fmtScore(en2.netToPar) + ')') + '</td>';
                html += '<td>' + (en2.holes > 0 ? en2.stbl : '—') + '</td>';
                html += '<td class="tn-lb-card-btn"><i class="fas fa-table-list"></i></td></tr>';
            });
            html += '</tbody></table></div>';
        } else {
            html += '<div style="overflow-x:auto;"><table class="lb-table tn-lb-table"><thead><tr><th>#</th><th>' + t('player') + '</th><th>' +
                (en ? 'Thru' : 'Лунки') + '</th><th>' + (en ? 'Gross' : 'Гросс') + '</th><th>±</th><th>' + (en ? 'Net' : 'Нетто') + '</th><th>' + (en ? 'Stbl' : 'Стбл') + '</th><th></th></tr></thead><tbody>';
            b.list.forEach(function(en2, i) {
                var posHtml = tnLbPosHtml(en2, true);
                var thru = en2.holes > 0 ? en2.holes : '—';
                var fioKey = tnJsStr(en2.key || tnFioKey({ name: en2.name }, en2.pid));
                html += '<tr class="tn-lb-row" data-act="tnScOpen" data-arg="' + escapeHtml(tnId) + '" data-arg2="' + escapeHtml(fioKey) + '" title="' +
                    (en ? 'Scorecard' : 'Счётная карточка') + '">';
                html += '<td><strong style="color:var(--gold);">' + posHtml + '</strong></td>';
                html += '<td class="lb-card-main"><strong style="color:var(--white);">' + escapeHtml(en2.dispName) + '</strong>' +
                    (en2.live ? ' <span class="tn-lb-live" style="font-size:10px;">●</span>' : '') + '</td>';
                html += '<td>' + thru + '</td>';
                html += '<td>' + (en2.holes > 0 ? en2.gross : '—') + '</td>';
                html += '<td><strong class="' + scoreClass(en2.toPar) + '">' + fmtScore(en2.toPar) + '</strong></td>';
                html += '<td>' + (en2.netToPar === null ? '—' : en2.net + ' (' + fmtScore(en2.netToPar) + ')') + '</td>';
                html += '<td>' + (en2.holes > 0 ? en2.stbl : '—') + '</td>';
                html += '<td class="tn-lb-card-btn"><i class="fas fa-table-list"></i></td></tr>';
            });
            html += '</tbody></table></div>';
        }

        html += '</div></div>';
    });
    html += '</div>';

    panel.innerHTML = html;
}


// ==========================================
// СЧЁТНЫЕ КАРТОЧКИ ИГРОКОВ ЛИДЕРБОРДА (клик по строке)
// ==========================================
// Перерисовывает все открытые панели лидерборда — нужно, когда админ сменил
// вид счётной карточки (settings/tn_scorecard_variant) или пришли новые счета.
function rerenderOpenTnLeaderboards() {
    try {
        Object.keys(tnLbOpen || {}).forEach(function(tnId) {
            if (tnLbOpen[tnId]) renderTnLeaderboard(tnId);
        });
    } catch (e) { console.warn("[silent]", e); }
    try {
        if (typeof tnScRerender === 'function') tnScRerender();
    } catch (e) { console.warn("[silent]", e); }
}

// Данные берутся из того же снапшота раундов, что и лидерборд, и передаются
// модулю js/tn-scorecard.js, который рисует три оформления на выбор админа.
function tnScBuildCards(tnId, tVal, list) {
    if (typeof tnScSetCards !== 'function') return;
    var map = {};
    var cut = tnTournamentCut(tVal, tnId);
    (list || []).forEach(function(en2) {
        var key = en2.key || tnFioKey({ name: en2.name }, en2.pid);
        if (!key) return;
        var totals = { holes: 0, gross: 0, par: 0, toPar: null, net: 0, netToPar: null, stbl: 0, birdies: 0, eagles: 0 };
        var rounds = (en2.rounds || []).map(function(rd) {
            var r = rd.round || {};
            var labelBits = [];
            if (r.format) labelBits.push(r.format);
            if (rd.startTime) labelBits.push(fmtTime(rd.startTime));
            if (rd.groupNo) labelBits.push((currentLang === 'en' ? 'Group ' : 'Группа ') + rd.groupNo);
            if (rd.startHole) labelBits.push((currentLang === 'en' ? 'hole ' : 'лунка ') + rd.startHole);
            var block = (typeof tnScRoundBlock === 'function')
                ? tnScRoundBlock({
                    scores: rd.scores, fieldHcp: rd.fieldHcp, tee: rd.tee, round: r,
                    label: labelBits.join(' · ')
                })
                : null;
            if (block) {
                totals.holes += block.totals.holes || 0;
                totals.gross += block.totals.gross || 0;
                totals.par += block.totals.par || 0;
                totals.net += block.totals.net || 0;
                totals.stbl += block.totals.stbl || 0;
                totals.birdies += block.totals.birdies || 0;
                totals.eagles += block.totals.eagles || 0;
            }
            return { block: block, raw: rd };
        }).filter(function(x) { return x.block; });

        totals.toPar = totals.holes ? totals.gross - totals.par : null;
        totals.holeCount = en2.holeCount;
        totals.netToPar = totals.holes ? totals.net - totals.par : null;

        // Раунды упорядочиваем по времени старта (ключи Firebase идут в
        // произвольном порядке), а данные для шапки берём из последнего
        // раунда; если в нём нет флайта/маркера — из последнего, где они есть.
        rounds.sort(function(a, b) {
            var ta = (a.raw.startTime || (a.raw.round && a.raw.round.createdAt) || 0);
            var tb = (b.raw.startTime || (b.raw.round && b.raw.round.createdAt) || 0);
            return ta - tb;
        });
        var cardRounds = rounds.map(function(x) { return x.block; });
        var lastRaw = rounds.length ? rounds[rounds.length - 1].raw : {};
        for (var ri = rounds.length - 1; ri >= 0; ri--) {
            if (rounds[ri].raw.groupNo || rounds[ri].raw.markerName) { lastRaw = rounds[ri].raw; break; }
        }
        var effHcp = (typeof tnApplyHcpCut === 'function' && en2.hcpRaw != null && cut)
            ? (function() { try { return tnApplyHcpCut(en2.hcpRaw, en2.gender || 'men', cut).effective; } catch (e) { return en2.hcpPlayed; } })()
            : en2.hcpPlayed;
        var cutChanged = (en2.hcpRaw != null && effHcp != null &&
            Math.abs(parseFloat(effHcp) - parseFloat(en2.hcpRaw)) >= 0.05);

        map[key] = {
            key: key,
            name: en2.dispName || en2.name || '—',
            tournamentName: tVal.name || '',
            dateTxt: tVal.date ? fmtDate((typeof tnDateTs === 'function') ? tnDateTs(tVal.date) : Date.parse(tVal.date)) : '',
            format: (tVal.formats || []).join(' + ') || (rounds.length && rounds[0].raw.round && rounds[0].raw.round.format) || 'Stroke Play',
            teeTxt: (typeof fmtTeePill === 'function' && (en2.tee || (lastRaw.tee))) ? fmtTeePill(en2.tee || lastRaw.tee) : '',
            divName: en2.div ? (en2.div.name || '') : '',
            groupLabel: lastRaw.groupNo ? ((currentLang === 'en' ? 'Group ' : 'Группа ') + lastRaw.groupNo) : '',
            startHole: lastRaw.startHole || 1,
            startTimeTxt: lastRaw.startTime ? fmtTime(lastRaw.startTime) : '',
            markerName: lastRaw.markerName || '',
            markerNote: lastRaw.markerName
                ? (currentLang === 'en' ? 'Marker: this player kept the scorecard of ' + lastRaw.markerName : 'Маркировал счёт игрока: ' + lastRaw.markerName)
                : '',
            hcpRaw: en2.hcpRaw,
            effHcp: effHcp,
            fieldHcp: lastRaw.fieldHcp != null ? lastRaw.fieldHcp : en2.fieldHcp,
            cutNote: cutChanged
                ? ((currentLang === 'en' ? 'Handicap cut for this tournament only: ' : 'Обрезка гандикапа только на этом турнире: ') +
                   (typeof fmtExactHcp === 'function' ? fmtExactHcp(en2.hcpRaw) : en2.hcpRaw) + ' → ' +
                   (typeof fmtExactHcp === 'function' ? fmtExactHcp(effHcp) : effHcp))
                : '',
            position: en2.position || null,
            isGuest: !!en2.isGuest,
            live: !!en2.live,
            rounds: cardRounds,
            totals: totals
        };
    });
    tnScSetCards(tnId, map);
}

// ==========================================
// ЗАПИСЬ НА ТУРНИР: участники + гости без регистрации
// ==========================================
function tnRegistrationClosedText() {
    return currentLang === 'en'
        ? '⛔ Registration is closed — the tournament has already started'
        : '⛔ Запись закрыта — турнир уже начался';
}

// Перепроверка статуса турнира в БД перед записью/отменой: карточка могла
// устареть, пока окно было открыто. Пустой статус считаем upcoming (старые записи).
function tnEnsureRegistrationOpen(tnId, proceed) {
    if (typeof db === 'undefined' || !db) return;
    db.ref('tournaments/' + tnId + '/status').once('value').then(function(sn) {
        var st = sn.val();
        if (st && st !== 'upcoming') {
            toast(tnRegistrationClosedText(), 'error');
            closeRegTnModal();
            return;
        }
        if (typeof proceed === 'function') proceed();
    }).catch(function() {
        // Не смогли проверить (сеть) — пропускаем дальше, запись всё равно видна админу.
        if (typeof proceed === 'function') proceed();
    });
}

function openTournamentRegModal(tnId) {
    // Гостям больше не нужен редирект на регистрацию — записываем прямо здесь.
    if (typeof db === 'undefined' || !db) return;
    db.ref('tournaments/' + tnId).once('value').then(function(sn) {
        var tVal = sn.val();
        if (!tVal) return;
        if (tVal.status && tVal.status !== 'upcoming') {
            toast(tnRegistrationClosedText(), 'error');
            return;
        }

        var modalEl = tGet('reg-tn-modal');
        if (!modalEl) {
            try {
                modalEl = document.createElement('div');
                modalEl.id = 'reg-tn-modal';
                modalEl.className = 'modal hidden';
                var backTxt = (typeof t === 'function') ? t('back_btn') : 'Back';
                modalEl.innerHTML =
                    '<div class="modal-bg" data-act="closeRegTnModal"></div>' +
                    '<div class="modal-body" style="max-width:520px;text-align:center;">' +
                    '<div class="modal-top-bar">' +
                    '<button type="button" class="btn btn-og btn-sm modal-back-btn" data-act="closeRegTnModal"><i class="fas fa-arrow-left"></i> <span>' + backTxt + '</span></button>' +
                    '<button type="button" class="modal-close-btn" data-act="closeRegTnModal">&times;</button>' +
                    '</div>' +
                    '<div id="reg-tn-modal-body"></div>' +
                    '</div>';
                if (document.body) document.body.appendChild(modalEl);
            } catch(e){ return; }
        }

        var bodyEl = tGet('reg-tn-modal-body');
        var allowedTees = tnSafeTeeCodes(tVal.tees);
        var en = currentLang === 'en';

        var html = '<h2 style="color:var(--gold);margin-bottom:8px;"><i class="fas fa-trophy"></i> ' + escapeHtml(tVal.name || 'Tournament') + '</h2>';

        if (currentUser) {
            var preferredTee = pestovoNormalizeTeeCode(currentUserData && currentUserData.defaultTee);
            var defaultTee = allowedTees.indexOf(preferredTee) !== -1 ? preferredTee : allowedTees[0];
            html += '<p style="font-size:13px;color:var(--muted);margin-bottom:20px;">' + t('confirm_registration') + '</p>';
            html += '<div class="card" style="background:var(--input);padding:16px;text-align:left;margin-bottom:20px;">';
            html += '<div style="font-size:14px;color:var(--white);font-weight:700;margin-bottom:6px;"><i class="fas fa-user"></i> ' + escapeHtml(currentUserData ? currentUserData.name : 'Player') + '</div>';
            html += '<div style="font-size:12px;color:var(--muted);margin-bottom:12px;">HCP: ' + (currentUserData && currentUserData.handicap != null ? fmtExactHcp(currentUserData.handicap) : '—') + '</div>';
            html += '<div class="form-group" style="margin:0;"><label>' + t('tee_select') + ':</label><select id="reg-tn-tee" class="form-input">';
            allowedTees.forEach(function(tk) {
                var sel = tk === defaultTee ? 'selected' : '';
                html += '<option value="' + tk + '" ' + sel + '>' + escapeHtml(pestovoTeeLabel(tk)) + '</option>';
            });
            html += '</select></div></div>';
        } else {
            html += '<p style="font-size:13px;color:var(--muted);margin-bottom:16px;">' +
                (en ? 'No account needed — just enter your details. Start typing your name for a hint.' : 'Аккаунт не нужен — просто укажите данные. Начните вводить фамилию — появится подсказка.') + '</p>';
            html += '<div class="guest-reg-grid">';
            html += '<div class="form-group" style="margin:0;"><label>' + (en ? 'Full name *' : 'Фамилия Имя Отчество *') + '</label>' +
                '<input type="text" id="reg-guest-name" class="form-input" placeholder="' + (en ? 'Ivanov Ivan' : 'Иванов Иван Иванович') + '" autocomplete="off"></div>';
            html += '<div class="form-group" style="margin:0;"><label>' + (en ? 'Exact handicap' : 'Точный гандикап') + '</label>' +
                '<input type="text" id="reg-guest-hcp" class="form-input" placeholder="12.4" inputmode="decimal"></div>';
            html += '<div class="form-group" style="margin:0;"><label>' + (en ? 'Gender' : 'Пол') + '</label>' +
                '<select id="reg-guest-gender" class="form-input"><option value="men">' + (en ? 'Men' : 'Мужской') + '</option>' +
                '<option value="women">' + (en ? 'Women' : 'Женский') + '</option></select></div>';
            html += '<div class="form-group" style="margin:0;"><label>' + t('tee_select') + '</label>' +
                '<select id="reg-guest-tee" class="form-input">';
            allowedTees.forEach(function(tk) {
                html += '<option value="' + tk + '">' + escapeHtml(pestovoTeeLabel(tk)) + '</option>';
            });
            html += '</select></div>';
            html += '<div class="form-group" style="margin:0;grid-column:1/-1;"><label>' + (en ? 'Phone (optional)' : 'Телефон (необязательно)') + '</label>' +
                '<input type="tel" id="reg-guest-phone" class="form-input" placeholder="+7 …"></div>';
            html += '</div>';
        }

        html += '<div style="display:flex;gap:12px;">';
        html += '<button class="btn btn-og" style="flex:1;" data-act="closeRegTnModal">' + t('cancel_btn') + '</button>';
        html += '<button class="btn btn-g" style="flex:1;" data-act="submitTournamentRegistration" data-arg="' + escapeHtml(tnId) + '"><i class="fas fa-check"></i> ' + (en ? 'Register' : 'Записаться') + '</button>';
        html += '</div>';

        bodyEl.innerHTML = html;
        modalEl.classList.remove('hidden');

        // Автоподсказка по известным игрокам для гостевой записи.
        if (!currentUser && typeof initPlayerSearchAutofill === 'function') {
            try {
                initPlayerSearchAutofill({
                    searchInputId: 'reg-guest-name',
                    onSelect: function(m) {
                        var nEl = tGet('reg-guest-name');
                        var hEl = tGet('reg-guest-hcp');
                        var gEl = tGet('reg-guest-gender');
                        var tEl = tGet('reg-guest-tee');
                        if (nEl) nEl.value = m.name || '';
                        if (hEl && m.handicap != null) hEl.value = String(m.handicap).replace('.', ',');
                        if (gEl && m.gender) gEl.value = m.gender;
                        if (tEl && m.defaultTee) {
                            for (var i = 0; i < tEl.options.length; i++) {
                                if (tEl.options[i].value === m.defaultTee) { tEl.selectedIndex = i; break; }
                            }
                        }
                    }
                });
            } catch (e) { console.warn("[silent]", e); }
        }
    });
}

function closeRegTnModal() {
    var modalEl = document.getElementById('reg-tn-modal');
    if (modalEl) modalEl.classList.add('hidden');
}

function submitTournamentRegistration(tnId) {
    // Повторная проверка статуса: турнир могли активировать, пока окно открыто.
    tnEnsureRegistrationOpen(tnId, function() { submitTournamentRegistrationInner(tnId); });
}

// Лист ожидания: заявившийся игрок попадает НЕ в состав турнира,
// а в отдельный список tournaments/<id>/waitlist. Администратор из
// админ-панели выбирает оттуда участников и добавляет их в турнир
// (registeredPlayers) — до этого они в составе не фигурируют.
function tnWaitlistedHtml(tnId, waitlist) {
    var en = currentLang === 'en';
    var items = [];
    Object.keys(waitlist || {}).forEach(function(k) {
        items.push({ key: k, w: waitlist[k] || {} });
    });
    items.sort(function(a, b) {
        var ha = parseFloat(a.w.handicap), hb = parseFloat(b.w.handicap);
        if (isNaN(ha) && isNaN(hb)) return String(a.w.name || '').localeCompare(String(b.w.name || ''));
        if (isNaN(ha)) return 1;
        if (isNaN(hb)) return -1;
        if (ha !== hb) return ha - hb;
        return String(a.w.name || '').localeCompare(String(b.w.name || ''));
    });
    if (!items.length) {
        return '<p style="font-size:12px;color:var(--muted);text-align:center;">' +
            (en ? 'Waitlist is empty' : 'Список ожидания пуст') + '</p>';
    }
    var html = '<div style="font-size:12px;color:var(--gold);font-weight:700;margin-bottom:8px;"><i class="fas fa-hourglass-half"></i> ' +
        (en ? 'Waitlist — admin picks participants from this list in the admin panel' : 'Лист ожидания — участников выбирает и добавляет в турнир администратор из админ-панели') + '</div>';
    html += '<div class="tn-roster-group-list">';
    items.forEach(function(it, i) {
        var w = it.w;
        var hcp = (w.handicap != null && w.handicap !== '') ? fmtExactHcp(w.handicap) : '—';
        var gIcon = (typeof pestovoNormGender === 'function' && pestovoNormGender(w.gender) === 'women') ? '👩' : '👨';
        html += '<div class="tn-roster-player-row">' +
            '<div style="color:var(--gold);font-weight:700;">' + (i + 1) + '. ' + gIcon + ' ' + escapeHtml(w.name || '—') + '</div>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap;font-size:12px;color:var(--muted);">' +
            '<span>HCP: <b style="color:var(--text);">' + hcp + '</b></span>' +
            '<span>' + fmtTeePill(w.tee || 'wh') + '</span>' +
            (w.registeredAt ? '<span><i class="fas fa-clock"></i> ' + fmtDate(w.registeredAt) + '</span>' : '') +
            '</div></div>';
    });
    html += '</div>';
    return html;
}

function submitTournamentRegistrationInner(tnId) {
    var en = currentLang === 'en';
    if (typeof db === 'undefined' || !db) return;

    if (currentUser) {
        var teeInp = document.getElementById('reg-tn-tee');
        var selectedTee = teeInp ? teeInp.value : 'wh';

        var regData = {
            uid: currentUser.uid,
            name: currentUserData ? currentUserData.name : 'Player',
            handicap: currentUserData && currentUserData.handicap != null ? currentUserData.handicap : 0,
            gender: currentUserData ? currentUserData.gender : 'men',
            tee: selectedTee,
            registeredAt: Date.now()
        };

        // Игрок попадает в ЛИСТ ОЖИДАНИЯ (waitlist), а не сразу в состав:
        // в турнир его добавляет администратор. Сначала проверяем дубли:
        //  — уже в составе (по uid ИЛИ по ФИО — админ мог добавить запись
        //    под другим ключом) → «вы уже зарегистрированы на данный турнир»;
        //  — уже в списке ожидания (по uid ИЛИ по ФИО) → не плодим дубль.
        db.ref('tournaments/' + tnId).once('value').then(function(sn) {
            var tVal = sn.val() || {};
            var regPlayers = tVal.registeredPlayers || {};
            var waitlist = tVal.waitlist || {};
            var inRoster = !!(regPlayers[currentUser.uid]) || tnNameMatchesAny(regPlayers, regData.name);
            if (inRoster) {
                toast(en
                    ? 'You are already registered for this tournament'
                    : 'Вы уже зарегистрированы на данный турнир', 'info');
                closeRegTnModal();
                loadTournaments();
                return { done: 'roster' };
            }
            var inWait = !!(waitlist[currentUser.uid]) || tnNameMatchesAny(waitlist, regData.name);
            if (inWait) {
                toast(en
                    ? 'You are already on the waitlist for this tournament'
                    : 'Вы уже подали заявку на данный турнир (в списке ожидания)', 'info');
                closeRegTnModal();
                loadTournaments();
                return { done: 'wait' };
            }
            var myName = tnNormName(regData.name);
            var updates = {};
            Object.keys(waitlist).forEach(function(k) {
                var wp = waitlist[k] || {};
                if (k === currentUser.uid) return;
                if (wp.uid && wp.uid === currentUser.uid) { updates['tournaments/' + tnId + '/waitlist/' + k] = null; return; }
                if (wp.guest === true && tnNormName(wp.name || '') === myName) updates['tournaments/' + tnId + '/waitlist/' + k] = null;
            });
            updates['tournaments/' + tnId + '/waitlist/' + currentUser.uid] = regData;
            return (Object.keys(updates).length ? db.ref().update(updates) : Promise.resolve())
                .then(function() { return { done: 'waitlist' }; });
        }).then(function(res) {
            if (res && res.done === 'waitlist') {
                toast(en
                    ? '⏳ You are on the waitlist — the admin will add you to the tournament'
                    : '⏳ Вы в списке ожидания — администратор добавит вас в турнир', 'success');
            }
            closeRegTnModal();
            loadTournaments();
        }).catch(function(err) {
            toast('❌ ' + (err && err.message ? err.message : err), 'error');
        });
        return;
    }

    // Гостевая запись без аккаунта.
    var nameEl = tGet('reg-guest-name');
    var hcpEl = tGet('reg-guest-hcp');
    var genderEl = tGet('reg-guest-gender');
    var teeEl = tGet('reg-guest-tee');
    var phoneEl = tGet('reg-guest-phone');
    var name = nameEl ? nameEl.value.trim().replace(/\s+/g, ' ') : '';
    if (name.length < 3 || name.split(' ').length < 2) {
        toast(en ? '⚠️ Please enter your first and last name' : '⚠️ Укажите фамилию и имя', 'error');
        if (nameEl && nameEl.focus) nameEl.focus();
        return;
    }
    var hcpRaw = hcpEl ? hcpEl.value.trim() : '';
    var handicap = null;
    if (hcpRaw !== '') {
        handicap = (typeof parseExactHcp === 'function') ? parseExactHcp(hcpRaw) : parseFloat(hcpRaw.replace(',', '.'));
        if (isNaN(handicap)) {
            toast(en ? '⚠️ Invalid handicap (example: 12.4)' : '⚠️ Некорректный гандикап (пример: 12,4)', 'error');
            if (hcpEl && hcpEl.focus) hcpEl.focus();
            return;
        }
        handicap = Math.round(handicap * 10) / 10;
    }

    // Гость тоже в лист ожидания (waitlist): администратор добавит его
    // в состав tournaments/<id>/registeredPlayers из админ-панели.
    // Проверка дублей: тот же игрок (по ФИО, порядок слов не важен) —
    // и в составе, и в списке ожидания — НЕ добавляем повторно.
    db.ref('tournaments/' + tnId).once('value').then(function(sn) {
        var tVal = sn.val() || {};
        var regPlayers = tVal.registeredPlayers || {};
        var waitlist = tVal.waitlist || {};
        if (tnNameMatchesAny(regPlayers, name)) {
            toast(en
                ? '⚠️ You are already registered for this tournament'
                : '⚠️ Вы уже зарегистрированы на данный турнир', 'error');
            return;
        }
        if (tnNameMatchesAny(waitlist, name)) {
            toast(en
                ? '⚠️ This name is already on the waitlist for this tournament'
                : '⚠️ Такой игрок уже подал заявку на данный турнир (список ожидания)', 'error');
            return;
        }
        var guestData = {
            name: name,
            handicap: handicap,
            gender: genderEl ? genderEl.value : 'men',
            tee: teeEl ? teeEl.value : 'wh',
            phone: phoneEl ? phoneEl.value.trim() : '',
            guest: true,
            registeredAt: Date.now()
        };
        db.ref('tournaments/' + tnId + '/waitlist').push(guestData).then(function() {
            toast(en
                ? '⏳ You are on the waitlist! The admin will confirm your place at the tournament.'
                : '⏳ Вы в списке ожидания! Администратор подтвердит ваше место на турнире.', 'success');
            closeRegTnModal();
            if (typeof vib === 'function') { try { vib(60); } catch (e) { console.warn("[silent]", e); } }
        }).catch(function(err) {
            toast('❌ ' + (err && err.message ? err.message : err), 'error');
        });
    }).catch(function(err) {
        toast('❌ ' + (err && err.message ? err.message : err), 'error');
    });
}

function cancelTournamentRegistration(tnId) {
    if (!currentUser) return;
    if (typeof db === 'undefined' || !db) return;
    if (!confirm(currentLang === 'en' ? 'Cancel your place on the waitlist for this tournament?' : 'Убрать вас из списка ожидания этого турнира?')) return;

    // Отмена возможна только до старта: на активном/завершённом состав фиксирован.
    var en = currentLang === 'en';
    db.ref('tournaments/' + tnId).once('value').then(function(sn) {
        var tVal = sn.val() || {};
        var st = tVal.status || 'upcoming';
        if (st !== 'upcoming') {
            toast(tnRegistrationClosedText(), 'error');
            return { blocked: true };
        }
        // В ЛИСТЕ ОЖИДАНИЯ — просто убираем запись.
        if (tVal.waitlist && tVal.waitlist[currentUser.uid]) {
            return db.ref('tournaments/' + tnId + '/waitlist/' + currentUser.uid).remove()
                .then(function() { return { done: 'waitlist' }; });
        }
        // В ПОДТВЕРЖДЁННОМ СОСТАВЕ — списывает только администратор
        // (лист ожидания → состав — его прерогатива).
        if (tVal.registeredPlayers && tVal.registeredPlayers[currentUser.uid]) {
            return { roster: true };
        }
        return { none: true };
    }).then(function(res) {
        if (!res || res.blocked) return;
        if (res.roster) {
            toast(en
                ? 'You are confirmed in the tournament — only the admin can remove you'
                : 'Вы подтверждены в составе турнира — убрать вас может только администратор', 'info');
        } else if (res.waitlist) {
            toast(t('msg_registration_cancelled'), 'info');
        } else {
            toast(en ? 'You are not registered for this tournament' : 'Вы не записаны на этот турнир', 'info');
        }
        loadTournaments();
    }).catch(function(err) {
        if (err) toast('❌ ' + (err && err.message ? err.message : err), 'error');
    });
}
