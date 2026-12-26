// node --test tests/      the overlay over the game (4.4): emu-window.js, game-overlay.js, and the OBS overlay's new parts
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');

const N = require('../emu-window.js');
const G = require('../game-overlay.js');
const ST = require('../streamer.js');
const EN = (s, v) => String(s).replace(/\{(\w+)\}/g, (m, k) => (v && v[k] != null ? v[k] : m));

test('the picture: stretched to the window, or the game’s shape centred in it', () => {
    const client = { x: 100, y: 50, w: 1600, h: 900 };
    assert.deepEqual(N.pictureRect(client, { stretch: true }), { x: 100, y: 50, w: 1600, h: 900 });
    // 4:3 in a wide window: bars left and right
    assert.deepEqual(N.pictureRect(client, {}), { x: 100 + 200, y: 50, w: 1200, h: 900 });
    // 4:3 in a tall window: bars top and bottom
    assert.deepEqual(N.pictureRect({ x: 0, y: 0, w: 800, h: 1000 }, {}), { x: 0, y: 200, w: 800, h: 600 });
    assert.equal(N.pictureRect({ x: 0, y: 0, w: 0, h: 600 }, {}), null, 'a minimised window has no picture');
});

test('the emulator’s ini says whether the picture is stretched', () => {
    assert.equal(N.iniPicture('// If non-zero, allow stretching\r\nbVidFullStretch 1\r\n').stretch, true);
    assert.equal(N.iniPicture('bVidFullStretch 0\r\nbVidCorrectAspect 1\r\n').stretch, false);
    assert.equal(N.iniPicture('').stretch, false, 'FBNeo’s default keeps the shape');
});

test('the window helper only asks Windows about the window, and compiles (Windows PowerShell)', { skip: process.platform !== 'win32' }, () => {
    const cs = N.TRACKER_CS;
    assert.ok(!/OpenProcess|ReadProcessMemory|WriteProcessMemory|SendMessage|PostMessage|SetWindowPos|keybd_event|SendInput/.test(cs), 'it never reads, writes or moves the emulator');
    const f = path.join(os.tmpdir(), 'fcwt-test-' + process.pid + '.cs');
    fs.writeFileSync(f, cs);
    try {
        const out = cp.execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "Add-Type -Path '" + f + "'; [FcWinTracker].FullName"], { encoding: 'utf8', timeout: 60000, windowsHide: true });
        assert.equal(out.trim(), 'FcWinTracker');
    } finally { fs.unlinkSync(f); }
});

test('the overlay page never writes other people\u2019s text as HTML', () => {
    const js = /<script>([\s\S]*)<\/script>/.exec(N.PAGE)[1];
    assert.deepEqual(js.match(/innerHTML/g), ['innerHTML'], 'once, for the fixed icons');
    assert.match(js, /innerHTML='<svg viewBox="0 0 24 24">'\+\(IC\[k\]\|\|''\)/);
    assert.ok(!/insertAdjacentHTML|outerHTML|document\.write/.test(js));
});

/* ------------------------------------------------- the window, with a stand-in Electron */

