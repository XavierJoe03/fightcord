/**
 * Fightcord set review (4.4): what happened in your last 3rd Strike set
 *
 * fight-stats.js reads parries, red parries, super arts that land and perfect rounds while you play. With this
 * switched on they're kept round by round, for you and your opponent, with the life both had left:
 *   - Review on the match panel after a set, on the match result in the chat and in Your stats
 *   - next to your own usual numbers, once there are five earlier sets to compare with
 *
 * Off until you switch it on (the match panel offers it after a 3rd Strike set). Only sets you played: one you
 * watch has no side of yours. Kept on this PC (set-reviews-config.json: its own file, so Reset in Settings leaves
 * them alone, and the backups have it too), the newest 200.
 * Windows only, like the counting itself.
 */
'use strict';

const MAX = 200, NEED = 5, OFFERS = 3;
const STATS = ['parry', 'red', 'super', 'perfect'];
const IS_3S = /^sfiii3/i;

let fc = null, store = null, kept = null, T = (s) => s;
const N_ = (s) => s;
const E = (s) => fc.fmt.esc(s);
const ET = (s, v) => E(T(s, v));
const mod = (id) => fc.modules.get(id);
const NAMES = { parry: N_('Parries'), red: N_('Red parries'), super: N_('Super arts landed'), perfect: N_('Perfect rounds') };

/* ------------------------------------------------------------------- pure */

// fight-stats' rounds (players 1 and 2) -> kept as you and them:
// [your life, their life, frames, seen from the start, your four counts, their four counts]
function pack(rounds, side) {
    const me = side === 2 ? 1 : 0, them = 1 - me;
    return (rounds || []).map(r => [r.l[me], r.l[them], r.n, r.w ? 1 : 0].concat(r.k[me], r.k[them]));
}
const outcome = (r) => (r[0] > r[1] ? 'won' : r[0] < r[1] ? 'lost' : 'draw');
function totals(rounds) {
    const out = { me: {}, them: {} };
    STATS.forEach((k, i) => { out.me[k] = rounds.reduce((n, r) => n + (r[4 + i] || 0), 0); out.them[k] = rounds.reduce((n, r) => n + (r[8 + i] || 0), 0); });
    return out;
}
// rounds -> games, two rounds each. (a double KO counts for both, like in the game)
function games(rounds) {
    const out = [];
    let cur = [], a = 0, b = 0;
    rounds.forEach(r => {
        cur.push(r);
        const o = outcome(r);
        if (o !== 'lost') a++;
        if (o !== 'won') b++;
        if (a >= 2 || b >= 2) { out.push({ rounds: cur, result: a > b ? 'won' : a < b ? 'lost' : 'draw' }); cur = []; a = b = 0; }
    });
    return { list: out, rest: cur };
}
// do the rounds add up to the set's score? Then they can be shown game by game; if not, some weren't read
function complete(entry, mine, theirs) {
    if (mine == null || theirs == null || !entry.r.every(r => r[3])) return false;
    const g = games(entry.r);
    if (g.rest.length || g.list.length !== mine + theirs) return false;
    const won = g.list.filter(x => x.result === 'won').length, lost = g.list.filter(x => x.result === 'lost').length;
    return won <= mine && lost <= theirs;
}
// your numbers a round over the sets before this one, or null while there are too few
function usual(list, entry) {
    const old = list.filter(x => x.q !== entry.q && x.at < entry.at && x.r.length);
    if (old.length < NEED) return null;
    const rounds = [].concat(...old.map(x => x.r)), t = totals(rounds).me, out = { sets: old.length };
    STATS.forEach(k => { out[k] = t[k] / rounds.length; });
    return out;
}
function added(list, entry, max) {
    return [entry].concat(list.filter(x => x.q !== entry.q)).sort((a, b) => b.at - a.at).slice(0, max || MAX);
}
const valid = (x) => !!(x && x.q && +x.at && Array.isArray(x.r) && x.r.every(r => Array.isArray(r) && r.length === 12));

/* ------------------------------------------------------------------- kept */

const all = () => (kept ? kept.data.list : []);
const find = (q) => (q ? all().find(x => x.q === String(q)) : null) || null;
const supported = () => { const f = mod('fight-stats'); return !!(f && f.supported !== false); };

