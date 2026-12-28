/**
 * Fightcord: the game's picture, drawn by the page itself (4.5)
 *
 * When you watch a match, emu-dock.js's helper reads the finished pictures from the emulator and sends them here, on this
 * PC only. They're drawn with WebGL on a thread of their own, so the rest of the page isn't redrawn 60 times a second with
 * them. Nothing is kept or sent anywhere.
 *
 *   const p = painter(canvas, (why) => ...)                 p.size(w, h), p.stats(), p.close(), and one of these two:
 *   p.listen(port, token, (n) => ..., (why) => ...)         4.6.2: the drawing thread fetches the pictures itself, from the
 *                                                           helper (127.0.0.1): a page that's busy doesn't hold them up.
 *                                                           n = pictures so far, a few times a second
 *   const rx = receiver((buf, w, h, tag) => p.put(...), (why) => ...)   where that can't be: a pipe, through the page. rx.pipe
 *                                                           is its name, rx.close(). p.spare(bytes) = a buffer to fill
 *   p.pads([canvas, canvas], conf)                          4.6.2: both players' inputs, drawn with the picture they made
 *
 * A picture: w x h dots of 16 bits (5 red, 6 green, 5 blue), row after row. Its tag: what both players hold (padOf).
 */
'use strict';

const MAGIC = 0x31504346;              // "FCP1"
const HEAD = 16;

/* ----------------------------------------------------------------- the pipe */

// the pipe cuts pictures into pieces: put them together again. take(bytes) -> an ArrayBuffer to fill
function joiner(onPicture, take) {
    const head = Buffer.alloc(HEAD);
    let hf = 0, w = 0, h = 0, out = null, fill = 0;
    return (d) => {
        let i = 0;
        while (i < d.length) {
            if (hf < HEAD) {
                const n = Math.min(HEAD - hf, d.length - i);
                d.copy(head, hf, i, i + n); hf += n; i += n;
                if (hf < HEAD) return;
                w = head.readUInt32LE(4); h = head.readUInt32LE(8);
                if (head.readUInt32LE(0) !== MAGIC || w < 64 || w > 1024 || h < 64 || h > 1024) throw new Error('out of step');
                out = new Uint8Array(take(w * h * 2)); fill = 0;
                continue;
            }
            const n = Math.min(out.length - fill, d.length - i);
            out.set(d.subarray(i, i + n), fill); fill += n; i += n;
            if (fill === out.length) { hf = 0; const b = out.buffer; out = null; onPicture(b, w, h, head.readUInt32LE(12)); }
        }
    };
}

function receiver(onPicture, onEnd, take) {
    const net = require('net'), pipe = 'fightcord-' + require('crypto').randomBytes(12).toString('hex');
    let done = false, sock = null;
    const finish = (why) => { if (done) return; close(); if (onEnd) onEnd(why); };
    const srv = net.createServer((c) => {
        if (sock || done) { c.destroy(); return; }
        sock = c;
        srv.close();                                               // one helper, nobody else
        const join = joiner((b, w, h, tag) => { if (!done) onPicture(b, w, h, tag); }, take || ((n) => new ArrayBuffer(n)));
        c.on('data', (d) => { try { join(d); } catch (e) { finish('stream'); } });
        c.on('error', () => finish('pipe'));
        c.on('close', () => finish('pipe'));
    });
    srv.on('error', () => finish('pipe'));
    srv.listen('\\\\.\\pipe\\' + pipe);
    function close() {
        if (done) return;
        done = true;
        try { srv.close(); } catch (e) { /* closed after the helper came in */ }
        if (sock) sock.destroy();
    }
    return { pipe, close };
}

/* -------------------------------------------------------------- the drawing */

