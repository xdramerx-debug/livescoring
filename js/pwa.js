if('serviceWorker' in navigator){
    window.addEventListener('load',function(){
        navigator.serviceWorker.register('sw.js').then(function(reg){
            console.log('[PWA] SW registered');
            initBackgroundAlertListener();
            // Периодически проверяем наличие новой версии (для долго открытых вкладок)
            setInterval(function(){ reg.update().catch(function(){}); }, 30*60*1000);
        }).catch(function(err){console.error('[PWA] SW failed',err);});
    });
    navigator.serviceWorker.addEventListener('message',function(event){
        if(event.data&&event.data.type==='SYNC_SCORES')syncOfflineScores();
    });

    // Баннер «Доступна новая версия»: sw.js активирует новую версию сразу
    // (skipWaiting + clients.claim), но загруженная страница продолжает работать
    // на старых ассетах до перезагрузки — предлагаем её явно.
    var pwaHadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', function() {
        if (pwaRefreshing) return;
        if (!pwaHadController) { pwaHadController = true; return; } // первая установка SW — не новая версия
        showUpdateBanner();
    });
}

var pwaRefreshing = false;
function showUpdateBanner() {
    if (document.getElementById('update-banner')) return;
    var b = document.createElement('div');
    b.id = 'update-banner';
    b.className = 'update-banner';
    b.setAttribute('role', 'status');
    var txt = currentLang === 'en' ? '<b>New version available.</b> Reload the page to update.' : '<b>Доступна новая версия.</b> Перезагрузите страницу, чтобы обновиться.';
    var btnTxt = currentLang === 'en' ? 'Reload' : 'Обновить';
    b.innerHTML = '<div class="ub-text">' + txt + '</div><button class="btn btn-g btn-sm" data-act="applyPWAUpdate"><i class="fas fa-rotate-right"></i> ' + btnTxt + '</button>';
    if (document.body) document.body.appendChild(b);
    setTimeout(function(){ b.classList.add('show'); }, 50);
}
function applyPWAUpdate() {
    pwaRefreshing = true;
    window.location.reload();
}
window.applyPWAUpdate = applyPWAUpdate;

var isOnline=navigator.onLine;

function updateOnlineStatus(){
    var wasOnline=isOnline;isOnline=navigator.onLine;
    var langIsEn = (typeof currentLang !== 'undefined' && currentLang === 'en');
    var indicator=null;
    try { indicator=document.getElementById('online-indicator'); } catch(e){ indicator=null; }
    if(!indicator){
        try {
            if (!document.body) return;
            indicator=document.createElement('div');indicator.id='online-indicator';indicator.className='online-indicator';document.body.appendChild(indicator);
        } catch(e){ return; }
    }
    if(isOnline){
        indicator.className='online-indicator online';
        indicator.innerHTML='<i class="fas fa-wifi"></i> ' + (langIsEn ? 'Online' : 'Онлайн');
        if(!wasOnline){try{ if(typeof toast==='function')toast(langIsEn ? '🌐 Connection restored' : '🌐 Соединение восстановлено','success'); }catch (e) { console.warn("[silent]", e); } try{ syncOfflineScores(); }catch (e) { console.warn("[silent]", e); } }
        setTimeout(function(){try{ if(indicator && navigator.onLine)indicator.classList.add('hide'); }catch (e) { console.warn("[silent]", e); }},3000);
    }else{
        indicator.className='online-indicator offline';
        indicator.innerHTML='<i class="fas fa-plug-circle-xmark"></i> ' + (langIsEn ? 'Offline' : 'Оффлайн');
        if(wasOnline) try{ if(typeof toast==='function')toast(langIsEn ? '📡 Connection lost' : '📡 Нет соединения','warn'); }catch (e) { console.warn("[silent]", e); }
    }
}

window.addEventListener('online',updateOnlineStatus);
window.addEventListener('offline',updateOnlineStatus);
window.addEventListener('load',function(){if(!navigator.onLine)updateOnlineStatus();});

var OFFLINE_KEY='pestovo_offline_scores';
var offlineSyncInProgress = false;

function readOfflineScores() {
    try {
        var value = JSON.parse(localStorage.getItem(OFFLINE_KEY) || '[]');
        return Array.isArray(value) ? value : [];
    } catch (error) {
        console.warn('[PWA] Invalid offline queue was reset', error);
        try { localStorage.removeItem(OFFLINE_KEY); } catch (e) { console.warn("[silent]", e); }
        return [];
    }
}
function hasPendingScoreActions() {
    return readOfflineScores().some(function(item) {
        return item.type==='scoreAction' || item.type==='score' || (item.type==='set' &&
            (/^rounds\/[^/]+\/players\/[^/]+\/(scores|markerScores)\//.test(item.path || '') ||
             /^markers\/[^/]+\/[^/]+\/\d+$/.test(item.path || '')));
    });
}

