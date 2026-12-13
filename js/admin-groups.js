// js/admin-groups.js — «Группы, которые сейчас играют / контроль темпа» и
// вкладка «Раунды» админки (список, фильтр периода, детали, удаление);
// вынесено из js/admin.js (docs/CODE-REVIEW.md, п.3 — фичи-модули).
// Внешние зависимости: runtime-глобалы (db, toast, t, currentLang,
// escapeHtml) и safeStorageRemove из admin.js (загружен раньше — вызов
// происходит только из UI-событий). Вызовы loadAdmGroups/loadAdmRounds/
// renderAdmGroups из admin.js — typeof-guarded. Грузится лениво
// (data-admin-lazy="groups" в admin.html) для вкладок «Группы»,
// «Игроки и роли» и «Управление данными» — см. TAB_GROUPS в admin-lazy.js.

// ==========================================
// ГРУППЫ, КОТОРЫЕ СЕЙЧАС ИГРАЮТ / КОНТРОЛЬ ТЕМПА
// ==========================================
var adminGroupsSnapshot = null;
var adminGroupsTimer = null;

function loadAdmGroups() {
    if (typeof db === 'undefined' || !db) return;
    bindRealtimeValue('admin-groups', db.ref('rounds'), function(snapshot) {
        // Вчерашние незавершённые раунды автозакрываются и в этом списке —
        // иначе они висели бы в «сейчас играют» с отставанием в сутки.
        if (typeof sweepStaleRounds === 'function') {
            try { sweepStaleRounds(snapshot.val() || {}); } catch (e) { console.warn('[silent]', e); }
        }
        adminGroupsSnapshot = snapshot;
        renderAdmGroups();
    }, function(error) {
        // Нет прав на чтение rounds или база недоступна: без этой ветки
        // вкладка просто оставалась пустой, и причину было не видно.
        console.warn('[groups] rounds subscription failed', error);
        var el = document.getElementById('adm-groups');
        if (!el) return;
        el.innerHTML = '<div class="empty"><i class="fas fa-triangle-exclamation"></i><p>' +
            (currentLang === 'en' ? 'Could not load the rounds from the database' : 'Не удалось загрузить раунды из базы') +
            '</p><p style="color:var(--muted);font-size:12px;">' +
            escapeHtml(String((error && (error.message || error.code)) || error || '')) + '</p></div>';
    });
    if (!adminGroupsTimer) {
        adminGroupsTimer = setInterval(function() { renderAdmGroups(); }, 30000);
    }
    // Первый кадр рисуем сразу: до ответа базы вкладка показывает
    // «ждём данные раундов», а не остаётся с прошлой/пустой разметкой.
    renderAdmGroups();
}

// Компактный список групп: одна строка на группу (свёрнуто по умолчанию),
// детали — в раскрывающейся панели. Сортировка: отстающие / старт / лунка.
var admGroupsExpanded = {};
var admGroupsSortMode = 'delay';

// ── ДЕЙСТВИЯ С РАУНДОМ ИЗ АДМИНКИ ──
// Раньше эти кнопки вызывали roundResume(id, null) и
// roundForceFinishPlayer(id, pid, null) без данных раунда. Пауза при этом
// обнулялась (тайминги прыгали), а «завершить одного игрока» закрывало ВЕСЬ
// раунд, потому что список участников был пустым. Теперь каждое действие
// сначала читает актуальную карточку раунда.
function admRoundName() {
    var isEn = (typeof currentLang !== 'undefined' && currentLang === 'en');
    return isEn ? 'Admin' : 'Администратор';
}

function admPauseRound(id) {
    var isEn = (typeof currentLang !== 'undefined' && currentLang === 'en');
    readRoundSnapshot(id, null).then(function(r) {
        if (!r) { toast(isEn ? 'Round not found' : 'Раунд не найден', 'error'); return; }
        if (typeof openRoundPauseModal === 'function') openRoundPauseModal(id, r, function() { renderAdmGroups(); renderAdmRounds(admRoundsLastData); });
    });
}

function admResumeRound(id) {
    var isEn = (typeof currentLang !== 'undefined' && currentLang === 'en');
    readRoundSnapshot(id, null).then(function(r) {
        if (!r) { toast(isEn ? 'Round not found' : 'Раунд не найден', 'error'); return; }
        return roundResume(id, r, admRoundName(), (typeof currentUser !== 'undefined' && currentUser) ? currentUser.uid : '');
    }).then(function(res) {
        if (res && res.resumed === false) {
            toast(isEn ? 'The round is not paused' : 'Раунд и так не на паузе', 'info');
        } else {
            toast(isEn ? '✅ Round resumed — timings continue from the pause moment' : '✅ Раунд возобновлён — тайминги продолжаются с момента паузы', 'success');
        }
        renderAdmGroups();
        renderAdmRounds(admRoundsLastData);
    }).catch(function(err) {
        toast('❌ ' + (err && err.message ? err.message : err), 'error');
    });
}

function admForceFinishOnePlayer(id, pid) {
    var isEn = (typeof currentLang !== 'undefined' && currentLang === 'en');
    var reason = isEn ? 'Force finished by administrator' : 'Завершено администратором';
    if (!confirm(isEn
        ? 'Finish this player\u2019s round? His scores are kept, other players continue.'
        : 'Завершить раунд этого игрока? Его счёта сохранятся, остальные продолжат игру.')) return;
    // (roundId, playerId, roundData, reason, finisherName) — данные раунда
    // дочитает сама утилита.
    roundForceFinishPlayer(id, pid, null, reason, admRoundName()).then(function() {
        toast(isEn ? '✅ Player finished' : '✅ Игрок завершён', 'success');
        renderAdmGroups();
        renderAdmRounds(admRoundsLastData);
    }).catch(function(err) {
        toast('❌ ' + (err && err.message ? err.message : err), 'error');
    });
}

function admForceFinishAllPlayers(id) {
    var isEn = (typeof currentLang !== 'undefined' && currentLang === 'en');
    var reason = isEn ? 'Closed by administrator' : 'Закрыто администратором';
    if (!confirm(isEn
        ? 'Force finish the whole round? Every unsubmitted card is closed with the current scores.'
        : 'Принудительно завершить весь раунд? Все несданные карточки будут закрыты с текущими счетами.')) return;
    roundForceFinishAll(id, null, reason, admRoundName()).then(function() {
        toast(isEn ? '✅ Round finished' : '✅ Раунд завершён', 'success');
        renderAdmGroups();
        renderAdmRounds(admRoundsLastData);
    }).catch(function(err) {
        toast('❌ ' + (err && err.message ? err.message : err), 'error');
    });
}

function admGroupsSort(v) {
    admGroupsSortMode = v || 'delay';
    renderAdmGroups();
}

function admToggleGroupRow(id) {
    admGroupsExpanded[id] = !admGroupsExpanded[id];
    renderAdmGroups();
}

function admGroupsExpandAll(expand) {
    var data = adminGroupsSnapshot && typeof adminGroupsSnapshot.val === 'function'
        ? (adminGroupsSnapshot.val() || {}) : {};
    Object.keys(data).forEach(function(id) { admGroupsExpanded[id] = !!expand; });
    renderAdmGroups();
}

// ── СПИСОК «СЕЙЧАС ИГРАЮТ»: ВСЕ АКТИВНЫЕ РАУНДЫ ─────────────────────────
// Раньше вкладка показывала только групповые раунды с ДВУМЯ и более
// участниками (status==='active' && mode==='group' && участников > 1).
// Из-за этого одиночные раунды, турнирные группы на одного игрока и раунды,
// где остался один несдавший, в админке не появлялись вовсе — «сейчас там
// никого нет», хотя раунд идёт. Теперь берём каждый активный раунд, а вид
// (соло/группа) и состав показываем в строке.

function admGroupsIsEn() {
    return typeof currentLang !== 'undefined' && currentLang === 'en';
}

function admRoundKind(roundData) {
    // Режим выводится из состава: 1 участник — соло, 2+ — группа.
    // mode у старых раундов может отсутствовать, поэтому считаем состав.
    var count = Object.keys((roundData && roundData.players) || {}).length;
    if (roundData && roundData.mode === 'solo' && count <= 1) return 'solo';
    return count > 1 ? 'group' : 'solo';
}

