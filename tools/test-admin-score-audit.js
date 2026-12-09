'use strict';
// tools/test-admin-score-audit.js — поведение «Журнала раундов» на реальном
// потоке данных: раунд собирается из событий, поиск находит игрока по
// фамилии и имени в любом порядке, состав и тип игры подтягиваются из раунда.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const source = fs.readFileSync(path.join(__dirname, '../js/admin-score-audit.js'), 'utf8');
const now = Date.now();

const elements = {
    'sa-search': { value: '' },
    'sa-range': { value: '0' },
    'sa-results': { innerHTML: '', textContent: '' }
};

// События в том виде, в каком их пишет js/score-write.js → appLogs/scores.
const appLogEvents = {
    '-l1': {
        at: now - 1000, cat: 'scores', action: 'score.corrected',
        roundId: 'R1', playerId: 'p1', playerName: 'Иван Иванов',
        hole: 4, oldScore: 4, newScore: 5, kind: 'score',
        actorType: 'qr', actorName: 'Маркер Пётр'
    },
    '-l2': {
        at: now - 500, cat: 'scores', action: 'score.entered',
        roundId: 'R1', playerId: 'p2', playerName: 'Сидоров Олег',
        hole: 7, oldScore: null, newScore: 3, kind: 'score',
        actorType: 'account', actorName: 'Сидоров Олег'
    }
};

// Раунд: тип игры и полный состав берутся не из событий, а из самого раунда.
const roundsData = {
    R1: {
        format: 'Stableford', mode: 'group', status: 'active', startTime: now - 7200000,
        players: {
            p1: { name: 'Иван Иванов' },
            p2: { name: 'Сидоров Олег' },
            p3: { name: 'Петров Нил' }
        }
    }
};

const asked = [];
const window = {
    currentLang: 'ru',
    db: {
        ref: (key) => ({
            limitToLast: () => ({
                once: async () => { asked.push(key); return { val: () => appLogEvents }; }
            }),
            once: async () => {
                asked.push(key);
                if (key.indexOf('scoreAudit/') === 0) {
                    // Нет прав на серверный аудит — как на проде без Cloud Functions.
                    const e = new Error('PERMISSION_DENIED'); e.code = 'PERMISSION_DENIED'; throw e;
                }
                if (key.indexOf('rounds/') === 0) {
                    return { val: () => roundsData[key.slice('rounds/'.length)] || null };
                }
                return { val: () => null };
            }
        })
    }
};

vm.runInNewContext(source, { window, document: { getElementById: (id) => elements[id] }, Date, Promise });

(async () => {
    window.saLoad();
    await new Promise((r) => setTimeout(r, 50));

    const out = elements['sa-results'].innerHTML;

    // 1. События прочитаны из журнала приложения, несмотря на отказ scoreAudit.
    assert(asked.indexOf('appLogs/scores') !== -1, 'appLogs/scores должен читаться');
    assert(asked.some((k) => k.indexOf('scoreAudit/') === 0), 'scoreAudit тоже пробуем читать');

    // 2. Раунд, дата, тип игры, участники — всё в строке списка.
    assert(/R1/.test(out), 'в списке есть ID раунда');
    assert(/Stableford/.test(out), 'тип игры подтянут из раунда');
    assert(/Сидоров Олег/.test(out), 'участники показаны');
    assert(/Петров Нил/.test(out), 'состав берётся из раунда, а не только те, кто правил счёт');
    assert(/правок/.test(out), 'видно количество правок');

    // 3. Логи раунда скрыты по умолчанию и раскрываются кнопкой.
    assert(!/лунка 4/.test(out), 'логи не должны быть видны до раскрытия');
    assert(/data-act="saToggle"/.test(out), 'есть кнопка раскрытия логов');
    window.saToggle('R1');
    const opened = elements['sa-results'].innerHTML;
    assert(/лунка 4/.test(opened), 'после раскрытия видна правка лунки');
    assert(/4 → 5/.test(opened), 'видно было → стало');
    assert(/Маркер Пётр/.test(opened), 'видно автора правки');

    // 4. Поиск по фамилии и имени в любом порядке.
    window.saToggle('R1');
    elements['sa-search'].value = 'иванов иван';
    window.saFilter();
    assert(/R1/.test(elements['sa-results'].innerHTML), 'поиск по фамилии и имени находит раунд');

    // 5. Поиск по несуществующему игроку даёт пусто, а не весь список.
    elements['sa-search'].value = 'Несуществующий';
    window.saFilter();
    assert(/Ничего не найдено/.test(elements['sa-results'].innerHTML), 'пустой результат при промахе поиска');

    console.log('Admin score audit: раунд, дата, тип игры, участники, логи по кнопке — OK');
})().catch((err) => { console.error(err); process.exitCode = 1; });