function fakeWindow() {
    const made = [];
    class BW {
        constructor(o) { this.o = o; this.b = { x: 0, y: 0, width: 10, height: 10 }; this.vis = false; this.dead = false; this.sent = []; made.push(this);
            this.webContents = { once: (n, f) => { this.ready = f; }, executeJavaScript: (s) => { this.sent.push(s); return Promise.resolve(); } }; }
        setIgnoreMouseEvents(v) { this.ignore = v; } setAlwaysOnTop() {} loadURL() {} isDestroyed() { return this.dead; } destroy() { this.dead = true; }
        getBounds() { return this.b; } setBounds(b) { this.b = b; } isVisible() { return this.vis; } hide() { this.vis = false; } showInactive() { this.vis = true; }
        getTitle() { return this.o.title; } static getAllWindows() { return made.filter(w => !w.dead); }
    }
    return { made, BW };
}
// the module with Windows, Electron and the helper replaced
function loadWindow() {
    const Module = require('module'), real = Module._load, f = fakeWindow(), helpers = [];
    const file = require.resolve('../emu-window.js');
    delete require.cache[file];
    Module._load = function (id) {
        if (id === 'electron') return { remote: { BrowserWindow: f.BW, screen: { screenToDipRect: (w, r) => r, getDisplayMatching: () => ({ scaleFactor: 1 }) } } };
        if (id === 'child_process') return { spawn: () => { const c = { stdout: { on() {} }, stderr: { on() {} }, on() {}, stdin: { end() { c.ended = true; } }, kill() {} }; helpers.push(c); return c; } };
        if (id === 'fs') return Object.assign({}, fs, { writeFileSync() {}, readFile: (p, e, cb) => cb(null, 'bVidFullStretch 1\r\n') });
        return real.apply(this, arguments);
    };
    const plat = Object.getOwnPropertyDescriptor(process, 'platform');
    Object.defineProperty(process, 'platform', { value: 'win32' });
    const W = require('../emu-window.js');
    Object.defineProperty(process, 'platform', plat);
    const fc = { own() {}, log: Object.assign(() => {}, { warn: (...a) => { throw new Error(a.join(' ')); } }), app: { channel: () => null } };
    W.start(fc);
    return { W, made: f.made, helpers, done: () => { Module._load = real; delete require.cache[file]; } };
}
const tick = () => new Promise(r => setTimeout(r, 5));

test('one window and one helper for every layer; gone when the last one leaves', async () => {
    const { W, made, helpers, done } = loadWindow();
    try {
        const sizes = [];
        W.use('names', (g) => sizes.push(['names', g.w, g.h]));
        W.use('stack', (g) => sizes.push(['stack', g.w, g.h]));
        await tick();
        W._rect({ x: 10, y: 20, w: 1200, h: 900, fg: 1, min: 0 });
        assert.deepEqual(sizes, [['names', 1200, 900], ['stack', 1200, 900]]);
        assert.equal(helpers.length, 1);
        assert.equal(made.length, 0, 'nothing to show: no window');
        W.set('stack', { rows: [{ id: 'a', k: 'line', t: 'x</script>\u2028' }] });
        assert.equal(made.length, 1);
        assert.equal(made[0].ignore, true, 'clicks go through');
        assert.equal(made[0].o.focusable, false);
        assert.deepEqual(made[0].b, { x: 10, y: 20, width: 1200, height: 900 });
        assert.equal(made[0].vis, true);
        made[0].ready();
        assert.equal(made[0].sent.length, 1);
        assert.ok(!made[0].sent[0].includes('\u2028'), 'a line separator would break the script');
        W.set('stack', { rows: [{ id: 'a', k: 'line', t: 'x</script>\u2028' }] });
        assert.equal(made[0].sent.length, 1, 'the same thing again is not sent again');
        W._rect({ x: 10, y: 20, w: 1200, h: 900, fg: 0, min: 0 });
        assert.equal(made[0].vis, false, 'hidden when the emulator is not in front');
        W._rect({ x: 50, y: 20, w: 1200, h: 900, fg: 1, min: 0 });
        assert.equal(made[0].vis, true);
        assert.equal(made[0].b.x, 50, 'it follows the emulator');
        assert.equal(sizes.length, 2, 'moving is not a new size');
        W.set('stack', null);
        assert.equal(made[0].vis, false, 'nothing to show: hidden');
        W.drop('stack');
        assert.equal(made[0].dead, false, 'the names still use it');
        W.drop('names');
        assert.equal(made[0].dead, true);
        assert.equal(helpers[0].ended, true);
    } finally { done(); }
});