// Заголовок карточки: имя турнира + номер группы, иначе «Группа N» / «Соло».
function admRoundTitle(roundData, index) {
    var isEn = admGroupsIsEn();
    var tnName = (typeof roundTournamentName === 'function')
        ? roundTournamentName(roundData) : (roundData && roundData.tournamentName) || '';
    if (tnName) {
        var suffix = roundData.groupNo
            ? ' · ' + (isEn ? 'group ' : 'группа ') + roundData.groupNo
            : (roundData.startTime ? ' · ' + fmtTime(roundData.startTime) : '');
        return escapeHtml(tnName) + '<span style="color:var(--muted);font-weight:600;">' + suffix + '</span>';
    }
    if (admRoundKind(roundData) === 'solo') return isEn ? 'Single round' : 'Одиночный раунд';
    return (isEn ? 'Group ' : 'Группа ') + (index + 1);
}

// Почему раунд ещё активен, если играть некому: все сдали карточки, но
// раунд не закрыт. Это штатное состояние (ждёт завершения), его нельзя
// прятать — иначе админ не найдёт забытый раунд.
function admRoundIdleNote(roundData, metrics) {
    if (!roundData || roundData.paused) return '';
    if (!(metrics && metrics.allPlayersFinished)) return '';
    return '<div class="pace-note">' + (admGroupsIsEn()
        ? 'Everyone submitted the card — the round is waiting to be finished'
        : 'Все сдали карточки — раунд ждёт завершения') + '</div>';
}

function admGroupRowHTML(entry, index, metrics) {
    var rid = entry[0];
    var roundData = entry[1] || {};
    var isEn = admGroupsIsEn();
    var state = paceStatus(metrics.overallDelay, roundData.paused);
    var participants = metrics.participants || getPaceParticipants(roundData);
    var kind = admRoundKind(roundData);
    var names = participants.map(function(item) {
        var pTee = (item.player && item.player.tee) || roundData.tee || 'wh';
        return escapeHtml((item.player && item.player.name) || t('player')) + ' ' + fmtTeePill(pTee);
    }).join(' · ');
    var currentHole = metrics.currentHole || roundData.startHole || 1;
    var expanded = !!admGroupsExpanded[rid];
    var stillPlaying = (metrics.activeParticipants && metrics.activeParticipants.length) || participants.length;
    var kindBadge = kind === 'solo'
        ? '<span class="adm-round-kind">' + (isEn ? 'Solo' : 'Соло') + '</span>'
        : '';
    var statusBadge = (typeof buildRoundStatusBadgeHTML === 'function')
        ? buildRoundStatusBadgeHTML(roundData) : '';

    var html = '';
    html += '<div class="list-item adm-group-row pace-state-' + state.key + '" style="--pace-color:' + state.color + ';padding:9px 12px;gap:8px;cursor:pointer;border-left:3px solid ' + state.color + ';" data-act="admToggleGroupRow" data-arg="' + escapeHtml(rid) + '">';
    html += '<i class="fas ' + (expanded ? 'fa-chevron-up' : 'fa-chevron-down') + '" style="color:var(--gold);font-size:11px;"></i>';
    html += '<span class="live-dot" style="width:7px;height:7px;"></span>';
    html += '<b style="color:var(--white);font-size:13px;min-width:0;">' + admRoundTitle(roundData, index) + kindBadge + '</b>';
    // В игре считаются только те, кто ещё не сдал карточку.
    html += '<span style="font-size:12px;color:var(--muted);">' + stillPlaying + '/' + participants.length + ' ' +
        (isEn ? 'pl.' : 'игр.') + ' · №' + currentHole + '</span>';
    // Отставание от графика — главное число строки.
    html += '<b class="admin-group-delay" style="font-size:13px;" title="' + (isEn ? 'Delay vs pace plan' : 'Отставание от графика') + '">' +
        formatPaceDelta(metrics.overallDelay) + '</b>';
    html += '<span class="admin-group-status" style="margin-left:auto;">' + state.label + '</span>';
    if (statusBadge) html += statusBadge;
    html += '</div>';

    // Раскрытая панель: состав, метрики, тайминги лунок.
    html += '<div class="' + (expanded ? '' : 'hidden') + '" style="background:rgba(255,255,255,0.02);border:1px solid var(--border);border-top:none;border-radius:0 0 10px 10px;padding:10px 12px;margin:-6px 0 6px;">';
    html += '<div class="admin-group-card pace-state-' + state.key + '" style="--pace-color:' + state.color + ';margin:0;border:none;background:transparent;padding:0;">';
    html += '<div class="admin-group-players" style="margin-bottom:8px;"><i class="fas fa-users"></i> ' + (names || (isEn ? 'No players' : 'Нет игроков')) + '</div>';
    html += '<div class="admin-group-meta">';
    html += '<div><span>' + t('admin_start_time') + '</span><b>' + fmtTime(roundData.startTime) + '</b></div>';
    html += '<div><span>' + t('admin_start_hole') + '</span><b>№' + (roundData.startHole || 1) + '</b></div>';
    html += '<div><span>' + t('admin_current_hole') + '</span><b>№' + currentHole + ' · ' + metrics.holesCompleted + '/' + metrics.holeCount + '</b></div>';
    html += '<div><span>' + t('tee_select') + '</span><b>' + fmtRoundTeePills(roundData) + '</b></div>';
    html += '<div><span>' + t('admin_total_delay') + '</span><b class="admin-group-delay">' + formatPaceDelta(metrics.overallDelay) + '</b></div>';
    html += '<div><span>' + (isEn ? 'Elapsed' : 'В игре') + '</span><b>' + formatPaceMinutes(metrics.elapsedMin) + '</b></div>';
    html += '<div><span>' + (isEn ? 'Planned finish' : 'План финиша') + '</span><b>' + (metrics.expectedDeadline ? fmtTime(metrics.expectedDeadline) : '—') + '</b></div>';
    html += '<div><span>' + (isEn ? 'Players left' : 'Ещё играют') + '</span><b>' + stillPlaying + '</b></div>';
    html += '</div>';
    html += '<div class="admin-group-timeline-title"><i class="fas fa-list-ol"></i> ' + t('admin_hole_timings') + '</div>';
    html += '<div class="pace-timeline">' + renderPaceHoleTimeline(metrics) + '</div>';
    html += admRoundIdleNote(roundData, metrics);
    if (!metrics.hasTimingData && !roundData.paused) html += '<div class="pace-note">' + t('pace_pending') + '</div>';
    html += '<div class="adm-group-actions">';
    if (roundData.paused) {
        html += '<button type="button" class="btn btn-g btn-sm" data-act="admResumeRound" data-arg="' + escapeHtml(rid) + '" data-stop="1"><i class="fas fa-play"></i> ' + (isEn ? 'Resume' : 'Возобновить') + '</button>';
    } else {
        html += '<button type="button" class="btn btn-og btn-sm" data-act="admPauseRound" data-arg="' + escapeHtml(rid) + '" data-stop="1"><i class="fas fa-pause"></i> ' + (isEn ? 'Pause' : 'Пауза') + '</button>';
    }
    html += '<button type="button" class="btn btn-r btn-sm" data-act="admForceFinishAllPlayers" data-arg="' + escapeHtml(rid) + '" data-stop="1"><i class="fas fa-flag-checkered"></i> ' + (isEn ? 'Finish round' : 'Завершить раунд') + '</button>';
    html += '</div>';
    html += '</div></div>';
    return html;
}

// Раунд «идёт прямо сейчас»? Раньше здесь стояло строгое `status === 'active'`,
// и любой раунд с другим написанием статуса (или вовсе без него — старые
// записи и ручные импорты) исчезал из списка: вкладка выглядела пустой, хотя
// игра шла. Теперь активными считаются status = active/live/in_progress,
// отсутствующий статус (но с игроками и без completedAt) и запланированный
// раунд, время старта которого уже наступило.
var ADM_ROUND_ACTIVE_STATUSES = ['active', 'live', 'in_progress', 'inprogress', 'playing', 'started'];
var ADM_ROUND_CLOSED_STATUSES = ['completed', 'finished', 'closed', 'cancelled', 'canceled', 'deleted'];

function admRoundStatusOf(roundData) {
    return String((roundData && roundData.status) || '').trim().toLowerCase();
}

