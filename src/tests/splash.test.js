// The loader's own loading screen has to cover Fightcade's "Initializing...", which uses the highest z-index there is.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const FILE = [path.join(__dirname, '..', '..', 'fightcord', 'loader', 'inject.js'), path.join(__dirname, '..', '..', 'loader', 'inject.js')].find(f => fs.existsSync(f));

test('the Fightcord splash is on the top layer and comes last in the page', { skip: !FILE }, () => {
    const s = fs.readFileSync(FILE, 'utf8');
    const rule = s.match(/#fcordSplash \{[^}]*\}/)[0];
    assert.match(rule, /z-index: 2147483647;/);
    assert.match(rule, /position: fixed/);
    assert.match(s, /document\.body\.appendChild\(el\);/);
});
