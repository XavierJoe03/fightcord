#!/usr/bin/env node
/* Lists the motion in the sources by kind of problem.  node dev-harness/motion-audit.js [kind] */
'use strict';
const fs = require('fs'), path = require('path'), SRC = path.join(__dirname, '..'), only = process.argv[2], out = {};
const add = (k, f, s, i, t) => (out[k] = out[k] || []).push(f + ':' + (s.slice(0, i).split('\n').length) + '  ' + t.replace(/\s+/g, ' ').trim().slice(0, 190));
for (const f of fs.readdirSync(SRC).filter(f => /\.js$/.test(f) && !/^i18n/.test(f))) {
    const s = fs.readFileSync(path.join(SRC, f), 'utf8'); let m;
    const sel = i => { const o = s.lastIndexOf('{', i), b = Math.max(s.lastIndexOf('}', o), s.lastIndexOf('\n', o), s.lastIndexOf('*/', o) + 1); return s.slice(b + 1, o).trim(); };
    const re = /(?<![-\w])(transition|animation)\s*:\s*([^;}`]+)/g;
    while ((m = re.exec(s))) {
        const [, p, v] = m, w = sel(m.index) + ' | ' + v;
        if (/^\s*none/.test(v)) continue;
        if (/\bease-in\b(?!-)/.test(v)) add('ease-in', f, s, m.index, w);
        if (p === 'transition') {
            if (/^\s*(all\b|[\d.]+m?s)/.test(v)) add('all', f, s, m.index, w);
            if (/(^|,)\s*(width|height|top|left|right|bottom|margin[-\w]*|padding[-\w]*|max-height|max-width|flex[-\w]*|grid[-\w]*)\b/.test(v)) add('layout', f, s, m.index, w);
            if (/(^|,)\s*[-\w]+\s+(\.(3[1-9]|[4-9])\d*|[1-9][\d.]*)s/.test(v)) add('slow', f, s, m.index, w);
            if (!/var\(--fc-(fast|med|slow)/.test(v)) add('own-speed', f, s, m.index, w);
        } else if (/infinite/.test(v)) add('endless', f, s, m.index, w);
        else if (/(\.(3[6-9]|[4-9])\d*|[1-9][\d.]*)s/.test(v)) add('slow-anim', f, s, m.index, w);
    }
    const kr = /@keyframes\s+([-\w]+)\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g;
    while ((m = kr.exec(s))) { if (/(translate|scale|rotate)/.test(m[2]) && !/--fc-move/.test(m[2]) && !/360deg|1turn/.test(m[2])) add('ignores-subtle', f, s, m.index, m[1] + ' ' + m[2]); if (/scale\(0\)/.test(m[2])) add('scale0', f, s, m.index, m[1]); if (/(?<![-\w])(width|height|top|left|margin|box-shadow|background-position)\s*:/.test(m[2])) add('paint-keyframes', f, s, m.index, m[1] + ' ' + m[2]); }
    const hr = /([^{}\n]*:hover[^{}]*)\{([^{}]*transform\s*:[^{}]*)\}/g;
    while ((m = hr.exec(s))) add('hover-moves', f, s, m.index, m[1].trim() + ' | ' + /transform\s*:[^;}]*/.exec(m[2])[0]);
}
for (const k of Object.keys(out)) { console.log('== ' + k + ' ' + out[k].length); if (!only || only === k || only === 'full') out[k].forEach(l => console.log('  ' + l)); }
