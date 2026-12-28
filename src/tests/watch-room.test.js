// node --test tests/      live rooms (4.5): watch-room.js (links, the chat's rules, a whole room over fake relays) and emu-dock.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const W = require('../watch-room.js');
const D = require('../emu-dock.js');
const V = require('../voice.js');
const crypto = require('crypto');

const pk = (c) => c.repeat(64);
const room = (over) => { const ids = Object.assign({ Ann: pk('a'), Ben: pk('b') }, over); return W.Talk({ me: 'Me', pk: pk('e'), players: () => ['Ann', 'Ben'], idOf: (n) => ids[n] || '' }); };

test('a spectate link is read exactly, anything else is not one', () => {
    assert.deepEqual(W.parseStream('fcade://stream/fbneo/sfiii3nr1/1790000000001-42.2,7000'), { emu: 'fbneo', rom: 'sfiii3nr1', quark: '1790000000001-42', port: 7000 });
    ['fcade://training/fbneo/sfiii3nr1', 'https://x.com', '', null, 'fcade://stream/fbneo/a b/1-1,2', 'fcade://stream/fbneo/x/1-1.2,7000&y'].forEach(u => assert.equal(W.parseStream(u), null));
});

test('text: one line, no direction tricks, no accent towers, capped; links are spotted', () => {
    assert.equal(W.cleanText('  hi\n\nthere\u202e \u0000you '), 'hi there you');
    assert.equal(W.cleanText('x'.repeat(900)).length, 300);
    assert.ok(W.cleanText('a' + '\u0301'.repeat(40)).length <= 3);
    ['https://a.b', 'go to www.x', 'discord.gg/abc', 'evil.com', 'HTTP://A'].forEach(t => assert.ok(W.hasLink(t), t));
    ['nice parry!!', 'gg', '3-2...', 'st.mk xx super', 'e.g. this', 'lol.', '10/10'].forEach(t => assert.ok(!W.hasLink(t), t));
});

test('who may say what', () => {
    const t = room();
    assert.equal(t.apply(pk('1'), { t: 'hi', n: 'Cy' }, 1000), 'people');
    assert.equal(t.apply(pk('1'), { t: 'h', n: 'Cy' }, 2000), '', 'nothing new');
    assert.equal(t.apply(pk('2'), { t: 'hi', n: '' }, 1000), 'people');
    assert.equal(t.apply(pk('b'), { t: 'hi', n: 'Ben' }, 1000), 'people');
    assert.deepEqual([t.watching().count, t.watching().hidden], [2, 1], 'a player is not watching');
    assert.equal(t.apply(pk('1'), { t: 'm', n: 'Ann', x: 'hi' }, 3000), '', 'Ann has another ID');
    assert.equal(t.apply(pk('1'), { t: 'm', n: 'me', x: 'hi' }, 3000), '', 'nobody else is you');
    assert.equal(t.apply(pk('1'), { t: 'm', n: 'Cy', x: 'that parry' }, 3000), 'msg');
    assert.equal(t.apply(pk('1'), { t: 'm', n: 'Cy', x: 'see evil.com' }, 9000), '');
    assert.equal(t.apply(pk('1'), { t: 'm', n: '', x: 'who am I' }, 9000), '', 'a message has a name');
    assert.equal(t.apply('nope', { t: 'm', n: 'Cy', x: 'x' }, 9000), '');
    assert.equal(t.prune(200000), 3);
});

test('a flood is cut, a player can remove someone and switch the chat off, a viewer cannot', () => {
    const t = room();
    let n = 0;
    for (let i = 0; i < 30; i++) if (t.apply(pk('1'), { t: 'm', n: 'Cy', x: 'spam ' + i }, 1000 + i * 100) === 'msg') n++;
    assert.equal(n, 3);
    assert.equal(t.apply(pk('2'), { t: 'rm', pk: pk('1') }, 5000), '', 'a viewer');
    assert.equal(t.apply(pk('2'), { t: 'off' }, 5000), '', 'a viewer');
    assert.equal(t.apply(pk('a'), { t: 'rm', pk: pk('b') }, 5000), '', 'not the other player');
    assert.equal(t.apply(pk('a'), { t: 'rm', pk: pk('1') }, 5000), 'rm');
    assert.equal(t.msgs.length, 0);
    assert.equal(t.apply(pk('1'), { t: 'm', n: 'Cy', x: 'back' }, 60000), '', 'stays out');
    assert.equal(t.apply(pk('b'), { t: 'off' }, 61000), 'off');
    assert.equal(t.apply(pk('3'), { t: 'm', n: 'Di', x: 'hello' }, 62000), '');
    assert.equal(room({ Ann: '' }).apply(pk('a'), { t: 'off' }, 1), '', 'a player whose ID is not known has no say');
});

test('other live matches, without this one, half-known ones and your own', () => {
    const p = (q, port) => ({ playing: { quarkId: q, channelId: 'c', gameId: 'g', port } });
    const users = { A: p('1-1', 1), B: p('1-1', 1), C: p('2-1', 1), D: p('2-1', 1), E: p('3-1', 1), Me: p('4-1', 1), F: p('4-1', 1), G: {} };
    assert.deepEqual(W.liveMatches(users, 'c', '1-1', 'Me').map(m => m.players.join()), ['C,D']);
    assert.deepEqual(W.playersOf(users, '1-1'), ['A', 'B']);
});

test('the chat takes the space next to a 4:3 game, up to a quarter of the window', () => {
    const w = W._chatWidth;
    assert.equal(w(1616, 888, 1920), 432, '1080p: no bars');
    assert.equal(w(2256, 1248, 2560), 592, '1440p: no bars');
    assert.equal(w(3136, 1248, 3440), 894, 'ultrawide: not wider than that');
    assert.equal(w(1136, 780, 1440), 320, 'a small window: never narrower than it was');
    assert.equal(w(1000, 780, 1180), 280);
});

