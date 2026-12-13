document.addEventListener('DOMContentLoaded', function() {
    var roundQ = new URLSearchParams(window.location.search).get('round');
    if (roundQ) {
        var asQ = new URLSearchParams(window.location.search).get('as');
        var dest = 'setup-round.html?round=' + encodeURIComponent(roundQ);
        if (asQ) dest += '&as=' + encodeURIComponent(asQ);
        window.location.replace(dest);
        return;
    }
    initNav();
    buildCourseCard();
    if (typeof db === 'undefined' || !db) {
        // Firebase SDK не доехал (слабая мобильная сеть, блокировка CDN):
        // честно показываем ошибку загрузки вместо вечных скелетонов.
        showHomeDataError();
    } else {
        loadLiveRounds();
        loadRecentResults();
        loadClubStats();
        loadMyActiveRounds('my-active-rounds-container');
        monitorHomeDataConnection();
    }
    // погодный виджет инициализируется в initNav() с правильным контейнером
});

// Чипы с гандикапами игрока — показываются рядом с именем
// в списках на главной странице: точный и полевой.
// Отображение: ТИ, точный гандикап, полевой гандикап
function buildFieldHcpChip(p) {
    var val = p && p.fieldHcp !== undefined && p.fieldHcp !== null && p.fieldHcp !== ''
        ? fmtFieldHcp(p.fieldHcp) : '—';
    var bandClass = typeof fieldHcpBandClass === 'function' ? fieldHcpBandClass(p && p.fieldHcp) : '';
    var bandTitle = typeof fieldHcpBandTitle === 'function' ? fieldHcpBandTitle(p && p.fieldHcp) : '';
    return '<span class="hcp-chip ' + bandClass + '" title="' + bandTitle + '">' + t('field_hcp_short') + ' ' + val + '</span>';
}

function buildExactHcpChip(p) {
    var val = p && p.exactHcp !== undefined && p.exactHcp !== null && p.exactHcp !== ''
        ? fmtExactHcp(p.exactHcp) : '—';
    return '<span class="hcp-chip hcp-chip-exact">' + t('exact_hcp_short') + ' ' + val + '</span>';
}

function buildPlayerTeeBadge(p, roundData) {
    var rawTee = (p && p.tee) || (roundData && roundData.tee) || 'wh';
    var teeCode = typeof pestovoNormalizeTeeCode === 'function' ? pestovoNormalizeTeeCode(rawTee) : 'wh';
    var teeName = typeof pestovoTeeLabel === 'function' ? pestovoTeeLabel(teeCode) : 'Белый';
    return '<span class="tee-pill tee-' + teeCode + '" style="font-size:9.5px;padding:1px 7px;margin-left:6px;vertical-align:middle;">' + escapeHtml(teeName) + '</span>';
}

function buildPlayerBadges(p, roundData) {
    // Порядок по требованию: ТИ, точный гандикап, полевой гандикап
    var teeBadge = buildPlayerTeeBadge(p, roundData);
    var exactBadge = buildExactHcpChip(p);
    var fieldBadge = buildFieldHcpChip(p);
    return teeBadge + exactBadge + fieldBadge;
}

function buildCourseCard() {
    var el = document.getElementById('course-card');
    if (!el) return;
    var teeKeys = ['bk','bl','wh','rd'];
    var isEn = currentLang === 'en';

    var outStr = isEn ? 'OUT' : 'OUT';
    var inStr = isEn ? 'IN' : 'IN';
    var totalStr = isEn ? 'TOTAL' : 'ВСЕГО';
    var parStr = isEn ? 'Par' : 'Пар';
    var indexStr = isEn ? 'Index' : 'Индекс';

    var hdrLblLong = isEn ? 'Tee / Hole' : 'ТИ / Лунка';
    var hdrLblShort = isEn ? 'Tee' : 'ТИ';

    // Front 9 (OUT). Заголовками «Первые 9 / Вторые 9» больше не дублируем
    // разбиение девяток — оно и так читается из колонок OUT/IN.
    var html = '<div class="pestovo-modern-scorecard msc-course-panel">';
    html += '<div class="msc-tile-grid msc-grid-9">';

    // Header row
    html += '<div class="msc-tile msc-hdr-lbl"><span class="msc-total-long">' + hdrLblLong + '</span><span class="msc-total-short">' + hdrLblShort + '</span></div>';
    for (var h = 1; h <= 9; h++) html += '<div class="msc-tile msc-hdr-num">' + h + '</div>';
    html += '<div class="msc-tile msc-hdr-tot">' + outStr + '</div>';

    // Tees
    teeKeys.forEach(function(tKey) {
        html += '<div class="msc-tile msc-lbl-' + tKey + '"><span class="msc-tee-dot msc-dot-' + tKey + '"></span>' + t('tee_' + tKey) + '</div>';
        var sum = 0;
        for (var h = 1; h <= 9; h++) {
            var d = holeDist(h, tKey);
            sum += d;
            html += '<div class="msc-tile msc-val-' + tKey + '">' + d + '</div>';
        }
        html += '<div class="msc-tile msc-tot-' + tKey + '">' + sum + '</div>';
    });

    // Par row
    html += '<div class="msc-tile msc-lbl-par">' + parStr + '</div>';
    var pO = 0;
    for (h = 1; h <= 9; h++) {
        var p = holePar(h);
        pO += p;
        html += '<div class="msc-tile msc-val-par">' + p + '</div>';
    }
    html += '<div class="msc-tile msc-tot-par">' + pO + '</div>';

    // Index row
    html += '<div class="msc-tile msc-lbl-idx">' + indexStr + '</div>';
    for (h = 1; h <= 9; h++) {
        html += '<div class="msc-tile msc-val-idx">' + holeHcp(h) + '</div>';
    }
    html += '<div class="msc-tile msc-tot-idx">—</div>';

    html += '</div></div>';

    // Back 9 (IN & TOTAL)
    html += '<div class="pestovo-modern-scorecard msc-course-panel">';
    html += '<div class="msc-tile-grid msc-grid-10">';

    // Header row
    html += '<div class="msc-tile msc-hdr-lbl"><span class="msc-total-long">' + hdrLblLong + '</span><span class="msc-total-short">' + hdrLblShort + '</span></div>';
    for (h = 10; h <= 18; h++) html += '<div class="msc-tile msc-hdr-num">' + h + '</div>';
    html += '<div class="msc-tile msc-hdr-tot">' + inStr + '</div>';
    html += '<div class="msc-tile msc-hdr-tot msc-hdr-final"><span class="msc-total-long">' + totalStr + '</span><span class="msc-total-short">Σ</span></div>';

    // Tees
    teeKeys.forEach(function(tKey) {
        html += '<div class="msc-tile msc-lbl-' + tKey + '"><span class="msc-tee-dot msc-dot-' + tKey + '"></span>' + t('tee_' + tKey) + '</div>';
        var sumI = 0, sumO = 0;
        for (var h = 1; h <= 9; h++) sumO += holeDist(h, tKey);
        for (h = 10; h <= 18; h++) {
            var d = holeDist(h, tKey);
            sumI += d;
            html += '<div class="msc-tile msc-val-' + tKey + '">' + d + '</div>';
        }
        html += '<div class="msc-tile msc-tot-' + tKey + '">' + sumI + '</div>';
        html += '<div class="msc-tile msc-tot-' + tKey + ' msc-tot-final">' + (sumO + sumI) + '</div>';
    });

    // Par row
    html += '<div class="msc-tile msc-lbl-par">' + parStr + '</div>';
    var pI = 0;
    for (h = 10; h <= 18; h++) {
        p = holePar(h);
        pI += p;
        html += '<div class="msc-tile msc-val-par">' + p + '</div>';
    }
    html += '<div class="msc-tile msc-tot-par">' + pI + '</div>';
    html += '<div class="msc-tile msc-tot-par msc-tot-final">' + (pO + pI) + '</div>';

    // Index row
    html += '<div class="msc-tile msc-lbl-idx">' + indexStr + '</div>';
    for (h = 10; h <= 18; h++) {
        html += '<div class="msc-tile msc-val-idx">' + holeHcp(h) + '</div>';
    }
    html += '<div class="msc-tile msc-tot-idx">—</div>';
    html += '<div class="msc-tile msc-tot-idx msc-tot-final">—</div>';

    html += '</div></div>';

    el.innerHTML = html;
}

