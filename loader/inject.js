/**
 * Fightcord loader
 *
 * Fightcade's desktop app (a nativefier build) runs exactly one file at startup:
 *   resources/app/inject/inject.js
 * This is that file. Once Fightcade's app is up it loads Fightcord's core
 * (fightcord-core.js) and then every module in  inject/fightcord/ , and the core starts
 * them in dependency order. Old-style plugins (module.exports = fn) still run as
 * require(file)(FCADE). Without a core (an older install) it falls back to that alone.
 *
 * Updates: while Fightcade starts, updater.js checks GitHub for a newer Fightcord and installs
 * it before the modules load, so you're on the new version right away (the splash says
 * "Updating…"). It gives up quietly when offline or slow; Settings -> Updates can turn it off.
 *
 * Safe mode: hold Shift while Fightcade starts (or "safeMode": true in fightcord.json)
 * -> only the core and the settings screen run.
 *
 * inject/fightcord/fightcord.json:
 *   { "version": "1.0.0", "disabled": false, "off": ["snapshot.js"] }
 *   disabled -> load nothing (Fightcade runs plain); off -> skip single plugins.
 * Settings -> "Fightcord" has an on/off switch for the whole thing.
 *
 * Installed by FightcordSetup.exe. Uninstalling restores what was here before.
 */
/* Fightcord loader */
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, 'fightcord');
const MANIFEST = path.join(DIR, 'fightcord.json');
const LOG = (...a) => console.log('[Fightcord]', ...a);

function readManifest() {
    try { return JSON.parse(fs.readFileSync(MANIFEST, 'utf8')); } catch (e) { return {}; }
}

function writeManifest(m) {
    try { fs.writeFileSync(MANIFEST, JSON.stringify(m, null, 2)); } catch (e) { LOG('could not save fightcord.json', e.message); }
}

// Fightcade's Vue app, once its globals exist (plugins read them straight away)
function whenReady(cb) {
    const app = document.querySelector('#app');
    const vue = app && app.__vue__;
    if (vue && vue._data && vue._data.global && vue._data.global.setTheme) cb(vue);
    else setTimeout(() => whenReady(cb), 300);
}

const CORE_FILE = 'fightcord-core.js';

// Shift held while Fightcade starts -> safe mode (keydown repeats while it's held)
let shiftHeld = false;
function watchShift() {
    const on = (e) => { if (e.shiftKey || e.key === 'Shift') shiftHeld = true; };
    window.addEventListener('keydown', on, true);
    return () => window.removeEventListener('keydown', on, true);
}

function loadPlugins(FCADE, manifest, safe) {
    const off = new Set(Array.isArray(manifest.off) ? manifest.off : []);
    let files = [];
    try {
        // i18n-*.js are the core's translations, not modules
        files = fs.readdirSync(DIR).filter(f => f.endsWith('.js') && f !== CORE_FILE && !/^i18n-/.test(f)).sort();
    } catch (e) {
        LOG('no plugin folder at', DIR);
        return;
    }
    let core = null;
    try { core = require(path.join(DIR, CORE_FILE)); } catch (e) { if (fs.existsSync(path.join(DIR, CORE_FILE))) console.error('[Fightcord] core failed to load:', e); }
    if (core && core.boot && core.fc && core.fc.modules) {
        const fc = core.boot(FCADE, { version: manifest.version, safe });
        for (const f of files) {
            if (off.has(f)) { fc.modules.register(f, null).state = 'off'; continue; }
            try { fc.modules.register(f, require(path.join(DIR, f))); } catch (e) { fc.modules.failed(f, e); }
        }
        const list = fc.modules.startAll({ off: [...off] });
        LOG('v' + (manifest.version || '?') + (safe ? ' SAFE MODE' : '') + ' running ' + list.filter(m => m.state === 'running').map(m => m.id).join(', '));
        const bad = list.filter(m => m.state === 'failed');
        if (bad.length) LOG('could not start: ' + bad.map(m => m.id + ' (' + (m.error || '').split(/\r?\n/)[0] + ')').join(', '));
        return;
    }
    files = files.filter(f => !off.has(f));
    const ok = [];
    for (const f of files) {
        try {
            require(path.join(DIR, f))(FCADE);
            ok.push(f);
        } catch (e) {
            console.error('[Fightcord] ' + f + ' failed to load:', e);
        }
    }
    LOG('v' + (manifest.version || '?') + ' loaded ' + ok.join(', '));
}

