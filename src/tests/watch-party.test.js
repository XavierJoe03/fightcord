// node --test tests/      watch parties (4.7): the rules, and whole parties over a fake relay with the real lobbies.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const path = require('path');

const V = require('../voice.js');
const file = (n) => path.join(__dirname, '..', n);
const P0 = require('../watch-party.js');
const { parseStream, cleanText } = require('../watch-room.js');
const Q = '1790000000001-42', REPLAY = 'https://replay.fightcade.com/fbneo/sfiii3nr1/' + Q, LIVE = 'fcade://stream/fbneo/sfiii3nr1/1790000000002-7.2,7000';

test('how far apart: only in the same start, both playing, counted on from when it was measured', () => {
    const t = 1e6, x = (f, more) => Object.assign({ st: 'p', run: 1, f, at: t }, more);
    assert.equal(P0.gapOf(x(596), x(298), t), 5);
    assert.equal(P0.gapOf(x(298), x(596), t), -5);
    assert.ok(Math.abs(P0.gapOf(x(596, { at: t - 2000 }), x(596), t) - 2) < .001, 'theirs is two seconds old');
    assert.equal(P0.gapOf(x(596), x(298, { run: 2 }), t), null);
    assert.equal(P0.gapOf(x(596, { st: 'l' }), x(298), t), null);
    assert.equal(P0.gapOf(x(596), x(0), t), null);
    assert.deepEqual([P0.clock(59), P0.clock(130), P0.clock(3600)], [null, '2:10', '60:00']);
});

test('a message about what you have not seen waits, and only that one', () => {
    const p = { id: 'a'.repeat(16), replay: true, run: 2 }, me = { st: 'p', run: 2, f: 600, at: 1000 }, pt = (f, r) => ({ i: p.id, r: r || 2, f });
    assert.equal(P0.waits(pt(1200), p, me, 1000), true);
    assert.equal(P0.waits(pt(1200), p, me, 1000 + 10000), false, 'ten seconds later you are there');
    assert.equal(P0.waits(pt(640), p, me, 1000), false, 'less than a second');
    assert.equal(P0.waits(null, p, me, 1000), false, 'a normal message');
    assert.equal(P0.waits(pt(1200, 1), p, me, 1000), false, 'from before it was started over');
    assert.equal(P0.waits(pt(1200), Object.assign({}, p, { replay: false }), me, 1000), false, 'live');
    assert.equal(P0.waits(pt(1200), p, Object.assign({}, me, { st: 'e' }), 1000), false, 'yours is over');
});

test('two parties at once, and who is next: every PC says the same', () => {
    const a = { id: 'a', age: 1000 }, b = { id: 'b', age: 2000 }, old = { id: 'z', age: 60000 };
    assert.equal(P0.wins(a, b), true); assert.equal(P0.wins(b, a), false);
    assert.equal(P0.wins(old, a), true); assert.equal(P0.wins(a, old), false);
    assert.equal(P0.nextHost(['c', 'a', 'b'], 'a'), 'b'); assert.equal(P0.nextHost(['a'], 'a'), '');
});

/* ------------------------------------------------------------- whole parties */

