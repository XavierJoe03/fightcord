'use strict';
// How Fightcord moves (4.6). The rules live in fightcord-core.js (--fc-fast/med/slow, --fc-move); this keeps new code to them.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');
const DIR = path.join(__dirname, '..');
const src = fs.readdirSync(DIR).filter(f => /\.js$/.test(f) && !/^i18n/.test(f)).map(f => [f, fs.readFileSync(path.join(DIR, f), 'utf8')]);
const each = (re, fn) => src.forEach(([f, s]) => { let m; re.lastIndex = 0; while ((m = re.exec(s))) fn(f, m, s); });

test('nothing that goes on forever is painted anew every frame', () => {
    // the ones allowed: shown for a moment only, or only while you point at something
    const OK = new Set(['fcShim', 'fclShimmer', 'fclkShimmer', 'oeShine', 'oeGlint', 'fclkNeon', 'fclGlow', 'oeGlow', 'fcstBlink']);
    const paints = new Set(), bad = [];
    each(/@keyframes\s+([-\w]+)\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g, (f, m) => { if (/(?<![-\w])(width|height|top|left|margin|box-shadow|background-position|background-size)\s*:/.test(m[2])) paints.add(m[1]); });
    each(/(?<![-\w])animation\s*:\s*([^;}`]+)/g, (f, m) => { if (/infinite/.test(m[1])) paints.forEach(k => { if (new RegExp('\\b' + k + '\\b').test(m[1]) && !OK.has(k)) bad.push(f + ' ' + k); }); });
    assert.deepEqual(bad, []);
});
test('no list fades in row by row for every player', () => {
    const bad = [];
    each(/([^{}\n]*\.userItem[^{}]*)\{([^{}]*)\}/g, (f, m) => { if (/(?<![-\w])animation\s*:(?!\s*none)/.test(m[2]) && !/:hover|::before|::after/.test(m[1])) bad.push(f + ' ' + m[1].trim().slice(0, 80)); });
    assert.deepEqual(bad, []);
});
test('never "transition: all", and nothing grows out of nothing', () => {
    const bad = [];
    each(/(?<![-\w])transition\s*:\s*(all\b|[\d.]+m?s)/g, (f, m) => bad.push(f + ' ' + m[0]));
    assert.deepEqual(bad, []);
});
test('Subtle fades without moving on the match screens and in the Online Edition Look', () => {
    // (hidden or stopped in Subtle by a rule of their own; the last three are bars that show a value)
    const HID = new Set(['fcms-sweep', 'fcms-ring', 'fcms-spark', 'fcms-spin', 'fcms-burst',
        'fcms-oddsa', 'fcms-oddsb', 'fcms-rank']), bad = [];
    each(/@keyframes\s+((?:fcms|oe)[-\w]+)\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g, (f, m) => {
        const t = m[2].replace(/translate\(-50%, ?-50%\)|translateX\(-50%\)|rotate\((?:180|-5)deg\)|skewX\(-\d+deg\)/g, '');
        (t.match(/(?:scale|rotate|translate)[XY]?\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/g) || []).forEach(x => { if (!/--fc-move/.test(x) && !/\((0|1)(, ?0)?\)/.test(x) && !HID.has(m[1])) bad.push(m[1] + ' ' + x); });
    });
    assert.deepEqual(bad, []);
});
test('Animations off stops the pictures of a match screen, it never hides them', () => {
    const css = src.find(x => x[0] === 'match-screens.js')[1].replace(/\/\*[^]*?\*\//g, '');
    const rules = css.match(/[^{}]+\{[^{}]*\}/g).filter(r => /html\.fc-(still|subtle)/.test(r));
    assert.ok(rules.some(r => /fc-still #fcmsOverlay \.art/.test(r) && /animation: none/.test(r)));
    assert.deepEqual(rules.filter(r => /\.(art|oeArt)\b/.test(r.split('{')[0]) && /display: none/.test(r)), []);
});
test('what opens is on the shared speeds, and Subtle takes its movement away', () => {
    const core = src.find(x => x[0] === 'fightcord-core.js')[1];
    for (const k of ['fcPop', 'fcRise', 'fcSlide', 'fcCardIn', 'fcPageIn', 'fcOut', 'fcToastOut', 'fcTabIn']) {
        const m = new RegExp('@keyframes ' + k + ' \\{.*').exec(core);
        assert.ok(m && /--fc-move/.test(m[0]), k);
    }
    // an opening animation holds on to opacity and transform: closing has to be one too
    assert.match(core, /\.fc-toast\.out \{ animation:/);
    assert.match(core, /const OUT_MS = 150;/); assert.match(core, /--fc-out: 150ms/);
});

test('no icon is drawn with a <rect>: Fightcade\u2019s old browser leaves narrow ones out at 110% zoom', () => {
    const fs = require('fs'), path = require('path');
    for (const f of ['fightcord-core.js', 'discover.js', 'emu-window.js']) {
        const bad = fs.readFileSync(path.join(__dirname, '..', f), 'utf8').split('\n').filter(l => /^\s+\w+: '.*<rect/.test(l));
        assert.deepEqual(bad.map(l => l.trim().split(':')[0]), [], f);
    }
});
