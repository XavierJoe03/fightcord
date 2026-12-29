/**
 * Fightcord: the overlay over the game (4.4)
 *
 * Small things to glance at while you play an FBNeo match, in a see-through window over the emulator's
 * picture (emu-window.js). Clicks go through it, and the game is never touched:
 *
 *   - Voice chat: who is talking, and whether you're muted (a set's voice, or a lobby's voice room)
 *   - 3rd Strike goals: "Parries 7 / 10" counts up while you play (goals.js + fight-stats.js)
 *   - Callouts: a red parry or a perfect round of yours, for a moment
 *   - Messages: one quiet line when a friend writes or someone challenges you
 *
 * Only ever about you: nothing here says anything about your opponent that you don't already see.
 * Every piece has its own switch and starts off (Settings -> Appearance -> Overlay over the game).
 *
 * It listens to: voice:state / voice:lobby, fight:event, goal:done, dm:alert, challenge:shown.
 */
'use strict';

const N_ = (s) => s;                   // marks text translated where it's shown
const SUPPORTED = typeof process !== 'undefined' && process.platform === 'win32';
const IS_3S = /^sfiii3/i;
const LAYER = 'stack';
const PIECES = ['voice', 'goals', 'callouts', 'messages'];
// percentages of the game's picture: y = the top of the stack, x = from the side, size = a line's height
const DEFAULTS = { x: 2, y: 34, size: 4 };
const LIMITS = { x: [0, 30], y: [18, 75], size: [3, 7] };
const FLOOR = 84;                      // the super meters start about here: the stack stays above
const LINE_MS = 5000, CALL_MS = 1600, DONE_MS = 6000, HOLD_MS = 300;

let fc = null, store = null, cfg = null;
const T = (s, v) => (fc && fc.t ? fc.t(s, v) : String(s).replace(/\{(\w+)\}/g, (m, k) => (v && v[k] != null ? v[k] : m)));
const mod = (id) => fc.modules.get(id);
const win = () => mod('emu-window');

/* ------------------------------------------------------------------- pure */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function cleanLayout(l) {
    const o = {};
    Object.keys(LIMITS).forEach(k => { const v = +(l && l[k]); o[k] = clamp(isFinite(v) ? Math.round(v) : DEFAULTS[k], LIMITS[k][0], LIMITS[k][1]); });
    return o;
}

// how high a stack of rows is, in lines (a callout is bigger; a second line of text or a bar adds a little)
const linesOf = (rows) => rows.reduce((n, r) => n + (r.k === 'call' ? 1.6 : 1.2 + (r.k === 'voice' && r.p.length > 2 ? 1 : 0) + (r.s ? 0.55 : 0) + (r.f != null ? 0.3 : 0)), 0);

// where the stack goes in a picture of w x h -> { x, y, px }: your height, moved up if it would reach the meters
function spot(w, h, layout, rows) {
    const l = cleanLayout(layout);
    const need = linesOf(rows || []) * l.size;
    const y = Math.max(LIMITS.y[0], Math.min(l.y, FLOOR - need));
    return { x: Math.round(w * l.x / 100), y: Math.round(h * y / 100), px: Math.max(9, Math.round(h * l.size / 100 / 2)) };
}

// voice.js / lobbies.js say who's talking -> the row, or null. hide = streamer mode: no names
function voiceRow(st, hide, t) {
    const tr = t || T;
    if (!st || (!st.live && !st.ask)) return null;
    const who = hide ? tr('Opponent') : st.name;
    if (st.ask) return { id: 'voice', k: 'line', i: 'mic', t: tr('{name} wants to talk', { name: who }), s: tr('Ctrl+Shift+M to join') };
    const you = st.noMic ? { t: tr('No microphone'), i: 'micOff', bad: 1 } : st.muted ? { t: tr('Muted'), i: 'micOff', bad: 1 } : { t: tr('You'), i: 'mic', on: st.me ? 1 : 0 };
    const row = { id: 'voice', k: 'voice', p: [you] };
    if (st.kind === 'lobby') {
        // a room can be full of people: the ones talking, three at most, else the room's name
        const on = hide ? [] : (st.who || []).filter(p => p.on).slice(0, 3);
        if (on.length) on.forEach(p => row.p.push({ t: p.name, on: 1 }));
        else row.p.push({ t: hide ? tr('Voice room') : st.name, on: hide && (st.who || []).some(p => p.on) ? 1 : 0 });
    } else row.p.push({ t: who, on: (st.who || []).some(p => p.on) ? 1 : 0 });
    return row;
}

