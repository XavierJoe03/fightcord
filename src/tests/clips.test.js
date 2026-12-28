'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { cut, clock, fileName, shown } = require('../clips.js'), { RING_CS, MAKE_CS } = require('../emu-clip.js');

test('the cut: ends never cross, never under a second, never outside', () => {
    assert.deepEqual(cut(0, 30000, 'a', 12000.4, 30000), [12000, 30000]);
    assert.deepEqual(cut(5000, 9000, 'a', 20000, 30000), [8000, 9000]);
    assert.deepEqual(cut(5000, 9000, 'b', 1000, 30000), [5000, 6000]);
    assert.deepEqual(cut(5000, 9000, 'b', 99000, 30000), [5000, 30000]);
    assert.deepEqual(cut(5000, 9000, 'a', -50, 30000), [0, 9000]);
    assert.deepEqual(cut(0, 700, 'a', 400, 700), [0, 700], 'a very short one stays whole');
});
test('times and file names', () => {
    assert.deepEqual([0, 9950, 61200, -5].map(clock), ['0:00.0', '0:09.9', '1:01.2', '0:00.0']);
    const at = new Date(2026, 11, 27, 9, 5, 7).getTime();
    assert.equal(fileName({ players: ['Ann', 'B:e/n?'], game: 'Street Fighter III' }, at), 'Ann vs B e n, Street Fighter III 2026-12-27 09.05.07.mp4');
    assert.equal(fileName({}, at), 'Fightcord clip 2026-12-27 09.05.07.mp4');
    assert.doesNotMatch(fileName({ players: ['..\\..\\x', 'y'] }, at), /[\\/]/);
});
test('it only reads: nothing in the clip helper writes to another program', () => {
    [RING_CS, MAKE_CS].forEach(s => assert.doesNotMatch(s, /WriteProcessMemory|CreateRemoteThread|OpenProcess|SetWindowsHook/));
});
test('the preview is marked High 10 in memory (HDR screens), the file itself never', () => {
    const box = [1, 100, 0, 32, 0xFF, 0xE1, 0, 4, 0x67, 100, 0, 32], file = Buffer.concat([Buffer.from('avcC in the picture'), Buffer.from('avcC'), Buffer.from(box), Buffer.from('rest')]), was = Buffer.from(file);
    const s = shown(file), at = 19 + 4;
    assert.deepEqual([s[at + 1], s[at + 9]], [110, 110]);
    assert.ok(file.equals(was), 'what gets saved and sent stays as it was');
    assert.equal([...s].filter((x, i) => x !== file[i]).length, 2, 'nothing else changes');
    const other = Buffer.from('no video at all');
    assert.equal(shown(other), other);
});
test('videos are read and written in one go, not 16 KB at a time', () => {
    assert.doesNotMatch(require('fs').readFileSync(require('path').join(__dirname, '../clips.js'), 'utf8'), /fs\.promises\.(readFile|writeFile)\(/);
});
test('a busy page never holds up the clip: pictures are kept before they are sent, and sent by a thread of their own', () => {
    const cs = require('../emu-dock.js')._cs(), i = cs.indexOf('static void Pictures('), loop = cs.slice(cs.indexOf('while (me == job) {', cs.indexOf('send.Start()', i)), cs.indexOf('No(me, e.GetType().Name)', i));
    assert.ok(i > 0 && loop.length > 500);
    assert.match(loop, /FcRing\.Add\(/);
    assert.doesNotMatch(loop, /o\.Write\(/);
});
test('the kept half minute stays on disk until nothing reads it any more, then it goes', async () => {
    const fs = require('fs'), path = require('path'), { _hold } = require('../clips.js');
    const raw = path.join(fs.mkdtempSync(path.join(require('os').tmpdir(), 'fcclip-')), 'x.fcmclip'), c = { raw, gone: false }, there = () => fs.existsSync(raw), wait = () => new Promise(r => setTimeout(r, 60));
    fs.writeFileSync(raw, 'x');
    let a, b; _hold(c, new Promise(r => { a = r; })); const p = _hold(c, new Promise((r, n) => { b = n; })); p.catch(() => {});
    a(); await wait(); assert.ok(there()); c.gone = true; await wait(); assert.ok(there(), 'one is still reading');
    b(new Error('no')); await wait(); assert.ok(!there(), 'gone, also after a failure'); fs.rmdirSync(path.dirname(raw));
});
