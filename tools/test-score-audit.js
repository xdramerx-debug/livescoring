'use strict';
const assert = require('assert');
const create = require('../functions/score-audit');
const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));
const state = {
    users: { u1: { name: 'Иванов Иван', role: 'player' }, adm: { name: 'Судья', role: 'admin' } },
    rounds: {
        r1: { status: 'active', players: { u1: { name: 'Иванов Иван', scores: {}, markedBy: 'u2' }, u2: { name: 'Петров Пётр', scores: {} } }, markerAssignments: { u2: { targetId: 'u1' } } },
        // Одиночный раунд единой системы (v1.126.0): маркера нет.
        r_solo: { mode: 'solo', status: 'active', players: { u1: { name: 'Иванов Иван', scores: {} } }, markerAssignments: {} }
    },
    tournaments: { tn1: { registeredPlayers: { u1: { name: 'Иванов Иван' } }, days: { d1: { date: '2026-09-23' } } } }
};
function get(key) { return key.split('/').filter(Boolean).reduce((o, p) => o && o[p], state); }
function set(key, value) {
    const parts = key.split('/').filter(Boolean);
    if (!parts.length) throw new Error('root set forbidden');
    const last = parts.pop();
    let curr = state;
    parts.forEach(p => { curr[p] = curr[p] || {}; curr = curr[p]; });
    if (value == null) delete curr[last]; else curr[last] = clone(value);
}
// Заглушка ссылки: кроме once/set/update поддерживает orderByKey().startAfter()
// .limitToFirst().get() — на ней же работает постраничный обход из
// functions/paging.js, который инжектится в createScoreAudit.
function ref(key) {
    key = key || '';
    const snap = () => ({ val: () => clone(get(key)), exists: () => get(key) != null });
    function query(opts) {
        const state = Object.assign({ after: null, limit: Infinity }, opts);
        const q = {
            orderByKey: () => q,
            startAfter: value => { state.after = value; return q; },
            limitToFirst: n => { state.limit = n; return q; },
            get: async () => {
                const value = get(key) || {};
                const keys = Object.keys(value)
                    .filter(k => state.after === null || k > state.after)
                    .sort()
                    .slice(0, state.limit);
                const out = {};
                keys.forEach(k => { out[k] = clone(value[k]); });
                return { val: () => out };
            }
        };
        return q;
    }
    return {
        child: child => ref(key + '/' + child),
        once: async () => snap(),
        get: async () => snap(),
        set: async value => set(key, value),
        remove: async () => set(key, null),
        update: async paths => { for (const [p, v] of Object.entries(paths)) set(p, v); },
        orderByKey: () => query(),
        transaction: async callback => {
            const val = callback(clone(get(key)));
            if (val === undefined) return { committed: false };
            set(key, val);
            return { committed: true };
        }
    };
}
class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
const functions = {
    https: { onCall: f => f, HttpsError },
    database: { ref: () => ({ onCreate: f => f, onWrite: f => f }) },
    pubsub: { schedule: () => ({ timeZone: () => ({ onRun: f => f }) }) }
};
const { createChildPager } = require('../functions/paging');
const api = create(functions, {}, { ref }, createChildPager({ ref }));
const now = Date.now();
const call = (id, operations, uid, acting, qrAccess) => api.scoreWrite({ roundId: 'r1', requestId: id,
    queuedAt: now, actorPlayerId: acting, operations, qrAccess: !!qrAccess }, { auth: uid ? { uid } : null });
