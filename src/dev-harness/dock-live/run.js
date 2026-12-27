// Can the emulator sit inside a Fightcord page, and can it be filmed?   node run.js --el <copy of fc2-electron> [--fake]
// The copy must not be the installed Fightcade: its resources/app is replaced by the host folder here. --fake: a stand-in window off the screen, no focus changes.
// Without --fake: 3rd Strike must already be running (training mode); the test takes the screen for about a minute.
'use strict';
const { spawn, execFileSync } = require('child_process'), path = require('path'), http = require('http'), fs = require('fs'), os = require('os');
const arg = (k) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] || true : null; };
const fake = process.argv.includes('--fake'), HINT = 112691444, kids = [];
const run = (exe, a, o) => { const c = spawn(exe, a, Object.assign({ stdio: ['pipe', 'pipe', 'pipe'] }, o)); kids.push(c); c.lines = []; c.wait = []; let b = ''; c.err = '';
  c.stdout.on('data', d => { b += d; let i; while ((i = b.indexOf('\n')) >= 0) { const l = b.slice(0, i).trim(); b = b.slice(i + 1); if (!l) continue; const w = c.wait.findIndex(x => x.re.test(l)); if (w >= 0) c.wait.splice(w, 1)[0].ok(l); } });
  c.stderr.on('data', d => { c.err += d; }); return c; };
const line = (c, re, ms) => new Promise((ok, no) => { c.wait.push({ re, ok }); setTimeout(() => no(new Error('no answer ' + re + ' ' + c.err.slice(-400))), ms || 12000); });
const get = (port, p) => new Promise((ok, no) => http.get({ host: '127.0.0.1', port, path: p }, r => { let s = ''; r.on('data', d => s += d); r.on('end', () => ok(JSON.parse(s))); }).on('error', no));
const say = (k, v) => console.log(k.padEnd(30), JSON.stringify(v));
(async () => {
  let emu;
  if (fake) { const f = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -Path '${path.join(__dirname, 'fake.cs')}'; [FcFakeEmu]::Go()`], {}); const l = (await line(f, /^F /)).split(' '); emu = { win: l[1], pid: l[2] }; }
  else { const o = execFileSync('powershell.exe', ['-NoProfile', '-Command', "$p = @(Get-Process fcadefbneo -ErrorAction SilentlyContinue | Where-Object MainWindowHandle -ne 0); if ($p.Count -eq 1) { \"$($p[0].MainWindowHandle) $($p[0].Id)\" }"]).toString().trim().split(' '); if (o.length < 2) throw new Error('needs exactly one open emulator'); emu = { win: o[0], pid: o[1] }; }
  const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'fcdock-'));
  const app = path.join(arg('el'), 'resources', 'app');
  if (fs.existsSync(path.join(app, 'inject'))) throw new Error('that is a real Fightcade, use a copy');
  fs.mkdirSync(app, { recursive: true });
  for (const f of fs.readdirSync(path.join(__dirname, 'host'))) fs.copyFileSync(path.join(__dirname, 'host', f), path.join(app, f));
  const h = run(path.join(arg('el'), 'fc2-electron.exe'), ['--t-ud=' + ud].concat(fake ? ['--t-x=-4000', '--t-y=200'] : []));
  const H = JSON.parse((await line(h, /^H /)).slice(2)); say('host', H);
  const d = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -ReferencedAssemblies System.Drawing -Path '${path.join(__dirname, 'dock.cs')}'; [FcDockTest]::Run(${emu.pid}, ${emu.win}, ${H.hwnd}, $${!fake})`], { windowsHide: true });
  await line(d, /ready/);
  const cmd = async (c, ms) => { const p = line(d, /^\{"cmd"/, ms); d.stdin.write(c + '\n'); const o = JSON.parse(await p); delete o.cmd; return o; };
  // what the film shows is saved next to --shots, to look at (game pictures: never publish them)
  const cap = async (s, name) => { const o = await get(H.port, '/cap?id=' + emu.win + '&secs=' + s); if (o.shot && arg('shots') && name) fs.writeFileSync(path.join(arg('shots'), name + '.jpg'), Buffer.from(o.shot.split(',')[1], 'base64')); delete o.shot; return o; };
  const fps = () => fake ? Promise.resolve('skipped') : cmd('fps 6 ' + HINT, 15000);
  await cmd('hole ' + H.hole.join(' '));
  // --look: how it looks inside with the menu bar cut off, and how filming does at several sizes
  if (process.argv.includes('--look')) {
    const shot = (own, n) => cmd('shot ' + (own ? 'own' : 'win') + ' ' + path.join(arg('shots'), n + '.png').replace(/\//g, '\\'));
    say('emulator in front', await cmd('front emu')); say('dock', await cmd('dock')); say('crop', await cmd('crop 20')); await shot(false, 'screen-inside');
    say('chat in front', await cmd('front host')); await shot(false, 'screen-chat'); await cmd('uncrop 20');
    for (const [w, h] of [[640, 480], [800, 600], [960, 720]]) { await cmd('hole 16 16 ' + w + ' ' + h); const f = cap(4, 'film-' + w), g = await cmd('fps 3 ' + HINT, 15000); say('film ' + w + 'x' + h, Object.assign(await f, { speed: g.fps, cpu: g.cpu })); }
    say('put back', await cmd('undock')); await shot(true, 'screen-own'); say('after', (await cmd('info')).win);
    d.stdin.end(); await get(H.port, '/quit'); return;
  }
  say('before', await cmd('info'));
  if (!fake) say('emulator in front', await cmd('front emu'));
  say('game speed, own window', await fps());
  say('dock', await cmd('dock')); say('docked', await cmd('info'));
  say('game speed, inside', await fps());
  if (!fake) { say('chat in front', await cmd('front host')); say('game speed, chat in front', await fps()); }
  say('move the room', await cmd('move 160 70 1500'));
  let c = cap(5), g = fps(); say('film, inside', await c); say('focus after filming', (await cmd('info')).front); say('game speed while filming', await g);
  if (!fake) { await cmd('behind'); say('film, covered by Fightcord', await cap(4)); }
  say('focus before putting back', (await cmd('info')).front); say('put back', await cmd('undock')); say('after', await cmd('info'));
  say('film, own window', await cap(4));
  // a crash: dock again, then cut the helper's input like a dying Fightcade would
  await cmd('dock'); d.stdin.end(); await new Promise(r => d.on('exit', r));
  const d2 = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -ReferencedAssemblies System.Drawing -Path '${path.join(__dirname, 'dock.cs')}'; [FcDockTest]::Run(${emu.pid}, ${emu.win}, ${H.hwnd}, $false)`], { windowsHide: true });
  const p = line(d2, /ready/); await p; const q = line(d2, /^\{"cmd"/); d2.stdin.write('info\n'); say('after a crash', JSON.parse(await q)); d2.stdin.end();
  await get(H.port, '/quit');
})().catch(e => { console.log('FAILED', e.message); process.exitCode = 1; }).then(() => setTimeout(() => { kids.forEach(k => { try { k.stdin.end(); } catch (e) {} }); setTimeout(() => { kids.forEach(k => { if (k.exitCode === null) k.kill(); }); process.exit(); }, 1500); }, 300));
