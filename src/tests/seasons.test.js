'use strict';
const test = require('node:test');
const assert = require('node:assert');
const S = require('../seasons.js');
const C = require('../celebrations.js');
const at = (y, m, d, h, i, s) => new Date(y, m - 1, d, h || 0, i || 0, s || 0).getTime();

test('seasons: Christmas runs from 1 December to 6 January and belongs to its December', () => {
    assert.equal(S.xmasOf(at(2026, 11, 30, 23, 59)), 0);
    assert.equal(S.xmasOf(at(2026, 12, 1)), 2026);
    assert.equal(S.xmasOf(at(2026, 12, 25)), 2026);
    assert.equal(S.xmasOf(at(2027, 1, 6, 23)), 2026);
    assert.equal(S.xmasOf(at(2027, 1, 7)), 0);
    assert.equal(S.xmasOf(at(2027, 6, 1)), 0);
});

test('seasons: the countdown is the last 10 minutes, the fireworks once, up to 3 January', () => {
    assert.equal(S.newYear(at(2026, 12, 31, 23, 49, 59), 0), null);
    assert.deepEqual(S.newYear(at(2026, 12, 31, 23, 50), 0), { count: 600000, year: 2027 });
    assert.deepEqual(S.newYear(at(2026, 12, 31, 23, 59, 59), 0), { count: 1000, year: 2027 });
    assert.deepEqual(S.newYear(at(2027, 1, 1), 0), { show: true, year: 2027 });
    assert.deepEqual(S.newYear(at(2027, 1, 3, 20), 2026), { show: true, year: 2027 });
    assert.equal(S.newYear(at(2027, 1, 1, 0, 1), 2027), null, 'seen already');
    assert.equal(S.newYear(at(2027, 1, 4), 0), null, 'too late');
    assert.equal(S.newYear(at(2026, 12, 25), 0), null);
});

test('seasons: the clock on the countdown', () => {
    assert.equal(S.clock(600000), '10:00');
    assert.equal(S.clock(222000), '3:42');
    assert.equal(S.clock(500), '0:01');
});

test('seasons: your year in numbers counts that year only, and says nothing about too few sets', () => {
    const sets = [1, 2, 3, 4, 5, 6].map(i => ({ at: at(2026, i, 1), result: i % 2 ? 'won' : 'lost' })).concat({ at: at(2025, 12, 31, 23), result: 'won' }, { at: at(2027, 1, 1), result: 'won' });
    assert.deepEqual(S.yearOf(sets, 2026), { sets: 6, won: 3 });
    assert.equal(S.yearOf(sets, 2025), null);
    assert.equal(S.yearOf(null, 2026), null);
});

test('celebrations: the first win of the year, in January only', () => {
    const won = { at: at(2027, 1, 2), result: 'won', opp: 'Fuzzy_Kid' };
    const old = { at: at(2026, 12, 30), result: 'won' };
    assert.deepEqual(C.newYearMoment([old], won), { kind: 'newyear', year: 2027, opp: 'Fuzzy_Kid' });
    assert.ok(C.newYearMoment([old, { at: at(2027, 1, 1), result: 'lost' }], won), 'a loss before it doesn’t count');
    assert.equal(C.newYearMoment([{ at: at(2027, 1, 1), result: 'won' }], won), null, 'the second one');
    assert.equal(C.newYearMoment([old], Object.assign({}, won, { result: 'lost' })), null);
    assert.equal(C.newYearMoment([old], Object.assign({}, won, { at: at(2027, 2, 1) })), null, 'not in February');
});