(async () => {
    const one = [{kind:'score',playerId:'u1',hole:1,score:4}];
    const two = [{kind:'score',playerId:'u1',hole:1,score:5}];
    assert.strictEqual((await call('first_request_1234567890', one, 'u1', 'u1')).ok, true);
    const day = new Date().toISOString().slice(0, 10);
    let log = state.scoreAudit[day];
    assert.strictEqual(log.first_request_1234567890_0.oldScore, null);
    assert.strictEqual(log.first_request_1234567890_0.newScore, 4);
    assert.strictEqual(log.first_request_1234567890_0.actorUid, 'u1');
    assert.strictEqual(state.rounds.r1.players.u1.scores[1], 4);
    assert.strictEqual((await call('first_request_1234567890', one, 'u1', 'u1')).duplicate, true);
    assert.strictEqual(Object.keys(log).length, 1);
    await call('second_request_1234567890', two, 'u1', 'u1');
    assert.strictEqual(log.second_request_1234567890_0.oldScore, 4);
    assert.strictEqual(log.second_request_1234567890_0.action, 'corrected');
    await assert.rejects(call('wrong_player_1234567890', [{kind:'score',playerId:'u2',hole:1,score:4}], 'u1', 'u1'), e => e.code === 'permission-denied');
    await assert.rejects(call('invalid_score_1234567890', [{kind:'score',playerId:'u1',hole:19,score:4}], 'u1', 'u1'), e => e.code === 'invalid-argument');
    await call('qr_player_request_1234567890', [{kind:'score',playerId:'u2',hole:2,score:4}], null, 'u2');
    assert.strictEqual(log.qr_player_request_1234567890_0.actorType, 'qr');
    assert.strictEqual(log.qr_player_request_1234567890_0.actorUid, null);
    await call('qr_other_account_1234567890', [{kind:'score',playerId:'u2',hole:3,score:5}], 'u1', 'u2', true);
    assert.strictEqual(log.qr_other_account_1234567890_0.actorType, 'qr');
    assert.strictEqual(log.qr_other_account_1234567890_0.actorUid, null);
    assert.strictEqual(state.rounds.r1.players.u2.scores[3], 5);

    // Кириллические ID гостей (формат guest_имя_фамилия) валидируются корректно
    state.rounds.r1.players['guest_иван_иванов'] = { name: 'Иван Иванов', scores: {} };
    await call('cyrillic_guest_1234567890', [{kind:'score',playerId:'guest_иван_иванов',hole:1,score:4}], null, 'guest_иван_иванов');
    assert.strictEqual(state.rounds.r1.players['guest_иван_иванов'].scores[1], 4);
    await call('marker_request_1234567890', [{kind:'marker',playerId:'u1',hole:1,score:5}], 'u2', 'u2');
    assert.strictEqual(state.rounds.r1.players.u1.verified[1], true);
    assert.strictEqual(log.marker_request_1234567890_0.markerId, 'u2');
    assert.strictEqual(state.markers.r1.u1[1], 5);
    delete state.rounds.r1.players.u1.scores;
    await call('marker_first_1234567890', [{kind:'marker',playerId:'u1',hole:2,score:4}], 'u2', 'u2');
    assert.strictEqual(state.rounds.r1.players.u1.verified[2], 'pending');
    await call('marker_clear_1234567890', [{kind:'marker',playerId:'u1',hole:2,score:null}], 'adm', 'u2');
    assert.strictEqual(state.rounds.r1.players.u1.markerSubmitted.u2[2], undefined);
    await call('marker_first_1234567890', [{kind:'marker',playerId:'u1',hole:2,score:4}], 'u2', 'u2');
    assert.strictEqual(state.markers.r1.u1[2], undefined, 'повтор прежнего запроса не восстанавливает снятый счёт');
    state.rounds.r1.players.u1.scores = {1:5};
    await assert.rejects(call('no_admin_clear_1234567890', [{kind:'score',playerId:'u1',hole:1,score:null}], 'u1', 'u1'), e => e.code === 'permission-denied');
    await call('admin_clear_1234567890', [{kind:'score',playerId:'u1',hole:1,score:null}], 'adm', null);
    assert.strictEqual(log.admin_clear_1234567890_0.action, 'cleared');
    assert.strictEqual(log.admin_clear_1234567890_0.actorLabel, 'Судья');
    const studio = {tournamentId:'tn1',dayId:'d1',playerId:'u1',hole:1,score:4,requestId:'studio_request_1234567890',queuedAt:now};
    await api.studioScoreWrite(studio, {auth:{uid:'adm'}});
    assert.strictEqual(log.studio_request_1234567890_0.kind, 'studio');
    assert.strictEqual(state.tournaments.tn1.scores.d1.u1[1], 4);
    await assert.rejects(api.studioScoreWrite({...studio,requestId:'studio_no_admin_1234567890'}, {auth:{uid:'u1'}}), e => e.code === 'permission-denied');
    assert.strictEqual((await api.studioScoreWrite(studio, {auth:{uid:'adm'}})).duplicate, true);
    // Direct writes are reported separately, without claiming their author was verified.
    await api.onDirectPlayerScore({before:{val:()=>5},after:{val:()=>6}},
        {authType:'USER',auth:{uid:'u1'},eventId:'legacy-event',params:{roundId:'r1',playerId:'u1',hole:'1'}});
    const legacyEvent = Object.values(state.scoreAudit[day]).find(e => e.action === 'legacy_direct_write');
    assert.strictEqual(legacyEvent.actorType, 'unverified-direct');
    assert.strictEqual(legacyEvent.oldScore, 5);
    assert.strictEqual(legacyEvent.newScore, 6);
    // Одиночный раунд: введённый счёт финальный — verified=true сразу,
    // без ожидания маркера (иначе лента лунок навсегда оставалась «серой»).
    await api.scoreWrite({ roundId: 'r_solo', requestId: 'solo_request_1234567890', queuedAt: now,
        actorPlayerId: 'u1', operations: [{kind:'score',playerId:'u1',hole:1,score:4}] }, { auth: { uid: 'u1' } });
    assert.strictEqual(state.rounds.r_solo.players.u1.scores[1], 4);
    assert.strictEqual(state.rounds.r_solo.players.u1.verified[1], true,
        'одиночный раунд: счёт подтверждён сразу (маркера нет)');
    assert.strictEqual(state.rounds.r1.players.u1.verified[1], 'pending',
        'групповой раунд: пока маркер не ввёл счёт — pending');
    // ── Завершение карточки участником (roundFinishCard) ─────────────────
    // Раунд из двух игроков: первая карточка закрывается частично, вторая
    // закрывает раунд целиком. Проверяем и права, и идемпотентность.
    state.rounds.r_fin = { status: 'active', players: { u1: { name: 'Иванов Иван' }, guest_пётр: { name: 'Пётр Гость' } } };
    const fin = (playerId, uid, qr) => api.roundFinishCard({ roundId: 'r_fin', playerId, qrAccess: !!qr },
        { auth: uid ? { uid } : null });
    await assert.rejects(fin('guest_пётр', 'u1'), e => e.code === 'permission-denied',
        'чужую карточку нельзя закрыть со своего аккаунта без QR-доступа');
    await assert.rejects(fin('u1', 'u3'), e => e.code === 'permission-denied',
        'посторонний аккаунт не закрывает чужую карточку');
    const first = await fin('u1', 'u1');
    assert.strictEqual(first.ok, true);
    assert.strictEqual(first.status, 'active', 'пока сдали не все — раунд остаётся активным');
    assert.strictEqual(state.rounds.r_fin.partialFinish, true, 'частичное завершение помечено');
    assert.strictEqual(first.finished, 1);
    await assert.rejects(api.scoreWrite({ roundId: 'r_fin', requestId: 'finished_card_12345678', queuedAt: now,
        actorPlayerId: 'u1', operations: one }, { auth: { uid: 'u1' } }), e => e.code === 'permission-denied',
        'сданная карточка закрыта, даже когда остальные продолжают раунд');
    const again = await fin('u1', 'u1');
    assert.strictEqual(again.duplicate, true, 'повторное завершение своей карточки идемпотентно');
    assert.strictEqual(state.rounds.r_fin.completedBy, undefined, 'автора завершения пишем только при полном закрытии');
    const last = await fin('guest_пётр', null, true);
    assert.strictEqual(last.ok, true);
    assert.strictEqual(last.status, 'completed', 'гостевая карточка закрывает раунд, когда сдали все');
    assert.strictEqual(last.finished, 2);
    assert.strictEqual(state.rounds.r_fin.partialFinish, false);
    assert.strictEqual(state.rounds.r_fin.completedByName, 'Пётр Гость', 'completedByName — имя завершившего');
    assert.strictEqual(state.rounds.r_fin.autoCompleted, false, 'ручное завершение не выдаёт себя за автозакрытие');
    await assert.rejects(api.roundFinishCard({ roundId: 'r_fin', playerId: '' }, { auth: { uid: 'u1' } }),
        e => e.code === 'invalid-argument');
    await assert.rejects(api.roundFinishCard({ roundId: 'r_fin', playerId: 'нет_такого' }, { auth: { uid: 'adm' } }),
        e => e.code === 'not-found', 'несуществующую карточку не закрыть даже админу');
    const cutoffMs = Date.now() - 30 * 86400000;
    const cutoffDay = new Date(cutoffMs).toISOString().slice(0, 10);
    state.scoreAudit[cutoffDay] = state.scoreAudit[cutoffDay] || {};
    state.scoreAudit[cutoffDay].expired = {id:'expired',at:cutoffMs-1000,roundId:'r1'};
    state.scoreAudit[cutoffDay].fresh = {id:'fresh',at:cutoffMs+1000,roundId:'r1'};
    await api.purgeScoreAudit();
    assert.strictEqual(get('scoreAudit/'+cutoffDay+'/expired'), undefined);
    assert(get('scoreAudit/'+cutoffDay+'/fresh'), 'newer events on boundary day must survive');
    const rules = require('../database.rules.json').rules;
    const admin = "root.child('users').child(auth.uid).child('admin').val() === true || root.child('users').child(auth.uid).child('role').val() === 'admin'";
    const master = "auth.uid === 'tournament-master' && auth.token.tournamentMaster === true && auth.token.tournamentMasterUntil > now";
    assert.strictEqual(rules.scoreAudit['.write'], `((${admin}) || (${master})) && !newData.exists()`,
        'журнал нельзя менять с клиента, только удалить целиком при административной очистке');
    assert.match(rules.scoreAudit['.read'], /tournamentMasterUntil > now/);
    console.log('Score audit: authenticated/QR/marker/admin/idempotency/studio tests passed');
})().catch(e => { console.error(e); process.exitCode = 1; });
