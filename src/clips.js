/**
 * Fightcord: match clips (4.6)
 *
 * In a room where you watch (a live match or a replay), the Clip button or the C key turns the last 30 seconds into
 * a video: the game's picture and its own sound, never your voice chat or music. Here you watch it back, cut it to the
 * good part, and save it or send it to a chat.
 *
 * The last half minute only ever lies in memory, and only in those rooms: nothing runs during your own matches. Nothing
 * goes onto the disk until you press Clip, and what isn't saved is gone when the window closes. (emu-clip.js makes the video)
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const maker = require('./emu-clip.js');

// (not fs.promises: those go through a file 16 KB at a time, each piece waiting for its turn on a busy page. 20 MB took 12 seconds)
const readFile = (f) => new Promise((ok, no) => fs.readFile(f, (e, d) => e ? no(e) : ok(d)));
const writeFile = (f, d, o) => new Promise((ok, no) => fs.writeFile(f, d, o, (e) => e ? no(e) : ok()));

const MIN = 1000;                      // the shortest clip, ms
let fc = null, store = null, cfg = null, cur = null;
const T = (s, v) => fc.t(s, v);
const E = (s) => fc.fmt.esc(s);
const mod = (id) => fc.modules.get(id);
const SUPPORTED = typeof process !== 'undefined' && process.platform === 'win32';

/* -------------------------------------------------------------------- pure */