test('the gap: the biggest 4:3 box, in the pixels Windows counts', () => {
    assert.deepEqual(D.fitBox({ x: 300, y: 48, w: 1200, h: 600 }, 4 / 3), { x: 500, y: 48, w: 800, h: 600 });
    assert.deepEqual(D.fitBox({ x: 0, y: 0, w: 400, h: 900 }), { x: 0, y: 300, w: 400, h: 300 });
    assert.equal(D.fitBox({ x: 0, y: 0, w: 0, h: 10 }), null);
    assert.deepEqual(D.holePx({ x: 10.4, y: 20, w: 800, h: 600 }, 1.25), [13, 25, 1000, 750]);
    assert.equal(D.holePx({ x: 0, y: 0, w: 10, h: 10 }, 1), null);
    assert.equal(D.quarkArg('1790000000001-42.2'), '1790000000001-42');
    assert.equal(D.quarkArg("1'; bad"), '', 'nothing but a match number reaches the command line');
});

test('the emulator’s own window place goes back, and only that', () => {
    const ini = '// x\r\nnWindowSize 0\r\nnWindowPosX 259\r\nnWindowPosY -106\r\nbVidFullStretch 1\r\n';
    const was = D.iniPlace(ini);
    assert.deepEqual(was, { nWindowSize: '0', nWindowPosX: '259', nWindowPosY: '-106' });
    const moved = ini.replace('259', '900').replace('-106', '48');
    assert.equal(D.iniWithPlace(moved, was), ini);
    assert.equal(D.iniWithPlace(ini, was), null);
    assert.equal(D.iniPlace('nothing'), null);
});

/* ---- a whole room: the module with fake relays, a fake dock and a page that only remembers */
function rig(o) {
    const wires = o.wires, sent = [], launched = [], docks = [], on = {}, toasts = [], owned = [];
    const id = o.id || { sk: o.sk, pk: V.pubkey(o.sk).toString('hex') };
    const dockApi = { supported: true, fitBox: D.fitBox, open: (x) => { const d = { o: x, calls: [], hole(f) { d.at = f; }, show(v) { d.shown = v; }, focus() { d.calls.push('focus'); }, draw(x) { d.calls.push(x ? 'draw' : 'nodraw'); }, clips: [], clip(v) { d.clips.push(v); }, save: async () => 1234, see(v) { d.seen = v; }, quark(q) { d.q = q; }, release(front) { d.calls.push(front ? 'popout' : 'release'); }, ready: o.ready, close() { d.calls.push('close'); } }; docks.push(d); return d; } };
    const pool = { sub: (f, ev) => { const s = { ev, topic: f()[0]['#t'][0] }; wires.add(s); return { close: () => wires.delete(s) }; },
        pub: (ev) => { sent.push(ev); const t = ev.tags[0][1]; [...wires].forEach(s => { if (s.topic === t) s.ev(JSON.parse(JSON.stringify(ev))); }); } };
    delete require.cache[require.resolve('../watch-room.js')];
    const M = require('../watch-room.js');
    const mods = { clips: o.clips, lobbies: { relay: () => pool, roomKey: () => id }, 'emu-dock': dockApi, 'watch-party': o.party, presence: { info: (n) => (o.ids[n] ? { dk: o.ids[n] } : null) } };
    const fc = { t: Object.assign((s, v) => String(s).replace(/\{(\w+)\}/g, (m, k) => (v ? v[k] : m)), { plural: (n, a, b) => (n === 1 ? a : b).replace('{n}', n) }), fmt: { esc: String },
        log: Object.assign(() => {}, { warn: (...a) => { throw new Error(a.join(' ')); } }), modules: { get: (k) => mods[k] || null },
        config: (k, d) => ({ data: Object.assign(d, o.cfg), save() {} }), on: (e, f) => { on[e] = f; }, emit() {}, own: (f) => owned.push(f), watch() {}, settings: { block() {} }, emu: { match: () => o.emuMatch || null },
        app: { me: () => o.me, users: () => o.users, user: (n) => [n, o.users[n] || null], inMatch: () => !!o.busy, channel: () => ({ emulator: o.emu || 'fbneo', name: 'Game' }), activeChannelId: () => 'c', launch: (u) => launched.push(u) },
        ui: { style() {}, toast: (t, x) => toasts.push([t, x]), page: () => null } };
    // a page that only remembers what was put in it
    const html = {}, el = (k) => ({ style: { setProperty() {} }, classList: { toggle() {} }, addEventListener() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 640 }), contains: () => true, querySelector: () => el(k + ' x'), appendChild() {}, k, set innerHTML(v) { html[k] = v; }, scrollHeight: 0, clientHeight: 0, scrollTop: 0 });
    const els = {}, pages = [];
    Object.assign(fc.ui, { setHtml: (e, h) => { html[e.k] = h; }, icon: () => '', btn: (l, x) => '[' + (x.act || l) + ']', avatar: () => '', tag: () => '', flag: () => '',
        page: (id2, x) => { let gone = false; const pg = { esc: () => x.onEsc(), el: Object.assign(el('el'), { addEventListener: (e, f) => { pg[e] = f; } }), press: (act) => pg.click({ target: { closest: (q) => (/data-act|act/.test(q) ? { dataset: { act }, getAttribute: () => act } : null), getAttribute: () => act }, preventDefault() {}, stopPropagation() {} }), body: { set innerHTML(v) {}, querySelector: (q) => els[q] || (els[q] = el(q)) }, setTitle() {}, refresh() {}, close() { if (gone) return; gone = true; x.onClose(); } }; pages.push(pg); return pg; } });
    Object.assign(fc, { data: { artUrl: () => '', hashColor: () => '#fff', watchUrl: () => '' } });
    // the page draws the game itself, when the test asks for it
    const paints = [], recs = [];
    if (o.draws) Object.assign(dockApi, { painter: (c, lost) => { const p = { lost, got: [], put(...a) { p.got.push(a); }, size(w, h) { p.at = [w, h]; }, spare: (n) => new ArrayBuffer(n), stats: () => ({}), close() { p.closed = true; } }; paints.push(p); return p; },
        receiver: (pic, end) => { const x = { pic, end, pipe: 'p', close() { x.closed = true; } }; recs.push(x); return x; } });
    if (o.draws) global.window = { devicePixelRatio: 1.5, dispatchEvent() {}, addEventListener() {}, removeEventListener() {} }; else delete global.window;
    global.document = { hidden: false, createElement: () => ({ remove() { this.gone = true; } }), querySelector: () => null, elementFromPoint: () => (o.covered ? null : {}), activeElement: null };
    const api = M.start(fc);
    if (o.party) { mods['watch-room'] = api; Object.assign(mods.lobbies, o.lob); o.party.start(fc); }
    return { api, paints, recs, sent, launched, docks, on, toasts, html, pages, opt: o, stop: () => owned.forEach(f => f()) };
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const Q = '1790000000001-42';
const playing = { quarkId: Q, channelId: 'c', gameId: 'sfiii3nr1', port: 7000 };