function renderCourseHolesStrip(activeEntries) {
    var stripEl = document.getElementById('course-holes-strip');
    if (!stripEl) return;

    var isEn = currentLang === 'en';
    var holeCount = {};
    var latestStart = { 1: 0, 10: 0 };
    for (var i = 1; i <= 18; i++) holeCount[i] = 0;

    // Статистика по девяткам для подсказки «С какой лунки лучше стартовать»:
    // сколько игроков сейчас в поле на каждой девятке и их суммарный гандикап.
    var nine = {
        front: { players: 0, hcpSum: 0, exactSum: 0 },
        back: { players: 0, hcpSum: 0, exactSum: 0 }
    };

    var totalPlayers = 0;

    (activeEntries || []).forEach(function(e) {
        var r = e[1] || {};
        // В блоке «Сейчас на поле» показываем последний активный старт с
        // двух стартовых ти. Время берётся из самого раунда, а не из времени
        // создания записи, поэтому остаётся верным для отложенного старта.
        var startHole = parseInt(r.startHole) || 1;
        var startTime = typeof normalizeTimestampMs === 'function'
            ? normalizeTimestampMs(r.startTime)
            : (parseInt(r.startTime) || 0);
        // «Последний старт» относится только к сегодняшнему игровому дню.
        // Старый активный раунд, оставшийся со вчера, не должен показывать
        // вчерашнее время (например, 15:53) в сегодняшнем блоке.
        if ((startHole === 1 || startHole === 10) &&
            typeof isTodayTimestamp === 'function' && isTodayTimestamp(startTime) &&
            startTime > latestStart[startHole]) {
            latestStart[startHole] = startTime;
        }
        var players = r.players || {};
        var order = getRoundOrder(r);
        Object.entries(players).forEach(function(pe) {
            var p = pe[1];
            if (p && typeof isPlayerDeleted === 'function' && isPlayerDeleted(pe[0], p.name)) return;
            var scores = p.scores || {};
            var stats = calcRoundStats(scores, p.fieldHcp || 0, p.exactHcp || 0, order);
            // Сдавший карточку (обычно или досрочно) на поле уже не играет.
            // Раньше такой игрок оставался «на лунке N», пока его партнёр не
            // доиграет: карта поля и счётчик «всего на поле» показывали лишнего.
            if (typeof isPlayerRoundClosed === 'function' && isPlayerRoundClosed(r, pe[0], stats, order)) return;
            totalPlayers++;
            var curHole = typeof playerCurrentHole === 'function'
                ? playerCurrentHole(r, pe[0], p, stats, order)
                : stats.currentHole;
            if (curHole && holeCount[curHole] !== undefined) {
                holeCount[curHole]++;
                // Игрок физически находится на этой лунке — учитываем его
                // в загруженности соответствующей девятки вместе с гандикапом.
                var side = curHole <= 9 ? nine.front : nine.back;
                side.players++;
                var hcpVal = (p.fieldHcp !== undefined && p.fieldHcp !== null && p.fieldHcp !== '')
                    ? (parseFloat(p.fieldHcp) || 0)
                    : (parseFloat(p.exactHcp) || 0);
                side.hcpSum += hcpVal;
                // Точный гандикап считаем отдельно: в подсказке показываем оба среднего.
                var exactVal = (p.exactHcp !== undefined && p.exactHcp !== null && p.exactHcp !== '')
                    ? (parseFloat(p.exactHcp) || 0)
                    : hcpVal;
                side.exactSum += exactVal;
            }
        });
    });

    var totalLabel = t('total_players_on_course');

    var lastStartLabel = isEn ? 'Latest tee start' : 'Последний старт';
    var holeLabel = isEn ? 'Hole' : 'Лунка';
    var noStartLabel = '—';

    // Компактный блок «Сейчас на поле»: одна строка «Всего игроков на поле»,
    // ниже — «Последний старт». Без дублирования количества игроков и статистики.
    var html = '<div class="chs-strip-title"><i class="fas fa-map"></i> ' + t('field_map_title') + '</div>' +
        '<div class="chs-total-bar"><span class="chs-total-icon"><i class="fas fa-users"></i></span>' +
        '<span class="chs-total-lbl">' + totalLabel + ':</span>' +
        '<b class="chs-total-val">' + totalPlayers + '</b></div>' +
        '<div class="chs-starts" aria-label="' + lastStartLabel + '">' +
            '<span class="chs-starts-title"><i class="fas fa-clock"></i> ' + lastStartLabel + ':</span>' +
            '<span class="chs-start-pill"><span>' + holeLabel + ' 1</span><b>' + (latestStart[1] ? fmtTime(latestStart[1]) : noStartLabel) + '</b></span>' +
            '<span class="chs-start-pill"><span>' + holeLabel + ' 10</span><b>' + (latestStart[10] ? fmtTime(latestStart[10]) : noStartLabel) + '</b></span>' +
        '</div>';

    html += '<div class="chs-grid">';
    for (var h = 1; h <= 18; h++) {
        var cnt = holeCount[h];
        var busy = cnt > 0;
        var title = isEn
            ? 'Hole ' + h + (busy ? ' — ' + cnt + ' ' + (cnt === 1 ? 'player' : 'players') + ' playing' : ' — free')
            : 'Лунка ' + h + (busy ? ' — идёт игра (' + cnt + ' ' + pluralN(cnt, 'игрок', 'игрока', 'игроков') + ')' : ' — свободна');
        html += '<div class="chs-cell ' + (busy ? 'chs-busy' : 'chs-free') + '" title="' + title + '">' +
            '<span class="chs-n">' + h + '</span>' +
            '<i class="fas fa-circle chs-dot' + (busy ? ' chs-live' : '') + '"></i>' +
            (busy ? '<span class="chs-cnt">' + cnt + '</span>' : '') +
            '</div>';
    }
    html += '</div>';

    // Разворачиваемая вкладка-подсказка: с какой лунки лучше стартовать прямо сейчас.
    // По умолчанию свёрнута («карточки свёрнуты»).
    html += buildStartHintHTML(nine, isEn);

    // Блок «Карта лунок и старты» всегда полностью развёрнут: без кнопки
    // свернуть/развернуть. Внутри — счётчик игроков, старты и карта лунок.
    stripEl.innerHTML = html;
}

// Состояние вкладки-подсказки сохраняется между перерисовками ленты:
// блок «Сейчас на поле» обновляется в реальном времени.
var startHintOpen = true;

function toggleStartHint() {
    startHintOpen = !startHintOpen;
    var body = document.getElementById('chs-hint-body');
    var icon = document.getElementById('chs-hint-icon');
    var btn = document.getElementById('chs-hint-toggle');
    if (body) body.classList.toggle('hidden', !startHintOpen);
    if (icon) icon.className = startHintOpen ? 'fas fa-chevron-up' : 'fas fa-chevron-down';
    if (btn) btn.setAttribute('aria-expanded', startHintOpen ? 'true' : 'false');
}

function buildStartHintHTML(nine, isEn) {
    var front = nine.front, back = nine.back;
    var fAvg = front.players ? front.hcpSum / front.players : 0;
    var bAvg = back.players ? back.hcpSum / back.players : 0;
    var fExact = front.players ? front.exactSum / front.players : 0;
    var bExact = back.players ? back.exactSum / back.players : 0;

    // Совокупная «загруженность» девятки: каждый игрок в поле и высокий средний
    // гандикап (чем выше гандикап, тем медленнее темп игры) увеличивают риск
    // задержек. Стартуем с той девятки, где загрузка меньше.
    var fLoad = front.players * 3 + fAvg;
    var bLoad = back.players * 3 + bAvg;

    var recoHole = null;
    var why = '';
    if (front.players === 0 && back.players === 0) {
        why = isEn
            ? '💡 The course is free right now — you can start from any hole (hole 1 by default).'
            : '💡 Поле сейчас свободно — можно стартовать с любой лунки (по умолчанию с лунки 1).';
    } else if (Math.abs(fLoad - bLoad) < 1) {
        why = isEn
            ? '💡 Both nines are similarly loaded right now — start from any hole (hole 1 by default).'
            : '💡 Загруженность девяток сейчас примерно одинаковая — можно стартовать с любой лунки (по умолчанию с лунки 1).';
    } else {
        var winner = fLoad < bLoad ? front : back;
        var loser = fLoad < bLoad ? back : front;
        var winnerAvg = fLoad < bLoad ? fAvg : bAvg;
        var loserAvg = fLoad < bLoad ? bAvg : fAvg;
        recoHole = fLoad < bLoad ? 1 : 10;

        var parts = [];
        if (winner.players === 0) {
            parts.push(isEn ? 'no one is playing there right now' : 'там сейчас никто не играет');
        } else {
            if (winner.players < loser.players) {
                parts.push(isEn ? 'fewer players on that nine' : 'на этой девятке сейчас меньше игроков');
            }
            if (loser.players > 0 && winnerAvg < loserAvg - 0.5) {
                parts.push(isEn
                    ? 'their average handicap is lower, so play moves faster'
                    : 'средний гандикап играющих ниже — игра идёт быстрее');
            }
            if (!parts.length) {
                parts.push(isEn ? 'that nine is lighter right now' : 'эта девятка сейчас менее загружена');
            }
        }

        var startPhrase = isEn ? '💡 Better to start from ' : '💡 Лучше стартовать ';
        var startHoleName = recoHole === 1
            ? (isEn ? 'the first nine — hole 1' : 'с первой девятки — с лунки 1')
            : (isEn ? 'the second nine — hole 10' : 'со второй девятки — с лунки 10');
        why = startPhrase + startHoleName + ': ' + parts.join(', ') + '.';
    }

    var bodyCls = startHintOpen ? '' : ' hidden';
    var iconCls = startHintOpen ? 'fas fa-chevron-up' : 'fas fa-chevron-down';
    var ariaExp = startHintOpen ? 'true' : 'false';

    var recoHtml = '';
    if (recoHole) {
        var recoLbl = isEn ? 'Recommended start' : 'Рекомендуемый старт';
        var holeLbl = isEn ? 'Hole' : 'Лунка';
        recoHtml = '<span class="chs-hint-start"><i class="fas fa-flag-checkered"></i> ' + recoLbl + ': <b>' + holeLbl + ' ' + recoHole + '</b></span>';
    }

    var fmtAvg = function (n) { return n > 0 ? (Math.round(n * 10) / 10).toFixed(1) : '—'; };
    var playersLbl = function (n) {
        return isEn ? (n === 1 ? 'player in the field' : 'players in the field') : pluralN(n, 'игрок в поле', 'игрока в поле', 'игроков в поле');
    };
    var avgFieldLbl = isEn ? 'avg field HCP' : 'средний полевой HCP';
    var avgExactLbl = isEn ? 'avg exact HCP' : 'средний точный HCP';
    var frontTitle = isEn ? 'First nine' : 'Первая девятка';
    var backTitle = isEn ? 'Second nine' : 'Вторая девятка';
    var holesSpan = function (a, b) { return isEn ? ' (holes ' + a + '–' + b + ')' : ' (лунки ' + a + '–' + b + ')'; };

    var frontBetter = recoHole === 1;
    var backBetter = recoHole === 10;

    var noteTxt = isEn
        ? 'The hint takes into account everyone on the course right now: how loaded each nine is and the average handicap of the players (the higher the handicap, the slower the pace). Choose your start hole when you begin a round.'
        : 'Подсказка учитывает всех, кто сейчас в поле: загруженность каждой девятки и средний гандикап играющих (чем выше гандикап, тем медленнее темп). Стартовую лунку можно выбрать при создании раунда.';

    var html = '<div class="chs-hint">' +
        '<button type="button" class="chs-hint-toggle" id="chs-hint-toggle" data-act="toggleStartHint" aria-expanded="' + ariaExp + '">' +
        '<span class="chs-hint-title"><i class="fas fa-lightbulb"></i> ' + t('start_hint_title') + '</span>' +
        '<i class="' + iconCls + '" id="chs-hint-icon"></i>' +
        '</button>' +
        '<div class="chs-hint-body' + bodyCls + '" id="chs-hint-body">' +
        '<div class="chs-hint-reco">' + recoHtml + '<span class="chs-hint-why">' + why + '</span></div>' +
        '<div class="chs-hint-nines">' +
        '<div class="chs-hint-nine' + (frontBetter ? ' is-better' : '') + '">' +
        '<div class="chs-hint-nine-t">' + (frontBetter ? '<i class="fas fa-circle-check"></i> ' : '') + frontTitle + holesSpan(1, 9) + '</div>' +
        '<div class="chs-hint-nine-stats">' +
        '<div class="chs-hint-stat"><b>' + front.players + '</b><span>' + playersLbl(front.players) + '</span></div>' +
        '<div class="chs-hint-stat"><b>' + fmtAvg(fAvg) + '</b><span>' + avgFieldLbl + '</span></div>' +
        '<div class="chs-hint-stat"><b>' + fmtAvg(fExact) + '</b><span>' + avgExactLbl + '</span></div>' +
        '</div>' +
        '</div>' +
        '<div class="chs-hint-nine' + (backBetter ? ' is-better' : '') + '">' +
        '<div class="chs-hint-nine-t">' + (backBetter ? '<i class="fas fa-circle-check"></i> ' : '') + backTitle + holesSpan(10, 18) + '</div>' +
        '<div class="chs-hint-nine-stats">' +
        '<div class="chs-hint-stat"><b>' + back.players + '</b><span>' + playersLbl(back.players) + '</span></div>' +
        '<div class="chs-hint-stat"><b>' + fmtAvg(bAvg) + '</b><span>' + avgFieldLbl + '</span></div>' +
        '<div class="chs-hint-stat"><b>' + fmtAvg(bExact) + '</b><span>' + avgExactLbl + '</span></div>' +
        '</div>' +
        '</div>' +
        '</div>' +
        '<p class="chs-hint-note">' + noteTxt + '</p>' +
        '</div>' +
        '</div>';

    return html;
}

