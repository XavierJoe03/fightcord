// The stand-in for Fightcord's window: a page that draws the emulator's picture itself. Run by ../picture.js.
const { app, BrowserWindow } = require('electron'), path = require('path');
const arg = (k, d) => { const a = process.argv.find(x => x.startsWith('--t-' + k + '=')); return a ? a.slice(k.length + 5) : d; };
app.setPath('userData', path.join(arg('ud', __dirname), 'ud'));
app.on('ready', async () => {
  const w = new BrowserWindow({ x: 60, y: 60, width: 1240, height: 860, show: false, title: 'Fightcord picture test', webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false } });
  await w.loadFile('page.html'); w.showInactive();
  const js = (s) => w.webContents.executeJavaScript(s);
  const cpu = () => app.getAppMetrics().reduce((o, m) => { o[m.type] = Math.round((o[m.type] || 0) + m.cpu.percentCPUUsage * require('os').cpus().length); return o; }, {});
  await js(`start(${+arg('pid')}, ${JSON.stringify(arg('dir'))})`);
  await new Promise(r => setTimeout(r, 4000)); cpu(); await js('take()');
  const n = Math.max(1, Math.round(+arg('secs', 20) / 10));
  for (let i = 0; i < n; i++) { await new Promise(r => setTimeout(r, 10000)); console.log('P ' + JSON.stringify(Object.assign(await js('take()'), { cpu: cpu() }))); }
  if (arg('shot')) require('fs').writeFileSync(arg('shot'), (await w.webContents.capturePage()).toPNG());
  await js('stop()'); cpu(); await new Promise(r => setTimeout(r, 5000)); console.log('P ' + JSON.stringify({ stopped: true, cpu: cpu() }));
  app.exit(0);
});
