/**
 * Fightcord: the see-through window over the emulator's picture (4.4; it was part of name-tags.js before)
 *
 * One window and one helper for everything Fightcord draws over an FBNeo game: the names (name-tags.js) and
 * the small overlay (game-overlay.js). The emulator runs no scripts online and is never touched: this is a
 * window of our own laid exactly over its picture, and clicks go straight through it.
 *
 *   const w = fc.modules.get('emu-window');
 *   w.use('names', (geo) => ...)   start following the emulator; geo { w, h, scale } on every new size
 *   w.set('names', state)          what this layer shows (null = nothing); the window only shows with content
 *   w.drop('names')                done: the last one out closes the window and stops the helper
 *
 * It hides when the emulator isn't in front. The emulator's exclusive fullscreen draws over every other
 * window, so nothing can show there; borderless fullscreen and windows are fine.
 *
 * The window is found by a small read-only helper (C#, compiled by Windows PowerShell like the goal reader
 * in fight-stats.js) that only asks Windows where the emulator's window is.
 */
'use strict';

const fs = require('fs');
const path = require('path');

let fc = null;
// the helper is C# compiled by Windows PowerShell and follows a Windows window: Windows only
const SUPPORTED = typeof process !== 'undefined' && process.platform === 'win32';

/* --------------------------------------------------------------- the picture */

// where the game picture sits inside the emulator's client area (same units as client):
// FBNeo stretches it to fill ("allow stretching") or fits it at the game's shape, centred
function pictureRect(client, opts) {
    const c = client || {}, o = opts || {};
    const w = Math.max(0, +c.w || 0), h = Math.max(0, +c.h || 0);
    if (!w || !h) return null;
    if (o.stretch) return { x: +c.x || 0, y: +c.y || 0, w, h };
    const aspect = +o.aspect > 0 ? +o.aspect : 4 / 3;
    let pw = w, ph = w / aspect;
    if (ph > h) { ph = h; pw = h * aspect; }
    return { x: (+c.x || 0) + (w - pw) / 2, y: (+c.y || 0) + (h - ph) / 2, w: pw, h: ph };
}

// the emulator's ini -> { stretch } (FBNeo: bVidFullStretch 1 = fill the window, else keep the shape)
function iniPicture(text) {
    const t = String(text || '');
    return { stretch: /^[ \t]*bVidFullStretch[ \t]+1[ \t\r]*$/m.test(t) };
}

/* ----------------------------------------------------------- window helper */

const TRACKER_CS = String.raw`using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

// Fightcord: where is the emulator's window? Only asks Windows about it; never touches the emulator.
public static class FcWinTracker {
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref POINT p);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr ctx);

    static void Say(string s) { Console.Out.WriteLine(s); Console.Out.Flush(); }

    public static void Run() {
        // Fightcord closes our input when it stops (or quits): stop with it
        var stdin = new Thread(delegate () { try { Console.In.ReadToEnd(); } catch (Exception) { } Environment.Exit(0); });
        stdin.IsBackground = true; stdin.Start();
        // real screen pixels, whatever the scaling of the monitor the emulator is on
        try { SetThreadDpiAwarenessContext((IntPtr)(-4)); } catch (Exception) { }
        string last = "";
        int pid = 0; IntPtr win = IntPtr.Zero; DateTime looked = DateTime.MinValue;
        while (true) {
            string now;
            try {
                if (win == IntPtr.Zero || (DateTime.UtcNow - looked).TotalSeconds > 2) {
                    looked = DateTime.UtcNow; win = IntPtr.Zero; pid = 0;
                    foreach (var p in Process.GetProcessesByName("fcadefbneo")) {
                        if (p.MainWindowHandle != IntPtr.Zero) { win = p.MainWindowHandle; pid = p.Id; break; }
                    }
                }
                RECT r; POINT o = new POINT();
                if (win == IntPtr.Zero || !IsWindowVisible(win) || !GetClientRect(win, out r) || !ClientToScreen(win, ref o)) now = "{\"none\":1}";
                else {
                    uint fgPid; GetWindowThreadProcessId(GetForegroundWindow(), out fgPid);
                    now = "{\"x\":" + o.X + ",\"y\":" + o.Y + ",\"w\":" + (r.R - r.L) + ",\"h\":" + (r.B - r.T) +
                        ",\"fg\":" + (fgPid == (uint)pid ? 1 : 0) + ",\"min\":" + (IsIconic(win) ? 1 : 0) + "}";
                }
            } catch (Exception) { now = "{\"none\":1}"; win = IntPtr.Zero; }
            if (now != last) { last = now; Say(now); }
            Thread.Sleep(30);
        }
    }
}
`;