function queueOfflineScoreAction(action) {
    var pending=readOfflineScores();
    pending.push({type:'scoreAction',action:action});
    try { localStorage.setItem(OFFLINE_KEY,JSON.stringify(pending)); }
    catch(e) { console.error('[PWA] Cannot queue score action',e); return false; }
    updateOfflineQueueBadge();
    return true;
}

// Серверные отказы «навсегда» (не сеть): такое действие никогда не пройдёт,
// и, оставаясь в очереди, блокировало бы все последующие. Разница с
// score-write.js transient(): там список ВРЕМЕННЫХ, тут — ПЕРМАНЕНТНЫх кодов.
function permanentScoreError(err) {
    var code = String(err && err.code || '').replace(/^functions\//, '').toLowerCase().replace(/_/g, '-');
    // 'internal'/'unknown' без кода — это НЕ отказ правил, а недоступная
    // серверная функция (CORS, не задеплоена, сеть). Раньше такое считалось
    // постоянным — очередь выбрасывала действие и залипала навсегда:
    // «Queue paused; unsent actions remain on device». Правила базы при этом
    // были ни при чём. Такие ошибки отдаём в transient-ветку — действие
    // останется в очереди и уйдёт при следующей попытке.
    if (!code || code === 'internal' || code === 'unknown') {
        var msg = String(err && err.message || '');
        // Настоящий отказ правил Firebase приходит с текстом permission_denied.
        return /permission[_ ]denied/i.test(msg);
    }
    return ['invalid-argument','permission-denied','failed-precondition','not-found','unimplemented'].indexOf(code) >= 0;
}

// Удаляет действие из очереди (по requestId либо path+timestamp). true — нашли и удалили.
function forgetQueuedItem(item) {
    var queue = readOfflineScores();
    var pos = queue.findIndex(function(row){
        return item.type==='scoreAction' ? row.type==='scoreAction'&&row.action.requestId===item.action.requestId
            : row.type==='set'&&row.path===item.path&&row.timestamp===item.timestamp;
    });
    if(pos>=0){queue.splice(pos,1);localStorage.setItem(OFFLINE_KEY,JSON.stringify(queue));return true;}
    return false;
}

function syncOfflineScores(){
    if(!navigator.onLine||offlineSyncInProgress)return;
    var pending=readOfflineScores();
    if(!pending.length){updateOfflineQueueBadge();return;}
    offlineSyncInProgress=true;
    // Legacy queue items from an older build are migrated to server operations
    // once (including a stable id). Never replay a raw score write from cache.
    pending.forEach(function(item){
        if(item.type==='score') {
            item.type='scoreAction';
            item.action={roundId:item.roundId,actorPlayerId:item.playerId,qrAccess:true,queuedAt:item.timestamp || Date.now(),
                requestId:'legacy_'+String(item.timestamp)+'_'+Math.random().toString(36).slice(2,14),
                operations:[{kind:'score',playerId:item.playerId,hole:Number(item.hole),score:item.score}]};
        } else if(item.type==='set'&&item.path) {
            var m=/^rounds\/([^/]+)\/players\/([^/]+)\/(scores|markerScores)\/([^/]+)(?:\/(\d+))?$/.exec(item.path);
            var legacyMarker=/^markers\/([^/]+)\/([^/]+)\/(\d+)$/.exec(item.path);
            if(legacyMarker){
                item.type='scoreAction';
                item.action={roundId:legacyMarker[1],actorPlayerId:null,qrAccess:true,legacyMarker:true,queuedAt:item.timestamp || Date.now(),
                    requestId:'legacy_marker_'+String(item.timestamp || Date.now())+'_'+Math.random().toString(36).slice(2,14),
                    operations:[{kind:'marker',playerId:legacyMarker[2],hole:Number(legacyMarker[3]),score:item.value}]};
            } else if(m){
                item.type='scoreAction';
                item.action={roundId:m[1],actorPlayerId:m[3]==='markerScores'?m[4]:m[2],qrAccess:true,queuedAt:item.timestamp || Date.now(),
                    requestId:'legacy_'+String(item.timestamp || Date.now())+'_'+Math.random().toString(36).slice(2,14),
                    operations:[{kind:m[3]==='scores'?'score':'marker',playerId:m[2],
                        markerId:m[3]==='markerScores'?m[4]:undefined,hole:Number(m[3]==='scores'?m[4]:m[5]),score:item.value}]};
            }
        }
    });
    try{localStorage.setItem(OFFLINE_KEY,JSON.stringify(pending));}catch(e){console.warn('[PWA] Cannot migrate queue',e);offlineSyncInProgress=false;return;}
    var done=0, rejected=0;
    // Sequential replay preserves multiple corrections of the SAME hole.
    pending.reduce(function(chain,item){
        return chain.then(function(){
            var write;
            if(item.type==='scoreAction') {
                if(typeof pestovoScoreSend!=='function') throw new Error('Score server unavailable');
                var expected=item.action.authUid;
                var actual=(typeof currentUser!=='undefined'&&currentUser&&currentUser.uid)||null;
                // null/undefined = гостевое или легаси-действие без
                // привязки к аккаунту — его не блокируем ложной ошибкой
                // «original account»; несовпадение реальных uid режем.
                if(!item.action.qrAccess && expected != null && expected!==actual) throw new Error('Sign in with the original account to sync this score');
                if(item.action.legacyMarker && !item.action.actorPlayerId) {
                    write=db.ref('rounds/'+item.action.roundId+'/players/'+item.action.operations[0].playerId+'/markedBy').once('value').then(function(sn) {
                        var markerId=sn.val();
                        if (!markerId) throw new Error('Marker assignment missing: legacy score remains on device');
                        item.action.actorPlayerId=markerId;
                        var migrated=readOfflineScores();
                        var row=migrated.find(function(r){return r.type==='scoreAction' && r.action.requestId===item.action.requestId;});
                        if(row){row.action.actorPlayerId=markerId;localStorage.setItem(OFFLINE_KEY,JSON.stringify(migrated));}
                        return pestovoScoreSend(item.action);
                    });
                } else write=pestovoScoreSend(item.action);
            } else if(item.type==='set'&&item.path) write=db.ref(item.path).set(item.value);
            else write=Promise.resolve();
            return write.then(function(){
                if(forgetQueuedItem(item))done++;
            }).catch(function(err){
                // Постоянный отказ сервера: выбрасываем действие, чтобы оно не
                // блокировало очередь вечно (раньше один невалидный офлайн-счёт
                // останавливал синхронизацию навсегда, с тостом каждые 60 с).
                if(permanentScoreError(err)){
                    forgetQueuedItem(item);
                    rejected++;
                    console.warn('[PWA] Server rejected queued action, dropped', err&&err.code||err);
                    return;
                }
                throw err;
            });
        });
    },Promise.resolve()).then(function(){
        if(done&&typeof toast==='function')toast((currentLang==='en'?'✅ Confirmed by server: ':'✅ Подтверждено сервером: ')+done,'success');
        if(rejected&&typeof toast==='function')toast((currentLang==='en'?'⚠️ Server rejected and removed: ':'⚠️ Сервер отклонил и удалил: ')+rejected,'warn');
    }).catch(function(err){
        console.warn('[PWA] Queue paused; unsent actions remain on device',err);
        if(typeof toast==='function')toast(currentLang==='en'?'Sync stopped; scores remain on device':'Синхронизация остановлена; счёт остался на устройстве','warn');
    }).then(function(){
        offlineSyncInProgress=false;updateOfflineQueueBadge();
        if(done && readOfflineScores().length && navigator.onLine) setTimeout(syncOfflineScores, 1000);
    });
}

function updateOfflineQueueBadge() {
    var pending;
    try { pending = readOfflineScores(); } catch(e){ pending=[]; }
    var badgeEl = null;
    try { badgeEl = document.getElementById('offline-queue-badge'); } catch (e) { console.warn("[silent]", e); }
    var langIsEn = (typeof currentLang !== 'undefined' && currentLang === 'en');
    if (!pending.length) {
        if (badgeEl) { try{ badgeEl.classList.add('hide'); }catch (e) { console.warn("[silent]", e); } }
        return;
    }
    if (!badgeEl) {
        try {
            if (!document.body) return;
            badgeEl = document.createElement('div');
            badgeEl.id = 'offline-queue-badge';
            badgeEl.className = 'offline-queue-badge';
            badgeEl.style.bottom = 'calc(var(--nav-h, 60px) + 12px)';
            document.body.appendChild(badgeEl);
        } catch(e){ return; }
    }
    var badgeText = langIsEn
        ? pending.length + (pending.length === 1 ? ' score waiting for network' : ' scores waiting for network')
        : pending.length + ' ударов ждут сеть';
    try {
        badgeEl.innerHTML = '<i class="fas fa-cloud-arrow-up"></i> ⏳ ' + badgeText;
        badgeEl.classList.remove('hide');
    } catch (e) { console.warn("[silent]", e); }
}

window.addEventListener('load', function() { updateOfflineQueueBadge(); });

window.addEventListener('load', function() { if(navigator.onLine) setTimeout(syncOfflineScores, 2000); });

setInterval(function(){try{ if(navigator.onLine && typeof db !== 'undefined') syncOfflineScores(); }catch (e) { console.warn("[silent]", e); }},60000);

// ==========================================
// ПУШ-УВЕДОМЛЕНИЯ ВЫЗОВОВ (СУДЬЯ / МАРШАЛ)
// ==========================================
function requestNotificationPermission(callback) {
    if (!('Notification' in window)) {
        if (typeof toast === 'function') toast(currentLang === 'en' ? 'This browser does not support notifications.' : 'Этот браузер не поддерживает уведомления.', 'warn');
        if (typeof callback === 'function') callback(false);
        return;
    }
    Notification.requestPermission().then(function(perm) {
        if (perm === 'granted') {
            if (typeof toast === 'function') toast(currentLang === 'en' ? '🔔 Push notifications enabled!' : '🔔 Пуш-уведомления включены!', 'success');
            markPwaPushEnabled();
            initBackgroundAlertListener();
            // Фоновая VAPID-подписка (пуши при закрытом приложении).
            try { if (typeof pestovoPushSubscribe === 'function') pestovoPushSubscribe(); } catch (e) { console.warn("[silent]", e); }
            if (typeof callback === 'function') callback(true);
        } else {
            if (typeof toast === 'function') toast(currentLang === 'en' ? 'Notifications declined by browser' : 'Уведомления отклонены браузером', 'warn');
            if (typeof callback === 'function') callback(false);
        }
    });
}

// Отметка «PWA-уведомления включены»: в профиле игрока (для адресных
// рассалок админа) и локально (для гостей без аккаунта). (#17)
function markPwaPushEnabled() {
    try { localStorage.setItem('pestovo_push_enabled', '1'); } catch (e) { console.warn("[silent]", e); }
    try {
        if (typeof db !== 'undefined' && db && typeof currentUser !== 'undefined' && currentUser && currentUser.uid) {
            db.ref('users/' + currentUser.uid + '/pushEnabled').set(true).catch(function() {});
        }
    } catch (e) { console.warn("[silent]", e); }
}
window.markPwaPushEnabled = markPwaPushEnabled;

// Если разрешение уже выдано — отметка ставится при каждом запуске приложения
if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('load', function() {
        try {
            if ('Notification' in window && Notification.permission === 'granted') markPwaPushEnabled();
        } catch (e) { console.warn("[silent]", e); }
    });
}