function admRoundIsPlaying(roundData, nowValue) {
    if (!roundData || typeof roundData !== 'object') return false;
    if (!Object.keys(roundData.players || {}).length) return false;
    var status = admRoundStatusOf(roundData);
    if (ADM_ROUND_CLOSED_STATUSES.indexOf(status) !== -1) return false;
    if (roundData.completedAt) return false;
    if (ADM_ROUND_ACTIVE_STATUSES.indexOf(status) !== -1) return true;
    // Статус не проставлен: старые/импортированные записи. Раунд ещё не
    // закрыт (нет completedAt) и в нём есть игроки — показываем.
    if (!status) return true;
    if (status === 'scheduled') {
        // Турнирная группа, которая стартовала по времени, но статус в базе
        // ещё не переписан (автостарт не успел) — для админа она уже играет.
        var start = parseInt(roundData.startTime, 10) || 0;
        var now = nowValue || Date.now();
        return !!start && start <= now;
    }
    return false;
}

function renderAdmGroups() {
    var el = document.getElementById('adm-groups');
    if (!el) return;
    var sortSel = document.getElementById('adm-groups-sort');
    if (sortSel && sortSel.value) admGroupsSortMode = sortSel.value;
    var data = adminGroupsSnapshot && typeof adminGroupsSnapshot.val === 'function'
        ? (adminGroupsSnapshot.val() || {}) : {};
    // Все активные раунды: соло, группы, турнирные группы на одного игрока.
    // Пустые раунды (ни одного игрока) не показываем — играть в них некому.
    var groups = Object.entries(data).filter(function(entry) {
        return admRoundIsPlaying(entry[1]);
    });

    var counts = { all: groups.length, group: 0, solo: 0, paused: 0 };
    groups.forEach(function(entry) {
        if (admRoundKind(entry[1]) === 'solo') counts.solo++;
        else counts.group++;
        if (entry[1] && entry[1].paused) counts.paused++;
    });

    if (!groups.length) {
        // Пустое состояние объясняет ПРИЧИНУ: подписка ещё не пришла, раунды
        // есть но закрыты, или их правда нет. Без этого «нет активных раундов»
        // выглядело одинаково при всех трёх случаях, и понять, почему список
        // пуст, из админки было нельзя.
        var total = Object.keys(data || {}).length;
        var hint = '';
        if (!adminGroupsSnapshot) {
            hint = currentLang === 'en'
                ? 'Waiting for round data from the database…'
                : 'Ждём данные раундов из базы…';
        } else if (total) {
            hint = currentLang === 'en'
                ? 'Rounds in the database: ' + total + ' — none of them are playing now'
                : 'Раундов в базе: ' + total + ' — ни один сейчас не играет';
        }
        el.innerHTML = '<div class="empty"><i class="fas fa-users-slash"></i><p>' + t('admin_no_groups') + '</p>' +
            (hint ? '<p style="color:var(--muted);font-size:12px;">' + escapeHtml(hint) + '</p>' : '') + '</div>';
        return;
    }

    var metricsCache = {};
    groups.forEach(function(entry) {
        try { metricsCache[entry[0]] = getRoundPaceMetrics(entry[1]); }
        catch (e) { metricsCache[entry[0]] = { overallDelay: null, participants: [], holesCompleted: 0, holeCount: 0 }; }
    });
    var curHoleOf = function(entry) {
        var m = metricsCache[entry[0]] || {};
        var rd = entry[1] || {};
        return m.currentHole || ((m.order && m.order.length) ? m.order[0] : rd.startHole || 1);
    };
    if (admGroupsSortMode === 'start') {
        groups.sort(function(a, b) { return (a[1].startTime || 0) - (b[1].startTime || 0); });
    } else if (admGroupsSortMode === 'hole') {
        groups.sort(function(a, b) { return curHoleOf(a) - curHoleOf(b); });
    } else {
        // «Сначала отстающие»: по величине отставания от графика. Раунды без
        // данных о темпе — в конце: у них отставание ещё не посчитать.
        groups.sort(function(a, b) {
            var delayA = (metricsCache[a[0]] && metricsCache[a[0]].overallDelay);
            var delayB = (metricsCache[b[0]] && metricsCache[b[0]].overallDelay);
            var hasA = delayA !== null && delayA !== undefined;
            var hasB = delayB !== null && delayB !== undefined;
            if (hasA !== hasB) return hasA ? -1 : 1;
            return (hasB ? delayB : 0) - (hasA ? delayA : 0);
        });
    }

    var isEn = admGroupsIsEn();
    var html = '<div class="adm-groups-summary">' +
        '<span><b>' + counts.all + '</b> ' + (isEn ? 'active' : 'активных') + '</span>' +
        '<span><i class="fas fa-users"></i> ' + counts.group + ' ' + (isEn ? 'groups' : 'групп') + '</span>' +
        '<span><i class="fas fa-user"></i> ' + counts.solo + ' ' + (isEn ? 'solo' : 'соло') + '</span>' +
        (counts.paused ? '<span class="adm-groups-summary-paused"><i class="fas fa-pause"></i> ' + counts.paused +
            ' ' + (isEn ? 'paused' : 'на паузе') + '</span>' : '') +
    '</div>';
    groups.forEach(function(entry, index) {
        html += admGroupRowHTML(entry, index, metricsCache[entry[0]] || {});
    });

    el.innerHTML = html;
}

var adminAutoStartTimer = null;

// Последний снимок раундов: нужен, чтобы смена периода (пресет/даты)
// перерисовывала список без повторного чтения базы.
var admRoundsLastData = {};
var admRoundsDateFilter = null;

// Фильтр периода во вкладке «Раунды» (поля adm-date-from / adm-date-to,
// пресеты и сводка «показано N из M» уже есть в admin.html). Функция
// создаёт фильтр при первом обращении и переиспользует его дальше —
// её вызывают loadAdmRounds() и renderAdmRounds().
function ensureAdmRoundsDateFilter() {
    if (admRoundsDateFilter) return admRoundsDateFilter;
    if (typeof initDateRangeFilter !== 'function') return null;
    admRoundsDateFilter = initDateRangeFilter({
        key: 'adm-rounds',
        fromId: 'adm-date-from',
        toId: 'adm-date-to',
        presetsId: 'adm-date-presets',
        resetId: 'adm-date-reset',
        hintId: 'adm-date-hint',
        summaryId: 'adm-rounds-summary',
        onChange: function() { renderAdmRounds(admRoundsLastData || {}); }
    });
    return admRoundsDateFilter;
}

function loadAdmRounds() {
    if (typeof db === 'undefined' || !db) return;
    ensureAdmRoundsDateFilter();
    // Одна подписка на раунды: повторные вызовы (фильтр по датам, смена языка,
    // удаление/создание раунда) только перерисовывают список по последнему снимку.
    bindRealtimeValue('admin-rounds', db.ref('rounds'), function(sn) {
        var data = sn.val() || {};
        admRoundsLastData = data;
        // Автозакрытие вчерашних незавершённых раундов («завершён автоматически»)
        if (typeof sweepStaleRounds === 'function') data = sweepStaleRounds(data) || {};
        // Автостарт турнира: раунды, созданные протоколом заранее, открываются
        // в момент старта (совпадение даты и времени) — статус active пишется
        // в базу, а их турнир переходит из «предстоящий» в «активный».
        if (typeof pestovoAutoStartRounds === 'function') {
            try { pestovoAutoStartRounds(data, { notify: true, silent: true }); } catch (e) { console.warn("[silent]", e); }
        }
        renderAdmRounds(data);
    });
    // Таймер автостарта: турнир стартует по времени, даже если в базе
    // ничего не меняется и новые снимки раундов не приходят.
    if (!adminAutoStartTimer) {
        adminAutoStartTimer = setInterval(function() {
            if (typeof db === 'undefined' || !db) return;
            db.ref('rounds').once('value').then(function(sn) {
                var data = sn.val() || {};
                if (typeof pestovoAutoStartRounds === 'function') {
                    pestovoAutoStartRounds(data, { notify: true, silent: true });
                }
            }).catch(function() {});
        }, 30000);
    }
}

// Компактный список раундов: одна строка на раунд, детали — в раскрывающейся
// панели. По умолчанию всё свёрнуто; состояние запоминается при обновлениях.
var admRoundsExpanded = {};

function admToggleRoundRow(id) {
    admRoundsExpanded[id] = !admRoundsExpanded[id];
    var panel = document.getElementById('adm-r-' + id);
    var chev = document.getElementById('adm-r-chev-' + id);
    if (panel) panel.classList.toggle('hidden', !admRoundsExpanded[id]);
    if (chev) chev.className = 'fas ' + (admRoundsExpanded[id] ? 'fa-chevron-up' : 'fa-chevron-down');
}