// ==========================================
// БЛОК «СЕЙЧАС НА ПОЛЕ»: ЕДИНЫЙ СПИСОК ИГРОКОВ
// Все игроки всех активных раундов — в одном списке:
// ИМЯ · ЛУНКА · СЧЁТ · СТАРТ. Тап по строке — детали
// (бейджи, gross, счётная карточка, «Продолжить»).
// ==========================================

// Блок перерисовывается в реальном времени, поэтому состояние раскрытия
// строк храним отдельно от DOM и дублируем в localStorage.
// Последние данные раундов из подписки: перерисовка списка и открытие счётной
// карточки не должны делать повторных запросов к БД.
var cachedRoundsById = {};

// Состояние свёрнутой строки РАУНДА (групповой раунд = один блок на группу).
// Игроки группы больше не рисуются отдельными строками: на главной один
// свёрнутый блок раунда, внутри — строки всех игроков с деталями.
var liveRoundOpen = {};
function liveRoundStoreKey(id) { return 'pestovo_live_round_open_' + id; }

function getLiveRoundOpen(id) {
    if (Object.prototype.hasOwnProperty.call(liveRoundOpen, id)) return liveRoundOpen[id];
    var saved = null;
    try { saved = localStorage.getItem(liveRoundStoreKey(id)); } catch (e) { console.warn("[silent]", e); }
    liveRoundOpen[id] = (saved === '1');
    return liveRoundOpen[id];
}

function setLiveRoundOpen(id, open, persist) {
    liveRoundOpen[id] = !!open;
    if (persist !== false) {
        try { localStorage.setItem(liveRoundStoreKey(id), open ? '1' : '0'); } catch (e) { console.warn("[silent]", e); }
    }
}

function applyLiveRoundOpenUI(row, open) {
    if (!row) return;
    row.classList.toggle('is-open', !!open);
    var chev = row.querySelector('.lwl-chev');
    if (chev) chev.className = 'fas lwl-chev ' + (open ? 'fa-chevron-up' : 'fa-chevron-down');
    var tg = row.querySelector('.lwl-toggle');
    if (tg) tg.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function toggleLiveRound(id) {
    var rows = document.querySelectorAll('.live-round-row[data-round-id]');
    var row = null;
    for (var i = 0; i < rows.length; i++) {
        if (rows[i].getAttribute('data-round-id') === String(id)) { row = rows[i]; break; }
    }
    var open = row ? !row.classList.contains('is-open') : !getLiveRoundOpen(id);
    setLiveRoundOpen(id, open);
    applyLiveRoundOpenUI(row, open);
    if (typeof vib === 'function') vib(15);
}

function liveRoundKey(ev, id) {
    if (ev && (ev.key === 'Enter' || ev.key === ' ' || ev.key === 'Spacebar')) {
        ev.preventDefault();
        toggleLiveRound(id);
    }
}

// Строка доступна с клавиатуры: Enter и Space работают как клик
function isMyLiveRound(id, r) {
    if (!r) return false;
    if (currentUser && r.createdBy === currentUser.uid) return true;
    if (currentUser && r.players && r.players[currentUser.uid]) return true;
    var localSoloKey = localStorage.getItem('pestovo_solo_key_' + id);
    var localGroupKey = localStorage.getItem('pestovo_group_key_' + id);
    var localActingAs = localStorage.getItem('pestovo_acting_as_' + id);
    if (localSoloKey && r.accessKey === localSoloKey) return true;
    if (localGroupKey && r.accessKey === localGroupKey) return true;
    if (localActingAs && r.players && r.players[localActingAs]) return true;
    return false;
}

// ═════════════════════════════════════════════════════════════════
// v1.129.0 · ПРОДУКТОВЫЕ ЭЛЕМЕНТЫ КАРТОЧКИ LIVE-РАУНДА
// Карточка читается сверху вниз: статус и лунка → игрок и счёт к пару →
// прогресс и действие. Счёт к пару — главный акцент, gross уходит в
// раскрытые детали. Всё опирается на семантические токены
// (css/product-ux.css), поэтому светлая тема подхватывает автоматически.
// ═════════════════════════════════════════════════════════════════

function pvInitials(name, fallback) {
    var parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return String(fallback || '•');
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0].charAt(0) + parts[1].charAt(0)).toUpperCase();
}

// Статус не только цветом: у каждого состояния есть точка/иконка и слово.
function pvLiveStatusHtml(state) {
    var conf = {
        live: { cls: 'pv-status--live', icon: '<span class="pv-status-dot" aria-hidden="true"></span>', key: 'pv_live_now' },
        scheduled: { cls: 'pv-status--scheduled', icon: '<i class="fas fa-clock" aria-hidden="true"></i>', key: 'pv_st_scheduled' },
        finishing: { cls: 'pv-status--pending', icon: '<i class="fas fa-flag-checkered" aria-hidden="true"></i>', key: 'pv_st_finishing' },
        done: { cls: 'pv-status--done', icon: '<i class="fas fa-check" aria-hidden="true"></i>', key: 'pv_st_done' }
    }[state] || null;
    if (!conf) conf = { cls: 'pv-status--live', icon: '<span class="pv-status-dot" aria-hidden="true"></span>', key: 'pv_live_now' };
    return '<span class="pv-status ' + conf.cls + '">' + conf.icon + t(conf.key) + '</span>';
}

// Прогресс раунда: «7/18» + полоса. Число дублирует полосу для скринридеров
// и для тех, кому цвет/длина полосы ничего не говорят.
function pvRoundProgressHtml(played, total) {
    total = parseInt(total, 10) || 18;
    played = parseInt(played, 10) || 0;
    if (played < 0) played = 0;
    if (played > total) played = total;
    var pct = Math.round((played / total) * 100);
    return '<span class="pv-progress' + (played >= total ? ' pv-progress--done' : '') + '" role="img" ' +
        'aria-label="' + escapeHtml(t('pv_progress_aria')) + ': ' + played + ' из ' + total + '">' +
        '<span class="pv-progress-track"><span class="pv-progress-fill" style="width:' + pct + '%"></span></span>' +
        '<span class="pv-progress-label">' + played + '/' + total + '</span></span>';
}

// Мини-таблица игроков группового раунда прямо в свёрнутой карточке:
// имя и текущая лунка слева, счёт к пару справа. Никаких тапов внутри —
// вся карточка остаётся одной зоной раскрытия.
function pvMiniTableHtml(r, players, order) {
    var total = getRoundHoleCount(r);
    var entries = Object.entries(players || {}).filter(function(pe) {
        return !(typeof isPlayerDeleted === 'function' && isPlayerDeleted(pe[0], pe[1] && pe[1].name));
    });
    if (!entries.length) return '';
    var mePid = '';
    try {
        if (typeof currentUser !== 'undefined' && currentUser && currentUser.uid && players[currentUser.uid]) mePid = currentUser.uid;
    } catch (e) { console.warn('[silent]', e); }
    var html = entries.slice(0, 6).map(function(pe) {
        var pid = pe[0], p = pe[1] || {};
        var st = calcRoundStats(p.scores || {}, p.fieldHcp || 0, p.exactHcp || 0, order);
        var closed = (typeof isPlayerRoundClosed === 'function') && isPlayerRoundClosed(r, pid, st, order);
        // «Лунка №5» — с неразрывным пробелом после №, чтобы номер не
        // отрывался от знака при переносе.
        var thru = closed || st.holesPlayed >= total
            ? t('finished_f')
            : (st.currentHole ? t('hole') + '&nbsp;№' + st.currentHole : '—');
        var name = privacyDisplayName(p, pid) || '—';
        return '<span class="pv-mini-row' + (pid === mePid ? ' pv-mini-row--me' : '') + '">' +
            '<span class="pv-avatar" aria-hidden="true">' + escapeHtml(pvInitials(name, '?')) + '</span>' +
            '<span class="pv-mini-name">' + escapeHtml(name) + '</span>' +
            '<span class="pv-mini-thru">' + thru + '</span>' +
            '<span class="pv-mini-par ' + scoreClass(st.toPar) + '">' + fmtScore(st.toPar) + '</span>' +
            '</span>';
    }).join('');
    return '<span class="pv-live-mini">' + html + '</span>';
}

