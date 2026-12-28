// Watching with the picture drawn by the page (4.5): the helper's reader and its rules, against a stand-in emulator, all off the screen:
//   node drawn.js --el <copy of fc2-electron> --tmp <empty folder>
'use strict';
const { spawn, execFileSync } = require('child_process'), path = require('path'), http = require('http'), fs = require('fs'), os = require('os');
const arg = (k) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : null; };
const Q = '1790000000001-4242', tmp = path.resolve(arg('tmp')), kids = [], D = require(arg('dock') || '../../emu-dock.js'), { receiver } = require('../../emu-picture.js');
const run = (exe, a, o) => { const c = spawn(exe, a, Object.assign({ stdio: ['pipe', 'pipe', 'pipe'] }, o)); kids.push(c); c.got = []; let b = ''; c.err = ''; c.stdout.on('data', d => { b += d; let i; while ((i = b.indexOf('\n')) >= 0) { const l = b.slice(0, i).trim(); b = b.slice(i + 1); if (l) c.got.push(l); } }); c.stderr.on('data', d => { c.err += d; }); return c; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (f, ms, what) => { const t = Date.now(); while (Date.now() - t < (ms || 12000)) { const v = f(); if (v) return v; await sleep(20); } throw new Error('waited for ' + what); };
let bad = 0;
const check = (what, ok, more) => { if (!ok) bad++; console.log((ok ? 'ok   ' : 'BAD  ') + what + (more === undefined ? '' : '  ' + JSON.stringify(more))); };
const PROBE = `using System; using System.Runtime.InteropServices;
public static class P { [StructLayout(LayoutKind.Sequential)] struct R { public int L,T,Ri,B; } [StructLayout(LayoutKind.Sequential)] struct Pt { public int X,Y; }
[DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out R r); [DllImport("user32.dll")] static extern int GetWindowLongW(IntPtr h,int i); [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref Pt p); [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
[DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint c); [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c); [DllImport("user32.dll")] static extern int GetWindowRgnBox(IntPtr h, out R r);
public static void Go() { SetThreadDpiAwarenessContext((IntPtr)(-4)); string l; Console.WriteLine("ready"); while ((l = Console.In.ReadLine()) != null) { var a = l.Split(' '); IntPtr e = (IntPtr)long.Parse(a[0]), h = (IntPtr)long.Parse(a[1]); R r, g;
 GetWindowRect(e, out r); var p = new Pt(); ClientToScreen(h, ref p); bool above = false; int n = 0; for (var x = GetWindow(h, 3); x != IntPtr.Zero && n++ < 500; x = GetWindow(x, 3)) if (x == e) above = true; int k = GetWindowRgnBox(e, out g);
 Console.WriteLine("{\\"x\\":" + r.L + ",\\"y\\":" + r.T + ",\\"w\\":" + (r.Ri - r.L) + ",\\"h\\":" + (r.B - r.T) + ",\\"hx\\":" + p.X + ",\\"hy\\":" + p.Y + ",\\"left\\":" + GetSystemMetrics(76) + ",\\"right\\":" + (GetSystemMetrics(76) + GetSystemMetrics(78)) + ",\\"border\\":" + ((GetWindowLongW(e, -16) & 0x00C00000) != 0 ? 1 : 0) + ",\\"tool\\":" + ((GetWindowLongW(e, -20) & 0x80) != 0 ? 1 : 0) + ",\\"above\\":" + (above ? 1 : 0) + ",\\"rgn\\":" + k + "}"); } } }`;
(async () => {
  const exe = path.join(tmp, 'fcadefbneo.exe'), dock = path.join(tmp, 'emu-dock.cs'), probe = path.join(tmp, 'probe.cs');
  fs.writeFileSync(dock, D._cs()); fs.writeFileSync(probe, PROBE);
  if (!fs.existsSync(exe)) execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -Path '${path.join(__dirname, 'fake-pic.cs')}' -OutputAssembly '${exe}' -OutputType WindowsApplication`]);
  const b = fs.readFileSync(exe), pe = b.readUInt32LE(0x3C), stamp = b.readUInt32LE(pe + 8), image = b.readUInt32LE(pe + 80);
  const app = path.join(arg('el'), 'resources', 'app');
  if (fs.existsSync(path.join(app, 'inject'))) throw new Error('that is a real Fightcade, use a copy');
  fs.mkdirSync(app, { recursive: true });
  for (const f of fs.readdirSync(path.join(__dirname, 'host'))) fs.copyFileSync(path.join(__dirname, 'host', f), path.join(app, f));
  const h = run(path.join(arg('el'), 'fc2-electron.exe'), ['--t-ud=' + fs.mkdtempSync(path.join(os.tmpdir(), 'fcdrawn-')), '--t-x=-4000', '--t-y=200']);
  const H = JSON.parse((await until(() => h.got.find(l => l[0] === 'H'), 15000, 'the host')).slice(2));
  const p = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -Path '${probe}'; [P]::Go()`]); await until(() => p.got.length, 15000, 'the probe');
  const look = async (e) => { const n = p.got.length; p.stdin.write(`${e} ${H.hwnd}\n`); await until(() => p.got.length > n, 5000, 'the probe'); return JSON.parse(p.got[p.got.length - 1]); };
  const emu = async (how) => { const e = run(exe, ['quark:stream,sfiii3nr1,' + Q + '.2,7000'].concat(how || [])); e.win = (await until(() => e.got.find(l => l[0] === 'F'), 8000, 'the emulator')).split(' ')[1]; const m = e.got.find(l => l[0] === 'M').split(' ').map(Number); e.at = m[3] - m[1]; e.shape = m[2] - m[1]; return e; };
  const helper = () => { const c = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -Path '${dock}' -ReferencedAssemblies System,System.Core,System.Management; [FcEmuDock]::Run(${H.hwnd}, 'watch', '${Q}')`], { windowsHide: true }); c.say = (l) => c.stdin.write(l + '\n'); c.has = (s) => c.got.some(l => l.includes(s)); return c; };
  const rec = () => { const r = { n: 0, torn: 0, ends: [], w: 0, h: 0 }; r.rx = receiver((buf, w, h2) => { r.n++; r.w = w; r.h = h2; const a = new Uint16Array(buf); for (let i = 1; i < a.length; i += 7) if (a[i] !== a[0]) { r.torn++; break; } }, (why) => r.ends.push(why)); return r; };
  const ask = (e, r, st) => `draw ${r.rx.pipe} ${st || stamp} ${image} ${e.at} ${e.shape}`;
  let v; const out = (v) => v.x + v.w <= v.left || v.x >= v.right;

  // --busy: a page that's stuck most of the time still gives a clip with every picture. About 20 s
  if (process.argv.includes('--busy')) {
    const e = await emu(), d = helper(), r = rec(), f = path.join(tmp, 'busy' + Date.now() + '.fcmclip'); d.say('show 0'); d.say(ask(e, r)); d.say('hole 40 50 640 480'); await until(() => r.n, 15000, 'the first picture'); d.say('clip 1');
    const t0 = Date.now(); r.n = 0; while (Date.now() - t0 < 10000) { const x = Date.now(); while (Date.now() - x < 140); await new Promise(ok => setImmediate(ok)); }
    d.say('save ' + Buffer.from(f).toString('base64')); await until(() => d.got.some(l => /"clip":/.test(l)), 8000, 'the clip'); const h2 = Buffer.alloc(16), fd = fs.openSync(f, 'r'); fs.readSync(fd, h2, 0, 16, 0); fs.closeSync(fd);
    const ms = +d.got.find(l => /"clip":/.test(l)).match(/"clip":(\d+)/)[1], fps = h2.readInt32LE(12) / ms * 1000; check('a busy page: the clip keeps every picture', fps > 57, { fps: +fps.toFixed(1), ms, page: +(r.n / 10).toFixed(1), torn: r.torn }); fs.unlinkSync(f);
    kids.forEach(k => k.kill()); process.exit(bad ? 1 : 0);
  }
  // --pads: every picture's tag says what the players held in that very frame. About 12 s
  if (process.argv.includes('--pads')) {
    const { padOf } = require('../../emu-picture.js'), e = await emu(), d = helper(), at = e.got.find(l => l[0] === 'M').split(' ').map(Number), r = { n: 0, tagged: 0, wrong: 0, lost: 0 };
    r.rx = receiver((buf, w, h2, tag) => { r.n++; const t = padOf(tag); if (!t) return; r.tagged++; r.lost += t.n - 1; const c = new Uint16Array(buf)[0]; let want = 0; for (let k = 0; k < 20; k++) if (c >> (k % 16) & 1) want |= 1 << (k < 10 ? k : k + 4); if ((tag & 0xfffffff) !== want) r.wrong++; }, () => 0);
    d.say('show 0'); d.say(ask(e, r) + [at[4], at[5], at[5]].map((x, i) => ' ' + (x - at[1] + (i === 2 ? 2048 : 0))).join('') + ' ' + (at[2] + 72 - at[1])); d.say('hole 40 50 640 480'); await until(() => d.got.some(l => /"pad":/.test(l)), 15000, 'the names');
    const pad = JSON.parse(d.got.find(l => /"pad":/.test(l))).pad; check('the right table, both players', pad.length === 2 && pad.every(p => p.join() === 'Weak Punch,Medium Punch,Strong Punch,Weak Kick,Medium Kick,Strong Kick'), pad[0]);
    await sleep(500); Object.assign(r, { n: 0, tagged: 0, wrong: 0, lost: 0 }); await sleep(6000);
    // 4.7: the game's own frame count, about once a second
    const fr = d.got.map((l, i) => /"frame":(\d+)/.exec(l)).filter(Boolean).map(m => +m[1]), steps = fr.slice(1).map((x, i) => x - fr[i]);
    check('how far the game is, once a second', fr.length >= 6 && steps.every(x => x > 50 && x < 80), fr);
    check('every picture has a tag', r.n > 340 && r.tagged === r.n, r.n); check('and it is the input of that picture', r.wrong <= r.n * .01, { wrong: r.wrong }); check('no frames made up', r.lost <= 6, { extra: r.lost });
    kids.forEach(k => k.kill()); process.exit(bad ? 1 : 0);
  }
  // --shut: a replay that is over: the emulator is closed from here, nobody sees its window, and a clip can still be made. About 20 s
  if (process.argv.includes('--shut')) {
    const e = await emu('slow'), d = helper(), r = rec(), f = path.join(tmp, 'shut' + Date.now() + '.fcmclip'); let ended = false; e.on('exit', () => { ended = true; });
    d.say('show 0'); d.say(ask(e, r)); d.say('hole 40 50 640 480'); await until(() => r.n, 15000, 'the first picture'); d.say('clip 1'); await sleep(4000);
    d.stdout.on('data', (x) => { if (/"pics":0/.test(x)) d.say('nodraw'); });          // (what the room does when there's no picture to be had)
    d.say('shut'); await until(() => d.got.some(l => /"st":"gone"/.test(l)), 8000, 'gone'); const g = d.got.find(l => /"st":"gone"/.test(l));
    await until(() => ended, 5000, 'the emulator closing'); check('the emulator closes, and the room hears about it once', d.got.filter(l => /"st":"gone"/.test(l)).length === 1, g); check('what was kept is still there', /"past":1/.test(g)); check('closing is no "no picture"', !d.has('"pics":0'), d.got.filter(l => /"pics":0/.test(l)));
    d.say('save ' + Buffer.from(f).toString('base64')); await until(() => d.got.some(l => /"clip":/.test(l)), 8000, 'the clip'); const ms = +d.got.find(l => /"clip":/.test(l)).match(/"clip":(\d+)/)[1]; check('a clip after it closed', ms > 3000 && fs.existsSync(f), { ms }); if (fs.existsSync(f)) fs.unlinkSync(f);
    await sleep(3500); check('and not later either', !d.has('"pics":0'));
    check('no errors', !d.got.some(l => /"err"/.test(l)), d.got.filter(l => /"err"/.test(l)));
    kids.forEach(k => k.kill()); process.exit(bad ? 1 : 0);
  }
  const all = [], only = process.argv.includes('--start');         // --start: just the opening, about 15 s
  if (!only) {
  const e = await emu(), d = helper(), r = rec();
  d.say('show 0'); d.say(ask(e, r)); d.say('hole 40 50 640 480');
  await until(() => r.n, 15000, 'the first picture'); check('pictures come in', d.has('"pics":1'), { w: r.w, h: r.h });
  await sleep(700); const n0 = r.n, t0 = Date.now(); await sleep(5000); const rate = (r.n - n0) / (Date.now() - t0) * 1000;
  check('about 60 a second', rate > 57.5 && rate < 61, { rate: +rate.toFixed(1) }); if (process.argv.includes('--torn')) { await sleep(5000); console.log('torn', r.torn, 'of', r.n, 'rate', rate.toFixed(1)); kids.forEach(k => k.kill()); process.exit(0); }       // --torn: only that, 15 s
  check('none half-drawn', r.torn === 0, { of: r.n, torn: r.torn });
  v = await look(e.win); check('its window is off every screen, no icon', out(v) && v.tool === 1 && !v.border, { x: v.x, w: v.w, left: v.left });
  d.say('see 0'); await sleep(300); const n1 = r.n; await sleep(700); check('nobody looking: no pictures', r.n - n1 <= 1, { came: r.n - n1 });
  d.say('see 1'); await sleep(500); check('and again when someone does', r.n > n1 + 15);
  // the page gives up on it: the window goes over the gap, as before
  d.say('nodraw'); r.rx.close(); d.say('show 1'); await sleep(1500); v = await look(e.win); const o = { x: H.page.x - v.hx, y: H.page.y - v.hy };
  check('back over the gap when the page can\'t draw', v.x === H.page.x + 40 && v.y === H.page.y + 50 && v.w === 640 && v.h === 480 && !!v.above && v.rgn < 2 || (v.rgn === 2 && v.w === 640), v);
  const r2 = rec(); d.say('show 0'); d.say(ask(e, r2)); await until(() => r2.n > 20, 6000, 'drawing again'); await sleep(400); v = await look(e.win); check('and out of sight again', out(v), { x: v.x });
  // stopped by force: the next helper gives the window a place you can see
  d.kill(); await sleep(500); check('the page hears about it', r2.ends.length === 1, r2.ends); v = await look(e.win); const lostAt = v.x;
  const d2 = helper(); d2.say('show 0'); d2.say('hole 40 50 640 480'); await until(() => d2.has('"st":"docked"'), 12000, 'a new helper'); d2.say('release'); await until(() => d2.exitCode !== null, 8000, 'letting go'); v = await look(e.win);
  check('after a crash its window can be put back in sight', v.x !== lostAt && v.border === 1 && v.tool === 0 && v.x > H.page.x - 2000, { was: lostAt, now: v.x });
  // Leave: closed from its own place, never seen there
  const d3 = helper(), r3 = rec(); d3.say('show 0'); d3.say(ask(e, r3)); d3.say('hole 40 50 640 480'); await until(() => r3.n > 5, 12000, 'pictures'); await sleep(500); d3.say('close');
  await until(() => e.got.find(l => l[0] === 'C'), 8000, 'closing'); const c = e.got.find(l => l[0] === 'C').split(' ').map(Number); check('Leave closes it from its own place, out of sight', c[1] === v.x && c[3] === v.w && c[5] === 1, c.slice(1));
  await until(() => e.exitCode !== null, 5000, 'the end');
  // a clip (4.6): kept while it draws, also right after the emulator closed; nothing kept when nobody asked
  { const { make } = require('../../emu-clip.js'), e4 = await emu(), d7 = helper(), r8 = rec(), f = (n) => path.join(tmp, n + Date.now() + '.fcclip'), save = async (to) => { const n = d7.got.length; d7.say('save ' + Buffer.from(to).toString('base64')); return JSON.parse(await until(() => d7.got.slice(n).find(l => l.includes('"clip"')), 9000, 'the clip')).clip; };
    d7.say('show 0'); d7.say(ask(e4, r8)); d7.say('hole 40 50 640 480'); await until(() => r8.n > 5, 15000, 'pictures'); check('no clip when it is off', await save(f('no')) === 0);
    d7.say('clip 1'); await sleep(3000); const n8 = r8.n; await sleep(3000); const rate8 = (r8.n - n8) / 3; check('as many pictures while it keeps them', rate8 > 57, { rate: +rate8.toFixed(1) });
    const a = f('é live'), ms = await save(a); check('the last seconds are kept', ms > 5000 && ms < 8500, { ms }); const m = await make({ from: a, to: a + '.mp4' }).catch(x => ({ err: x.message })); check('and make a video, silent like the stand-in', m.ms > 5000 && m.sound === 0, m);
    r8.rx.close; e4.kill(); await until(() => d7.has('"st":"gone"'), 8000, 'the end'); check('the emulator closed: still there', d7.has('"past":1')); await sleep(1500); const ms2 = await save(f('past')); check('and still a clip', ms2 >= ms, { ms: ms2 });
    d7.say('release'); await until(() => d7.exitCode !== null, 5000, 'letting go'); all.push(d7); fs.readdirSync(tmp).filter(x => /fcclip/.test(x)).forEach(x => fs.unlinkSync(path.join(tmp, x))); }
  // what can't be drawn says so
  const e2 = await emu('tall'), d4 = helper(), r4 = rec(); d4.say('show 0'); d4.say(ask(e2, r4)); d4.say('hole 40 50 640 480'); await until(() => d4.has('"pics":0'), 12000, 'an answer'); check('a game for a standing screen: its window instead', d4.has('"why":"tall"'), d4.got.filter(l => l.includes('pics')));
  const r5 = rec(); d4.say(ask(e2, r5, stamp + 1)); await until(() => d4.has('"why":"exe"'), 5000, 'an answer'); check('another emulator version: its window instead', true); d4.say('close'); await until(() => e2.exitCode !== null, 8000, 'closing');
  all.push(d, d2, d3, d4);
  }
  // from the start: the helper is there first, the emulator's windows open on the screen and are out of sight before you see them
  const d5 = helper(), r6 = rec(); await until(() => d5.has('"st":"on"'), 15000, 'the helper'); d5.say('show 0'); d5.say('hole 40 50 640 480');
  const how = process.argv.includes('--grab') ? 'grab' : 'start', s5 = run(exe, ['quark:stream,sfiii3nr1,' + Q + '.2,7000', how]); const m5 = (await until(() => s5.got.find(l => l[0] === 'M'), 8000, 'the emulator')).split(' ').map(Number);
  d5.say(ask({ at: m5[3] - m5[1], shape: m5[2] - m5[1] }, r6));
  const N = (await until(() => s5.got.find(l => l[0] === 'N'), 9000, 'the game window')).split(' '); await until(() => r6.n > 5, 9000, 'pictures'); N[1] = (await until(() => s5.got.find(l => l.startsWith('N2')), 9000, 'the last window')).split(' ')[1]; const S = (await until(() => s5.got.find(l => l[0] === 'S'), 9000, 'the count')).split(' ').map(Number);
  check('opening: in sight for a moment at most', S[1] < 150, { inSightMs: S[1], loadingMs: +N[3], keyboardMs: S[2], how, atAndHowLong: s5.got.filter(l => l[0] === 'V').map(l => l.slice(2)).join(', ') }); v = await look(N[1]); check('and it stays away', out(v) && v.tool === 1, { x: v.x });
  d5.say('popout'); await until(() => d5.exitCode !== null, 8000, 'letting go'); v = await look(N[1]); check('Pop out: at its own place, in front of Fightcord', v.x === v.left - 690 && v.y === 300 && !!v.above && v.border === 1 && v.tool === 0, v);
  // a message of its own: Fightcord hears it, and that it was answered
  s5.kill(); { const s = run(exe, ['quark:stream,sfiii3nr1,' + Q + '.2,7000', 'says']), d = helper(), r = rec(); d.say('show 0'); d.say(ask({ at: 1, shape: 1 }, r)); d.say('hole 40 50 640 480'); const t = await until(() => d.got.find(l => l.includes('"note":"') && !l.includes('"note":""')), 15000, 'the message').catch(() => ''); check('a message of the emulator is passed on', t && JSON.parse(t).note === 'Can\'t find "sfiii3nr1" \u00e9', t); if (t) { await until(() => d.has('"note":""'), 9000, 'the answer'); check('and that it was answered', true); } d.say('close'); await until(() => d.exitCode !== null, 12000, 'closing'); all.push(d); s.kill(); }
  // let go while it is still loading
 const s6 = run(exe, ['quark:stream,sfiii3nr1,' + Q + '.2,7000', 'start']), d6 = helper(), r7 = rec(); d6.say(ask({ at: 1, shape: 1 }, r7)); const f6 = (await until(() => s6.got.find(l => l[0] === 'F'), 8000, 'the emulator')).split(' ')[1]; await until(() => d6.has('"st":"on"'), 15000, 'the helper');
  const n6 = (await until(() => s6.got.find(l => l[0] === 'N'), 9000, 'its window')).split(' ')[1]; await sleep(500); d6.say('release'); await until(() => d6.exitCode !== null, 8000, 'letting go'); v = await look(n6); check('let go before it was docked: back where it opened', v.x === v.left - 690, { x: v.x, f6 }); s6.kill();
  const errs = all.concat(d5, d6).map(x => x.got.filter(l => l.includes('"err"')).join() + x.err).join('').trim(); check('no errors in the helper', !errs, errs || undefined);
  await new Promise(q => http.get({ host: '127.0.0.1', port: H.port, path: '/quit' }, q).on('error', q));
})().catch(e => { bad++; console.log('FAILED', e.message, kids.map(k => k.got.slice(-3).join(' ') + k.err).filter(Boolean).join('\n').slice(0, 900)); }).then(async () => {
  kids.forEach(k => { try { k.stdin.end(); } catch (e) {} }); await sleep(800); kids.forEach(k => { if (k.exitCode === null) k.kill(); }); console.log(bad ? bad + ' bad' : 'all good'); process.exit(bad ? 1 : 0); });