function admRoundsExpandAll(expand) {
    document.querySelectorAll('#adm-rounds [id^="adm-r-"]').forEach(function(panel) {
        var id = panel.id.replace(/^adm-r-/, '');
        if (!id || id.indexOf('chev-') === 0) return;
        admRoundsExpanded[id] = !!expand;
        panel.classList.toggle('hidden', !expand);
        var chev = document.getElementById('adm-r-chev-' + id);
        if (chev) chev.className = 'fas ' + (expand ? 'fa-chevron-up' : 'fa-chevron-down');
    });
}

function admRoundDetailsHtml(id, r) {
    var html = '';
    var tnName = (typeof roundTournamentName === 'function') ? roundTournamentName(r) : (r.tournamentName || '');
    if (tnName) {
        html += '<div style="font-size:12px;color:var(--gold);margin-bottom:8px;"><i class="fas fa-trophy"></i> ' + escapeHtml(tnName) +
            (r.groupNo ? ' · ' + (currentLang === 'en' ? 'Group ' : 'Группа ') + r.groupNo : '') + '</div>';
    }
    var plist = Object.entries(r.players || {});
    if (!plist.length) {
        html += '<div style="font-size:12px;color:var(--muted);">' + (currentLang === 'en' ? 'No players' : 'Нет игроков') + '</div>';
        return html;
    }
    if (r.status === 'active') {
        var isEn = currentLang === 'en';
        var isPaused = !!r.paused;
        html += '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;padding-bottom:8px;border-bottom:1px solid rgba(255,255,255,0.06);">';
        if (isPaused) {
            html += '<button type="button" class="btn btn-g btn-sm" data-act="admResumeRound" data-arg="' + escapeHtml(id) + '"><i class="fas fa-play"></i> ' + (isEn ? 'Resume' : 'Возобновить') + '</button>';
        } else {
            html += '<button type="button" class="btn btn-ol btn-sm" data-act="admPauseRound" data-arg="' + escapeHtml(id) + '"><i class="fas fa-pause"></i> ' + (isEn ? 'Pause Round' : 'Пауза') + '</button>';
        }
        html += '<button type="button" class="btn btn-ol btn-sm" data-act="admForceFinishAllPlayers" data-arg="' + escapeHtml(id) + '"><i class="fas fa-forward"></i> ' + (isEn ? 'Force Finish All' : 'Завершить принудительно (всех)') + '</button>';
        html += '</div>';
    }
    var order = [];
    try { order = (typeof getRoundOrder === 'function') ? getRoundOrder(r) : []; } catch (eOrd) { order = []; }
    html += '<div style="display:flex;flex-direction:column;gap:4px;">';
    plist.forEach(function(pe) {
        var p = pe[1] || {};
        var stats = { gross: 0, toPar: null, net: 0, stablefordField: 0, holesPlayed: 0 };
        try {
            if (typeof calcRoundStats === 'function') {
                stats = calcRoundStats(p.scores || {}, p.fieldHcp || 0, p.exactHcp || 0, order) || stats;
            }
        } catch (eSt) { console.warn("[silent]", eSt); }
        var pTee = (p && p.tee) || r.tee || 'wh';
        var isFin = typeof isPlayerFinishedRound === 'function' && isPlayerFinishedRound(r, pe[0]);
        html += '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12.5px;padding:6px 8px;background:rgba(255,255,255,0.03);border-radius:8px;">';
        html += '<span style="color:var(--white);font-weight:600;flex:1;min-width:120px;">' + escapeHtml(p.name || t('player')) + '</span> ';
        if (isFin) {
            html += '<span style="color:#2ecc71;font-size:11px;font-weight:700;"><i class="fas fa-check-circle"></i> ' + (currentLang === 'en' ? 'Finished' : 'Финиш') + '</span> ';
        } else if (r.status === 'active') {
            html += '<button type="button" class="btn btn-ol btn-sm" style="padding:2px 6px;font-size:10px;" data-act="admForceFinishOnePlayer" data-arg="' + escapeHtml(id) + '" data-arg2="' + escapeHtml(pe[0]) + '" title="' + (currentLang === 'en' ? 'Force finish player' : 'Завершить игрока') + '"><i class="fas fa-flag-checkered"></i></button> ';
        }
        html += fmtTeePill(pTee);
        html += '<span style="color:var(--muted);">HCP ' + (p.exactHcp != null ? fmtExactHcp(p.exactHcp) : '—') + '</span>';
        html += '<span style="color:var(--muted);">Gross <b style="color:var(--white);">' + (stats.gross || 0) + '</b></span>';
        html += '<span class="' + scoreClass(stats.toPar) + '">' + fmtScore(stats.toPar) + '</span>';
        html += '<span style="color:var(--muted);">Net <b style="color:var(--white);">' + (stats.net || 0) + '</b></span>';
        html += '<span style="color:var(--muted);">Stbl <b style="color:var(--gold);">' + (stats.stablefordField || 0) + '</b></span>';
        html += '<span style="color:var(--muted);font-size:11px;">' + (stats.holesPlayed || 0) + '/18</span>';
        html += '</div>';
    });
    html += '</div>';
    return html;
}

function renderAdmRounds(data) {
    var el = document.getElementById('adm-rounds');
    if (!el) return;

    var dateFilter = ensureAdmRoundsDateFilter();
    var range = dateFilter ? dateFilter.getRange() : { active: false, from: null, to: null, invalid: false };

    var allEntries = Object.entries(data).filter(function(e) { return e && e[1] && typeof e[1] === 'object'; });
    var totalRounds = allEntries.length;
    var entries = filterEntriesByDateRange(allEntries, range);
    entries.sort(function(a, b) { return (b[1].createdAt || 0) - (a[1].createdAt || 0); });

    if (dateFilter) dateFilter.renderSummary(entries.length, totalRounds);

    if (!entries.length) {
        var emptyText = range.active
            ? (currentLang === 'en' ? 'No rounds in the selected period' : 'Нет раундов за выбранный период')
            : (currentLang === 'en' ? 'No rounds' : 'Нет раундов');
        el.innerHTML = '<div class="empty"><i class="fas fa-flag"></i><p>' + emptyText + '</p></div>';
        return;
    }

    var playersStr = currentLang === 'en' ? ' pl.' : ' игр.';
    var soloStr = currentLang === 'en' ? ' · Solo' : ' · Соло';

    var html = '';
    entries.forEach(function(e) {
        var id = e[0], r = e[1], pc = Object.keys(r.players || {}).length;
        var expanded = !!admRoundsExpanded[id];
        var badge = (typeof buildRoundStatusBadgeHTML === 'function')
            ? buildRoundStatusBadgeHTML(r)
            : (r.status === 'active'
                ? '<span class="tn-status tn-a"><span class="live-dot" style="width:6px;height:6px;"></span> Live</span>'
                : (r.status === 'scheduled'
                    ? '<span class="tn-status tn-u"><i class="fas fa-hourglass-half"></i> ' +
                      (currentLang === 'en' ? 'Scheduled' : 'Запланирован') + '</span>'
                    : ((typeof buildRoundCompletedBadgeHTML === 'function')
                        ? buildRoundCompletedBadgeHTML(r)
                        : '<span class="tn-status tn-d">' + (currentLang === 'en' ? 'Completed' : 'Завершён') + '</span>')));

        // Исход матча у завершённого раунда (v1.195.0) — отдельным блоком ПЕРЕД
        // строкой: в свёрнутом виде он читается первым. В саму flex-строку его
        // не ставим — она сжимает вложенные блоки до нуля.
        var admOutcome = (typeof pestovoMatchOutcomeStripHTML === 'function') ? pestovoMatchOutcomeStripHTML(r) : '';
        if (admOutcome) html += '<div class="lwl-outcome" style="margin:0 0 -4px;">' + admOutcome + '</div>';
        html += '<div class="list-item adm-round-row" style="padding:9px 12px;flex-wrap:wrap;gap:8px;cursor:pointer;" data-act="admToggleRoundRow" data-arg="' + escapeHtml(id) + '">';
        html += '<i id="adm-r-chev-' + escapeHtml(id) + '" class="fas ' + (expanded ? 'fa-chevron-up' : 'fa-chevron-down') + '" style="color:var(--gold);font-size:11px;"></i>';
        html += '<div style="flex:1;min-width:180px;font-size:12.5px;"><strong style="color:var(--white);">' +
                // Дату показываем ту же, по которой работает фильтр периода (старт раунда).
                fmtDate(getRoundFilterTs(r)) + '</strong> <span style="color:var(--muted);">' + fmtTime(r.startTime) + ' · ' + pc + playersStr + ' · ' +
                escapeHtml((typeof pestovoRoundFormatBadge === 'function') ? pestovoRoundFormatBadge(r, 'Stroke') : (r.format || 'Stroke')) + (r.mode === 'solo' ? soloStr : '') + '</span> ' + badge + '</div>';
        html += '<div style="display:flex;gap:6px;" data-act="noop" data-stop="1">';
        if (r.status === 'completed') {
            html += '<button class="btn btn-og btn-sm" data-act="downloadScorecard" data-arg="' + escapeHtml(id) + '"><i class="fas fa-download"></i></button>';
        }
        html += '<button class="btn btn-r btn-sm" data-act="deleteRound" data-arg="' + escapeHtml(id) + '"><i class="fas fa-trash"></i></button>';
        html += '</div></div>';
        // Состояние матча/команды — только у идущего раунда (у завершённого
        // выше уже стоит исход, дублировать его не нужно).
        var admStateStrip = (!admOutcome && typeof pestovoRoundStateStripHTML === 'function') ? pestovoRoundStateStripHTML(r) : '';
        if (admStateStrip) html += '<div class="lwl-mp-strip" style="margin:-2px 0 6px 4px;">' + admStateStrip + '</div>';
        html += '<div id="adm-r-' + escapeHtml(id) + '" class="' + (expanded ? '' : 'hidden') + '" style="background:rgba(255,255,255,0.02);border:1px solid var(--border);border-top:none;border-radius:0 0 10px 10px;padding:10px 12px;margin:-6px 0 6px;">' +
            admRoundDetailsHtml(id, r) + '</div>';
    });

    el.innerHTML = html;
}