// Строка СОЛО-раунда в списке «Сейчас на поле»: имя, текущая лунка, счёт и
// время старта раунда. Как и групповой раунд, по умолчанию свёрнута —
// детали (бейджи, gross, кнопка «Продолжить») и счётная карточка
// раскрываются по тапу на строку (требование UX 1.61).
function buildLiveWhoRowHTML(id, r, pid, p, players, isMyRound, forceOpen) {
    var order = getRoundOrder(r);

    // Для отображения используем собственные счёта игрока.
    // Если их нет, но маркер ввёл счёт ЗА него — показываем их (с пометкой).
    // Счёта маркера лежат в карточке самого игрока: p.markerScores[markedBy]
    // (см. pestovoPlayerRoundScores в js/utils.js). Раньше читалась карточка
    // маркера (players[markedBy].markerScores[pid]) — такого узла в базе нет,
    // поэтому запасной вариант не срабатывал никогда.
    var displayScores = (typeof pestovoPlayerRoundScores === 'function')
        ? pestovoPlayerRoundScores(r, pid, p)
        : (p.scores || {});
    var hasOwnScores = Object.keys(p.scores || {}).some(function(h) { return parseInt((p.scores || {})[h]) >= 1; });
    var markerNote = '';
    if (!hasOwnScores && p.markedBy && Object.keys(displayScores).length) {
        var mkName = (players[p.markedBy] && typeof privacyDisplayName === 'function')
            ? (privacyDisplayName(players[p.markedBy], p.markedBy) || '')
            : '';
        // Имя маркера — пользовательская строка: экранируем (вставляется в HTML).
        markerNote = currentLang === 'en' ? ' (marker: ' + escapeHtml(mkName) + ')' : ' (маркер: ' + escapeHtml(mkName) + ')';
    }
    var stats = calcRoundStats(displayScores, p.fieldHcp || 0, p.exactHcp || 0, order);
    // «Лунка №N» только для тех, кто ещё играет. Сдавший карточку (в том числе
    // досрочно — когда раунд продолжает партнёр) больше ни на какой лунке не
    // числится: показываем отметку о завершении.
    var thruText = (typeof playerHoleStatusText === 'function')
        ? playerHoleStatusText(r, pid, p, stats, order)
        : (stats.holesPlayed >= getRoundHoleCount(r)
            ? t('finished_f')
            : t('hole') + ' №' + (stats.currentHole || (parseInt(r.startHole) || 1)));
    var isClosed = typeof isPlayerRoundClosed === 'function' && isPlayerRoundClosed(r, pid, stats, order);

    // Соло-раунд сворачивается точно так же, как групповой: состояние одно
    // на раунд (ключ pestovo_live_round_open_<id>), поэтому повторная
    // перерисовка списка не раскрывает его обратно. forceOpen=true — только
    // для блока «Активный турнир», где раунды показываются развёрнутыми.
    var open = (forceOpen === true) ? true : getLiveRoundOpen(id);
    var panelId = 'live-round-panel-' + id;
    // ?as=<игрок> для устройства, действующего от его имени (продолжение
    // по ФИО): без него «Продолжить» могло открыться в режиме просмотра.
    var soloActing = null;
    try { soloActing = localStorage.getItem('pestovo_acting_as_' + id); } catch (e) { console.warn("[silent]", e); }
    var link = 'setup-round.html?round=' + encodeURIComponent(id) + ((soloActing && pid === soloActing) ? '&as=' + encodeURIComponent(pid) : '');
    var soloWord = currentLang === 'en' ? ' · Solo' : ' · Одиночный';

    // Детали: бейджи, gross, формат, кнопка «Продолжить» и счётная карточка.
    var details =
        '<div class="lwl-details" id="' + escapeHtml(panelId) + '">' +
        '<div class="lwl-meta">' +
        '<span class="lwl-badges">' + buildPlayerBadges(p, r) + '</span>' +
        '<span class="lwl-extra">Gross: ' + (stats.gross || 0) + ' · ' + ((typeof pestovoRoundFormatBadge === 'function') ? pestovoRoundFormatBadge(r, 'Stroke Play') : (r.format || 'Stroke Play')) + (r.mode === 'solo' ? soloWord : '') + markerNote + '</span>' +
        '</div>' +
        '<div class="lwl-actions">' +
        (isMyRound ? '<a href="' + link + '" class="btn btn-g btn-sm"><i class="fas fa-gamepad"></i> ' + (currentLang === 'en' ? 'Continue' : 'Продолжить') + '</a>' : '') +
        '</div>' +
        '<div class="live-group-unified-card">' + generateGroupHoleTableHTML(r, { compact: true }) + '</div>' +
        '</div>';

    // Свёрнутая карточка соло-раунда: статус+лунка → имя+счёт к пару →
    // прогресс и время старта. Классы live-round-row / lwl-* / data-round-id
    // сохранены: сворачивание идёт общей функцией toggleLiveRound.
    var soloTotal = getRoundHoleCount(r);
    var soloPlayed = stats.holesPlayed || 0;
    var soloState = r.status === 'scheduled' ? 'scheduled' : (isClosed ? 'finishing' : 'live');
    var rowHtml = '<div class="lwl-row live-round-row' + (open ? ' is-open' : '') + (isMyRound ? ' lwl-row-mine' : '') + '" ' +
        'data-round-id="' + escapeHtml(id) + '" data-pid="' + escapeHtml(pid) + '" data-round-row="1" ' +
        'data-mine="' + (isMyRound ? '1' : '0') + '" data-live-state="' + soloState + '">' +
        '<div class="lwl-toggle" role="button" tabindex="0" aria-expanded="' + (open ? 'true' : 'false') + '" aria-controls="' + escapeHtml(panelId) + '" ' +
        'data-act="toggleLiveRound" data-arg="' + escapeHtml(id) + '" data-kd-act="liveRoundKey" data-kd-ev="1" data-kd-arg="' + escapeHtml(id) + '">' +
        '<span class="pv-live-top">' +
        pvLiveStatusHtml(soloState) +
        '<span class="lwl-hole' + (isClosed ? ' lwl-hole-done' : '') + '"><i class="fas ' + (isClosed ? 'fa-flag-checkered' : 'fa-location-dot') + '"></i> ' + thruText + '</span>' +
        (isMyRound ? '<span class="lwl-my"><i class="fas fa-user"></i> ' + t('my_round_tag') + '</span>' : '') +
        '<i class="fas lwl-chev ' + (open ? 'fa-chevron-up' : 'fa-chevron-down') + '" aria-hidden="true"></i>' +
        '</span>' +
        '<span class="pv-live-main"><span class="pv-avatar pv-avatar--lg" aria-hidden="true">' + escapeHtml(pvInitials(privacyDisplayName(p, pid), pid)) + '</span>' +
        '<span class="lwl-name"><span class="lwl-name-txt">' + escapeHtml(privacyDisplayName(p, pid)) + '</span></span>' +
        '</span>' +
        '<span class="pv-live-score-wrap"><span class="lwl-score pv-live-score ' + scoreClass(stats.toPar) + '" aria-label="' + escapeHtml(t('pv_to_par_aria')) + ' ' + fmtScore(stats.toPar) + '">' + fmtScore(stats.toPar) + '</span>' +
        '<small>' + t('pv_to_par') + '</small></span>' +
        pvRoundProgressHtml(soloPlayed, soloTotal) +
        '<span class="lwl-start" title="' + (currentLang === 'en' ? 'Round start' : 'Старт раунда') + ' ' + fmtTime(r.startTime) + '"><i class="fas fa-clock"></i> ' + fmtTime(r.startTime) + '</span>' +
        '</div>' +
        lwlMatchStateStripHtml(r) +
        details +
        '</div>';
    return rowHtml;
}

// Один свёрнутый блок на активный раунд. Для группового раунда —
// ОДНА общая карточка на всех участников (сводная таблица: игроки × лунки).
function buildLiveRoundRowHTML(id, r, players, isMyRound, forceOpen) {
    var playerEntries = Object.entries(players || {}).filter(function(pe) {
        return !(typeof isPlayerDeleted === 'function' && isPlayerDeleted(pe[0], pe[1] && pe[1].name));
    });
    if (!playerEntries.length) return '';

    var order = getRoundOrder(r);
    var isGroup = (r.mode === 'group') || playerEntries.length > 1;

    // Одиночный раунд (1 игрок) — своя свёрнутая строка соло-раунда
    if (!isGroup && playerEntries.length === 1) {
        var pe = playerEntries[0];
        return buildLiveWhoRowHTML(id, r, pe[0], pe[1], players, isMyRound, forceOpen === true);
    }

    var names = [];
    var bestToPar = null;

    playerEntries.forEach(function(pe) {
        var pid = pe[0], p = pe[1];
        names.push(privacyDisplayName(p, pid));
        var stats = calcRoundStats(p.scores || {}, p.fieldHcp || 0, p.exactHcp || 0, order);
        if (stats.toPar !== null && (bestToPar === null || stats.toPar < bestToPar)) {
            bestToPar = stats.toPar;
        }
    });

    var modeIcon = '<i class="fas fa-users"></i>';
    var tnLabel = (typeof roundTournamentName === 'function') ? roundTournamentName(r) : (r.tournamentName || '');
    var modeLabel = tnLabel
        ? escapeHtml(tnLabel)
        : escapeHtml(t('group_round'));
    if (tnLabel) modeIcon = '<i class="fas fa-trophy"></i>';
    var countLabel = playerEntries.length + ' ' + (currentLang === 'en'
        ? (playerEntries.length === 1 ? 'player' : 'players')
        : pluralN(playerEntries.length, 'игрок', 'игрока', 'игроков'));
    // Кто-то уже сдал карточку — честно показываем, сколько людей ещё в игре:
    // иначе строка «3 игрока» вводит в заблуждение, когда на поле осталось двое.
    var groupStillPlaying = playerEntries.length;
    if (typeof isPlayerRoundClosed === 'function') {
        groupStillPlaying = 0;
        playerEntries.forEach(function(pe) {
            var pp = pe[1] || {};
            var st = calcRoundStats(pp.scores || {}, pp.fieldHcp || 0, pp.exactHcp || 0, order);
            if (!isPlayerRoundClosed(r, pe[0], st, order)) groupStillPlaying++;
        });
        if (groupStillPlaying < playerEntries.length) {
            countLabel = (currentLang === 'en'
                ? groupStillPlaying + ' of ' + playerEntries.length + ' playing'
                : groupStillPlaying + ' из ' + playerEntries.length + ' в игре');
        }
    }
    var namesStr = escapeHtml(names.join(', '));
    var open = (forceOpen === true) ? true : getLiveRoundOpen(id);
    var panelId = 'live-round-panel-' + id;
    var link = 'setup-round.html?round=' + encodeURIComponent(id);

    var scoreHtml = bestToPar !== null
        ? '<span class="lwl-score pv-live-score ' + scoreClass(bestToPar) + '" aria-label="' + escapeHtml(t('pv_to_par_aria')) + ' ' + fmtScore(bestToPar) + '">' + fmtScore(bestToPar) + '</span>'
        : '<span class="lwl-score pv-live-score">—</span>';

    // Единая карточка на всех участников группового раунда (вариант 1, 2 или 3)
    var groupScorecardHtml = generateGroupHoleTableHTML(r, { compact: true });

    // Прогресс группы — по самому «продвинутому» игроку: карточка отвечает
    // на вопрос «докуда дошла группа», а не «где средний игрок».
    var groupTotal = getRoundHoleCount(r);
    var groupPlayed = 0;
    playerEntries.forEach(function(pe) {
        var st = calcRoundStats((pe[1] || {}).scores || {}, (pe[1] || {}).fieldHcp || 0, (pe[1] || {}).exactHcp || 0, order);
        if ((st.holesPlayed || 0) > groupPlayed) groupPlayed = st.holesPlayed || 0;
    });
    var groupState = r.status === 'scheduled' ? 'scheduled' : (groupStillPlaying === 0 ? 'finishing' : 'live');

    return '<div class="lwl-row live-round-row' + (open ? ' is-open' : '') + (isMyRound ? ' lwl-row-mine' : '') + '" ' +
        'data-round-id="' + escapeHtml(id) + '" data-round-row="1" ' +
        'data-mine="' + (isMyRound ? '1' : '0') + '" data-live-state="' + groupState + '">' +
        '<div class="lwl-toggle" role="button" tabindex="0" aria-expanded="' + (open ? 'true' : 'false') + '" aria-controls="' + escapeHtml(panelId) + '" ' +
        'data-act="toggleLiveRound" data-arg="' + escapeHtml(id) + '" data-kd-act="liveRoundKey" data-kd-ev="1" data-kd-arg="' + escapeHtml(id) + '">' +
        '<span class="pv-live-top">' +
        pvLiveStatusHtml(groupState) +
        '<span class="lwl-hole"><i class="fas fa-user-group"></i> ' + countLabel + '</span>' +
        (isMyRound ? '<span class="lwl-my"><i class="fas fa-user"></i> ' + t('my_round_tag') + '</span>' : '') +
        '<i class="fas lwl-chev ' + (open ? 'fa-chevron-up' : 'fa-chevron-down') + '" aria-hidden="true"></i>' +
        '</span>' +
        '<span class="pv-live-main"><span class="lwl-name">' + modeIcon + '<span class="lwl-name-txt">' + modeLabel + ' · ' + namesStr + '</span></span></span>' +
        '<span class="pv-live-score-wrap">' + scoreHtml + '<small>' + t('pv_to_par') + '</small></span>' +
        pvMiniTableHtml(r, players, order) +
        pvRoundProgressHtml(groupPlayed, groupTotal) +
        '<span class="lwl-start" title="' + (currentLang === 'en' ? 'Round start' : 'Старт раунда') + ' ' + fmtTime(r.startTime) + '"><i class="fas fa-clock"></i> ' + fmtTime(r.startTime) + '</span>' +
        '</div>' +
        lwlMatchStateStripHtml(r) +
        '<div class="lwl-details" id="' + escapeHtml(panelId) + '">' +
        '<div class="lwl-actions" style="margin-bottom:10px;">' +
        (isMyRound ? '<a href="' + link + '" class="btn btn-g btn-sm"><i class="fas fa-gamepad"></i> ' + (currentLang === 'en' ? 'Continue round' : 'Продолжить раунд') + '</a>' : '') +
        '</div>' +
        '<div class="live-group-unified-card">' + groupScorecardHtml + '</div>' +
        '</div>' +
        '</div>';
}


