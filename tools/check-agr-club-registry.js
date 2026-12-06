#!/usr/bin/env node
// Проверка собранной базы клуба (js/agr-registry.js) перед коммитом.
//
// Файл просто исполняется в vm и проверяется по факту — без регулярок по
// тексту: именно такая регулярка однажды роняла job уже после успешной сборки.
//
// Запуск: node tools/check-agr-club-registry.js [--min 50]
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const FILE = path.join(__dirname, '..', 'js', 'agr-registry.js');
const minIdx = process.argv.indexOf('--min');
const MIN = minIdx !== -1 ? Number(process.argv[minIdx + 1]) : 50;

const sandbox = { window: {} };
sandbox.window.window = sandbox.window;
vm.createContext(sandbox);
try {
    vm.runInContext(fs.readFileSync(FILE, 'utf8'), sandbox);
} catch (e) {
    console.error('FAIL: js/agr-registry.js не исполняется: ' + e.message);
    process.exit(1);
}

const reg = sandbox.window.PestovoAgrRegistry;
if (!reg || !Array.isArray(reg.people)) {
    console.error('FAIL: window.PestovoAgrRegistry.people не найден');
    process.exit(1);
}

const people = reg.people;
const bad = people.filter(p => !/^RU\d{6,}$/.test(String(p.number || '')) || !p.fio);
const noHcp = people.filter(p => p.hcpRaw === '-' || !p.hcpRaw).length;

console.log('игроков: ' + people.length + ' (клуб «' + (reg.club || '?') + '», обновлено ' +
    reg.updatedAt + ', свежайший HI от ' + reg.newestHcpDate + ')');
console.log('без гандикапа: ' + noHcp);

if (bad.length) {
    console.error('FAIL: ' + bad.length + ' строк без номера карты или ФИО, например ' +
        JSON.stringify(bad.slice(0, 3)));
    process.exit(1);
}
if (people.length < MIN) {
    console.error('FAIL: ' + people.length + ' игроков < минимума ' + MIN +
        ' — файл не тронут, база не затёрта.');
    process.exit(1);
}
console.log('OK: база клуба выглядит целой');