const GOAL_NAMES = { parry: N_('Parries'), red: N_('Red parries'), super: N_('Super arts landed'), perfect: N_('Perfect rounds') };
// goals.live() -> at most two rows: what you're working on, and one just reached (done: { id: until })
function goalRows(goals, done, at, t) {
    const tr = t || T;
    const fresh = (g) => done && done[g.id] > at;
    return (goals || []).filter(g => GOAL_NAMES[g.kind] && (!g.done || fresh(g)))
        .sort((a, b) => (b.done ? 1 : 0) - (a.done ? 1 : 0)).slice(0, 2)
        .map(g => (g.done
            ? { id: 'goal-' + g.id, k: 'line', i: 'check', t: tr('Goal done'), n: g.target + ' ' + tr(GOAL_NAMES[g.kind]) }
            : { id: 'goal-' + g.id, k: 'line', t: tr(GOAL_NAMES[g.kind]), n: g.value + ' / ' + g.target, f: g.target ? Math.min(1, g.value / g.target) : 0 }));
}

// messages: one line at a time. While one shows, the others wait; two or more waiting become a number
function Lines(ms) {
    const wait = [];
    let cur = null, until = 0, n = 0;
    const next = (at) => {
        cur = wait.length > 1 ? { many: wait.length } : wait[0] || null;
        wait.length = 0;
        if (cur) { cur.key = ++n; until = at + ms; }
    };
    return {
        add(line, at) { wait.push(Object.assign({}, line)); if (!cur || at >= until) next(at); },
        // -> what shows at this moment, or null
        at(at) { if (cur && at >= until) next(at); return cur; },
        // when it changes next (0: nothing is waiting to happen)
        due: () => (cur ? until : 0),
        clear() { wait.length = 0; cur = null; until = 0; }
    };
}
function lineRow(l, showText, t) {
    const tr = t || T;
    if (!l) return null;
    const id = 'msg-' + l.key;
    if (l.many) return { id, k: 'line', i: 'chat', t: tr('{n} new messages', { n: l.many }) };
    if (l.challenge) return { id, k: 'line', i: 'sword', t: tr('{name} challenges you', { name: l.name }) };
    const r = { id, k: 'line', i: 'chat', t: tr('Message from {name}', { name: l.name }) };
    if (showText && l.text) r.s = l.text;
    return r;
}

/* ------------------------------------------------------------------ state */

let match = null;                      // { quark, rom }
let preview = 0;                       // until when the samples show
let size = null;                       // the picture on screen { w, h }
let voices = { set: null, lobby: null };
const heard = {};                      // name -> until when it still counts as talking (speech has gaps)
let doneUntil = {};                    // goal id -> until when "Goal done" shows
let call = null, calls = 0;            // { t, key, until }
const lines = Lines(LINE_MS);
let usedVoice = false;                 // voice was on in this match (for the one-time offer)
let timer = 0;

const on = (k) => !!(cfg && cfg[k]);
const anyOn = () => PIECES.some(on);
const streaming = () => { const s = mod('streamer'); return !!(s && s.active && s.active()); };
const quiet = () => streaming() || !!(fc.ui.dnd && fc.ui.dnd());
const accent = () => { const th = mod('discord-theme'), t = th && th.theme ? th.theme() : null; return (t && t.enabled !== false && t.accent) || '#5865f2'; };

