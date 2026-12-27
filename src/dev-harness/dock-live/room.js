// The room's own dock helper (emu-dock.js) against a stand-in emulator, all of it off the screen: node room.js --el <copy of fc2-electron> --tmp <empty folder>
// The stand-in is a small program called fcadefbneo.exe with a match's start-up arguments, so the helper finds it like the real one.
'use strict';
const { spawn, execFileSync } = require('child_process'), path = require('path'), http = require('http'), fs = require('fs'), os = require('os');
const arg = (k) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : null; };
const Q = '1790000000001-4242', tmp = path.resolve(arg('tmp')), kids = [], D = require('../../emu-dock.js');
const run = (exe, a, o) => { const c = spawn(exe, a, Object.assign({ stdio: ['pipe', 'pipe', 'pipe'] }, o)); kids.push(c); c.got = []; let b = ''; c.err = ''; c.stdout.on('data', d => { b += d; let i; while ((i = b.indexOf('\n')) >= 0) { const l = b.slice(0, i).trim(); b = b.slice(i + 1); if (l) c.got.push(l); } }); c.stderr.on('data', d => { c.err += d; }); return c; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (f, ms, what) => { const t = Date.now(); while (Date.now() - t < (ms || 12000)) { const v = f(); if (v) return v; await sleep(40); } throw new Error('waited for ' + what); };
let bad = 0;
const check = (what, ok, more) => { if (!ok) bad++; console.log((ok ? 'ok   ' : 'BAD  ') + what + (ok && !more ? '' : '  ' + JSON.stringify(more))); };
const PROBE = `using System; using System.Text; using System.Runtime.InteropServices;
public static class P { [StructLayout(LayoutKind.Sequential)] struct R { public int L,T,Ri,B; } [StructLayout(LayoutKind.Sequential)] struct Pt { public int X,Y; }
[DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out R r); [DllImport("user32.dll")] static extern int GetWindowLongW(IntPtr h,int i); [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref Pt p);
[DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint c); [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr a, int x,int y,int w,int hh,uint f); [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c); [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
[DllImport("user32.dll")] static extern int GetWindowRgnBox(IntPtr h, out R r);
public static void Go() { SetThreadDpiAwarenessContext((IntPtr)(-4)); string l; Console.WriteLine("ready"); while ((l = Console.In.ReadLine()) != null) { var a = l.Split(' '); IntPtr e = (IntPtr)long.Parse(a[1]), h = (IntPtr)long.Parse(a[2]); R r, g;
 if (a[0] == "move") SetWindowPos(h, IntPtr.Zero, int.Parse(a[3]), int.Parse(a[4]), 0, 0, 0x15);
 if (a[0] == "size") SetWindowPos(e, IntPtr.Zero, 0, 0, int.Parse(a[3]), int.Parse(a[4]), 0x16);
 GetWindowRect(e, out r); var p = new Pt(); ClientToScreen(h, ref p); bool above = false; int n = 0; for (var x = GetWindow(h, 3); x != IntPtr.Zero && n++ < 500; x = GetWindow(x, 3)) if (x == e) above = true; int k = GetWindowRgnBox(e, out g);
 Console.WriteLine("{\\"x\\":" + r.L + ",\\"y\\":" + r.T + ",\\"w\\":" + (r.Ri - r.L) + ",\\"h\\":" + (r.B - r.T) + ",\\"hx\\":" + p.X + ",\\"hy\\":" + p.Y + ",\\"style\\":" + GetWindowLongW(e, -16) + ",\\"top\\":" + ((GetWindowLongW(e, -20) & 8) != 0 ? 1 : 0) + ",\\"above\\":" + (above ? 1 : 0) + ",\\"rgn\\":" + k + ",\\"live\\":" + (IsWindow(e) ? 1 : 0) + "}"); } } }`;
(async () => {
  const exe = path.join(tmp, 'fcadefbneo.exe'), dock = path.join(tmp, 'emu-dock.cs'), probe = path.join(tmp, 'probe.cs');
  fs.writeFileSync(dock, D._cs()); fs.writeFileSync(probe, PROBE);
  if (!fs.existsSync(exe)) execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -Path '${path.join(__dirname, 'fake.cs')}' -OutputAssembly '${exe}' -OutputType WindowsApplication`]);
  const app = path.join(arg('el'), 'resources', 'app');
  if (fs.existsSync(path.join(app, 'inject'))) throw new Error('that is a real Fightcade, use a copy');
  fs.mkdirSync(app, { recursive: true });
  for (const f of fs.readdirSync(path.join(__dirname, 'host'))) fs.copyFileSync(path.join(__dirname, 'host', f), path.join(app, f));
  const h = run(path.join(arg('el'), 'fc2-electron.exe'), ['--t-ud=' + fs.mkdtempSync(path.join(os.tmpdir(), 'fcroom-')), '--t-x=-4000', '--t-y=200']);
  const H = JSON.parse((await until(() => h.got.find(l => l[0] === 'H'), 15000, 'the host')).slice(2));
  const p = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -Path '${probe}'; [P]::Go()`]); await until(() => p.got.length, 15000, 'the probe');
  const ask = async (c, e, rest) => { const n = p.got.length; p.stdin.write(`${c} ${e} ${H.hwnd}${rest ? ' ' + rest : ''}\n`); await until(() => p.got.length > n, 5000, 'the probe'); return JSON.parse(p.got[p.got.length - 1]); };
  const emus = () => run(exe, ['quark:stream,sfiii3nr1,' + Q + '.2,7000'], { detached: false });
  const other = run(exe, ['quark:stream,sfiii3nr1,1790000000009-1.2,7000']);                    // someone else's window: must stay alone
  const oWin = (await until(() => other.got.find(l => l[0] === 'F'), 8000, 'the other emulator')).split(' ')[1];
  const helper = (mode) => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -Path '${dock}' -ReferencedAssemblies System,System.Core,System.Management; [FcEmuDock]::Run(${H.hwnd}, '${mode}', '${Q}')`], { windowsHide: true });
  const st = (c, s) => c.got.filter(l => l.includes('"st":"' + s + '"')).length;
  const oBefore = await ask('look', oWin);
  // (Fightcade's window can have a menu bar over its page: where Electron says the page is, not where the window starts)
  const off = { x: H.page.x - oBefore.hx, y: H.page.y - oBefore.hy }; console.log('     page starts at', JSON.stringify(off));
  const fits = (v, q) => v.x === v.hx + off.x + q[0] && v.y === v.hy + off.y + q[1] && v.w === q[2] && v.h === q[3];

  // it is asked for first, and the emulator opens later, like a challenge
  const d = helper('watch'), say = (l) => d.stdin.write(l + '\n');
  say('hole 40 50 640 480'); say('show 0');
  await sleep(1500);
  const e = emus(), win = (await until(() => e.got.find(l => l[0] === 'F'), 8000, 'the emulator')).split(' ')[1], t0 = Date.now();
  await until(() => st(d, 'docked'), 12000, 'docked'); check('found and placed', true, { ms: Date.now() - t0 });
  let v = await ask('look', win);
  check('exactly over the gap', fits(v, [40, 50, 640, 480]), v); check('no border', (v.style & 0x00CF0000) === 0); check('behind the page while loading', !v.above && !v.top);
  say('show 1'); await sleep(500); v = await ask('look', win); check('in front when shown', !!v.above, { above: v.above, top: v.top });
  say('show 0'); await sleep(500); v = await ask('look', win); check('behind again for a pop-up', !v.above); say('show 1');
  say('hole 100 60 800 600'); await sleep(1500); v = await ask('look', win); check('a new size', fits(v, [100, 60, 800, 600]), v);
  await ask('move', win, '-3700 320'); await sleep(200); v = await ask('look', win); check('follows Fightcord', fits(v, [100, 60, 800, 600]));
  await ask('size', win, '500 400'); await sleep(1800); v = await ask('look', win); check('the emulator resized itself: back in the gap', fits(v, [100, 60, 800, 600]), v);
  d.stdin.write('release\n'); await until(() => d.exitCode !== null, 8000, 'letting go'); v = await ask('look', win);
  check('Pop out: put back', v.x === -6000 && v.y === 300 && v.w === 700 && v.h === 560 && (v.style & 0x00CF0000) !== 0 && !v.top && v.rgn < 2, v);
  // leaving a match you were watching closes it, another one stays
  const d2 = helper('watch'); d2.stdin.write('hole 40 50 640 480\nshow 1\n'); await until(() => st(d2, 'docked'), 12000, 'docked again'); d2.stdin.write('close\n'); await until(() => e.exitCode !== null, 6000, 'closing'); check('Leave closes the match you watched', true);
  const oAfter = await ask('look', oWin); check('another emulator is left alone', JSON.stringify([oBefore.x, oBefore.y, oBefore.w, oBefore.style]) === JSON.stringify([oAfter.x, oAfter.y, oAfter.w, oAfter.style]));
  // it closes by itself while inside
  const e3 = run(exe, ['quark:stream,sfiii3nr1,' + Q + '.2,7000', 'load']); await until(() => e3.got.find(l => l[0] === 'F'), 8000, 'the emulator'); const d3 = helper('watch'); d3.stdin.write('hole 40 50 640 480\nshow 1\n'); await until(() => st(d3, 'docked'), 12000, 'docked');
  const busy = (n) => d3.got.findIndex(l => l.includes('"busy":' + n));
  await until(() => busy(0) >= 0, 12000, 'the end of loading'); check('knows when the emulator is still reading the game', busy(1) >= 0 && busy(1) < busy(0));
  const w3 = e3.got.find(l => l[0] === 'N').split(' ')[1]; v = await ask('look', w3); check('its new window goes back in the gap before it counts as ready', fits(v, [40, 50, 640, 480]) && (v.style & 0x00CF0000) === 0, v);
  d3.stdin.write('release\n'); await until(() => d3.exitCode !== null, 6000, 'letting go'); v = await ask('look', w3); check('and out of the room it has its own new size', v.x === -5500 && v.y === 350 && v.w === 900 && v.h === 700, v);
  const d5 = helper('watch'); d5.stdin.write('hole 40 50 640 480\nshow 1\n'); await until(() => st(d5, 'docked'), 12000, 'docked'); v = await ask('look', w3); check('and can come back in', fits(v, [40, 50, 640, 480]), v);
  await sleep(400); e3.kill(); await until(() => st(d5, 'gone'), 5000, 'gone'); check('says so when the emulator closes', d5.got.some(l => l.includes('"docked":true')));
  // your own match: found by how it was started; letting go leaves it open
  const e4 = run(exe, ['quark:direct,sfiii3nr1,6000,127.0.0.1,6001,0,0,0']), w4 = (await until(() => e4.got.find(l => l[0] === 'F'), 8000, 'the emulator')).split(' ')[1], d4 = helper('play');
  d4.stdin.write('hole 40 50 640 480\nshow 1\n'); await until(() => st(d4, 'docked'), 12000, 'docked'); v = await ask('look', w4); check('your own match goes in', fits(v, [40, 50, 640, 480]), v);
  d4.stdin.write('release\n'); await until(() => d4.exitCode !== null, 6000, 'letting go'); v = await ask('look', w4); check('and stays open when you close the room', v.live && v.x === -6000 && (v.style & 0x00CF0000) !== 0 && !v.top);
  const errs = [d, d2, d3, d4, d5].map(c => c.got.filter(l => l.includes('"err"')).join() + c.err).join('').trim(); check('no errors in the helper', !errs, errs || undefined);
  await new Promise(r => http.get({ host: '127.0.0.1', port: H.port, path: '/quit' }, r).on('error', r));
})().catch(e => { bad++; console.log('FAILED', e.message, kids.map(k => k.err).filter(Boolean).join('\n').slice(0, 800)); }).then(async () => {
  kids.forEach(k => { try { k.stdin.end(); } catch (e) {} }); await sleep(800); kids.forEach(k => { if (k.exitCode === null) k.kill(); }); console.log(bad ? bad + ' bad' : 'all good'); process.exit(bad ? 1 : 0); });