const clock = (ms) => { const s = Math.max(0, ms) / 1000, m = Math.floor(s / 60); return m + ':' + String(Math.floor(s - m * 60)).padStart(2, '0') + '.' + Math.floor(s * 10 % 10); };
// moving one end of the cut: never past the other, never shorter than a second -> [a, b]
function cut(a, b, which, to, all) {
    const min = Math.min(MIN, all);
    if (which === 'a') return [Math.max(0, Math.min(Math.round(to), b - min)), b];
    return [a, Math.min(all, Math.max(Math.round(to), a + min))];
}
// "Ann vs Ben, Street Fighter III 2026-12-27 12.30.05.mp4", with nothing Windows can't have in a file's name
function fileName(o, at) {
    const p = (n) => String(n).padStart(2, '0'), d = new Date(at);
    const t = [(o.players || []).slice(0, 2).join(' vs '), o.game].map(s => String(s || '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean).join(', ').slice(0, 100).trim();
    return (t || 'Fightcord clip') + ' ' + [d.getFullYear(), p(d.getMonth() + 1), p(d.getDate())].join('-') + ' ' + [p(d.getHours()), p(d.getMinutes()), p(d.getSeconds())].join('.') + '.mp4';
}

// The video as Fightcord shows it, not as it's saved: with HDR on in Windows, Fightcade's Chromium lets the graphics card
// unpack H.264 and gets it far too bright. Called High 10 (it reads the same) no card takes it, and the colours are right.
function shown(data) {
    if (typeof Buffer === 'undefined' || !Buffer.isBuffer(data)) return data;                                // (the dev harness)
    for (let i = data.indexOf('avcC'); i >= 0; i = data.indexOf('avcC', i + 4)) {
        if (data[i + 4] !== 1 || data[i + 5] !== 100 || (data[i + 12] & 31) !== 7 || data[i + 13] !== 100) continue;   // the same letters somewhere in the picture
        const b = Buffer.from(data);
        b[i + 5] = b[i + 13] = 110;
        return b;
    }
    return data;
}

/* ------------------------------------------------------------------- files */

const tmpDir = () => path.join(os.tmpdir(), 'fightcord-clips');
// the kept half minute is a file until the window closes, or until what still reads it is done
function hold(c, p) {
    c.uses = (c.uses || 0) + 1;
    const end = () => { if (!--c.uses && c.gone) drop(c.raw); };
    p.then(end, end);
    return p;
}
const drop = (f) => { if (f) fs.unlink(f, () => { /* gone already */ }); };
// left behind by a crash
function sweep() {
    const dir = tmpDir();
    fs.readdir(dir, (e, l) => (l || []).filter(f => /^c\d+\w*\.(fcmclip|mp4)$/.test(f)).forEach(f => { const p = path.join(dir, f); fs.stat(p, (e2, s) => { if (!e2 && Date.now() - s.mtimeMs > 3600000) drop(p); }); }));
}
function outDir() {
    let v = '';
    try { v = require('electron').remote.app.getPath('videos'); } catch (e) { /* the harness */ }
    return path.join(v || path.join(os.homedir(), 'Videos'), 'Fightcord');
}

/* -------------------------------------------------------------- the window */

// o: { save(file) -> Promise of ms, players: [name, name], game, channel }
function take(o) {
    if (cur) return;
    const at = Date.now(), base = path.join(tmpDir(), 'c' + at);
    const c = cur = { o, raw: base + '.fcmclip', whole: null, part: null, a: 0, b: 0, all: 0, busy: '', gone: false };
    const box = document.createElement('div');
    box.className = 'fcmcl';
    box.innerHTML = '<div class="v"><div class="fcmclW" role="status"></div></div>';
    const m = fc.ui.modal({
        title: T('Clip'), body: box, width: 720,
        actions: [{ label: T('Send in chat'), kind: 'sec', fn: (b) => { sendMenu(c, m.el.querySelector('.fc-modal-f [data-i="0"]')); return false; } }, { label: T('Save video'), fn: () => { save(c); return false; } }],
        onClose: () => { c.gone = true; if (cur === c) cur = null; if (c.job) c.job.cancel(); if (c.url) URL.revokeObjectURL(c.url); if (!c.uses) drop(c.raw); }
    });
    c.el = box; c.m = m; c.name = fileName(o, at);
    wait(c, T('Making the clip…'));
    fs.mkdir(tmpDir(), { recursive: true }, () => {
        hold(c, o.save(c.raw).then(ms => {
            if (!(ms > 0)) throw Object.assign(new Error('nothing kept'), { none: true });
            if (c.gone) throw new Error('cancelled');
            return film(c, 0, 0);
        })).then(v => {
            if (c.gone) return;
            c.whole = v.data; c.all = c.b = v.ms; c.sound = v.sound;
            wait(c, '');
            draw(c);
        }).catch(e => {
            if (c.gone) return;
            fc.log.warn('clip', e.message);
            wait(c, e.none ? T('There’s nothing to clip yet. Watch for a few seconds first.') : T('The clip couldn’t be made. Try again.'), true);
        });
    });
}
let films = 0, fake = null;
async function film(c, start, end) {
    if (fake) return fake(start, end);
    const to = c.raw.replace(/\.fcmclip$/, 'p' + (++films) + '.mp4');
    try {
        const m = await maker.make({ from: c.raw, to, start, end });
        return Object.assign(m, { data: await readFile(to) });
    } finally { drop(to); }
}
// what's going on, in place of the buttons' work: '' = nothing
function wait(c, text, bad) {
    c.busy = text;
    const w = c.el.querySelector('.fcmclW');
    if (w) { w.innerHTML = text ? (bad ? fc.ui.icon('warn') : '<i class="fcmclSp"></i>') + `<b>${E(text)}</b>` : ''; w.classList.toggle('on', !!text); }
    c.m.el.querySelectorAll('.fc-modal-f [data-i]').forEach(b => { b.disabled = !!text || !c.whole; });
}

function draw(c) {
    const v = document.createElement('video');
    c.v = v;
    c.url = URL.createObjectURL(new Blob([shown(c.whole)], { type: 'video/mp4' }));
    v.src = c.url; v.volume = .8; v.playsInline = true; v.disablePictureInPicture = true;
    c.el.querySelector('.v').prepend(v);
    const bar = document.createElement('div');
    bar.className = 'fcmclB';
    const end = (k, label) => `<i class="h ${k}" data-h="${k}" role="slider" tabindex="0" aria-label="${E(label)}" aria-valuemin="0" aria-valuemax="${c.all}"></i>`;
    bar.innerHTML = `<span class="p"></span><div class="tr"><div class="on"></div><div class="at"></div>${end('a', T('Start of the clip'))}${end('b', T('End of the clip'))}</div>`;
    const note = document.createElement('div');
    note.className = 'fcmclN';
    c.el.append(bar, note);
    const tr = bar.querySelector('.tr'), at = bar.querySelector('.at'), pc = (ms) => (100 * ms / c.all) + '%';
    const paint = () => {
        bar.querySelector('.on').style.left = pc(c.a); bar.querySelector('.on').style.right = pc(c.all - c.b);
        ['a', 'b'].forEach(k => { const h = bar.querySelector('.h.' + k); h.style.left = pc(c[k]); h.setAttribute('aria-valuenow', c[k]); h.setAttribute('aria-valuetext', clock(c[k])); });
        fc.ui.setHtml(note, `<span>${E(T('{a} to {b}', { a: clock(c.a), b: clock(c.b) }))}</span><b>${E(T('{n} seconds', { n: ((c.b - c.a) / 1000).toFixed(1) }))}</b>` + (c.sound ? '' : `<em>${fc.ui.icon('info')}${E(T('Without sound: Windows didn’t give any for this one'))}</em>`));
    };
    const button = () => { const p = bar.querySelector('.p'), on = p.contains(document.activeElement); fc.ui.setHtml(bar.querySelector('.p'), fc.ui.btn('', { kind: 'ghost', icon: v.paused ? 'play' : 'pause', title: v.paused ? 'Play' : 'Pause', act: 'cl-play' })); if (on && p.querySelector('.fc-btn')) p.querySelector('.fc-btn').focus(); };
    const toggle = () => { if (v.paused) { if (v.currentTime * 1000 >= c.b - 50 || v.currentTime * 1000 < c.a) v.currentTime = c.a / 1000; v.play().catch(() => { /* closed */ }); } else v.pause(); };
    const move = (k, to) => { [c.a, c.b] = cut(c.a, c.b, k, to, c.all); c.part = null; v.pause(); v.currentTime = Math.max(0, (k === 'a' ? c.a : c.b - 40) / 1000); paint(); };
    v.addEventListener('play', button); v.addEventListener('pause', button);
    v.addEventListener('click', toggle);
    bar.querySelector('.p').addEventListener('click', toggle);
    // the picture plays the cut round and round
    let on = false;
    const tick = () => {
        if (c.gone) return;
        const t = v.currentTime * 1000;
        if (!v.paused && (t >= c.b || t < c.a - 100)) v.currentTime = c.a / 1000;
        at.style.left = pc(Math.min(c.all, t));
        if (v.paused) on = false; else requestAnimationFrame(tick);         // (a frame asked for is the whole page looked at again)
    };
    const go = () => { if (!on) { on = true; requestAnimationFrame(tick); } };
    ['play', 'seeked', 'loadeddata'].forEach(e => v.addEventListener(e, go));
    v.addEventListener('ended', () => { v.currentTime = c.a / 1000; v.play().catch(() => { /* closed */ }); });
    const ms = (e) => { const b = tr.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - b.left) / b.width)) * c.all; };
    tr.addEventListener('pointerdown', (e) => {
        if (c.busy) return;
        const h = e.target.dataset && e.target.dataset.h;
        e.preventDefault();
        if (!h) { v.currentTime = Math.min(c.b, Math.max(c.a, ms(e))) / 1000; return; }
        e.target.focus();
        const go = (x) => move(h, ms(x)), stop = () => { window.removeEventListener('pointermove', go); window.removeEventListener('pointerup', stop); window.removeEventListener('pointercancel', stop); };
        window.addEventListener('pointermove', go); window.addEventListener('pointerup', stop); window.addEventListener('pointercancel', stop);
    });
    c.m.el.addEventListener('keydown', (e) => {
        const h = e.target.dataset && e.target.dataset.h, d = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
        if (h && d && !c.busy) { e.preventDefault(); e.stopPropagation(); move(h, c[h] + d * (e.shiftKey ? 1000 : 100)); }
        else if (e.key === ' ' && e.target.tagName !== 'BUTTON') { e.preventDefault(); e.stopPropagation(); toggle(); }
    });
    paint(); button(); go();
    v.play().catch(() => { /* closed */ });
}