// ── БЛОК «АКТИВНЫЙ ТУРНИР» НА ГЛАВНОЙ ──
// Турнирная сводка: топ-3 каждого формата турнира (Gross / Net / Stableford),
// собранные по всем активным раундам турнира, плюс список раундов — сразу
// развёрнутый (без сворачивания). Вид блока (5 вариантов) выбирает админ.
function homeTnTop3Entry(tnId, tnName, tnEntries) {
    var agg = {};
    var fmts = {};
    var startTs = null;
    tnEntries.forEach(function(e) {
        var r = e[1];
        var order = (typeof getRoundOrder === 'function') ? getRoundOrder(r) : null;
        var players = (typeof dedupeRoundPlayersByFio === 'function') ? dedupeRoundPlayersByFio(r.players || {}) : (r.players || {});
        Object.keys(players).forEach(function(pid) {
            var p = players[pid] || {};
            if (typeof isPlayerDeleted === 'function' && isPlayerDeleted(pid, p.name)) return;
            var stats;
            try { stats = calcRoundStats(p.scores || {}, p.fieldHcp || 0, p.exactHcp || 0, order); } catch (err) { return; }
            if (!stats.holesPlayed) return;
            var key = pid;
            var cur = agg[key];
            if (!cur) {
                cur = agg[key] = {
                    pid: pid, name: p.name || '—', gross: 0, par: 0, net: 0, stbl: 0, holes: 0
                };
            }
            cur.gross += stats.gross || 0;
            cur.par += stats.parPlayed || 0;
            cur.net += stats.net || 0;
            cur.stbl += stats.stablefordField || 0;
            cur.holes += stats.holesPlayed || 0;
        });
        (r.formats || []).forEach(function(f) { if (f) fmts[f] = true; });
        if (r.format) fmts[r.format] = true;
        if (r.startTime && (!startTs || r.startTime < startTs)) startTs = r.startTime;
    });
    var list = Object.keys(agg).map(function(k) { return agg[k]; });
    if (!list.length) {
        // Турнир уже идёт, но счетов ещё нет: не прячем блок.
        // Иначе byTn[tid] есть, а homeTnPlaceholderHtml пропускается.
        var rec = (homeActiveTournaments && homeActiveTournaments[tnId]) || { name: tnName };
        if (!rec.name) rec = Object.assign({}, rec, { name: tnName });
        var waiting = homeTnPlaceholderHtml(tnId, rec);
        if (tnEntries && tnEntries.length) {
            waiting += '<div class="htv-rounds live-who-list">' + homeTnRowsHtml(tnEntries, true) + '</div>';
        }
        return waiting;
    }
    list.forEach(function(x) {
        x.toPar = x.holes > 0 ? (x.gross - x.par) : null;
        x.netToPar = x.holes > 0 ? (x.net - x.par) : null;
        x.dispName = (typeof privacyDisplayName === 'function') ? privacyDisplayName({ name: x.name }, x.pid) : x.name;
    });
    var byGross = list.slice().sort(function(a, b) { return (a.toPar - b.toPar) || (a.name || '').localeCompare(b.name || ''); }).slice(0, 3);
    var byNet = list.slice().sort(function(a, b) { return (a.netToPar - b.netToPar) || (a.name || '').localeCompare(b.name || ''); }).slice(0, 3);
    var byStbl = list.slice().sort(function(a, b) { return (b.stbl - a.stbl) || (a.name || '').localeCompare(b.name || ''); }).slice(0, 3);

    function podium(caption, arr, valFn, clsFn) {
        if (!arr.length) return '';
        var items = '';
        arr.forEach(function(x, i) {
            var cls = (typeof clsFn === 'function') ? clsFn(x) : '';
            items += '<div class="htv-top3-item ' + (i === 0 ? 'p1' : i === 1 ? 'p2' : 'p3') + '">' +
                '<div class="htv-pos">' + (i === 0 ? '🥇' : i === 1 ? '🥈' : '🥉') + '</div>' +
                '<div class="htv-name">' + escapeHtml(x.dispName || x.name || '') + '</div>' +
                '<div class="htv-meta">' + x.holes + '/18</div>' +
                '<div class="htv-score ' + cls + '">' + valFn(x) + '</div>' +
                '</div>';
        });
        return '<div class="htv-podium"><div class="htv-podium-cap">' + caption + '</div>' +
            '<div class="htv-top3">' + items + '</div></div>';
    }

    var fmtChips = '';
    Object.keys(fmts).slice(0, 4).forEach(function(f) {
        fmtChips += '<span class="htv-fmt-chip">' + escapeHtml(f) + '</span>';
    });

    var v = (typeof getHomeTournamentView === 'function') ? getHomeTournamentView() : '1';
    var rowsOpen = true;

    var html = '<div class="htv-block htv-v' + v + '" data-tn-id="' + escapeHtml(tnId || '') + '">';
    html += '<div class="htv-head" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">' +
        '<b style="color:var(--gold);font-size:14px;"><i class="fas fa-trophy"></i> ' + escapeHtml(tnName || '') + '</b>' +
        (startTs ? '<span class="htv-fmt-chip"><i class="fas fa-clock"></i> ' + (typeof fmtTime === 'function' ? fmtTime(startTs) : '') + '</span>' : '') +
        fmtChips + '</div>';
    html += podium((currentLang === 'en' ? 'Top-3 · Gross' : 'Топ-3 · Гросс'), byGross, function(x) { return fmtScore(x.toPar); }, function(x) { return scoreClass(x.toPar); });
    if (Object.keys(fmts).some(function(f) { return /net/i.test(f); }) || byNet.length) {
        html += podium((currentLang === 'en' ? 'Top-3 · Net' : 'Топ-3 · Нетто'), byNet, function(x) { return fmtScore(x.netToPar); }, function(x) { return scoreClass(x.netToPar); });
    }
    if (Object.keys(fmts).some(function(f) { return /stableford/i.test(f); })) {
        html += podium((currentLang === 'en' ? 'Top-3 · Stableford' : 'Топ-3 · Стейблфорд'), byStbl, function(x) { return String(x.stbl) + ' ' + (currentLang === 'en' ? 'pts' : 'оч.'); }, null);
    }
    html += '<div class="htv-rounds live-who-list">' + homeTnRowsHtml(tnEntries, rowsOpen) + '</div>';
    html += '</div>';
    return html;
}

function homeTnRowsHtml(tnEntries, forceOpen) {
    var html = '';
    tnEntries.forEach(function(e) {
        var id = e[0], r = e[1];
        var rawPlayers = r.players || {};
        var players = (typeof dedupeRoundPlayersByFio === 'function') ? dedupeRoundPlayersByFio(rawPlayers) : rawPlayers;
        var isMyRound = isMyLiveRound(id, r);
        html += buildLiveRoundRowHTML(id, r, players, isMyRound, forceOpen === true);
    });
    return html;
}

// Активные турниры для главной: блок «Активный турнир» должен
// показываться, как только турнир СТАРТОВАЛ (status='active'), даже
// если первого результата по раундам ещё не было — раньше он
// «не появлялся», пока не находилось ни одного активного турнирарного
// раунда.
var homeActiveTournaments = {};
var homeTournamentsLoaded = false;
var homeLastRoundsData = null;
// Два точных запроса вместо одного на всё дерево /rounds — см. loadHomeData().
var homeLiveRoundsByStatus = { active: {}, scheduled: {} };
// Та же настройка видимости, что и в каталоге турниров. Раунд без
// связанного турнира остаётся обычным раундом и не пропадает с главной.
function homeRoundIsPublic(r) {
    if (!r) return true;
    var id = r.tournamentId || r.protocolId;
    if (!homeTournamentsLoaded && (id || r.tournamentName)) return false;
    if (id && homeActiveTournaments[id] && homeActiveTournaments[id].publicAccess === false) return false;
    // Старые записи могли сохранить только название турнира.
    if ((!id || !homeActiveTournaments[id]) && r.tournamentName) return !Object.keys(homeActiveTournaments).some(function(key) {
        var tn = homeActiveTournaments[key];
        return tn && tn.publicAccess === false && tn.name === r.tournamentName;
    });
    return true;
}
function homeActiveTnList() {
    var out = [];
    Object.keys(homeActiveTournaments || {}).forEach(function(id) {
        var tVal = homeActiveTournaments[id] || {};
        var live = (typeof isLiveTournament === 'function')
            ? isLiveTournament(tVal)
            : (tVal.status === 'active' || tVal.lifecycleStatus === 'active');
        if (live && tVal.publicAccess !== false) out.push([id, tVal]);
    });
    out.sort(function(a, b) {
        return ((b[1].startedAt || b[1].createdAt || 0) - (a[1].startedAt || a[1].createdAt || 0));
    });
    return out;
}