// speech drops out for a moment all the time: keep a name lit for a bit
function steady(st, at) {
    if (!st || !st.who) return { st, due: 0 };
    let due = 0;
    const who = st.who.map(p => {
        const k = st.kind + '|' + p.name;
        if (p.on) heard[k] = at + HOLD_MS;
        const lit = p.on || heard[k] > at;
        if (lit && !p.on) due = due ? Math.min(due, heard[k]) : heard[k];
        return { name: p.name, on: lit };
    });
    return { st: Object.assign({}, st, { who }), due };
}

const SAMPLES = () => [
    { id: 'voice', k: 'voice', p: [{ t: T('You'), i: 'mic', on: 1 }, { t: T('Opponent') }], piece: 'voice' },
    { id: 'goal-x', k: 'line', t: T('Parries'), n: '7 / 10', f: 0.7, piece: 'goals' },
    { id: 'msg-x', k: 'line', i: 'chat', t: T('Message from {name}', { name: 'Ken' }), s: cfg.msgText ? T('good games!') : '', piece: 'messages' },
    { id: 'call-x', k: 'call', t: T('Red parry'), piece: 'callouts' }
].filter(r => on(r.piece)).map(r => { delete r.piece; if (!r.s) delete r.s; return r; });

// -> { rows, due: when to look again }
function rowsNow(at) {
    if (preview > at) return { rows: SAMPLES(), due: 0 };
    if (!match) return { rows: [], due: 0 };
    const rows = [], due = [];
    if (on('voice')) {
        const s = steady(voices.set || voices.lobby, at);
        const r = voiceRow(s.st, streaming());
        if (r) rows.push(r);
        due.push(s.due);
    }
    if (on('goals') && IS_3S.test(match.rom)) {
        const g = mod('goals');
        rows.push(...goalRows(g && g.live ? g.live() : [], doneUntil, at));
        Object.keys(doneUntil).forEach(k => { if (doneUntil[k] > at) due.push(doneUntil[k]); else delete doneUntil[k]; });
    }
    if (on('messages')) {
        const r = lineRow(quiet() ? null : lines.at(at), cfg.msgText);
        if (r) rows.push(r);
        due.push(lines.due());
    }
    if (call && call.until > at) { rows.push({ id: 'call-' + call.key, k: 'call', t: call.t }); due.push(call.until); } else call = null;
    return { rows, due: due.filter(d => d > at).reduce((a, b) => (a ? Math.min(a, b) : b), 0) };
}

function render() {
    clearTimeout(timer);
    const w = fc && win();
    if (!w) return;
    const at = Date.now();
    const { rows, due } = rowsNow(at);
    if (due) timer = setTimeout(render, Math.max(20, due - at + 5));
    if (!size || !rows.length) { w.set(LAYER, null); return; }
    w.set(LAYER, layerState(rows, size.w, size.h));
}
function layerState(rows, w, h) {
    const s = spot(w, h, cfg, rows);
    return { rows, right: cfg.side === 'right', x: s.x, y: s.y, px: s.px, a: accent() };
}

const onPlace = (g) => { size = g; render(); };
function follow() {
    const w = win();
    if (!w) return;
    const d = mod('display-font');
    if (d && d.src && w.font) w.font(d.src());
    w.use(LAYER, onPlace);
}
function letGo() {
    clearTimeout(timer);
    size = null; call = null; doneUntil = {};
    lines.clear();
    const w = win();
    if (w) w.drop(LAYER);
}

/* ---------------------------------------------------------------- matches */

function begin(ev) {
    const w = win();
    if (!SUPPORTED || !ev || !ev.quark || !w || !w.isFbneo(ev)) return;
    match = { quark: ev.quark, rom: String(ev.rom || '') };
    usedVoice = !!(voices.set && voices.set.live);
    lines.clear(); call = null; doneUntil = {};
    if (anyOn()) follow();
}

function end() {
    match = null;
    if (preview > Date.now()) { render(); return; }
    letGo();
}