test('a page that reloaded: the window it left behind is closed', async () => {
    const { W, made, done } = loadWindow();
    try {
        const BW = require('electron').remote.BrowserWindow, old = new BW({ title: 'Fightcord names' }), other = new BW({ title: 'Fightcade' });
        W.use('names', () => {});
        await tick();
        assert.equal(old.dead, true);
        assert.equal(other.dead, false);
        assert.equal(made.length, 2);
    } finally { done(); }
});

/* ------------------------------------------------------------------- the rows */

test('voice: you and them, muted, someone asking, a lobby room, streamer mode', () => {
    const st = { kind: 'set', name: 'Ken', live: true, me: true, who: [{ name: 'Ken', on: false }] };
    assert.equal(G.voiceRow(null, false, EN), null);
    assert.equal(G.voiceRow({ kind: 'set', name: 'Ken' }, false, EN), null, 'still connecting: nothing');
    assert.deepEqual(G.voiceRow(st, false, EN).p, [{ t: 'You', i: 'mic', on: 1 }, { t: 'Ken', on: 0 }]);
    assert.deepEqual(G.voiceRow(Object.assign({}, st, { muted: true }), false, EN).p[0], { t: 'Muted', i: 'micOff', bad: 1 });
    assert.equal(G.voiceRow({ kind: 'set', name: 'Ken', ask: true }, false, EN).t, 'Ken wants to talk');
    assert.equal(G.voiceRow(st, true, EN).p[1].t, 'Opponent');
    const room = { kind: 'lobby', name: 'Friday', live: true, who: ['a', 'b', 'c', 'd'].map(n => ({ name: n, on: true })) };
    assert.deepEqual(G.voiceRow(room, false, EN).p.slice(1).map(p => p.t), ['a', 'b', 'c'], 'three at most');
    room.who.forEach(p => { p.on = false; });
    assert.equal(G.voiceRow(room, false, EN).p[1].t, 'Friday');
    room.who[0].on = true;
    assert.ok(!JSON.stringify(G.voiceRow(room, true, EN)).includes('Friday'), 'no names in streamer mode');
});

test('goals: two at most, what you are working on, and one just reached', () => {
    const g = (id, kind, value, target) => ({ id, kind, value, target, done: value >= target });
    assert.deepEqual(G.goalRows([g(1, 'parry', 7, 10)], {}, 0, EN), [{ id: 'goal-1', k: 'line', t: 'Parries', n: '7 / 10', f: 0.7 }]);
    assert.deepEqual(G.goalRows([g(1, 'parry', 10, 10)], {}, 0, EN), [], 'reached earlier today: not shown again');
    const rows = G.goalRows([g(1, 'red', 1, 3), g(2, 'super', 1, 3), g(3, 'parry', 10, 10)], { 3: 100 }, 50, EN);
    assert.deepEqual(rows.map(r => r.id), ['goal-3', 'goal-1']);
    assert.equal(rows[0].t, 'Goal done');
    assert.deepEqual(G.goalRows([g(1, 'wins', 1, 3)], {}, 0, EN), [], 'only what is counted inside the match');
});

test('messages: one line at a time, a crowd becomes a number', () => {
    const L = G.Lines(5000);
    assert.equal(L.at(0), null);
    L.add({ name: 'Ken', text: 'hi' }, 1000);
    assert.equal(L.at(1000).name, 'Ken');
    assert.equal(L.due(), 6000);
    L.add({ name: 'Yun' }, 2000);
    assert.equal(L.at(2000).name, 'Ken', 'the first one keeps its time');
    assert.equal(L.at(6000).name, 'Yun');
    L.add({ name: 'a' }, 6100); L.add({ name: 'b' }, 6200); L.add({ name: 'c' }, 6300);
    assert.equal(L.at(11000).many, 3);
    assert.equal(L.at(16000), null);
    assert.equal(L.due(), 0);
    assert.equal(G.lineRow({ key: 1, name: 'Ken', text: 'secret' }, false, EN).s, undefined, 'the text only when you ask for it');
    assert.equal(G.lineRow({ key: 1, name: 'Ken', text: 'hi' }, true, EN).s, 'hi');
    assert.equal(G.lineRow({ key: 1, name: 'Ken', challenge: true }, true, EN).t, 'Ken challenges you');
});

