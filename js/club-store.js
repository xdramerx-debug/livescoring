// js/club-store.js — единая точка чтения баз клубов (АГР).
//
// Зачем: у каждой базы два носителя — файл в репозитории (js/agr-registry.js,
// js/clubs/<key>.js) и снимок в Realtime Database (settings/rusgolf/clubs/<key>),
// который пишет кнопка «Обновить базу по запросу». Файл свежее всего у
// Пестово (его собирает ночной workflow), сервер — у остальных клубов и
// после ручного обновления. До этого файла страницы читали только файл:
// у только что созданного клуба его ещё нет, и база «не сохранялась» —
// после обновления память знала, а после перезагрузки показывать было нечего.
//
// Правило выбора: кто свежее (updatedAt: файл — дата 'YYYY-MM-DD', сервер —
// миллисекунды эпохи), тот и побеждает. При равенстве выигрывает сервер:
// он пишется в момент обновления, а файл — когда его пересоберёт workflow.
(function (root) {
    'use strict';

    var MAIN_KEY = 'pestovo';
    var CLUBS_PATH = 'settings/rusgolf/clubs';
    var LEGACY_PATH = 'settings/rusgolf/clubBase';   // старый путь базы Пестово

    /** updatedAt → миллисекунды. Файл: 'YYYY-MM-DD'; сервер: число эпохи. */
    function entryTime(entry) {
        if (!entry) return 0;
        var explicit = entry.updatedAtMs;
        if (typeof explicit === 'number' && isFinite(explicit)) return explicit;
        var t = entry.updatedAt;
        if (typeof t === 'number' && isFinite(t)) return t;
        var s = t === undefined || t === null ? '' : String(t).trim();
        if (!s) return 0;
        if (/^\d{10,13}$/.test(s)) return Number(s);
        var d = Date.parse(s);
        return isNaN(d) ? 0 : d;
    }

    /** Свежайшую дату HI по составу базы (на случай, если в записи её нет). */
    function newestHcpOf(people) {
        var best = '';
        (people || []).forEach(function (p) {
            var d = p && p.hcpDate;
            if (d && String(d) > best) best = String(d);
        });
        return best;
    }

    /**
     * Запись Realtime Database → тот же вид, что и файловая база
     * (people / updatedAt / newestHcpDate / history / key / file).
     * Возвращает null, если записи нет или в ней нет игроков.
     */
    function normalizeServer(key, value) {
        if (!value) return null;
        var players = value.players || value.people || [];
        if (!Array.isArray(players) || !players.length) return null;
        // updatedAt в RTDB — миллисекунды эпохи; показываем его датой, а
        // числовое значение держим рядом в updatedAtMs для сравнения свежести.
        var ms = Number(value.updatedAt);
        var updatedAt = isFinite(ms) && ms > 1e12
            ? new Date(ms).toISOString().slice(0, 10)
            : String(value.updatedAt || '');
        return {
            people: players,
            club: value.club || key,
            updatedAt: updatedAt,
            updatedAtMs: isFinite(ms) && ms > 1e12 ? ms : Date.parse(updatedAt) || 0,
            newestHcpDate: value.newestHcpDate || newestHcpOf(players),
            history: Array.isArray(value.history) ? value.history : [],
            key: key,
            file: value.file || '',
            source: 'rtdb'
        };
    }

    /** Какая запись свежее: файл (из PestovoAgrRegistries) или сервер. */
    function pickFreshest(fileEntry, serverEntry) {
        if (!fileEntry && !serverEntry) return null;
        if (!fileEntry) return serverEntry;
        if (!serverEntry) return fileEntry;
        return entryTime(serverEntry) >= entryTime(fileEntry) ? serverEntry : fileEntry;
    }

    function dbRef() {
        // ВАЖНО: db.ref — метод экземпляра RTDB. Взятый отдельно (const r = db.ref)
        // и вызванный «голым», он теряет this и падает внутри compat-слоя
        // (Cannot read properties of undefined (reading '_delegate')).
        try {
            if (typeof db !== 'undefined' && db && typeof db.ref === 'function') {
                return function (path) { return db.ref(path); };
            }
            return null;
        } catch (e) { return null; }
    }

    var SERVER_TIMEOUT_MS = 5000;

    /** RTDB на мёртвой сети не отвечает ни ошибкой, ни данными. Ограничиваем
     *  ожидание: самую свежую базу показываем из того, что есть. */
    function withTimeout(promise, ms, fallback) {
        return new Promise(function (resolve) {
            var settled = false;
            var timer = (typeof setTimeout === 'function') ? setTimeout(function () {
                settled = true;
                resolve(fallback);
            }, ms) : null;
            promise.then(function (value) {
                if (settled) return;
                settled = true;
                if (timer) clearTimeout(timer);
                resolve(value);
            }, function () {
                if (settled) return;
                settled = true;
                if (timer) clearTimeout(timer);
                resolve(fallback);
            });
        });
    }

    /** Свежак из Realtime Database; у Пестово — с запасом на старый путь clubBase. */
    function readServer(key) {
        var ref = dbRef();
        if (!ref) return Promise.resolve(null);
        return ref(CLUBS_PATH + '/' + key).once('value').then(function (sn) {
            var v = sn && typeof sn.val === 'function' ? sn.val() : null;
            if (v) return normalizeServer(key, v);
            if (key !== MAIN_KEY) return null;
            return ref(LEGACY_PATH).once('value').then(function (sn2) {
                var v2 = sn2 && typeof sn2.val === 'function' ? sn2.val() : null;
                return v2 ? normalizeServer(key, v2) : null;
            });
        }).catch(function () { return null; });
    }

    /** Список клубов, зарегистрированных на сервере (createdAt и прочие). */
    function readClubsIndex() {
        var ref = dbRef();
        if (!ref) return Promise.resolve({});
        return ref(CLUBS_PATH).once('value').then(function (sn) {
            var v = sn && typeof sn.val === 'function' ? sn.val() : null;
            var out = {};
            if (v) {
                Object.keys(v).forEach(function (key) {
                    var item = v[key] || {};
                    out[key] = {
                        key: key,
                        club: item.club || key,
                        file: item.file || ('js/clubs/' + key + '.js'),
                        createdAt: item.createdAt || 0,
                        base: Array.isArray(item.players) && item.players.length
                            ? { updatedAt: item.updatedAt || 0, players: item.players.length }
                            : null
                    };
                });
            }
            return out;
        }).catch(function () { return {}; });
    }

    /**
     * Привести PestovoAgrRegistries[key] в актуальное состояние:
     * файл (если загружен) сверяем с сервером и оставляем самую свежую базу.
     * Возвращает { entry, source }: entry может быть null (базы ещё нет).
     */
    function sync(key) {
        var map = root.PestovoAgrRegistries || {};
        var fileEntry = map[key] || null;
        if (!fileEntry && key === MAIN_KEY && root.PestovoAgrRegistry) {
            // Страницы, подключённые до мультиклубной схемы, держат только
            // исторический глобал — он и есть база основного клуба.
            fileEntry = root.PestovoAgrRegistry;
        }
        if (fileEntry) fileEntry = Object.assign({ source: 'file' }, fileEntry);
        return withTimeout(readServer(key), SERVER_TIMEOUT_MS, null).then(function (serverEntry) {
            var chosen = pickFreshest(fileEntry, serverEntry);
            var source = '';
            if (chosen) {
                source = chosen === serverEntry ? 'rtdb' : 'file';
                chosen = Object.assign({}, chosen, { source: source });
                root.PestovoAgrRegistries = root.PestovoAgrRegistries || {};
                root.PestovoAgrRegistries[key] = chosen;
                if (key === MAIN_KEY) root.PestovoAgrRegistry = chosen;
            }
            return { entry: chosen, source: source };
        });
    }

    /** Загрузка файла базы клуба через <script>; false — файла нет/не загрузился. */
    function loadFile(file) {
        return new Promise(function (resolve) {
            if (!file) { resolve(false); return; }
            var doc = root.document;
            // В урезанных окружениях (песочницы тестов) DOM может не уметь
            // вставлять <script>: не падаем, а честно говорим «файл не загружен».
            if (!doc || typeof doc.createElement !== 'function' || !(doc.head || doc.body)) {
                resolve(false);
                return;
            }
            var script = doc.createElement('script');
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
            (doc.head || doc.body).appendChild(script);
        });
    }

    root.ClubBaseStore = {
        MAIN_KEY: MAIN_KEY,
        entryTime: entryTime,
        newestHcpOf: newestHcpOf,
        normalizeServer: normalizeServer,
        pickFreshest: pickFreshest,
        readServer: readServer,
        readClubsIndex: readClubsIndex,
        sync: sync,
        loadFile: loadFile
    };
})(typeof window !== 'undefined' ? window : this);
