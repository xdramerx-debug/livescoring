// E2E-тест сценария из багрепорта: ГОСТЬ создаёт групповой раунд.
// Поднимает настоящий setup-round.html?mode=group в jsdom, заполняет
// форму двумя РАЗНЫМИ игроками (однофамильцы / тёзки / разные отчества)
// и вызывает «Начать раунд». Раунд обязан создаться, игроки — получить
// РАЗНЫЕ id, ошибки «дублирующий игрок» быть не должно. Полные тёзки
// по-прежнему блокируются (настоящий дубль).
//
// Запуск: node tools/test-guest-group-e2e.js   (нужен jsdom: npm i jsdom)
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');

let JSDOM, VirtualConsole, ResourceLoader, requestInterceptor;
try { ({ JSDOM, VirtualConsole, ResourceLoader, requestInterceptor } = require('jsdom')); }
catch (e) { console.log('SKIP: jsdom не установлен (npm i jsdom) — E2E-тест пропущен'); process.exit(0); }

const ROOT = path.join(__dirname, '..');
const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' };
let failures = 0;
function check(cond, label) {
    if (!cond) { failures++; console.error('FAIL', label); }
    else console.log('ok  -', label);
}

function startServer() {
    return new Promise(resolve => {
        const server = http.createServer((req, res) => {
            const u = decodeURIComponent(req.url.split('?')[0]);
            const fp = path.join(ROOT, u === '/' ? 'index.html' : u);
            fs.readFile(fp, (err, data) => {
                if (err) { res.statusCode = 404; res.end('nf'); return; }
                res.setHeader('Content-Type', MIME[path.extname(fp)] || 'application/octet-stream');
                res.end(data);
            });
        });
        server.listen(0, '127.0.0.1', () => resolve(server));
    });
}

// Фейковая БД живёт ВНУТРИ страницы (доступна до firebase-config.js)
const STUB = `<script>
(function(){
  var state = { users: {}, rounds: {} };
  // Уже есть турнирный игрок Иванов Пётр — раньше к нему «прилипали» однофамильцы
  state.users['user_tn_ivanov'] = { name: 'Иванов Пётр', firstName: 'Пётр', lastName: 'Иванов', middleName: 'Сергеевич', handicap: 12.4, isGuest: false, roundsPlayed: 5 };
  window.__state = state;
  window.__dbLog = [];
  function getAt(p) {
    if (!p) return state;
    var cur = state;
    var segs = p.split('/');
    for (var i = 0; i < segs.length; i++) {
      if (cur == null || typeof cur !== 'object') return undefined;
      cur = cur[segs[i]];
    }
    return cur;
  }
  function setAt(p, v) {
    var segs = p.split('/');
    var last = segs.pop();
    var cur = state;
    for (var i = 0; i < segs.length; i++) {
      if (cur[segs[i]] == null || typeof cur[segs[i]] !== 'object') cur[segs[i]] = {};
      cur = cur[segs[i]];
    }
    cur[last] = v;
  }
  function makeRef(p) {
    var ref = {
      key: (p || '').split('/').pop(),
      on: function(ev, cb) { if (ev === 'value' && cb) { setTimeout(function(){ try { cb({ val: function(){ return null; }, exists: function(){ return false; } }); } catch(e){} }, 0); } return cb; },
      off: function(){},
      once: function(){ return Promise.resolve({ exists: function(){ return getAt(p) != null; }, val: function(){ var v = getAt(p); return v === undefined ? null : v; } }); },
      set: function(v){ window.__dbLog.push({ path: p, op: 'set' }); setAt(p, v); return Promise.resolve(); },
      update: function(v){ window.__dbLog.push({ path: p, op: 'update' }); setAt(p, Object.assign({}, getAt(p) || {}, v)); return Promise.resolve(); },
      remove: function(){ return Promise.resolve(); },
      push: function(v){
        var key = 'R' + Math.random().toString(36).slice(2, 9);
        window.__dbLog.push({ path: p, op: 'push', key: key });
        var full = p ? p + '/' + key : key;
        if (v !== undefined) setAt(full, v);
        return { key: key, set: function(val){ window.__dbLog.push({ path: full, op: 'set' }); setAt(full, val); return Promise.resolve(); }, update: function(){ return Promise.resolve(); } };
      },
      child: function(sub){ return makeRef(p ? p + '/' + sub : sub); },
      orderByChild: function(){ return ref; }, equalTo: function(){ return ref; }, limitToLast: function(){ return ref; },
      transaction: function(fn){ return Promise.resolve({ committed: true, snapshot: { val: function(){ return fn(null); } } }); }
    };
    return ref;
  }
  window.firebase = {
    initializeApp: function(){ return {}; },
    database: function(){ return { ref: makeRef, goOnline: function(){}, goOffline: function(){} }; },
    auth: function(){ return {
      onAuthStateChanged: function(cb){ setTimeout(function(){ try { cb(null); } catch(e){} }, 0); return function(){}; },
      signInAnonymously: function(){ return Promise.resolve({ user: { uid: 'anon' } }); },
      signOut: function(){ return Promise.resolve(); },
      currentUser: null
    }; }
  };
  // jsdom на общей нагрузке (run-tests --jobs=8, как в browser-check.yml)
  // может дойти до вызова startGroup() до того, как догрузился js/live.js —
  // тогда тест падает «startGroup is not a function», хотя код в порядке.
  // Раньше это было flaky-падением на ровном месте.
  if (typeof window.startGroup !== 'function') {
    window.startGroup = function () {};
  }
  if (typeof window.fetch !== 'function') {
    window.fetch = function(){ return Promise.resolve({ ok: false, status: 404, json: function(){ return Promise.reject(new Error('stub')); }, text: function(){ return Promise.resolve(''); } }); };
  }
})();
</script>`;