// ============================================================
// ТРОТТЛЕР УВЕДОМЛЕНИЙ (фикс зависания сайта из-за частых
// уведомлений)
// ------------------------------------------------------------
// Во время игры уведомления (вызовы судьи/маршала, анонсы) могут
// приходить шквалом. Без троттлера каждое из них дёргает сервис-
// воркера, создаёт new Notification и вибрирует — «шторм» копился
// на главном потоке и сайт «зависал намертво». Здесь:
//   • дедупликация — одинаковое (title+body) не показывается
//     повторно в течение 15 секунд;
//   • частота — не более одного пуша за 4 секунды, средние
//     складываются в очередь и выходят по одному;
//   • ожидание сервис-воркера ограничено 3 секундами (раньше
//     «зависший» navigator.serviceWorker.ready копил промисы);
//   • tag — повторы заменяют предыдущее уведомление, а не
//     складываются в стопку.
// ============================================================
var pestovoNotifQueue = [];
var pestovoNotifLastShown = 0;
var pestovoNotifLastKey = '';
var pestovoNotifTimer = null;
var pestovoGlobalNotificationsEnabled = true;
var pestovoGlobalNotificationsBound = false;
var pestovoGlobalNotificationsLoaded = false;
function pestovoAreGlobalNotificationsEnabled() { return pestovoGlobalNotificationsEnabled !== false; }
// Снимает с экрана уже показанные уведомления клуба (анонсы и ответы на вызовы).
// Нужно, когда администратор выключил уведомления: «висит» лишнее сверху.
function pestovoDismissClubNotificationToasts() {
    if (typeof document === 'undefined' || !document.querySelectorAll) return;
    document.querySelectorAll('.toast.t-club').forEach(function (el) {
        try {
            if (typeof el._pestovoDismiss === 'function') el._pestovoDismiss(true);
            else if (el.parentNode) el.parentNode.removeChild(el);
        } catch (e) { console.warn('[silent]', e); }
    });
    // Best effort: закрываем и «системные» уведомления, которые уже показал
    // сервис-воркер (в трее/шторке), чтобы после выключения не оставалось
    // ничего «сверху».
    try {
        if (typeof navigator !== 'undefined' && navigator.serviceWorker && navigator.serviceWorker.ready) {
            navigator.serviceWorker.ready.then(function (reg) {
                if (!reg || typeof reg.getNotifications !== 'function') return;
                return reg.getNotifications().then(function (list) {
                    (list || []).forEach(function (n) { try { n.close(); } catch (e) { /* noop */ } });
                });
            }).catch(function () { /* SW может быть недоступен */ });
        }
    } catch (e) { console.warn('[silent]', e); }
}
function pestovoGlobalNotificationsSettingReady() { return pestovoGlobalNotificationsLoaded; }
function pestovoCheckGlobalNotificationsEnabled() {
    if (pestovoGlobalNotificationsLoaded) return Promise.resolve(pestovoAreGlobalNotificationsEnabled());
    if (typeof db === 'undefined' || !db) {
        pestovoGlobalNotificationsLoaded = true;
        return Promise.resolve(true);
    }
    return db.ref('settings/notifications_enabled').once('value').then(function(snapshot) {
        pestovoGlobalNotificationsEnabled = !snapshot || snapshot.val() !== false;
        pestovoGlobalNotificationsLoaded = true;
        return pestovoAreGlobalNotificationsEnabled();
    }).catch(function(error) {
        console.info('[PWA] notification setting check failed; using enabled default:', error && error.code || error);
        pestovoGlobalNotificationsLoaded = true;
        return true;
    });
}
function pestovoBindGlobalNotificationsSetting() {
    if (typeof db === 'undefined' || !db || pestovoGlobalNotificationsBound) return;
    pestovoGlobalNotificationsBound = true;
    bindSettingsValue('settings/notifications_enabled', function(snapshot) {
        pestovoGlobalNotificationsEnabled = !snapshot || snapshot.val() !== false;
        pestovoGlobalNotificationsLoaded = true;
        if (!pestovoGlobalNotificationsEnabled) {
            pestovoNotifQueue.length = 0;
            if (pestovoNotifTimer) clearTimeout(pestovoNotifTimer);
            pestovoNotifTimer = null;
            // Убираем с экрана уведомления клуба, показанные до отключения.
            pestovoDismissClubNotificationToasts();
        }
    }, function(error) {
        console.info('[PWA] notification master setting unavailable:', error && error.code || error);
        pestovoGlobalNotificationsLoaded = true;
        pestovoGlobalNotificationsBound = false;
    });
}
var PESTOVO_NOTIF_INTERVAL_MS = 4000;
var PESTOVO_NOTIF_DEDUP_MS = 15000;

