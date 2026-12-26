// node --test tests/      names in the game picture (name-tags.js): the layouts; the window is in game-overlay.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const N = require('../name-tags.js');

test('layouts: yours per game, else the 3rd Strike one, else the default; always in range', () => {
    assert.deepEqual(N.layoutFor('sfiii3nr1', {}), N.PRESETS[0][1]);
    assert.deepEqual(N.layoutFor('kof98', {}), N.DEFAULT_LAYOUT);
    assert.deepEqual(N.layoutFor('kof98', { kof98: { x: 5, y: 30, size: 6 } }), { x: 5, y: 30, size: 6 });
    assert.deepEqual(N.layoutFor('SFIII3NR1', { sfiii3nr1: { x: 1, y: 2, size: 4 } }), { x: 1, y: 2, size: 4 }, 'rom names in any case');
    assert.deepEqual(N.cleanLayout({ x: 99, y: -5, size: 'big' }), { x: 40, y: 0, size: N.DEFAULT_LAYOUT.size });
});

test('the tags: P1 from the left edge, P2 mirrored from the right, sized by the picture', () => {
    const s = N.tagSpots(1200, 900, { x: 10, y: 20, size: 5 });
    assert.equal(s.h, 45);
    assert.deepEqual(s.p1, { left: 120, top: 180 });
    assert.deepEqual(s.p2, { right: 120, top: 180 });
    assert.ok(N.tagSpots(100, 60, { x: 0, y: 0, size: 3 }).h >= 8, 'never too small to read');
});
