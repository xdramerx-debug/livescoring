'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

(async () => {
    const dom = new JSDOM('<div id="se-list"></div><select data-act="selectMode"><option>test</option></select>', { runScripts: 'outside-only' });
    const w = dom.window;
    const sent = [];
    let resolve;
    Object.assign(w, {
        db: {}, currentLang: 'ru', toast() {}, escapeHtml: String,
        pestovoScoreWrite(rid, ops) {
            sent.push(ops);
            return new Promise(done => { resolve = done; });
        }
    });
    for (const script of ['ui-events', 'admin-scoreedit']) {
        require('node:vm').runInContext(fs.readFileSync(path.join(__dirname, '../js', script + '.js'), 'utf8'), dom.getInternalVMContext());
    }
    w.seCache = { r: { players: { p: { scores: { 1: 5 } } } } };
    w.seOpenId = 'r';
    w.seRender();
    const field = w.document.getElementById('se-inp-r-p-1');
    field.click();
    w.seSaveRound('r');
    assert.equal(sent.length, 0);
    assert.equal(w.seDraft.r, undefined, 'один клик не должен снимать счёт');
    field.value = '-1';
    field.dispatchEvent(new w.Event('input', { bubbles: true }));
    w.seSaveRound('r');
    await Promise.resolve();
    assert.equal(sent.length, 0, 'ошибка ввода не превращается в удаление');
    field.value = '20';
    field.dispatchEvent(new w.Event('input', { bubbles: true }));
    const saving = w.seSaveRound('r');
    w.seSaveRound('r');
    await Promise.resolve();
    assert.equal(sent.length, 1);
    assert.equal(sent[0][0].score, 20);
    field.value = '6';
    field.dispatchEvent(new w.Event('input', { bubbles: true }));
    resolve({ ok: true });
    await saving;
    assert.equal(w.seDraft.r.p[1], 6, 'ответ на предыдущую правку не стирает следующую');
    const calls = [];
    w.selectMode = value => calls.push(value);
    const select = w.document.querySelector('select');
    for (const type of ['click', 'input', 'change']) select.dispatchEvent(new w.Event(type, { bubbles: true }));
    assert.deepEqual(calls, ['test']);
    w.close();
    console.log('Admin score editor and form dispatch passed');
})().catch(err => { console.error(err); process.exitCode = 1; });
