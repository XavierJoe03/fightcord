// node --test tests/      the scout card when Fightcade's API is slow or doesn't answer
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../fightcord-core.js')._test;
const scout = require('../scout.js');

const ranks = { Them: 5, me: 4, New: 0 };
let answer = () => Promise.reject(new Error('Fightcade API timed out'));
const asked = [];
const sets = [{ at: 1000, opp: 'Them', result: 'won' }, { at: 3000, opp: 'Them', result: 'won' }, { at: 2000, opp: 'Them', result: 'lost' }];
const nothing = () => {};
const fc = {
    config: (id, d) => ({ data: Object.assign({}, d), save: nothing }), own: nothing, on: nothing, tick: nothing, watch: nothing, hook: nothing, command: nothing,
    t: Object.assign((s, v) => s.replace(/\{(\w+)\}/g, (m, k) => (v && k in v ? v[k] : m)), { plural: (n, a, b) => (n === 1 ? a : b) }),
    fmt: core.fmt, data: core.data, modules: { get: () => null }, elo: { value: () => null },
    app: { me: () => 'me', isMe: (n) => n === 'me', activeGameId: () => 'sfiii3nr1', userInfo: (n) => ({ rank: ranks[n] || 0 }), channel: () => null },
    history: { vs: (n) => sets.filter(s => s.opp === n), recordVs: (n) => core.data.recordOf(sets.filter(s => s.opp === n)) },
    api: { cachedBoard: () => null, request: (body, o) => { asked.push([body.req, body.username, o.priority]); return answer(body); } },
    ui: { stats: (l) => l.map(x => x.label + '=' + x.value + '|' + (x.sub || '')).join(';'), tag: (r) => 'R' + r, warn: () => '', btn: (t, o) => '[' + t + ':' + o.act + ']', skeleton: () => 'skel', style: nothing }
};
const real = { document: global.document, window: global.window };
global.document = { addEventListener: nothing, removeEventListener: nothing, querySelectorAll: () => [], documentElement: { classList: { contains: () => false } } };
global.window = { addEventListener: nothing, removeEventListener: nothing };
// (anything else start() registers is not what this is about)
scout.start(new Proxy(fc, { get: (o, k) => (k in o ? o[k] : new Proxy(nothing, { get: (t, p) => (p === 'then' ? undefined : nothing), apply: () => undefined })) }));
Object.assign(global, real);

const user = (n) => ({ user: { name: n, gameinfo: { sfiii3nr1: { rank: ranks[n], num_matches: 900 } } } });
const quarks = { results: { results: [{ ranked: 3, date: 5000, gameid: 'sfiii3nr1', players: [{ name: 'Them', score: 3 }, { name: 'Ken', score: 1 }] }] } };

test('nothing came: rank, odds and your own record still show, with one line and a button', async () => {
    const d = await scout.scoutData('Them');
    assert.equal(d.missing, 'all');
    assert.equal(d.error, undefined);
    assert.ok(d.elo && d.odds, 'estimated from the ranks Fightcade already sent');
    assert.deepEqual([d.h2h.w, d.h2h.l, +d.h2h.last], [2, 1, 3000]);
    const html = scout.sectionsHtml('Them', d);
    assert.match(html, /Vs you=2–1/);
    assert.match(html, /Form=—\|;?/);
    assert.doesNotMatch(html, /No recent sets|timed out/);
    assert.match(html, /didn’t answer.*\[Try again:scout-retry\]/);
});

test('someone new and nothing came: it does not claim this is the first time', async () => {
    const html = scout.sectionsHtml('New', await scout.scoutData('New'));
    assert.match(html, /Vs you=—/);
    assert.doesNotMatch(html, /first time/);
});

test('only their sets are missing', async () => {
    answer = (b) => (b.req === 'getuser' ? Promise.resolve(user(b.username)) : Promise.reject(new Error('x')));
    const d = await scout.scoutData('Them');
    assert.equal(d.missing, 'sets');
    assert.equal(d.game.matches, 900);
});

test('everything came: no line, and your own record fills in when their latest sets have none against you', async () => {
    answer = (b) => Promise.resolve(b.req === 'getuser' ? user(b.username) : quarks);
    asked.length = 0;
    const d = await scout.scoutData('Them', null, { priority: 'normal' });
    assert.equal(d.missing, '');
    assert.deepEqual([d.form.w, d.form.l, d.h2h.w, d.h2h.l], [1, 0, 2, 1]);
    assert.ok(asked.every(a => a[2] === 'normal'));
    assert.doesNotMatch(scout.sectionsHtml('Them', d), /didn’t answer|slow to answer/);
});

test('a slow answer: what is known shows after 3 seconds, then the rest', async () => {
    answer = (b) => new Promise(r => setTimeout(() => r(b.req === 'getuser' ? user(b.username) : quarks), 3300));
    const early = [];
    const d = await scout.scoutData('Them', null, { early: (x) => early.push(x) });
    assert.equal(early.length, 1);
    assert.match(scout.sectionsHtml('Them', early[0]), /slow to answer/);
    assert.equal(d.missing, '');
});