// Активный турнир без активных раундов/счётов — компактный блок-заглушка.
function homeTnPlaceholderHtml(tnId, tVal) {
    var en = currentLang === 'en';
    var href = 'tournaments.html' + (tnId ? '?id=' + encodeURIComponent(tnId) : '');
    var html = '<div class="htv-block" data-tn-id="' + escapeHtml(tnId || '') + '" style="padding:12px 14px;background:rgba(201,168,76,0.05);border:1px solid rgba(201,168,76,0.35);border-radius:12px;margin-top:10px;">';
    html += '<div class="htv-head" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;">' +
        '<b style="color:var(--gold);font-size:14px;"><i class="fas fa-trophy"></i> ' + escapeHtml((tVal && tVal.name) || '') + '</b>' +
        '<span class="htv-fmt-chip" style="color:#e74c3c;"><i class="fas fa-satellite-dish"></i> ' + (en ? 'In progress' : 'Турнир идёт') + '</span></div>';
    html += '<div style="font-size:12.5px;color:var(--muted);">' +
        (en ? 'Scores will appear here as soon as the first results come in.' : 'Счета появятся здесь, как только придут первые результаты.') + '</div>';
    html += '<a href="' + href + '" class="btn btn-og btn-sm" style="margin-top:8px;display:inline-block;">' +
        (en ? 'To the tournament' : 'К турниру') + ' <i class="fas fa-arrow-right"></i></a>';
    html += '</div>';
    return html;
}

// ─────────────────────────────────────────────────────────────────
// v1.129.0 · ФИЛЬТР «ВСЕ / МОИ РАУНДЫ / LIVE»
// Фильтр применяется к уже загруженным данным (подписка та же), поэтому
// переключение мгновенное и не создаёт новых запросов к базе.
// ─────────────────────────────────────────────────────────────────
var homeLiveFilter = 'live';   // по умолчанию — только те раунды, что идут сейчас
var homeLiveFilterCounts = { all: 0, mine: 0, live: 0 };

function homeLiveFilterMatch(id, r, filter) {
    if (!filter || filter === 'all') return true;
    if (filter === 'mine') return isMyLiveRound(id, r);
    if (filter === 'live') return (r && r.status === 'active');
    return true;
}

// Переключение фильтра: применяем к кэшу последнего снапшота.
function setHomeLiveFilter(value) {
    homeLiveFilter = (value === 'mine' || value === 'live') ? value : 'all';
    try { if (typeof vib === 'function') vib(8); } catch (e) { console.warn('[silent]', e); }
    renderHomeLiveRounds(homeLastRoundsData || {});
    syncHomeLiveChips();
    return homeLiveFilter;
}

// Счётчики на чипах: сколько раундов попадёт в каждый срез. Так фильтр
// не бывает «пустым сюрпризом» — цифра видна до нажатия.
function syncHomeLiveChips() {
    if (typeof document === 'undefined' || !document.getElementById) return;
    var map = { all: 'pv-chip-all', mine: 'pv-chip-mine', live: 'pv-chip-live' };
    Object.keys(map).forEach(function(key) {
        var btn = document.getElementById(map[key]);
        if (!btn) return;
        btn.setAttribute('aria-pressed', homeLiveFilter === key ? 'true' : 'false');
        var countEl = document.getElementById(map[key] + '-count');
        if (countEl) countEl.textContent = String(homeLiveFilterCounts[key] || 0);
    });
}

// ── ОШИБКА ЗАГРУЗКИ ДАННЫХ ГЛАВНОЙ ─────────────────────────────────────────
// Если SDK не загрузился или база недоступна, секции «Сейчас на поле» и
// «Последние результаты» не должны вечно держать скелетоны — показываем
// понятную ошибку с кнопкой «Повторить» (RU/EN через data-i18n).
function homeDataErrorHtml() {
    var title = typeof t === 'function' ? t('data_load_error_title') : 'Не удалось загрузить данные';
    var text = typeof t === 'function' ? t('data_load_error_text') : 'Проверьте интернет-соединение и нажмите «Повторить»';
    var retry = typeof t === 'function' ? t('pv_offline_retry') : 'Повторить';
    return '<div class="empty">' +
        '<i class="fas fa-cloud-arrow-down"></i>' +
        '<p><span data-i18n="data_load_error_title">' + title + '</span></p>' +
        '<p><span data-i18n="data_load_error_text">' + text + '</span></p>' +
        '<button type="button" class="btn btn-g btn-sm" data-act="retryDataLoad" style="margin-top:12px;">' +
        '<i class="fas fa-rotate-right"></i> <span data-i18n="pv_offline_retry">' + retry + '</span></button>' +
        '</div>';
}

// Заменяем скелетоны на ошибку: тронутые данные не перетираем — контейнер,
// который уже что-то показывает, остаётся как есть (поздний рендер самоизлечит).
function showHomeDataError() {
    ['live-rounds', 'recent-results'].forEach(function(id) {
        var el = document.getElementById(id);
        if (el && el.innerHTML.indexOf('pv-skel') !== -1) el.innerHTML = homeDataErrorHtml();
    });
}
window.retryDataLoad = function() { window.location.reload(); };

// Контроль соединения с базой: RTDB молча ретраит подключения, и «value»
// может не прийти никогда (заблокированный firebaseio.com, фильтры
// оператора). Если за 12 секунд подключение не поднялось — показываем
// ошибку вместо скелетонов. Поздние данные всё равно отрисуются поверх.
var homeConnMonitorStarted = false;
function monitorHomeDataConnection() {
    if (typeof db === 'undefined' || !db) return;
    if (homeConnMonitorStarted) return;
    homeConnMonitorStarted = true;
    var connected = false;
    try {
        db.ref('.info/connected').on('value', function(snap) {
            if (snap && snap.val()) connected = true;
        });
    } catch (e) {
        console.warn("[silent]", e);
        return;
    }
    setTimeout(function() {
        if (!connected) showHomeDataError();
    }, 12000);
}

function loadLiveRounds() {
    var el = document.getElementById('live-rounds');
    if (typeof db === 'undefined') return;
    // Вид блока «Активный турнир» (5 вариантов) — выбирает только админ.
    if (typeof pestovoBindView5 === 'function') pestovoBindView5('homeTournament', function() { try { syncView5BodyClasses(); } catch (e) { console.warn("[silent]", e); } });

    // Статусы турниров: по ним блок «Активный турнир» показывается сразу
    // после старта, даже без активного раунда (фикс «активный турнир
    // не виден на главной»).
    bindRealtimeValue('home-active-tournaments', db.ref('tournaments'), function(sn) {
        homeActiveTournaments = (sn && sn.val && sn.val()) || {};
        homeTournamentsLoaded = true;
        // Турниры могут прийти раньше раундов — всё равно рисуем блок,
        // иначе активный турнир «ждёт» rounds и не появляется на главной.
        renderHomeLiveRounds(homeLastRoundsData || {});
        if (homeLastRecentData) renderHomeRecentResults(homeLastRecentData);
    }, function() { showHomeDataError(); });

    // «Сейчас на поле» = раунды со статусом active ПЛЮС scheduled, у которых
    // наступило время старта (их поднимает roundsDueForStart). Подписываемся
    // двумя точными запросами вместо всего дерева /rounds: истории завершённых
    // раундов этому блоку не нужно, а весила она столько же, сколько вся база
    // (docs/CODE-AUDIT-2026-10-2.md, находка 4).
    homeLiveRoundsByStatus = { active: {}, scheduled: {} };
    ['active', 'scheduled'].forEach(function(status) {
        bindRealtimeValue('home-live-rounds-' + status,
            db.ref('rounds').orderByChild('status').equalTo(status), function(snap) {
            homeLiveRoundsByStatus[status] = (snap && snap.val && snap.val()) || {};
            homeLastRoundsData = homeMergeLiveRounds();
            renderHomeLiveRounds(homeLastRoundsData);
        }, function() { showHomeDataError(); });
    });
}

function homeMergeLiveRounds() {
    return Object.assign({}, homeLiveRoundsByStatus.scheduled, homeLiveRoundsByStatus.active);
}