// Runs in the worker (as text), or in the page where there are none. back(buffer) = done with it, lost(why) = it can't go on
function drawer(canvas, back, lost) {
    const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, desynchronized: true, preserveDrawingBuffer: true });
    if (!gl) { lost('webgl'); return null; }
    canvas.addEventListener('webglcontextlost', () => lost('lost'));
    const sh = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); return x; };
    const pr = gl.createProgram();
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, 'attribute vec2 p;varying vec2 v;void main(){v=vec2(p.x*.5+.5,.5-p.y*.5);gl_Position=vec4(p,0.,1.);}'));
    // sharp dots at any size: only the last pixel between two dots is a mix of both
    gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, 'precision highp float;varying vec2 v;uniform sampler2D t;uniform vec2 s,k;void main(){vec2 x=v*s,f=floor(x),c=x-f-.5,r=.5-.5/k;gl_FragColor=vec4(texture2D(t,(f+(c-clamp(c,-r,r))*k+.5)/s).rgb,1.);}'));
    gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) { lost('shader'); return null; }
    gl.useProgram(pr);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const at = gl.getAttribLocation(pr, 'p');
    gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);
    const us = gl.getUniformLocation(pr, 's'), uk = gl.getUniformLocation(pr, 'k');
    let w = 0, h = 0, next = null, asked = false, shown = 0, skipped = 0, long = 0, late = 0, was = 0, pads = null;
    const paint = () => {
        if (!w) return;
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.uniform2f(us, w, h); gl.uniform2f(uk, Math.max(1, canvas.width / w), Math.max(1, canvas.height / h));
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const frame = () => {
        asked = false;
        const p = next; next = null;
        if (!p) return;
        const px = new Uint16Array(p.b, p.o, p.w * p.h);
        if (p.w !== w || p.h !== h) { w = p.w; h = p.h; gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, w, h, 0, gl.RGB, gl.UNSIGNED_SHORT_5_6_5, px); }
        else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGB, gl.UNSIGNED_SHORT_5_6_5, px);
        paint(); shown++;
        const t = performance.now(), gap = was ? t - was : 0;
        was = t; long = Math.max(long, gap); if (gap > 25) late++;
        if (pads) pads.paint();
        back(p.b);
    };
    return {
        // o: where the dots begin in the buffer
        put(b, pw, ph, tag, o) { if (pads) pads.feed(tag); if (next) { skipped++; back(next.b); } next = { b, w: pw, h: ph, o: o || 0 }; if (!asked) { asked = true; requestAnimationFrame(frame); } },
        pads(p) { pads = p; if (p) p.paint(); },
        size(cw, ch) { if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; paint(); } },
        // shown and skipped since the start; since the last look: the longest wait between two (ms), and how many took over 25
        stats: () => { const o = { shown, skipped, long: Math.round(long), late }; long = late = 0; return o; }
    };
}

/* ------------------------------------------------------ what the players press */

