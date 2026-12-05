#!/usr/bin/env node
// Проверка собранного реестра АГР перед коммитом.
//
// Раньше это был inline-скрипт в YAML с регуляркой по тексту файла — он ломался
// на экранировании и ронял job уже ПОСЛЕ успешной сборки, из-за чего реестр не
// коммитился. Теперь файл просто исполняется в vm и проверяется по факту.
//
// Запуск: node tools/check-agr-registry.js [--min 500]
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const FILE = path.join(__dirname, '..', 'js', 'agr-registry.js');
const minIdx = process.argv.indexOf('--min');
const MIN = minIdx !== -1 ? Number(process.argv[minIdx + 1]) : 500;

const src = fs.readFileSync(FILE, 'utf8');
const sandbox = { window: {} };
sandbox.window.window = sandbox.window;
vm.createContext(sandbox);
try {
    vm.runInContext(src, sandbox);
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

console.log('игроков: ' + people.length + ' (обновлено ' + reg.updatedAt +
    ', свежайший HI от ' + reg.newestHcpDate + ')');
console.log('без гандикапа: ' + noHcp);

if (bad.length) {
    console.error('FAIL: ' + bad.length + ' строк без номера карты или ФИО, например ' +
        JSON.stringify(bad.slice(0, 3)));
    process.exit(1);
}
if (people.length < MIN) {
    console.error('FAIL: ' + people.length + ' игроков < минимума ' + MIN +
        ' — файл не тронут, реестр не затираем.');
    process.exit(1);
}
console.log('OK: реестр выглядит целым');
