// What does a drawn match cost in the whole Fightcord page? A harness page in Fightcade's own Electron, the demo room open, 60 made-up pictures a second.
//   fc2-electron.exe --t-ud=<folder> --t-url=<harness page> --t-how=worker|page|none [--t-shot=file.png]
const { app, BrowserWindow } = require('electron'), path = require('path'), os = require('os');
const arg = (k, d) => { const a = process.argv.find(x => x.startsWith('--t-' + k + '=')); return a ? a.slice(k.length + 5) : d; };
app.setPath('userData', path.join(arg('ud', __dirname), 'ud'));
process.on('unhandledRejection', (e) => { console.log('FAILED ' + (e && e.message)); app.exit(1); });
app.on('ready', async () => {
  const w = new BrowserWindow({ x: 40, y: 40, width: 1440, height: 900, show: false, title: 'Fightcord cost test', webPreferences: { nodeIntegration: false, contextIsolation: false, backgroundThrottling: false } });
  w.webContents.on('console-message', (e, l, m) => { if (l >= 2 && /emu-picture|worker|webgl/i.test(m)) console.log('page: ' + m.slice(0, 200)); });
  await w.loadURL(arg('url')); w.showInactive(); await new Promise(r => setTimeout(r, 9000));
  const js = (s) => w.webContents.executeJavaScript(s), how = arg('how', 'worker');
  const cpu = () => app.getAppMetrics().reduce((o, m) => { o[m.type] = Math.round((o[m.type] || 0) + m.cpu.percentCPUUsage * os.cpus().length); return o; }, {});
  const r = await js(`(async () => { const M = fightcord.modules; M.get('backgrounds').setLook({ style: 'off' }); M.get('watch-room')._demo({ players: ['HadoKid', 'Parry4Days'], step: 'live', people: ['SeaBreeze'], msgs: [] }); await new Promise(r => setTimeout(r, 1500));
    if (${JSON.stringify(how)} === 'none') return 'none';
    const h = document.querySelector('.fcrmHole'), c = document.createElement('canvas'); c.className = 'fcrmPic'; h.appendChild(c); window.__lost = '';
    const p = window.__p = M.get('emu-dock').painter(c, (y) => { window.__lost = y; }, ${how === 'page'}); const b = h.getBoundingClientRect(), k = devicePixelRatio; p.size(Math.round(b.width * k), Math.round(b.height * k)); let n = 0;
    window.__t = setInterval(() => { const buf = p.spare(384 * 224 * 2), a = new Uint16Array(buf); n++; for (let y = 0; y < 224; y++) a.fill(((y >> 3) + n) % 2 ? 0x1fb1 : 0x20c4 + (y << 4), y * 384, y * 384 + 384); p.put(buf, 384, 224); }, 1000 / 60);
    return [Math.round(b.width), Math.round(b.height), k, typeof c.transferControlToOffscreen].join(' '); })()`);
  await new Promise(r => setTimeout(r, 2500)); cpu(); if (how !== 'none') await js('__p.stats()'); await new Promise(r => setTimeout(r, 300)); const a = how === 'none' ? {} : await js('__p.stats()'), t = Date.now(); await new Promise(r => setTimeout(r, 8000));
  const c = cpu(); let b = {}; if (how !== 'none') { await js('__p.stats()'); await new Promise(r => setTimeout(r, 200)); b = await js('__p.stats()'); }
  console.log(JSON.stringify({ how, room: r, shownPerSec: how === 'none' ? 0 : +((b.shown - a.shown) / (Date.now() - t) * 1000).toFixed(1), skipped: b.skipped - a.skipped, lost: how === 'none' ? '' : await js('__lost'), cpu: c }));
  if (arg('shot')) {
    const fs = require('fs'), at = await js(`(() => { const x = document.elementFromPoint(720, 450), h = document.querySelector('.fcrmHole').getBoundingClientRect(); return { on: x && x.className, vis: document.visibilityState, bg: getComputedStyle(document.body).backgroundColor, hole: [h.left, h.top, h.width, h.height] }; })()`);
    console.log(JSON.stringify(at));
    // the dots themselves, read back from the canvas
    if (how !== 'none') console.log('dots ' + await js(`(() => { const c = document.querySelector('.fcrmPic'), d = document.createElement('canvas'); d.width = c.width || 800; d.height = c.height || 600; const x = d.getContext('2d'); x.drawImage(c, 0, 0, d.width, d.height); const o = []; for (let i = 0; i < 6; i++) o.push([...x.getImageData(400, 20 + i * 100, 1, 1).data].slice(0, 3).join(',')); return [d.width, d.height, o.join(' ')].join(' | '); })()`));
    for (let i = 0; i < 3; i++) { const im = await w.webContents.capturePage(); console.log('photo', JSON.stringify(im.getSize()), im.isEmpty()); fs.writeFileSync(arg('shot'), im.toPNG()); await new Promise(r => setTimeout(r, 300)); }
    // (a photo by Chromium itself, in case the window's is blank)
    try { w.webContents.debugger.attach('1.3'); const r = await w.webContents.debugger.sendCommand('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(arg('shot') + '.cdp.png', Buffer.from(r.data, 'base64')); } catch (e) { console.log('cdp ' + e.message); }
  }
  app.exit(0);
});
setTimeout(() => app.exit(1), 60000);