function Relay() {
    const stored = [], conns = new Set(), all = [];
    const match = (f, ev) => (!f.kinds || f.kinds.includes(ev.kind)) && (!f['#t'] || ev.tags.some(t => t[0] === 't' && f['#t'].includes(t[1]))) && (!f.since || ev.created_at >= f.since) && (!f.until || ev.created_at <= f.until) && (!f.authors || f.authors.includes(ev.pubkey));
    const WS = () => {
        const ws = { readyState: 0, subs: new Map() }, give = (d) => setTimeout(() => { if (ws.readyState === 1 && ws.onmessage) ws.onmessage({ data: JSON.stringify(d) }); }, 0);
        ws.send = (text) => {
            const d = JSON.parse(text);
            if (d[0] === 'EVENT') { all.push(d[1]); if (d[1].kind < 20000 || d[1].kind >= 30000) stored.push(d[1]); give(['OK', d[1].id, true, '']); conns.forEach(c => c.subs.forEach((fs, id) => { if (fs.some(f => match(f, d[1]))) c.give(['EVENT', id, d[1]]); })); }
            else if (d[0] === 'REQ') { const [, id, ...fs] = d; ws.subs.set(id, fs); fs.forEach(f => stored.filter(ev => match(f, ev)).forEach(ev => give(['EVENT', id, ev]))); give(['EOSE', id]); }
            else if (d[0] === 'CLOSE') ws.subs.delete(d[1]);
        };
        ws.give = give; ws.close = () => { ws.readyState = 3; conns.delete(ws); };
        conns.add(ws); setTimeout(() => { ws.readyState = 1; if (ws.onopen) ws.onopen(); }, 0);
        return ws;
    };
    return { WS, stored, all };
}
// a Fightcord: the real lobbies.js and watch-party.js, and a room that only remembers what it was asked
function client(name, relay, o) {
    const fresh = (f) => { delete require.cache[require.resolve(file(f))]; return require(file(f)); };
    const LB = fresh('lobbies.js'), PT = o && o.old ? null : fresh('watch-party.js'), stores = {}, own = [], toasts = [], on = {}, calls = [], opened = [];
    const room = { r: null };
    const WR = {
        parseStream, cleanText, canWatch: (u) => !(o && o.noRoom) && !!parseStream(u),
        openParty: (x) => { calls.push((x.wait ? 'wait ' : 'open ') + x.url); room.r = { step: x.wait ? 'meet' : 'open', party: x.party }; return true; },
        goParty: () => { calls.push('go'); room.r.step = 'open'; }, joinParty: (id) => { calls.push('adopt'); room.r.party = id; }, dropParty: () => { calls.push('drop'); if (room.r) { if (room.r.step === 'meet') room.r = null; else room.r.party = ''; } },
        leaveAll: () => { const r = room.r; room.r = null; if (r && r.party) PT.left(r.party); }, showParty: () => calls.push('show'), shown: () => !!room.r, refresh() {}, state: () => (room.r ? Object.assign({ halt: false, over: false }, room.r) : null)
    };
    const mods = { lobbies: LB, 'watch-party': PT, 'watch-room': WR };
    const fc = {
        config: (id, d) => stores[id] || (stores[id] = { data: JSON.parse(JSON.stringify(d)), save() {}, saveNow() {} }), own: (f) => own.push(f), watch() {}, emit: (e, x) => { if (on[e]) on[e](x); }, on: (e, f) => { on[e] = f; },
        settings: { section() {}, block() {}, refresh() {} }, modules: { get: (id) => mods[id] || null },
        t: Object.assign((s, v) => String(s).replace(/\{(\w+)\}/g, (m, k) => (v && v[k] != null ? v[k] : m)), { plural: (n, a, b) => (n === 1 ? a : b).replace('{n}', n), locale: () => 'en-US' }),
        fmt: { esc: String, short: String }, data: { hashColor: () => '#fff', avatarUrl: () => '', artUrl: () => '' }, sound: { tone() {}, duck() {}, notify: () => false },
        log: Object.assign(() => {}, { warn: (...a) => { throw new Error(a.join(' ')); } }),
        ui: { style() {}, toast: (t, x) => { toasts.push([t, x || {}]); return { close() {} }; }, header: { place() {} }, icon: () => '', avatar: (n) => n, btn: (l, x) => '[' + (x.act || l) + ']', confirm: () => Promise.resolve(true) },
        app: { me: () => name, user: (n) => [n, (o && o.user) || null], users: () => ({}), status: () => 'on', isMe: (n) => n === name, inMatch: () => !!(o && o.busy), joinedChannels: () => [], activeChannel: () => null, activeChannelId: () => '', channel: () => null, root: () => null, openReplay: (u) => opened.push(u), openUri: (u) => opened.push(u) }
    };
    const was = global.WebSocket;
    global.WebSocket = function (url) { if (url !== 'wss://nos.lol') throw new Error('offline'); return relay.WS(url); };
    try { LB.start(fc); } finally { global.WebSocket = was; }
    if (PT) PT.start(fc);
    return { LB, PT, room, calls, toasts, opened, said: (re) => toasts.some(t => re.test(t[0])), stop: () => own.forEach(f => f()) };
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function until(fn, what) { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > 8000) throw new Error('waited for ' + what); await sleep(25); } }
async function lobby(relay, names, opts) {
    const all = names.map((n, i) => client(n, relay, opts && opts[i]));
    await sleep(40);
    const id = all[0].LB.create('Friday', 'SF3', 'sfiii3nr1').id, code = all[0].LB.code(id);
    for (const c of all.slice(1)) assert.ok(c.LB.join(await c.LB.lookup(code)));
    await until(() => all.every(c => c.LB._room(id).active().length === names.length), 'everyone in the lobby');
    return { id, all, stop: () => all.forEach(c => c.stop()) };
}