let tracker = null;                    // the PowerShell helper
let rect = null;                       // its last answer { x, y, w, h, fg, min } (screen pixels) or null

function csFile() {
    const f = path.join(__dirname, 'win-tracker.cs');
    let have = null;
    try { have = fs.readFileSync(f, 'utf8'); } catch (e) { /* not written yet */ }
    if (have !== TRACKER_CS) fs.writeFileSync(f, TRACKER_CS, 'utf8');
    return f;
}

function startTracker() {
    if (tracker) return;
    let cp = null;
    try { cp = require('child_process'); } catch (e) { return; }
    let cs;
    try { cs = csFile(); } catch (e) { fc.log('could not write the window helper', e && e.message); return; }
    const cmd = "Add-Type -Path '" + cs.replace(/['\u2018-\u201b]/g, (c) => c + c) + "'; [FcWinTracker]::Run()";
    let c;
    try { c = cp.spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }); } catch (e) { return; }
    tracker = c;
    let buf = '', err = '';
    c.stdout.on('data', (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
            if (line[0] !== '{') continue;
            try { const o = JSON.parse(line); rect = o.none ? null : o; } catch (e) { continue; }
            place();
        }
    });
    c.stderr.on('data', (d) => { err = (err + d).slice(-400); });
    c.on('error', () => { if (tracker === c) tracker = null; });
    c.on('exit', (code) => { if (tracker === c) { tracker = null; rect = null; place(); } if (code) fc.log('window helper exited', code, err.trim()); });
}

function stopTracker() {
    const c = tracker;
    tracker = null; rect = null;
    if (!c) return;
    try { c.stdin.end(); } catch (e) { /* gone */ }
    setTimeout(() => { try { c.kill(); } catch (e) { /* gone */ } }, 3000);
}

/* ------------------------------------------------------------ the window */