function renderHomeLiveRounds(data) {
    (function() {
        var el = document.getElementById('live-rounds');
        // Вчерашние незавершённые раунды автоматически закрываем со статусом
        // «завершён автоматически» — они исчезнут из блока «Сейчас на поле».
        if (typeof sweepStaleRounds === 'function') data = sweepStaleRounds(data) || {};
        // Авто-старт турнира: раунды, созданные протоколом заранее (status
        // 'scheduled'), открываются ровно в момент старта — не дожидаясь,
        // пока админ откроет админ-панель или нажмёт «Старт».
        if (typeof roundsDueForStart === 'function') {
            var due = roundsDueForStart(data, Date.now());
            if (due.roundIds.length) {
                due.roundIds.forEach(function(rid) { if (data[rid]) data[rid].status = 'active'; });
                if (typeof pestovoActivateRounds === 'function') {
                    try { pestovoActivateRounds(due, { silent: true }); } catch (e) { console.warn("[silent]", e); }
                }
            }
        }
        // «Live» — раунды, где счёт уже вводится (status active).
        // «Все» — они же плюс раунды, созданные протоколом заранее и ещё не
        // стартовавшие (status scheduled): карточка честно показывает «Скоро».
        // Раунды без игроков в список не попадают — карточка из них не
        // собирается, и цифра на чипе не должна обещать пустоту.
        var homeVisibleRounds = Object.entries(data).filter(function(e) {
            if (!e || !e[1] || typeof e[1] !== 'object') return false;
            var st = e[1].status;
            if (st !== 'active' && st !== 'scheduled') return false;
            if (!homeRoundIsPublic(e[1])) return false;
            return Object.keys(e[1].players || {}).length > 0;
        });
        var liveEntries = homeVisibleRounds.filter(function(e) { return e[1].status === 'active'; });
        var entries = homeLiveFilter === 'all' ? homeVisibleRounds : liveEntries;

        renderCourseHolesStrip(liveEntries);

        homeLiveFilterCounts = {
            all: homeVisibleRounds.length,
            mine: homeVisibleRounds.filter(function(e) { return isMyLiveRound(e[0], e[1]); }).length,
            live: liveEntries.length
        };
        syncHomeLiveChips();

        var tnEl = document.getElementById('live-tournament-rounds');
        var tnSec = document.getElementById('active-tournament-section');

        if (!el) return;

        // Активные турниры (status='active') — блок показывается по их
        // статусу, даже если активных раундов/счётов пока нет.
        var activeTnNow = homeActiveTnList();

        // Фильтр «Мои раунды» применяется и к списку, и к турнирной сводке —
        // иначе в «Моих» показывались бы чужие турнирные карточки.
        if (homeLiveFilter === 'mine') {
            entries = entries.filter(function(e) { return homeLiveFilterMatch(e[0], e[1], 'mine'); });
        }

        if (entries.length === 0) {
            // При активном фильтре пустой результат просто не выводим:
            // блок «ничего не найдено» не показываем.
            el.innerHTML = homeLiveFilter !== 'all'
                ? ''
                : '<div class="empty"><i class="fas fa-golf-ball-tee"></i><p>' + t('no_active_players') + '</p><a href="setup-round.html" class="btn btn-g btn-sm" style="margin-top:12px;"><i class="fas fa-play"></i> ' + t('btn_start_game') + '</a></div>';
            if (tnEl) {
                // Турнир стартует, а счётов ещё нет — не прячем его.
                // Фильтр «Сейчас на поле» на турнирный блок не влияет: это
                // отдельная единица информации, а не срез списка раундов.
                tnEl.innerHTML = activeTnNow.map(function(e) { return homeTnPlaceholderHtml(e[0], e[1]); }).join('');
            }
            if (tnSec) tnSec.classList.toggle('hidden', activeTnNow.length === 0);
            return;
        }

        entries.sort(function(a, b) { return (b[1].createdAt || 0) - (a[1].createdAt || 0); });

        cachedRoundsById = {};
        entries.forEach(function(e) { cachedRoundsById[e[0]] = e[1]; });

        var isTnRound = function(r) {
            return (typeof isTournamentRound === 'function') ? isTournamentRound(r) : !!(r && (r.tournamentId || r.protocolId || r.tournamentName));
        };
        var tnEntries = entries.filter(function(e) { return isTnRound(e[1]); });
        var casualEntries = entries.filter(function(e) { return !isTnRound(e[1]); });

        var rowHtml = function(list) {
            var html = '';
            list.forEach(function(e) {
                var id = e[0], r = e[1];
                var rawPlayers = r.players || {};
                var players = (typeof dedupeRoundPlayersByFio === 'function') ? dedupeRoundPlayersByFio(rawPlayers) : rawPlayers;
                var isMyRound = isMyLiveRound(id, r);
                html += buildLiveRoundRowHTML(id, r, players, isMyRound);
            });
            return html;
        };

        if (tnSec) tnSec.classList.toggle('hidden', !(tnEntries.length || activeTnNow.length));
        if (tnEl) {
            if (tnEntries.length || activeTnNow.length) {
                // Группируем турнирные раунды по турниру: сводка + развёрнутые раунды
                var byTn = {};
                var tnOrder = [];
                tnEntries.forEach(function(e) {
                    var tid = e[1].tournamentId || e[1].protocolId || 'tn';
                    if (!byTn[tid]) { byTn[tid] = { name: e[1].tournamentName || '', list: [] }; tnOrder.push(tid); }
                    if (!byTn[tid].name && e[1].tournamentName) byTn[tid].name = e[1].tournamentName;
                    byTn[tid].list.push(e);
                });
                var tnHtml = '';
                tnOrder.forEach(function(tid) {
                    tnHtml += homeTnTop3Entry(tid, byTn[tid].name, byTn[tid].list);
                });
                // Активные турниры, у которых активных раундов пока нет —
                // компактный блок-заглушка, чтобы турнир не «исчезал» с главной.
                activeTnNow.forEach(function(e) {
                    if (!byTn[e[0]]) tnHtml += homeTnPlaceholderHtml(e[0], e[1]);
                });
                tnEl.innerHTML = tnHtml;
            } else {
                tnEl.innerHTML = '';
            }
        }

        if (casualEntries.length === 0) {
            el.innerHTML = tnEntries.length
                ? ''
                : '<div class="empty"><i class="fas fa-golf-ball-tee"></i><p>' + t('no_active_players') + '</p><a href="setup-round.html" class="btn btn-g btn-sm" style="margin-top:12px;"><i class="fas fa-play"></i> ' + t('btn_start_game') + '</a></div>';
        } else {
            // На широком экране карточки встают в две колонки
            // (css/product-ux.css → .live-who-list--grid), на телефоне — в одну.
            el.innerHTML = '<div class="live-who-list live-who-list--grid">' + rowHtml(casualEntries) + '</div>';
        }

        // Перерисовка не должна сворачивать уже открытую счётную карточку
        restoreLiveWhoPanels();
    })();
}

// Заполнение панели счётной карточки: данные берём из подписки, если они есть
function fillCardScorecardPanel(panelId, roundId, r) {
    var panel = document.getElementById(panelId);
    if (!panel || !r || typeof generateGroupHoleTableHTML !== 'function') return;
    r.roundId = roundId;
    // На главной странице карточка рендерится в «компактном» режиме:
    // соло — личная карточка, группа — ОДНА общая карточка на всех игроков
    // (имена в шапке столбцов, удары — в ячейках), без кликабельности
    // (открытие профиля недоступно — имена и так видны в строке списка выше).
    var html = generateGroupHoleTableHTML(r, { compact: true });
    cardPanelRounds[panelId] = r;
    panel.innerHTML = html;
}

// Возвращаем открытые панели счётных карточек после перерисовки списка
function restoreLiveWhoPanels() {
    var rows = document.querySelectorAll('.lwl-row');
    for (var i = 0; i < rows.length; i++) {
        var panelId = rows[i].getAttribute('data-panel-id');
        var roundId = rows[i].getAttribute('data-round-id');
        if (!panelId || !cardPanelOpen[panelId]) continue;
        var panel = document.getElementById(panelId);
        if (!panel) continue;
        panel.classList.remove('hidden');
        var icon = document.getElementById(panelId + '-icon');
        var txt = document.getElementById(panelId + '-txt');
        if (icon) icon.className = 'fas fa-chevron-up';
        if (txt) txt.textContent = t('collapse_scorecard');
        if (cachedRoundsById[roundId]) {
            fillCardScorecardPanel(panelId, roundId, cachedRoundsById[roundId]);
        } else if (cardPanelRounds[panelId]) {
            fillCardScorecardPanel(panelId, roundId, cardPanelRounds[panelId]);
        }
    }
}

// Состояние панелей счётных карточек внутри карточек раундов
var cardPanelOpen = {};
// Cache round data, not HTML: reopening must use the latest admin view.
var cardPanelRounds = {};

function toggleCardScorecard(panelId, roundId) {
    var panel = document.getElementById(panelId);
    var icon = document.getElementById(panelId + '-icon');
    var txt = document.getElementById(panelId + '-txt');
    if (!panel) return;

    var isHidden = panel.classList.contains('hidden');
    if (isHidden) {
        panel.classList.remove('hidden');
        cardPanelOpen[panelId] = true;
        if (icon) icon.className = 'fas fa-chevron-up';
        if (txt) txt.textContent = t('collapse_scorecard');

        if (roundId && cachedRoundsById[roundId]) {
            fillCardScorecardPanel(panelId, roundId, cachedRoundsById[roundId]);
            return;
        }
        if (cardPanelRounds[panelId]) {
            fillCardScorecardPanel(panelId, roundId, cardPanelRounds[panelId]);
            return;
        }

        if (roundId && typeof db !== 'undefined') {
            panel.innerHTML = '<div class="loading"><div class="spinner"></div></div>';
            db.ref('rounds/' + roundId).once('value').then(function(sn) {
                var r = sn.val();
                if (r) {
                    fillCardScorecardPanel(panelId, roundId, r);
                } else {
                    panel.innerHTML = '';
                }
            });
        }
    } else {
        panel.classList.add('hidden');
        cardPanelOpen[panelId] = false;
        if (icon) icon.className = 'fas fa-chevron-down';
        if (txt) txt.textContent = t('expand_scorecard');
    }
}

// ==========================================
// БЛОК «ПОСЛЕДНИЕ РЕЗУЛЬТАТЫ»: список раундов в одну строку
// Внешний вид совпадает с «Сейчас на поле»: каждая завершённая карточка —
// одна строка (дата · игроки · итог), по тапу разворачивается с деталями,
// счётной карточкой и кнопками.
// ==========================================
var recentRoundOpen = {};

function recentRowStoreKey(id) { return 'pestovo_recent_open_' + id; }

function getRecentOpen(id) {
    if (Object.prototype.hasOwnProperty.call(recentRoundOpen, id)) return recentRoundOpen[id];
    var saved = null;
    try { saved = localStorage.getItem(recentRowStoreKey(id)); } catch (e) { console.warn("[silent]", e); }
    recentRoundOpen[id] = (saved === '1');
    return recentRoundOpen[id];
}

function setRecentOpen(id, open, persist) {
    recentRoundOpen[id] = !!open;
    if (persist !== false) {
        try { localStorage.setItem(recentRowStoreKey(id), open ? '1' : '0'); } catch (e) { console.warn("[silent]", e); }
    }
}

