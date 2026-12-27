// node cost.js --el <copy of fc2-electron> --tmp <empty folder> [--shot file.png]     runs the three ways one after the other, about 25 s each
'use strict';
const { spawn } = require('child_process'), path = require('path'), http = require('http'), fs = require('fs');
const arg = (k) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : null; }, ROOT = path.join(__dirname, '..', '..');
const app = path.join(arg('el'), 'resources', 'app'); if (fs.existsSync(path.join(app, 'inject'))) throw new Error('that is a real Fightcade, use a copy');
fs.mkdirSync(app, { recursive: true }); for (const f of fs.readdirSync(path.join(__dirname, 'host-cost'))) fs.copyFileSync(path.join(__dirname, 'host-cost', f), path.join(app, f));
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
const srv = http.createServer((q, r) => { const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0])); if (!f.startsWith(ROOT)) { r.writeHead(403); r.end(); return; } fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); r.end(d); }); });
srv.listen(0, '127.0.0.1', async () => {
  const url = `http://127.0.0.1:${srv.address().port}/dev-harness/snapshot.html?s=2026-09-27T19-44-38-street-fighter-iii-3rd-strike-fight-for-&demo=1`;
  for (const how of (arg('how') || 'none,worker,page').split(',')) await new Promise(ok => { const c = spawn(path.join(arg('el'), 'fc2-electron.exe'), ['--t-ud=' + path.join(path.resolve(arg('tmp')), how), '--t-url=' + url, '--t-how=' + how].concat(arg('shot') ? ['--t-shot=' + path.resolve(arg('shot').replace(/\.png$/, '-' + how + '.png'))] : []), { stdio: ['ignore', 'pipe', 'ignore'] }); c.stdout.on('data', d => process.stdout.write(d)); c.on('exit', ok); });
  srv.close();
});