const TITLE = 'Fightcord names';
// The page inside. Names and messages come from other people: text only ever goes in as textContent, and the
// icons are the fixed ones below.
const ICONS = {
    mic: '<path d="M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1 -3 3a3 3 0 0 1 -3 -3v-5a3 3 0 0 1 3 -3z"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
    micOff: '<path d="M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1 -3 3a3 3 0 0 1 -3 -3v-5a3 3 0 0 1 3 -3z"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M3 3l18 18"/>',
    chat: '<path d="M4 5h16v11H9l-5 4z"/>',
    sword: '<path d="M14.5 17.5 3 6V3h3l11.5 11.5M13 19l6-6M16 16l4 4M19 21l2-2"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>'
};
const PAGE = '<!doctype html><html><head><meta charset="utf-8"><title>' + TITLE + `</title><style>
html,body{margin:0;background:transparent;overflow:hidden;width:100%;height:100%;-webkit-user-select:none;user-select:none}
img{position:absolute;display:block;pointer-events:none}
#stack{position:absolute;display:flex;flex-direction:column;align-items:flex-start;max-width:28%;color:#fff;font-family:'Segoe UI',sans-serif;font-weight:600;line-height:1.2;pointer-events:none}
#stack.right{align-items:flex-end}
.r{box-sizing:border-box;max-width:100%;margin-bottom:.4em;padding:.38em .7em .42em .6em;background:rgba(8,10,16,.82);border-left:max(2px,.17em) solid var(--a);white-space:nowrap}
.right .r{border-left:0;border-right:max(2px,.17em) solid var(--a);padding:.38em .6em .42em .7em}
.l{display:flex;align-items:center;min-width:0}
.t{min-width:0;overflow:hidden;text-overflow:ellipsis}
.n{flex:none;margin-left:.9em;font-variant-numeric:tabular-nums}
.s{overflow:hidden;text-overflow:ellipsis;color:#b9bfd3;font-size:.8em;font-weight:500}
.p{display:flex;align-items:center;min-width:0;color:#a9afc3}
.p+.p{margin-left:.9em}
.v .l{flex-wrap:wrap}
.v .p{margin:0 .9em 0 0}
.v .p:last-child{margin-right:0}
.v .t{max-width:10em}
.p.on{color:#fff}
.p.bad{color:#ff8a8c}
svg{flex:none;width:1.05em;height:1.05em;margin-right:.35em;fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}
.p.on svg{color:#4ade80}
.d{flex:none;width:.6em;height:.6em;margin-right:.4em;border-radius:50%;background:#5b6178}
.p.on .d{background:#4ade80}
.b{height:.18em;margin-top:.3em;background:rgba(255,255,255,.18)}
.b i{display:block;height:100%;background:var(--a)}
.call{padding:0;border:0;background:none;font-family:'FC Display','Segoe UI',sans-serif;font-weight:400;font-size:2.1em;line-height:1.15;text-shadow:0 .06em 0 rgba(0,0,0,.9),0 0 .3em rgba(0,0,0,.8)}
.right .call{padding:0;border:0}
.in{animation:in .14s ease-out}
@keyframes in{from{opacity:0;transform:translateX(-.6em)}}
@media (prefers-reduced-motion:reduce){.in{animation:none}}
</style></head><body><img id="p1" hidden><img id="p2" hidden><div id="stack"></div><script>
var IC=` + JSON.stringify(ICONS) + `,rows={};
function el(c,t){var e=document.createElement('div');e.className=c;if(t!=null)e.textContent=t;return e;}
function ic(k){var s=el('');s.innerHTML='<svg viewBox="0 0 24 24">'+(IC[k]||'')+'</svg>';return s.firstChild;}
function fill(e,r){e.textContent='';var l=el('l');
if(r.k==='call'){e.textContent=r.t;return;}
if(r.k==='voice'){e.classList.add('v');(r.p||[]).forEach(function(p){var b=el('p'+(p.bad?' bad':p.on?' on':''));b.appendChild(p.i?ic(p.i):el('d'));b.appendChild(el('t',p.t));l.appendChild(b);});e.appendChild(l);return;}
if(r.i)l.appendChild(ic(r.i));l.appendChild(el('t',r.t));if(r.n!=null)l.appendChild(el('n',r.n));e.appendChild(l);
if(r.s)e.appendChild(el('s',r.s));
if(r.f!=null){var b=el('b'),i=document.createElement('i');i.style.width=Math.round(r.f*100)+'%';b.appendChild(i);e.appendChild(b);}}
window.__set=function(id,s){
if(id==='names'){["p1","p2"].forEach(function(k){var e=document.getElementById(k),t=s&&s[k];
if(!t){e.hidden=true;return;}if(e.getAttribute("src")!==t.src)e.src=t.src;e.style.height=t.h+"px";e.style.top=t.top+"px";
e.style.left=t.left!=null?t.left+"px":"auto";e.style.right=t.right!=null?t.right+"px":"auto";e.hidden=false;});return;}
if(id==='font'){if(!document.getElementById('f')){var y=document.createElement('style');y.id='f';y.textContent="@font-face{font-family:'FC Display';src:url("+s+")}";document.head.appendChild(y);}return;}
if(id!=='stack')return;
var h=document.getElementById('stack'),want=(s&&s.rows)||[],seen={};
if(s){h.className=s.right?'right':'';h.style.left=s.right?'auto':s.x+'px';h.style.right=s.right?s.x+'px':'auto';h.style.top=s.y+'px';h.style.fontSize=s.px+'px';h.style.setProperty('--a',s.a);}
want.forEach(function(r){seen[r.id]=1;var j=JSON.stringify(r),o=rows[r.id];
if(!o){o=rows[r.id]={e:el('r in'+(r.k==='call'?' call':'')),j:''};}
if(o.j!==j){o.j=j;fill(o.e,r);}});
Object.keys(rows).forEach(function(k){if(!seen[k]){rows[k].e.remove();delete rows[k];}});
want.forEach(function(r,i){var e=rows[r.id].e;if(h.children[i]!==e)h.insertBefore(e,h.children[i]||null);});};
</script></body></html>`;

