// Does a busy page hold the game's picture up?   node frames.js --el <copy of fc2-electron> --tmp <empty folder> [--src <folder with emu-dock.js>] [--via ws|pipe] [--shot file.png]
// The real helper and the real painter against the stand-in emulator (59.6 a second), with an amount of other work on the page's own thread. About 30 s.
'use strict';
const { spawn, execFileSync } = require('child_process'), path = require('path'), fs = require('fs'), os = require('os');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const Q = '1790000000001-4242', tmp = path.resolve(arg('tmp')), src = path.resolve(arg('src', path.join(__dirname, '..', '..'))), D = require(path.join(src, 'emu-dock.js')), kids = [], sleep = (ms) => new Promise(r => setTimeout(r, ms));
const lines = (c) => { c.got = []; let b = ''; c.stdout.on('data', d => { b += d; let i; while ((i = b.indexOf('\n')) >= 0) { const l = b.slice(0, i).trim(); b = b.slice(i + 1); if (l) { c.got.push(l); if (c.on2) c.on2(l); } } }); return c; };
(async () => {
  const exe = path.join(tmp, 'fcadefbneo.exe'), cs = path.join(tmp, 'emu-dock.cs'); fs.writeFileSync(cs, D._cs());
  // (32 bits, as the real one: Fightcade's own is too, and so is the PowerShell it starts)
  if (!fs.existsSync(exe)) execFileSync(path.join(process.env.WINDIR, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'), ['/nologo', '/platform:x86', '/target:winexe', '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/out:' + exe, path.join(__dirname, 'fake-pic.cs')]);
  const app = path.join(arg('el'), 'resources', 'app'); if (fs.existsSync(path.join(app, 'inject'))) throw new Error('that is a real Fightcade, use a copy');
  for (const f of fs.readdirSync(path.join(__dirname, 'host-frames'))) fs.copyFileSync(path.join(__dirname, 'host-frames', f), path.join(app, f));
  const emu = lines(spawn(exe, ['quark:stream,sfiii3nr1,' + Q + '.2,7000', 'calm'])); kids.push(emu); while (!emu.got.some(l => l[0] === 'F')) await sleep(30);
  const m = emu.got.find(l => l[0] === 'M').split(' ').map(Number), b = fs.readFileSync(exe), pe = b.readUInt32LE(0x3C);
  const where = [b.readUInt32LE(pe + 8), b.readUInt32LE(pe + 80), m[3] - m[1], m[2] - m[1]].concat(m[4] ? [m[4] - m[1], m[5] - m[1], m[5] - m[1] + 2048] : []).join(' ');
  const loads = [{ name: 'idle' }, { name: '10 of 25 ms', ms: 10, every: 25 }, { name: '30 of 60 ms', ms: 30, every: 60 }, { name: '120 of 400 ms', ms: 120, every: 400 }], b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64');
  const h = lines(spawn(path.join(arg('el'), 'fc2-electron.exe'), ['--t-ud=' + fs.mkdtempSync(path.join(os.tmpdir(), 'fcframes-')), '--t-o=' + b64({ src, cs, where, quark: Q, via: arg('via', 'ws') }), '--t-loads=' + b64(loads), '--t-secs=' + arg('secs', '5')].concat(arg('shot') ? ['--t-shot=' + path.resolve(arg('shot'))] : []))); kids.push(h);
  let bad = 0, t0 = Date.now(), last = null;
  h.on2 = (l) => { if (l[0] === 'E') { bad++; console.log(l); } if (l[0] === 'N') console.log('nobody there: it says so'); if (l[0] === 'D') console.log('inputs drawn too:', l.slice(2, 60)); if (l[0] === 'P') { const o = JSON.parse(l.slice(2)); const n = last ? o.shown - last : o.shown; last = o.shown; console.log(String(o.load).padEnd(14), 'late ' + o.late, 'longest ' + o.long + ' ms', 'skipped ' + o.skipped, 'cpu ' + JSON.stringify(o.cpu)); if (arg('via', 'ws') === 'ws' && o.late > 6) bad++; } };
  while (!h.got.includes('Q') && Date.now() - t0 < 55000) await sleep(50);
  if (!h.got.includes('Q')) { bad++; console.log('no end:', h.got.slice(-4)); }
  await sleep(900); kids.forEach(k => k.kill()); process.exit(bad ? 1 : 0);
})().catch(e => { console.log(e); kids.forEach(k => k.kill()); process.exit(2); });
