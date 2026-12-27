/**
 * Fightcord seasons (4.4): Christmas and New Year
 *
 *   - the Christmas Look (its colours are in discord-theme.js): a string of lights over the top of the chat,
 *     a Santa hat on the logo, candy-cane marks on the headings. The falling snow is backgrounds.js' own style
 *   - from 1 December to 6 January it's offered once a year; after that you're offered your old Look back
 *   - New Year: a countdown in the last 10 minutes of 31 December and fireworks at your own midnight, with
 *     your year in numbers. Missed it? It plays the first time you're there, up to 3 January
 *     (the first win of the year is celebrations.js')
 *
 * Nothing here ever shows during a match: it waits until you're done. Only on your screen; "Say it in chat" puts
 * the words in your message box and leaves sending to you.
 */
'use strict';

let fc = null, store = null, cfg = null;
const N_ = (s) => s;
const T = (s, v) => fc.t(s, v);
const E = (s) => fc.fmt.esc(s);
const mod = (id) => fc.modules.get(id);
const MIN = 60000;
let shift = 0;                       // the harness: pretend it's another moment
const clockNow = () => Date.now() + shift;

/* -------------------------------------------------------------- the dates */

// the Christmas season a moment belongs to (the year its December is in), or 0
function xmasOf(now) {
    const d = new Date(now);
    if (d.getMonth() === 11) return d.getFullYear();
    return d.getMonth() === 0 && d.getDate() <= 6 ? d.getFullYear() - 1 : 0;
}
const COUNT_MS = 10 * MIN, LATE_DAYS = 3;
// { count: ms left, year: the new one } in the last minutes of the year, { show: true, year } once it's here and
// you haven't seen it, else null
function newYear(now, seen) {
    const d = new Date(now), y = d.getFullYear();
    if (d.getMonth() === 11 && d.getDate() === 31) {
        const left = new Date(y + 1, 0, 1).getTime() - now;
        return left <= COUNT_MS ? { count: left, year: y + 1 } : null;
    }
    return d.getMonth() === 0 && d.getDate() <= LATE_DAYS && seen !== y ? { show: true, year: y } : null;
}
const clock = (ms) => { const s = Math.ceil(ms / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
// a year of your sets in two numbers, or null when there's too little to tell
function yearOf(sets, year) {
    const from = new Date(year, 0, 1).getTime(), to = new Date(year + 1, 0, 1).getTime();
    const l = (sets || []).filter(s => s && s.at >= from && s.at < to);
    return l.length < 5 ? null : { sets: l.length, won: l.filter(s => s.result === 'won').length };
}

/* ---------------------------------------------------------- Christmas Look */

const themeMod = () => { const t = mod('discord-theme'); return t && t.looks && t.applyLook ? t : null; };
const isOn = () => { const t = themeMod(); return !!t && t.theme().preset === 'xmas'; };
// what to put back afterwards: kept when the Look goes on, from here or from Settings
function remember() {
    const t = themeMod();
    if (!t || isOn()) return;
    const bg = mod('backgrounds'), es = mod('emu-skin'), th = t.theme();
    cfg.before = { on: th.enabled !== false, preset: th.preset, accent: th.accent, font: th.font,
        bg: bg && bg._config ? { style: bg._config.style, look: bg._config.look, intensity: bg._config.intensity } : null,
        emu: es && es._config ? es._config.fontChoice || 'theme' : '' };
    store.save();
}
function putBack() {
    const t = themeMod(), b = cfg.before;
    if (!t || !b) return;
    t.setTheme({ enabled: b.on !== false, preset: b.preset, accent: b.accent, font: b.font });
    const bg = mod('backgrounds'), es = mod('emu-skin');
    if (b.bg && bg && bg.setLook) bg.setLook(b.bg);
    if (b.emu && es && es.setFont) es.setFont(b.emu);
    cfg.before = null;
    store.save();
}
function offerLook(now) {
    if (!cfg.offer || !themeMod()) return;
    const y = xmasOf(now);
    if (y) {
        if (cfg.asked === y || isOn()) return;
        cfg.asked = y;
        store.save();
        fc.ui.toast(T('There’s a Christmas Look'), { icon: 'star', ms: 25000, sub: T('Pine green, a string of lights and snow behind the chat. Your own Look comes back whenever you want.'),
            actions: [{ label: T('Put it on'), fn: () => themeMod().applyLook('xmas', true) }, { label: T('Not now'), kind: 'sec', fn: () => {} }] });
    } else if (isOn() && cfg.before && cfg.backAsked !== new Date(now).getFullYear()) {
        cfg.backAsked = new Date(now).getFullYear();
        store.save();
        fc.ui.toast(T('Christmas is over'), { icon: 'star', ms: 25000, sub: T('Put your old Look back?'),
            actions: [{ label: T('Put it back'), fn: putBack }, { label: T('Keep Christmas'), kind: 'sec', fn: () => {} }] });
    }
}

/* ---------------------------------------------------------------- New Year */

const playing = () => { const me = fc.app.me(), u = me && fc.app.users()[me]; return !!(u && u.playing && u.playing.quarkId); };
const busy = () => playing() || !!document.getElementById('fcmsOverlay') || !!document.getElementById('fcCeleb') || !!document.getElementById('fcwrOverlay');
const still = () => document.documentElement.classList.contains('fc-still');

let pill = null, party = null;
function dropPill() { if (pill) { pill.remove(); pill = null; } }
function paintPill(s) {
    if (busy()) { dropPill(); return; }
    const last = s.count <= 10000;
    if (!pill) { pill = document.createElement('div'); pill.id = 'fcnyPill'; document.body.appendChild(pill); }
    pill.classList.toggle('last', last);
    fc.ui.setHtml(pill, last ? `<b>${Math.max(1, Math.ceil(s.count / 1000))}</b>` : `<span>${E(T('{year} in', { year: s.year }))}</span><b>${clock(s.count)}</b>`);
}

const COLOURS = ['#ffd27a', '#ff4d5e', '#ffffff', '#5cc8ff', '#57e08a', '#ff8ad1'];
// rockets that climb and burst, on one canvas. (Animations off: a few bursts, standing still)
function fireworks(cv) {
    const x = cv.getContext('2d');
    let w = 0, h = 0, raf = 0, last = 0, next = 0, sent = 0, off = false;
    const sparks = [], rockets = [];
    const size = () => { w = cv.width = cv.clientWidth; h = cv.height = cv.clientHeight; };
    const burst = (px, py, c) => {
        const n = 60 + Math.random() * 34, v = Math.min(w, h) * (0.0068 + Math.random() * 0.005);
        for (let i = 0; i < n; i++) {
            const a = Math.PI * 2 * i / n, k = v * (0.55 + Math.random() * 0.45);
            sparks.push({ x: px, y: py, vx: Math.cos(a) * k, vy: Math.sin(a) * k, c: Math.random() < 0.18 ? '#ffffff' : c, t: 0, life: 62 + Math.random() * 44 });
        }
    };
    const draw = () => {
        x.clearRect(0, 0, w, h);
        x.lineCap = 'round';
        rockets.forEach(r => { x.globalAlpha = 0.9; x.strokeStyle = '#ffe9c4'; x.lineWidth = 2; x.beginPath(); x.moveTo(r.x, r.y); x.lineTo(r.x - r.vx * 5, r.y - r.vy * 5); x.stroke(); });
        sparks.forEach(p => {
            const a = Math.max(0, 1 - p.t / p.life);
            x.strokeStyle = p.c;
            x.beginPath(); x.moveTo(p.x, p.y); x.lineTo(p.x - p.vx * 3.5, p.y - p.vy * 3.5);
            x.globalAlpha = a * 0.22; x.lineWidth = 8; x.stroke();
            x.globalAlpha = a; x.lineWidth = 2.6; x.stroke();
        });
        x.globalAlpha = 1;
    };
    const step = (f) => {
        for (let i = rockets.length - 1; i >= 0; i--) {
            const r = rockets[i];
            r.x += r.vx * f; r.y += r.vy * f;
            if (r.y <= r.to) { rockets.splice(i, 1); burst(r.x, r.y, r.c); }
        }
        const drag = Math.pow(0.965, f);
        for (let i = sparks.length - 1; i >= 0; i--) {
            const p = sparks[i];
            p.t += f; p.x += p.vx * f; p.y += p.vy * f; p.vx *= drag; p.vy = p.vy * drag + 0.045 * f;
            if (p.t >= p.life) sparks.splice(i, 1);
        }
    };
    const frame = (now) => {
        if (off) return;
        raf = requestAnimationFrame(frame);
        if (now - last < 14) return;
        const f = Math.min(3, last ? (now - last) / 16.7 : 1);
        last = now;
        if (now > next && rockets.length < 5 && sparks.length < 620) {
            next = now + (++sent < 5 ? 110 : 240 + Math.random() * 460);           // a salvo to open with
            const side = Math.random() < 0.5 ? 0.06 + Math.random() * 0.24 : 0.7 + Math.random() * 0.24;       // beside the words
            rockets.push({ x: w * side, y: h, vx: (Math.random() - 0.5) * 0.8, vy: -h * 0.013, to: h * (0.12 + Math.random() * 0.34), c: COLOURS[Math.floor(Math.random() * COLOURS.length)] });
        }
        step(f);
        draw();
    };
    size();
    window.addEventListener('resize', size);
    if (still()) {
        [[0.16, 0.26], [0.84, 0.22], [0.26, 0.62], [0.78, 0.6]].forEach(([a, b], i) => burst(w * a, h * b, COLOURS[i]));
        step(3); for (let i = 0; i < 9; i++) step(3);
        draw();
    } else raf = requestAnimationFrame(frame);
    return () => { off = true; cancelAnimationFrame(raf); window.removeEventListener('resize', size); };
}

function sayIt(year) {
    const box = fc.app.chatInput(), was = box ? box.value.trim() : '';
    const said = box && box.offsetParent && fc.app.setChatText((was ? was + ' ' : '') + T('Happy New Year! Good games in {year}', { year }));
    if (!said) fc.ui.toast(T('Open a channel first'), { icon: 'info' });
}

function show(year) {
    if (party) party.close();
    dropPill();
    const el = document.createElement('div'), wr = mod('wrapped'), me = fc.app.me();
    const last = yearOf(fc.history.all(), year - 1);
    el.id = 'fcNewYear';
    el.innerHTML = `<canvas></canvas><div class="in"><div class="yr">${year}</div>` +
        `<div class="hi">${E(me ? T('Happy New Year, {name}', { name: me }) : T('Happy New Year'))}</div>` +
        (last ? `<div class="me">${E(T('You played {sets} sets in {year} and won {won} of them.', { sets: fc.fmt.num(last.sets), won: fc.fmt.num(last.won), year: year - 1 }))}</div>` : '') +
        `<div class="bt">${last && wr && wr.enabled && wr.enabled() ? fc.ui.btn(T('See my {year}', { year: year - 1 }), { icon: 'wrapped', act: 'ny-wrapped' }) : ''}` +
        `${fc.ui.btn('Say it in chat', { kind: 'sec', icon: 'chat', act: 'ny-say', title: 'Puts it in your message box. You send it.' })}${fc.ui.btn('Close', { kind: 'ghost', act: 'ny-close' })}</div></div>`;
    document.body.appendChild(el);
    const stop = fireworks(el.querySelector('canvas'));
    let gone = false;
    const unlayer = fc.ui.layer(() => close());
    const close = () => {
        if (gone) return;
        gone = true;
        party = null;
        clearTimeout(timer);
        unlayer();
        fc.sound.duck(false);
        el.classList.add('out');
        setTimeout(() => { stop(); el.remove(); }, still() ? 0 : 400);
    };
    const timer = setTimeout(close, 45000);
    el.addEventListener('mousedown', (e) => e.stopPropagation());
    el.addEventListener('click', (e) => {
        e.stopPropagation();
        const b = e.target.closest('[data-act]'), act = b && b.dataset.act;
        if (!act && e.target.closest('.in')) return;
        close();
        if (act === 'ny-wrapped') wr.open({ y: year - 1, m: null });
        if (act === 'ny-say') sayIt(year);
    });
    fc.sound.duck(true);
    fc.sound.play('success');
    party = { close };
}

function tick() {
    const now = clockNow();
    const s = cfg.newYear ? newYear(now, cfg.seen) : null;
    if (s && s.count) paintPill(s); else dropPill();
    // once, with Fightcade in front of you and nothing else going on
    if (s && s.show && !party && fc.app.me() && !busy() && !document.hidden && document.hasFocus()) {
        cfg.seen = s.year;
        store.save();
        show(s.year);
    }
}

/* ------------------------------------------------------------------- looks */

const svg = (w, h, body) => 'url("data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`) + '")';
// one stretch of the string: the wire, and a bulb every 40 px. lit: which of the two sets glows
const BULBS = ['#ff4d5e', '#ffd27a', '#57e08a', '#5cc8ff'];
const wire = '<path d="M0 3Q40 15 80 3Q120 15 160 3" fill="none" stroke="#3b6152" stroke-width="1.6"/>';
const bulb = (x, y, c, glow) => (glow ? `<circle cx="${x}" cy="${y + 7}" r="8" fill="${c}" opacity=".28"/>` : '') +
    `<path d="M${x - 1.8} ${y}h3.6v3h-3.6z" fill="#3b6152"/><path d="M${x} ${y + 13}c-3-2.4-3.6-5-3.2-7.4.3-1.9 1.5-2.8 3.2-2.8s2.9.9 3.2 2.8c.4 2.4-.2 5-3.2 7.4z" fill="${c}"${glow ? '' : ' opacity=".45"'}/>`;
const SPOTS = [[20, 7.5], [60, 7.5], [100, 7.5], [140, 7.5]];
const LIGHTS = (glow) => svg(160, 28, (glow === 0 ? wire : '') + SPOTS.map(([x, y], i) => (glow === 0 ? bulb(x, y, BULBS[i], false) : i % 2 === glow - 1 ? bulb(x, y, BULBS[i], true) : '')).join(''));
const HAT = svg(40, 34, '<path d="M6 25C7 12 15 4 25 5c6 .6 10 5 10.6 12-3-3-5.6-4-8.6-3.6C31 18 32 22 32 25z" fill="#d8283a"/><path d="M12 24c1-8 6-14 13-15" stroke="#f0606c" stroke-width="1.6" fill="none" stroke-linecap="round"/>' +
    '<rect x="2" y="23" width="34" height="8" rx="4" fill="#fffdf6"/><circle cx="35.5" cy="18.5" r="4.2" fill="#fffdf6"/>');

// one path, white underneath and red dashes on top: the hook is what makes it a candy cane at 18 px (a striped bar reads as a red "!")
const CANE = 'M3.6 17.6V6.4a3.9 3.9 0 0 1 7.8 0v1.8';
const HOOK = svg(14, 20, `<g fill="none" stroke-width="3.6"><path d="${CANE}" stroke="#fffdf6" stroke-linecap="round"/><path d="${CANE}" stroke="#e5283c" stroke-dasharray="2.9 2.9" stroke-dashoffset="-1.2"/></g>`);

const X = 'html.dc-theme.dc-preset-xmas';
const CSS = `
/* the string of lights hangs over the top of the chat (not from the toolbar: the channel banner folds that one away) */
${X} .channelContent .chatWrapper { position: relative !important; }
${X} .channelContent .chatWrapper::before, ${X} .channelContent .chatWrapper::after { content: ''; display: block; position: absolute; left: 0; right: 0; top: 0; height: 28px; z-index: 2; pointer-events: none; }
/* messages scrolling up fade out behind it, so they never sit between the bulbs (not over your own picture: that one shows through) */
${X} .channelContent .chatWrapper::before { background: ${LIGHTS(0)} 0 0 / 160px 28px repeat-x, linear-gradient(180deg, var(--dc-bg) 0, var(--dc-bg) 20px, transparent 34px); height: 34px; }
${X}.dc-wall .channelContent .chatWrapper::before { background: ${LIGHTS(0)} 0 0 / 160px 28px repeat-x; }
${X} .channelContent .chatWrapper::after { background: ${LIGHTS(1)} 0 0 / 160px 28px repeat-x; }
/* the other set of bulbs. Switched by a timer (blink): as an endless animation it redrew the page 144 times a second for one change every 1.6 s */
${X} .channelContent .chatWrapper[data-fcssn-lit]::after { background-image: ${LIGHTS(2)}; }
/* the hat */
${X} .mainToolbar .logo { position: relative !important; overflow: visible !important; }
${X} .mainToolbar .logo::after { content: ''; position: absolute; right: -11px; top: -13px; width: 32px; height: 27px; background: ${HAT} center / contain no-repeat; transform: rotate(16deg); pointer-events: none; }
/* headings: a small candy cane instead of the gold mark */
${X} #l4Match .l4H { padding-left: 20px; }
${X} #l4Match .l4H::before { top: 2px; bottom: auto; width: 14px; height: 20px; transform: none; background: ${HOOK} center / contain no-repeat; }
${X}.l4 .fc-page-h .t { padding-left: 26px; }
${X}.l4 .fc-page-h .t::before { top: 50%; bottom: auto; width: 18px; height: 26px; margin-top: -13px; transform: none; background: ${HOOK} center / contain no-repeat; }

#fcnyPill { position: fixed; left: 50%; top: 44px; z-index: var(--fc-z-top); display: flex; align-items: center; padding: 8px 16px; transform: translateX(-50%); border-radius: 20px; pointer-events: none;
    background: #0b1020; box-shadow: 0 0 0 1px rgba(255,210,122,.45), 0 8px 24px rgba(0,0,0,.5); font: 600 var(--fc-fs-md)/20px var(--fc-font); color: #fff; }
#fcnyPill b { margin-left: 8px; font-variant-numeric: tabular-nums; color: #ffd27a; }
#fcnyPill.last { top: 50%; padding: 0; transform: translate(-50%, -50%); background: none; box-shadow: none; }
#fcnyPill.last b { margin: 0; font: 400 38vmin/1 'FC Display', 'Noto Sans', sans-serif; text-shadow: 0 1vmin 5vmin rgba(0,0,0,.8); }

#fcNewYear { position: fixed; left: 0; top: 0; right: 0; bottom: 0; z-index: var(--fc-z-top); display: flex; align-items: center; justify-content: center; text-align: center;
    background: linear-gradient(180deg, #050817 0%, #0d1531 60%, #1b2145 100%); font-family: var(--fc-font); color: #fff; animation: fcssnIn .5s ease-out both; }
#fcNewYear.out { opacity: 0; transition: opacity .4s; }
@keyframes fcssnIn { from { opacity: 0; } }
#fcNewYear canvas { position: absolute; left: 0; top: 0; width: 100%; height: 100%; }
#fcNewYear .in { position: relative; max-width: 720px; padding: 0 24px; }
#fcNewYear .yr { font: 400 34vmin/1 'FC Display', 'Noto Sans', sans-serif; color: #ffd27a; text-shadow: 0 .6vmin 0 #7a4b12, 0 2vmin 6vmin rgba(0,0,0,.6); }
#fcNewYear .hi { margin-top: 12px; font-size: 30px; font-weight: 700; line-height: 1.25; }
#fcNewYear .me { margin-top: 10px; font-size: 17px; line-height: 1.5; color: #c9d3ee; }
#fcNewYear .bt { display: flex; flex-wrap: wrap; justify-content: center; margin-top: 24px; }
#fcNewYear .bt .fc-btn { margin: 0 5px 8px; }
`;

// the lights take turns. fc.tick rests while Fightcade is behind another program
function blink() {
    const h = document.documentElement.classList;
    if (!h.contains('dc-preset-xmas') || h.contains('fc-still')) return;
    document.querySelectorAll('.channelContent .chatWrapper').forEach(c => c.toggleAttribute('data-fcssn-lit'));
}

/* ------------------------------------------------------------------ module */

function start(f) {
    fc = f;
    store = fc.config('seasons', { offer: true, newYear: true, asked: 0, backAsked: 0, seen: 0, before: null });
    cfg = store.data;
    fc.ui.style('fcssnStyle', CSS);
    let away = null;
    const focus = () => { const a = document.hidden || !document.hasFocus(); if (a !== away) { away = a; document.documentElement.classList.toggle('fc-away', a); } };
    ['focus', 'blur'].forEach(n => { window.addEventListener(n, focus); fc.own(() => window.removeEventListener(n, focus)); });
    focus();
    fc.own(() => { fc.ui.style('fcssnStyle', null); document.documentElement.classList.remove('fc-away'); dropPill(); if (party) party.close(); });
    fc.tick(blink, 1600);
    // every second only in the hours it matters
    fc.tick(() => { const d = new Date(clockNow()); if (pill || (d.getMonth() === 11 && d.getDate() === 31) || (d.getMonth() === 0 && d.getDate() <= LATE_DAYS)) tick(); }, 1000);
    // the offer: a while after the start, and only when it isn't in the way
    fc.tick(() => { if (fc.app.me() && !busy() && document.hasFocus() && Date.now() - began > 40000) offerLook(clockNow()); }, 20000);
    const began = Date.now();
    fc.settings.block({
        id: 'seasons', section: 'appearance', title: 'Christmas and New Year', store, order: 32,
        fields: [
            { key: 'offer', type: 'switch', label: 'Suggest the Christmas Look in December', hint: 'You can pick it under Looks at any time' },
            { key: 'newYear', type: 'switch', label: 'New Year countdown and fireworks', hint: 'At midnight on your PC, never during a match' },
            { type: 'button', label: 'See the fireworks now', button: 'Play', act: 'preview', show: (d) => d.newYear,
                onClick: () => { const s = mod('fightcord'), d = new Date(); if (s && s.close) s.close(); show(d.getFullYear() + (d.getMonth() > 5 ? 1 : 0)); } }
        ]
    });
    return api;
}

const api = {
    remember: () => remember(),
    putBack: () => putBack(),
    _offer: (now) => offerLook(now),
    _show: (y) => show(y),
    _at: (ms) => { shift = ms - Date.now(); tick(); },
    get _config() { return cfg; }
};

module.exports = { id: 'seasons', name: 'Seasons', start, xmasOf, newYear, clock, yearOf };
Object.keys(api).forEach(k => Object.defineProperty(module.exports, k, Object.getOwnPropertyDescriptor(api, k)));