test('a replay together: the card, joining, Start, who is ahead, a message that waits, the host leaves, the end', async () => {
    const relay = Relay(), { id, all: [ann, ben, cy, old], stop } = await lobby(relay, ['Ann', 'Ben', 'Cy', 'Dee'], [null, null, null, { old: true }]);
    const pk = (c) => c.LB._me(id), of = (c) => c.PT._of(id);
    try {
        assert.equal(ann.PT.together(id, REPLAY, ['Kai', 'Lou']), true);
        assert.deepEqual(ann.calls, ['wait ' + REPLAY], 'nothing starts yet');
        await until(() => of(ben) && of(cy), 'the card');
        assert.match(ben.PT.cardHtml(id), /Kai vs Lou[^]*Watch party[^]*starts when Ann presses Start[^]*pt-join/);
        assert.doesNotMatch(ben.PT.cardHtml(id), /pt-end/, 'only the host or a moderator');
        assert.ok(ben.said(/Ann started a watch party/));
        // an older Fightcord: the link, as a normal message, and nothing else
        await until(() => old.LB._room(id).visible().some(m => m.x === 'Watch party: Kai vs Lou ' + REPLAY), 'the link');

        ben.PT.click('pt-join', null, id);
        assert.deepEqual(ben.calls, ['wait ' + REPLAY]);
        await until(() => of(ann).people.size === 2, 'Ben is in');
        assert.match(ann.PT.stageHtml(of(ann).id, ''), /2 people are here[^]*pt-start/);
        assert.doesNotMatch(ben.PT.stageHtml(of(ben).id, ''), /pt-start/);
        ben.PT._start(of(ben)); assert.equal(of(ben).st, 'wait', 'only the host starts it');

        ann.PT.click('pt-start', null, '');
        await until(() => of(ben).goAt, 'the countdown');
        assert.ok(Math.abs(of(ben).goAt - of(ann).goAt) < 400, 'at the same moment, whatever the clocks say');
        [ann, ben].forEach(c => { of(c).goAt = Date.now() - 1; assert.equal(c.PT.fast(), true); });
        assert.deepEqual([ann.calls.slice(-1), ben.calls.slice(-1)], [['go'], ['go']]);

        // both run, Ann 10 seconds further
        ann.room.r.step = ben.room.r.step = 'live'; ann.PT.frame(1200); ben.PT.frame(604); ann.PT._tick(); ben.PT._tick();
        await until(() => /10 s ahead of you/.test(ben.PT.whoHtml(of(ben).id)) && /10 s behind you/.test(ann.PT.whoHtml(of(ann).id)), 'the gap');
        await sleep(520);                                               // (lobbies take one message every half second)
        assert.ok(ann.PT.say(of(ann).id, 'THAT PARRY'));
        await until(() => /1 message is about something/.test(ben.PT.logHtml(of(ben).id)), 'a message that waits');
        assert.doesNotMatch(ben.PT.logHtml(of(ben).id), /THAT PARRY/);
        assert.match(ann.PT.logHtml(of(ann).id), /THAT PARRY/, 'your own always shows');
        ben.PT.frame(1190); ben.PT._tick();
        assert.match(ben.PT.logHtml(of(ben).id), /THAT PARRY/, 'and there it is');

        // Cy comes late: from the start, and hears how far the others are
        cy.PT._join(of(cy));
        assert.deepEqual(cy.calls, ['open ' + REPLAY]);
        assert.ok(cy.said(/The others are 20 s into the replay|already started/));
        await until(() => of(ann).people.size === 3 && of(ben).people.size === 3, 'Cy is in');

        // the host starts it over
        ann.PT.click('pt-again', null, '');
        await until(() => ben.calls.slice(-1)[0] === 'wait ' + REPLAY && cy.calls.slice(-1)[0] === 'wait ' + REPLAY, 'back to the countdown');
        assert.equal(of(ben).run, 2);

        // the host leaves: the same next host everywhere, and that one can start
        const next = [pk(ben), pk(cy)].sort()[0], n = next === pk(ben) ? ben : cy, m = n === ben ? cy : ben;
        ann.PT.left(of(ann).id); ann.room.r = null;
        await until(() => of(ben).h === next && of(cy).h === next && of(ann).h === next, 'a new host');
        assert.ok(n.said(/You’re the host/)); assert.equal(of(ann).mine, false);
        assert.match(ann.PT.cardHtml(id), /pt-end[^]*pt-join/, 'Ann owns the lobby: she can still end it, or join again');

        // a moderator ends it
        ann.PT._end(of(ann));
        await until(() => !of(ben) && !of(cy), 'the end');
        assert.ok(ben.said(/Ann ended the watch party/)); assert.equal(m.calls.slice(-1)[0], 'drop');
        assert.equal(require('./sealed.js').leak(relay.all, ['Kai', REPLAY, 'pty', 'THAT PARRY']), '', 'the relays only see sealed messages');
        assert.ok(!relay.stored.some(ev => ev.kind === 25052), 'nothing about it is kept');
    } finally { stop(); }
});