// A picture's tag: 14 bits for each player (up, down, left, right, then up to 10 buttons), 3 bits for how many of the game's
// frames it stood for, and one that says there is anything to know
// -> null, or { n: frames, p: [{ d: 1-9 as on a number pad, b: the buttons, one bit each }, ...] }
function padOf(tag) {
    if (!(tag >>> 31)) return null;
    const one = (v) => ({ d: 5 + ((v >> 3 & 1) - (v >> 2 & 1)) + 3 * ((v & 1) - (v >> 1 & 1)), b: v >> 4 });
    return { n: (tag >>> 28 & 7) || 1, p: [one(tag & 0x3fff), one(tag >>> 14 & 0x3fff)] };
}
// a new line for every change, the newest first; the same goes on counting
function padLine(list, now, n) {
    const top = list[0];
    if (top && top.d === now.d && top.b === now.b) { top.n = Math.min(99, top.n + n); return false; }
    list.unshift({ d: now.d, b: now.b, n: Math.min(99, n) });
    if (list.length > 60) list.pop();
    return true;
}
// Draws them beside the game: the stick and the buttons as they are, and under it the lines with how long each was held.
// c: { atlas (a row of square pictures: directions 0-9, each player's buttons, digits 0-9), cell, k (dots per CSS pixel), w, h, n: [buttons, buttons], col }
function padder(canvases, padOf, padLine) {
    const g = canvases.map(c => c.getContext('2d')), hist = [[], []];
    const dirty = [0, 0];
    let c = null, beat = 0;
    function draw(p, all) {
        const x = g[p], k = c.k, u = Math.max(.7, Math.min(1.25, c.w / 190)), n = c.n[p], list = hist[p], now = list[0];
        // v: the lines grow a little with the room. slim: no room for the buttons beside the stick, so they go under it
        const v = Math.max(1, Math.min(1.2, c.w / 180)), row = Math.round(26 * v), R = 31 * u, cols = n <= 3 ? n : Math.ceil(n / 2), rows = n <= 3 ? 1 : 2;
        const slim = (c.w - 2 * R - 16) / Math.max(1, cols) < 19, s = Math.min(30 * u, (c.w - (slim ? 4 : 2 * R + 16)) / Math.max(1, cols), slim ? 26 : 99);
        const top = Math.round(2 * R + 30 + (slim ? rows * (s + 2) + 8 : 0));
        const put = (i, cx, cy, s) => x.drawImage(c.atlas, i * c.cell, 0, c.cell, c.cell, Math.round((cx - s / 2) * k), Math.round((cy - s / 2) * k), Math.round(s * k), Math.round(s * k));
        const digits = (q, right, cy) => { const t = String(q); for (let i = 0; i < t.length; i++) put(10 + c.n[0] + c.n[1] + +t[t.length - 1 - i], right - (5 + i * 9) * v, cy, 22 * v); };
        const count = () => { x.clearRect(0, Math.round((top + 1) * k), Math.round(28 * v * k), Math.round((row - 2) * k)); digits(now.n, 26 * v, top + row / 2); };
        if (!all) { if (now) count(); return; }
        x.clearRect(0, 0, x.canvas.width, x.canvas.height);
        // the stick
        const cx = R + 2, cy = R + 6, d = now ? now.d : 5, dx = (d - 1) % 3 - 1, dy = 1 - Math.floor((d - 1) / 3), f = dx && dy ? .5 : .62;
        const disc = (a, b, r, fill) => { x.beginPath(); x.arc(a * k, b * k, r * k, 0, 7); x.fillStyle = fill; x.fill(); };
        disc(cx, cy, R, c.col.line); disc(cx, cy, R - 1.5, c.col.well);
        disc(cx + dx * R * f, cy + dy * R * f, R * .4, d === 5 ? c.col.muted : c.col.on);
        // the buttons
        const bx = slim ? 2 : 2 * R + 16, by = slim ? 2 * R + 14 + rows * (s + 2) / 2 : cy;
        for (let i = 0; i < n; i++) {
            x.globalAlpha = now && now.b >> i & 1 ? 1 : .22;
            put(10 + (p ? c.n[0] : 0) + i, bx + s * (i % cols + .5), by + (rows === 1 ? 0 : (Math.floor(i / cols) - .5) * (s + 2)), s);
        }
        x.globalAlpha = 1;
        // the lines
        for (let i = 0; i < list.length; i++) {
            const y = top + i * row + row / 2;
            if (y + row / 2 > c.h) break;
            x.globalAlpha = Math.max(.35, 1 - i * .035);
            digits(list[i].n, 26 * v, y); put(list[i].d, 45 * v, y, 25 * v);
            let m = 0; for (let b = list[i].b; b; b &= b - 1) m++;
            const x0 = 62 * v, step = Math.min(26 * v, (c.w - x0) / Math.max(1, m));
            for (let b = 0, j = 0; b < n; b++) if (list[i].b >> b & 1) put(10 + (p ? c.n[0] : 0) + b, x0 + step * (j++ + .5), y, Math.min(25 * v, step));
        }
        x.globalAlpha = 1;
    }
    return {
        set(conf) { c = conf; canvases.forEach(q => { q.width = Math.max(1, Math.round(c.w * c.k)); q.height = Math.max(1, Math.round(c.h * c.k)); }); dirty.fill(2); },
        feed(tag) { const o = padOf(tag); if (o) o.p.forEach((v, i) => { dirty[i] = Math.max(dirty[i], padLine(hist[i], v, o.n) ? 2 : 1); }); },
        // a change at once, for the one who made it; a count that runs on ten times a second (nobody reads it faster)
        paint() { if (!c) return; const run = ++beat % 6 === 0; for (let i = 0; i < 2; i++) if (dirty[i] === 2 || (dirty[i] && run)) { const all = dirty[i] === 2; dirty[i] = 0; draw(i, all); } }
    };
}
// a button's name in the emulator -> what fits on a badge, and its strength (l, m, h or none)
function padLabel(name) {
    const s = String(name || '').trim(), m = /^(weak|light|low|medium|middle|strong|hard|heavy|fierce|high) (punch|kick)$/i.exec(s);
    if (m) { const c = /^(weak|light|low)$/i.test(m[1]) ? 'l' : /^m/i.test(m[1]) ? 'm' : 'h'; return { t: c.toUpperCase() + m[2][0].toUpperCase(), c }; }
    const b = /^(?:button|fire|shot|attack) ?([a-z0-9])\b/i.exec(s);
    if (b) return { t: b[1].toUpperCase(), c: '' };
    const w = s.split(/\s+/).filter(Boolean);
    return { t: (w.length > 1 ? w.map(q => q[0]).join('') : s.slice(0, 2)).slice(0, 2).toUpperCase(), c: '' };
}