function deleteRound(id) {
    if (typeof db === 'undefined' || !db) {
        toast(currentLang === 'en' ? '⚠️ No database connection' : '⚠️ Нет соединения с базой', 'error');
        return;
    }
    if (!confirm(currentLang === 'en' ? 'Delete round?' : 'Удалить раунд?')) return;

    db.ref('rounds/' + id).once('value').then(function(sn) {
        var r = sn.val();
        if (r && r.players) {
            Object.keys(r.players).forEach(function(pid) {
                db.ref('users/' + pid + '/history').once('value').then(function(hSn) {
                    // Всё считаем из ОДНОГО снимка: повторное чтение сразу после
                    // remove() возвращало бы ещё не удалённые записи из кэша и
                    // портило bestGross/bestStableford.
                    var hist = hSn.val() || {};
                    var updates = {};
                    var remaining = [];
                    Object.entries(hist).forEach(function(he) {
                        if (he[1] && he[1].roundId === id) {
                            updates['users/' + pid + '/history/' + he[0]] = null;
                        } else if (he[1]) {
                            remaining.push(he[1]);
                        }
                    });
                    var bestG = null, bestS = null;
                    remaining.forEach(function(item) {
                        if (item.holes === 18 && item.gross) {
                            if (bestG === null || item.gross < bestG) bestG = item.gross;
                        }
                        if (item.holes === 18 && item.stablefordField) {
                            if (bestS === null || item.stablefordField > bestS) bestS = item.stablefordField;
                        }
                    });
                    updates['users/' + pid + '/roundsPlayed'] = remaining.length;
                    updates['users/' + pid + '/bestGross'] = bestG;
                    updates['users/' + pid + '/bestStableford'] = bestS;
                    db.ref().update(updates).catch(function() {});
                }).catch(function() {});
            });
        }

        db.ref('rounds/' + id).remove();
        db.ref('markers/' + id).remove();
        db.ref('markerAssignments/' + id).remove();
        toast(currentLang === 'en' ? 'Round deleted' : 'Раунд удалён', 'info');
    }).catch(function(err) {
        toast('❌ ' + (err && err.message ? err.message : err), 'error');
    });
}

// ==========================================
// УДАЛЕНИЕ ДАННЫХ: РАУНДЫ / ИГРОКИ / ВСЁ
// ==========================================
// Причина бага «нажимаю удалить все данные — игроки не удаляются»:
// database.rules.json разрешает запись только в ДОЧЕРНИЕ узлы
// (users/$uid, rounds/$rid, tournaments/$id, …) и запрещает запись в сами
// ветки. Прежний код делал один атомарный мульти-path update
// ({users:null, rounds:null, …}); сервер проверяет права на КАЖДЫЙ путь и
// отклоняет весь запрос целиком — поэтому не удалялось вообще ничего.
// Теперь очистка идёт в несколько слоёв:
//   1) Cloud Function wipeAllData (Admin SDK) — если развёрнута: удаляет всё
//      на сервере, правила БД ей не мешают;
//   2) иначе — из браузера: сначала ветка целиком, а если правила не
//      разрешают — каждый ребёнок отдельно (users/<uid>, usersPublic/<uid>),
//      на что прав у администратора/мастера достаточно;
//   3) всё, что удалить не удалось, честно перечисляется в тосте — никаких
//      «Все данные удалены» при живых игроках.
// Зеркало WIPE_ALL_BRANCHES из functions/index.js — держим синхронно
// (tools/test-functions-wipe.js сверяет списки).
// Намеренно не удаляются settings (конфигурация), vapid (пара ключей, иначе
// отвалятся все push-подписки) и channels (настроенные токены Telegram/VK).
var WIPE_ALL_DB_BRANCHES = [
    'users', 'usersPublic', 'rounds', 'tournaments', 'markers',
    'markerAssignments', 'alerts', 'protocols', 'broadcasts', 'reactions',
    'scoreAudit', 'hcpLog', 'leaderboard', 'push_subscriptions', 'errorReports',
    'tnDrafts', 'tnTemplates'
];

// «Удалить все раунды» — раунды и всё, что к ним привязано, без игроков.
var WIPE_ROUNDS_DB_BRANCHES = ['rounds', 'markers', 'markerAssignments', 'alerts', 'protocols'];

var WIPE_PATH_LABELS = {
    users: { ru: 'игроки', en: 'players' },
    stats: { ru: 'история и статистика игроков', en: 'player history and statistics' },
    usersPublic: { ru: 'публичные профили', en: 'public profiles' },
    rounds: { ru: 'раунды', en: 'rounds' },
    tournaments: { ru: 'турниры', en: 'tournaments' },
    markers: { ru: 'маркеры', en: 'markers' },
    markerAssignments: { ru: 'назначения маркеров', en: 'marker assignments' },
    alerts: { ru: 'вызовы', en: 'alerts' },
    protocols: { ru: 'протоколы', en: 'protocols' },
    broadcasts: { ru: 'анонсы', en: 'broadcasts' },
    reactions: { ru: 'реакции', en: 'reactions' },
    scoreAudit: { ru: 'аудит счёта', en: 'score audit' },
    hcpLog: { ru: 'журнал гандикапов', en: 'handicap log' },
    leaderboard: { ru: 'таблица результатов', en: 'leaderboard' },
    push_subscriptions: { ru: 'push-подписки', en: 'push subscriptions' },
    errorReports: { ru: 'отчёты об ошибках', en: 'error reports' },
    tnDrafts: { ru: 'черновики турниров', en: 'tournament drafts' },
    tnTemplates: { ru: 'шаблоны турниров', en: 'tournament templates' }
};

function wipeIsEn() {
    return (typeof currentLang !== 'undefined' && currentLang === 'en');
}

// Перед очисткой проверяем серверную сессию: если токен мастера
// уже истёк (tournamentMasterUntil в прошлом) — панель ещё открыта, а вот
// серверная функция и правила БД удаление отклонят, из-за чего игроки/раунды
// останутся. Поэтому для мастера проверяем срок токена до попытки очистки.
function wipeSessionProblem() {
    return new Promise(function(resolve) {
        try {
            if (typeof auth === 'undefined' || !auth) { resolve(null); return; }
            var user = auth.currentUser;
            if (!user) {
                resolve({
                    reason: 'no-session',
                    en: 'No server session: sign in again (master password or an admin account) — nothing was deleted.',
                    ru: 'Нет серверной сессии: войдите в админку заново (мастер-пароль или аккаунт администратора) — данные НЕ удалены.'
                });
                return;
            }
            if (user.uid !== 'tournament-master') { resolve(null); return; }
            user.getIdTokenResult().then(function(result) {
                var claims = (result && result.claims) || {};
                var until = Number(claims.tournamentMasterUntil || 0);
                if (claims.tournamentMaster === true && until > Date.now()) {
                    resolve(null);
                    return;
                }
                resolve({
                    reason: 'master-expired',
                    en: 'Master session expired: sign in again with the master password, then press delete again. Nothing was deleted.',
                    ru: 'Сессия мастера истекла: войдите в админку заново по мастер-паролю, затем нажмите удаление ещё раз. Данные НЕ удалены.'
                });
            }).catch(function() {
                // Не удалось проверить (сеть и т.п.) — даём реальной попытке
                // удаления самой вернуть понятную ошибку.
                resolve(null);
            });
        } catch (e) {
            resolve(null);
        }
    });
}