test('live matches start at once; the host puts on the next one; nobody else can; someone who does not answer is gone', async () => {
    const { id, all: [ann, ben, cy], stop } = await lobby(Relay(), ['Ann', 'Ben', 'Cy'], [null, null, { noRoom: true }]);
    const of = (c) => c.PT._of(id);
    try {
        ann.room.r = { step: 'live', party: '' };
        assert.equal(ann.PT.together(id, LIVE, ['Kai', 'Lou'], true), true);
        assert.deepEqual(ann.calls, ['adopt'], 'the match you watch goes on');
        await until(() => of(ben), 'the card'); ben.PT._join(of(ben));
        assert.deepEqual(ben.calls, ['open ' + LIVE]);
        await until(() => of(ann).people.size === 2, 'Ben is in');
        // no rooms on this PC: Join opens it the old way
        await until(() => of(cy), 'the card there too'); cy.PT.click('pt-join', null, id);
        assert.deepEqual([cy.opened, cy.calls, of(cy).mine], [[LIVE], [], false]);
        assert.equal(ben.PT.put(REPLAY, []), false, 'Ben is not the host');
        assert.equal(ann.PT.put(LIVE, []), false, 'the same match again');
        assert.equal(ann.PT.put('fcade://stream/fbneo/sfiii3nr1/' + Q + '.7,7100', ['Mo', 'Ned']), true);
        await until(() => ben.calls.slice(-1)[0] === 'wait ' + REPLAY, 'the replay, waiting');
        assert.ok(ben.said(/Ann put on Mo vs Ned/));
        assert.equal(ben.PT.together(id, LIVE, []), false); assert.ok(ben.said(/Only Ann can put something on/));
        // Ann's PC went off without a word
        of(ben).people.get(ann.LB._me(id)).at -= 60000; of(ben).heard -= 60000; const t = of(ben).id; ann.stop();
        ben.PT._tick();
        assert.equal(of(ben).h, ben.LB._me(id)); assert.equal(of(ben).people.size, 1); assert.equal(of(ben).id, t);
    } finally { stop(); }
});

