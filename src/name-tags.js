/**
 * Fightcord: names in the game picture (3.15)
 *
 * During your FBNeo matches, each player's name, flag and rank sits in the game picture itself,
 * under the life bars, the way training scripts draw them. The emulator draws its own bar at a fixed
 * spot and runs no scripts online, so Fightcord shows the tags in a see-through window laid exactly
 * over the emulator's picture (emu-window.js). Clicks go straight through it and the game is never touched.
 *
 *   - follows the emulator window (moved, resized, minimised) and hides when it isn't in front
 *   - works windowed and in borderless fullscreen; the emulator's exclusive fullscreen draws over
 *     every other window, so the tags can't show there
 *   - one layout for every game, an exact one for 3rd Strike, and your own per game (Settings ->
 *     Appearance -> Names in the game picture, with a preview over the open emulator)
 */
'use strict';

const fs = require('fs');
const path = require('path');

let fc = null;
let store = null, cfg = null;          // name-tags-config.json
const T = (s, v) => (fc && fc.t ? fc.t(s, v) : String(s).replace(/\{(\w+)\}/g, (m, k) => (v && v[k] != null ? v[k] : m)));
// 4.0.2: the window helper is C# compiled by Windows PowerShell and follows the emulator's Windows
// window. On Linux the emulator runs under Wine and there is no PowerShell, so the tags stay off
// there and Settings says why (like fight-stats.js).
const SUPPORTED = typeof process !== 'undefined' && process.platform === 'win32';

/* ------------------------------------------------------------------ layout */

// percentages of the game picture: x = from the side, y = the tag's top, size = the tag's height
const DEFAULT_LAYOUT = { x: 8, y: 14, size: 5 };
// games whose life bars are known (rom prefix -> layout); everything else starts from the default
const PRESETS = [
    [/^sfiii3/i, { x: 13, y: 20, size: 5 }]            // 3rd Strike: under the portrait boxes, like the training script
];
const LIMITS = { x: [0, 40], y: [0, 90], size: [3, 12] };

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function cleanLayout(l) {
    const o = {};
    Object.keys(LIMITS).forEach(k => { const v = +(l && l[k]); o[k] = clamp(isFinite(v) ? Math.round(v) : DEFAULT_LAYOUT[k], LIMITS[k][0], LIMITS[k][1]); });
    return o;
}
// the layout for a game: yours, else its preset, else the default
function layoutFor(rom, mine) {
    const own = mine && rom && mine[String(rom).toLowerCase()];
    if (own) return cleanLayout(own);
    const p = PRESETS.find(x => x[0].test(String(rom || '')));
    return cleanLayout(p ? p[1] : DEFAULT_LAYOUT);
}

// the two tags inside a picture of w x h: P1 on the left, P2 mirrored on the right
function tagSpots(w, h, layout) {
    const l = cleanLayout(layout);
    const th = Math.max(8, Math.round(h * l.size / 100));
    const top = Math.round(h * l.y / 100);
    const side = Math.round(w * l.x / 100);
    return { h: th, p1: { left: side, top }, p2: { right: side, top } };
}

/* ------------------------------------------------------------- the tags */

let names = null;                      // { p1: {name, rank, cc}, p2: {...} } for this match / preview
let preview = 0;                       // until when the preview shows
let match = null;                      // { quark, rom, game }
let size = null;                       // the picture on screen { w, h, scale }
const imgCache = new Map();            // file -> Promise<HTMLImageElement | null>

function uiFile(rel) { return path.resolve(__dirname, '..', '..', '..', '..', '..', 'emulator', 'fbneo', 'ui', rel); }
function loadImg(rel) {
    if (imgCache.has(rel)) return imgCache.get(rel);
    const p = new Promise((resolve) => {
        let buf = null;
        try { buf = fs.readFileSync(uiFile(rel)); } catch (e) { resolve(null); return; }
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = () => resolve(null);
        im.src = 'data:image/png;base64,' + buf.toString('base64');
    });
    imgCache.set(rel, p);
    return p;
}

const theme = () => { const th = fc.modules.get('discord-theme'); const t = th && th.theme ? th.theme() : null; return t && t.enabled !== false ? t : {}; };
const accent = () => theme().accent || '#5865f2';
const fontFamily = () => { const d = fc.modules.get('display-font'); return (d && d.family ? "'" + d.family + "', " : '') + "'Segoe UI', sans-serif"; };