const URL1 = 'fcade://stream/fbneo/sfiii3nr1/' + Q + '.2,7000';
const until = async (f, what, ms) => { const t = Date.now(); while (Date.now() - t < (ms || 6000)) { if (f()) return; await sleep(30); } assert.fail('waited for ' + what); };

test('watching: loading, then the game, behind a pop-up, back in its own window, closed on Leave', async () => {
    const r = rig({ wires: new Set(), sk: crypto.randomBytes(32), me: 'Cy', users: { Ann: { playing }, Ben: { playing } }, ids: {} });
    try {
        assert.equal(r.api.take(URL1), true);
        assert.deepEqual(r.launched, [URL1]);
        assert.equal(r.docks[0].o.mode, 'watch');
        assert.match(r.html['.fcrmOn'], /Opening the emulator/);
        assert.match(r.html['.fcrmOn'], /Ann[^]*Ben/);
        assert.equal(r.docks[0].shown, false, 'the game stays behind the loading screen');
        r.docks[0].o.onState({ st: 'docked' });
        assert.equal(r.api.room().step, 'ready');
        r.docks[0].o.onState({ busy: 1 });
        r.api._state().stepAt -= 7000;
        await sleep(300);
        assert.equal(r.api.room().step, 'ready', 'not while the emulator still reads the game');
        assert.equal(r.pages[0].esc(), false, 'Esc never throws a game out');
        r.docks[0].o.onState({ busy: 0 }); r.api._state().busyAt -= 7000;
        await until(() => r.docks[0].shown, 'the game');
        assert.equal(r.api.room().step, 'live');
        r.opt.covered = true; await until(() => !r.docks[0].shown, 'stepping behind a pop-up');
        r.opt.covered = false; await until(() => r.docks[0].shown, 'coming back');
        r.docks[0].o.onState({ st: 'away', why: 'full' }); assert.match(r.html['.fcrmOn'], /fullscreen/);
        r.docks[0].o.onState({ st: 'docked' }); assert.equal(r.html['.fcrmOn'], '');
        await until(() => r.docks[0].at, 'the spot');
        r.pages[0].press('wr-out'); assert.deepEqual(r.docks[0].calls, ['popout'], 'in front: you asked for it'); assert.equal(r.api.room().step, 'own');
        r.pages[0].press('wr-back'); assert.equal(r.docks.length, 2);
        await until(() => r.docks[1].at, 'the same spot again, for the new helper');
        r.pages[0].close();
        assert.deepEqual(r.docks[1].calls, ['close']); assert.equal(r.api.room(), null);
    } finally { r.stop(); }
});

test('watching, drawn by the page: no window over it, pop-ups or not, and the window when there is no picture', async () => {
    const o = () => ({ wires: new Set(), sk: crypto.randomBytes(32), me: 'Cy', users: { Ann: { playing }, Ben: { playing } }, ids: {}, draws: true });
    const go = async (r, d) => { d.o.onState({ st: 'docked' }); r.api._state().stepAt -= 2000; };
    const r = rig(o());
    try {
        r.api.take(URL1); const d = r.docks[0];
        assert.deepEqual(d.calls, ['draw']);
        await go(r, d); await sleep(300);
        assert.equal(r.api.room().step, 'ready', 'not before the first picture');
        r.recs[0].pic(new ArrayBuffer(8), 384, 224); r.api._state().stepAt -= 7000;
        await until(() => r.api.room().step === 'live', 'the game');
        assert.equal(r.paints[0].got.length, 1);
        await until(() => r.paints[0].at && d.seen === true, 'the size'); assert.deepEqual(r.paints[0].at, [1200, 900], 'in real pixels');
        assert.equal(d.shown, false, 'its window never comes over the page');
        r.opt.covered = true; await sleep(300); assert.deepEqual([d.shown, d.seen], [false, true], 'a pop-up just opens over it');
        global.document.hidden = true; await until(() => d.seen === false, 'nobody looking'); global.document.hidden = false; r.opt.covered = false;
        // the picture stops for good: its window goes in
        r.paints[0].lost('lost');
        assert.deepEqual(d.calls, ['draw', 'nodraw']); assert.ok(r.recs[0].closed && r.paints[0].closed);
        await until(() => d.shown, 'the window');
        r.pages[0].press('wr-out'); assert.deepEqual(d.calls, ['draw', 'nodraw', 'popout']);
        r.pages[0].press('wr-back'); assert.equal(r.docks.length, 2);
        r.pages[0].close();
    } finally { r.stop(); }
    // none ever comes / it can't be read / the helper stops / Leave
    const a = rig(o()); try { a.api.take(URL1); await go(a, a.docks[0]); a.api._state().stepAt -= 7000; await until(() => a.docks[0].calls.includes('nodraw'), 'giving up'); a.api._state().stepAt -= 7000; await until(() => a.docks[0].shown, 'the window'); } finally { a.stop(); }
    const b = rig(o()); try { b.api.take(URL1); await go(b, b.docks[0]); b.docks[0].o.onState({ pics: 0, why: 'exe' }); assert.deepEqual(b.docks[0].calls, ['draw', 'nodraw']); } finally { b.stop(); }
    const c = rig(o()); try { c.api.take(URL1); await go(c, c.docks[0]); c.docks[0].o.onState({ st: 'failed' }); assert.equal(c.docks.length, 2, 'a new helper gets the window back'); assert.deepEqual(c.docks[1].calls, []); c.docks[1].o.onState({ st: 'failed' }); assert.deepEqual([c.docks.length, c.api.room().step], [2, 'own']); } finally { c.stop(); }
    const e = rig(o()); try { e.api.take(URL1); await go(e, e.docks[0]); e.pages[0].close(); assert.deepEqual(e.docks[0].calls, ['draw', 'close']); assert.ok(e.recs[0].closed && e.paints[0].closed); } finally { e.stop(); }
});