let remote = null, win = null, winReady = false;
const users = new Map();               // layer -> { onPlace, state }
const shown = new Map();               // layer -> what the page has (JSON)
let geo = null, geoKey = '';           // where the picture is now { x, y, w, h, scale } (Electron's units); null = hidden
let pic = { stretch: false };          // from the emulator's ini
let font = '';                         // the big lettering's font, sent once per window

function electron() {
    if (remote) return remote;
    try { remote = require('electron').remote || null; } catch (e) { remote = null; }
    return remote;
}

function ensureWindow() {
    if (win && !win.isDestroyed()) return win;
    const r = electron();
    if (!r || !r.BrowserWindow) return null;
    winReady = false;
    shown.clear();
    win = new r.BrowserWindow({
        width: 10, height: 10, show: false, frame: false, transparent: true, resizable: false, movable: false,
        minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, focusable: false,
        hasShadow: false, alwaysOnTop: true, title: TITLE,
        webPreferences: { nodeIntegration: false, contextIsolation: true, backgroundThrottling: false }
    });
    try { win.setIgnoreMouseEvents(true); } catch (e) { /* older */ }
    try { win.setAlwaysOnTop(true, 'screen-saver'); } catch (e) { /* plain on-top then */ }
    const me = win;
    win.webContents.once('did-finish-load', () => { if (me !== win) return; winReady = true; push(); });
    win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(PAGE));
    return win;
}

function closeWindow() {
    const w = win;
    win = null; winReady = false; shown.clear();
    try { if (w && !w.isDestroyed()) w.destroy(); } catch (e) { /* gone */ }
}

// a window left over from a page that reloaded (Fightcord restarting) would float there forever
function closeStale() {
    const r = electron();
    if (!r || !r.BrowserWindow) return;
    try { r.BrowserWindow.getAllWindows().forEach(w => { if (w !== win && !w.isDestroyed() && w.getTitle() === TITLE) w.destroy(); }); } catch (e) { /* fine */ }
}

// give the page what changed, layer by layer
function push() {
    if (!win || win.isDestroyed() || !winReady) return;
    const send = (id, s) => {
        if (s === (shown.get(id) || 'null')) return;
        shown.set(id, s);
        win.webContents.executeJavaScript('window.__set(' + JSON.stringify(id) + ',' + s.replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029') + ')').catch(() => { /* reloading */ });
    };
    if (font) send('font', JSON.stringify(font));
    new Set([...users.keys(), ...shown.keys()]).forEach(id => { if (id !== 'font') send(id, JSON.stringify((users.get(id) || {}).state || null)); });
}

// screen pixels -> the units Electron places windows in
function toDip(r) {
    const e = electron();
    const sc = e && e.screen;
    if (sc && typeof sc.screenToDipRect === 'function') {
        try { return sc.screenToDipRect(null, { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.w), height: Math.round(r.h) }); } catch (e2) { /* below */ }
    }
    const f = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    return { x: Math.round(r.x / f), y: Math.round(r.y / f), width: Math.round(r.w / f), height: Math.round(r.h / f) };
}
function scaleAt(dip) {
    const e = electron();
    try { return e.screen.getDisplayMatching(dip).scaleFactor || 1; } catch (err) { return (typeof window !== 'undefined' && window.devicePixelRatio) || 1; }
}

/* ------------------------------------------------------------- the layers */

const hasContent = () => [...users.values()].some(u => u.state);