/* ------------------------------------------------------------ save and send */

// the video as it's cut now
async function video(c) {
    if (c.a <= 0 && c.b >= c.all) return c.whole;
    if (!c.part) c.part = (await hold(c, film(c, c.a, c.b))).data;
    return c.part;
}
// (a clip you were saving is worth a word when its window is closed already)
const failed = (c, e, text) => { fc.log.warn('clip', e.message); if (!c.gone) wait(c, ''); else if (!c.saving) return; if (!/cancelled/.test(e.message)) fc.ui.toast(text || T('The clip couldn’t be made. Try again.'), { kind: 'danger', icon: 'warn', sub: e.message }); };
async function save(c) {
    if (c.busy || !c.whole) return;
    wait(c, T('Saving…'));
    let text = '';
    c.saving = true;
    try {
        const data = await video(c);
        text = T('The clip couldn’t be saved. Try again.');
        await fs.promises.mkdir(outDir(), { recursive: true });
        // never over another one: the same clip cut differently is a second file
        let f = '';
        for (let i = 1; !f; i++) {
            const to = path.join(outDir(), i > 1 ? c.name.replace(/\.mp4$/, ' (' + i + ').mp4') : c.name);
            try { await writeFile(to, data, { flag: 'wx' }); f = to; } catch (e) { if (e.code !== 'EEXIST' || i > 99) throw e; }
        }
        fc.ui.toast(T('Clip saved'), { icon: 'video', sub: T('In your Videos folder, under Fightcord.'), ms: 9000, actions: [{ label: T('Show in folder'), fn: () => { try { require('electron').shell.showItemInFolder(f); } catch (e) { /* the harness */ } } }] });
        if (!c.gone) wait(c, '');
    } catch (e) { failed(c, e, text); }
    c.saving = false;
}
// cut, then up -> its link
async function link(c) {
    const U = mod('uploads');
    if (c.v) c.v.pause();
    wait(c, T('Making the clip…'));
    let text = '';
    try {
        const data = await video(c);
        text = T('Couldn’t send the clip');
        if (c.gone) throw new Error('cancelled');
        c.job = U.put(data, 'video/mp4', (f) => { if (!c.gone) wait(c, T('Uploading {n}%', { n: Math.round(f * 100) })); });
        const url = await c.job.promise;
        c.job = null;
        if (!c.gone) wait(c, '');
        return url;
    } catch (e) { c.job = null; failed(c, e, text); throw e; }
}
function sendMenu(c, btn) {
    const U = mod('uploads'), L = mod('lobbies');
    if (c.busy || !c.whole) return;
    if (!U || !U.put) { fc.ui.toast(T('Turn on Pictures in chat to send clips'), { icon: 'info' }); return; }
    const sent = () => { fc.ui.toast(T('Clip sent'), { icon: 'send' }); c.m.close(); };
    const ch = fc.app.activeChannel && fc.app.activeChannel(), items = [];
    // (the chat this was meant for: you can be in another channel once it's up)
    const to = fc.app.chatInput(), id = fc.app.activeChannelId && fc.app.activeChannelId();
    if (ch && to) items.push({ label: T('To everyone in {name}', { name: String(ch.name || '').replace(/\s*\([^)]*\)\s*$/, '') }), icon: 'chat', fn: () => link(c).then(url => { if ((!id || fc.app.activeChannelId() === id) && U.post(url, to)) sent(); else { fc.ui.copy(url); fc.ui.toast(T('Uploaded: the link is copied'), { icon: 'link' }); } }, () => { /* said already */ }) });
    if (L && L.sendTo && L.hasChats()) items.push({ label: T('To a DM or a lobby'), icon: 'forward', fn: () => L.sendTo({ title: T('Send the clip'), text: c.name.replace(/\.mp4$/, ''), link: () => link(c), done: (n) => { if (n) sent(); else fc.ui.toast(T('Couldn’t send the clip'), { kind: 'warning', icon: 'warn' }); } }) });
    items.push({ label: T('Upload and copy the link'), icon: 'link', fn: () => link(c).then(url => { fc.ui.copy(url); fc.ui.toast(T('Uploaded: the link is copied'), { icon: 'link' }); }, () => { /* said already */ }) });
    fc.ui.menu(btn, items);
}