// once, after a set with voice: would you like to see who's talking in the game?
function offer() {
    if (!SUPPORTED || !usedVoice || on('voice') || cfg.asked) return;
    usedVoice = false;
    cfg.asked = true;
    store.save();
    fc.ui.toast(T('See who’s talking while you play?'), {
        icon: 'mic', ms: 15000, sub: T('A small bar over the game shows who’s talking and whether you’re muted.'),
        actions: [
            { label: T('Show it'), fn: () => { cfg.voice = true; store.save(); fc.settings.refresh('game-overlay'); fc.ui.toast(T('The voice bar is on'), { icon: 'check', kind: 'success', sub: T('It shows from your next match. You can move it in Settings → Appearance.') }); } },
            { label: T('No thanks'), kind: 'sec', fn: () => {} }
        ]
    });
}

function onVoice(which, st) {
    voices[which] = st || null;
    if (st && st.live && match && which === 'set') usedVoice = true;
    if (match && on('voice')) render();
}

const CALLS = { red: N_('Red parry'), perfect: N_('Perfect round') };
function onFight(e) {
    if (!match || !e) return;
    // an event kept back until your side was known is old news: no callout for it
    if (on('callouts') && CALLS[e.kind] && Date.now() - (e.at || 0) < 2500) call = { t: T(CALLS[e.kind]), key: ++calls, until: Date.now() + CALL_MS };
    render();
}

function showPreview() {
    if (!SUPPORTED) return;
    const w = win();
    if (!w || !w.canShow()) { fc.ui.toast(T('The preview only works inside Fightcade'), { icon: 'warn' }); return; }
    preview = Date.now() + 60000;
    follow();
    render();
    fc.emu.running().then((r) => { if (r === false) fc.ui.toast(T('Open the emulator to see the preview (training mode works too)'), { icon: 'info', ms: 7000 }); });
    clearTimeout(showPreview.t);
    showPreview.t = setTimeout(() => { preview = 0; if (!match) letGo(); else render(); }, 60500);
}

/* ------------------------------------------------------------- fullscreen */

let borderless = null;                 // the emulator's setting; null = not known
function readFullscreen() {
    if (!SUPPORTED || !fc.emu.borderless) return;
    fc.emu.borderless().then((v) => { if (v !== borderless) { borderless = v; fc.settings.refresh('game-overlay'); } });
}
function setFullscreen(v) {
    fc.emu.setBorderless(v).then((r) => {
        if (r === 'busy') fc.ui.toast(T('Close the emulator first'), { icon: 'warn', kind: 'warning', sub: T('It writes its own settings when it closes, so the change would be lost.') });
        else if (r === 'none') fc.ui.toast(T('Couldn’t change the emulator’s settings'), { icon: 'warn', kind: 'warning' });
        else fc.ui.toast(v ? T('Fullscreen is borderless now') : T('Fullscreen is back to the emulator’s own'), { icon: 'check', kind: 'success', sub: T('From the next time the emulator opens.') });
        readFullscreen();
    });
}

/* ----------------------------------------------------------------- module */