function wipeCurrentUid() {
    try {
        if (typeof currentUser !== 'undefined' && currentUser && currentUser.uid) return currentUser.uid;
    } catch (e) { console.warn("[silent]", e); }
    try {
        if (typeof auth !== 'undefined' && auth && auth.currentUser && auth.currentUser.uid) return auth.currentUser.uid;
    } catch (e) { console.warn("[silent]", e); }
    return null;
}

// Свой аккаунт администратора (не мастер) сохраняем: удалив его, админ
// потерял бы доступ к панели (роль admin живёт в users/<uid>).
function wipeKeepSelfUid() {
    var uid = wipeCurrentUid();
    if (!uid || uid === 'tournament-master') return null;
    var isAdmin = false;
    try {
        isAdmin = !!(currentUserData && (currentUserData.admin === true || currentUserData.role === 'admin'));
    } catch (e) { console.warn("[silent]", e); }
    return isAdmin ? uid : null;
}

function wipeSessionToast(problem) {
    var en = wipeIsEn();
    var msg = problem && (en ? problem.en : problem.ru);
    if (!msg) {
        msg = en
            ? '⚠️ No server session: sign in again (master password or admin account) — nothing was deleted'
            : '⚠️ Нет серверной сессии: войдите в админку заново (мастер-пароль или аккаунт администратора) — данные НЕ удалены';
    }
    toast('⚠️ ' + msg, 'error');
}

// ── Удаление из браузера (когда Cloud Function недоступна) ─────────────────
// Мульти-path update по дочерним путям: права проверяются на каждый путь
// отдельно, и все они (users/<uid>, usersPublic/<uid>, …) разрешены ролям
// администратора и мастера.
function wipeDeleteChunk(path, keys) {
    var updates = {};
    keys.forEach(function(k) { updates[path + '/' + k] = null; });
    return db.ref().update(updates);
}

function wipeBranchChildren(path, chunkSize, keepKeys) {
    var chunk = chunkSize || 200;
    return db.ref(path).once('value').then(function(sn) {
        var val = sn.val();
        if (!val || typeof val !== 'object') return 0;
        var keys = Object.keys(val).filter(function(k) {
            return !(keepKeys && keepKeys.indexOf(k) !== -1);
        });
        var done = 0;
        var chain = Promise.resolve();
        for (var i = 0; i < keys.length; i += chunk) {
            (function(part) {
                chain = chain.then(function() {
                    return wipeDeleteChunk(path, part).then(function() { done += part.length; });
                });
            })(keys.slice(i, i + chunk));
        }
        return chain.then(function() { return done; });
    });
}

// Глубокое удаление (для веток, где правила разрешают запись только на
// глубоких листьях, напр. markers/<rid>/<pid>/<hole>). Читает ветку,
// собирает пути листьев и обнуляет их чанками.
function wipeBranchDeep(path, maxDepth, chunkSize) {
    var chunk = chunkSize || 200;
    return db.ref(path).once('value').then(function(sn) {
        var val = sn.val();
        if (!val || typeof val !== 'object') return { path: path, ok: true, mode: 'deep-empty', count: 0 };
        var paths = [];
        function walk(node, prefix, depth) {
            if (node === null || typeof node !== 'object' || Array.isArray(node) || depth >= maxDepth) {
                paths.push(prefix);
                return;
            }
            var keys = Object.keys(node);
            if (!keys.length) { paths.push(prefix); return; }
            keys.forEach(function(k) { walk(node[k], prefix + '/' + k, depth + 1); });
        }
        Object.keys(val).forEach(function(k) { walk(val[k], path + '/' + k, 1); });
        var done = 0;
        var chain = Promise.resolve();
        for (var i = 0; i < paths.length; i += chunk) {
            (function(part) {
                chain = chain.then(function() {
                    var updates = {};
                    part.forEach(function(p) { updates[p] = null; });
                    return db.ref().update(updates).then(function() { done += part.length; });
                });
            })(paths.slice(i, i + chunk));
        }
        return chain.then(function() { return { path: path, ok: true, mode: 'deep', count: done }; });
    }).catch(function(err) {
        return { path: path, ok: false, mode: 'deep', error: err };
    });
}

// Удаляет ветку целиком; если правила запрещают запись в саму ветку —
// удаляет всех её детей по отдельности (работает и без новых правил БД).
// Для markers правила разрешают запись только на листьях (hole), поэтому
// при неудаче уходим в глубокое удаление.
function wipeDbBranch(path, opts) {
    opts = opts || {};
    var keepKeys = opts.keepKeys || null;
    var branchAttempt = (keepKeys && keepKeys.length)
        ? Promise.reject(new Error('keep-keys'))
        : db.ref(path).remove();
    return branchAttempt.then(function() {
        return { path: path, ok: true, mode: 'branch', count: null };
    }).catch(function(branchErr) {
        return wipeBranchChildren(path, opts.chunkSize, keepKeys).then(function(count) {
            return { path: path, ok: true, mode: 'children', count: count };
        }, function(err) {
            if (path === 'markers') {
                return wipeBranchDeep(path, 3, opts.chunkSize).then(function(r) {
                    if (r && r.ok) return r;
                    return { path: path, ok: false, mode: 'deep', error: (r && r.error) || err || branchErr };
                }, function(deepErr) {
                    return { path: path, ok: false, mode: 'deep', error: deepErr || err || branchErr };
                });
            }
            return { path: path, ok: false, mode: 'children', error: err || branchErr };
        });
    });
}

// После удаления раундов у оставшихся игроков не должно остаться истории
// и агрегатов из этих раундов.
function wipeRoundsResetPlayersStats() {
    if (typeof db === 'undefined' || !db) return Promise.resolve();
    return db.ref('users').once('value').then(function(sn) {
        var users = sn.val() || {};
        var updates = {};
        Object.keys(users).forEach(function(uid) {
            updates['users/' + uid + '/history'] = null;
            updates['users/' + uid + '/roundsPlayed'] = 0;
            updates['users/' + uid + '/bestGross'] = null;
            updates['users/' + uid + '/bestStableford'] = null;
            // usersPublic держит карточку игрока в списках/профиле.
            updates['usersPublic/' + uid + '/roundsPlayed'] = 0;
            updates['usersPublic/' + uid + '/bestGross'] = null;
            updates['usersPublic/' + uid + '/bestStableford'] = null;
        });
        return Object.keys(updates).length ? db.ref().update(updates) : null;
    });
}

// При полном удалении (scope=all) аккаунт текущего админа сохраняем, но его
// историю и агрегаты раундов чистим — иначе в профиле остаются «призрачные» раунды.
function wipeResetKeptUserStats(uid) {
    if (typeof db === 'undefined' || !db || !uid) return Promise.resolve();
    var updates = {};
    updates['users/' + uid + '/history'] = null;
    updates['users/' + uid + '/roundsPlayed'] = 0;
    updates['users/' + uid + '/bestGross'] = null;
    updates['users/' + uid + '/bestStableford'] = null;
    updates['usersPublic/' + uid + '/roundsPlayed'] = 0;
    updates['usersPublic/' + uid + '/bestGross'] = null;
    updates['usersPublic/' + uid + '/bestStableford'] = null;
    return db.ref().update(updates);
}

function wipeServerCall(scope) {
    return new Promise(function(resolve, reject) {
        try {
            if (typeof pestovoFunctions !== 'function') {
                reject(new Error('Cloud Functions недоступны'));
                return;
            }
            pestovoFunctions().then(function(functions) {
                return functions.httpsCallable('wipeAllData')({ scope: scope });
            }).then(function(res) {
                resolve((res && res.data) || {});
            }).catch(reject);
        } catch (e) { reject(e); }
    });
}

