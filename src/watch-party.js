/**
 * Fightcord: watch parties (4.7)
 *
 * People in a private lobby, a group DM or a DM open the same match or replay together: the game in a live room
 * (watch-room.js), with the lobby's own chat on the right instead of the public one. The lobby's voice room goes on.
 *
 *   - It starts from a room ("Watch with a lobby") or from a lobby (Watch together: on someone who's in a set, or under a
 *     replay's link). Everyone in the lobby sees a card with Join.
 *   - A live match opens straight away. A replay waits until the host presses Start: a countdown, and every emulator starts
 *     together. (Fightcord can't pause an emulator, so that's the way to be at the same moment.)
 *   - Everyone sends how many frames their replay has run, so the room can say who's ahead, and a chat message written
 *     further on in the replay waits until yours is there. Not for live matches.
 *   - Only the host puts something on. When they leave, the next person is the host.
 *
 * Nothing about it is kept: live-only messages (lobbies.js, sealed with the lobby's key), said again every 10 seconds so
 * someone who comes later sees the card too. One normal chat message has the link, for older Fightcords.
 *   pty     the host: what's on, whether it waits / starts / runs, and the host's own frame     (signature checked)
 *   pty-in  someone in the party: their state and frame
 *   pty-out they left. to: who's the host now                                                   (signature checked)
 *   pty-x   it's over: from the host, or from a moderator of the lobby                          (signature checked)
 * Times: another PC's clock can be off, so everything counts from when a message arrives.
 */
'use strict';

const crypto = (() => { try { return require('crypto'); } catch (e) { return null; } })();

const BEAT = 10000, GONE = 35000;            // say it again this often; not heard for this long = gone
const SILENT = 25000;                        // the host is quiet for this long: the next one may take over
const START_MS = 3000, AGAIN_MS = 5000;      // the countdown (again: the old emulator has to close first)
const FPS = 59.6;                            // near enough for every game, to say "3 s ahead"
const AHEAD = 60;                            // a message from up to this many frames further on just shows
const MAX = 50;                              // people in one party
const ID = /^[0-9a-f]{16}$/, HEX = /^[0-9a-f]{64}$/, STS = ['wait', 'go', 'on'], MINE = ['r', 'l', 'p', 'e'];

let fc = null, demo = false, timers = [];
const T = (s, v) => (fc && fc.t ? fc.t(s, v) : String(s).replace(/\{(\w+)\}/g, (m, k) => (v && v[k] != null ? v[k] : m)));
const N_ = (s) => s;                         // marks text translated where it's shown
const E = (s) => fc.fmt.esc(s);
const mod = (id) => fc.modules.get(id);
const now = () => Date.now();
const LB = () => mod('lobbies'), WR = () => mod('watch-room');
const clean = (n) => { const W = WR(); return String(W && W.cleanText ? W.cleanText(n) : n == null ? '' : n).slice(0, 40); };
const whole = (n, max) => (Number.isInteger(n) && n >= 0 && n <= max ? n : 0);

/* ==================================================================== pure */