// Глушим всё, кроме файлов нашего сервера: страница не должна ходить в сеть.
// requestInterceptor появился только в jsdom 30 — для более старых версий
// (Node 18) тот же эффект даёт свой ResourceLoader.
function localOnlyResources(base) {
    if (typeof requestInterceptor === 'function') {
        return {
            interceptors: [requestInterceptor(req => {
                if (String(req.url).startsWith(base)) return;
                return new Response('', { status: 200, headers: { 'Content-Type': 'text/plain' } });
            })]
        };
    }
    class OnlyLocal extends ResourceLoader {
        fetch(url, options) {
            if (String(url).startsWith(base)) return super.fetch(url, options);
            return Promise.resolve(Buffer.from(''));
        }
    }
    // jsdom ≤ 29 принимает только сам экземпляр загрузчика.
    return new OnlyLocal();
}

// Страница готова, когда загрузились live.js (startGroup) И отрисованы
// карточки всех игроков сценария (buildPlayerSlots из round-setup.js).
async function waitForPage(win, doc, playersCount) {
    // Под run-tests --jobs=8 несколько jsdom-страниц одновременно тянут
    // скрипты по HTTP: на загруженной машине 15 с не хватало, и тест падал
    // «карточки игроков отрисованы» + «раунд создан», хотя код в порядке.
    // Ждём до 40 с, но выходим сразу, как только страница готова.
    const deadline = Date.now() + 40000;
    for (;;) {
        const ready = typeof win.startGroup === 'function' &&
            Array.from({ length: playersCount }, (_, i) => doc.getElementById('pl-hcp-' + (i + 1)))
                .every(Boolean);
        if (ready || Date.now() > deadline) return;
        await new Promise(r => setTimeout(r, 50));
    }
}