const CSS = `
.fcmcl .v { position: relative; width: 100%; padding-top: min(75%, 56vh); background: #000; border-radius: var(--fc-r2); overflow: hidden; }
.fcmcl video { position: absolute; left: 0; top: 0; width: 100%; height: 100%; object-fit: contain; cursor: pointer; }
.fcmclW { position: absolute; left: 0; top: 0; right: 0; bottom: 0; display: none; flex-direction: column; align-items: center; justify-content: center; padding: 24px; background: rgba(0, 0, 0, .72); text-align: center; }
.fcmclW.on { display: flex; }
.fcmclW b { color: #fff; font: 600 var(--fc-fs-chat)/1.4 var(--fc-font); font-variant-numeric: tabular-nums; }
.fcmclW .fc-ic { width: 28px; height: 28px; margin-bottom: 12px; color: var(--fc-warning); }
.fcmclSp { width: 28px; height: 28px; margin-bottom: 14px; border-radius: 50%; border: 3px solid rgba(255, 255, 255, .25); border-top-color: #fff; animation: fcSpin .8s linear infinite; }
/* the finished clip fades in over the black where it was being made */
.fcmcl video { animation: fcIn var(--fc-slow) ease both; }
.fcmclB { display: flex; align-items: center; margin-top: 14px; }
.fcmclB .p { flex: none; margin-right: 16px; }
.fcmclB .tr { position: relative; flex: 1; height: 36px; margin: 0 14px; border-radius: var(--fc-r1); background: var(--fc-s4); cursor: pointer; touch-action: none; }
.fcmclB .on { position: absolute; top: 0; bottom: 0; border: solid var(--fc-accent); border-width: 2px 0; background: var(--fc-hover, rgba(255, 255, 255, .06)); }
.fcmclB .at { position: absolute; top: 4px; bottom: 4px; width: 2px; margin-left: -1px; background: var(--fc-head); pointer-events: none; }
.fcmclB .h { position: absolute; top: 0; bottom: 0; width: 14px; background: var(--fc-accent); cursor: ew-resize; }
.fcmclB .h::after { content: ''; position: absolute; left: 6px; top: 11px; bottom: 11px; width: 2px; background: var(--fc-on-accent, #fff); }
.fcmclB .h.a { margin-left: -14px; border-radius: 4px 0 0 4px; }
.fcmclB .h.b { border-radius: 0 4px 4px 0; }
.fcmclB .h:focus { outline: none; }
html.fc-keys .fcmclB .h:focus { outline: 2px solid var(--fc-head); outline-offset: 1px; }
.fcmclN { display: flex; align-items: center; margin-top: 10px; color: var(--fc-muted); font: var(--fc-fs-md)/1.4 var(--fc-font); font-variant-numeric: tabular-nums; }
.fcmclN b { margin-left: 12px; color: var(--fc-text); font-weight: 600; }
.fcmclN em { display: flex; align-items: center; margin-left: auto; font-style: normal; }
.fcmclN em .fc-ic { width: 16px; height: 16px; margin-right: 6px; }
`;

