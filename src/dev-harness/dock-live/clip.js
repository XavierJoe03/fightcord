// Clips (4.6) without a game: made-up pictures and two quiet tones from two programs -> an MP4, checked with ffmpeg. About 40 s.
//   node clip.js --tmp <new empty folder> --ffmpeg <ffmpeg.exe>
'use strict';
const { spawn, spawnSync } = require('child_process'), fs = require('fs'), path = require('path'), C = require('../../emu-clip.js');
const arg = (k) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : null; };
const tmp = path.resolve(arg('tmp')), ff = arg('ffmpeg'), kids = []; fs.mkdirSync(tmp, { recursive: true });
let bad = 0; const check = (w, ok, m) => { if (!ok) bad++; console.log((ok ? 'ok   ' : 'BAD  ') + w + (m === undefined ? '' : '  ' + JSON.stringify(m))); };
const ps = (cmd) => { const c = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { windowsHide: true }); c.out = ''; c.err = ''; c.stdout.on('data', d => { c.out += d; }); c.stderr.on('data', d => { c.err += d; }); kids.push(c); return c; };
const done = (c) => new Promise(r => c.on('close', r));
const wav = (name, hz) => { const n = 48000, b = Buffer.alloc(44 + n * 4); b.write('RIFF', 0); b.writeUInt32LE(36 + n * 4, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(48000, 24); b.writeUInt32LE(192000, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 4, 40);
    for (let i = 0; i < n; i++) { const v = Math.round(60 * Math.sin(2 * Math.PI * hz * i / 48000)); b.writeInt16LE(v, 44 + i * 4); b.writeInt16LE(v, 46 + i * 4); } const f = path.join(tmp, name); fs.writeFileSync(f, b); return f; };
const REC = String.raw`using System; using System.Diagnostics; using System.Threading;
public static class T { const int W = 384, H = 224;
  static ushort Px(int x, int y, int n, uint[] bg) { if (y < 16 && x < 256) return (n >> (x / 16) & 1) == 1 ? (ushort)0xFFFF : (ushort)0; int sx = 100 + (n * 3) % 180; if (x >= sx && x < sx + 60 && y > 90 && y < 200) return (ushort)(bg[(x - sx) + (y - 90) * 60 & 65535] >> 16 | 1); return (ushort)(bg[((x + n) / 4 + y / 4 * 512) & 65535] & 0x7BEF); }
  static byte[] Make(int n, uint[] bg) { var b = new byte[16 + W * H * 2]; for (int y = 0; y < H; y++) for (int x = 0; x < W; x++) { ushort c = Px(x, y, n, bg); int i = 16 + (y * W + x) * 2; b[i] = (byte)c; b[i + 1] = (byte)(c >> 8); } return b; }
  public static void Go(int pid, string file) { var bg = new uint[65536]; uint s = 7; for (int i = 0; i < bg.Length; i++) { s = s * 1664525 + 1013904223; bg[i] = s ^ s >> 15; }
    var all = new byte[240][]; for (int i = 0; i < 240; i++) all[i] = Make(i, bg);
    // packed and back: the same dots, also with pure noise
    var p = new FcPack(W * H); var was = new ushort[W * H]; var now = new ushort[W * H]; var want = new ushort[W * H]; int wrong = 0; long tot = 0; var rnd = new Random(3);
    for (int i = 0; i < 240; i++) { var src = all[i]; if (i % 40 == 39) { src = new byte[src.Length]; rnd.NextBytes(src); } var d = p.Pack(src, 16, i % 60 == 0); tot += d.Length * 2; var t = was; was = now; now = t; FcPack.Unpack(d, was, now); Buffer.BlockCopy(src, 16, want, 0, W * H * 2); for (int k = 0; k < want.Length; k++) if (want[k] != now[k]) { wrong++; break; } }
    Console.WriteLine("{\"wrong\":" + wrong + "}");
    FcRing.Start(pid); var sw = Stopwatch.StartNew(); double busy = 0, most = 0; int N = 720;
    for (int n = 0; n < N; n++) { while (sw.Elapsed.TotalMilliseconds < n * 1000 / 59.6) Thread.Sleep(1); double a = sw.Elapsed.TotalMilliseconds; FcRing.Add(all[n % 240], 16, W, H); double z = sw.Elapsed.TotalMilliseconds - a; busy += z; most = Math.Max(most, z); }
    string st = FcRing.Stats(); long ms = FcRing.Save(file); Console.WriteLine("{\"ms\":" + ms + "," + st + ",\"why\":\"" + FcRing.Why + "\",\"avg\":" + (busy / N).ToString("0.00", System.Globalization.CultureInfo.InvariantCulture) + ",\"most\":" + most.ToString("0.0", System.Globalization.CultureInfo.InvariantCulture) + "}"); FcRing.Stop(); } }`;
const tone = (pcm, hz) => { let a = 0, b = 0; const n = pcm.length >> 2; for (let i = 0; i < n; i++) { const v = pcm.readInt16LE(i * 4), w = 2 * Math.PI * hz * i / 48000; a += v * Math.cos(w); b += v * Math.sin(w); } return 2 * Math.hypot(a, b) / n; };
(async () => {
    const t0 = Date.now(), rec = path.join(tmp, 'rec.cs'), clip = path.join(tmp, 'a.fcclip'); fs.writeFileSync(rec, REC);
    const play = (f) => ps(`$p = New-Object System.Media.SoundPlayer '${f}'; $p.PlayLooping(); 'on'; Start-Sleep 45`);
    const game = play(wav('game.wav', 440)), other = play(wav('other.wav', 1000));
    while (!/on/.test(game.out) || !/on/.test(other.out)) { await new Promise(r => setTimeout(r, 50)); if (Date.now() - t0 > 15000) throw new Error('no tones ' + game.err + other.err); }
    const r = ps(`Add-Type -Path '${C.ringFile()}','${rec}'; [T]::Go(${game.pid}, '${clip}')`); await done(r); game.kill(); other.kill();
    const [p, s] = r.out.trim().split(/\r?\n/).map(l => { try { return JSON.parse(l); } catch (e) { return null; } }); if (!p || !s) throw new Error(r.out + r.err);
    check('every picture comes back the same', p.wrong === 0, p); check('keeping up', s.avg < 5, s);
    const jobs = [['whole', {}], ['cut', { start: 3000, end: 8000 }]];
    const made = await Promise.all(jobs.map(async ([n, o]) => { const to = path.join(tmp, n + '.mp4'), a = Date.now(); try { const m = await C.make(Object.assign({ from: clip, to }, o)); return { n, to, m, took: Date.now() - a, kb: fs.statSync(to).size >> 10 }; } catch (e) { return { n, err: e.message }; } }));
    for (const v of made) {
        check(v.n + ' made', !v.err, v.err || { m: v.m, took: v.took, kb: v.kb }); if (v.err) continue;
        const info = spawnSync(ff, ['-hide_banner', '-i', v.to], { encoding: 'utf8' }).stderr; console.log('     ' + (info.match(/(Duration|Stream).*/g) || []).join('\n     '));
        const pcm = spawnSync(ff, ['-v', 'error', '-i', v.to, '-vn', '-f', 's16le', '-ar', '48000', '-ac', '2', '-'], { maxBuffer: 1 << 28 }).stdout;
        let loud = 0; for (let i = 0; i + 1 < pcm.length; i += 4) loud = Math.max(loud, Math.abs(pcm.readInt16LE(i))); check(v.n + ': as loud as the game, not as quiet as the mixer', loud > 150, { peak: loud });
        // marked for the preview it's still the same video
        { const f = path.join(tmp, v.n + '-shown.mp4'); fs.writeFileSync(f, require('../../clips.js').shown(fs.readFileSync(v.to))); const md = (x) => (spawnSync(ff, ['-v', 'error', '-i', x, '-an', '-f', 'md5', '-'], { encoding: 'utf8' }).stdout || '').trim(), a = md(v.to), b = md(f); check(v.n + ': the preview shows the same pictures', !!a && a === b && !fs.readFileSync(f).equals(fs.readFileSync(v.to))); }
        const mid = pcm.slice(192000, Math.max(192000, pcm.length - 192000)), a = tone(mid.slice(0, 768000), 440), b = tone(mid.slice(0, 768000), 1000);
        check(v.n + ': the game\'s tone, not the other program\'s', a > 5 && b < a / 20, { game: +a.toFixed(1), other: +b.toFixed(2), sec: +(pcm.length / 192000).toFixed(2) });
        // the number drawn in each picture: in order, none lost
        const gr = spawnSync(ff, ['-v', 'error', '-i', v.to, '-an', '-fps_mode', 'passthrough', '-vf', 'crop=iw*256/384:ih*16/224:0:0,scale=16:1:flags=area,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 26 }), g = gr.stdout; if (!g.length) console.log('     ' + gr.stderr);
        const nums = []; for (let i = 0; i + 16 <= g.length; i += 16) { let x = 0; for (let k = 0; k < 16; k++) if (g[i + k] > 128) x |= 1 << k; nums.push(x); }
        let jump = 0; for (let i = 1; i < nums.length; i++) if (nums[i] !== (nums[i - 1] + 1) % 240) jump++;
        check(v.n + ': every picture, in order', jump === 0 && nums.length > 250, { n: nums.length, first: nums[0], jump });
    }
    console.log(bad ? bad + ' BAD' : 'all ok', Math.round((Date.now() - t0) / 1000) + ' s');
})().catch(e => { bad++; console.error('BAD  ' + e.message); }).then(() => { kids.forEach(k => { try { k.kill(); } catch (e) { /* gone */ } }); process.exit(bad ? 1 : 0); });