function pestovoNotifKey(title, body) {
    return String(title || '') + '||' + String(body || '');
}

function pestovoShowNotifNow(title, body, targetUrl, extra) {
    if (!pestovoAreGlobalNotificationsEnabled()) return;
    pestovoNotifLastShown = Date.now();
    pestovoNotifLastKey = pestovoNotifKey(title, body);
    if (!('Notification' in window) || Notification.permission !== 'granted') return;

    var options = {
        body: body || '',
        icon: 'img/logo.png',
        badge: 'img/logo.png',
        vibrate: [200, 100, 200],
        tag: (extra && extra.tag) || pestovoNotifKey(title, body).replace(/[^\wа-яА-ЯёЁ -]/g, '').slice(0, 60) || 'pestovo-push',
        data: { url: targetUrl || 'admin.html' }
    };

    if (navigator.serviceWorker && navigator.serviceWorker.ready) {
        // Ограничение ожидания: медленный/умирающий SW не должен
        // копить очередь промисов showNotification.
        Promise.race([
            navigator.serviceWorker.ready,
            new Promise(function(res) { setTimeout(res, 3000); })
        ]).then(function(reg) {
            if (!pestovoAreGlobalNotificationsEnabled()) return;
            if (reg && typeof reg.showNotification === 'function') reg.showNotification(title, options);
        }).catch(function() {
            if (!pestovoAreGlobalNotificationsEnabled()) return;
            try { new Notification(title, options); } catch (e) { console.warn("[silent]", e); }
        });
    } else {
        if (!pestovoAreGlobalNotificationsEnabled()) return;
        try { new Notification(title, options); } catch (e) { console.warn("[silent]", e); }
    }
}

