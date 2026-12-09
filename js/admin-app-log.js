// js/admin-app-log.js — вкладка «Журнал событий» в админке.
//
// Читает узел appLogs (пишет js/log-center.js через pestovoLog*), показывает
// всё, что происходит в приложении: входы игроков, создание и завершение
// раундов, правки счёта, турниры, игроки, настройки, очистку данных, ошибки.
//
// Почему отдельная вкладка, а не ещё один блок «Журнала счёта»: там — только
// события со счётом, подтверждённые сервером, и они привязаны к конкретному
// дню. Здесь — сквозной поток по всем категориям, с фильтром, поиском и
// выгрузкой CSV, чтобы можно было ответить на вопрос «что вчера делал этот
// игрок» не читая консоль с телефона.
(function (root) {
    'use strict';

    var entries = [];           // последняя загрузка (все категории)
    var errors = {};            // категория → причина (нет прав/индекса/сети)
    var lastLoad = 0;
    var loading = false;

    function el(id) { return document.getElementById(id); }
    function en() { return root.currentLang === 'en'; }
    function esc(x) {
        return typeof root.escapeHtml === 'function'
            ? root.escapeHtml(String(x == null ? '' : x))
            : String(x == null ? '' : x).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
    }
    function norm(x) {
        return String(x || '').toLocaleLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
    }
    function when(ts) {
        if (!ts || !isFinite(Number(ts))) return '—';
        var d = new Date(Number(ts));
        return d.toLocaleString(en() ? 'en-GB' : 'ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    }
    function cats() { return root.pestovoLogCategories || {}; }
    function catLabel(code) {
        var c = cats()[code];
        return c ? (en() ? c.en : c.ru) : String(code || '—');
    }
    function catIcon(code) {
        var c = cats()[code];
        return (c && c.icon) || 'fa-circle-dot';
    }
    // Цвет полоски по категории: глаз находит группу действий раньше, чем
    // читает подпись. Значения — переменные оформления, не хардкод цветов.
    var CAT_COLORS = {
        auth: 'var(--gold)', rounds: 'var(--green)', scores: '#3b82f6', tournaments: '#f59e0b',
        players: '#8b5cf6', settings: 'var(--muted)', data: 'var(--red)', push: '#06b6d4', system: '#64748b'
    };

    function selectedCats() {
        var box = el('al-cats');
        if (!box) return null;
        var checked = Array.prototype.slice.call(box.querySelectorAll('input[type="checkbox"]'))
            .filter(function (i) { return i.checked; })
            .map(function (i) { return i.value; });
        // Ничего не отмечено = показываем всё (иначе вкладка «пустая» и это
        // выглядит как поломка).
        return checked.length ? checked : null;
    }

    function selectedRange() {
        var sel = el('al-range');
        var days = sel ? Number(sel.value) : 0;
        return days > 0 ? days : 0;
    }

    function visibleEntries() {
        var q = norm(el('al-search') && el('al-search').value);
        var catsSel = selectedCats();
        var range = selectedRange();
        var roundFilter = norm(el('al-round') && el('al-round').value);
        var from = range ? Date.now() - range * 86400000 : 0;
        return entries.filter(function (e) {
            if (catsSel && catsSel.indexOf(e.cat) === -1) return false;
            if (from && (e.at || 0) < from) return false;
            // Отдельный фильтр по раунду: на разборе спрашивают «что было в
            // этом раунде», а не «что делали за неделю».
            if (roundFilter && norm(e.roundId).indexOf(roundFilter) === -1 && norm(e.tournamentId).indexOf(roundFilter) === -1) return false;
            if (!q) return true;
            var hay = norm(e.msg) + ' ' + norm(e.actorName) + ' ' + norm(e.uid) + ' ' + norm(e.action) + ' ' +
                norm(e.playerName) + ' ' + norm(e.roundId) + ' ' + norm(e.tournamentId);
            return q.split(' ').every(function (part) { return hay.indexOf(part) !== -1; });
        }).sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
    }

    function errorText(raw) {
        var s = String(raw || '');
        if (/permission|denied/i.test(s)) {
            return en()
                ? 'No access to the event log: administrator rights and deployed database rules (appLogs) are required.'
                : 'Нет доступа к журналу: нужны права администратора и развёрнутые правила БД (узел appLogs).';
        }
        if (/index/i.test(s)) {
            return en()
                ? 'The event log has no index. Deploy database.rules.json (appLogs, ".indexOn": ["at"]).'
                : 'В правилах БД нет индекса журнала. Разверните database.rules.json (appLogs, ".indexOn": ["at"]).';
        }
        if (/timeout/i.test(s)) {
            return en() ? 'The database did not answer in time.' : 'База не ответила вовремя.';
        }
        return s || (en() ? 'Unknown error' : 'Неизвестная ошибка');
    }

    function categoryBoxes() {
        var box = el('al-cats');
        if (!box || box.getAttribute('data-built') === '1') return;
        var list = Object.keys(cats());
        box.innerHTML = list.map(function (code) {
            return '<label style="display:inline-flex;align-items:center;gap:6px;margin:0 14px 6px 0;font-size:13px;cursor:pointer;">' +
                '<input type="checkbox" value="' + esc(code) + '" checked data-act="alRender">' +
                '<i class="fas ' + esc(catIcon(code)) + '" aria-hidden="true" style="color:' + (CAT_COLORS[code] || 'var(--muted)') + ';"></i>' +
                esc(catLabel(code)) + '</label>';
        }).join('');
        box.setAttribute('data-built', '1');
    }

    function summaryHtml(list) {
        var counts = {};
        list.forEach(function (e) { counts[e.cat] = (counts[e.cat] || 0) + 1; });
        var chips = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; }).map(function (code) {
            return '<span style="display:inline-flex;align-items:center;gap:5px;padding:2px 9px;border-radius:12px;background:rgba(0,0,0,.06);font-size:12px;">' +
                '<i class="fas ' + esc(catIcon(code)) + '" aria-hidden="true" style="color:' + (CAT_COLORS[code] || 'var(--muted)') + ';"></i>' +
                esc(catLabel(code)) + ' <b>' + counts[code] + '</b></span>';
        }).join(' ');
        return '<p style="display:flex;flex-wrap:wrap;gap:6px;margin:0 0 10px;">' + chips + '</p>';
    }

    function entryHtml(e) {
        var who = e.actorName || e.uid || (en() ? 'no sign-in' : 'без входа');
        var details = [];
        if (e.roundId) details.push('<code>' + esc(String(e.roundId).slice(0, 24)) + '</code>');
        if (e.playerName) details.push(esc(e.playerName));
        if (e.hole) details.push((en() ? 'hole ' : 'лунка ') + esc(e.hole));
        // Счёт: самое важное — что именно изменилось. Без этой пары запись
        // «счёт исправлен» бесполезна при разборе спора на поле.
        if ('oldScore' in e || 'newScore' in e) {
            var was = (e.oldScore === null || e.oldScore === undefined) ? '—' : esc(e.oldScore);
            var now = (e.newScore === null || e.newScore === undefined) ? '—' : esc(e.newScore);
            details.push('<b>' + was + ' → ' + now + '</b>');
        }
        if (e.kind) {
            var kindRu = { score: 'карта игрока', marker: 'карта маркера', studio: 'турнир' };
            var kindEn = { score: 'player card', marker: 'marker card', studio: 'tournament' };
            details.push(esc(en() ? (kindEn[e.kind] || e.kind) : (kindRu[e.kind] || e.kind)));
        }
        if (e.actorType === 'qr') details.push(en() ? 'QR identity unverified' : 'личность по QR не подтверждена');
        if (e.tournamentId) details.push(esc(String(e.tournamentId).slice(0, 24)));
        if (e.reason) details.push((en() ? 'reason: ' : 'причина: ') + esc(e.reason));
        if (e.page) details.push('<span style="color:var(--muted);">' + esc(e.page) + '</span>');
        return '<div class="card" style="padding:9px 12px;margin:5px 0;border-left:3px solid ' + (CAT_COLORS[e.cat] || 'var(--muted)') + ';">' +
            '<div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;">' +
            '<span><i class="fas ' + esc(catIcon(e.cat)) + '" aria-hidden="true" style="color:' + (CAT_COLORS[e.cat] || 'var(--muted)') + ';"></i> ' +
            '<b>' + esc(e.msg || e.action || '—') + '</b></span>' +
            '<small style="color:var(--muted);white-space:nowrap;">' + esc(when(e.at)) + '</small></div>' +
            '<small style="color:var(--muted);">👤 ' + esc(who) + ' · ' + esc(e.action || '') + '</small>' +
            (details.length ? '<br><small>' + details.join(' · ') + '</small>' : '') +
            '</div>';
    }

    function render() {
        var target = el('al-results');
        if (!target) return;
        categoryBoxes();
        var list = visibleEntries();
        var head = '';
        if (!list.length) {
            var emptyMsg = entries.length
                ? (en() ? 'No events match the filter.' : 'По фильтру ничего не найдено.')
                : (en() ? 'No events yet.' : 'Записей пока нет.');
            var hint = entries.length ? ''
                : '<p style="color:var(--muted);font-size:12px;margin:0;">' +
                  (en()
                      ? 'Events appear when players sign in, start or finish rounds, admins edit scores, players or settings. Actions made before this version are not logged here — the score audit and handicap log keep their own history.'
                      : 'Записи появляются при входе игроков, создании и завершении раундов, правке счёта, игроков и настроек. Действия до этой версии здесь не отображаются — у журнала счёта и журнала гандикапов своя история.') +
                  '</p>';
            target.innerHTML = '<p class="empty">' + emptyMsg + '</p>' + hint;
            return;
        }
        if (errors && Object.keys(errors).length) {
            var failed = Object.keys(errors).map(function (c) { return catLabel(c) + ' — ' + errorText(errors[c]); }).join('; ');
            head += '<p style="color:var(--red);font-size:12px;margin:0 0 8px;">⚠️ ' +
                (en() ? 'Part of the log did not load: ' : 'Часть журнала не загрузилась: ') + esc(failed) + '</p>';
        }
        head += summaryHtml(list);
        head += '<p style="color:var(--muted);font-size:12px;margin:0 0 6px;">' +
            list.length + (en() ? ' event(s) shown' : ' событий показано') +
            (entries.length !== list.length ? ' — ' + (en() ? 'out of ' : 'из ') + entries.length : '') + '</p>';
        target.innerHTML = head + list.slice(0, 400).map(entryHtml).join('');
    }

    function updateCount() {
        var btn = el('al-csv');
        if (!btn) return;
        var n = visibleEntries().length;
        btn.disabled = !n;
        btn.setAttribute('title', n ? (en() ? 'Download ' + n + ' event(s) as CSV' : 'Скачать ' + n + ' событий в CSV') : (en() ? 'Nothing to export' : 'Нечего выгружать'));
    }

    /** Загрузка: категории читаются параллельно, ошибки — по категориям. */
    root.alLoad = function () {
        var target = el('al-results');
        if (!target) return Promise.resolve(0);
        if (typeof root.pestovoLogRead !== 'function') {
            target.innerHTML = '<p class="empty">' + (en() ? 'The event log module is not loaded.' : 'Модуль журнала не загружен.') + '</p>';
            return Promise.resolve(0);
        }
        if (loading) return Promise.resolve(entries.length);
        loading = true;
        target.textContent = en() ? 'Loading…' : 'Загрузка…';
        var limitSel = el('al-limit');
        var limit = limitSel ? Number(limitSel.value) || 400 : 400;
        return root.pestovoLogRead(null, limit).then(function (res) {
            entries = (res && res.entries) || [];
            errors = (res && res.errors) || {};
            lastLoad = Date.now();
            loading = false;
            render();
            updateCount();
            return entries.length;
        }).catch(function (err) {
            loading = false;
            var why = errorText(err && (err.code || err.message) || err);
            target.innerHTML = '<p class="empty" style="color:var(--red);">❌ ' + esc(why) + '</p>';
            return 0;
        });
    };

    root.alRefresh = function () { return root.alLoad(); };
    root.alRender = function () { render(); updateCount(); };

    // «Последние N» — меняет глубину чтения, а не только отображение: журнал
    // растёт, и тянуть всё дерево в браузер нельзя.
    root.alLoadMore = function () {
        var sel = el('al-limit');
        if (sel) {
            var opts = [200, 400, 800, 1500];
            var i = opts.indexOf(Number(sel.value));
            sel.value = String(opts[Math.min(opts.length - 1, Math.max(0, i) + 1)] || 1500);
        }
        return root.alLoad();
    };

    root.alClear = function () {
        if (!confirm(en() ? 'Clear the whole event log? This cannot be undone.' : 'Очистить весь журнал событий? Это необратимо.')) return Promise.resolve();
        if (!root.db) return Promise.resolve();
        return root.db.ref('appLogs').remove().then(function () {
            entries = [];
            render();
            updateCount();
            if (typeof root.toast === 'function') root.toast(en() ? 'Event log cleared' : 'Журнал событий очищен', 'info');
        }).catch(function (err) {
            if (typeof root.toast === 'function') {
                root.toast((en() ? 'Could not clear: ' : 'Не удалось очистить: ') + errorText(err && (err.code || err.message) || err), 'error');
            }
        });
    };

    // ── CSV ──────────────────────────────────────────────────────────────
    // Выгрузка нужна, чтобы журнал можно было показать тому, у кого нет
    // доступа в админку (комитет, тренер), и чтобы не терять историю при
    // очистке. Кодировка — UTF-8 с BOM: Excel иначе ломает русские буквы.
    function csvCell(v) {
        var s = String(v == null ? '' : v);
        return '"' + s.replace(/"/g, '""') + '"';
    }
    root.alExportCsv = function () {
        var list = visibleEntries();
        if (!list.length) return;
        var head = ['Время', 'Категория', 'Действие', 'Событие', 'Кто (имя)', 'UID', 'Страница', 'Раунд', 'Турнир', 'Игрок', 'Лунка', 'Было', 'Стало', 'Причина'];
        if (en()) head = ['Time', 'Category', 'Action', 'Event', 'Who (name)', 'UID', 'Page', 'Round', 'Tournament', 'Player', 'Hole', 'Old', 'New', 'Reason'];
        var rows = list.map(function (e) {
            return [
                when(e.at), catLabel(e.cat), e.action || '', e.msg || '', e.actorName || '', e.uid || '',
                e.page || '', e.roundId || '', e.tournamentId || '', e.playerName || '', e.hole || '',
                (e.oldScore === null || e.oldScore === undefined ? '' : e.oldScore),
                (e.newScore === null || e.newScore === undefined ? '' : e.newScore),
                e.reason || ''
            ].map(csvCell).join(';');
        });
        var csv = '\ufeff' + head.map(csvCell).join(';') + '\r\n' + rows.join('\r\n');
        var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = 'app-log-' + new Date().toISOString().slice(0, 10) + '.csv';
        document.body.appendChild(a);
        a.click();
        setTimeout(function () {
            try { document.body.removeChild(a); URL.revokeObjectURL(url); } catch (e) { /* уже удалено */ }
        }, 0);
        if (typeof root.toast === 'function') {
            root.toast((en() ? 'Downloaded ' : 'Выгружено событий: ') + list.length, 'info');
        }
    };

    // ── автообновление ───────────────────────────────────────────────────
    // Вкладка «живая»: пока она открыта, события подтягиваются сами. Журнал
    // открывают, когда что-то пошло не так, — заставлять нажимать «Обновить»
    // в этот момент неправильно. Интервал дольше 15 секунд не нужен: события
    // не биржевые котировки, а лишние чтения базы стоят денег.
    var timer = null;
    root.alToggleLive = function (force) {
        var btn = el('al-live');
        var on = typeof force === 'boolean' ? force : !(btn && btn.getAttribute('aria-pressed') === 'true');
        if (btn) {
            btn.setAttribute('aria-pressed', on ? 'true' : 'false');
            btn.classList.toggle('btn-og', on);
            btn.classList.toggle('btn-ol', !on);
        }
        if (timer) { clearInterval(timer); timer = null; }
        if (on) {
            timer = setInterval(function () {
                if (document.hidden) return;
                if (Date.now() - lastLoad < 12000) return;
                root.alLoad();
            }, 15000);
        }
        if (typeof root.pestovoLocalSet === 'function') {
            try { root.pestovoLocalSet('pestovo_al_live', on ? '1' : '0'); } catch (e) { /* необязательно */ }
        }
        return on;
    };

    // Вкладка открыта после загрузки админки — сразу показываем данные.
    if (root.document && root.document.getElementById && root.document.getElementById('tab-applog')) {
        // Не мешаем первому рендеру: switchTab вызовет alLoad сам.
        categoryBoxes();
    }
})(typeof window !== 'undefined' ? window : this);
