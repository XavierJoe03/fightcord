// The game never shows without Fightcord (4.5): node alone.js --el <copy of fc2-electron> --tmp <empty folder> [--dock <another emu-dock.js>]
// Off the screen, and it never takes the keyboard: which window is "in front" is told to the helper instead of done for real.
'use strict';
const { spawn, execFileSync } = require('child_process'), path = require('path'), http = require('http'), fs = require('fs'), os = require('os');
const arg = (k) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : null; };
const Q = '1790000000001-4242', tmp = path.resolve(arg('tmp')), kids = [], D = require(arg('dock') ? path.resolve(arg('dock')) : '../../emu-dock.js');
const run = (exe, a, o) => { const c = spawn(exe, a, Object.assign({ stdio: ['pipe', 'pipe', 'pipe'] }, o)); kids.push(c); c.got = []; let b = ''; c.err = ''; c.stdout.on('data', d => { b += d; let i; while ((i = b.indexOf('\n')) >= 0) { const l = b.slice(0, i).trim(); b = b.slice(i + 1); if (l) c.got.push(l); } }); c.stderr.on('data', d => { c.err += d; }); return c; };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (f, ms, what) => { const t = Date.now(); while (Date.now() - t < (ms || 12000)) { const v = f(); if (v) return v; await sleep(40); } throw new Error('waited for ' + what); };
let bad = 0;
const check = (what, ok, more) => { if (!ok) bad++; console.log((ok ? 'ok   ' : 'BAD  ') + what + (ok || more === undefined ? '' : '  ' + JSON.stringify(more))); };

// e = the emulator, h = Fightcord, o = another program
const PROBE = `using System; using System.Runtime.InteropServices;
public static class P { [StructLayout(LayoutKind.Sequential)] struct R { public int L,T,Ri,B; }
[DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out R r); [DllImport("user32.dll")] static extern int GetWindowLongW(IntPtr h,int i); [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
[DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint c); [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr a, int x,int y,int w,int hh,uint f); [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
[DllImport("user32.dll")] static extern int GetWindowRgnBox(IntPtr h, out R r); [DllImport("user32.dll")] static extern IntPtr GetTopWindow(IntPtr h);
static int At(IntPtr w) { int n = 0; for (var x = GetTopWindow(IntPtr.Zero); x != IntPtr.Zero && n < 3000; x = GetWindow(x, 2), n++) if (x == w) return n; return -1; }
public static void Go() { string l; Console.WriteLine("ready"); while ((l = Console.In.ReadLine()) != null) { var a = l.Split(' '); IntPtr e = (IntPtr)long.Parse(a[1]), h = (IntPtr)long.Parse(a[2]), o = (IntPtr)long.Parse(a[3]); R r, g; const uint F = 0x13;
 if (a[0] == "cover") { SetWindowPos(o, (IntPtr)(-1), 0,0,0,0, F); SetWindowPos(o, (IntPtr)(-2), 0,0,0,0, F); SetWindowPos(h, o, 0,0,0,0, F); }   // the other program over Fightcord
 if (a[0] == "stray") { SetWindowPos(e, (IntPtr)(-1), 0,0,0,0, F); SetWindowPos(e, (IntPtr)(-2), 0,0,0,0, F); }                                   // the game alone on top of all
 if (a[0] == "host") ShowWindow(h, int.Parse(a[4]));
 GetWindowRect(e, out r); int k = GetWindowRgnBox(e, out g), ex = GetWindowLongW(e, -20);
 Console.WriteLine("{\\"e\\":" + At(e) + ",\\"h\\":" + At(h) + ",\\"o\\":" + At(o) + ",\\"x\\":" + r.L + ",\\"y\\":" + r.T + ",\\"w\\":" + (r.Ri - r.L) + ",\\"hh\\":" + (r.B - r.T) + ",\\"border\\":" + ((GetWindowLongW(e, -16) & 0x00C00000) != 0 ? 1 : 0) + ",\\"tool\\":" + ((ex & 0x80) != 0 ? 1 : 0) + ",\\"top\\":" + ((ex & 8) != 0 ? 1 : 0) + ",\\"gone\\":" + (k == 1 ? 1 : 0) + ",\\"live\\":" + (IsWindow(e) ? 1 : 0) + "}"); } } }`;
// the real taskbar's buttons, by name, the way a screen reader sees them
const BAR = `Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$c = New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ClassNameProperty, 'Shell_TrayWnd')
$b = New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ControlTypeProperty, [Windows.Automation.ControlType]::Button)
[Console]::Out.WriteLine('ready')
while ($null -ne ($l = [Console]::In.ReadLine())) { $t = [Windows.Automation.AutomationElement]::RootElement.FindFirst('Children', $c); $n = 0; $all = 0
 foreach ($x in $t.FindAll('Descendants', $b)) { $all++; if ($x.Current.Name -like '*Fake emulator*' -or $x.Current.AutomationId -like '*fcadefbneo*') { $n++ } }; [Console]::Out.WriteLine("$n $all") }`;

