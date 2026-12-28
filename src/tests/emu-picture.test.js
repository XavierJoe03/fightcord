// both players' inputs next to a replay (4.6.2): a picture's tag, the lines, the badges, and where the panels fit
'use strict';
const test = require('node:test'), assert = require('node:assert');
const P = require('../emu-picture.js'), D = require('../emu-dock.js');

test('a tag says what both players hold, and for how many frames', () => {
    assert.equal(P.padOf(0), null);
    const up = 1, down = 2, left = 4, right = 8, b = (i) => 16 << i;
    const o = P.padOf((0x80000000 | 2 << 28 | (down | right | b(1)) | (up | left | b(0) | b(5)) << 14) >>> 0);
    assert.deepEqual(o, { n: 2, p: [{ d: 3, b: 2 }, { d: 7, b: 33 }] });
    assert.deepEqual(P.padOf((0x90000000 | left | right | up | down) >>> 0).p[0], { d: 5, b: 0 }, 'both ways at once is neither');
});

test('a new line for every change, the newest first', () => {
    const l = [];
    for (const [d, b, n] of [[5, 0, 1], [5, 0, 1], [2, 0, 1], [3, 0, 2], [6, 1, 1], [6, 1, 1]]) P.padLine(l, { d, b }, n);
    assert.deepEqual(l, [{ d: 6, b: 1, n: 2 }, { d: 3, b: 0, n: 2 }, { d: 2, b: 0, n: 1 }, { d: 5, b: 0, n: 2 }]);
    for (let i = 0; i < 300; i++) P.padLine(l, { d: 6, b: 1 }, 1);
    assert.equal(l[0].n, 99);
    for (let i = 0; i < 200; i++) P.padLine(l, { d: 1 + i % 9, b: 0 }, 1);
    assert.equal(l.length, 60);
});

test('a badge for every way FBNeo names a button', () => {
    const t = (n) => P.padLabel(n).t + '/' + P.padLabel(n).c;
    assert.deepEqual(['Weak Punch', 'Medium Kick', 'Strong Punch', 'Low Kick', 'High Punch', 'Button A', 'Button 3 (rotate)', 'Fire 1', 'Attack', 'Rotate Left', ''].map(t),
        ['LP/l', 'MK/m', 'HP/h', 'LK/l', 'HP/h', 'A/', '3/', '1/', 'AT/', 'RL/', '/']);
});

test('the panels only stand where the game leaves room', () => {
    const w = require('../watch-room.js')._padWidth;
    assert.equal(w(1616, 888, false), 200);
    assert.equal(w(2256, 1248, false), 230);
    assert.equal(w(1062, 616, false), 104);
    assert.equal(w(900, 700, false), 0);
    assert.equal(w(500, 700, true), 0);
    assert.equal(w(1616, 888, true), 200);
});

test('a pipe hands the tag on, however the pictures are cut up', () => {
    const got = [], j = P.joiner((b, w, h, tag) => got.push([w, h, tag, b.byteLength]), (n) => new ArrayBuffer(n));
    const one = Buffer.alloc(16 + 64 * 64 * 2); one.writeUInt32LE(0x31504346, 0); one.writeUInt32LE(64, 4); one.writeUInt32LE(64, 8); one.writeUInt32LE(0x90000011, 12);
    const all = Buffer.concat([one, one]);
    for (let i = 0; i < all.length; i += 777) j(all.slice(i, i + 777));
    assert.deepEqual(got, [[64, 64, 0x90000011, 8192], [64, 64, 0x90000011, 8192]]);
});

test('the helper only listens on this PC, for one visitor with the word, and only reads the emulator', () => {
    const cs = D._cs();
    assert.match(cs, /new TcpListener\(IPAddress\.Loopback, 0\)/);
    assert.match(cs, /StartsWith\("GET \/" \+ word \+ " "/);
    assert.doesNotMatch(cs, /IPAddress\.Any|WriteProcessMemory|VirtualProtectEx|CreateRemoteThread/);
});