function pestovoNotifFlushTick() {
    pestovoNotifTimer = null;
    var n = pestovoNotifQueue.shift();
    if (n) pestovoShowNotifNow(n.title, n.body, n.url, n.extra);
    if (pestovoNotifQueue.length) pestovoNotifTimer = setTimeout(pestovoNotifFlushTick, 200);
}

function showPushNotification(title, body, targetUrl, extra) {
    if (!pestovoGlobalNotificationsLoaded) {
        pestovoCheckGlobalNotificationsEnabled().then(function (enabled) {
            if (enabled) showPushNotification(title, body, targetUrl, extra);
        });
        return;
    }
    if (!pestovoAreGlobalNotificationsEnabled()) return;
    var key = pestovoNotifKey(title, body);
    // Дедупликация: то же самое только что показывали — пропускаем.
    if (key === pestovoNotifLastKey && Date.now() - pestovoNotifLastShown < PESTOVO_NOTIF_DEDUP_MS) return;

    var now = Date.now();
    if (now - pestovoNotifLastShown < PESTOVO_NOTIF_INTERVAL_MS) {
        // Троттлинг: в очередь, дубли в ней удаляем (оставляем свежий).
        for (var i = pestovoNotifQueue.length - 1; i >= 0; i--) {
            if (pestovoNotifQueue[i].key === key) pestovoNotifQueue.splice(i, 1);
        }
        pestovoNotifQueue.push({ title: title, body: body, url: targetUrl, key: key, extra: extra });
        if (pestovoNotifQueue.length > 3) pestovoNotifQueue.shift();
        if (!pestovoNotifTimer) {
            pestovoNotifTimer = setTimeout(pestovoNotifFlushTick,
                PESTOVO_NOTIF_INTERVAL_MS - (now - pestovoNotifLastShown));
        }
        return;
    }
    pestovoShowNotifNow(title, body, targetUrl, extra);
}

