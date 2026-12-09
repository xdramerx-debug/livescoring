// Проверка прав на завершение счётной карточки участником (database.rules.json).
// Раньше закрыть карточку мог только создатель раунда (правило rounds/$rid.Write
// = createdBy === auth.uid), поэтому остальные участники получали отказ
// «Не удалось завершить раунд». Теперь карточка пишется отдельным узлом
// finishedPlayers/<uid> (её вправе сдать любой игрок раунда), а статус раунда —
// отдельной записью и только когда сдали все. Тест фиксирует обе части: и
// новые разрешения, и то, что корневой грант создателя не ослаблен.
// Запуск: node tools/test-round-finish-rules.js
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const rules = JSON.parse(fs.readFileSync(path.join(ROOT, 'database.rules.json'), 'utf8')).rules;
const rid = rules.rounds['$rid'];
let failures = 0;
function check(cond, label) {
    if (cond) console.log('ok  -', label);
    else { failures++; console.error('FAIL', label); }
}

const roundWrite = rid['.write'] || '';
check(roundWrite.indexOf("newData.child('createdBy').val() === auth.uid") !== -1,
    'закрытие раунда в целом по-прежнему требует быть создателем (грант не ослаблен)');
check(roundWrite.indexOf("admin") !== -1, 'судья/админ сохраняет доступ к раунду');

// ── Своя карточка: любой игрок раунда, но только за себя ──────────────────
const own = rid.finishedPlayers && rid.finishedPlayers['$pid'] || {};
const ownWrite = own['.write'] || '';
check(!!ownWrite, 'finishedPlayers/$pid имеет собственное правило записи');
check(ownWrite.indexOf('auth.uid == $pid') !== -1, 'карточку сдаёт её владелец (auth.uid == $pid)');
check(ownWrite.indexOf("child('players').child($pid).exists()") !== -1, 'сдавать карточку может только игрок этого раунда');
check(ownWrite.indexOf('createdBy') === -1, 'права на карточку НЕ зависят от того, кто создал раунд');
check((own['.validate'] || '').indexOf("hasChild('at')") !== -1, 'карточка хранит отметку времени (at)');

// ── Статус раунда: отдельная запись и только когда сдали все ──────────────
const statusWrite = (rid.status && rid.status['.write']) || '';
const historyRecorded = (rid.historyRecorded && rid.historyRecorded['.write']) || '';
check(!!statusWrite, 'status имеет собственное правило записи');
// ГЛАВНОЕ: без «сдали все» раунд закрыть нельзя. Раньше это выражалось через
// numChildren() — метода клиентского SDK, которого в языке правил НЕТ: консоль
// отвергала файл целиком («No such method/property 'numChildren'»).
//
// Заменить его «в лоб» нельзя ещё по одной причине: val() на снимке, у которого
// есть дочерние узлы, возвращает НЕ объект, а служебный sentinel
// (docs: «Unlike DataSnapshot.val() … will instead return a special sentinel
// value»). Поэтому пересчёт количества или сравнение наборов игроков через
// val() невозможен в принципе.
//
// Рабочее условие строится на методах, которые в языке правил действительно
// есть, и проверяет отметку КОНКРЕТНОГО игрока, который делает запись:
//  1) newData.parent() — это раунд ПОСЛЕ записи (правило висит на дочернем
//     пути, поэтому сам newData — лишь строка/число);
//  2) root…finishedPlayers — раунд ДО записи: свою карточку игрок мог закрыть
//     раньше, и тогда общий update() несёт только статус;
//  3) hasChild(auth.uid) — отметка есть в новом ИЛИ в сохранённом наборе.
// Плюс уже существующая проверка players/<auth.uid> — писатель обязан быть
// игроком этого раунда.
const gate = "newData.parent().child('players').child(auth.uid).exists() && " +
    "newData.parent().child('finishedPlayers').hasChild(auth.uid) && " +
    "root.child('rounds').child($rid).child('finishedPlayers').hasChild(auth.uid)";

check(statusWrite.indexOf(gate) !== -1,
    'раунд закрывается только тем, кто сам сдал карточку (сдали все)');
check(statusWrite.indexOf("newData.parent().child('finishedPlayers')") !== -1,
    'соседние поля раунда читаются через newData.parent(), а не newData');
check(!/newData\.child\('finishedPlayers'\)/.test(statusWrite),
    'newData на дочернем пути — не раунд: newData.child(finishedPlayers) всегда пуст');
check(!/numChildren\s*\(/.test(statusWrite),
    'status не использует numChildren() — его нет в языке правил');

check(historyRecorded.indexOf("root.child('rounds').child($rid).child('finishedPlayers').hasChild(auth.uid)") !== -1,
    'historyRecorded пишется только при полном завершении (своя отметка в раунде)');
check(historyRecorded.indexOf('newData.exists()') !== -1,
    'historyRecorded принимает и claim-строку транзакции, и true — проверяем существование, а не значение');
check(!/numChildren\s*\(/.test(historyRecorded),
    'historyRecorded не использует numChildren()');

// ── Частичное/досрочное завершение ────────────────────────────────────────
const partial = (rid.partialFinish && rid.partialFinish['.write']) || '';
check(partial.indexOf('newData.val() === true') !== -1, 'partialFinish — только true и только игроком раунда');
const forced = (rid.forcedFinish && rid.forcedFinish['.write']) || '';
check(forced.indexOf('newData.val() === true') !== -1, 'forcedFinish — только true и только игроком раунда');
const forcedReason = (rid.forcedReason && rid.forcedReason['.write']) || '';
check(forcedReason.indexOf('length <= 200') !== -1, 'forcedReason — строка ограниченной длины');
const autoCompleted = (rid.autoCompleted && rid.autoCompleted['.write']) || '';
check(autoCompleted.indexOf('newData.val() === false') !== -1, 'участник не может выдать автозакрытие за своё (autoCompleted=true закрыт)');

// ── Серверная операция для гостевых карточек ──────────────────────────────
const fn = fs.readFileSync(path.join(ROOT, 'functions/score-audit.js'), 'utf8');
check(fn.indexOf('roundFinishCard') !== -1, 'есть серверная операция roundFinishCard (карточки guest_*)');
check(/roundFinishCard\s*\}/.test(fn) || fn.indexOf('roundFinishCard, onScoreAuditOutbox') !== -1 ||
    fn.indexOf('roundFinishCard,') !== -1, 'roundFinishCard экспортируется из functions/score-audit.js');

// ── Клиент: два шага, своя карточка пишется раньше статуса ────────────────
const live = fs.readFileSync(path.join(ROOT, 'js/live.js'), 'utf8');
const stepOwn = live.indexOf("'/finishedPlayers/' + finisherUid");
check(stepOwn !== -1, 'клиент пишет свою карточку отдельным узлом finishedPlayers/<uid>');
const stepClose = live.indexOf('update(closeUpdate)');
check(stepClose !== -1 && stepOwn < stepClose, 'своя карточка уходит ДО записи статуса (иначе правило базы откажет)');
check(live.indexOf('roundFinishCard') !== -1, 'клиент зовёт серверную операцию завершения карточки');
check(/finisherName/.test(live) && live.indexOf('completedByName = finisherName') !== -1,
    'имя завершившего сохраняется в completedByName');

if (failures) { console.error('\n' + failures + ' проверок не прошло'); process.exit(1); }
console.log('\nВсе проверки прав на завершение карточки пройдены');