// how far someone is from you, in seconds: more than 0 = ahead. null = can't be said
// (each: { st, run, f, at }: f frames, measured at)
function gapOf(them, me, t) {
    if (!them || !me || them.st !== 'p' || me.st !== 'p' || them.run !== me.run || !them.f || !me.f) return null;
    const f = (x) => x.f + Math.min(GONE, t - x.at) * FPS / 1000;
    return (f(them) - f(me)) / FPS;
}
const clock = (s) => (s < 60 ? null : Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0'));
// does this chat message wait? Only in the same start of the same replay, while yours runs and isn't there yet
function waits(pt, p, me, t) {
    if (!pt || !p || !p.replay || pt.i !== p.id || pt.r !== p.run || !me || me.st !== 'p' || me.run !== p.run || !me.f) return false;
    return pt.f > me.f + (t - me.at) * FPS / 1000 + AHEAD;
}
// who's the host after this one: the same answer on every PC
const nextHost = (pks, but) => pks.filter(pk => pk !== but).sort()[0] || '';
// two parties in one lobby at once: the older one stays, and of two at the same moment the lower number
const wins = (a, b) => (Math.abs(a.age - b.age) > 3000 ? a.age > b.age : a.id < b.id);

/* =================================================================== state */

// lobby id -> { id, lobby, h, u, quark, replay, pl, run, st, v, people: Map pk -> { n, at, st, run, f, fAt }, heard, born, goAt, mine, seen, ran, show }
//   run counts the starts; seen = the one your room was opened for, ran = the one your emulator was started for
const parties = new Map();
const ended = new Set(), told = new Set();
let frame = null;                            // { f, at }: your own emulator
const mineP = () => [...parties.values()].find(p => p.mine) || null;
const byId = (id) => [...parties.values()].find(p => p.id === id) || null;
const meIn = (p) => (LB() && LB()._me(p.lobby)) || '';
const isHost = (p) => p.h === meIn(p);
const nameOf = (p, pk) => LB().nameIn(p.lobby, pk, (p.people.get(pk) || {}).n);

// what my emulator is doing: ready, loading, playing, ended
function mySt() {
    const s = WR().state();
    if (!s) return 'e';
    if (s.step === 'meet') return 'r';
    if (s.halt || s.over || s.step === 'over' || s.step === 'fail') return 'e';
    return s.step === 'live' || s.step === 'own' ? 'p' : 'l';
}
function myself(p) {
    const st = mySt();
    return { n: fc.app.me(), at: now(), st, run: p.ran || 0, f: st === 'p' && frame ? frame.f : 0, fAt: frame ? frame.at : 0 };
}
const asGap = (x) => x && { st: x.st, run: x.run, f: x.f, at: x.fAt };
const myGap = (p) => asGap(p.people.get(meIn(p)));

function touch(p) { LB().touch(p.lobby); if (p.mine) WR().refresh(); }

/* ------------------------------------------------------------------ sending */

function beat(p) {
    const me = myself(p), pk = meIn(p);
    p.people.set(pk, me);
    p.saidAt = now(); p.saidSt = me.st + (me.f ? 'f' : '') + me.run;
    const f = me.f ? Math.round(me.f + (now() - me.fAt) * FPS / 1000) : 0;
    if (isHost(p)) {
        p.heard = now();
        LB().live(p.lobby, { t: 'pty', id: p.id, v: p.v, h: pk, n: me.n, u: p.u, pl: p.pl, run: p.run, st: p.st, in: p.st === 'go' ? Math.max(0, p.goAt - now()) : 0, age: now() - p.born, me: [me.st, me.run, f] });
    } else LB().live(p.lobby, { t: 'pty-in', id: p.id, n: me.n, me: [me.st, me.run, f] });
}
function said(p, pk, b) {
    const m = Array.isArray(b.me) ? b.me : [], n = clean(b.n);
    if (!n || (!p.people.has(pk) && p.people.size >= MAX)) return false;
    const x = { n, at: now(), st: MINE.indexOf(m[0]) >= 0 ? m[0] : 'l', run: whole(m[1], 1e6), f: whole(m[2], 1e8), fAt: now() }, was = p.people.get(pk);
    p.people.set(pk, x);
    return !was || was.st !== x.st || was.n !== x.n || was.run !== x.run || !was.f !== !x.f;
}

/* ---------------------------------------------------------------- receiving */

function hear(lobby, pk, b, ok) {
    if (!HEX.test(String(pk || '')) || !b || !ID.test(String(b.id || '')) || ended.has(b.id)) return;
    let p = parties.get(lobby);
    if (b.t === 'pty') { host(lobby, p, pk, b, ok); return; }
    if (!p || p.id !== b.id) return;
    if (b.t === 'pty-in') {
        if (pk === p.h && now() - p.heard < SILENT) return;             // (the host speaks as the host)
        const news = !p.people.has(pk);
        if (said(p, pk, b)) touch(p);
        // someone came in: they hear from everyone soon, not up to 10 seconds later
        if (news && p.mine) p.saidAt = Math.min(p.saidAt || 0, now() - BEAT + 400 + Math.random() * 1500);
        return;
    }
    if (b.t === 'pty-out') {
        if (!p.people.has(pk) || !ok()) return;
        p.people.delete(pk);
        if (pk === p.h && HEX.test(String(b.to || ''))) handTo(p, b.to);
        touch(p);
        return;
    }
    if (b.t === 'pty-x' && (pk === p.h || LB().canModIn(lobby, pk)) && ok()) {
        const n = nameOf(p, pk);
        over(p, p.mine ? T('{name} ended the watch party', { name: n }) : '');
    }
}
function handTo(p, pk) {
    p.h = pk; p.heard = now();
    if (!p.mine) return;
    if (pk === meIn(p)) { p.v++; beat(p); fc.ui.toast(T('You’re the host of the watch party now'), { icon: 'users', sub: T('What you put on, everyone watches.') }); } else WR().refresh();
}
// what the host says
function host(lobby, p, pk, b, ok) {
    const s = WR().parseStream(b.u);
    if (b.h !== pk || !s || !/^fbneo$/i.test(s.emu) || STS.indexOf(b.st) < 0 || !whole(b.run, 1e6)) return;
    const v = whole(b.v, 1e9), run = whole(b.run, 1e6), same = p && p.id === b.id;
    if (same && pk !== p.h && (now() - p.heard < SILENT || !p.people.has(pk))) return;
    if (same && v < p.v) return;
    // the same again: nothing to check
    if (same && pk === p.h && v === p.v && run === p.run && b.st === p.st && b.u === p.u) { p.heard = now(); if (said(p, pk, b)) touch(p); return; }
    if (!ok()) return;
    const age = whole(b.age, 1e9);
    if (p && !same) {
        if (now() - p.heard < GONE && wins({ age: now() - p.born, id: p.id }, { age, id: b.id })) return;
        over(p, p.mine ? T('{name} started a watch party first', { name: clean(b.n) }) : '');
        p = null;
    }
    if (!p) {
        p = { id: b.id, lobby, people: new Map(), born: now() - age, mine: false, seen: 0, ran: 0, run: 0, v: 0 };
        parties.set(lobby, p);
    }
    const put = p.u !== b.u;
    Object.assign(p, { h: pk, v, u: b.u, quark: s.quark, replay: !!s.replay, pl: (Array.isArray(b.pl) ? b.pl : []).slice(0, 2).map(clean).filter(Boolean), st: b.st, heard: now() });
    if (run !== p.run) { p.run = run; p.show = false; }
    p.goAt = b.st === 'go' ? now() + whole(b.in, 10000) : 0;
    said(p, pk, b);
    announce(p);
    if (p.mine) {
        if (put && p.seen) fc.ui.toast(T('{name} put on {match}', { name: nameOf(p, pk), match: title(p) }), { icon: 'play', ms: 5000 });
        follow(p);
    }
    touch(p);
}
const title = (p) => (p.pl.length === 2 ? p.pl.join(' ' + T('vs') + ' ') : T(p.replay ? 'Replay' : 'Live match'));
// a pop-up for a party you aren't in, once
function announce(p) {
    if (told.has(p.id) || p.mine) return;
    told.add(p.id);
    const c = LB().chat(p.lobby, 0);
    if (!c || c.quiet || fc.app.inMatch(fc.app.me())) return;
    fc.ui.toast(T('{name} started a watch party', { name: nameOf(p, p.h) }), { icon: 'users', sub: title(p) + ', ' + c.name, ms: 12000, actions: [{ label: T('Join'), fn: () => { const q = byId(p.id); if (q) join(q); } }] });
}

/* ------------------------------------------------------------ your own part */

// my room does what the party does: a new start opens a new room (which waits), and when it's time the emulator starts
function follow(p) {
    if (p.seen !== p.run) {
        p.seen = p.run; frame = null;
        if (!WR().openParty({ url: p.u, names: p.pl, party: p.id, wait: p.st !== 'on' })) { drop(p); return; }
        if (p.st === 'on') p.ran = p.run;
        beat(p);
    } else if (p.st === 'on' && p.ran !== p.run) go(p);
}
function go(p) {
    p.goAt = 0;
    if (p.ran === p.run) return;
    p.ran = p.run; frame = null;
    if (isHost(p)) { p.st = 'on'; p.v++; }
    WR().goParty();
    beat(p);
}
function join(p) {
    if (p.mine) { WR().showParty(); return true; }
    if (!WR().canWatch(p.u)) {
        // no rooms here (Linux, or switched off): the emulator's own window, with the lobby's chat as always
        if (p.replay) fc.app.openReplay(p.u); else fc.app.openUri(p.u);
        return false;
    }
    if (fc.app.inMatch(fc.app.me())) { fc.ui.toast(T('Finish your set first'), { icon: 'pad' }); return false; }
    if (now() - p.heard > GONE && !p.people.size) return false;
    WR().leaveAll();
    p.mine = true; p.seen = 0; p.ran = 0;
    p.people.set(meIn(p), myself(p));
    follow(p);
    if (p.mine && p.replay && p.st === 'on') {
        const h = p.people.get(p.h), s = h && h.st === 'p' && h.f ? h.f / FPS : 0;
        fc.ui.toast(s > 20 ? T('The others are {time} into the replay', { time: clock(s) || T('{n} s', { n: Math.round(s) }) }) : T('The others have already started'), { icon: 'clock', sub: T('Yours starts at the beginning. The host can start it over for everyone.'), ms: 9000 });
    }
    touch(p);
    return p.mine;
}
// I'm out of it, the party goes on without me
function drop(p) {
    p.mine = false; p.seen = 0; p.ran = 0; frame = null;
    p.people.delete(meIn(p));
}
// my room closed (watch-room.js says so)
function left(id) {
    const p = byId(id);
    if (!p || !p.mine) return;
    const host = isHost(p), pk = meIn(p);
    drop(p);
    const to = host ? nextHost([...p.people.keys()], pk) : '';
    if (host && !to) { LB().live(p.lobby, { t: 'pty-x', id: p.id }); over(p); return; }
    LB().live(p.lobby, Object.assign({ t: 'pty-out', id: p.id }, to ? { to } : {}));
    if (to) { p.h = to; p.heard = now(); }
    LB().touch(p.lobby);
}
function over(p, why) {
    ended.add(p.id);
    if (parties.get(p.lobby) === p) parties.delete(p.lobby);
    const was = p.mine;
    p.mine = false; frame = null;
    if (was) { WR().dropParty(); if (why) fc.ui.toast(why, { icon: 'users' }); }
    LB().touch(p.lobby);
}
function end(p) {
    if (!isHost(p) && !LB().canModIn(p.lobby, meIn(p))) return;
    LB().live(p.lobby, { t: 'pty-x', id: p.id });
    over(p);
}

// is this a match or replay a party can watch? -> the parsed link or null
function can(url) {
    const s = WR() && WR().canWatch(url) ? WR().parseStream(url) : null;
    if (!s || !(crypto || demo)) return null;
    const me = fc.app.user(fc.app.me())[1], mine = me && me.playing;
    return mine && mine.quarkId === s.quark && !s.replay ? null : s;         // never your own running set
}
// the link everyone gets: for a replay its page, which any Fightcade opens
const linkOf = (s, url) => (s.replay ? `https://replay.fightcade.com/${s.emu}/${s.rom}/${s.quark}` : String(url));
// start one in this lobby. here: your room has this match on already
function together(lobby, url, names, here) {
    const s = can(url), had = parties.get(lobby);
    if (!s) return false;
    if (had && had.mine) { if (isHost(had)) return put(url, names); fc.ui.toast(T('Only {name} can put something on in this watch party', { name: nameOf(had, had.h) }), { icon: 'users' }); return false; }
    if (had) { fc.ui.toast(T('There’s already a watch party here'), { icon: 'users', sub: title(had), actions: [{ label: T('Join'), fn: () => { const q = byId(had.id); if (q) join(q); } }] }); return false; }
    if (fc.app.inMatch(fc.app.me())) { fc.ui.toast(T('Finish your set first'), { icon: 'pad' }); return false; }
    const c = LB().chat(lobby, 0);
    if (!c || c.off) return false;
    const pl = (names || []).map(clean).filter(Boolean).slice(0, 2), keep = here && !s.replay;
    if (!keep) WR().leaveAll();
    const p = { id: crypto.randomBytes(8).toString('hex'), lobby, h: c.pk, u: linkOf(s, url), quark: s.quark, replay: !!s.replay, pl, run: 1, st: s.replay ? 'wait' : 'on', v: 1, people: new Map(), heard: now(), born: now(), goAt: 0, mine: true, seen: 0, ran: 0 };
    parties.set(lobby, p); told.add(p.id);
    p.people.set(c.pk, myself(p));
    if (keep) { p.seen = p.ran = 1; WR().joinParty(p.id); beat(p); } else follow(p);
    if (!p.mine) { over(p); return false; }
    // (for a Fightcord before 4.7: a normal message with the link)
    LB().say(lobby, p.replay ? T('Watch party: {match}', { match: title(p) }) + ' ' + p.u : T('Watch party: {match}, live now', { match: title(p) }));
    touch(p);
    return true;
}
// the host opens something else: that's what the party watches next. false = it's not for the party
function put(url, names) {
    const p = mineP(), s = p && isHost(p) ? can(url) : null;
    if (!s || (s.quark === p.quark && !!s.replay === p.replay)) return false;
    Object.assign(p, { u: linkOf(s, url), quark: s.quark, replay: !!s.replay, pl: (names || []).map(clean).filter(Boolean).slice(0, 2), run: p.run + 1, st: s.replay ? 'wait' : 'on', goAt: 0, v: p.v + 1, show: false });
    follow(p);
    touch(p);
    return true;
}
// Start: a countdown for everyone. again: from the beginning, whoever is where
function startAll(p, again) {
    if (!isHost(p) || !p.replay || p.st === 'go' || (!again && p.st !== 'wait')) return;
    if (again) p.run++;
    p.v++; p.st = 'go'; p.goAt = now() + (again ? AGAIN_MS : START_MS); p.show = false;
    if (again) follow(p); else beat(p);
    touch(p);
}

/* ------------------------------------------------------------------ ticking */

function tick() {
    const t = now();
    parties.forEach(p => {
        let news = false;
        p.people.forEach((x, pk) => { if (t - x.at > GONE && !(p.mine && pk === meIn(p))) { p.people.delete(pk); news = true; } });
        if (p.mine) {
            const pk = meIn(p);
            const c = LB().chat(p.lobby, 0);
            if (!pk || !c || c.off === 'gone') { over(p, T('You’re not in this lobby any more')); return; }
            if (fc.app.inMatch(fc.app.me())) { WR().leaveAll(); if (p.mine) left(p.id); return; }      // your own set comes first
            if (p.h !== pk && t - p.heard > GONE && nextHost([...p.people.keys()], p.h) === pk) handTo(p, pk);
            const me = myself(p);
            p.people.set(pk, me);
            if (t - (p.saidAt || 0) >= BEAT || me.st + (me.f ? 'f' : '') + me.run !== p.saidSt) beat(p);
        } else if (t - p.heard > GONE + BEAT) { over(p); ended.delete(p.id); return; }
        if (news) touch(p);
    });
}
// several times a second, from the room: the countdown. -> true: draw it again
function fast() {
    const p = mineP();
    if (!p || !p.goAt) return false;
    if (now() >= p.goAt) { go(p); return true; }
    const n = Math.ceil((p.goAt - now()) / 1000);
    if (n === p.num) return false;
    p.num = n;
    return true;
}

/* =============================================================== what's shown */

const btn = (label, act, kind, icon, more) => fc.ui.btn(label, Object.assign({ kind, size: 'sm', act, icon }, more || {}));
const faces = (p, size, max) => {
    const l = [...p.people.keys()];
    return `<span class="fcptF">${l.slice(0, max).map(pk => `<span title="${E(nameOf(p, pk))}">${LB().face(p.lobby, pk, p.people.get(pk).n, size)}</span>`).join('')}${l.length > max ? `<em>+${l.length - max}</em>` : ''}</span>`;
};
function where(p) {
    const n = { name: nameOf(p, p.h) };
    if (!p.replay) return T('Watch party with {name}, live match', n);
    return p.st === 'on' ? T('Watch party with {name}, replay', n) : p.st === 'go' ? T('Watch party, the replay starts now') : T('Watch party, the replay starts when {name} presses Start', n);
}
// in the lobby, over its chat
function cardHtml(lobby) {
    const p = parties.get(lobby);
    if (!p) return '';
    const stop = isHost(p) || LB().canModIn(lobby, meIn(p));
    return `<div class="fcptCard">${fc.ui.icon('users')}<span class="tx"><b>${E(title(p))}</b><small>${E(where(p))}</small></span>${faces(p, 24, 5)}` +
        (stop ? btn('End', 'pt-end', 'sec', '', { title: 'End the watch party for everyone' }) : '') +
        (p.mine ? btn('Open', 'pt-join', '') : btn('Join', 'pt-join', '')) + '</div>';
}
// under a message with a replay's link
function linkHtml(x) {
    const m = /https:\/\/replay\.fightcade\.com\/[\w-]+\/[\w-]+\/\d+-\d+/i.exec(String(x || ''));
    return m && can(m[0]) ? `<div class="fcptL">${btn('Watch together', 'pt-link', 'sec', 'users', { attrs: `data-url="${E(m[0])}"` })}</div>` : '';
}
// the names in "Watch party: Ann vs Ben https://..."
function namesIn(x) {
    const s = T('Watch party: {match}', { match: '\u0001' }).split('\u0001')[0], i = String(x || '').indexOf(s);
    const l = i < 0 ? [] : String(x).slice(i + s.length).replace(/https:\S+.*$/, '').trim().split(' ' + T('vs') + ' ');
    return l.length === 2 ? l : [];
}
function status(p, pk, x) {
    if (x.st === 'r') return p.st === 'wait' ? T('Ready') : '';
    if (x.st === 'l') return T('Loading');
    if (x.st === 'e') return T('Finished');
    if (!p.replay || pk === meIn(p)) return '';
    const g = gapOf(asGap(x), myGap(p), now()), s = g == null ? 0 : Math.round(Math.abs(g));
    if (s < 1) return '';
    const time = clock(s) || T('{n} s', { n: s });
    return g > 0 ? T('{time} ahead of you', { time }) : T('{time} behind you', { time });
}
function whoHtml(id) {
    const p = byId(id);
    if (!p) return '';
    const me = meIn(p), l = [...p.people].sort((a, b) => (b[0] === p.h) - (a[0] === p.h) || (b[0] === me) - (a[0] === me) || nameOf(p, a[0]).localeCompare(nameOf(p, b[0])));
    const v = LB().voiceIn(p.lobby);
    return `<div class="fclbMh">${E(T('Watch party'))}<em>${l.length}</em></div>` +
        l.map(([pk, x]) => { const s = status(p, pk, x); return `<div class="fclbM fcrmV fcptV">${LB().face(p.lobby, pk, x.n, 24)}<span class="nm">${E(nameOf(p, pk))}</span>${pk === p.h ? `<i class="h">${E(T('Host'))}</i>` : ''}${s ? `<small>${E(s)}</small>` : ''}</div>`; }).join('') +
        `<div class="fcptVc">${fc.ui.icon('speaker')}<span>${E(v.n ? fc.t.plural(v.n, '{n} in voice', '{n} in voice') : T('Nobody in voice'))}</span>` +
        (v.on ? btn(v.muted ? 'Unmute' : 'Mute', 'pt-mute', v.muted ? 'danger' : 'sec') + btn('Leave voice', 'pt-voff', 'sec') : btn('Join voice', 'pt-von', 'sec')) + '</div>';
}
function split(p, c) {
    const me = p.replay && !p.show ? myGap(p) : null, t = now(), on = [];
    let held = 0;
    c.msgs.forEach(m => { if (m.pk !== c.pk && me && waits(m.pt, p, me, t)) held++; else on.push(m); });
    return { on, held };
}
function chatHead(id) { const p = byId(id), c = p && LB().chat(p.lobby, 0); return c ? `<b>${E(c.name)}</b><small>${E(T('Private'))}</small>` : ''; }
function logHtml(id) {
    const p = byId(id), c = p && LB().chat(p.lobby, 100);
    if (!c) return '';
    const { on, held } = split(p, c);
    if (!on.length && !held) return `<div class="fcrmQ">${fc.ui.icon('chat')}<b>${E(T('No messages yet'))}</b><p>${E(T('Only the people in this chat can read it.'))}</p></div>`;
    return on.map(m => `<div class="fcrmM ln${m.only ? ' stk' : ''}"><span class="a" style="--c:${fc.data.hashColor(m.real)}">${E(m.n)}</span>${m.html}</div>`).join('') +
        (held ? `<div class="fcptHeld">${fc.ui.icon('clock')}<span>${E(fc.t.plural(held, '{n} message is about something you haven’t seen yet. It shows when you get there.', '{n} messages are about something you haven’t seen yet. They show when you get there.'))}</span>${btn('Show now', 'pt-show', 'sec')}</div>` : '');
}
const count = (id) => { const p = byId(id), c = p && LB().chat(p.lobby, 100); const o = c && split(p, c).on; return o && o.length ? o[o.length - 1].id : ''; };
// why you can't write -> '' or the reason
function noWrite(id) {
    const p = byId(id), c = p && LB().chat(p.lobby, 0);
    return !c || c.off === 'gone' ? N_('This chat is closed') : c.off === 'muted' ? N_('A moderator muted you') : '';
}
function say(id, text) {
    const p = byId(id), me = p && p.people.get(meIn(p));
    if (!p) return false;
    const f = p.replay && me && me.st === 'p' && me.run === p.run && frame ? Math.round(frame.f + (now() - frame.at) * FPS / 1000) : 0;
    let x = String(text || '');
    const em = mod('emoji');
    if (em && em.convertShortcodes) { try { x = String(em.convertShortcodes(x) || x); } catch (e) { /* as typed */ } }
    return !!LB().say(p.lobby, x, f ? { i: p.id, r: p.run, f } : null);
}
// over the game's spot, before it starts. look: the two players' faces, from the room
function stageHtml(id, look) {
    const p = byId(id);
    if (!p) return '';
    if (p.goAt) return `<div class="fcrmLoad fcptGo">${look}<div class="num" role="timer">${Math.max(1, Math.ceil((p.goAt - now()) / 1000))}</div><p>${E(T('Starting for everyone'))}</p></div>`;
    const h = isHost(p), n = p.people.size;
    return `<div class="fcrmLoad fcptGo">${look}${faces(p, 40, 8)}<b class="hd">${E(n < 2 ? T('Waiting for people to join') : fc.t.plural(n, '{n} person is here', '{n} people are here'))}</b>` +
        `<p>${E(h ? T('The replay starts for everyone at the same moment.') : T('Starts when {name} presses Start.', { name: nameOf(p, p.h) }))}</p>` +
        `<div class="b">${h ? fc.ui.btn('Start for everyone', { act: 'pt-start', icon: 'play' }) : ''}${fc.ui.btn('Leave', { kind: 'sec', act: 'wr-leave' })}</div></div>`;
}
// the end of a replay -> { text, btn }
function endHtml(id) {
    const p = byId(id);
    if (!p || !p.replay) return null;
    return isHost(p) ? { text: '', btn: fc.ui.btn('Watch again together', { act: 'pt-again', icon: 'refresh' }) } : { text: T('{name} picks what’s next.', { name: nameOf(p, p.h) }), btn: '' };
}
const infoHtml = (id) => { const p = byId(id); return p && p.replay && isHost(p) && p.st === 'on' && mySt() !== 'e' ? btn('Start over', 'pt-again', 'sec', 'refresh', { title: 'From the beginning, for everyone in the watch party' }) : ''; };

// "Watch with a lobby": which one
function pick(a, url, names) {
    const l = LB().targets().slice(0, 14);
    if (!l.length) { fc.ui.toast(T('You have no lobbies or DMs yet'), { icon: 'users', sub: T('Make a private lobby with the + on the left, or add a friend.') }); return; }
    const row = (t) => ({ label: t.label, icon: t.kind === 'lobby' ? 'lock' : t.kind === 'group' ? 'users' : 'at', fn: () => together(t.id, url, names, true) });
    const lob = l.filter(t => t.kind === 'lobby').map(row), rest = l.filter(t => t.kind !== 'lobby').map(row);
    fc.ui.menu(a, lob.concat(lob.length && rest.length ? ['sep'] : [], rest), { side: 'top' });
}
function click(act, el, lobby) {
    const p = lobby ? parties.get(lobby) : mineP();
    if (act === 'pt-link') { const ln = el.closest('.ln'); together(lobby, el.dataset.url, namesIn(ln && ln.querySelector('.tx') ? ln.querySelector('.tx').textContent : '')); return; }
    if (!p) return;
    if (act === 'pt-join') join(p);
    else if (act === 'pt-end') fc.ui.confirm(T('End the watch party?'), T('It stops for everyone. Each person’s own room stays open.'), { ok: T('End it'), cancel: T('Keep watching') }).then(yes => { if (yes && byId(p.id)) end(p); });
    else if (act === 'pt-start') startAll(p);
    else if (act === 'pt-again') startAll(p, true);
    else if (act === 'pt-show') { p.show = true; WR().refresh(); }
    else if (act === 'pt-mute') { LB().muteVoice(); WR().refresh(); }
    else if (act === 'pt-von') LB().joinVoice(p.lobby);
    else if (act === 'pt-voff') { LB().leaveVoice(); WR().refresh(); }
}

const CSS = `
.fclbPty:empty { display: none; }
.fclbPty { flex: none; padding: 10px 16px 0; }
.fcptCard { display: flex; align-items: center; padding: 10px 12px; border-radius: var(--fc-r2); background: var(--fc-s1); }
.fcptCard > .fc-ic { flex: none; width: 20px; height: 20px; margin-right: 12px; color: var(--fc-success); }
.fcptCard .tx { flex: 1; min-width: 0; }
.fcptCard .tx b, .fcptCard .tx small { display: block; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.fcptCard .tx b { color: var(--fc-head); font: 600 var(--fc-fs-chat)/1.3 var(--fc-font); }
.fcptCard .tx small { color: var(--fc-muted); font: var(--fc-fs-ui)/1.35 var(--fc-font); }
.fcptCard .fc-btn { flex: none; margin-left: 8px; }
.fcptF { flex: none; display: inline-flex; align-items: center; margin-left: 12px; }
.fcptF > span { line-height: 0; border-radius: 50%; box-shadow: 0 0 0 2px var(--fc-s1); }
.fcptF > span + span { margin-left: -6px; }
.fcptF em { margin-left: 6px; color: var(--fc-muted); font: 500 var(--fc-fs-ui)/1 var(--fc-font); }
.fcptL { margin: 6px 0 2px; }

.fcptV { cursor: default; }
.fcptV .h { flex: none; margin-left: 6px; padding: 0 5px; border-radius: 3px; background: var(--fc-s4); color: var(--fc-text); font: 600 var(--fc-fs-xs)/16px var(--fc-font); }
.fcptV small { flex: none; margin-left: 8px; font-variant-numeric: tabular-nums; }
.fcptVc { display: flex; align-items: center; padding: 6px 8px 0; color: var(--fc-muted); font: var(--fc-fs-ui)/1.3 var(--fc-font); }
.fcptVc .fc-ic { flex: none; width: 16px; height: 16px; margin-right: 8px; }
.fcptVc span { flex: 1; min-width: 0; }
.fcptVc .fc-btn { flex: none; margin-left: 6px; }
.fcrm .fcrmM.ln .tx { word-wrap: break-word; overflow-wrap: anywhere; }
.fcrm .fcrmM.ln .fclbEmb .fcxEmbed, .fcrm .fcrmM.ln .fclbEmb img, .fcrm .fcrmM.ln .fclbEmb video { max-width: 100% !important; box-sizing: border-box; }
.fcrm .fcrmM.ln .fclbEmb img, .fcrm .fcrmM.ln .fclbEmb video { max-height: 200px !important; }
.fcrm .fcrmM.ln.stk .fclbEmb img { max-width: 120px !important; max-height: 120px !important; }
.fcrm .fcrmM.ln.only > .tx { display: none; }
.fcrm .fcrmM.ln .fclbA.gone { display: none; }
.fcrm .fcrmM.ln .je { font-size: 28px; line-height: 1.2; }
.fcptHeld { display: flex; align-items: center; margin: 8px 0; padding: 10px; border-radius: var(--fc-r2); background: var(--fc-s1); color: var(--fc-muted); font: var(--fc-fs-ui)/1.4 var(--fc-font); }
.fcptHeld .fc-ic { flex: none; width: 16px; height: 16px; margin-right: 8px; }
.fcptHeld span { flex: 1; min-width: 0; }
.fcptHeld .fc-btn { flex: none; margin-left: 8px; }

.fcptGo { display: flex; flex-direction: column; align-items: center; }
.fcptGo .f { width: 100%; }
.fcptGo .fcptF { margin: 0 0 14px; }
.fcptGo .fcptF > span + span { margin-left: -8px; }
.fcptGo .hd { margin-bottom: 6px; color: var(--fc-head); font: 600 var(--fc-fs-xl)/1.25 var(--fc-font); }
.fcptGo .num { margin-bottom: 8px; color: var(--fc-head); font: 400 96px/1 'FC Display', var(--fc-font); font-variant-numeric: tabular-nums; }
`;

/* ------------------------------------------------------------------ module */

function start(f) {
    fc = f;
    fc.ui.style('fcptStyle', CSS);
    timers.push(setInterval(() => { try { tick(); } catch (e) { fc.log.warn('party', e.message); } }, 1000));
    fc.on('lobbies:changed', () => { if (mineP()) WR().refresh(); });
    fc.own(() => { timers.forEach(clearInterval); timers = []; parties.clear(); fc.ui.style('fcptStyle', null); });
    return api;
}

const api = {
    // lobbies.js
    hear, cardHtml, linkHtml, click, together, can: (u) => !!can(u),
    showing: (lobby) => { const p = parties.get(lobby); return !!(p && p.mine && WR().shown()); },
    // watch-room.js
    pick, put, left, fast, whoHtml, chatHead, logHtml, last: count, noWrite, say, stageHtml, endHtml, infoHtml,
    placeholder: (id) => { const p = byId(id), c = p && LB().chat(p.lobby, 0); return c ? T('Message {lobby}', { lobby: c.name }) : ''; },
    size: (id) => { const p = byId(id); return p ? p.people.size : 0; },
    canPick: () => !!LB() && LB().targets && LB().targets().length > 0,
    fill: (log) => LB().fill(log),
    frame: (n) => { frame = { f: n, at: now() }; },
    // the tests and the harness
    _of: (lobby) => parties.get(lobby) || null, _tick: tick, _start: startAll, _join: join, _end: end,
    _demo(lobby, o) {
        demo = true;
        const p = Object.assign({ id: 'd'.repeat(16), lobby, run: 1, st: 'on', v: 1, heard: now() + 1e9, born: now(), goAt: 0, mine: false, seen: 1, ran: 1, pl: [], replay: true, quark: '1790000000001-1', u: 'https://replay.fightcade.com/fbneo/sfiii3nr1/1790000000001-1' }, o);
        p.people = new Map((o.people || []).map(([pk, n, st, f]) => [pk, { n, at: now() + 1e9, st: st || 'p', run: 1, f: f || 0, fAt: now() }]));
        parties.set(lobby, p);
        return p;
    }
};

module.exports = Object.assign({ id: 'watch-party', name: 'Watch parties', needs: ['lobbies', 'watch-room'], start, gapOf, waits, nextHost, wins, clock }, api);
