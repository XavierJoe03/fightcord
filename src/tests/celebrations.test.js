// node --test tests/      3.9: which moments a finished set is worth (celebrations.js), and a new best ELO (progress.js)
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const C = require('../celebrations.js');
const P = require('../progress.js');

const set = (result, opp, at) => ({ result, opp: opp || 'Zig', at: at || 0 });

test('win streaks: 3, 5, 10, then every 5; a set without a result doesn’t break one', () => {
    assert.equal(C.winRun([set('lost'), set('won'), set('won'), set('won')]), 3);
    assert.equal(C.winRun([set('won'), set('won'), set(null), set('won')]), 3, 'unknown result: still going');
    assert.equal(C.winRun([set('won'), set('draw')]), 0, 'a draw ends it');
    const wins = (n) => Array.from({ length: n }, () => set('won'));
    assert.deepEqual(C.streakMoment(wins(3)), { kind: 'streak', n: 3 });
    assert.equal(C.streakMoment(wins(4)), null);
    assert.deepEqual(C.streakMoment(wins(5)), { kind: 'streak', n: 5 });
    assert.deepEqual(C.streakMoment(wins(10)), { kind: 'streak', n: 10 });
    assert.equal(C.streakMoment(wins(12)), null);
    assert.deepEqual(C.streakMoment(wins(15)), { kind: 'streak', n: 15 });
});

test('nemesis: your first set win vs someone who beat you 3+ times', () => {
    const before = [set('lost', 'Boss'), set('lost', 'boss'), set('lost', 'Boss'), set('won', 'Other')];
    assert.deepEqual(C.nemesisMoment(before, set('won', 'Boss')), { kind: 'nemesis', opp: 'Boss', lost: 3 });
    assert.equal(C.nemesisMoment(before.slice(1), set('won', 'Boss')), null, 'only 2 losses');
    assert.equal(C.nemesisMoment(before.concat(set('won', 'Boss')), set('won', 'Boss')), null, 'not the first win');
    assert.equal(C.nemesisMoment(before, set('lost', 'Boss')), null);
});

test('one set, several moments: the biggest first', () => {
    const before = [set('lost', 'Boss'), set('lost', 'Boss'), set('lost', 'Boss'), set('won', 'A'), set('won', 'B')];
    const s = set('won', 'Boss');
    const m = C.momentsFor({ set: s, before, session: [set('won', 'A'), set('won', 'B'), s], badgesBefore: [], badgesAfter: ['sets100'] });
    assert.deepEqual(m.map(x => x.kind), ['badge', 'nemesis', 'streak']);
    const off = C.momentsFor({ set: s, before, session: [set('won', 'A'), set('won', 'B'), s], badgesBefore: [], badgesAfter: ['sets100'], on: { badge: false, nemesis: false } });
    assert.deepEqual(off.map(x => x.kind), ['streak'], 'switched off in Settings');
    assert.deepEqual(C.momentsFor({ set: set('lost'), before: [], session: [set('lost')], badgesBefore: ['sets100'], badgesAfter: ['sets100'] }), []);
});

test('a new best ELO: real ELO only, above your best, after 3 real points', () => {
    const pts = [{ rom: 'sf', elo: 1500, est: false }, { rom: 'sf', elo: 1540, est: false }, { rom: 'sf', elo: 1520, est: false }, { rom: 'sf', elo: 1900, est: true }, { rom: 'kof', elo: 2000, est: false }];
    assert.deepEqual(P.bestElo(pts, { rom: 'sf', elo: 1550, est: false }), { rom: 'sf', elo: 1550, prev: 1540 });
    assert.equal(P.bestElo(pts, { rom: 'sf', elo: 1540, est: false }), null, 'equal is not above');
    assert.equal(P.bestElo(pts, { rom: 'sf', elo: 1600, est: true }), null, 'an estimate');
    assert.equal(P.bestElo(pts.slice(0, 2), { rom: 'sf', elo: 1600, est: false }), null, 'too early to tell');
    assert.equal(P.bestElo(pts, { rom: 'new', elo: 1600, est: false }), null);
});

