// The startup splash for real: hidden windows in a copy of Fightcade's engine, a stand-in page, the real loader.
//   copy fc2-electron somewhere without resources/app, copy this folder to <copy>/resources/app, then
//   <copy>/fc2-electron.exe --t-src=<folder with inject.js and splash-art.js> --t-out=<new folder>
const { app, BrowserWindow } = require('electron'); const path = require('path'), fs = require('fs'), http = require('http');
const arg = (k) => { const a = process.argv.find(x => x.startsWith('--t-' + k + '=')); return a ? a.split('=').slice(1).join('=') : ''; };
const OUT = arg('out'), SRC = arg('src'), sleep = (ms) => new Promise(r => setTimeout(r, ms));
app.setPath('userData', path.join(OUT, 'profile'));
app.commandLine.appendSwitch('disable-renderer-backgrounding'); app.commandLine.appendSwitch('disable-background-timer-throttling');
const page = (ready, tail) => `<!DOCTYPE html><body style="background:#5a3350"><div id="app">INITIALIZING...</div><script>
// like the real one: at first both flags are false and the globals are missing, while "Initializing..." is on screen
const d = {}, v = document.querySelector('#app').__vue__ = { _data: d, initializingApp: false, autoLoginning: false };
setTimeout(() => { d.global = { setTheme() {} }; v.initializingApp = true; }, ${ready} * .8);
setTimeout(() => { v.initializingApp = false; }, ${ready});</script>${tail ? `<script src="/slow.js?ms=${tail}"></script>` : ''}</body>`;
// Fightcade's first request, sent the way its own code does; it only goes on once the answer is there and is JSON
const apiPage = (mode) => `<!DOCTYPE html><body style="background:#5a3350"><div id="app">INITIALIZING...</div><script>
const d = {}, v = document.querySelector('#app').__vue__ = { _data: d }; window.answers = 0;
setTimeout(() => fetch(location.origin + '/api/?mode=${mode}', { method: 'POST', headers: [['Content-Type', 'application/json']], body: new TextEncoder().encode('{"req":"location"}').buffer, mode: 'cors', credentials: 'same-origin' })
  .then(async r => { const rd = r.body.getReader(); let t = ''; for (;;) { const x = await rd.read(); if (x.done) break; t += new TextDecoder().decode(x.value); } window.got = JSON.parse(t); window.answers++; d.global = { setTheme() {} }; }), 400);</script></body>`;
const hits = {};
const srv = http.createServer((q, r) => { const u = new URL(q.url, 'http://x');
    if (u.pathname === '/api/') { const m = u.searchParams.get('mode'), n = hits[m] = (hits[m] || 0) + 1, good = () => { r.setHeader('content-type', 'application/json'); r.end('{"res":200,"location":{"n":' + n + '}}'); };
        const html = () => { r.statusCode = 403; r.end('<html>no</html>'); };
        return m === 'good' ? good() : m === 'lost' ? (n > 1 && good()) : m === 'html' ? (n > 1 ? good() : html()) : m === 'drop' ? (n > 1 ? good() : q.socket.destroy()) : m === 'late' ? setTimeout(good, n === 1 ? 5000 : 60000) : m === 'broken' ? html() : undefined; }
    if (u.searchParams.get('api')) { r.setHeader('content-type', 'text/html'); return r.end(apiPage(u.searchParams.get('api'))); }
    if (u.pathname === '/slow.js') return setTimeout(() => { r.setHeader('content-type', 'text/javascript'); r.end('1'); }, +u.searchParams.get('ms'));
    r.setHeader('content-type', 'text/html'); r.end(page(+u.searchParams.get('ready'), +u.searchParams.get('tail'))); });
