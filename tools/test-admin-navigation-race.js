'use strict';
const assert = require('assert');
const fs = require('fs');
const { JSDOM } = require('jsdom');
(async () => {
    const dom = new JSDOM(fs.readFileSync('admin.html', 'utf8'), { runScripts: 'outside-only' });
    const w = dom.window;
    // Exercise the actual navigation functions without booting Firebase.
    const source = fs.readFileSync('js/admin.js', 'utf8');
    const anchor = 'var adminTabGeneration = 0;';
    const anchorIdx = source.indexOf(anchor);
    assert(anchorIdx >= 0, 'якорь adminTabGeneration найден в js/admin.js');
    // Якорь инициализируется в начале файла (ранние вызовы hideAdminPanel),
    // а switchTab объявлен ниже — вырезаем два куска отдельно: строку якоря
    // и саму функцию до её завершающей скобки уровня модуля.
    const fnStart = source.indexOf('function switchTab(', anchorIdx);
    assert(fnStart >= 0, 'function switchTab найдена после якоря');
    const fnEnd = source.indexOf('\n}\n', fnStart) + 3;
    assert(fnEnd > fnStart, 'тело switchTab извлечено');
    w.eval(anchor + '\n' + source.slice(fnStart, fnEnd));
    const pending = {};
    w.pestovoEnsureAdminTab = tab => new Promise(resolve => { pending[tab] = resolve; });
    const applied = [];
    w.switchTabApply = (tab, button) => { applied.push(tab); assert.strictEqual(button.getAttribute('data-arg'), tab); };
    const first = w.switchTab('scoreentry');
    const second = w.switchTab('rusgolf');
    pending.rusgolf(); await second;
    pending.scoreentry(); await first;
    assert.deepStrictEqual(applied, ['rusgolf'], 'late lazy load cannot override the latest navigation');
    const button = w.document.querySelector('.admin-tab[data-arg="rusgolf"]');
    assert(!button.closest('.admin-tabs').classList.contains('hidden'), 'direct navigation reveals the correct group');
    assert.strictEqual(w.document.querySelector('.admin-nav-group.active').getAttribute('data-arg'), button.closest('.admin-tabs').getAttribute('data-admin-group'));
    dom.window.close();
    console.log('PASS: latest admin navigation wins; direct calls synchronize visible groups');
})().catch(e => { console.error(e); process.exitCode = 1; });
