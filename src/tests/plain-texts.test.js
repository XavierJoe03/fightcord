// node --test tests/      4.8: plain punctuation in what people read, and the Appearance tabs
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const FILES = fs.readdirSync(ROOT).filter(f => f.endsWith('.js') && !/^i18n-/.test(f));

test('texts in use have no long dashes or joining dots, in any language', () => {
    const src = FILES.map(read).join('\n').replace(/\\'/g, "'");
    // (a hint's own leading dash is taken off when it's drawn)
    const bad = (s) => / — |[^\s]—|\s·\s/.test(String(s).replace(/^— /, ''));
    ['i18n-es', 'i18n-pt'].forEach(id => {
        const st = require('../' + id + '.js').strings;
        const hits = Object.keys(st).filter(k => src.includes(k) && (bad(k) || bad(st[k])));
        assert.deepEqual(hits, [], id);
    });
});

test('Appearance tabs: a block only names a tab that exists', () => {
    const tabs = [...read('fightcord.js').match(/const PANE_TABS = \{[^\n]+/)[0].matchAll(/\[+'([a-z]+)', N_/g)].map(m => m[1]);
    assert.deepEqual(tabs, ['look', 'layout', 'game']);
    const used = FILES.reduce((n, f) => n.concat([...read(f).matchAll(/section: 'appearance', tab: '([^']+)'/g)].map(m => m[1])), []);
    assert.equal(used.length, 7);
    used.forEach(t => assert.ok(tabs.includes(t), t));
});