function start(f) {
    fc = f;
    store = fc.config('game-overlay', Object.assign({ voice: false, goals: false, callouts: false, messages: false, msgText: false, side: 'left', asked: false }, DEFAULTS));
    cfg = store.data;
    fc.on('match:start', begin);
    fc.on('match:end', () => setTimeout(() => { if (match && fc.app.inMatch(fc.app.me())) return; end(); offer(); }, 1500));
    fc.on('voice:state', (st) => onVoice('set', st));
    fc.on('voice:lobby', (st) => onVoice('lobby', st));
    fc.on('fight:event', onFight);
    fc.on('goal:done', (x) => { if (!match || !x || !x.goal) return; doneUntil[x.goal.id] = Date.now() + DONE_MS; render(); });
    fc.on('dm:alert', (m) => { if (!match || !m || !on('messages') || quiet()) return; lines.add({ name: m.from, text: m.text }, Date.now()); render(); });
    fc.on('challenge:shown', (c) => { if (!match || !c || !on('messages') || quiet()) return; lines.add({ name: c.name, challenge: true }, Date.now()); render(); });
    fc.own(() => { preview = 0; match = null; clearTimeout(showPreview.t); letGo(); });

    // switched on in the middle of a match: from now on; everything off: let go of the window
    const changed = () => { if (match || preview > Date.now()) { if (anyOn()) { follow(); render(); } else letGo(); } fc.settings.refresh('game-overlay'); };
    const some = (d) => PIECES.some(k => d[k]);
    const slider = (key, label, hint) => ({ key, type: 'slider', label, hint, min: LIMITS[key][0], max: LIMITS[key][1], unit: '%', live: render, onChange: render, show: some });
    fc.settings.block({
        id: 'game-overlay', section: 'appearance', tab: 'game', title: 'Overlay over the game', hint: 'Small things to glance at in FBNeo games',
        store, order: 67, onReset: changed,
        fields: SUPPORTED ? [
            { key: 'voice', type: 'switch', label: 'Voice chat', hint: 'Who is talking, and whether you’re muted', onChange: changed },
            { key: 'goals', type: 'switch', label: '3rd Strike goals', hint: 'Your parry, super art and perfect round goals count up while you play. Add them in Settings → Goals', onChange: changed },
            { key: 'callouts', type: 'switch', label: '3rd Strike callouts', hint: 'Your red parries and perfect rounds, for a moment. Fightcord reads them from the emulator while you play and never changes the game', onChange: changed },
            { key: 'messages', type: 'switch', label: 'Messages and challenges', hint: 'One quiet line. Not in streamer mode or Do not disturb', onChange: changed },
            { key: 'msgText', type: 'switch', label: 'Show what the message says', show: (d) => d.messages, onChange: render },
            { key: 'side', type: 'select', label: 'Side', options: [['left', 'Left'], ['right', 'Right']], show: some, onChange: render },
            slider('y', 'Height', 'From the top of the picture'),
            slider('x', 'Side margin', 'From the edge of the picture'),
            slider('size', 'Size', 'Of the picture’s height'),
            { type: 'button', label: 'See it over the emulator', hint: 'Shows samples for a minute while you move the sliders', button: 'Preview', act: 'go-preview', show: some, onClick: () => showPreview() },
            { type: 'button', label: 'Borderless fullscreen', hint: 'The emulator’s usual fullscreen hides everything drawn over the game. This changes that one setting in the emulator', button: 'Use borderless', act: 'go-borderless',
                show: (d) => some(d) && borderless === false, onClick: () => setFullscreen(true) },
            { type: 'button', label: 'Borderless fullscreen', hint: 'It’s on, so the overlay shows in fullscreen too', button: 'Back to usual', act: 'go-usual',
                show: (d) => some(d) && borderless === true, onClick: () => setFullscreen(false) }
        ] : [
            { type: 'note', label: 'The overlay over the game needs Windows PowerShell, so it can’t be shown here.' }
        ]
    });
    readFullscreen();
    return api;
}

const api = {
    supported: SUPPORTED,
    // fight-stats.js: the callouts need the 3rd Strike reader
    wantsFight: () => SUPPORTED && on('callouts'),
    showPreview: () => showPreview(),
    diag: () => ['Overlay over the game: ' + (PIECES.filter(on).join(', ') || 'off') + ', borderless fullscreen ' + (borderless === null ? '?' : borderless ? 'yes' : 'no')],
    // for the tests and the dev harness: the rows as they would show now
    _rows: () => rowsNow(Date.now()).rows,
    _state: (rows, w, h) => layerState(rows || SAMPLES(), w, h),
    _match: () => match
};

module.exports = { id: 'game-overlay', name: 'Overlay over the game', needs: ['emu-window'], start, cleanLayout, spot, linesOf, voiceRow, goalRows, Lines, lineRow, DEFAULTS, LIMITS, FLOOR };
Object.keys(api).forEach(k => { if (!(k in module.exports)) Object.defineProperty(module.exports, k, Object.getOwnPropertyDescriptor(api, k)); });
