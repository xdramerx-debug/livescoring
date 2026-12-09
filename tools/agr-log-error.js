#!/usr/bin/env node
// Запасная запись об ошибке сборки в журнал «Автоматическое обновление
// гандикапов» (settings/rusgolf/autoLog в RTDB).
//
// Штатно такие записи пишет сам сборщик (tools/build-agr-club-registry.js)
// в конце каждого клуба — и при успехе, и при падении. Этот скрипт нужен на
// случай, когда процесс сборщика умер целиком (синтаксис, OOM, обрыв прокси
// на старте): без него в админке было бы «всё тихо», и поломка выглядела бы
// как «обновлений не было».
//
// Запуск (workflow agr-club-registry.yml): node tools/agr-log-error.js <лог>
// Окружение: FIREBASE_DB_TOKEN (секрет), RTDB_URL (опционально).
'use strict';
const fs = require('fs');
const path = require('path');

const logFile = process.argv[2] || '';
const builder = require(path.join(__dirname, 'build-agr-club-registry.js'));

function tail(file) {
    try {
        const text = fs.readFileSync(file, 'utf8');
        return text.split('\n').filter(Boolean).slice(-8).join('\n').slice(-900);
    } catch (e) {
        return '';
    }
}

(async () => {
    const club = 'Пестово';
    const error = tail(logFile) || 'сборка завершилась ошибкой без подробностей';
    const res = await builder.writeAutoLog(club, 'pestovo', {
        atMs: Date.now(),
        status: 'error',
        total: null,
        failedPages: [],
        error: error
    }, process.env.FIREBASE_DB_TOKEN || '');
    if (res.ok) {
        console.log('autoLog: ошибка сборки записана в журнал');
    } else {
        console.log('::warning title=autoLog::ошибка не записана: ' + res.error);
    }
})();