test('the stack stays between the life bars and the super meters', () => {
    const full = [{ k: 'voice', p: [{}, {}, {}, {}] }, { k: 'line', f: 0.5 }, { k: 'line', f: 0.5 }, { k: 'line', s: 'x' }, { k: 'call' }];
    for (const y of [18, 34, 75]) for (const size of [3, 4, 7]) {
        const s = G.spot(1000, 1000, { x: 2, y, size }, full), end = s.y / 10 + G.linesOf(full) * size;
        assert.ok(s.y >= 180, 'below the life bars');
        if (G.linesOf(full) * size <= 66) assert.ok(end <= 84.1, 'above the meters: ' + y + ' ' + size + ' ' + end);
    }
    assert.deepEqual(G.cleanLayout({ x: -4, y: 200, size: 'x' }), { x: 0, y: 75, size: G.DEFAULTS.size });
});

/* ------------------------------------------------------------------ the module */

function run(cfg, more) {
    const on = {}, set = [], data = Object.assign({}, cfg);
    const o = Object.assign({ streaming: false, dnd: false, goals: [] }, more);
    const win = { use: (id, f) => { win.used = true; f({ w: 1200, h: 900, scale: 1 }); }, set: (id, s) => set.push(s), drop: () => { win.used = false; }, isFbneo: () => true, canShow: () => true };
    const toasts = [];
    const fc = {
        t: EN, config: (id, def) => ({ data: Object.assign(data, Object.assign({}, def, data)), save() {} }), on: (n, f) => { on[n] = f; }, own() {},
        modules: { get: (id) => (id === 'emu-window' ? win : id === 'streamer' ? { active: () => o.streaming } : id === 'goals' ? { live: () => o.goals } : null) },
        ui: { dnd: () => o.dnd, toast: (t, x) => toasts.push([t, x]) }, emu: { borderless: () => Promise.resolve(false) }, app: { inMatch: () => false, me: () => 'Me' }, settings: { block() {}, refresh() {} }
    };
    G.start(fc);
    return { on, win, toasts, data, last: () => (set.length ? set[set.length - 1] : null), rows: () => G._rows().map(r => r.t || r.k) };
}
const win32 = { skip: process.platform !== 'win32' };

test('everything off: the window is never asked for', win32, () => {
    const m = run({});
    m.on['match:start']({ quark: 'q', rom: 'sfiii3nr1' });
    m.on['dm:alert']({ from: 'Ken', text: 'hi' });
    assert.ok(!m.win.used);
    assert.equal(G.wantsFight(), false);
});

test('a match: messages, streamer mode, Do not disturb, callouts of your own', win32, () => {
    const o = { streaming: true, dnd: false, goals: [{ id: 1, kind: 'parry', value: 3, target: 10, done: false }] };
    const m = run({ messages: true, callouts: true, goals: true }, null);
    m.on['dm:alert']({ from: 'Early', text: '' });
    m.on['match:start']({ quark: 'q', rom: 'sfiii3nr1' });
    assert.deepEqual(m.rows(), [], 'a message from before the match stays out of it');
    assert.equal(G.wantsFight(), true);
    m.on['fight:event']({ kind: 'parry', at: Date.now() });
    assert.deepEqual(m.rows(), [], 'a normal parry is no callout');
    m.on['fight:event']({ kind: 'red', at: Date.now() - 60000 });
    assert.deepEqual(m.rows(), [], 'old news is no callout');
    m.on['fight:event']({ kind: 'red', at: Date.now() });
    assert.deepEqual(m.rows(), ['Red parry']);
    m.on['dm:alert']({ from: 'Ken', text: 'hi' });
    assert.deepEqual(m.rows(), ['Message from Ken', 'Red parry']);
    for (const k of ['streaming', 'dnd']) {
        const q = run({ messages: true }, Object.assign({}, o, { streaming: false, dnd: false, [k]: true }));
        q.on['match:start']({ quark: 'q', rom: 'kof98' });
        q.on['dm:alert']({ from: 'Ken', text: 'hi' });
        q.on['challenge:shown']({ name: 'Ken' });
        assert.deepEqual(q.rows(), [], k);
    }
    const g = run({ goals: true }, { goals: o.goals });
    g.on['match:start']({ quark: 'q', rom: 'kof98' });
    assert.deepEqual(g.rows(), [], 'goals only in 3rd Strike');
    g.on['match:start']({ quark: 'q2', rom: 'sfiii3nr1' });
    assert.deepEqual(g.rows(), ['Parries']);
});