// "Fightcord" block at the end of Fightcade's own settings list: version and an
// off switch. Shown even while switched off, so it can be switched back on.
function settingsSwitch(manifest) {
    const place = () => {
        const host = document.querySelector('.frontendOptions');
        if (!host || host.querySelector('.fcordBlock')) return;
        const row = host.querySelector('.option');
        const dv = row && Array.from(row.attributes).find(a => a.name.startsWith('data-v-'));
        const div = document.createElement('div');
        div.className = 'option fcordBlock';
        if (dv) div.setAttribute(dv.name, '');
        div.style.cssText = 'display:block;width:100%;';
        div.innerHTML =
            '<div' + (dv ? ' ' + dv.name + '=""' : '') + ' class="title">Fightcord ' +
            '<span style="opacity:.55;font-size:11px;font-weight:normal;">v' + (manifest.version || '?') + '</span></div>' +
            '<label style="display:flex;align-items:center;margin-top:8px;cursor:pointer;font-size:13px;">' +
            '<input type="checkbox" class="fcord_on" ' + (manifest.disabled ? '' : 'checked') + ' style="flex:none;margin:0 8px 0 0;">' +
            '<span>Fightcord on<span style="opacity:.5;font-size:11px;"> off = plain Fightcade, after a restart</span></span></label>';
        div.addEventListener('click', (e) => e.stopPropagation());
        div.querySelector('.fcord_on').addEventListener('change', (e) => {
            const m = readManifest();
            m.disabled = !e.target.checked;
            writeManifest(m);
        });
        host.appendChild(div);
    };
    new MutationObserver(place).observe(document.body, { childList: true, subtree: true });
    place();
}

// FightCord splash: from page load until Fightcade has logged in (or shows its login
// screen). Plain DOM -- it runs before Fightcade's app exists. It stays for as long as Fightcade is
// loading: after a while it says so and offers a Skip button (a click elsewhere does nothing, so
// bringing the window to the front doesn't throw it away).
const splashCtl = { text: '', hold: false, loaded: false, stuck: false };

// Before it logs in, Fightcade asks its server where you are (POST /api/ {"req":"location"}). It waits for
// that answer without a time limit and without trying again: one lost answer and it shows "Initializing..."
// until you restart it. So a late or broken answer is asked for again, and the first good one is used.
// The third try goes without cookies, which makes the browser use a new connection.
function rescueFirstRequest() {
    const real = window.fetch;
    if (typeof real !== 'function') return;
    const isIt = (url, o) => {
        try {
            const u = new URL(url, location.href), b = o && o.body;
            if (u.host !== location.host || u.pathname !== '/api/' || String(o.method).toUpperCase() !== 'POST' || !b) return false;
            const text = typeof b === 'string' ? b : b.byteLength < 200 ? new TextDecoder().decode(b) : '';
            return JSON.parse(text).req === 'location';
        } catch (e) { return false; }
    };
    const WAIT = window.__fcordApiTimes || [4000, 7000, 12000, 20000]; // 2nd, 3rd, 4th try; then say so
    const ask = (url, o) => new Promise(resolve => {
        const notes = [], timers = [], stops = [];
        let done = false, bad = 0, sent = 0;
        const note = () => saveStart({ api: notes.slice(0, 6) });
        const send = () => {
            if (done || sent >= WAIT.length) return;
            const n = sent++, at = performance.now(), stop = new AbortController(), row = [Math.round(at), 'no answer', 0];
            notes.push(row); stops.push(stop);
            const end = (what) => { row[1] = what; row[2] = Math.round(performance.now() - at); };
            const failed = (what) => {
                if (done) return;
                end(what);
                // every try came back broken: no need to wait for the clock
                if (++bad >= WAIT.length) stuck(); else if (bad === sent) timers.push(setTimeout(send, 1000));
            };
            real.call(window, url, Object.assign({}, o, { signal: stop.signal }, n === 2 ? { credentials: 'omit' } : null)).then(r => r.text().then(text => {
                if (done) return;
                let ok = false;
                try { ok = !!JSON.parse(text); } catch (e) { /* an error page */ }
                if (!ok) return failed('http ' + r.status + ', not an answer');
                done = true;
                end('ok');
                timers.forEach(clearTimeout);
                stops.forEach(x => { if (x !== stop) x.abort(); });
                splashCtl.stuck = false;
                note();
                resolve(new Response(text, { status: r.status, statusText: r.statusText, headers: r.headers }));
            })).catch(e => failed(String(e && e.message || e).slice(0, 60)));
        };
        const stuck = () => { if (!done) { splashCtl.stuck = true; note(); } };
        send();
        WAIT.slice(0, -1).forEach((ms, i) => timers.push(setTimeout(() => { if (sent < i + 2) send(); }, ms)));
        timers.push(setTimeout(stuck, WAIT[WAIT.length - 1]));
    });
    window.fetch = function (url, o) { return isIt(url, o) ? ask(url, o) : real.apply(window, arguments); };
}