const WORKER = () => 'let d=null,pd=null,ws=null,n=0,told=0,tm=0;' + drawer.toString() + padOf.toString() + padLine.toString() + padder.toString() + `
function tell(){if(n!==told){told=n;postMessage({n});}}
function listen(port,token){
 let up=false,over=false;const end=(w)=>{if(over)return;over=true;tell();clearInterval(tm);postMessage({end:w});};
 try{ws=new WebSocket('ws://127.0.0.1:'+port+'/'+token);}catch(e){end('ws');return;}
 ws.binaryType='arraybuffer';ws.onopen=()=>{up=true;tm=setInterval(tell,200);};
 ws.onclose=()=>end(up?'pipe':'ws');ws.onerror=()=>end(up?'pipe':'ws');
 ws.onmessage=(e)=>{const b=e.data,q=new Uint32Array(b,0,4);
  if(q[0]!==${MAGIC}||q[1]<64||q[1]>1024||q[2]<64||q[2]>1024||b.byteLength!==${HEAD}+q[1]*q[2]*2){ws.close();end('stream');return;}
  n++;if(n===1)tell();if(d)d.put(b,q[1],q[2],q[3],${HEAD});};
}
onmessage=(e)=>{const m=e.data;
 if(m.c)d=drawer(m.c,(b)=>{if(!ws)postMessage({b},[b]);},(why)=>postMessage({lost:why}));
 else if(!d)return;
 else if(m.b)d.put(m.b,m.w,m.h,m.tag);
 else if(m.s)d.size(m.s[0],m.s[1]);
 else if(m.l)listen(m.l[0],m.l[1]);
 else if(m.pads){pd=padder(m.pads,padOf,padLine);pd.set(m.conf);d.pads(pd);}
 else if(m.conf){if(pd){pd.set(m.conf);pd.paint();}}
 else if(m.q)postMessage({q:d.stats()});
};`;

// The little pictures padder() puts together, in the page's own font: directions, both players' buttons, digits
// labels: [[padLabel, ...], [...]], size: a cell in dots, look: { font, text, on, l, m, h, any, ink }
function atlas(labels, size, look) {
    const c = document.createElement('canvas'), all = labels[0].concat(labels[1]);
    c.width = size * (20 + all.length); c.height = size;
    const x = c.getContext('2d'), u = size / 24;
    const cell = (i, f) => { x.save(); x.translate(i * size, 0); x.scale(u, u); f(); x.restore(); };
    x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineCap = x.lineJoin = 'round';
    for (let d = 1; d <= 9; d++) cell(d, () => {
        x.translate(12, 12); x.fillStyle = x.strokeStyle = look.text;
        if (d === 5) { x.globalAlpha = .5; x.beginPath(); x.arc(0, 0, 2.6, 0, 7); x.fill(); return; }
        x.rotate(Math.atan2(1 - Math.floor((d - 1) / 3), (d - 1) % 3 - 1));
        x.lineWidth = 2.6; x.beginPath(); x.moveTo(-7.5, 0); x.lineTo(3, 0); x.stroke();
        x.beginPath(); x.moveTo(8.5, 0); x.lineTo(1.5, -5.2); x.lineTo(1.5, 5.2); x.closePath(); x.fill();
    });
    all.forEach((b, i) => cell(10 + i, () => {
        x.fillStyle = look[b.c] || look.any; x.beginPath(); x.arc(12, 12, 11, 0, 7); x.fill();
        x.fillStyle = look.ink; x.font = '700 ' + (b.t.length > 1 ? 10.5 : 13) + 'px ' + look.font; x.fillText(b.t, 12, 12.8);
    }));
    for (let n = 0; n < 10; n++) cell(10 + all.length + n, () => { x.fillStyle = look.text; x.font = '600 14px ' + look.font; x.fillText(String(n), 12, 12.8); });
    return c;
}