function onSet(ev) {
    if (!store.data.on || !ev || !ev.quark || !ev.side || !(ev.rounds || []).length) return;
    kept.data.list = added(all(), { q: String(ev.quark), at: Date.now(), r: pack(ev.rounds, ev.side) });
    kept.save();
    fc.settings.refresh('set-review');
    fc.emit('set-review:changed', { quark: ev.quark });
}
function setOn(on) {
    store.data.on = !!on;
    store.save();
    fc.settings.refresh('set-review');
    fc.emit('set-review:changed', {});
}
// the match panel asks a few times whether you'd like it, after a 3rd Strike set
let offeredFor = '';
function offers(set) {
    if (!store || store.data.on || store.data.no || !supported() || !set || !IS_3S.test(String(set.rom || ''))) return false;
    const q = String(set.quark || '');
    if (offeredFor === q) return true;
    if (store.data.asked >= OFFERS) return false;
    offeredFor = q;
    store.data.asked++;
    store.save();
    return true;
}

/* ------------------------------------------------------------------- shown */

const num = (n) => fc.fmt.num(n);
const avg = (n) => n.toLocaleString(fc.t.locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const RES = { won: N_('Won'), lost: N_('Lost'), draw: N_('Draw') };
const pct = (l) => Math.max(0, Math.min(100, Math.round(l * 100 / 160)));

function roundRow(r, i) {
    const o = outcome(r);
    const life = (l) => `<span class="fcsrLife" title="${ET('{n}% life left', { n: pct(l) })}"><i><u style="width:${pct(l)}%"></u></i>${pct(l)}%</span>`;
    const pair = (a, b) => (a || b ? `<b>${a}</b> – ${b}` : '<s>0 – 0</s>');
    return `<tr class="${o}"><td>${ET('Round {n}', { n: i + 1 })}</td><td class="res">${ET(RES[o])}</td><td>${life(r[0])}</td><td>${life(r[1])}</td>` +
        `<td class="n">${pair(r[4], r[8])}</td><td class="n">${pair(r[6], r[10])}</td></tr>`;
}
function bodyHtml(entry, set) {
    const me = fc.app.me() || T('You'), opp = (set && set.opp) || T('Opponent');
    const t = totals(entry.r), u = usual(all(), entry), n = entry.r.length;
    const full = complete(entry, set ? set.mine : null, set ? set.theirs : null);
    const rows = STATS.map(k => `<tr><th>${ET(NAMES[k])}</th><td class="n"><b>${num(t.me[k])}</b></td><td class="n">${num(t.them[k])}</td><td class="n">${avg(t.me[k] / n)}</td>${u ? `<td class="n">${avg(u[k])}</td>` : ''}</tr>`).join('');
    const head = `<tr><th></th><th></th><th>${ET('Your life')}</th><th>${ET('Their life')}</th><th class="n">${ET('Parries')}</th><th class="n">${ET('Supers')}</th></tr>`;
    const list = full
        ? games(entry.r).list.map((g, i) => `<tr class="game"><td colspan="6">${ET('Game {n}', { n: i + 1 })}</td></tr>` + g.rounds.map(roundRow).join('')).join('')
        : entry.r.map(roundRow).join('');
    return `<div class="fcsr"><table class="fcsrT sum"><tr><th></th><th class="n who">${E(me)}</th><th class="n who">${E(opp)}</th><th class="n">${ET('You, a round')}</th>${u ? `<th class="n">${ET('Your usual')}</th>` : ''}</tr>${rows}</table>` +
        `<p class="fc-muted">${u ? E(fc.t.plural(u.sets, 'Your usual comes from {n} earlier set.', 'Your usual comes from {n} earlier sets.'))
            : ET('Your usual numbers show up here once {n} earlier sets are kept.', { n: NEED })}</p>` +
        (full ? '' : `<div class="fc-note">${ET('Fightcord didn’t catch every round of this set, so the numbers can be too low.')}</div>`) +
        `<table class="fcsrT rounds">${head}${list}</table></div>`;
}
function open(q) {
    const entry = find(q);
    if (!entry) return false;
    const set = fc.history.all().find(s => s && s.quark && String(s.quark) === entry.q) || null;
    const known = set && set.mine != null && set.theirs != null;
    fc.ui.modal({
        title: set && set.opp ? T('Set review: {name}', { name: set.opp }) + (known ? ' ' + set.mine + '–' + set.theirs : '') : T('Set review'),
        width: 620, body: bodyHtml(entry, set), actions: [{ label: T('Close'), kind: 'sec' }]
    });
    return true;
}

// Settings → Goals: what it is, and whether the last set could be read
function statusHtml(d) {
    if (!supported()) return `<div class="fc-note">${ET('This needs Windows PowerShell, so it isn’t available here.')}</div>`;
    if (!d.on) return '';
    const g = mod('goals'), n = all().length;
    return (g && g.readingNote ? g.readingNote() : '') +
        (n ? `<p class="fc-muted" style="font-size:var(--fc-fs-ui)">${E(fc.t.plural(n, '{n} set kept. The newest 200 stay.', '{n} sets kept. The newest 200 stay.'))}</p>` : '');
}

const CSS = `
.fcsr .fcsrT { width: 100%; border-collapse: collapse; font: var(--fc-fs-md)/1.4 var(--fc-font); color: var(--fc-text); }
.fcsr .fcsrT th { padding: 6px 8px; font-size: var(--fc-fs-sm); font-weight: 600; text-align: left; color: var(--fc-muted); }
.fcsr .fcsrT.sum tr:not(:first-child) th { padding-left: 0; font-size: var(--fc-fs-md); font-weight: 500; color: var(--fc-text); }
.fcsr .fcsrT td { padding: 6px 8px; border-top: 1px solid var(--fc-tint-2); white-space: nowrap; }
.fcsr .fcsrT.sum tr:not(:first-child) th { border-top: 1px solid var(--fc-tint-2); }
.fcsr .fcsrT .n { text-align: right; font-variant-numeric: tabular-nums; }
.fcsr .fcsrT .who { max-width: 130px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--fc-head); }
.fcsr .fcsrT b { color: var(--fc-head); }
.fcsr .fcsrT s { text-decoration: none; color: var(--fc-muted); }
.fcsr > .fc-muted { margin: 10px 0 0; font-size: var(--fc-fs-sm); }
.fcsr .rounds { margin-top: 16px; }
.fcsr .rounds td:first-child, .fcsr .rounds th:first-child { padding-left: 0; }
.fcsr .rounds .game td { padding: 14px 0 6px; border-top: 0; font-weight: 700; color: var(--fc-head); }
.fcsr .rounds .game + tr td { border-top: 0; }
.fcsr .won .res { color: var(--fc-success); }
.fcsr .lost .res { color: var(--fc-danger); }
.fcsrLife { display: inline-flex; align-items: center; font-variant-numeric: tabular-nums; }
.fcsrLife > i { position: relative; width: 64px; height: 6px; margin-right: 8px; border-radius: 3px; overflow: hidden; background: var(--fc-tint-3); }
.fcsrLife > i > u { position: absolute; left: 0; top: 0; bottom: 0; background: var(--fc-warning); }
`;

/* ----------------------------------------------------------------- module */

function start(core) {
    fc = core;
    T = fc.t;
    store = fc.config('set-review', { on: false, no: false, asked: 0 });
    kept = fc.config('set-reviews', { list: [] });
    kept.data.list = (Array.isArray(kept.data.list) ? kept.data.list : []).filter(valid);
    fc.ui.style('fcsrStyle', CSS);
    fc.own(() => fc.ui.style('fcsrStyle', null));
    fc.on('fight:set', onSet);
    fc.settings.block({
        id: 'set-review', section: 'goals', title: '3rd Strike set review', store, order: 20,
        fields: [
            { key: 'on', type: 'switch', label: 'Review my 3rd Strike sets', show: () => supported(),
                hint: 'After a set, see parries, super arts and life left in every round, for you and your opponent. Fightcord reads them from the emulator while you play and never changes the game.',
                onChange: (v) => setOn(v) },
            { type: 'html', id: 'set-review-status', html: statusHtml }
        ]
    });
    return api;
}

const api = {
    on: () => !!(store && store.data.on && supported()),
    has: (q) => !!find(q),
    any: () => all().length > 0,
    open: (q) => open(q),
    offers: (set) => offers(set),
    turnOn: () => { setOn(true); fc.ui.toast(T('Set review is on'), { sub: T('It starts with your next 3rd Strike set. You can switch it off in Settings → Goals.'), icon: 'target', kind: 'success' }); },
    // 4.4: a finished set's numbers without keeping it (the OBS overlay) -> { me, them, full }
    sum: (rounds, side, mine, theirs) => { const r = pack(rounds, side); return Object.assign(totals(r), { full: complete({ r }, mine, theirs) }); },
    decline: () => { store.data.no = true; store.save(); fc.emit('set-review:changed', {}); }
};

module.exports = { id: 'set-review', name: 'Set review', start, pack, totals, games, complete, usual, added, outcome, valid, MAX, NEED };
Object.keys(api).forEach(k => Object.defineProperty(module.exports, k, Object.getOwnPropertyDescriptor(api, k)));
