// js/club-page.js — отдельная страница клуба (clubs.html?club=<key>).
//
// Зачем: базы клубов живут отдельно, и у каждого клуба должна быть своя
// страница — со своим названием, своим составом и своим поиском. Страница
// одна (clubs.html), клуб выбирается адресом:
//
//   clubs.html?club=pestovo   → js/agr-registry.js        (основной клуб)
//   clubs.html?club=<key>     → js/clubs/<key>.js         (остальные)
//
// Ключ и файл хранятся в settings/rusgolf/clubs/<key>, чтобы новая страница
// работала и на чужом браузере, где этот клуб ещё ни разу не открывали.
// Базу клуба могут собрать на другой машине (кнопка в админке пишет
// снимок в Realtime Database), поэтому страница сверяет два носителя —
// файл репозитория и снимок в RTDB (js/club-store.js) — и показывает свежий.
(function (root) {
    'use strict';

    var MAIN_KEY = 'pestovo';
    var MAIN_FILE = 'js/agr-registry.js';
    var CLUBS_PATH = 'settings/rusgolf/clubs';
    var PAGE_SIZE = 100;

    var state = { key: '', club: '', file: '', people: [], shown: PAGE_SIZE, query: '' };

    function esc(v) {
        return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    function isEn() {
        return typeof currentLang !== 'undefined' && currentLang === 'en';
    }
    function t(ru, en) { return isEn() ? en : ru; }

    function el(id) { return root.document.getElementById(id); }

    function param(name) {
        try {
            return new URLSearchParams(root.location.search).get(name) || '';
        } catch (e) { return ''; }
    }

    function clubKey(club) {
        var map = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z',
            и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's',
            т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y',
            ь: '', э: 'e', ю: 'yu', я: 'ya' };
        var slug = String(club || '').toLowerCase().split('').map(function (ch) {
            if (/[a-z0-9]/.test(ch)) return ch;
            return map[ch] !== undefined ? map[ch] : '-';
        }).join('').replace(/-+/g, '-').replace(/^-|-$/g, '');
        return slug || 'club';
    }

    /** Путь базы клуба: локальные знания → сервер → главный клуб. */
    function resolveClub(key) {
        if (!key || key === MAIN_KEY) {
            return Promise.resolve({ key: MAIN_KEY, club: '', file: MAIN_FILE });
        }
        var local = {};
        try {
            local = JSON.parse(localStorage.getItem('pestovo_rg_clubs') || '{}') || {};
        } catch (e) { local = {}; }
        if (local[key] && local[key].club) {
            return Promise.resolve({ key: key, club: local[key].club,
                file: local[key].file || 'js/clubs/' + key + '.js' });
        }
        if (typeof db === 'undefined') {
            return Promise.resolve({ key: key, club: key, file: 'js/clubs/' + key + '.js' });
        }
        return db.ref(CLUBS_PATH + '/' + key).once('value').then(function (sn) {
            var v = sn && typeof sn.val === 'function' ? sn.val() : null;
            return {
                key: key,
                club: (v && v.club) || key,
                file: (v && v.file) || 'js/clubs/' + key + '.js'
            };
        }).catch(function () {
            return { key: key, club: key, file: 'js/clubs/' + key + '.js' };
        });
    }

    function loadFile(file) {
        return new Promise(function (resolve) {
            var script = root.document.createElement('script');
            // Метка времени: Service Worker мог закэшировать старую базу.
            script.src = file + '?t=' + Date.now();
            script.async = true;
            script.onload = function () {
                if (script.parentNode) script.parentNode.removeChild(script);
                resolve(true);
            };
            script.onerror = function () {
                if (script.parentNode) script.parentNode.removeChild(script);
                resolve(false);
            };
            (root.document.head || root.document.body).appendChild(script);
        });
    }

    function registryFor(key) {
        var map = root.PestovoAgrRegistries || {};
        if (map[key]) return map[key];
        if (key === MAIN_KEY) return root.PestovoAgrRegistry || null;
        return null;
    }

    function renderHead() {
        var title = state.club || t('Клуб', 'Club');
        var nameEl = el('club-page-name');
        if (nameEl) nameEl.textContent = title;
        var sub = el('club-page-sub');
        var reg = registryFor(state.key);
        if (sub) {
            sub.textContent = reg
                ? t('Игроков в базе: ', 'Players in the base: ') + reg.people.length +
                  (reg.updatedAt ? t(' · обновлено ', ' · updated ') + reg.updatedAt : '')
                : t('База этого клуба ещё не собрана.', 'This club has no base yet.');
        }
        try {
            root.document.title = title + (isEn() ? ' — club base' : ' — база клуба');
        } catch (e) { console.warn('[silent]', e); }
        var link = el('club-page-switch');
        if (link) {
            link.href = 'admin.html?club=' + encodeURIComponent(state.key) + '#tab-rusgolf';
        }
    }

    function renderList() {
        var wrap = el('club-page-list');
        if (!wrap) return;
        if (!state.people.length) {
            wrap.innerHTML = '<p style="color:var(--muted);font-size:14px;">' +
                esc(t('Пока пусто. Администратор может собрать базу кнопкой «Обновить базу по запросу» в админке.',
                    'Empty for now. An admin can build it with “Refresh the base now” in the admin panel.')) +
                '</p>';
            return;
        }
        var q = state.query.trim().toLowerCase().replace(/ё/g, 'е');
        var list = state.people.filter(function (p) {
            if (!q) return true;
            return (String(p.fio || '') + ' ' + String(p.number || '')).toLowerCase()
                .replace(/ё/g, 'е').indexOf(q) !== -1;
        });
        if (!list.length) {
            wrap.innerHTML = '<p style="color:var(--muted);font-size:14px;">' +
                esc(t('Никого не нашлось.', 'Nobody found.')) + '</p>';
            return;
        }
        var part = list.slice(0, state.shown);
        var rows = part.map(function (p) {
            var hcp = p.hcpRaw === undefined || p.hcpRaw === null || p.hcpRaw === '' ? '-' : p.hcpRaw;
            var color = hcp === '-' ? 'var(--muted)' : (/^\+/.test(String(hcp)) ? '#2ecc71' : 'var(--gold)');
            return '<tr>' +
                '<td style="color:' + (p.gender === 'women' ? '#e8a0b4' : 'var(--muted)') + ';font-size:11px;font-weight:700;">' +
                    (p.gender === 'women' ? 'Ж' : 'М') + '</td>' +
                '<td style="color:var(--white);">' + esc(p.fio) + '</td>' +
                '<td style="color:var(--muted);font-size:12px;text-align:right;">' + esc(p.number) + '</td>' +
                '<td style="color:' + color + ';font-weight:800;text-align:right;">' + esc(hcp) + '</td>' +
                '<td style="color:var(--muted);font-size:11px;text-align:right;">' + esc(p.hcpDate || '') + '</td>' +
            '</tr>';
        }).join('');

        wrap.innerHTML =
            '<div style="overflow:auto;"><table style="width:100%;border-collapse:collapse;font-size:14px;">' +
                '<tbody>' + rows + '</tbody>' +
            '</table></div>' +
            (list.length > part.length
                ? '<button type="button" class="btn btn-og btn-sm" style="margin-top:10px;" data-act="clubPageMore">' +
                    esc(t('Показать ещё ', 'Show more ') + '(' + (list.length - part.length) + ')') + '</button>'
                : '<p style="font-size:12px;color:var(--muted);margin-top:10px;">' +
                    esc(t('Показано ', 'Shown ') + part.length + ' ' + t('из', 'of') + ' ' + list.length) + '</p>');
    }

    function refreshPeople() {
        var reg = registryFor(state.key);
        state.people = (reg && reg.people) || [];
        if (reg && reg.club) state.club = reg.club;
        renderHead();
        renderList();
    }

    function clubPageMore() {
        state.shown += PAGE_SIZE;
        renderList();
    }

    function clubPageSearch(value) {
        var input = el('club-page-search');
        state.query = value !== undefined && typeof value === 'string'
            ? value : (input && input.value) || '';
        state.shown = PAGE_SIZE;
        renderList();
    }

    function boot() {
        var key = param('club') || MAIN_KEY;
        state.key = key;
        resolveClub(key).then(function (info) {
            state.club = info.club || '';
            state.file = info.file;
            renderHead();
            var store = root.ClubBaseStore;
            if (store) {
                // Файл может отсутствовать/устареть: свежий снимок лежит в RTDB.
                return store.loadFile(info.file).then(function () {
                    return store.sync(key);
                }).then(function (res) { return !!(res && res.entry); });
            }
            return loadFile(info.file);
        }).then(function () {
            refreshPeople();
            if (!state.people.length) {
                var sub = el('club-page-sub');
                if (sub) {
                    sub.textContent = t('Базы этого клуба ещё нет — её собирает администратор в админке.',
                        'This club has no base yet — an admin builds it in the admin panel.');
                }
            }
            // Список может прийти из кэша Service Worker: обновляем ещё раз
            // после загрузки, чтобы подпись «обновлено» была свежей.
            renderList();
        });
    }

    if (typeof pestovoOnAction === 'function') {
        pestovoOnAction('clubPageMore', clubPageMore);
        pestovoOnAction('clubPageSearch', function (value) { clubPageSearch(value); });
    }
    root.clubPageMore = clubPageMore;
    root.clubPageSearch = clubPageSearch;
    root.clubPageBoot = boot;

    if (root.document && root.document.readyState !== 'loading') boot();
    else if (root.document && root.document.addEventListener) {
        root.document.addEventListener('DOMContentLoaded', boot);
    }
})(typeof window !== 'undefined' ? window : this);