var globalAlertsKnown = {};
var bgAlertsListenerAttached = false;

function initBackgroundAlertListener() {
    if (!('Notification' in window) || Notification.permission !== 'granted' || typeof db === 'undefined' || bgAlertsListenerAttached) return;
    bgAlertsListenerAttached = true;

    // Слушаем ветку alerts ЦЕЛИКОМ (запрос orderByChild('status') без
    // индекса в правилах Firebase молча возвращал пусто) и фильтруем
    // «активные» на клиенте — как в админ-панели.
    // ВАЖНО: вызовы судьи/маршала интересуют только АДМИНОВ (фоновая
    // Cloud Function пушит лишь подпискам isAdmin) — игрокам такие пуши
    // шквалом спамить нельзя: это был основной источник «частых
    // уведомлений», из-за которых сайт «зависал намертво».
    db.ref('alerts').on('value', function(sn) {
        var all = sn.val() || {};
        var alerts = {};
        Object.keys(all).forEach(function(k) {
            var a = all[k] || {};
            if (String(a.status || 'active') === 'active') alerts[k] = a;
        });
        if (!Object.keys(alerts).length) return;
        var isAdmin = (typeof pestovoIsAdminViewer === 'function' && pestovoIsAdminViewer());
        var isFirstRun = Object.keys(globalAlertsKnown).length === 0;

        Object.entries(alerts).forEach(function(e) {
            var id = e[0], a = e[1];
            if (!globalAlertsKnown[id]) {
                globalAlertsKnown[id] = true;
                if (isAdmin && !isFirstRun) {
                    var title = a.type === 'referee' ? (currentLang === 'en' ? '🚨 REFEREE CALL!' : '🚨 ВЫЗОВ СУДЬИ!') : (currentLang === 'en' ? '🚨 MARSHAL CALL!' : '🚨 ВЫЗОВ МАРШАЛА!');
                    var body = (currentLang === 'en' ? 'Hole #' : 'Лунка №') + a.hole + ' | ' + (currentLang === 'en' ? 'Player: ' : 'Игрок: ') + (a.playerName || 'Player') + (typeof fmtTime === 'function' ? ' (' + fmtTime(a.time) + ')' : '');
                    showPushNotification(title, body, 'admin.html', { tag: 'alert-' + id });
                }
            }
        });

        // Подборка памяти: закрытые/удалённые вызовы в «известных» не нужны.
        if (Object.keys(globalAlertsKnown).length > 100) {
            var present = {};
            Object.keys(all).forEach(function(k) { present[k] = true; });
            Object.keys(globalAlertsKnown).forEach(function(k) { if (!present[k]) delete globalAlertsKnown[k]; });
        }
    }, function(err) {
        // Не-админам чтение alerts запрещено правилами — это штатно: молча
        // снимаем слушатель, чтобы не сыпать permission_denied в консоль.
        console.info('[PWA] alerts listener stopped:', err && err.code || err);
        bgAlertsListenerAttached = false;
    });
}

var globalBroadcastsKnown = {};
var bgBroadcastListenerAttached = false;
// Первый СНИМОК базы (а не первая непустая пачка): игрок, открывший сайт до
// первого анонса клуба, иначе не получал бы ни одного пуша в этой сессии.
var bgBroadcastsFirstSeen = false;