const lines = [], check = (n, ok, info) => lines.push((ok ? 'ok   ' : 'FAIL ') + n + (info === undefined ? '' : '  ' + JSON.stringify(info)));
app.on('ready', () => srv.listen(0, '127.0.0.1', async () => {
    const end = () => { fs.writeFileSync(path.join(OUT, 'result.txt'), lines.join('\n') + '\n'); app.exit(0); };
    setTimeout(() => { lines.push('FAIL timeout'); end(); }, 40000);
    const run = async (name, o, steps) => {
        const dir = path.join(OUT, name), plug = path.join(dir, 'fightcord'); fs.mkdirSync(plug, { recursive: true });
        fs.copyFileSync(path.join(SRC, 'inject.js'), path.join(dir, 'inject.js'));
        if (fs.existsSync(path.join(SRC, 'splash-art.js'))) fs.copyFileSync(path.join(SRC, 'splash-art.js'), path.join(plug, 'splash-art.js'));
        fs.writeFileSync(path.join(plug, 'fightcord.json'), '{"version":"9.9.9"}');
        if (o.log) fs.writeFileSync(path.join(plug, 'start-log.json'), o.log);
        const w = new BrowserWindow({ show: false, width: 1280, height: 720, webPreferences: { preload: path.join(__dirname, 'pre.js'), contextIsolation: false, backgroundThrottling: false } });
        w.loadURL(`http://127.0.0.1:${srv.address().port}/?ready=${o.ready}&tail=${o.tail || 0}&api=${o.api || ''}&apitimes=${encodeURIComponent(JSON.stringify(o.apitimes || null))}&inject=${encodeURIComponent(path.join(dir, 'inject.js'))}&times=${encodeURIComponent(JSON.stringify(o.times || {}))}`).catch(() => {});
        const js = (s) => w.webContents.executeJavaScript(s);
        const st = () => js(`(() => { const e = document.querySelector('#fcordSplash'), s = e && e.querySelector('.skip'); return { up: !!e && !e.classList.contains('out'), skip: !!s && getComputedStyle(s).visibility === 'visible' }; })()`);
        // many windows at once start slowly: count from when the loader is running
        if (!o.tail) for (let i = 0; i < 100 && !(await js("!!document.querySelector('#fcordSplash')").catch(() => 0)); i++) await sleep(100);
        try { await steps({ w, js, st, log: () => JSON.parse(fs.readFileSync(path.join(plug, 'start-log.json'), 'utf8')) }); } catch (e) { check(name, false, String(e.message)); }
        w.destroy();
    };
    const click = async (w, x, y) => { for (const type of ['mouseDown', 'mouseUp']) w.webContents.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 }); await sleep(200); };
    await Promise.all([
        run('normal', { ready: 2500, log: JSON.stringify(Array.from({ length: 30 }, (x, i) => ({ at: 'old' + i }))) }, async ({ w, st, log }) => {
            await sleep(1300); check('splash is up while loading', (await st()).up); check('no Skip button yet', !(await st()).skip);
            await click(w, 640, 200); check('a click on the picture does not close it', (await st()).up);
            await sleep(2500); check('gone once Fightcade is ready', !(await st()).up);
            const l = log(); check('start noted, 20 kept', l.length === 20 && l[19].left === 'ready' && l[19].modules > 0, l[19]); }),
        run('slow', { ready: 6000, times: { long: 1500 } }, async ({ w, st, log }) => {
            await sleep(3500); const s = await st(); check('slow start: still up, Skip offered', s.up && s.skip, s);
            fs.writeFileSync(path.join(OUT, 'slow.png'), (await w.webContents.capturePage()).toPNG());
            await sleep(4500); check('slow start: gone when ready', !(await st()).up && log().pop().left === 'ready'); }),
        run('skip', { ready: 60000, times: { long: 1000 }, log: 'not json' }, async ({ w, js, st, log }) => {
            await sleep(2600); const r = await js(`(() => { const b = document.querySelector('.skip').getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; })()`);
            await click(w, Math.round(r[0]), Math.round(r[1])); check('Skip closes it', !(await st()).up && log().pop().left === 'skipped'); }),
        run('never', { ready: 60000, times: { long: 500, max: 2500 } }, async ({ st, log }) => { await sleep(5000); check('gives up in the end', !(await st()).up && log().pop().left === 'gave up'); }),
        run('latepage', { ready: 60000, tail: 4000 }, async ({ st, log, js }) => { await sleep(2000);
            await sleep(3500); const l = log().pop(); check('late page: noted, with the slow file', (await st()).up && l.ran > 3900 && /slow\.js/.test(l.slow[0][0]), l); }),
        ...[['good', 1], ['lost', 2], ['html', 2], ['drop', 2]].map(([m, n]) => run('api-' + m, { api: m, apitimes: [1500, 2500, 3500, 5000] }, async ({ js, st, log }) => {
            await sleep(5000); const got = await js('[window.answers, window.got && window.got.location.n]'), l = log().pop();
            check('first request ' + m + ': Fightcade gets one good answer after ' + n + ' request(s)', got[0] === 1 && got[1] === n && hits[m] === n && !(await st()).up && l.left === 'ready', { got, hits: hits[m], api: l.api }); })),
        run('api-late', { api: 'late', apitimes: [800, 1400, 2000, 3000] }, async ({ js, st, log, w }) => {
            await sleep(4300); check('no answer at all: it says so, with Try again, and stays', await js(`(() => { const e = document.querySelector('#fcordSplash.stuck'), b = e && e.querySelector('.again'); return !!e && /isn't answering/.test(e.textContent) && getComputedStyle(b).visibility === 'visible' && b.offsetWidth > 60; })()`), log().pop().api);
            fs.writeFileSync(path.join(OUT, 'stuck.png'), (await w.webContents.capturePage()).toPNG());
            await sleep(3200); check('a very late answer still counts', !(await st()).up && await js('window.answers') === 1 && hits.late === 4, { hits: hits.late }); }),
        run('api-broken', { api: 'broken', apitimes: [1500, 2500, 3500, 5000], times: { max: 5000 } }, async ({ js, st, log }) => {
            await sleep(7500); const h = hits.broken; check('only broken answers: 4 tries, stays past the limit', (await st()).up && h === 4 && await js("!!document.querySelector('#fcordSplash.stuck')"), log().pop().api);
            await js("setTimeout(() => document.querySelector('#fcordSplash .again').click(), 0); 1"); await sleep(2500);
            const l = log(); check('Try again starts over', l.some(x => x.left === 'tried again') && hits.broken > h && (await st()).up, l.map(x => x.left || 'running')); }),
        run('api-other', { ready: 1000 }, async ({ js }) => { await sleep(1500);
            const r = await js("Promise.all([fetch('/api/?mode=x1', { method: 'POST', body: '{\"req\":\"gameinfo\"}' }), fetch('/slow.js?ms=1')].map(p => Promise.race([p.then(x => x.status), new Promise(r => setTimeout(() => r('waiting'), 3000))])))");
            await sleep(500); check('other requests are left alone', hits.x1 === 1 && r[0] === 'waiting' && r[1] === 200, { r, hits: hits.x1 }); })
    ]);
    end();
}));