// 1) серверная функция (Admin SDK) — правил БД не боится;
// 2) браузерный фолбэк — по доступным путям.
function wipeDatabase(scope) {
    if (scope !== 'all' && scope !== 'rounds') return Promise.reject(new Error('Invalid wipe scope'));
    var branches = scope === 'rounds' ? WIPE_ROUNDS_DB_BRANCHES : WIPE_ALL_DB_BRANCHES;
    var keepUid = scope === 'rounds' ? null : wipeKeepSelfUid();
    return wipeServerCall(scope).then(function(res) {
        return { ok: true, via: 'server', failures: [], keptSelf: !!res.keptSelf };
    }).catch(function(serverErr) {
        // Явный отказ сервера не означает, что функция недоступна.
        var code = String(serverErr && serverErr.code || '').replace(/^functions\//, '').toLowerCase().replace(/_/g, '-');
        if (code && !['not-found', 'unavailable', 'internal', 'unimplemented', 'unknown'].includes(code)) throw serverErr;
        if (!keepUid && wipeCurrentUid() !== 'tournament-master' && scope === 'all') throw serverErr;
        try { console.warn('[wipe] server wipe unavailable, browser fallback', serverErr); } catch (e) {}
        var results = [];
        var chain = Promise.resolve();
        branches.forEach(function(path) {
            chain = chain.then(function() {
                return wipeDbBranch(path, {
                    chunkSize: 200,
                    // Сохраняем свой аккаунт админа и в users, и в usersPublic —
                    // иначе зеркало/список игроков теряют админа после browser-fallback.
                    keepKeys: ((path === 'users' || path === 'usersPublic') && keepUid) ? [keepUid] : null
                }).then(function(r) { results.push(r); });
            });
        });
        chain = chain.then(function() {
            var reset = scope === 'rounds' ? wipeRoundsResetPlayersStats() : wipeResetKeptUserStats(keepUid);
            return reset.catch(function(err) { results.push({ path: 'stats', ok: false, error: err }); });
        });
        return chain.then(function() {
            var failures = results.filter(function(r) { return !r.ok; }).map(function(r) {
                return { path: r.path, error: r.error };
            });
            return { ok: !failures.length, via: 'browser', failures: failures, keptSelf: !!keepUid };
        });
    });
}

function wipeFailureNames(failures) {
    var lang = wipeIsEn() ? 'en' : 'ru';
    return failures.map(function(f) {
        var label = WIPE_PATH_LABELS[f.path];
        return label ? (label[lang] || f.path) : f.path;
    }).join(', ');
}

function wipeResultToast(res, opts) {
    opts = opts || {};
    var en = wipeIsEn();
    var failures = res.failures || [];
    // Ветки, которые браузер объективно не может удалить по RTDB-правилам
    // (нужен Admin SDK / серверная функция). Их «частичный» провал не должен
    // маскировать успешное удаление игроков и раундов.
    var BROWSER_LIMITED = { scoreAudit: 1, hcpLog: 1, markers: 1, tnDrafts: 1, push_subscriptions: 1, leaderboard: 1 };
    var critical = failures.filter(function(f) { return !BROWSER_LIMITED[f.path]; });
    var auxiliary = failures.filter(function(f) { return !!BROWSER_LIMITED[f.path]; });

    if (res.ok) {
        var base = opts.scope === 'rounds'
            ? (en ? 'All rounds and history deleted' : 'Все раунды и история удалены')
            : (en ? 'All players and rounds deleted everywhere' : 'Все игроки и раунды полностью удалены');
        if (res.keptSelf) base += en ? ' (your admin account was kept)' : ' (ваш аккаунт администратора сохранён)';
        toast(base, 'info');
        return;
    }

    if (critical.length === 0 && auxiliary.length > 0) {
        // Основные данные удалены; остались только ветки, недоступные браузеру.
        var auxNames = wipeFailureNames(auxiliary);
        var base2 = opts.scope === 'rounds'
            ? (en ? 'Rounds and history deleted.' : 'Раунды и история удалены.')
            : (en ? 'Players and rounds deleted.' : 'Игроки и раунды удалены.');
        if (res.keptSelf) base2 += en ? ' (Your admin account was kept.)' : ' (Ваш аккаунт администратора сохранён.)';
        base2 += en
            ? ' Some service logs could not be removed by the browser (deploy the server function for a full wipe): ' + auxNames + '.'
            : ' Часть служебных данных браузер не смог удалить (для полной очистки разверните серверную функцию): ' + auxNames + '.';
        toast(base2, 'warn');
        return;
    }

    var names = wipeFailureNames(failures);
    var critNames = wipeFailureNames(critical);
    toast(en
        ? '⚠️ Deletion incomplete. Critical data NOT deleted: ' + critNames + '. Sign in again with a fresh admin/master session and retry. If it still fails, deploy the server function and rules: firebase deploy --only functions,database. (All failed: ' + names + ')'
        : '⚠️ Удаление не завершено. Критичные данные НЕ удалены: ' + critNames + '. Войдите в админку заново (актуальная сессия администратора/мастера) и повторите. Если не поможет — разверните серверную функцию и правила: firebase deploy --only functions,database. (Не удалены: ' + names + ')', 'error');
}

// ── Кнопки админки ─────────────────────────────────────────────────────────
function clearRounds() {
    var en = wipeIsEn();
    if (!confirm(en ? 'Delete ALL rounds and history? This cannot be undone!' : 'Удалить ВСЕ раунды и всю историю? Это необратимо!') ||
        !confirm(en ? 'Are you sure?' : 'Точно уверены?')) return;

    if (typeof db === 'undefined' || !db) {
        try { if (typeof pestovoWipeLocalSessions === 'function') pestovoWipeLocalSessions(); } catch (e) { console.warn("[silent]", e); }
        toast(en ? 'No database connection: local sessions cleared' : 'Нет соединения с базой: локальные сессии очищены', 'info');
        return Promise.resolve();
    }
    return wipeSessionProblem().then(function(sessionErr) {
        if (sessionErr) { wipeSessionToast(sessionErr); return; }

        return wipeDatabase('rounds').then(function(res) {
            if (typeof pestovoLogData === 'function') {
                pestovoLogData('data.clear.rounds', (en ? 'All rounds and history cleared' : 'Удалены все раунды и история') +
                    (res && res.ok ? '' : (en ? ' — partially: ' : ' — частично: ') + wipeFailureNames((res && res.failures) || [])),
                    { ok: !!(res && res.ok), via: (res && res.via) || '', scope: 'rounds' });
            }
            // Сбрасываем игровые сессии на всех устройствах.
            safeAfterWipeStep(function() { if (typeof pestovoWipeLocalSessions === 'function') pestovoWipeLocalSessions(); });
            safeAfterWipeStep(function() { db.ref('settings/sessions_reset_ts').set(Date.now()).catch(function() {}); });
            safeAfterWipeStep(function() { if (typeof loadAdmRounds === 'function') loadAdmRounds(); });
            safeAfterWipeStep(function() { if (typeof loadAdmGroups === 'function') loadAdmGroups(); });
            safeAfterWipeStep(function() { if (typeof loadAdmPlayers === 'function') loadAdmPlayers(); });
            wipeResultToast(res, { scope: 'rounds' });
        }).catch(function(err) {
            toast((en ? 'Error: ' : 'Ошибка: ') + (err && err.message ? err.message : err) +
                (en ? ' — data was NOT deleted' : ' — данные НЕ удалены'), 'error');
        });
    });
}

// Полностью удаляет ВСЕХ игроков И все раунды, чтобы после этого нигде
// (списки, автоподбор, история, статистика, лидерборды) не осталось следов.
function clearAllData() {
    var en = wipeIsEn();
    var msg1 = en
        ? 'Delete ALL players AND ALL rounds? Everything will be permanently removed and cannot be recovered!'
        : 'Удалить ВСЕХ игроков И ВСЕ раунды? Все данные будут удалены безвозвратно и нигде не появятся снова!';
    var msg2 = en
        ? 'This is irreversible. Are you absolutely sure?'
        : 'Это действие необратимо. Вы абсолютно уверены?';

    if (!confirm(msg1) || !confirm(msg2)) return;

    if (typeof db === 'undefined' || !db) {
        // Оффлайн-режим: чистим только локальные кэши
        if (typeof wipeLocalPlayerCaches === 'function') wipeLocalPlayerCaches();
        try {
            localStorage.setItem('pestovo_deleted_player_ids', JSON.stringify([]));
        } catch (e) { console.warn("[silent]", e); }
        if (typeof loadAdmPlayers === 'function') loadAdmPlayers();
        if (typeof loadAdmRounds === 'function') loadAdmRounds();
        toast(en ? 'All data deleted (offline caches)' : 'Все данные удалены (локальные кэши)', 'info');
        return Promise.resolve();
    }
    return wipeSessionProblem().then(function(sessionErr) {
        if (sessionErr) { wipeSessionToast(sessionErr); return; }

        return wipeDatabase('all').then(function(res) {
            if (typeof pestovoLogData === 'function') {
                pestovoLogData('data.clear.all', (en ? 'All players and rounds cleared' : 'Удалены все игроки и раунды') +
                    (res && res.ok ? '' : (en ? ' — partially: ' : ' — частично: ') + wipeFailureNames((res && res.failures) || [])),
                    { ok: !!(res && res.ok), via: (res && res.via) || '', scope: 'all' });
            }
            // Локальные кэши и «прячем» игроков: каждый шаг в своём try/catch,
            // чтобы сбой локального кэша не выглядел как неудачное удаление.
            safeAfterWipeStep(function() { if (typeof wipeLocalPlayerCaches === 'function') wipeLocalPlayerCaches(); });
            safeAfterWipeStep(function() { localStorage.setItem('pestovo_deleted_player_ids', JSON.stringify([])); });
            safeAfterWipeStep(function() { if (typeof pestovoWipeLocalSessions === 'function') pestovoWipeLocalSessions(); });
            // Сброс ВСЕХ сессий на устройствах игроков (доступ к раундам,
            // текущие лунки, FIO-сессии) — клиенты слушают этот ключ.
            safeAfterWipeStep(function() { db.ref('settings/sessions_reset_ts').set(Date.now()).catch(function() {}); });
            safeAfterWipeStep(function() { if (typeof syncKnownPlayersCache === 'function') syncKnownPlayersCache(); });
            safeAfterWipeStep(function() { if (typeof loadAdmPlayers === 'function') loadAdmPlayers(); });
            safeAfterWipeStep(function() { if (typeof loadAdmRounds === 'function') loadAdmRounds(); });
            safeAfterWipeStep(function() { if (typeof loadAdmTournaments === 'function') loadAdmTournaments(); });
            wipeResultToast(res, { scope: 'all' });
            if (res.ok && typeof vib === 'function') { try { vib([60, 40, 60]); } catch (e) { console.warn("[silent]", e); } }
        }).catch(function(err) {
            // Ошибка базы: данные НЕ удалены — сообщаем честно.
            toast((en ? 'Error: ' : 'Ошибка: ') + (err && err.message ? err.message : err) +
                (en ? ' — data was NOT deleted' : ' — данные НЕ удалены'), 'error');
        });
    });
}

// Любой шаг после успешного удаления данных не должен «превращаться» в
// ошибку удаления: локалку и открытые списки обновляем «мягко».
function safeAfterWipeStep(fn) {
    try { fn(); } catch (e) { try { console.warn('[wipe] step failed', e); } catch (_) { console.warn("[silent]", _); } }
}

// Удаляет АБСОЛЮТНО ВСЕ данные: турниры, игроков, раунды, историю, маркеры,
// протоколы, трансляции, реакции, алерты, а также все локальные кэши и
// «демо-имена». Настройки (дизайн, доступ в админку, интеграции) сохраняются,
// чтобы после очистки админка осталась доступной.
var WIPE_ALL_KEEP_LOCAL_KEYS = [
    'pestovo_is_admin', 'pestovo_admin_access_source', 'pestovo_admin_access_remember',
    'pestovo_adm_logged_in', 'pestovo_adm_remember', 'pestovo_lang', 'pestovo_theme',
    'pestovo_saved_email', 'pestovo_saved_remember'
];

function wipeAllLocalData() {
    [localStorage, sessionStorage].forEach(function(storageObj) {
        var keys = [];
        try {
            for (var i = 0; i < storageObj.length; i++) keys.push(storageObj.key(i));
        } catch(e) { return; }
        keys.forEach(function(k) {
            if (!k) return;
            if (WIPE_ALL_KEEP_LOCAL_KEYS.indexOf(k) !== -1) return;
            if (k.indexOf('pestovo_') !== 0 && k !== 'pwa_install_dismissed') return;
            safeStorageRemove(storageObj, k);
        });
    });
    if (typeof wipeLocalPlayerCaches === 'function') wipeLocalPlayerCaches();
    try { localStorage.setItem('pestovo_deleted_player_ids', JSON.stringify([])); } catch (e) { console.warn("[silent]", e); }
    try { localStorage.setItem('pestovo_defaults_cleared', 'true'); } catch (e) { console.warn("[silent]", e); }
}

function wipeEverything() {
    var en = wipeIsEn();
    var msg1 = en
        ? 'Delete ABSOLUTELY EVERYTHING? Tournaments, players, rounds, history, markers, protocols, broadcasts, demo names and all local caches will be permanently erased!'
        : 'Удалить АБСОЛЮТНО ВСЕ данные? Турниры, игроки, раунды, история, маркеры, протоколы, трансляции, демо-имена и все локальные кэши будут стёрты безвозвратно!';
    var msg2 = en
        ? 'This cannot be undone. Type DELETE to confirm.'
        : 'Это действие необратимо. Введите УДАЛИТЬ для подтверждения.';
    var word = en ? 'DELETE' : 'УДАЛИТЬ';

    if (!confirm(msg1)) return;
    var typed = null;
    try { typed = prompt(msg2, ''); } catch (e) { typed = null; }
    if (typed === null) return; // Отмена или недоступный prompt — подтверждения нет.
    if (String(typed).trim().toUpperCase() !== word && String(typed).trim().toUpperCase() !== 'DELETE') {
        toast(en ? 'Cancelled: confirmation word did not match' : 'Отменено: слово подтверждения не совпало', 'info');
        return;
    }

    var finish = function(res) {
        if (typeof pestovoLogData === 'function') {
            pestovoLogData('data.clear.everything', (en ? 'EVERYTHING cleared: tournaments, players, rounds, history' : 'Удалено АБСОЛЮТНО ВСЁ: турниры, игроки, раунды, история') +
                (res && res.ok ? '' : (en ? ' — partially: ' : ' — частично: ') + wipeFailureNames((res && res.failures) || [])),
                { ok: !!(res && res.ok), via: (res && res.via) || '', scope: 'everything' });
        }
        safeAfterWipeStep(function() { wipeAllLocalData(); });
        // Сбрасываем локальные сессии на всех устройствах после полной очистки.
        safeAfterWipeStep(function() {
            if (typeof db !== 'undefined' && db) {
                db.ref('settings/sessions_reset_ts').set(Date.now()).catch(function() {});
            }
        });
        safeAfterWipeStep(function() { if (typeof pestovoWipeLocalSessions === 'function') pestovoWipeLocalSessions(); });
        safeAfterWipeStep(function() { if (typeof syncKnownPlayersCache === 'function') syncKnownPlayersCache(); });
        safeAfterWipeStep(function() { if (typeof loadAdmPlayers === 'function') loadAdmPlayers(); });
        safeAfterWipeStep(function() { if (typeof loadAdmRounds === 'function') loadAdmRounds(); });
        safeAfterWipeStep(function() { if (typeof loadAdmTournaments === 'function') loadAdmTournaments(); });
        wipeResultToast(res, { scope: 'all' });
        if (res.ok && typeof vib === 'function') { try { vib([60, 40, 60]); } catch (e) { console.warn("[silent]", e); } }
        if (res.ok) setTimeout(function() { location.reload(); }, 1200);
    };

    if (typeof db === 'undefined' || !db) {
        if (typeof pestovoLogData === 'function') {
            pestovoLogData('data.clear.everything', (en ? 'Wipe-all was done without a database (local caches only)' : 'Полная очистка без базы (только локальные кэши)'), { via: 'offline' });
        }
        wipeAllLocalData();
        toast(en ? 'Only local caches cleared. Server data was not deleted.' : 'Очищены только локальные кэши. Данные на сервере не удалены.', 'warn');
        return Promise.resolve();
    }
    return wipeSessionProblem().then(function(sessionErr) {
        if (sessionErr) { wipeSessionToast(sessionErr); return; }
        return wipeDatabase('all').then(finish).catch(function(err) {
            toast((en ? 'Error: ' : 'Ошибка: ') + (err && err.message ? err.message : err) +
                (en ? ' — data was NOT deleted' : ' — данные НЕ удалены'), 'error');
        });
    });
}