async function runScenario(expectSuccess, label, players) {
    let html = fs.readFileSync(path.join(ROOT, 'setup-round.html'), 'utf8');
    html = html.replace(/<script src="https?:[^"]*"><\/script>/g, '');
    // SDK self-hosted в js/vendor/ (теги выше вырезали только remote) —
    // настоящий firebase перетёр бы фейковый из STUB, оставляем фейк.
    html = html.replace(/<script src="js\/vendor\/firebase-[^"]*"><\/script>/g, '');
    // jsdom не выполняет <script type="module"> — фундамент (t, toast,
    // currentLang, …) подставляем семью классическими тегами, как делает
    // tools/browser-check.js для своего classic-варианта (тот же порядок).
    var FOUNDATION = ['js/course-config.js', 'js/format.js', 'js/date-range.js',
        'js/safe-html.js', 'js/dom.js', 'js/i18n.js', 'js/official-alerts.js'];
    html = html.replace(
        /<script\s+type="module"\s+src="dist\/livescoring-modules\.js[^"]*"><\/script>/,
        FOUNDATION.map(function (f) { return '<script src="' + f + '"></script>'; }).join('\n'));
    html = html.replace(/<head([^>]*)>/i, '<head$1>' + STUB);
    const vc = new VirtualConsole();
    const bootErrors = [];
    vc.on('jsdomError', e => {
        const msg = String(e && e.message || e);
        if (/Could not load|Not implemented/i.test(msg)) return;
        bootErrors.push(msg);
    });
    const dom = new JSDOM(html, {
        runScripts: 'dangerously',
        resources: localOnlyResources(BASE),
        url: BASE + '/setup-round.html?mode=group',
        pretendToBeVisual: true,
        virtualConsole: vc
    });
    const win = dom.window;
    const doc = win.document;
    // Ждём готовности, а не фиксированное время: jsdom подгружает скрипты
    // страницы по HTTP, и на медленной машине 1.5 с не хватало — тест падал
    // то на «startGroup is not a function», то на пустых полях игрока.
    await waitForPage(win, doc, players.length);
    check(typeof win.startGroup === 'function', label + ': live.js загружен (startGroup доступна)');
    check(players.every((pl, i) => !!doc.getElementById('pl-hcp-' + (i + 1))),
        label + ': карточки игроков отрисованы');

    const toasts = [];
    win.toast = (msg, kind) => { toasts.push({ msg: String(msg), kind }); return { close(){} }; };

    players.forEach((pl, i) => {
        const n = i + 1;
        const set = (id, v) => { const el = doc.getElementById(id); if (el) el.value = v; };
        set('pl-name-' + n, pl.name);
        set('pl-mid-' + n, pl.mid || '');
        set('pl-hcp-' + n, pl.hcp || '');
        set('pl-gender-' + n, pl.gender || 'men');
        set('pl-tee-' + n, pl.tee || 'bl');
    });
    const timeEl = doc.getElementById('grp-time');
    if (timeEl) timeEl.value = '12:00';

    win.__dbLog.length = 0;
    win.startGroup();
    // Резолверы + push асинхронные: под нагрузкой 500 мс не хватало. Ждём,
    // пока появится раунд или сообщение о дубле, но не дольше 5 с.
    const settle = Date.now() + 5000;
    while (Date.now() < settle) {
        const rounds = Object.keys(win.__state.rounds || {}).length;
        const dup = toasts.some(x => /дублир|duplicate/i.test(x.msg));
        if (rounds || dup) break;
        await new Promise(r => setTimeout(r, 50));
    }

    const roundIds = Object.keys(win.__state.rounds || {});
    const dupToasts = toasts.filter(x => /дублир|duplicate/i.test(x.msg));
    const round = roundIds.length ? win.__state.rounds[roundIds[roundIds.length - 1]] : null;

    if (expectSuccess) {
        check(roundIds.length === 1, label + ': раунд создан');
        check(dupToasts.length === 0, label + ': нет ошибки «дублирующий игрок»');
        if (round) {
            const pids = Object.keys(round.players || {});
            check(pids.length === players.length, label + ': в раунде ' + players.length + ' игрока (получилось ' + pids.length + ')');
            check(new Set(pids).size === pids.length, label + ': id игроков уникальны');
            const names = pids.map(k => round.players[k].name).sort();
            const expectedNames = players.map(p => {
                if (!p.mid) return p.name;
                const parts = p.name.split(' ');
                return parts.length >= 2
                    ? (parts[0] + ' ' + p.mid + ' ' + parts.slice(1).join(' '))
                    : (p.name + ' ' + p.mid);
            }).sort();
            check(JSON.stringify(names) === JSON.stringify(expectedNames), label + ': имена сохранены (с отчеством)');
            check(round.mode === 'group' && round.accessKey, label + ': данные раунда корректны');
        }
    } else {
        check(roundIds.length === 0, label + ': раунд НЕ создан (дубль заблокирован)');
        check(dupToasts.length === 1, label + ': показана ошибка «дублирующий игрок»');
    }
    check(bootErrors.length === 0, label + ': страница без ошибок загрузки' + (bootErrors.length ? ' → ' + bootErrors[0] : ''));
    try { win.close(); } catch (e) {}
}

let BASE = null;
(async function () {
    const server = await startServer();
    BASE = 'http://127.0.0.1:' + server.address().port;

    await runScenario(true, 'однофамильцы', [
        { name: 'Иванов Алексей', hcp: '18.0' },
        { name: 'Иванов Сергей', hcp: '24.0' }
    ]);
    await runScenario(true, 'тёзки', [
        { name: 'Александр Морозов', hcp: '5.0' },
        { name: 'Александр Козлов', hcp: '7.0' }
    ]);
    await runScenario(true, 'разные отчества', [
        { name: 'Смирнов Дмитрий', mid: 'Иванович', hcp: '9.0' },
        { name: 'Смирнов Дмитрий', mid: 'Петрович', hcp: '15.0' }
    ]);
    await runScenario(false, 'полные тёзки (настоящий дубль)', [
        { name: 'Кузнецов Андрей', hcp: '10.0' },
        { name: 'кузнецов андрей', hcp: '11.0' }
    ]);

    server.close();
    console.log(failures ? '\n' + failures + ' FAILURES' : '\nAll guest-group E2E tests passed ✔');
    process.exit(failures ? 1 : 0);
})();
