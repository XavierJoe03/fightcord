// Can the page draw the emulator's picture itself?   node picture.js --el <copy of fc2-electron> --tmp <new empty folder> --pid <emulator> [--secs 20] [--shot file.png]
// Read-only: the emulator's window is only moved off the screen for the test and put back. The Electron copy must not be the installed Fightcade.
'use strict';
const { spawn, execFileSync } = require('child_process'), path = require('path'), fs = require('fs');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const app = path.join(arg('el'), 'resources', 'app'); if (fs.existsSync(path.join(app, 'inject'))) throw new Error('that is a real Fightcade, use a copy');
fs.mkdirSync(app, { recursive: true }); for (const f of fs.readdirSync(path.join(__dirname, 'host-pic'))) fs.copyFileSync(path.join(__dirname, 'host-pic', f), path.join(app, f));
const ps = (c) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -Path '${path.join(__dirname, 'picture.cs')}'; ${c}`]).toString().trim();
const pid = +arg('pid'); console.log('emulator', ps(`[FcPicture]::About(${pid}); $w=[long](Get-Process -Id ${pid}).MainWindowHandle; [FcPicture]::Away($w,-6000,200)`));
const e = spawn(path.join(arg('el'), 'fc2-electron.exe'), ['--t-ud=' + arg('tmp'), '--t-pid=' + pid, '--t-dir=' + __dirname, '--t-secs=' + arg('secs', '20')].concat(arg('shot') ? ['--t-shot=' + path.resolve(arg('shot'))] : []), { stdio: ['ignore', 'pipe', 'pipe'] });
let b = ''; e.stdout.on('data', d => { b += d; let i; while ((i = b.indexOf('\n')) >= 0) { const l = b.slice(0, i).trim(); b = b.slice(i + 1); if (l) console.log(l); } }); e.stderr.on('data', d => { const s = String(d); if (/error/i.test(s)) console.log(s.trim().slice(0, 400)); });
const cap = setTimeout(() => e.kill(), (+arg('secs', 20) + 40) * 1000);
e.on('exit', (c) => { clearTimeout(cap); try { ps(`$w=[long](Get-Process -Id ${pid} -ErrorAction Stop).MainWindowHandle; [FcPicture]::Away($w,259,106)`); } catch (x) { console.log('emulator already closed'); } console.log('done', c); });