function painter(canvas, onLost, inPage) {
    const spare = [];
    let closed = false, wk = null, d = null, pd = null, url = '', last = { shown: 0, skipped: 0 }, onCount = null, onEnd = null, asks = [];
    const back = (b) => { if (spare.length < 4) spare.push(b); };
    const lost = (why) => { if (closed) return; close(); if (onLost) onLost(why); };
    function close() {
        if (closed) return;
        closed = true; spare.length = 0;
        if (wk) wk.terminate();
        if (url) URL.revokeObjectURL(url);
        asks.forEach(ok => ok(last)); asks = [];
        wk = d = null;
    }
    if (!inPage && typeof Worker === 'function' && canvas.transferControlToOffscreen) {
        try {
            url = URL.createObjectURL(new Blob([WORKER()], { type: 'text/javascript' }));
            wk = new Worker(url);
            wk.onmessage = (e) => { const m = e.data; if (m.b) back(m.b); else if (m.n) { if (onCount) onCount(m.n); } else if (m.q) { last = m.q; asks.forEach(ok => ok(last)); asks = []; } else if (m.end) { if (onEnd) onEnd(m.end); } else if (m.lost) lost(m.lost); };
            wk.onerror = () => lost('worker');
            const off = canvas.transferControlToOffscreen();
            wk.postMessage({ c: off }, [off]);
        } catch (e) { lost('worker'); }
    } else d = drawer(canvas, back, lost);
    return {
        put(b, w, h, tag) { if (closed) return; if (wk) wk.postMessage({ b, w, h, tag }, [b]); else if (d) d.put(b, w, h, tag); },
        // can this one fetch the pictures itself? (only with a thread of its own)
        own: !!wk,
        listen(port, token, count, end) { if (closed || !wk) return false; onCount = count; onEnd = end; wk.postMessage({ l: [port, token] }); return true; },
        pads(canvases, conf) {
            if (closed) return;
            if (wk) { if (canvases) { const off = canvases.map(q => q.transferControlToOffscreen()); wk.postMessage({ pads: off, conf }, off.concat(conf.atlas)); } else wk.postMessage({ conf }, [conf.atlas]); }
            else if (d) { if (canvases) { pd = padder(canvases, padOf, padLine); pd.set(conf); d.pads(pd); } else if (pd) { pd.set(conf); pd.paint(); } }
        },
        size(w, h) { if (closed || !(w > 0) || !(h > 0)) return; if (wk) wk.postMessage({ s: [w, h] }); else if (d) d.size(w, h); },
        // (from the worker: as it was when last asked)
        stats(wait) { if (wk) wk.postMessage({ q: 1 }); else if (d) last = d.stats(); return wait ? wk ? new Promise(ok => asks.push(ok)) : Promise.resolve(last) : last; },
        // a used buffer of this many bytes, or a new one
        spare(n) { while (spare.length) { const b = spare.pop(); if (b.byteLength === n) return b; } return new ArrayBuffer(n); },
        close
    };
}

module.exports = { id: 'emu-picture', name: 'The game’s picture', start: () => ({}), joiner, receiver, painter, padOf, padLine, padLabel, atlas };
