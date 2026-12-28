/**
 * The website's live room picture (shots.js, scene site-room): an own, made-up pixel fight, so no game's art is on the
 * page. Returns the code that draws it into the canvas `c` (384 x 224).
 */
'use strict';
module.exports = `
    c.width = 384; c.height = 224;
    const g = c.getContext('2d'), R = (x, y, w, h, f) => { g.fillStyle = f; g.fillRect(x, y, w, h); };
    // evening sky in bands, a low sun, two rows of hills
    ['#2b2350', '#43295e', '#6b3366', '#99405f', '#c85a55', '#ea8450', '#f6b05c'].forEach((f, i) => R(0, i * 21, 384, 22, f));
    for (let y = -26; y <= 26; y++) { const w = Math.round(Math.sqrt(26 * 26 - y * y)); R(236 - w, 112 + y, w * 2, 1, '#ffe2a0'); }
    const hill = (f, base, amp, k, o) => { for (let x = 0; x < 384; x += 2) { const h = Math.round((base + Math.sin(x / k + o) * amp + Math.sin(x / (k * .37) + o * 2) * amp * .35) / 2) * 2; R(x, 160 - h, 2, h, f); } };
    hill('#5b2f56', 40, 14, 46, 1); hill('#3a2347', 20, 9, 29, 4);
    // a rooftop: water tower, rail, lamps
    R(34, 74, 46, 40, '#241a33'); R(38, 68, 38, 6, '#2f2241'); R(46, 62, 22, 6, '#241a33'); R(38, 114, 4, 48, '#241a33'); R(72, 114, 4, 48, '#241a33'); R(34, 86, 46, 2, '#3b2b50'); R(34, 100, 46, 2, '#3b2b50');
    R(0, 138, 384, 3, '#241a33'); for (let x = 8; x < 384; x += 24) R(x, 138, 3, 24, '#241a33');
    [122, 330].forEach(x => { R(x, 92, 3, 70, '#1c1429'); R(x - 5, 86, 13, 7, '#ffd98a'); R(x - 7, 84, 17, 2, '#1c1429'); });
    // floor boards in perspective
    R(0, 160, 384, 64, '#5a3b34'); [160, 164, 170, 179, 191, 206].forEach((y, i) => R(0, y, 384, i ? 1 : 2, '#432b2a'));
    for (let i = -14; i <= 14; i++) for (let y = 162; y < 224; y++) R(Math.round(192 + i * (15 + (y - 160) * .42)), y, 1, 1, '#4a302d');
    // two fighters, drawn from blocks: one steps in with a punch, the other leans back and guards
    const man = (x, d, m, s, blk, pose) => { const B = (a, b, w, h, f) => R(d > 0 ? x + a : x - a - w, b, w, h, f), o = '#170f1f';
        for (let i = 0; i < 5; i++) R(x - 30 + i * 2, 196 + i, 60 - i * 4, 1, 'rgba(20, 10, 25, .45)');
        if (pose === 'hit') {
            B(-22, 170, 13, 27, o); B(-21, 171, 11, 22, m); B(-23, 193, 15, 5, s); B(8, 166, 13, 31, o); B(9, 167, 11, 26, m); B(9, 193, 16, 5, s); B(-14, 154, 28, 20, o); B(-13, 155, 26, 18, m);
            B(-12, 124, 30, 34, o); B(-11, 125, 28, 31, m); B(0, 125, 8, 14, s); B(-12, 151, 30, 5, blk); B(-16, 153, 6, 14, blk);
            B(14, 126, 38, 11, o); B(15, 127, 14, 9, m); B(29, 128, 15, 7, s); B(43, 125, 11, 12, o); B(44, 126, 9, 10, blk); B(-19, 134, 11, 16, o); B(-18, 135, 9, 14, m); B(-12, 144, 12, 9, o); B(-11, 145, 10, 7, blk);
            B(2, 104, 19, 21, o); B(3, 106, 17, 18, s); B(1, 102, 20, 8, '#2a1b14'); B(1, 108, 5, 9, '#2a1b14'); B(2, 109, 19, 3, blk); B(15, 114, 3, 3, o); B(-10, 110, 12, 3, blk); B(-14, 113, 8, 3, blk);
        } else {
            B(-19, 168, 13, 29, o); B(-18, 169, 11, 24, m); B(-19, 193, 15, 5, s); B(6, 172, 13, 25, o); B(7, 173, 11, 20, m); B(7, 193, 15, 5, s); B(-15, 156, 29, 18, o); B(-14, 157, 27, 16, m);
            B(-18, 126, 29, 34, o); B(-17, 127, 27, 31, m); B(-4, 127, 8, 13, s); B(-18, 153, 29, 5, blk);
            B(4, 130, 13, 11, o); B(5, 131, 11, 9, m); B(12, 114, 11, 25, o); B(13, 116, 9, 21, s); B(12, 112, 11, 10, o); B(13, 113, 9, 8, blk); B(8, 136, 13, 10, o); B(9, 137, 11, 8, blk);
            B(-14, 106, 19, 21, o); B(-13, 108, 17, 18, s); B(-15, 103, 21, 9, '#e9dcc0'); B(-16, 108, 5, 14, '#e9dcc0'); B(-1, 116, 3, 3, o);
        } };
    man(152, 1, '#d6433f', '#e8b088', '#f4ead8', 'hit'); man(236, -1, '#3f74c9', '#b97a55', '#f2c14b', 'guard');
    // the hit spark between them
    [[0, 11], [45, 7], [90, 11], [135, 7]].forEach(([a, l]) => { const r = a * Math.PI / 180; for (let k = -l; k <= l; k++) { const w = Math.max(1, Math.round((l - Math.abs(k)) / 3)); R(Math.round(211 + Math.cos(r) * k - w / 2), Math.round(127 + Math.sin(r) * k - w / 2), w, w, '#fff6cf'); } });
    R(208, 124, 7, 7, '#fff');
    // life, timer, rounds
    const bar = (x, left, d) => { R(x - 2, 12, 154, 13, '#170f1f'); R(x - 1, 13, 152, 11, '#f4ead8'); R(x, 14, 150, 9, '#6e1f2c'); R(d > 0 ? x + 150 - left : x, 14, left, 9, '#ffd23f'); R(d > 0 ? x + 150 - left : x, 14, left, 3, '#fff09a'); };
    bar(14, 118, 1); bar(220, 64, -1); R(168, 8, 48, 24, '#170f1f'); R(170, 10, 44, 20, '#2f2241');
    const D = { 4: ['101', '101', '111', '001', '001'], 7: ['111', '001', '010', '010', '010'] }; [[4, 177], [7, 194]].forEach(([n, x]) => D[n].forEach((r, y) => [...r].forEach((b, i) => { if (b === '1') R(x + i * 4, 11 + y * 3 + 2, 4, 3, '#fff'); })));
    [[150, 1], [139, 0], [225, 1], [236, 0]].forEach(([x, on]) => { R(x, 28, 8, 8, '#170f1f'); R(x + 1, 29, 6, 6, on ? '#ffd23f' : '#4b3a63'); });
    // meters at the bottom
    [[14, 96], [274, 60]].forEach(([x, w]) => { R(x, 208, 96, 8, '#170f1f'); R(x + 1, 209, 94, 6, '#2f2241'); R(x + 1, 209, Math.min(94, w), 6, '#4fd2e6'); });
`;
