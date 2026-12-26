// node --test tests/      3rd Strike set review (set-review.js + fight-stats.js, 4.4)
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../set-review.js');
const F = require('../fight-stats.js');

const t = Object.assign((s, v) => String(s).replace(/\{(\w+)\}/g, (m, k) => (v && v[k] != null ? v[k] : m)),
    { plural: (n, a, b) => t(n === 1 ? a : b, { n }), locale: () => 'en-US' });
// lines -> rounds, the way the reader sends them
function read(...lines) { const x = F.Rounds(); lines.forEach(l => (typeof l === 'string' ? x.event(...[l.slice(0, -1), +l.slice(-1)]) : x.round(l))); return x.list; }
const end = (l1, l2, n, w) => ({ l1, l2, n: n == null ? 1500 : n, w: w == null ? 1 : w });

test('rounds: each event belongs to the round it happened in, for both players', () => {
    const r = read('parry1', 'parry1', 'super2', end(0, 40), 'red2', 'perfect2', end(0, 160));
    assert.equal(r.length, 2);
    assert.deepEqual(r[0], { l: [0, 40], n: 1500, w: true, k: [[2, 0, 0, 0], [0, 0, 1, 0]] });
    assert.deepEqual(r[1].k, [[0, 0, 0, 0], [0, 1, 0, 1]]);
});

test('rounds: the end of a round nobody saw is no round', () => {
    assert.equal(read(end(0, 0, 0, 0)).length, 0, 'the reader reports one when it finds the game between two rounds');
    assert.equal(read(end(0, 0, 0, 0), end(0, 0, 900, 1)).length, 1, 'a double KO is one');
});

test('rounds: a break in the middle keeps the counts; a set someone quits has no last round', () => {
    const r = read('parry1', end(120, 90, 600), 'parry1', end(100, 0, 700));
    assert.equal(r.length, 1);
    assert.equal(r[0].k[0][0], 2);
    assert.equal(r[0].n, 1300);
    assert.equal(read('parry1', end(120, 90, 600)).length, 0);
    assert.equal(read(end(120, 90, 6000)).length, 1, 'time over is a real end');
    assert.equal(read(end(0, 50, 300, 0))[0].w, false, 'joined halfway');
});

test('pack: you first, whichever side you were on', () => {
    const r = read('parry1', 'super2', end(0, 40));
    assert.deepEqual(R.pack(r, 1)[0], [0, 40, 1500, 1, 1, 0, 0, 0, 0, 0, 1, 0]);
    assert.deepEqual(R.pack(r, 2)[0], [40, 0, 1500, 1, 0, 0, 1, 0, 1, 0, 0, 0]);
    assert.equal(R.outcome(R.pack(r, 2)[0]), 'won');
});

const W = [80, 0, 1500, 1, 2, 0, 1, 0, 1, 0, 0, 0], L = [0, 80, 1500, 1, 0, 0, 0, 0, 3, 1, 1, 0], D = [0, 0, 1500, 1, 0, 0, 0, 0, 0, 0, 0, 0];
test('games: two rounds each, and only shown as games when they match the score', () => {
    assert.deepEqual(R.games([W, L, W, L, L]).list.map(g => [g.rounds.length, g.result]), [[3, 'won'], [2, 'lost']]);
    assert.equal(R.complete({ r: [W, L, W, L, L] }, 1, 1), true);
    assert.equal(R.complete({ r: [W, L, W, L, L] }, 2, 1), false, 'a game is missing');
    assert.equal(R.complete({ r: [W, L, W, L] }, 1, 1), false, 'a round is missing');
    assert.equal(R.complete({ r: [W, W] }, 0, 1), false, 'the wrong player won');
    assert.equal(R.complete({ r: [W, W] }, null, null), false);
    const half = W.slice(); half[3] = 0;
    assert.equal(R.complete({ r: [half, W] }, 1, 0), false, 'joined halfway: the counts are too low');
    assert.equal(R.games([D, W]).list[0].result, 'won');
});

test('usual: only earlier sets, a round, and only with enough of them', () => {
    const list = [1, 2, 3, 4, 5].map(i => ({ q: 'q' + i, at: i, r: [W, L] }));
    const now = { q: 'x', at: 10, r: [W] };
    assert.equal(R.usual(list.slice(1), now), null);
    const u = R.usual(list.concat(now, { q: 'later', at: 20, r: [W, W, W] }), now);
    assert.equal(u.sets, 5);
    assert.equal(u.parry, 1);
    assert.equal(u.super, 0.5);
});