// The last 20 starts, on this PC only: when this file ran, when the splash left and why, what was slow.
// Fightcade runs us once its page is complete, so a late `ran` means its own page was slow to arrive.
const START_LOG = path.join(DIR, 'start-log.json');
const startInfo = { at: new Date().toISOString(), ran: Math.round(performance.now()) };
function saveStart(more) {
    Object.assign(startInfo, more);
    try {
        const slow = performance.getEntriesByType('resource').filter(r => r.duration > 1500).sort((a, b) => b.duration - a.duration).slice(0, 4)
            .map(r => [r.name.split(/[?#]/)[0].slice(0, 120), Math.round(r.startTime), Math.round(r.duration)]);
        if (slow.length) startInfo.slow = slow;
        let list = [];
        try { list = JSON.parse(fs.readFileSync(START_LOG, 'utf8')); } catch (e) { /* first start */ }
        list = (Array.isArray(list) ? list : []).filter(x => x && x.at !== startInfo.at).concat(startInfo).slice(-20);
        fs.writeFileSync(START_LOG, JSON.stringify(list, null, 1));
    } catch (e) { /* only a note */ }
}

function splash(manifest) {
    if (manifest.splash === false || !document.body) return;
    let art = '';
    try { art = require(path.join(DIR, 'splash-art.js')).ART || ''; } catch (e) { /* no art: the name instead */ }
    const st = document.createElement('style');
    st.id = 'fcordSplashStyle';
    // the highest there is: Fightcade's own "Initializing..." uses it too, and of two equals the later one in the page is on top
    st.textContent = `
#fcordSplash { position: fixed; top: 0; left: 0; right: 0; bottom: 0; z-index: 2147483647; overflow: hidden; cursor: default;
    display: flex; align-items: center; justify-content: center; background: #0a0c1a;
    font-family: 'gg sans', 'Noto Sans', 'Segoe UI', sans-serif; transition: opacity .5s ease, transform .5s ease; }
#fcordSplash.out { opacity: 0; transform: scale(1.04); pointer-events: none; }
#fcordSplash .g { position: absolute; width: 70vmax; height: 70vmax; border-radius: 50%; filter: blur(60px); opacity: .55; }
#fcordSplash .g1 { left: -20vmax; top: -25vmax; background: radial-gradient(circle, #4f63f0 0, transparent 65%); animation: fcsd1 9s ease-in-out infinite alternate; }
#fcordSplash .g2 { right: -25vmax; bottom: -30vmax; background: radial-gradient(circle, #8b5cf6 0, transparent 65%); animation: fcsd2 11s ease-in-out infinite alternate; }
#fcordSplash .g3 { right: -10vmax; top: -30vmax; width: 50vmax; height: 50vmax; background: radial-gradient(circle, #22e3f2 0, transparent 65%); opacity: .3; animation: fcsd1 13s ease-in-out infinite alternate-reverse; }
@keyframes fcsd1 { from { transform: translate(0, 0); } to { transform: translate(8vmax, 6vmax); } }
@keyframes fcsd2 { from { transform: translate(0, 0); } to { transform: translate(-7vmax, -5vmax); } }
#fcordSplash .c { position: relative; display: flex; flex-direction: column; align-items: center; }
#fcordSplash img { width: 300px; height: 300px; animation: fcsdFloat 3.2s ease-in-out infinite, fcsdGlow 2.4s ease-in-out infinite; }
@keyframes fcsdFloat { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-10px); } }
@keyframes fcsdGlow { 0%, 100% { filter: drop-shadow(0 0 18px rgba(79,99,240,.55)); } 50% { filter: drop-shadow(0 0 34px rgba(34,227,242,.6)); } }
#fcordSplash .t { font-size: 64px; font-weight: 900; color: #4f63f0; text-shadow: 0 0 30px rgba(79,99,240,.7); }
#fcordSplash .bar { position: relative; width: 240px; height: 4px; margin-top: 18px; border-radius: 2px; overflow: hidden; background: rgba(255,255,255,.1); }
#fcordSplash .bar i { position: absolute; top: 0; bottom: 0; width: 40%; border-radius: 2px;
    background: linear-gradient(90deg, transparent, #22e3f2, #4f63f0, #8b5cf6, transparent); animation: fcsdBar 1.3s ease-in-out infinite; }
@keyframes fcsdBar { from { left: -40%; } to { left: 100%; } }
#fcordSplash .msg { margin-top: 14px; font-size: 14px; font-weight: 600; letter-spacing: .04em; color: #a9b0dc; }
#fcordSplash .slow { height: 20px; margin-top: 6px; font-size: 13px; line-height: 20px; color: rgba(169,176,220,.75); opacity: 0; transition: opacity .3s; }
#fcordSplash .btns { display: flex; margin-top: 14px; }
#fcordSplash button { padding: 7px 18px; border: 1px solid rgba(169,176,220,.35); border-radius: 4px; background: transparent; font-family: inherit; font-size: 13px; font-weight: 600; line-height: 18px;
    color: #dfe3ff; cursor: pointer; visibility: hidden; opacity: 0; transition: opacity .3s, background .15s; }
#fcordSplash button:hover { background: rgba(169,176,220,.14); }
#fcordSplash button:focus { outline: 2px solid #4f63f0; outline-offset: 2px; }
#fcordSplash .again { display: none; margin-right: 10px; border-color: #4f63f0; background: #4f63f0; color: #fff; }
#fcordSplash .again:hover { background: #5d70f5; }
#fcordSplash .again:focus { outline-color: #fff; }
#fcordSplash.stuck .again { display: block; visibility: visible; opacity: 1; }
#fcordSplash.stuck .skip, #fcordSplash.stuck .slow { visibility: visible; opacity: 1; }
#fcordSplash.long .slow { opacity: 1; }
#fcordSplash.long .skip { visibility: visible; opacity: 1; }
#fcordSplash .v { position: absolute; bottom: 18px; right: 22px; font-size: 12px; color: rgba(169,176,220,.45); }
#fcordSplash .sm { position: absolute; bottom: 18px; left: 22px; font-size: 12px; color: rgba(169,176,220,.3); }`;
    document.head.appendChild(st);
    const el = document.createElement('div');
    el.id = 'fcordSplash';
    el.innerHTML = '<div class="g g1"></div><div class="g g2"></div><div class="g g3"></div><div class="c">' +
        (art ? '<img src="' + art + '" alt="">' : '<div class="t">FightCord</div>') +
        '<div class="bar"><i></i></div><div class="msg">Starting Fightcade\u2026</div>' +
        '<div class="slow">Fightcade is taking longer than usual</div>' +
        '<div class="btns"><button type="button" class="again">Try again</button><button type="button" class="skip">Skip</button></div></div>' +
        '<div class="v">Fightcord v' + String(manifest.version || '').replace(/[^0-9.]/g, '') + '</div>' +
        '<div class="sm">Hold Shift for safe mode</div>';
    document.body.appendChild(el);
    const t0 = Date.now(), T = Object.assign({ long: 12000, max: 120000 }, window.__fcordSplashTimes);
    const msg = el.querySelector('.msg');
    let done = false, timer = 0, last = '';
    const steps = [];
    const finish = (why) => {
        if (done) return;
        done = true;
        saveStart({ splash: Math.round(performance.now()), left: why, steps });
        clearInterval(timer);
        el.classList.add('out');
        setTimeout(() => { el.remove(); st.remove(); }, 600);
    };
    el.querySelector('.skip').addEventListener('click', () => finish('skipped'));
    el.querySelector('.again').addEventListener('click', () => { saveStart({ splash: Math.round(performance.now()), left: 'tried again', steps }); location.reload(); });
    const slow = el.querySelector('.slow');
    timer = setInterval(() => {
        const v = document.querySelector('#app') && document.querySelector('#app').__vue__;
        let text = 'Starting Fightcade\u2026', ready = false;
        // Early on both flags are still false while Fightcade shows "Initializing...", so they only count once
        // our modules run: those wait for Fightcade's globals, which come when it is really up.
        if (v && v._data) {
            if (v.autoLoginning) text = 'Logging in\u2026';
            else if (v.initializingApp) text = 'Loading your channels\u2026';
            else if (splashCtl.loaded) { text = 'Ready'; ready = true; }
        }
        const stage = [v ? 'page' : '', v && v.autoLoginning ? 'login' : '', v && v.initializingApp ? 'channels' : '', splashCtl.loaded ? 'modules' : ''].filter(Boolean).join('+') || 'nothing';
        if (stage !== last && steps.length < 12) { last = stage; steps.push([Math.round(performance.now()), stage]); }
        if (splashCtl.text) text = splashCtl.text;
        if (msg.textContent !== text) msg.textContent = text;
        const ms = Date.now() - t0;
        if (ms > T.long) el.classList.add('long');
        // no answer from Fightcade's server after every try: say so and stay, there's nothing behind us yet
        if (splashCtl.stuck !== el.classList.contains('stuck')) {
            el.classList.toggle('stuck', splashCtl.stuck);
            slow.textContent = splashCtl.stuck ? "Fightcade's server isn't answering" : 'Fightcade is taking longer than usual';
        }
        if (ready && !splashCtl.hold && ms > 800) finish('ready');
        else if (ms > T.max && !splashCtl.stuck) finish('gave up');
    }, 150);
}

// A newer Fightcord? Install it before anything loads. Resolves when done, skipped or given up on.
function startupUpdate(manifest) {
    let upd = null;
    try { upd = require(path.join(DIR, 'updater.js')); } catch (e) { return Promise.resolve(null); }
    const st = upd.readState(DIR);
    // off in settings, or checked a moment ago (a restart): nothing to do
    if (st.autoInstall === false || Date.now() - (st.lastCheck || 0) < 10 * 60000) return Promise.resolve(null);
    let gaveUp = false;
    const work = upd.run(DIR, {
        version: manifest.version, startup: true, checkTimeout: 5000, downloadTimeout: 20000, cancelled: () => gaveUp,
        onStatus: (text, phase) => { if (phase !== 'check') { splashCtl.hold = phase === 'download'; splashCtl.text = text; } }
    }).then(r => {
        if (r && r.installed) { manifest.version = r.version; LOG('updated to ' + r.version); }
        else if (r && r.error) LOG('update check: ' + r.error);
        return r;
    }).catch(e => { LOG('update failed', e.message); return null; });
    // never hold Fightcade up for long: past 25 s the update waits for Settings -> Updates
    const cap = new Promise(res => setTimeout(() => { gaveUp = true; res(null); }, 25000));
    return Promise.race([work, cap]).then(r => { splashCtl.hold = false; splashCtl.text = ''; return r; });
}

(function init() {
    const manifest = readManifest();
    settingsSwitch(manifest);
    if (manifest.disabled) {
        LOG('switched off in settings - Fightcade runs without plugins');
        return;
    }
    const unwatch = watchShift();
    saveStart();
    rescueFirstRequest();
    splash(manifest);
    const updated = startupUpdate(manifest);
    whenReady((FCADE) => {
        updated.then(() => {
            unwatch();
            try {
                loadPlugins(FCADE, readManifest().version ? Object.assign(manifest, { version: readManifest().version }) : manifest, shiftHeld || manifest.safeMode === true);
            } finally { splashCtl.loaded = true; }
            saveStart({ modules: Math.round(performance.now()) });
        });
    });
})();