test('the voice bar is offered once, after a set with voice', win32, async () => {
    const m = run({});
    m.on['match:start']({ quark: 'q', rom: 'sfiii3nr1' });
    m.on['voice:state']({ kind: 'set', name: 'Ken', live: true, who: [] });
    m.on['voice:state'](null);
    m.on['match:end']({});
    await new Promise(r => setTimeout(r, 1600));
    assert.equal(m.toasts.length, 1);
    m.on['match:start']({ quark: 'q2', rom: 'sfiii3nr1' });
    m.on['voice:state']({ kind: 'set', name: 'Ken', live: true, who: [] });
    m.on['match:end']({});
    await new Promise(r => setTimeout(r, 1600));
    assert.equal(m.toasts.length, 1, 'never again');
    m.toasts[0][1].actions[0].fn();
    assert.equal(m.data.voice, true);
});

/* -------------------------------------------------------- the emulator's settings */

test('borderless fullscreen: that one line and nothing else', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'fightcord-core.js'), 'utf8');
    const a = src.indexOf('const iniBorderless'), b = src.indexOf('const emuIni');
    const { iniBorderless, iniWithBorderless } = new Function(src.slice(a, b) + 'return { iniBorderless, iniWithBorderless };')();
    const ini = '// x\r\nnVidSelect 4\r\nbVidDX9WinFullscreen 0\r\nbVidFullStretch 1\r\n';
    assert.equal(iniBorderless(ini), false);
    assert.equal(iniBorderless('nVidSelect 4'), null);
    const next = iniWithBorderless(ini, true);
    assert.equal(next, ini.replace('Fullscreen 0', 'Fullscreen 1'));
    assert.equal(iniWithBorderless(next, true), null, 'already on');
    assert.equal(iniWithBorderless(next, false), ini, 'and back');
});

/* ----------------------------------------------------------------------- OBS */

test('OBS overlay: a size and a corner it knows; the set stats say what is missing', () => {
    const s = ST.overlayState({ me: 'Me', size: 'huge', corner: 'x' });
    assert.equal(s.size, 'm'); assert.equal(s.corner, 'tl'); assert.equal(s.look, null); assert.equal(s.stats, null);
    assert.equal(ST.overlayState({ me: 'Me', size: 'l', corner: 'br' }).corner, 'br');
    const sum = { me: { parry: 5, super: 2, perfect: 0 }, them: { parry: 3, super: 1, perfect: 1 }, full: false };
    const x = ST.setStats({ me: 'Me', opp: 'Them', sum, score: { mine: 2, theirs: 1 } });
    assert.deepEqual(x.rows, [['Parries', 5, 3], ['Super arts landed', 2, 1], ['Perfect rounds', 0, 1]]);
    assert.ok(x.note);
    assert.equal(ST.setStats({ me: 'Me', opp: 'Them', sum: Object.assign({}, sum, { full: true }) }).note, '');
    assert.equal(ST.setStats({ me: 'Me', opp: 'Them', sum, showOpp: false }).opp, 'Opponent');
    assert.equal(ST.setStats(null), null);
});

test('OBS overlay page: text goes in as text', () => {
    assert.ok(!/innerHTML|insertAdjacentHTML/.test(ST._html()));
});