test('kept once each, newest first, never more than the limit', () => {
    let l = [];
    for (let i = 0; i < 5; i++) l = R.added(l, { q: 'q' + i, at: i, r: [W] }, 3);
    assert.deepEqual(l.map(x => x.q), ['q4', 'q3', 'q2']);
    assert.equal(R.added(l, { q: 'q4', at: 9, r: [W, W] }, 3).length, 3);
    assert.equal(R.valid({ q: 'a', at: 1, r: [[1]] }), false);
});

function setup(data, sets) {
    const on = {}, events = [], modals = [], toasts = [];
    const store = { data: Object.assign({ on: false, no: false, asked: 0 }, data), save() {} }, kept = { data: { list: [] }, save() {} };
    const mods = { 'fight-stats': { supported: true } };
    const fc = {
        t, config: (id) => (id === 'set-reviews' ? kept : store), own() {}, on: (n, f) => { on[n] = f; }, emit: (n, x) => events.push([n, x]),
        fmt: { esc: (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;'), num: String },
        ui: { style() {}, modal: (o) => modals.push(o), toast: (x) => toasts.push(x) }, settings: { block() {}, refresh() {} },
        app: { me: () => 'Me' }, history: { all: () => sets || [] }, modules: { get: (k) => mods[k] || null }
    };
    return { api: R.start(fc), store, kept, on, events, modals, toasts, mods };
}
const rounds = () => read('parry1', end(0, 40), end(0, 60));

test('module: keeps nothing until it’s on, and nothing without your side', () => {
    const x = setup();
    x.on['fight:set']({ quark: 'a', side: 1, rounds: rounds() });
    assert.equal(x.kept.data.list.length, 0);
    x.api.turnOn();
    x.on['fight:set']({ quark: 'a', side: 0, rounds: rounds() });
    x.on['fight:set']({ quark: 'a', side: 1, rounds: [] });
    assert.equal(x.kept.data.list.length, 0);
    x.on['fight:set']({ quark: 'a', side: 2, rounds: rounds() });
    assert.equal(x.api.has('a'), true);
    assert.equal(x.kept.data.list[0].r[0][0], 40, 'you were player 2');
});

test('module: the review names no one it doesn’t know and escapes who it does', () => {
    const x = setup({ on: true }, [{ quark: 'a', opp: '<b>Bad', mine: 1, theirs: 0 }]);
    x.on['fight:set']({ quark: 'a', side: 2, rounds: rounds() });
    assert.equal(x.api.open('nope'), false);
    assert.equal(x.api.open('a'), true);
    assert.ok(!/<b>Bad/.test(x.modals[0].body));
    assert.match(x.modals[0].body, /Game 1/);
    assert.ok(!/didn’t catch/.test(x.modals[0].body));
    x.on['fight:set']({ quark: 'b', side: 1, rounds: rounds() });
    x.api.open('b');
    assert.match(x.modals[1].body, /didn’t catch every round/, 'no score to check it against');
});

test('offered after three 3rd Strike sets at most, and never after No thanks', () => {
    const s = (q, rom) => ({ quark: q, rom: rom || 'sfiii3nr1' });
    const x = setup();
    assert.equal(x.api.offers(s('0', 'garou')), false);
    ['1', '1', '2', '3'].forEach(q => assert.equal(x.api.offers(s(q)), true));
    assert.equal(x.api.offers(s('4')), false);
    const y = setup();
    assert.equal(y.api.offers(s('1')), true);
    y.api.decline();
    assert.equal(y.api.offers(s('2')), false);
    const z = setup(); z.mods['fight-stats'].supported = false;
    assert.equal(z.api.offers(s('1')), false, 'not on Linux');
    assert.equal(z.api.on(), false);
});

test('fight-stats hands over the set, both sides, only when it knows yours', () => {
    const sent = [];
    let match = null;
    const fc = { config: () => ({ data: { enabled: true, events: [], base: null, status: null }, save() {} }), on() {}, tick() {}, own() {}, log() {}, t,
        emit: (n, e) => { if (n === 'fight:set') sent.push(e); }, settings: { refresh() {} }, modules: { get: () => null }, emu: { match: () => match }, app: { me: () => 'Me' } };
    const api = F.start(fc);
    const play = () => { api._fake('q1'); ['{"e":"ready","off":1}', '{"e":"parry","p":1,"f":9}', '{"e":"round","l1":0,"l2":30,"n":900,"w":1}'].forEach(api._line); api._end(); };
    match = { p1: { name: 'A' }, p2: { name: 'B' } };
    play();
    assert.equal(sent.length, 0, 'watching');
    match = { p1: { name: 'A' }, p2: { name: 'me' } };
    play();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].side, 2);
    assert.deepEqual(sent[0].rounds[0].k[0], [1, 0, 0, 0]);
});
