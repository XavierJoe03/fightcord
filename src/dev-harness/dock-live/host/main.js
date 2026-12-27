// The stand-in for Fightcade's window: a page with a gap for the game, and a capture test. Run by ../run.js.
const { app, BrowserWindow, screen } = require('electron'), path = require('path'), http = require('http');
const arg = (k, d) => { const a = process.argv.find(x => x.startsWith('--t-' + k + '=')); return a ? a.split('=')[1] : d; };
app.setPath('userData', path.join(arg('ud', __dirname), 'ud'));
app.on('ready', async () => {
  const w = new BrowserWindow({ x: +arg('x', 80), y: +arg('y', 80), width: 1240, height: 800, show: false, title: 'Fightcord dock test', webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false } });
  await w.loadFile('page.html'); w.showInactive();
  const js = (s) => w.webContents.executeJavaScript(s);
  const srv = http.createServer(async (q, r) => {
    const u = new URL(q.url, 'http://x'); let o;
    try { o = u.pathname === '/cap' ? await js(`cap(${JSON.stringify(u.searchParams.get('id'))},${+u.searchParams.get('secs')})`) : u.pathname === '/quit' ? (setTimeout(() => app.exit(0), 50), {}) : {}; } catch (e) { o = { error: String(e) }; }
    r.end(JSON.stringify(o));
  }).listen(0, '127.0.0.1', async () => {
    const h = w.getNativeWindowHandle(), hole = await js('hole()'), k = screen.getDisplayMatching(w.getBounds()).scaleFactor;
    console.log('H ' + JSON.stringify({ port: srv.address().port, hwnd: String(h.length === 8 ? h.readBigUInt64LE() : h.readUInt32LE()), hole: hole.map(n => n * k), scale: k, page: w.getContentBounds() }));
  });
});
setTimeout(() => app.exit(1), 170000);