// one tag as a picture: [accent edge][flag][name][rank], mirrored for P2. hp = its height in pixels
async function drawTag(p, side, hp) {
    const [flag, rank] = await Promise.all([p.cc ? loadImg('flags/' + p.cc + '.png') : null, loadImg('rank' + (fc.data.rankNum(p.rank) || 0) + '.png')]);
    const font = '600 ' + Math.round(hp * 0.62) + 'px ' + fontFamily();
    try { if (document.fonts && document.fonts.load) await document.fonts.load(font, p.name || 'A'); } catch (e) { /* system font */ }
    const c = document.createElement('canvas');
    const x = c.getContext('2d');
    x.font = font;
    const pad = Math.round(hp * 0.28), edge = Math.max(2, Math.round(hp * 0.1)), gap = Math.round(hp * 0.22);
    const fh = flag ? Math.round(hp * 0.46) : 0, fw = flag ? Math.round(fh * flag.width / flag.height) : 0;
    const rs = rank ? Math.round(hp * 0.74) : 0;
    const name = String(p.name || '');
    let nameW = Math.ceil(x.measureText(name).width);
    const maxName = hp * 9;
    let shown = name;
    if (nameW > maxName) {
        while (shown.length > 1 && x.measureText(shown + '…').width > maxName) shown = shown.slice(0, -1);
        shown += '…';
        nameW = Math.ceil(x.measureText(shown).width);
    }
    const w = edge + pad + (fw ? fw + gap : 0) + nameW + (rs ? gap + rs : 0) + pad;
    c.width = w; c.height = hp;
    x.font = font;
    // the plate: dark glass, the accent edge on the outside
    x.fillStyle = 'rgba(8, 10, 16, 0.82)';
    x.fillRect(0, 0, w, hp);
    x.fillStyle = accent();
    x.fillRect(side === 1 ? 0 : w - edge, 0, edge, hp);
    // the pieces in reading order, laid out from the outer edge inwards
    const parts = [];
    if (fw) parts.push({ w: fw, draw: (at) => x.drawImage(flag, at, Math.round((hp - fh) / 2), fw, fh) });
    parts.push({ w: nameW, draw: (at) => { x.fillStyle = '#fff'; x.textBaseline = 'middle'; x.shadowColor = 'rgba(0,0,0,.6)'; x.shadowBlur = Math.round(hp * 0.06); x.fillText(shown, at, Math.round(hp * 0.53)); x.shadowBlur = 0; } });
    if (rs) parts.push({ w: rs, draw: (at) => x.drawImage(rank, at, Math.round((hp - rs) / 2), rs, rs) });
    if (side === 2) parts.reverse();
    let at = side === 1 ? edge + pad : pad;
    parts.forEach((pt, i) => { pt.draw(at); at += pt.w + (i < parts.length - 1 ? gap : 0); });
    return c.toDataURL('image/png');
}

let drawn = { key: '', p1: null, p2: null };
let drawing = null;
async function tagsFor(hp) {
    const key = JSON.stringify([names, hp, accent()]);
    if (drawn.key === key) return drawn;
    if (drawing && drawing.key === key) return drawing.p;
    const p = Promise.all([drawTag(names.p1, 1, hp), drawTag(names.p2, 2, hp)])
        .then(([a, b]) => { drawn = { key, p1: a, p2: b }; return drawn; });
    drawing = { key, p };
    return p;
}

const layer = () => fc.modules.get('emu-window');
const active = () => !!(cfg && cfg.enabled && names && (match || preview > Date.now()));

// put everything where it belongs (called on every new size, the names or the layout)
let placing = 0;
function place() {
    const w = fc && layer();
    if (!w) return;
    if (!active()) { placing++; w.set('names', null); return; }
    if (!size) return;
    const spots = tagSpots(size.w, size.h, layoutFor(cfg.rom, cfg.layouts));
    const run = ++placing;
    tagsFor(Math.round(spots.h * size.scale)).then((t) => {
        if (run !== placing) return;
        w.set('names', { p1: { src: t.p1, h: spots.h, top: spots.p1.top, left: spots.p1.left }, p2: { src: t.p2, h: spots.h, top: spots.p2.top, right: spots.p2.right } });
    }).catch((e) => fc.log.warn('name tags', e && e.message));
}
const onPlace = (g) => { size = g; place(); };
const follow = () => { const w = layer(); if (w) w.use('names', onPlace); };

/* -------------------------------------------------------------- matches */

const gameOf = (ev) => { const c = ev && ev.channel ? fc.app.channel(ev.channel) : null; return (c && c.name) || (ev && ev.rom) || ''; };

function useRom(rom, game) {
    if (!rom) return;
    const r = String(rom).toLowerCase();
    if (cfg.rom === r && (!game || cfg.game === game)) return;
    cfg.rom = r;
    if (game) cfg.game = game;
    Object.assign(cfg, layoutFor(r, cfg.layouts));
    store.save();
    fc.settings.refresh('name-tags');
}

let nameTimer = null;
function begin(ev) {
    if (!SUPPORTED || !cfg.enabled || !ev || !ev.quark || !(layer() && layer().isFbneo(ev))) return;
    match = { quark: ev.quark };
    names = null;
    useRom(ev.rom, gameOf(ev));
    follow();
    // the emulator writes its match files a moment after it starts
    clearInterval(nameTimer);
    let tries = 0;
    nameTimer = setInterval(() => {
        const m = fc.emu.match(match ? match.quark : null);
        if (m && m.p1 && m.p1.name && m.p2 && m.p2.name) {
            names = { p1: { name: m.p1.name, rank: m.p1.rank, cc: m.p1.cc }, p2: { name: m.p2.name, rank: m.p2.rank, cc: m.p2.cc } };
            clearInterval(nameTimer); nameTimer = null;
            place();
        } else if (++tries > 90 || !match) { clearInterval(nameTimer); nameTimer = null; }
    }, 1000);
}

