// Every module puts its styling in the page under its own name. Two with the same name overwrite each other,
// depending on which one loads last (the live room lost its styling to Wrapped that way).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..');

test('no two modules use the same style name', () => {
    const by = {};
    fs.readdirSync(DIR).filter(f => f.endsWith('.js')).forEach(f => {
        const s = fs.readFileSync(path.join(DIR, f), 'utf8');
        for (const m of s.matchAll(/ui\.style\('([\w-]+)',/g)) (by[m[1]] = by[m[1]] || new Set()).add(f);
    });
    assert.ok(Object.keys(by).length > 20);
    assert.deepStrictEqual(Object.entries(by).filter(([, f]) => f.size > 1).map(([id, f]) => id + ': ' + [...f].join(', ')), []);
});
