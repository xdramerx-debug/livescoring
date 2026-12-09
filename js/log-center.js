// js/log-center.js — единый центр журналов приложения.
//
// Зачем. Логи были разбросаны: аудит счёта жил в scoreAudit (серверные
// функции), гандикапы — в hcpLog, обновления базы клуба — в autoLog,
// ошибки клиентов — в errorReports, а всё остальное (вход игроков, создание
// и завершение раундов, турниры, правки игроков, настройки, push, удаление
// данных) оседало только в консоли браузера. С телефона на поле это не
// прочитать, а после перезагрузки страницы — тем более.
//
// Теперь у каждого значимого действия есть запись в одном дереве
// appLogs/<категория>/<pushId>. Категории:
//
//   auth      — вход, выход, регистрация, анонимный вход, QR-доступ;
//   rounds    — создание, старт, пауза, завершение, принудительный финиш,
//               удаление раундов, открытие раунда игроком;
//   scores    — правки счёта из админки и очереди на устройстве (сам аудит
//               каждого удара по-прежнему в scoreAudit);
//   tournaments — создание, старт, финиш, публикация;
//   players   — правки профилей, добавление/удаление игроков, роли;
//   settings  — изменения настроек, дизайна, пин-позиций, каналов;
//   data      — очистка данных, бэкапы, импорт/экспорт;
//   push      — подписки на уведомления, рассылки;
//   system    — запуск страницы, сбои, прочие события.
//
// Правила базы (database.rules.json): appLogs читают только администраторы и
// мастер турниров, а писать может любой вошедший — но лишь новую запись и
// только со своим uid в поле uid (та же модель, что у hcpLog).
//
// Запись никогда не ломает действие: любая ошибка журнала проглатывается с
// предупреждением в консоли. В офлайне, без базы и без авторизации вызов тоже
// безопасен — это «fire and forget».
(function (root) {
    'use strict';

    var BASE = 'appLogs';
    var CACHE_KEY = 'pestovo_app_log_pending';
    var MAX_PENDING = 300;          // очередь офлайна: старые записи отбрасываем
    var MAX_RETRY_PER_SESSION = 40; // попыток дослать очередь за сессию
    var DEDUPE_MS = 1500;           // одинаковое событие подряд — один раз

    var state = {
        retried: 0,
        flushed: false,
        last: {},        // key → время последней записи (дедупликация)
        ai: 0            // счётчик записей в этой сессии
    };

    function now() { return Date.now(); }

    function isEn() {
        return typeof root.currentLang !== 'undefined' && root.currentLang === 'en';
    }

    /** Двуязычный текст события: в журнале храним оба варианта. */
    function bi(ru, en) {
        return isEn() ? en : ru;
    }

    function clip(v, max) {
        var s = (v === null || v === undefined) ? '' : String(v);
        return s.length > max ? s.slice(0, max) + '…' : s;
    }

    function pageName() {
        try {
            var p = String(root.location && root.location.pathname || '').split('/').pop();
            return clip(p || 'index.html', 80) + clip((root.location && root.location.search) || '', 80);
        } catch (e) { return ''; }
    }

    function clientInfo() {
        var out = { page: pageName() };
        try {
            var el = root.document && root.document.querySelector && root.document.querySelector('.version-number');
            if (el && el.textContent) out.ver = clip(el.textContent.trim(), 20);
        } catch (e) { /* версия необязательна */ }
        try {
            if (typeof root.currentLang !== 'undefined') out.lang = clip(root.currentLang, 2);
        } catch (e) { /* язык необязателен */ }
        try {
            var nav = root.navigator || {};
            out.dev = clip([nav.platform, nav.userAgent].filter(Boolean).join(' · '), 180);
        } catch (e) { /* устройство необязательно */ }
        return out;
    }

    /** Кто действует: uid из currentUser/auth; имя из профиля. */
    function actorNow() {
        var uid = '';
        var name = '';
        try {
            if (root.currentUser && root.currentUser.uid) uid = String(root.currentUser.uid);
        } catch (e) { uid = ''; }
        try {
            if (!uid && typeof root.auth !== 'undefined' && root.auth && root.auth.currentUser) {
                uid = String(root.auth.currentUser.uid);
            }
        } catch (e) { /* анонимный клиент */ }
        try {
            if (root.currentUserData) name = clip(root.currentUserData.name || '', 120);
        } catch (e) { name = ''; }
        // 'anonymous' — это литерал, а не uid Firebase: правила требуют
        // uid === auth.uid, поэтому такая запись всё равно отклонялась бы.
        // Лучше не притворяться: возвращаем пусто, и log() не пишет событие.
        return { uid: uid, name: name };
    }

    function database() {
        try {
            if (typeof root.db !== 'undefined' && root.db && typeof root.db.ref === 'function') return root.db;
        } catch (e) { return null; }
        return null;
    }

    // ── офлайн-очередь ───────────────────────────────────────────────────
    // Телефон на поле теряет сеть регулярно. Выбрасывать события молча —
    // значит терять именно те записи, ради которых журнал и заведён.
    function readPending() {
        try {
            var raw = root.localStorage ? root.localStorage.getItem(CACHE_KEY) : null;
            var list = raw ? JSON.parse(raw) : [];
            return Array.isArray(list) ? list : [];
        } catch (e) { return []; }
    }

    function writePending(list) {
        try {
            if (!root.localStorage) return;
            root.localStorage.setItem(CACHE_KEY, JSON.stringify((list || []).slice(-MAX_PENDING)));
        } catch (e) { /* переполнение хранилища — очередь не критична */ }
    }

    function pendingCount() { return readPending().length; }

    function pushPending(entry) {
        var list = readPending();
        list.push(entry);
        writePending(list);
    }

    /**
     * Единая точка записи события.
     *
     * @param {string} category  одно из auth|rounds|scores|tournaments|players|settings|data|push|system
     * @param {string} action    машинный код действия ('round.create', 'auth.login', …)
     * @param {string} message   человекочитаемый текст (хранится как есть)
     * @param {object} ctx       произвольные поля события (roundId, playerName, …)
     */
    function log(category, action, message, ctx) {
        var cat = clip(category || 'system', 24).replace(/[^a-z0-9_-]/gi, '') || 'system';
        var act = clip(action || 'event', 60);
        var msg = clip(message || act, 500);
        var context = ctx || {};
        // Дедупликация: один и тот же код подряд в пределах секунды — это либо
        // двойной тап, либо подписка, сработавшая дважды. Дубли в журнале
        // мешают читать, поэтому второй раз пишем только счётчик.
        var dedupeKey = cat + '|' + act + '|' + String(context.roundId || context.playerId || '');
        var t = now();
        var repeated = state.last[dedupeKey] && t - state.last[dedupeKey] < DEDUPE_MS;
        state.last[dedupeKey] = t;
        if (repeated) return false;

        var who = actorNow();
        var info = clientInfo();
        var entry = {
            at: t,
            cat: cat,
            action: act,
            msg: msg,
            uid: who.uid || '',
            actorName: who.name || '',
            page: info.page || ''
        };
        if (info.ver) entry.ver = info.ver;
        if (info.lang) entry.lang = info.lang;
        if (info.dev) entry.dev = info.dev;
        // Контекст — только ПЕРЕЧИСЛЕННЫЕ ниже поля с известным типом и
        // ограничением длины. Почему не «любой ключ»: правила базы
        // (database.rules.json, appLogs/$cat/$id) разрешают фиксированный набор
        // полей и отклоняют всё остальное через $other:false. Пока клиент
        // дописывал произвольный контекст (email, players, offline…), каждая
        // такая запись не проходила валидацию: событие уходило в офлайн-
        // очередь, жило там до лимита и пропадало. Снаружи это выглядело как
        // «журнал пуст». Поэтому список полей здесь — контракт: его проверяет
        // tools/test-app-log-rules.js, и он обязан совпадать с правилами.
        // Поля-объекты (names, ops) сериализуются в строку — правила их не
        // пропустят как объект.
        var CONTEXT_FIELDS = {
            // кто и где
            actorType: 'str', email: 'str', role: 'str', via: 'str', scope: 'str',
            tournamentId: 'str', tournamentDayId: 'str', roundId: 'str',
            playerId: 'str', playerName: 'str', reason: 'str',
            // счёт: что именно изменилось
            hole: 'int', oldScore: 'int', newScore: 'int', kind: 'str',
            holes: 'int', players: 'int', rounds: 'int', roundsCompleted: 'int',
            // раунд: пауза, доверие, прогресс
            by: 'str', pauseMs: 'int', remaining: 'int', startTime: 'int',
            gross: 'int', forced: 'bool', isComplete: 'bool', myUid: 'str',
            // правки игроков и импорт
            playerUid: 'str', oldHcp: 'int', newHcp: 'int', handicap: 'int',
            gender: 'str', name: 'str', source: 'str', file: 'str',
            created: 'int', updated: 'int', fields: 'str',
            // прочее
            code: 'str', status: 'str', path: 'str', offline: 'bool', studio: 'bool',
            n: 'int', valid: 'int', invalid: 'int',
            names: 'str', title: 'str', audience: 'str', broadcastId: 'str', link: 'str',
            startDate: 'str', master: 'bool', admin: 'bool', reset: 'bool',
            ok: 'bool', failed: 'int', nodes: 'int', ctx: 'str'
        };
        Object.keys(context).forEach(function (k) {
            if (k === 'at' || k === 'cat' || k === 'action' || k === 'msg') return;
            var v = context[k];
            if (v === null || v === undefined) return;
            var type = CONTEXT_FIELDS[k];
            if (!type) return; // неизвестное поле не пишем: запись отклонили бы правила
            if (type === 'int') {
                var num = Number(v);
                if (isFinite(num)) entry[k] = Math.round(num);
                return;
            }
            if (type === 'bool') {
                entry[k] = !!v;
                return;
            }
            if (typeof v === 'object') {
                try { entry[k] = clip(JSON.stringify(v), 200); } catch (e) { return; }
                return;
            }
            entry[k] = clip(v, 200);
        });

        // Без uid писать нельзя: правила appLogs требуют newData.uid === auth.uid,
        // поэтому событие без сессии всё равно было бы отвергнуто (и висело бы
        // в офлайн-очереди как «ждём сеть»). Такие события не отправляем.
        if (!entry.uid) {
            state.skipped = (state.skipped || 0) + 1;
            return false;
        }

        state.ai++;
        var db = database();
        if (!db) {
            pushPending(entry);
            return false;
        }
        try {
            var ref = db.ref(BASE + '/' + cat);
            if (!ref || typeof ref.push !== 'function') {
                pushPending(entry);
                return false;
            }
            var write = ref.push(entry);
            Promise.resolve(write).then(function () {
                // Успешная запись — хороший момент дослать то, что накопилось
                // в офлайне (не чаще одного раза за сессию на пачку).
                flushPending();
            }).catch(function (e) {
                pushPending(entry);
                try { console.warn('[app log] не записано, в очередь:', e && (e.code || e.message)); } catch (_) {}
            });
        } catch (e) {
            pushPending(entry);
            try { console.warn('[app log]', e); } catch (_) {}
        }
        return true;
    }

    /**
     * Доставить офлайн-очередь. Вызывается после успешной записи, при
     * появлении сети (online) и при открытии страницы.
     */
    function flushPending() {
        if (state.retried >= MAX_RETRY_PER_SESSION) return Promise.resolve(0);
        var db = database();
        if (!db) return Promise.resolve(0);
        var list = readPending();
        if (!list.length) return Promise.resolve(0);
        state.retried++;
        var sent = 0;
        var chain = Promise.resolve();
        list.slice(-40).forEach(function (entry) {
            chain = chain.then(function () {
                var cat = clip(entry.cat || 'system', 24).replace(/[^a-z0-9_-]/gi, '') || 'system';
                try {
                    return db.ref(BASE + '/' + cat).push(entry).then(function () { sent++; });
                } catch (e) { return null; }
            }).catch(function () { return null; });
        });
        return chain.then(function () {
            // Отправленные убираем, оставшиеся храним до следующего раза.
            var rest = readPending().slice(0, Math.max(0, readPending().length - sent));
            writePending(rest);
            return sent;
        });
    }

    // ── чтение журнала для админки ───────────────────────────────────────
    /**
     * Прочитать последние записи по категориям.
     * resolve({ entries, errors, partial }) — errors по категориям, чтобы
     * админка сказала «нет прав/индекса», а не «пусто».
     */
    function read(categories, limit) {
        var db = database();
        var cats = (categories && categories.length) ? categories : Object.keys(CATEGORIES);
        var max = limit || 300;
        if (!db) return Promise.resolve({ entries: [], errors: { _: 'no-db' }, partial: true });
        var perCat = Math.max(20, Math.ceil(max / cats.length));
        var errors = {};
        var pages = cats.map(function (cat) {
            return new Promise(function (resolve) {
                var done = false;
                var timer = root.setTimeout ? root.setTimeout(function () {
                    if (done) return;
                    done = true;
                    errors[cat] = 'timeout';
                    resolve([]);
                }, 9000) : null;
                var finish = function (list, err) {
                    if (done) return;
                    done = true;
                    if (timer) root.clearTimeout(timer);
                    if (err) errors[cat] = String(err.code || err.message || err);
                    resolve(list || []);
                };
                try {
                    var ref = db.ref(BASE + '/' + cat);
                    if (!ref || typeof ref.once !== 'function') return finish([], 'no-ref');
                    ref.limitToLast(perCat).once('value').then(function (sn) {
                        var v = (sn && typeof sn.val === 'function') ? sn.val() : null;
                        var list = [];
                        Object.keys(v || {}).forEach(function (id) {
                            var e = v[id];
                            if (!e || typeof e !== 'object') return;
                            e.id = id;
                            e.cat = e.cat || cat;
                            list.push(e);
                        });
                        finish(list);
                    }).catch(function (e) {
                        // Индекс/правила не дают читать с limitToLast — читаем
                        // узел целиком и сортируем на клиенте, как hcpLog.
                        try {
                            ref.once('value').then(function (sn) {
                                var v = (sn && typeof sn.val === 'function') ? sn.val() : null;
                                var list = [];
                                Object.keys(v || {}).forEach(function (id) {
                                    var e = v[id];
                                    if (!e || typeof e !== 'object') return;
                                    e.id = id;
                                    e.cat = e.cat || cat;
                                    list.push(e);
                                });
                                finish(list, e);
                            }).catch(function (e2) { finish([], e2); });
                        } catch (e2) { finish([], e); }
                    });
                } catch (e) { finish([], e); }
            });
        });
        return Promise.all(pages).then(function (lists) {
            var all = [];
            lists.forEach(function (list) { all = all.concat(list); });
            all.sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
            var failed = Object.keys(errors).length > 0;
            return { entries: all.slice(0, max), errors: errors, partial: failed };
        });
    }

    // Категории и их подписи (используются в фильтрах админки).
    var CATEGORIES = {
        auth: { ru: 'Вход и доступ', en: 'Sign-in & access', icon: 'fa-key' },
        rounds: { ru: 'Раунды', en: 'Rounds', icon: 'fa-flag' },
        scores: { ru: 'Счёт', en: 'Scores', icon: 'fa-pen-to-square' },
        tournaments: { ru: 'Турниры', en: 'Tournaments', icon: 'fa-trophy' },
        players: { ru: 'Игроки', en: 'Players', icon: 'fa-user' },
        settings: { ru: 'Настройки', en: 'Settings', icon: 'fa-sliders' },
        data: { ru: 'Данные', en: 'Data', icon: 'fa-database' },
        push: { ru: 'Уведомления', en: 'Notifications', icon: 'fa-bell' },
        system: { ru: 'Система', en: 'System', icon: 'fa-gear' }
    };

    root.pestovoLog = log;
    root.pestovoLogRead = read;
    root.pestovoLogFlush = flushPending;
    root.pestovoLogPending = pendingCount;
    root.pestovoLogCategories = CATEGORIES;
    // Удобные обёртки: pestovoLogAuth('login', …), pestovoLogRound(…).
    ['auth', 'rounds', 'scores', 'tournaments', 'players', 'settings', 'data', 'push', 'system'].forEach(function (cat) {
        root['pestovoLog' + cat.charAt(0).toUpperCase() + cat.slice(1)] = function (action, message, ctx) {
            return log(cat, action, message, ctx);
        };
    });

    // ── автоматика ───────────────────────────────────────────────────────
    // 1) Открытие страницы: без этого «журнал пуст» не отличить от «логи не
    //    загрузились». Пишем один раз на загрузку, не на каждый переход.
    if (root.addEventListener) {
        root.addEventListener('online', function () { flushPending(); });
        root.addEventListener('load', function () {
            setTimeout(function () {
                // Появление базы после загрузки: очередь прошлой сессии тоже
                // должна дойти до сервера.
                flushPending();
                log('system', 'page.open', bi('Открыта страница ', 'Page opened ') + pageName(), {});
            }, 1200);
        });
    }
    // 2) Прямой вызов из консоли/тестов: дослать очередь.
    root.pestovoLogFlushNow = function () { state.retried = 0; return flushPending(); };
})(typeof window !== 'undefined' ? window : this);