function start(f) {
    fc = f;
    store = fc.config('clips', { on: true });
    cfg = store.data;
    fc.ui.style('fcmclStyle', CSS);
    fc.own(() => { if (cur) cur.m.close(); fc.ui.style('fcmclStyle', null); });
    if (SUPPORTED) sweep();
    fc.settings.block({
        id: 'clips', section: 'match', title: 'Match clips', hint: 'The last 30 seconds of a match or replay you watch, as a video',
        store, order: 13,
        fields: SUPPORTED ? [
            { key: 'on', type: 'switch', label: 'Clip button in rooms where you watch', hint: 'Keeps the last 30 seconds in memory while you watch, never during your own matches. The sound is the game’s only', onChange: (v) => fc.emit('clips:on', v !== false && cfg.on) }
        ] : [{ type: 'note', label: 'Clips need Windows.' }]
    });
    return api;
}

const api = {
    on: () => !!(cfg && cfg.on && SUPPORTED),
    take: (o) => take(o),
    _cur: () => cur,
    _fake: (f) => { fake = f; }                                   // the dev harness: a video without an emulator
};

module.exports = { _hold: hold, id: 'clips', name: 'Match clips', needs: ['emu-dock'], start, cut, clock, fileName, shown, take: api.take, on: api.on, _cur: api._cur, _fake: api._fake };
