/**
 * Fightcord: the game's picture, drawn by the page itself (4.5)
 *
 * When you watch a match, emu-dock.js's helper reads the finished pictures from the emulator and sends them here through
 * a pipe on this PC. They're drawn with WebGL on a thread of their own, so the rest of the page isn't redrawn 60 times
 * a second with them. Nothing is kept or sent anywhere.
 *
 *   const rx = receiver((buf, w, h) => ..., (why) => ...)   the pipe's end: rx.pipe is its name, rx.close()
 *   const p = painter(canvas, (why) => ...)                 p.put(buf, w, h), p.size(w, h), p.stats(), p.close()
 *
 * A picture: w x h dots of 16 bits (5 red, 6 green, 5 blue), row after row. put() takes the buffer over; p.spare()
 * hands back one that's done with.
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
            if (fill === out.length) { hf = 0; const b = out.buffer; out = null; onPicture(b, w, h); }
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
        const join = joiner((b, w, h) => { if (!done) onPicture(b, w, h); }, take || ((n) => new ArrayBuffer(n)));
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
    let w = 0, h = 0, next = null, asked = false, shown = 0, skipped = 0;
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
        const px = new Uint16Array(p.b);
        if (p.w !== w || p.h !== h) { w = p.w; h = p.h; gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, w, h, 0, gl.RGB, gl.UNSIGNED_SHORT_5_6_5, px); }
        else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGB, gl.UNSIGNED_SHORT_5_6_5, px);
        paint(); shown++;
        back(p.b);
    };
    return {
        put(b, pw, ph) { if (next) { skipped++; back(next.b); } next = { b, w: pw, h: ph }; if (!asked) { asked = true; requestAnimationFrame(frame); } },
        size(cw, ch) { if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; paint(); } },
        stats: () => ({ shown, skipped })
    };
}
const WORKER = () => 'let d=null;' + drawer.toString() + `
onmessage=(e)=>{const m=e.data;
 if(m.c)d=drawer(m.c,(b)=>postMessage({b},[b]),(why)=>postMessage({lost:why}));
 else if(!d)return;
 else if(m.b)d.put(m.b,m.w,m.h);
 else if(m.s)d.size(m.s[0],m.s[1]);
 else if(m.q)postMessage({q:d.stats()});
};`;

function painter(canvas, onLost, inPage) {
    const spare = [];
    let closed = false, wk = null, d = null, url = '', last = { shown: 0, skipped: 0 };
    const back = (b) => { if (spare.length < 4) spare.push(b); };
    const lost = (why) => { if (closed) return; close(); if (onLost) onLost(why); };
    function close() {
        if (closed) return;
        closed = true; spare.length = 0;
        if (wk) wk.terminate();
        if (url) URL.revokeObjectURL(url);
        wk = d = null;
    }
    if (!inPage && typeof Worker === 'function' && canvas.transferControlToOffscreen) {
        try {
            url = URL.createObjectURL(new Blob([WORKER()], { type: 'text/javascript' }));
            wk = new Worker(url);
            wk.onmessage = (e) => { const m = e.data; if (m.b) back(m.b); else if (m.q) last = m.q; else if (m.lost) lost(m.lost); };
            wk.onerror = () => lost('worker');
            const off = canvas.transferControlToOffscreen();
            wk.postMessage({ c: off }, [off]);
        } catch (e) { lost('worker'); }
    } else d = drawer(canvas, back, lost);
    return {
        put(b, w, h) { if (closed) return; if (wk) wk.postMessage({ b, w, h }, [b]); else if (d) d.put(b, w, h); },
        size(w, h) { if (closed || !(w > 0) || !(h > 0)) return; if (wk) wk.postMessage({ s: [w, h] }); else if (d) d.size(w, h); },
        // (from the worker: as it was when last asked)
        stats() { if (wk) wk.postMessage({ q: 1 }); else if (d) last = d.stats(); return last; },
        // a used buffer of this many bytes, or a new one
        spare(n) { while (spare.length) { const b = spare.pop(); if (b.byteLength === n) return b; } return new ArrayBuffer(n); },
        close
    };
}

module.exports = { id: 'emu-picture', name: 'The game’s picture', start: () => ({}), joiner, receiver, painter };