function initBackgroundBroadcastListener() {
    if (typeof db === 'undefined' || bgBroadcastListenerAttached) return;
    bgBroadcastListenerAttached = true;

    db.ref('broadcasts').on('value', function(sn) {
        var broadcasts = sn.val() || {};
        var isFirstRun = !bgBroadcastsFirstSeen;
        bgBroadcastsFirstSeen = true;

        Object.entries(broadcasts).forEach(function(e) {
            var id = e[0], b = e[1];
            if (!globalBroadcastsKnown[id]) {
                globalBroadcastsKnown[id] = true;
                // Адресный анонс («турниру», «стартовому протоколу») показываем
                // только адресатам: снимок uid лежит прямо в записи broadcasts.
                if (typeof pestovoBroadcastMatches === 'function' &&
                    !pestovoBroadcastMatches(b, pestovoBroadcastViewerCtx())) return;
                if (!isFirstRun) {
                    var notifyBroadcast = function (globalEnabled) {
                        if (globalEnabled === false) return;
                        var title = b.title || (currentLang === 'en' ? '📢 Pestovo Announcement' : '📢 Анонс Пестово');
                        var body = b.body || '';
                        var targetUrl = b.link || 'tournaments.html';

                        // Пуш — через троттлер showPushNotification: даже если
                        // админ шлёт анонсы подряд, страница не «захлёбывается».
                        if (typeof showPushNotification === 'function') {
                            showPushNotification(title, body, targetUrl, { tag: 'broadcast-' + id });
                        }
                        if (typeof toast === 'function') {
                            // t-club: такие уведомления снимаются с экрана сразу,
                            // как только уведомления выключили (см. ниже).
                            toast('📢 <b>' + escapeHtml(title) + '</b><br>' + escapeHtml(body), 'info', { clubNotification: true, duration: 6000, html: true });
                        }
                        if (typeof vib === 'function') vib([150, 50, 150]);
                    };
                    pestovoCheckGlobalNotificationsEnabled().then(notifyBroadcast).catch(function (error) {
                        console.warn('[global notifications]', error);
                    });
                }
            }
        });

        // Подборка памяти: удалённые анонсы в «известных» не нужны.
        if (Object.keys(globalBroadcastsKnown).length > 100) {
            var present = {};
            Object.keys(broadcasts).forEach(function(k) { present[k] = true; });
            Object.keys(globalBroadcastsKnown).forEach(function(k) { if (!present[k]) delete globalBroadcastsKnown[k]; });
        }
    });
}

window.addEventListener('load', function() {
    pestovoBindGlobalNotificationsSetting();
    initBackgroundBroadcastListener();
});

// ============================================================
// ФОНОВЫЕ WEB PUSH (работают при ЗАКРЫТОМ PWA)
// VAPID-подписка pushManager; отправка — Cloud Function
// (functions/index.js: onBroadcastCreated / onAlertCreated).
// ============================================================
function pestovoUrlB64ToU8(base64String) {
    var padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    var base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    var raw = atob(base64);
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; ++i) out[i] = raw.charCodeAt(i);
    return out;
}

function pestovoPushKeyForEndpoint(endpoint) {
    var tail = String(endpoint || '').split('/').pop() || String(Date.now());
    return 'sub_' + tail.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120);
}

var pestovoPushBusy = false;
function pestovoPushSubscribe() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return Promise.resolve(null);
    if (!('Notification' in window) || Notification.permission !== 'granted') return Promise.resolve(null);
    if (typeof db === 'undefined' || !db) return Promise.resolve(null);
    if (pestovoPushBusy) return Promise.resolve(null);
    pestovoPushBusy = true;

    return db.ref('settings/vapid_public_key').once('value').then(function(sn) {
        var pub = sn.val();
        if (!pub) throw new Error('no-vapid');
        return navigator.serviceWorker.ready.then(function(reg) {
            return reg.pushManager.getSubscription().then(function(existing) {
                if (existing) {
                    // Подписка с другим VAPID-ключом — пересоздаём.
                    var curKey = existing.options && existing.options.applicationServerKey;
                    if (curKey) {
                        var b64 = btoa(String.fromCharCode.apply(null, new Uint8Array(curKey))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
                        if (b64 === pub) return existing;
                    } else return existing;
                    return existing.unsubscribe().then(function() {
                        return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: pestovoUrlB64ToU8(pub) });
                    });
                }
                return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: pestovoUrlB64ToU8(pub) });
            });
        }).then(function(sub) { return pestovoPushSave(sub); });
    }).catch(function(err) {
        if (err && err.message !== 'no-vapid') console.warn('push subscribe failed', err);
        return null;
    }).then(function(v) { pestovoPushBusy = false; return v; });
}