(async () => {
    const exe = path.join(tmp, 'fcadefbneo.exe'), notepad = path.join(tmp, 'otherapp.exe'), dock = path.join(tmp, 'emu-dock.cs'), probe = path.join(tmp, 'probe.cs');
    // the helper as it ships, except that this rig says which window is in front
    const src = D._cs(), told = src.replace(/(?<!extern IntPtr )GetForegroundWindow\(\)/g, 'FcFront()')
        .replace('static IntPtr host,', 'static long fcFront; static IntPtr FcFront() { return fcFront == 0 ? GetForegroundWindow() : (IntPtr)fcFront; }\n    static IntPtr host,')
        .replace('if (a[0] == "hole"', 'if (a[0] == "front") fcFront = long.Parse(a[1]); else if (a[0] == "hole"');
    if (!told.includes('"front") fcFront') || !told.includes('static long fcFront')) throw new Error('the helper changed, fix this rig');
    fs.writeFileSync(dock, told); fs.writeFileSync(probe, PROBE);
    if (!fs.existsSync(exe)) {
        execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -Path '${path.join(__dirname, 'fake.cs')}' -OutputAssembly '${exe}' -OutputType WindowsApplication`]);
        fs.copyFileSync(exe, notepad);
    }
    const app = path.join(arg('el'), 'resources', 'app');
    if (fs.existsSync(path.join(app, 'inject'))) throw new Error('that is a real Fightcade, use a copy');
    fs.mkdirSync(app, { recursive: true });
    for (const f of fs.readdirSync(path.join(__dirname, 'host'))) fs.copyFileSync(path.join(__dirname, 'host', f), path.join(app, f));
    const h = run(path.join(arg('el'), 'fc2-electron.exe'), ['--t-ud=' + fs.mkdtempSync(path.join(os.tmpdir(), 'fcalone-')), '--t-x=-4000', '--t-y=200']);
    const p = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -Path '${probe}'; [P]::Go()`]);
    const t = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', BAR]);
    const o = run(notepad, ['x']);
    const H = JSON.parse((await until(() => h.got.find(l => l[0] === 'H'), 15000, 'the host')).slice(2)).hwnd;
    const O = (await until(() => o.got.find(l => l[0] === 'F'), 15000, 'the other program')).split(' ')[1];
    await until(() => p.got.length && t.got.length, 20000, 'the probes');
    const ask = async (c, e, more) => { const n = p.got.length; p.stdin.write(`${c} ${e} ${H} ${O}${more == null ? '' : ' ' + more}\n`); await until(() => p.got.length > n, 5000, 'the probe'); return JSON.parse(p.got[p.got.length - 1]); };
    const icons = async () => { const n = t.got.length; t.stdin.write('go\n'); await until(() => t.got.length > n, 8000, 'the taskbar'); return t.got[t.got.length - 1].split(' ').map(Number); };
    const helper = (mode) => { const c = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -Path '${dock}' -ReferencedAssemblies System,System.Core,System.Management; [FcEmuDock]::Run(${H}, '${mode}', '${Q}')`], { windowsHide: true }); c.say = (l) => c.stdin.write(l + '\n'); return c; };
    const st = (c, s) => c.got.filter(l => l.includes('"st":"' + s + '"')).length;
    const emu = async (load) => { const e = run(exe, ['quark:stream,sfiii3nr1,' + Q + '.2,7000'].concat(load ? ['load'] : [])); e.win = (await until(() => e.got.find(l => l[0] === 'F'), 8000, 'the emulator')).split(' ')[1]; return e; };
    const inside = async (c) => { c.say('front ' + H); c.say('hole 40 50 640 480'); c.say('show 1'); await until(() => st(c, 'docked'), 12000, 'docked'); await sleep(700); };
    const over = (v) => v.e >= 0 && v.e < v.h;                                       // (0 = in front of everything)
    const hidden = (v) => v.o < v.e && over(v);                                      // other program, game, Fightcord

    /* ---- one icon */
    const e1 = await emu(), before = await ask('look', e1.win); await sleep(600);
    const i0 = await icons(); console.log('     taskbar: ' + i0[1] + ' buttons, ' + i0[0] + ' of the stand-in');
    const c1 = helper('watch'); await inside(c1); let v = await ask('look', e1.win);
    check('in a room: not in Alt+Tab', v.tool === 1);
    let i1 = await icons();
    if (i0[0]) check('in a room: no icon in the taskbar', i1[0] === 0, i1); else console.log('     (the taskbar could not be read, only the window was checked)');

    /* ---- the game never comes forward alone */
    c1.say('front ' + O); await ask('cover', e1.win); await sleep(900); v = await ask('look', e1.win);
    check('another program in front: the game is behind it, over Fightcord', hidden(v) && !v.top, v);
    c1.say('front ' + e1.win); await sleep(900); v = await ask('look', e1.win);
    check('the game is picked: Fightcord comes along', over(v) && v.h < v.o, v);
    c1.say('front ' + O); await ask('cover', e1.win); await sleep(500); await ask('stray', e1.win); await sleep(700); v = await ask('look', e1.win);
    check('the game strayed on top of another program: it goes back', hidden(v), v);
    let slips = 0, last = null;
    for (let i = 0; i < 12; i++) {
        c1.say('front ' + (i % 3 === 2 ? e1.win : H)); await sleep(60 + i * 15);
        c1.say('front ' + O); await ask('cover', e1.win); await sleep(450); v = await ask('look', e1.win); if (!hidden(v) || v.top) { slips++; last = v; }
    }
    check('switching back and forth 12 times', !slips, { slips, last });

    /* ---- Fightcord minimized, or hidden */
    await ask('host', e1.win, 7); await sleep(900);                                     // (right after a match opens, once, it brings Fightcord back)
    await ask('host', e1.win, 7); await sleep(700); v = await ask('look', e1.win); check('Fightcord minimized: no picture, no icon, still running', v.gone && v.tool && v.live, v);
    await ask('host', e1.win, 4); await sleep(900); v = await ask('look', e1.win); check('and back again', !v.gone && over(v), v);
    await ask('host', e1.win, 0); await sleep(700); v = await ask('look', e1.win); check('Fightcord hidden: no picture', v.gone && v.live, v);
    await ask('host', e1.win, 8); await sleep(900); v = await ask('look', e1.win); check('and back again', !v.gone && over(v), v);

    /* ---- Pop out gives everything back */
    c1.say('release'); await until(() => c1.exitCode !== null, 8000, 'letting go'); await sleep(500); v = await ask('look', e1.win); i1 = await icons();
    const same = ['x', 'y', 'w', 'hh', 'border', 'tool', 'top', 'gone'].every(k => v[k] === before[k]);
    check('Pop out: its place, border and Alt+Tab entry are back', same && v.live, { before, v }); if (i0[0]) check('Pop out: its icon is back', i1[0] >= 1, i1);
    const c1b = helper('watch'); await inside(c1b); v = await ask('look', e1.win); check('Bring it back: hidden again', v.tool === 1 && !v.border);

    /* ---- Fightcade closes or crashes */
    c1b.stdin.end(); await sleep(3000); check('Fightcade closes: the match you watched closes too', e1.exitCode !== null);
    const e2 = await emu(true), c2 = helper('watch'); await inside(c2); await until(() => e2.got.find(l => l[0] === 'N'), 12000, 'the new window'); await sleep(2600);
    v = await ask('look', e2.got.find(l => l[0] === 'N').split(' ')[1]); check('a window it makes again: hidden from Alt+Tab too', v.tool === 1 && !v.border, v);
    e2.kill();
    const e3 = run(exe, ['quark:direct,sfiii3nr1,6000,127.0.0.1,6001,0,0,0']), w3 = (await until(() => e3.got.find(l => l[0] === 'F'), 8000, 'the emulator')).split(' ')[1], c3 = helper('play');
    await inside(c3); v = await ask('look', w3); check('your own match: no icon either', v.tool === 1);
    c3.say('front ' + O); await ask('host', w3, 7); await sleep(1000); await ask('host', w3, 7); await sleep(900); v = await ask('look', w3); check('your own match, Fightcord minimized: its own window and icon are back', v.border && !v.tool && !v.gone, v);
    await ask('host', w3, 4); await sleep(1200);
    await new Promise(r => http.get({ host: '127.0.0.1', port: JSON.parse(h.got.find(l => l[0] === 'H').slice(2)).port, path: '/quit' }, r).on('error', r)); await sleep(2500);
    v = await ask('look', w3); check('your own match, Fightcade gone: it stays open, all given back', v.live && v.border && !v.tool && !v.top, v);
    const errs = [c1, c1b, c2, c3].map(c => c.got.filter(l => l.includes('"err"')).join() + c.err).join('').trim(); check('no errors in the helper', !errs, errs);
})().catch(e => { bad++; console.log('FAILED', e.message, kids.map(k => k.err).filter(Boolean).join('\n').slice(0, 800)); }).then(async () => {
    kids.forEach(k => { try { k.stdin.end(); } catch (e) { /* gone */ } }); await sleep(800); kids.forEach(k => { if (k.exitCode === null) k.kill(); }); console.log(bad ? bad + ' bad' : 'all good'); process.exit(bad ? 1 : 0);
});