function applyRecentOpenUI(row, open) {
    if (!row) return;
    row.classList.toggle('is-open', !!open);
    var chev = row.querySelector('.lwl-chev');
    if (chev) chev.className = 'fas lwl-chev ' + (open ? 'fa-chevron-up' : 'fa-chevron-down');
    var tg = row.querySelector('.lwl-toggle');
    if (tg) tg.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function toggleRecentRound(id) {
    var rows = document.querySelectorAll('.recent-row[data-round-id]');
    var row = null;
    for (var i = 0; i < rows.length; i++) {
        if (rows[i].getAttribute('data-round-id') === String(id)) { row = rows[i]; break; }
    }
    var open = row ? !row.classList.contains('is-open') : !getRecentOpen(id);
    setRecentOpen(id, open);
    applyRecentOpenUI(row, open);
    if (typeof vib === 'function') vib(15);
}

function recentKey(ev, id) {
    if (ev && (ev.key === 'Enter' || ev.key === ' ' || ev.key === 'Spacebar')) {
        ev.preventDefault();
        toggleRecentRound(id);
    }
}

function buildRecentRowHTML(id, r) {
    var rawPlayers = r.players || {};
    var players = (typeof dedupeRoundPlayersByFio === 'function') ? dedupeRoundPlayersByFio(rawPlayers) : rawPlayers;
    // Статус завершённого раунда: «автоматически» либо имя игрока, завершившего раунд
    var completedBadge = (typeof buildRoundCompletedBadgeHTML === 'function')
        ? buildRoundCompletedBadgeHTML(r)
        : '<span class="tn-status tn-d">' + (currentLang === 'en' ? 'Completed' : 'Завершён') + '</span>';
    var dateStr = fmtDate(r.completedAt || r.createdAt);

    var playerNames = [];
    Object.entries(players).forEach(function(pe) {
        playerNames.push(privacyDisplayName(pe[1], pe[0]));
    });

    var panelId = 'recent-sc-' + id;
    cardPanelRounds[panelId] = r;
    var open = getRecentOpen(id);
    var namesStr = playerNames.length ? playerNames.join(', ') : '—';

    // Развёрнутая карточка без лишних свёрток: сводка игрока (бейджи ТИ · НСР и
    // метрики) и счётная карточка по лункам выводятся сразу. Промежуточные
    // уровни «Свернуть карточку» и «Результаты по лункам» убраны — сворачивается
    // только сама строка раунда. Действие одно: «Поделиться (PNG)» под карточкой.
    var scorecardHtml = (typeof generateGroupHoleTableHTML === 'function')
        ? generateGroupHoleTableHTML(r, { compact: true })
        : '';
    var details =
        '<div class="lwl-details">' +
        '<div id="' + escapeHtml(panelId) + '" class="card-scorecard-panel lwl-recent-sc">' + scorecardHtml + '</div>' +
        (r.status === 'completed'
            ? '<div class="lwl-actions lwl-actions--recent"><button class="btn btn-g btn-sm" data-act="exportRoundPNG" data-arg="' + escapeHtml(id) + '"><i class="fas fa-image"></i> ' + t('share_card') + '</button></div>'
            : '') +
        '</div>';

    // Завершённый матчевый раунд: исход — первой строкой карточки (v1.195.0).
    // В свёрнутом виде он и должен читаться первым, до даты и имён.
    var outcomeHtml = (typeof pestovoMatchOutcomeStripHTML === 'function') ? pestovoMatchOutcomeStripHTML(r) : '';

    return '<div class="lwl-row recent-row' + (open ? ' is-open' : '') + '" data-round-id="' + escapeHtml(id) + '" data-panel-id="' + escapeHtml(panelId) + '">' +
        (outcomeHtml ? '<div class="lwl-outcome">' + outcomeHtml + '</div>' : '') +
        '<div class="lwl-toggle" role="button" tabindex="0" aria-expanded="' + (open ? 'true' : 'false') + '" ' +
        'data-act="toggleRecentRound" data-arg="' + escapeHtml(id) + '" data-kd-act="recentKey" data-kd-ev="1" data-kd-arg="' + escapeHtml(id) + '">' +
        '<span class="lwl-name"><i class="fas fa-flag-checkered"></i><span class="lwl-name-txt">' + dateStr + '</span></span>' +
        '<span class="lwl-hole"><i class="fas fa-user"></i> ' + escapeHtml(namesStr) + '</span>' +
        '<span class="lwl-score">' + completedBadge + '</span>' +
        '<span class="lwl-start">' + ((typeof pestovoRoundFormatBadge === 'function') ? pestovoRoundFormatBadge(r, 'Stroke Play') : (r.format || 'Stroke Play')) + '</span>' +
        '<i class="fas lwl-chev ' + (open ? 'fa-chevron-up' : 'fa-chevron-down') + '"></i>' +
        '</div>' +
        details +
        '</div>';
}

// Полоса состояния матча/команды в карточке раунда (v1.193.0). Живёт
// отдельным блоком ПОД свёрнутой шапкой, а не внутри неё: шапка — это
// flex/grid-строка, и вложенная полоса там сжималась до нуля.
// Ничего не рисует для раундов на удары (у них состояния нет).
function lwlMatchStateStripHtml(r) {
    // Матч уже решён, хотя раунд ещё идёт (один игрок закрыл карточку
    // досрочно): показываем исход — так же, как в списках раундов, а не
    // только полосу состояния (v1.196.1).
    if (typeof pestovoMatchOutcomeStripHTML === 'function') {
        var outcome = pestovoMatchOutcomeStripHTML(r);
        if (outcome) return '<div class="lwl-outcome">' + outcome + '</div>';
    }
    if (typeof pestovoRoundStateStripHTML !== 'function') return '';
    var strip = pestovoRoundStateStripHTML(r);
    return strip ? '<div class="lwl-mp-strip">' + strip + '</div>' : '';
}

var homeLastRecentData = null;
function loadRecentResults() {
    var el = document.getElementById('recent-results');
    if (!el || typeof db === 'undefined') return;

    // Блок показывает только завершённые раунды — им и ограничиваем запрос
    // (находка 4): раньше страница качала всю историю клуба ради последних N.
    bindRealtimeValue('home-recent-results',
        db.ref('rounds').orderByChild('status').equalTo('completed'), function(snap) {
        homeLastRecentData = snap.val() || {};
        renderHomeRecentResults(homeLastRecentData);
    }, function() { showHomeDataError(); });
}

function renderHomeRecentResults(data) {
    var el = document.getElementById('recent-results');
    if (!el) return;
    if (typeof sweepStaleRounds === 'function') data = sweepStaleRounds(data) || {};
    var entries = Object.entries(data).filter(function(e) { return e && e[1] && typeof e[1] === 'object' && e[1].status === 'completed' && homeRoundIsPublic(e[1]); });

    if (entries.length === 0) {
        el.innerHTML = '<div class="empty"><i class="fas fa-clock"></i><p>' + t('no_completed') + '</p></div>';
        return;
    }

    entries.sort(function(a, b) {
        var timeA = a[1].completedAt || a[1].createdAt || 0;
        var timeB = b[1].completedAt || b[1].createdAt || 0;
        return timeB - timeA;
    });

    entries = entries.slice(0, 5);

    var html = '';
    entries.forEach(function(e) {
        var id = e[0], r = e[1];
        html += buildRecentRowHTML(id, r);
    });

    el.innerHTML = '<div class="live-who-list">' + html + '</div>';

    // Восстанавливаем уже открытые панели счётных карточек после перерисовки
    restoreLiveWhoPanels();
}

function loadClubStats() {
    var el = document.getElementById('club-stats');
    if (!el || typeof db === 'undefined' || !db) return;

    Promise.all([db.ref('rounds').once('value'), db.ref('usersPublic').once('value')]).then(function(snaps) {
        var rounds = snaps[0].val() || {};
        var users = snaps[1].val() || {};
        // Раунды со статусом 'scheduled' (созданные протоколом заранее, но
        // турнир ещё не стартовал) в статистику НЕ попадают — «раундов,
        // которых нет», в цифрах не должно быть.
        var countedRounds = Object.values(rounds).filter(function(r) {
            return r && String((r || {}).status || 'active') !== 'scheduled';
        });
        var totalRounds = countedRounds.length;
        var totalPlayers = Object.keys(users).filter(function(uid) {
            var u = users[uid];
            return !(u && typeof isPlayerDeleted === 'function' && isPlayerDeleted(uid, u.name));
        }).length;
        var completedRounds = 0, activeRounds = 0;
        var birdies = 0, eagles = 0, pars = 0;
        var totalHolesPlayed = 0;
        // Раунды «на 18 лунок» считаем отдельно: только по ним честно
        // сравнивать Gross и счёт к пару между собой.
        var bestGross = Infinity, bestToPar = Infinity;
        var playerEntries = 0, roundsLast30 = 0;
        var monthAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;

        countedRounds.forEach(function(r) {
            if (r.status === 'completed') completedRounds++;
            if (r.status === 'active') activeRounds++;
            var created = Number(r.createdAt || r.startTime || 0);
            if (!created && r.createdAt) {
                var parsed = Date.parse(r.createdAt);
                created = isNaN(parsed) ? 0 : parsed;
            }
            if (created && created >= monthAgo) roundsLast30++;

            Object.values(r.players || {}).forEach(function(p) {
                // Удалённые и навсегда заблокированные демо-игроки не учитываются
                if (typeof isPlayerDeleted === 'function' && isPlayerDeleted(null, p && p.name)) return;
                playerEntries++;
                var scores = p.scores || {};
                var gross = 0, holesPlayed = 0, parPlayed = 0;
                Object.entries(scores).forEach(function(se) {
                    var h = se[0], s = parseInt(se[1]) || 0;
                    if (s <= 0) return;
                    gross += s; holesPlayed++; totalHolesPlayed++;
                    parPlayed += holePar(h);
                    var d = s - holePar(h);
                    if (d <= -2) eagles++;
                    else if (d === -1) birdies++;
                    else if (d === 0) pars++;
                });
                if (holesPlayed === 18 && gross > 0) {
                    if (gross < bestGross) bestGross = gross;
                    var toPar = gross - parPlayed;
                    if (toPar < bestToPar) bestToPar = toPar;
                }
            });
        });

        // Числа с дробью: в русской версии разделитель — запятая.
        function fmtAvg(value, digits) {
            if (value === null || !isFinite(value)) return '—';
            var text = value.toFixed(digits);
            return currentLang === 'en' ? text : text.replace('.', ',');
        }
        // Счёт к пару: 0 — «E» (even), плюс пишем явно, минус — знаком.
        function fmtToPar(value) {
            if (!isFinite(value)) return '—';
            if (value === 0) return 'E';
            return value > 0 ? '+' + value : String(value);
        }
        function tile(icon, value, label) {
            return '<div class="stat"><i class="fas ' + icon + '" aria-hidden="true"></i>' +
                '<div class="stat-n">' + value + '</div>' +
                '<div class="stat-l">' + label + '</div></div>';
        }

        // 12 открытых карточек: активность клуба и достижения, без негативных результатов.
        var avgField = totalRounds ? playerEntries / totalRounds : null;

        el.innerHTML =
            tile('fa-flag', totalRounds, t('st_total_rounds')) +
            tile('fa-circle-play', activeRounds, t('st_active_rounds')) +
            tile('fa-circle-check', completedRounds, t('st_completed_rounds')) +
            tile('fa-users', totalPlayers, t('st_players')) +
            tile('fa-star', bestGross < Infinity ? bestGross : '—', t('st_best_gross')) +
            tile('fa-trophy', fmtToPar(bestToPar), t('st_best_topar')) +
            tile('fa-fire', birdies, t('st_birdies')) +
            tile('fa-bolt', eagles, t('st_eagles')) +
            tile('fa-bullseye', pars, t('st_pars')) +
            tile('fa-golf-ball-tee', totalHolesPlayed, t('st_holes_played')) +
            tile('fa-user-group', fmtAvg(avgField, 1), t('st_players_per_round')) +
            tile('fa-calendar-days', roundsLast30, t('st_rounds_30d'));
    });
}

// Перерисовка блоков главной после изменения настроек приватности имён.
// bindRealtimeValue кэширует последний snapshot, поэтому повторный вызов
// loadLiveRounds()/loadRecentResults() перерисовывает из него же.
function renderPrivacySensitiveHome() {
    if (typeof loadLiveRounds === 'function') loadLiveRounds();
    if (typeof loadRecentResults === 'function') loadRecentResults();
}