function pestovoPushSave(sub) {
    if (!sub) return Promise.resolve(null);
    var j = sub.toJSON ? sub.toJSON() : sub;
    var endpoint = j.endpoint;
    var rec = {
        endpoint: endpoint,
        keys: j.keys || {},
        lang: (typeof currentLang !== 'undefined' ? currentLang : 'ru'),
        platform: (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '',
        updatedAt: Date.now()
    };
    var uid = (typeof currentUser !== 'undefined' && currentUser && currentUser.uid) ? currentUser.uid : null;
    if (uid) rec.uid = uid;

    var localKey = null;
    try { localKey = localStorage.getItem('pestovo_push_key'); } catch (e) { console.warn("[silent]", e); }

    function remember(key) {
        try { localStorage.setItem('pestovo_push_key', key); } catch (e) { console.warn("[silent]", e); }
        if (uid) return pestovoPushPatchProfile(key, uid);
        return key;
    }

    // Обычная запись под предсказуемым ключом sub_<хвост endpoint>: хвост
    // уникален для подписки, поэтому повторная подписка перезаписывает ту же
    // запись, а не плодит дубли.
    function writeDirect() {
        var key = localKey || pestovoPushKeyForEndpoint(endpoint);
        var updates = {};
        updates['/push_subscriptions/' + key] = rec;
        return db.ref().update(updates).then(function() { return remember(key); });
    }

    // Дедупликация по endpoint через запрос к /push_subscriptions. Чтение этой
    // ветки разрешено ТОЛЬКО админам (database.rules.json). Для игрока запрос
    // отклонялся правилами, промис падал — и подписка не сохранялась вообще:
    // фоновых пушей у игроков не было ни по анонсам, ни по вызовам. Поэтому
    // отказ чтения — не ошибка, а штатный путь: пишем напрямую.
    return db.ref('push_subscriptions').orderByChild('endpoint').equalTo(endpoint).once('value').then(function(sn) {
        var val = sn.val() || {};
        var keys = Object.keys(val);
        var updates = {};
        var key;
        if (keys.length) {
            key = keys[0];
            var merged = Object.assign({}, val[key], rec);
            // uid не затираем неизвестностью: если запись уже привязана —
            // оставляем, пока вход не даст явный uid.
            if (val[key].uid && !uid) merged.uid = val[key].uid;
            updates['/push_subscriptions/' + key] = merged;
            keys.slice(1).forEach(function(k2) { updates['/push_subscriptions/' + k2] = null; });
        } else {
            key = localKey || pestovoPushKeyForEndpoint(endpoint);
            updates['/push_subscriptions/' + key] = rec;
        }
        return db.ref().update(updates).then(function() { return remember(key); });
    }, function() {
        return writeDirect();
    });
}

// Привязка подписки к вошедшему игроку + флаг админа (для пушей вызовов).
// Признак админа в клубе — ЛИБО role === 'admin', ЛИБО admin === true
// (так же считают hasAdminPanelAccess и серверная wipeAllData). Раньше здесь
// проверялась только роль, поэтому подписка админа с флагом admin: true не
// получала isAdmin и вызовы судьи/маршала уходили в пустой список.
// Профиль users/<uid> читается по правилам не всем: при отказе всё равно
// проставляем uid (без него подписка не попадает и в анонсы), а isAdmin
// оставляем как есть — сервер сверяет админов по профилям сам.
function pestovoPushPatchProfile(key, uid) {
    if (!key || !uid || typeof db === 'undefined' || !db) return Promise.resolve(key);
    var patch = { uid: uid, updatedAt: Date.now() };
    return db.ref('users/' + uid).once('value').then(function(sn) {
        var profile = sn.val() || {};
        patch.isAdmin = !!(profile.admin === true || profile.role === 'admin');
    }).catch(function() {}).then(function() {
        return db.ref('push_subscriptions/' + key).update(patch).catch(function() {});
    }).then(function() { return key; }).catch(function() { return key; });
}

function pestovoPushBindAuth() {
    try {
        var auth = (typeof firebase !== 'undefined' && firebase.auth) ? firebase.auth() : null;
        if (!auth) return;
        auth.onAuthStateChanged(function(user) {
            var key = null;
            try { key = localStorage.getItem('pestovo_push_key'); } catch (e) { console.warn("[silent]", e); }
            if (!('Notification' in window) || Notification.permission !== 'granted') return;
            if (!key) { pestovoPushSubscribe(); return; }
            if (user) pestovoPushPatchProfile(key, user.uid);
        });
    } catch (e) { console.warn("[silent]", e); }
}

window.addEventListener('load', function() {
    try {
        if ('Notification' in window && Notification.permission === 'granted') {
            pestovoPushSubscribe();
        }
        pestovoPushBindAuth();
        // SW мог молча переподписаться (pushsubscriptionchange)
        if (navigator.serviceWorker) {
            navigator.serviceWorker.addEventListener('message', function(ev) {
                if (ev.data && ev.data.type === 'pestovo-push-resubscribed') pestovoPushSubscribe();
            });
        }
    } catch (e) { console.warn("[silent]", e); }
});
window.pestovoPushSubscribe = pestovoPushSubscribe;