test('the emulator has a message: it is shown in the room, waited for, and gone once it is answered', async () => {
    const r = rig({ wires: new Set(), sk: crypto.randomBytes(32), me: 'Cy', users: { Ann: { playing }, Ben: { playing } }, ids: {}, draws: true });
    try {
        r.api.take(URL1); const d = r.docks[0]; let front = 0; r.api._state().dock.note = () => { front++; };
        d.o.onState({ st: 'docked' });
        d.o.onState({ note: "Can't find\r\n  sfiii3nr1.zip" });
        assert.match(r.html['.fcrmOn'], /The emulator has a message[^]*Can't find sfiii3nr1\.zip[^]*wr-note/);
        r.pages[0].press('wr-note'); assert.equal(front, 1);
        r.api._state().stepAt -= 60000; await sleep(400);
        assert.deepEqual([d.calls, r.api.room().step], [['draw'], 'ready'], 'no giving up on the picture while it waits for you');
        d.o.onState({ note: '' }); assert.match(r.html['.fcrmOn'], /Joining the match/);
        await sleep(300); assert.deepEqual(d.calls, ['draw'], 'and time to go on after the answer');
        d.o.onState({ note: '?' }); assert.doesNotMatch(r.html['.fcrmOn'], /<p>/, 'no words to show');
        d.o.onState({ st: 'gone' }); assert.equal(r.api.room().step, 'over'); assert.doesNotMatch(r.html['.fcrmOn'], /has a message/);
    } finally { r.stop(); }
});

test('drawn by the page: the emulator starts once the helper can catch its window, not if you left by then', async () => {
    let on; const o = () => ({ wires: new Set(), sk: crypto.randomBytes(32), me: 'Cy', users: { Ann: { playing }, Ben: { playing } }, ids: {}, draws: true, ready: new Promise(ok => { on = ok; }) });
    const a = rig(o()); try { a.api.take(URL1); await sleep(20); assert.deepEqual(a.launched, []); on(); await sleep(20); assert.deepEqual(a.launched, [URL1]); } finally { a.stop(); }
    const b = rig(o()); try { b.api.take(URL1); b.pages[0].close(); on(); await sleep(20); assert.deepEqual(b.launched, []); } finally { b.stop(); }
});

test('its old window place goes back into the settings, once the emulator has really closed', async () => {
    const fs = require('fs'), keep = [fs.readFile, fs.writeFile], D2 = require('../emu-dock.js'), wrote = [];
    let busy = 2, asked = 0;
    const place = D2.iniPlace('nWindowPosX 484\r\nnWindowPosY 111\r\nother 5\r\n');
    D2.start({ own() {}, emu: { running: async () => { asked++; return busy-- > 1; } } });
    fs.readFile = (f, e, cb) => cb(null, 'nWindowPosX 880\r\nnWindowPosY 409\r\nother 6\r\n'); fs.writeFile = (f, t, e, cb) => { wrote.push([require('path').basename(f), t]); cb(); };
    try {
        D2._putBack(place, 5);
        await sleep(1700); assert.deepEqual([asked, wrote.length], [1, 0], 'still closing: not yet');
        await sleep(1600); assert.deepEqual(wrote, [['fcadefbneo.ini', 'nWindowPosX 484\r\nnWindowPosY 111\r\nother 6\r\n']]);
    } finally { fs.readFile = keep[0]; fs.writeFile = keep[1]; }
});

test('your own match is never drawn by the page', async () => {
    const r = rig({ wires: new Set(), sk: crypto.randomBytes(32), me: 'Ann', users: { Ann: { playing }, Ben: { playing } }, ids: {}, draws: true, busy: true });
    try { r.on['match:accepted']({ opp: 'Ben', channel: 'c' }); r.on['match:start']({ quark: Q, opp: 'Ben', rom: 'sfiii3nr1', channel: 'c' }); r.docks[0].o.onState({ st: 'docked' }); await sleep(300); assert.deepEqual([r.docks.length, r.docks[0].calls.includes('draw'), r.recs.length], [1, false, 0]); } finally { r.stop(); }
});

test('the pictures: put together from any pieces, and anything out of step stops it', () => {
    const { joiner } = require('../emu-picture.js'), got = [];
    const pic = (w, h, v) => { const b = Buffer.alloc(16 + w * h * 2, v); b.writeUInt32LE(0x31504346, 0); b.writeUInt32LE(w, 4); b.writeUInt32LE(h, 8); return b; };
    const all = Buffer.concat([pic(384, 224, 1), pic(320, 224, 2), pic(384, 224, 3)]);
    for (const step of [7, 4096, 65536, all.length]) {
        got.length = 0; const j = joiner((b, w, h) => got.push([w, h, b.byteLength, new Set(new Uint8Array(b)).size, new Uint8Array(b)[0]]), (n) => new ArrayBuffer(n));
        for (let i = 0; i < all.length; i += step) j(all.subarray(i, i + step));
        assert.deepEqual(got, [[384, 224, 172032, 1, 1], [320, 224, 143360, 1, 2], [384, 224, 172032, 1, 3]], 'pieces of ' + step);
    }
    assert.throws(() => joiner(() => {}, (n) => new ArrayBuffer(n))(Buffer.alloc(64, 9)), /out of step/);
    assert.throws(() => joiner(() => {}, (n) => new ArrayBuffer(n))(pic(384, 5000, 0).subarray(0, 32)), /out of step/);
});

test('Fightcade closes: the match you watch closes too, one you popped out stays', async () => {
    const o = () => ({ wires: new Set(), sk: crypto.randomBytes(32), me: 'Cy', users: { Ann: { playing }, Ben: { playing } }, ids: {} });
    const a = rig(o()); a.api.take(URL1); a.docks[0].o.onState({ st: 'docked' }); a.stop();
    assert.deepEqual(a.docks[0].calls, ['close']);
    const b = rig(o()); b.api.take(URL1); b.docks[0].o.onState({ st: 'docked' }); b.pages[0].press('wr-out'); b.stop();
    assert.deepEqual([b.docks.length, b.docks[0].calls], [1, ['popout']]);
});

test('characters: never the last fight’s, also not after a while', async () => {
    const t = Date.now();
    const side = (name, char, charAt) => ({ name, rank: '', score: 1, char, cc: '', charAt });
    const r = rig({ wires: new Set(), sk: crypto.randomBytes(32), me: 'Cy', users: { Ann: { playing }, Ben: { playing } }, ids: {} });
    try {
        r.api.take(URL1);
        const page = () => Object.values(r.html).join(' ');
        // joined halfway: the emulator wrote the names, not the characters
        r.opt.emuMatch = { quark: Q, rom: 'sfiii3nr1', at: t + 500, p1: side('Ann', 'Makoto', t - 1200000), p2: side('Ben', 'Remy', t - 1200000) };
        r.docks[0].o.onState({ st: 'docked' }); r.api._state().at -= 60000;
        await until(() => /Ann/.test(page()), 'the names');
        await sleep(400);
        assert.doesNotMatch(page(), /Makoto|Remy/);
        // a new game: one side is written again
        r.opt.emuMatch.p1 = side('Ann', 'Oro', Date.now());
        r.docks[0].o.onState({ busy: 0 });
        await until(() => /Oro/.test(page()), 'the new character');
        assert.doesNotMatch(page(), /Remy/);
    } finally { r.stop(); }
});

test('your own match: a room from the accept on, closing it never closes the game', async () => {
    const r = rig({ wires: new Set(), sk: crypto.randomBytes(32), me: 'Ann', users: { Ann: { playing }, Ben: { playing } }, ids: {} });
    try {
        r.on['match:accepted']({ opp: 'Ben', channel: 'c' });
        assert.deepEqual([r.api.room().step, r.docks[0].o.mode], ['wait', 'play']);
        assert.match(r.html['.fcrmOn'], /Starting the match/);
        r.on['match:start']({ quark: Q, opp: 'Ben', rom: 'sfiii3nr1', channel: 'c' });
        assert.deepEqual([r.api.room().step, r.docks[0].q, r.docks.length], ['open', Q, 1]);
        assert.deepEqual(r.launched, [], 'Fightcade opens the game itself');
        r.docks[0].o.onState({ st: 'docked' });
        await until(() => r.api.room().step === 'live', 'the game');
        assert.match(r.html['.fcrmLog'], /Play first/);
        r.pages[0].close();
        assert.deepEqual(r.docks[0].calls.filter(c => c !== 'focus'), ['release']);
        assert.equal(r.api.room().step, 'own');
        r.toasts.find(t => /own window/.test(t[0]))[1].actions[0].fn();
        assert.equal(r.docks.length, 2, 'put back');
        r.on['match:end']({ quark: Q, opp: 'Ben', result: 'won', mine: 3, theirs: 1 });
        assert.match(r.html['.fcrmOn'], /You won the set/);
    } finally { r.stop(); }
});

test('two people in one room and the player after the set', async () => {
    const wires = new Set(), a = crypto.randomBytes(32), b = crypto.randomBytes(32), c = crypto.randomBytes(32), hex = (k) => V.pubkey(k).toString('hex');
    const users = { Ann: { playing }, Ben: { playing } }, ids = { Cy: hex(a), Di: hex(b), Ann: hex(c) };
    const x = rig({ wires, sk: a, me: 'Cy', users, ids }), y = rig({ wires, sk: b, me: 'Di', users, ids, cfg: { name: false } }), p = rig({ wires, sk: c, me: 'Ann', users, ids, cfg: { own: false } });
    try {
        p.on['match:start']({ quark: Q, opp: 'Ben', rom: 'sfiii3nr1', channel: 'c' });
        assert.equal(p.api.room(), null, 'a set that was on before Fightcord started is left alone');
        p.api._booted();
        p.on['match:start']({ quark: Q, opp: 'Ben', rom: 'sfiii3nr1', channel: 'c' });
        assert.deepEqual(p.api.room(), { mode: 'play', quark: Q, step: 'own', shown: false });
        assert.equal(p.docks.length, 0);
        x.api.take(URL1); y.api.take(URL1);
        await until(() => x.api.watching() === 2 && y.api.watching() === 2, 'finding each other', 9000);
        assert.ok(!y.sent.some(ev => ev.pubkey === hex(b)), 'without a name your ID stays out of it');
        assert.match(x.html['.fcrmWho'], /1 without a name/);
        assert.equal(x.api._send('that parry was clean'), true);
        assert.equal(x.api._send('again'), false, 'two seconds apart');
        await until(() => /that parry was clean/.test(y.html['.fcrmLog']), 'the message');
        assert.equal(y.api._send('see www.evil.com'), false);
        assert.equal(y.api._send('yes!'), true);
        await until(() => /yes!/.test(x.html['.fcrmLog']) && /Di/.test(x.html['.fcrmWho']), 'Di by name');
        assert.equal(x.api.watching(), 2, 'the nameless one left');
        await until(() => p.api.watching() >= 1, 'the count', 9000);
        assert.equal(p.api._state().talk.msgs.length, 0, 'nothing to read during the set');
        assert.equal(p.api._send('hi'), false);
        p.on['match:end']({ quark: Q, opp: 'Ben', result: 'won', mine: 3, theirs: 0 });
        await until(() => p.api._state().talk.msgs.length === 2, 'the chat after the set');
        assert.match(p.toasts[0][0], /watched your set/);
        assert.equal(p.api._send('thanks for watching'), true);
        await until(() => /thanks for watching/.test(x.html['.fcrmLog']), 'the player');
        assert.match(x.html['.fcrmLog'], /class="pt"/);
        assert.ok(!x.sent.concat(y.sent).some(ev => /parry|yes!|"Cy"|"Di"/.test(ev.content)), 'relays see no text and no names');
    } finally { x.stop(); y.stop(); p.stop(); }
});

const RURL = 'https://replay.fightcade.com/fbneo/sfiii3nr1/' + Q, RGO = 'fcade://stream/fbneo/sfiii3nr1/' + Q + '.7,7100';
test('a replay’s link, its page or where that leads', () => {
    const want = { emu: 'fbneo', rom: 'sfiii3nr1', quark: Q, port: 7100, replay: true, url: RGO };
    assert.deepEqual(W.parseStream(RURL), want); assert.deepEqual(W.parseStream(RURL + '/'), want); assert.deepEqual(W.parseStream(RGO), want);
    assert.equal(W.parseStream(URL1).replay, undefined);
    ['https://replay.fightcade.com/fbneo/sfiii3nr1/', 'http://replay.fightcade.com/fbneo/sfiii3nr1/' + Q, RURL + '/../x', RURL + '?a=1', 'https://replay.fightcade.com.x.io/fbneo/a/' + Q].forEach(u => assert.equal(W.parseStream(u), null, u));
});
test('a replay in a room: no chat, no messages to anyone, its own words, and again when it ends', async () => {
    const r = rig({ wires: new Set(), sk: crypto.randomBytes(32), me: 'Cy', users: {}, ids: {} });
    try {
        assert.equal(r.api.take(RURL, ['Ann', 'Ben']), true);
        assert.deepEqual(r.launched, [RGO]);
        assert.match(r.html['.fcrmOn'], /Loading the replay/); assert.match(r.html['.fcrmOn'], /Ann[^]*Ben/);
        r.docks[0].o.onState({ st: 'docked' }); r.api._state().stepAt -= 7000; r.api._state().at -= 60000;
        await until(() => r.docks[0].shown, 'the game');
        await sleep(1200);
        assert.equal(r.api.room().step, 'live', 'nobody plays it now, and that ends nothing');
        assert.doesNotMatch(r.html['.fcrmInfo'], /watching/); assert.match(r.html['.fclbTop'], /Replay/);
        r.docks[0].o.onState({ st: 'gone' });
        assert.match(r.html['.fcrmOn'], /The replay is over[^]*wr-again/);
        r.pages[0].press('wr-again'); assert.deepEqual([r.docks.length, r.launched.length], [2, 2]);
        r.pages[0].close(); assert.equal(r.sent.length, 0, 'nothing went to the relays');
    } finally { r.stop(); }
    const b = rig({ wires: new Set(), sk: crypto.randomBytes(32), me: 'Cy', users: {}, ids: {}, busy: true });
    try { assert.equal(b.api.take(RURL), false, 'not during your own match'); } finally { b.stop(); }
});
test('a game that stands still: it says so after a few seconds, closes after a minute, never while Fightcade is out of sight', () => {
    const go = (d, from, to, seen) => { for (let t = from; t <= to; t += 1000) if (W._still(d, t, seen) > 10000) return t - from; return -1; };
    assert.equal(go({ n: 900, at: 1e6, tick: 1e6 }, 1e6, 1e6 + 60000, true), 11000);
    // how many pictures there were, how long none came -> 1: say so, 2: close it too
    assert.deepEqual([3000, 4000, 59000, 61000].map(t => W._ended(900, t, true)), [0, 1, 1, 2]);
    assert.deepEqual([4000, 29000, 31000, 90000].map(t => W._ended(200, t, true)), [0, 0, 1, 1], 'it had hardly begun: later, and never closed');
    assert.equal(W._ended(200, 90000, false), 0, 'a live match says itself when it is over');
    const d = { n: 900, at: 1e6, tick: 1e6 };
    assert.equal(go(d, 1e6, 1e6 + 60000, false), -1, 'minimized: no pictures come in');
    assert.equal(go(d, 1e6 + 61000, 1e6 + 69000, true), -1, 'and back again: it gets its ten seconds');
    assert.equal(W._still({ n: 900, at: 1e6, tick: 1e6 }, 1e6 + 50000, true), 0, 'the timer slept');
});
test('the end of a replay: the emulator only stands still, so the room closes it and says so', async () => {
    const o = { wires: new Set(), sk: crypto.randomBytes(32), me: 'Cy', users: {}, ids: {}, draws: true, clips: { on: () => true, take() {} } }, r = rig(o);
    try {
        r.api.take(RURL, ['Ann', 'Ben']); const d = r.docks[0]; let shut = 0; d.shut = () => { shut++; };
        d.o.onState({ st: 'docked' }); for (let i = 0; i < 700; i++) r.recs[0].pic(new ArrayBuffer(8), 384, 224);
        r.api._state().stepAt -= 9000; await until(() => r.api.room().step === 'live', 'the game');
        await sleep(1300); assert.equal(shut, 0, 'it plays'); assert.doesNotMatch(r.html['.fcrmOn'], /over/);
        // it says so within seconds, with the emulator still there; and takes it back when the game goes on
        r.api._state().draw.at -= 4000; await until(() => /The replay is over[^]*wr-again[^]*wr-clip/.test(r.html['.fcrmOn']), 'the message', 3000); assert.equal(shut, 0);
        r.recs[0].pic(new ArrayBuffer(8), 384, 224); await until(() => !/over/.test(r.html['.fcrmOn']), 'going on', 3000); assert.equal(shut, 0);
        // Watch again right then: the old emulator goes first, then a new one opens
        r.api._state().draw.at -= 4000; await until(() => /wr-again/.test(r.html['.fcrmOn']), 'the message', 3000);
        r.pages[0].press('wr-again'); assert.deepEqual([shut, r.launched.length, r.docks.length], [1, 1, 1]); assert.match(r.html['.fcrmOn'], /Loading the replay/);
        d.o.onState({ st: 'gone', past: 1 }); await until(() => r.launched.length === 2, 'opening again'); assert.equal(r.docks.length, 2);
        await sleep(200); shut = 0; const d2 = r.docks[1]; d2.shut = d.shut;
        d2.o.onState({ st: 'docked' }); for (let i = 0; i < 700; i++) r.recs[1].pic(new ArrayBuffer(8), 384, 224);
        r.api._state().stepAt -= 9000; await until(() => r.api.room().step === 'live', 'the game again');
        await sleep(1300); assert.equal(shut, 0, 'the new one plays');
        // paused for a while: nothing is closed, you can clip it, and it goes on. (Pop out would leave the message standing: not offered)
        r.api._state().draw.at -= 40000; await until(() => /over/.test(r.html['.fcrmOn']), 'the message', 3000); await sleep(1200); assert.equal(shut, 0);
        assert.doesNotMatch(r.html['.fcrmInfo'], /wr-out/); assert.equal(r.pages[0].esc(), true, 'Esc closes it');
        r.recs[1].pic(new ArrayBuffer(8), 384, 224); await until(() => !/over/.test(r.html['.fcrmOn']), 'going on', 3000);
        assert.match(r.html['.fcrmInfo'], /wr-out/); assert.equal(r.pages[0].esc(), false);
        r.api._state().draw.at -= 61000; await until(() => shut === 1, 'closing it', 3000);
        await sleep(1200); assert.equal(shut, 1, 'once');
        assert.match(r.html['.fcrmOn'], /The replay is over/, 'the message stays while it closes');
        d2.o.onState({ st: 'gone', past: 1 });
        assert.match(r.html['.fcrmOn'], /The replay is over[^]*wr-again[^]*wr-clip/);
        r.pages[0].press('wr-again'); assert.equal(r.api._state().shut, false); await until(() => r.launched.length === 3, 'and again');
    } finally { r.stop(); }
    // a live match: a still picture ends nothing while the two still play
    const l = rig(Object.assign({}, o, { wires: new Set(), users: { Ann: { playing }, Ben: { playing } } }));
    try {
        l.api.take(URL1); const d = l.docks[0]; let shut = 0; d.shut = () => { shut++; };
        d.o.onState({ st: 'docked' }); for (let i = 0; i < 700; i++) l.recs[0].pic(new ArrayBuffer(8), 384, 224);
        l.api._state().stepAt -= 9000; await until(() => l.api.room().step === 'live', 'the game');
        l.api._state().draw.at -= 60000; await sleep(1300); assert.equal(shut, 0);
        l.api._state().overAt = Date.now(); l.api._state().draw.at -= 60000; await until(() => shut === 1, 'after the set', 3000);
    } finally { l.stop(); }
});
test('a clip: only when the page draws a match you watch, and for a while after the emulator closed', async () => {
    const took = [], o = { wires: new Set(), sk: crypto.randomBytes(32), me: 'Cy', users: { Ann: { playing }, Ben: { playing } }, ids: {}, draws: true, clips: { on: () => true, take: (x) => took.push(x) } };
    const r = rig(o);
    try {
        r.api.take(URL1); const d = r.docks[0];
        assert.deepEqual(d.clips, [true]);
        d.o.onState({ st: 'docked' }); for (let i = 0; i < 70; i++) r.recs[0].pic(new ArrayBuffer(8), 384, 224);
        assert.doesNotMatch(r.html['.fcrmInfo'], /wr-clip/, 'not while it loads');
        r.api._state().stepAt -= 9000; await until(() => r.api.room().step === 'live', 'the game');
        assert.match(r.html['.fcrmInfo'], /wr-clip/);
        r.pages[0].press('wr-clip'); assert.deepEqual([took[0].players, took[0].game], [['Ann', 'Ben'], 'Game']); assert.equal(await took[0].save('f'), 1234);
        d.o.onState({ st: 'gone', past: 1 }); assert.match(r.html['.fcrmOn'], /wr-clip/);
        r.pages[0].press('wr-clip'); assert.equal(await took[1].save('f'), 1234);
        d.o.onState({ past: 0 }); assert.doesNotMatch(r.html['.fcrmOn'], /wr-clip/);
        d.o.onState({ st: 'gone', past: 1 });
    } finally { r.stop(); }
    const w = rig(Object.assign({}, o, { wires: new Set(), clips: { on: () => false, take() {} } })); try { w.api.take(URL1); assert.deepEqual(w.docks[0].clips, []); } finally { w.stop(); }
    const m = rig(Object.assign({}, o, { wires: new Set(), me: 'Ann', busy: true })); try { m.on['match:accepted']({ opp: 'Ben', channel: 'c' }); m.on['match:start']({ quark: Q, opp: 'Ben', rom: 'sfiii3nr1', channel: 'c' }); assert.deepEqual(m.docks[0].clips, [], 'never in your own match'); } finally { m.stop(); }
});

test('which matches it takes: only FBNeo ones, not with the switch off, not during your own', () => {
    const base = { wires: new Set(), sk: crypto.randomBytes(32), me: 'Cy', users: {}, ids: {} };
    const url = 'fcade://stream/fbneo/sfiii3nr1/' + Q + '.2,7000';
    for (const [o, u] of [[{ cfg: { watch: false } }, url], [{ busy: true }, url], [{}, url.replace('fbneo', 'flycast')], [{}, 'https://x']]) {
        const r = rig(Object.assign({}, base, o));
        assert.equal(r.api.take(u), false);
        r.stop();
    }
});
test('your own set starts: what you were watching closes, also with both switches for your own matches off', async () => {
    const r = rig({ wires: new Set(), sk: crypto.randomBytes(32), me: 'Cy', users: {}, ids: {}, cfg: { own: false, chat: false } });
    try { r.api.take(RURL, ['Ann', 'Ben']); assert.equal(r.api.room().mode, 'watch'); r.on['match:start']({ quark: Q, opp: 'Ben', rom: 'sfiii3nr1', channel: 'c' }); assert.equal(r.api.room(), null); assert.ok(r.docks[0].calls.includes('close')); } finally { r.stop(); }
});

test('4.7, a watch party in the room: waits, starts, the frame count, the public chat closed, the host puts on the next one, Leave', async () => {
    delete require.cache[require.resolve('../watch-party.js')];
    const PT = require('../watch-party.js'), LIVE = [], said = [], RP = 'https://replay.fightcade.com/fbneo/sfiii3nr1/' + Q;
    const lob = { _me: () => 'a'.repeat(64), chat: () => ({ id: 'L', name: 'Friday', pk: 'a'.repeat(64), off: '', msgs: [] }), nameIn: (l, pk, n) => n, face: () => '', fill() {}, touch() {}, closePage() {}, canModIn: () => false,
        live: (l, b) => LIVE.push(b), say: (l, x, pt) => { said.push([x, pt]); return true; }, targets: () => [{ id: 'L', label: 'Friday', kind: 'lobby' }], voiceIn: () => ({ on: false, n: 0 }) };
    const r = rig({ wires: new Set(), sk: crypto.randomBytes(32), me: 'Cy', users: { Ann: { playing }, Ben: { playing } }, ids: {}, party: PT, lob });
    const last = () => LIVE.filter(b => b.t === 'pty').pop();
    try {
        // from a live match you already watch: the game goes on, only the chat changes
        r.api.take(URL1); const d = r.docks[0];
        assert.equal(r.opt.wires.size, 1, 'the public chat'); assert.match(r.html['.fcrmInfo'], /wr-party/);
        assert.equal(PT.together('L', URL1, ['Ann', 'Ben'], true), true);
        assert.equal(r.docks.length, 1); assert.deepEqual(d.calls, [], 'the same emulator');
        await until(() => r.opt.wires.size === 0, 'the public chat closing');
        const n = r.sent.length; assert.ok(r.api._send('hi')); assert.equal(r.sent.length, n, 'nothing to the public chat'); assert.equal(said.pop()[0], 'hi');
        assert.match(r.html['.fcrmWho'], /Watch party/); assert.match(r.html['.fcrmCh'], /Friday/); assert.doesNotMatch(r.html['.fcrmInfo'], /wr-party/);
        // the host opens a replay: that's for the party, and it waits
        assert.equal(r.api.take(RP), true);
        assert.deepEqual([r.api.room().step, r.docks.length, r.launched.length], ['meet', 1, 1]); assert.deepEqual(d.calls, ['close']);
        assert.deepEqual([last().u, last().st, last().run], [RP, 'wait', 2]); assert.match(r.html['.fcrmOn'], /pt-start/);
        r.pages[r.pages.length - 1].press('pt-start'); assert.equal(last().st, 'go'); assert.match(r.html['.fcrmOn'], /Starting for everyone/);
        PT._of('L').goAt = Date.now() - 1; await until(() => r.docks.length === 2, 'the start');
        assert.equal(r.launched.length, 2); assert.equal(last().st, 'on'); assert.equal(r.api.room().step, 'open');
        // the emulator says how far it is
        r.docks[1].o.onState({ st: 'docked' }); r.api._state().stepAt -= 7000; await until(() => r.api.room().step === 'live', 'the game');
        r.docks[1].o.onState({ frame: 600 }); PT._tick(); assert.ok(last().me[2] >= 600 && last().me[2] < 640, String(last().me));
        assert.ok(r.api._send('nice')); assert.deepEqual([said[said.length - 1][1].r, said[said.length - 1][1].i], [2, last().id]);
        r.pages[r.pages.length - 1].close();
        assert.equal(LIVE[LIVE.length - 1].t, 'pty-x', 'nobody left: it is over'); assert.equal(PT._of('L'), null); assert.equal(r.api.room(), null);
        // the party ends while you watch: your own room goes on
        PT.together('L', URL1, ['Ann', 'Ben']); PT._end(PT._of('L')); assert.equal(r.api.room().step, 'open'); assert.equal(r.opt.wires.size, 1, 'and the public chat is back');
    } finally { r.stop(); }
});