test('the flames move in steps on the burning names only, and stop when they go out', () => {
    const el = () => ({ style: { backgroundPosition: '', removeProperty() { this.backgroundPosition = ''; } } });
    const row = (n) => { const name = el(); return { n, name, classList: { contains: () => false }, getAttribute() { return this.n; }, querySelector: () => name }; };
    const rows = [row('Hot'), row('Cold')], html = { still: false, classList: { contains: () => html.still } }, D = global.document;
    let ws = 4;
    const F = { config: (id, d) => ({ data: d }), ui: { style() {} }, own() {}, on() {}, tick() {}, settings: { block() {} }, history: { all: () => [], session: () => [] }, t: (s) => s, i18n: { t: (s) => s }, modules: { get: (id) => id === 'presence' ? { info: (n) => n === 'Hot' ? { ws } : null } : null }, app: { me: () => 'Me', isMe: (n) => n === 'Me', users: () => ({ Hot: {}, Cold: {} }) } };
    global.document = { documentElement: html, querySelectorAll: () => rows, querySelector: () => null };
    try {
        C.start(F); C._hot(); C._flicker();
        const a = rows[0].name.style.backgroundPosition; assert.match(a, /^-\d/); assert.equal(rows[1].name.style.backgroundPosition, '');
        C._flicker(); assert.notEqual(rows[0].name.style.backgroundPosition, a);
        rows[0].n = 'Cold'; for (let i = 0; i < 10; i++) C._flicker(); assert.equal(rows[0].name.style.backgroundPosition, '', 'the row shows someone else now');
        rows[0].n = 'Hot'; for (let i = 0; i < 10; i++) C._flicker(); assert.notEqual(rows[0].name.style.backgroundPosition, '');
        const at = rows[0].name.style.backgroundPosition; global.document.hasFocus = () => false; C._flicker(); assert.equal(rows[0].name.style.backgroundPosition, at, 'another program in front: they wait'); global.document.hasFocus = () => true;
        const W = global.window; global.window = { innerHeight: 500 }; rows[0].name.getBoundingClientRect = () => ({ width: 50, top: 900, bottom: 920 });
        for (let i = 0; i < 10; i++) C._flicker(); assert.equal(rows[0].name.style.backgroundPosition, '', 'scrolled out of sight');
        rows[0].name.getBoundingClientRect = () => ({ width: 50, top: 100, bottom: 120 }); for (let i = 0; i < 10; i++) C._flicker(); assert.notEqual(rows[0].name.style.backgroundPosition, ''); global.window = W;
        html.still = true; C._flicker(); assert.equal(rows[0].name.style.backgroundPosition, '', 'animations off');
    } finally { if (D) global.document = D; else delete global.document; }
});

test('streak tags: the name burns, "🔥 5 in a row" in chat, "🔥 5" in the member list; names escaped', () => {
    const C = require('../celebrations.js');
    assert.equal(C.streakCss([], (n) => n + ' in a row'), '');
    const css = C.streakCss([{ name: 'Me', n: 5, me: true }, { name: 'Odd"Name', n: 3 }], (n) => n + ' in a row');
    assert.match(css, /\[data-current-user="Me" i\] header \.author::after \{ content: "🔥 5 in a row";/);
    assert.match(css, /\[data-current-user="Me" i\] \.playerName::before \{ content: "🔥5";/);
    assert.match(css, /#l3Panel \.l3Me/, 'your own panel name burns too');
    assert.match(css, /data-current-user="Odd\\"Name" i/, 'a quote in a name can’t break the rule');
    assert.equal((css.match(/#l3Panel/g) || []).length, 1, 'only for you');
    assert.doesNotMatch(css, /animation/, 'an endless animation here redraws the whole page on every refresh');
});
