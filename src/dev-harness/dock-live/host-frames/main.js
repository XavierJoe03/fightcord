// The stand-in for Fightcade for ../frames.js: an https page (as the real one is), out of sight, with as much other work as asked for.
const { app, BrowserWindow, protocol } = require('electron'), path = require('path'), fs = require('fs');
const arg = (k, d) => { const a = process.argv.find(x => x.startsWith('--t-' + k + '=')); return a ? a.slice(k.length + 5) : d; };
app.setPath('userData', path.join(arg('ud', __dirname), 'ud'));
app.on('ready', async () => {
  protocol.interceptBufferProtocol('https', (q, cb) => cb({ mimeType: 'text/html', data: fs.readFileSync(path.join(__dirname, 'page.html')) }));
  const w = new BrowserWindow({ x: 60, y: 60, width: 1700, height: 1000, show: false, focusable: false, title: 'Fightcord frames test', webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false } });
  await w.loadURL('https://fightcord.test/'); w.showInactive();
  const js = (s) => w.webContents.executeJavaScript(s), h = w.getNativeWindowHandle();
  const cpu = () => app.getAppMetrics().reduce((o, m) => { o[m.type] = Math.round((o[m.type] || 0) + m.cpu.percentCPUUsage * require('os').cpus().length); return o; }, {});
  console.log('H ' + (h.length === 8 ? h.readBigUInt64LE() : h.readUInt32LE()));
  try {
    await js(`start(${JSON.stringify(JSON.parse(Buffer.from(arg('o'), 'base64')))}, ${h.readUInt32LE()})`);
    for (const load of JSON.parse(Buffer.from(arg('loads'), 'base64'))) { await js(`load(${JSON.stringify(load)})`); await new Promise(r => setTimeout(r, 800)); cpu(); await js('take()'); await new Promise(r => setTimeout(r, +arg('secs', 5) * 1000)); console.log('P ' + JSON.stringify(Object.assign({ load: load.name }, await js('take()'), { cpu: cpu() }))); }
    const no = await js('nobody()'); console.log((no === 'ws' ? 'N ' : 'E nobody there: ') + no); console.log('D ' + JSON.stringify(await js('window.__pad || null')));
    if (arg('shot')) { await js('load({})'); fs.writeFileSync(arg('shot'), (await w.webContents.capturePage()).toPNG()); }
  } catch (e) { console.log('E ' + e); }
  console.log('Q'); await js('stop()').catch(() => 0); setTimeout(() => app.exit(0), 800);
});