test('what it does not take: strangers’ words, links to elsewhere, your own set, a match while you play', async () => {
    const relay = Relay(), { id, all: [ann, ben], stop } = await lobby(relay, ['Ann', 'Ben'], [{ user: { playing: { quarkId: '1790000000002-7' } } }, {}]);
    try {
        const pk = 'b'.repeat(64), base = { t: 'pty', id: 'c'.repeat(16), v: 1, h: pk, n: 'Mal', u: REPLAY, pl: ['<b>x</b>', 'y'.repeat(200)], run: 1, st: 'wait', age: 0, me: ['r', 0, 0] };
        const tries = [[{}, false], [{ u: 'https://evil.test/x' }], [{ u: 'fcade://direct/fbneo/sfiii3nr1/' + Q }], [{ u: REPLAY.replace('fbneo', 'flycast') }], [{ h: 'd'.repeat(64) }], [{ st: 'boom' }], [{ run: 0 }], [{ id: 'nope' }], [{ run: 1.5 }]];
        tries.forEach(([more, ok]) => { ben.PT.hear(id, pk, Object.assign({}, base, more), () => ok !== false); assert.equal(ben.PT._of(id), null, JSON.stringify(more)); });
        ben.PT.hear(id, pk, base, () => true);
        assert.equal(ben.PT._of(id).pl[1].length, 40);
        // someone else can't speak for the host, end it, or hand it on
        const other = 'e'.repeat(64);
        ben.PT.hear(id, other, Object.assign({}, base, { h: other, v: 9, st: 'go' }), () => true);
        ben.PT.hear(id, other, { t: 'pty-x', id: base.id }, () => true);
        ben.PT.hear(id, other, { t: 'pty-out', id: base.id, to: other }, () => true);
        assert.deepEqual([ben.PT._of(id).h, ben.PT._of(id).st], [pk, 'wait']);
        ben.PT.hear(id, pk, { t: 'pty-x', id: base.id }, () => false);
        assert.ok(ben.PT._of(id), 'not signed by them');
        ben.PT.hear(id, pk, { t: 'pty-x', id: base.id }, () => true);
        assert.equal(ben.PT._of(id), null);
        ben.PT.hear(id, pk, base, () => true);
        assert.equal(ben.PT._of(id), null, 'over is over: an old message doesn’t bring it back');
        assert.equal(ann.PT.together(id, LIVE, []), false, 'your own running set');
        assert.match(ann.PT.linkHtml('look ' + REPLAY + ' wow'), /pt-link/); assert.equal(ann.PT.linkHtml('look https://evil.test/' + Q), '');
    } finally { stop(); }
});

test('your own set starts: you’re out of the party, and it goes on for the others', async () => {
    const opt = {}, { id, all: [ann, ben], stop } = await lobby(Relay(), ['Ann', 'Ben'], [opt, {}]);
    try {
        ann.PT.together(id, LIVE, ['Kai', 'Lou']); await until(() => ben.PT._of(id), 'the card'); ben.PT._join(ben.PT._of(id));
        await until(() => ann.PT._of(id).people.size === 2, 'Ben is in');
        opt.busy = true; ann.PT._tick();
        assert.equal(ann.PT._of(id).mine, false); await until(() => ben.PT._of(id).h === ben.LB._me(id), 'Ben is the host');
    } finally { stop(); }
});

test('removed from the lobby: out of its watch party too', async () => {
    const { id, all: [ann, ben], stop } = await lobby(Relay(), ['Ann', 'Ben']);
    try {
        ann.PT.together(id, REPLAY, ['Kai', 'Lou']); await until(() => ben.PT._of(id), 'the card'); ben.PT._join(ben.PT._of(id));
        const c = ben.LB.chat; ben.LB.chat = (...a) => Object.assign(c(...a), { off: 'gone' });
        ben.PT._tick();
        assert.equal(ben.PT._of(id), null); assert.equal(ben.calls.pop(), 'drop'); assert.ok(ben.said(/not in this lobby any more/));
    } finally { stop(); }
});