function end() {
    match = null;
    clearInterval(nameTimer); nameTimer = null;
    if (preview > Date.now()) { place(); return; }
    names = null; size = null; placing++;
    const w = layer();
    if (w) w.drop('names');
}

// Settings: sample tags over the open emulator for a minute, to set the position
let previewTimer = null;
function showPreview() {
    if (!SUPPORTED) return;
    if (!(layer() && layer().canShow())) { fc.ui.toast(T('The preview only works inside Fightcade'), { icon: 'warn' }); return; }
    const meU = fc.app.localUser() || {};
    const cc = String((meU.country && meU.country.iso_code) || 'us').toLowerCase();
    if (!match) names = { p1: { name: fc.app.me() || T('Player 1'), rank: 'B', cc }, p2: { name: T('Player 2'), rank: 'A', cc: cc === 'br' ? 'jp' : 'br' } };
    preview = Date.now() + 60000;
    follow();
    place();
    fc.emu.running().then((r) => { if (r === false) fc.ui.toast(T('Open the emulator to see the preview (training mode works too)'), { icon: 'info', ms: 7000 }); });
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => { preview = 0; if (!match) end(); else place(); }, 60500);
}

/* ------------------------------------------------------------------ module */

function start(f) {
    fc = f;
    store = fc.config('name-tags', Object.assign({ enabled: false, rom: '', game: '', layouts: {} }, DEFAULT_LAYOUT));
    cfg = store.data;
    if (!cfg.layouts || typeof cfg.layouts !== 'object') cfg.layouts = {};
    fc.on('match:start', (ev) => begin(ev));
    fc.on('match:end', () => setTimeout(() => { if (!match || !fc.app.inMatch(fc.app.me())) end(); }, 1500));
    fc.own(() => { preview = 0; match = null; clearInterval(nameTimer); clearTimeout(previewTimer); const w = layer(); if (w) w.drop('names'); });

    // the sliders edit the game you played last (cfg.x / y / size); each change is kept for that game
    const keep = () => {
        if (!cfg.rom) return;
        cfg.layouts[cfg.rom] = cleanLayout(cfg);
        store.save();
        place();
    };
    const slider = (key, label, hint) => ({ key, type: 'slider', label, hint, min: LIMITS[key][0], max: LIMITS[key][1], unit: '%', live: keep, onChange: keep, show: (d) => d.enabled && !!d.rom });
    fc.settings.block({
        id: 'name-tags', section: 'appearance', tab: 'game', title: 'Names in the game picture', hint: '— each player’s name, flag and rank under the life bars in FBNeo games',
        store, order: 66,
        fields: SUPPORTED ? [
            { key: 'enabled', type: 'switch', label: 'Show names in the game picture', hint: 'Over the emulator’s picture while you play. Clicks go through to the game',
                onChange: (v) => { if (!v) end(); } },
            { type: 'html', id: 'name-tags-game', show: (d) => d.enabled, html: (d) => `<div class="fc-note">${fc.fmt.esc(d.rom
                ? T('The position below is for {game}. Every game remembers its own.', { game: d.game || d.rom })
                : T('Play an FBNeo match first: the position is set per game.'))}</div>` },
            slider('y', 'Height', 'From the top of the picture'),
            slider('x', 'Side margin', 'From the left and right edges'),
            slider('size', 'Size', 'Of the picture’s height'),
            { type: 'button', label: 'See it over the emulator', hint: 'Shows sample names for a minute while you move the sliders', button: 'Preview', act: 'nt-preview',
                show: (d) => d.enabled, onClick: () => showPreview() },
            { type: 'button', label: 'Default position for this game', button: 'Reset position', act: 'nt-reset',
                show: (d) => d.enabled && !!d.rom, onClick: () => { delete cfg.layouts[cfg.rom]; Object.assign(cfg, layoutFor(cfg.rom, cfg.layouts)); store.save(); fc.settings.refresh('name-tags'); place(); } },
            { type: 'note', label: 'Works with the emulator in a window or in borderless fullscreen. Its default fullscreen draws over every other window, so the names can’t show there.', show: (d) => d.enabled }
        ] : [
            { type: 'note', label: 'Names in the game picture need Windows PowerShell, so they can’t be shown here.' }
        ]
    });
    return api;
}

const api = {
    showPreview,
    supported: SUPPORTED,
    diag: () => ['Name tags: ' + (cfg && cfg.enabled ? 'on' : 'off') + ', game ' + (cfg ? cfg.rom || '-' : '-')]
};

module.exports = { id: 'name-tags', name: 'Names in the game picture', needs: ['emu-window'], start, layoutFor, cleanLayout, tagSpots, DEFAULT_LAYOUT, PRESETS };
Object.keys(api).forEach(k => { if (!(k in module.exports)) Object.defineProperty(module.exports, k, Object.getOwnPropertyDescriptor(api, k)); });