// the emulator's window moved, changed size, or went behind something
function place() {
    if (!fc) return;
    const ok = users.size && rect && rect.fg && !rect.min && rect.w > 40 && rect.h > 40;
    const p = ok ? pictureRect(rect, pic) : null;
    if (!p) { geo = null; show(); return; }
    const dip = toDip(p);
    geo = { x: dip.x, y: dip.y, w: dip.width, h: dip.height, scale: scaleAt(dip) };
    const key = geo.w + 'x' + geo.h + '@' + geo.scale;
    if (key !== geoKey) { geoKey = key; users.forEach(u => tell(u)); }
    show();
}
function tell(u) { try { u.onPlace({ w: geo.w, h: geo.h, scale: geo.scale }); } catch (e) { fc.log.warn('overlay layer', e && e.message); } }

function show() {
    if (!geo || !hasContent()) {
        push();
        if (win && !win.isDestroyed() && win.isVisible()) win.hide();
        return;
    }
    const w = ensureWindow();
    if (!w) return;
    const b = w.getBounds();
    if (b.x !== geo.x || b.y !== geo.y || b.width !== geo.w || b.height !== geo.h) w.setBounds({ x: geo.x, y: geo.y, width: geo.w, height: geo.h });
    push();
    // (moveTop: a game inside a live room is itself on top of other windows, emu-dock.js)
    if (!w.isVisible()) { w.showInactive(); try { w.moveTop(); } catch (e) { /* older */ } }
}

function readIni() {
    return new Promise((resolve) => {
        const f = path.resolve(__dirname, '..', '..', '..', '..', '..', 'emulator', 'fbneo', 'config', 'fcadefbneo.ini');
        fs.readFile(f, 'latin1', (e, text) => { pic = iniPicture(e ? '' : text); resolve(pic); });
    });
}

// start following the emulator for this layer; asking again only asks for its size once more
function use(id, onPlace) {
    if (!SUPPORTED || !fc) return false;
    const had = users.get(id);
    users.set(id, { onPlace, state: had ? had.state : null });
    readIni().then(() => {
        const u = users.get(id);
        if (!u || u.onPlace !== onPlace) return;
        startTracker(); closeStale();
        place();
        if (geo) tell(u);
    });
    return true;
}
function set(id, state) {
    const u = users.get(id);
    if (!u) return;
    u.state = state || null;
    show();
}
function drop(id) {
    if (!users.delete(id)) return;
    if (users.size) { show(); return; }
    geo = null; geoKey = '';
    closeWindow();
    stopTracker();
}

// is this match in FBNeo? (match:start's event)
const isFbneo = (ev) => {
    const c = ev && ev.channel ? fc.app.channel(ev.channel) : null;
    return c && c.emulator ? /fbneo/i.test(c.emulator) : !!(ev && ev.rom);
};

/* ------------------------------------------------------------------ module */

function start(f) {
    fc = f;
    closeStale();
    fc.own(() => { users.clear(); geo = null; geoKey = ''; closeWindow(); stopTracker(); });
    return api;
}

const api = {
    use, set, drop, isFbneo,
    supported: SUPPORTED,
    // false when there's no Electron to open a window with (the dev harness)
    canShow: () => !!electron(),
    font: (url) => { font = String(url || ''); push(); },
    running: () => !!tracker,
    page: () => PAGE,
    diag: () => [
        'Overlay window: ' + (win && !win.isDestroyed() ? (win.isVisible() ? 'shown' : 'hidden') : 'none') + ', helper ' + (tracker ? 'running' : 'stopped') + ', layers ' + ([...users.keys()].join(', ') || 'none'),
        '  emulator window: ' + JSON.stringify(rect) + ', stretch ' + !!pic.stretch
    ],
    // for the tests: the helper's answers without a helper
    _rect: (r) => { rect = r; place(); },
    _users: () => users
};

module.exports = { id: 'emu-window', name: 'Overlay window', start, pictureRect, iniPicture, TRACKER_CS, PAGE, ICONS };
Object.keys(api).forEach(k => { if (!(k in module.exports)) Object.defineProperty(module.exports, k, Object.getOwnPropertyDescriptor(api, k)); });
