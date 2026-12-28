/**
 * Fightcord voice chat (Fightcord-only)
 *
 * Talk to your opponent during a set, when both of you have Fightcord with voice on.
 *   - The voice goes straight between the two PCs (WebRTC, Opus, encrypted end to end), like the
 *     match itself. STUN only, no relay server for audio.
 *   - To find each other, the two Fightcords swap a short handshake through free public Nostr
 *     relays: ephemeral events (relays pass them on, don't keep them), AES-GCM-encrypted, signed
 *     with a throwaway key per session (BIP340 Schnorr, built in below).
 *   - Off until you turn it on. Both players have to join. Voice-activated with a noise gate;
 *     Ctrl+Shift+M mutes / unmutes even while the emulator is in front. Nothing is recorded.
 *
 * Flow: the challenge is accepted (VS screen, match:accepted) -> both announce themselves in a
 * room named after the two players -> each joins (asked, or automatically per Settings) -> the
 * player whose name sorts first calls -> voice until the match ends.
 */
'use strict';

// Node's crypto (Fightcade's page has it; the dev harness doesn't -- voice is then simply unavailable)
const crypto = (() => { try { return require('crypto'); } catch (e) { return null; } })();

let fc = null;
let store = null, cfg = null;            // voice-config.json
const T = (s, v) => fc ? fc.t(s, v) : String(s).replace(/\{(\w+)\}/g, (m, k) => (v && v[k] != null ? v[k] : m));
const E = (s) => fc.fmt.esc(s);
const N_ = (s) => s;
const lc = (s) => String(s || '').toLowerCase();

// 3.14.2: nos.lol answers EOSE but forwards no event (no OK either), and damus refuses some IPs, which left
// primal alone and matchmaking broken. These four forwarded ephemeral events in about a second (2026-11-08).
// The first three stay so Fightcords up to 3.14.1 (those three only) still hear and are heard.
const RELAYS = ['wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net',
    'wss://relay.snort.social', 'wss://relay.nostr.net', 'wss://offchain.pub', 'wss://nostr.oxtr.dev'];
const KIND = 25050;                       // ephemeral: relays forward it, never store it
const ICE = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
const HOTKEY = 'CommandOrControl+Shift+M';

/* ============================================================ secp256k1 / BIP340 */

const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const G = [0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n, 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n];
const mod = (a, m) => { const r = a % (m || P); return r >= 0n ? r : r + (m || P); };
function inv(a, m) {
    let lm = 1n, hm = 0n, low = mod(a, m), high = m;
    while (low > 1n) { const r = high / low; [lm, hm] = [hm - lm * r, lm]; [low, high] = [high - low * r, low]; }
    return mod(lm, m);
}
// Times a number, in Jacobian coordinates (x = X/Z^2, y = Y/Z^3): one division at the very end instead of one per
// step. Signing and checking happen on the page's own thread, for every message: 38 ms each before 4.6, about 2 now.
const F = (a) => { const r = a % P; return r >= 0n ? r : r + P; };
function dbl(p) {
    if (!p || !p[1]) return null;
    const [X, Y, Z] = p, a = F(Y * Y), s = F(4n * X * a), m = F(3n * X * X), x = F(m * m - 2n * s);
    return [x, F(m * (s - x) - 8n * a * a), F(2n * Y * Z)];
}
function addJ(p, q) {
    if (!p) return q;
    if (!q) return p;
    const zz = F(p[2] * p[2]), ww = F(q[2] * q[2]), u = F(p[0] * ww), h = F(q[0] * zz - u), s = F(p[1] * ww * q[2]), r = F(q[1] * zz * p[2] - s);
    if (!h) return r ? null : dbl(p);
    const hh = F(h * h), hhh = F(h * hh), v = F(u * hh), x = F(r * r - hhh - 2n * v);
    return [x, F(r * (v - x) - s * hhh), F(h * p[2] * q[2])];
}
// 0 to 15 times a point
const row = (p) => { const t = [null, [p[0], p[1], 1n]]; for (let i = 2; i < 16; i++) t.push(addJ(t[i - 1], t[1])); return t; };
let gRow = null;
// the sum of point x number, all in one go: [[point, number], ...] -> an affine point, null = none
function sum(list) {
    const l = list.filter(([p, k]) => p && k > 0n).map(([p, k]) => ({ t: p === G ? gRow || (gRow = row(G)) : row(p), k: k.toString(16) }));
    const len = Math.max(0, ...l.map(x => x.k.length));
    let r = null;
    for (let i = len; i > 0; i--) {
        if (r) r = dbl(dbl(dbl(dbl(r))));
        for (const x of l) if (x.k.length >= i) r = addJ(r, x.t[parseInt(x.k[x.k.length - i], 16)]);
    }
    if (!r) return null;
    const z = inv(r[2], P), zz = F(z * z);
    return [F(r[0] * zz), F(r[1] * zz * z)];
}
const mul = (p, k) => sum([[p, k]]);
const toBig = (b) => BigInt('0x' + (Buffer.from(b).toString('hex') || '0'));
const to32 = (n) => Buffer.from(n.toString(16).padStart(64, '0'), 'hex');
const sha = (...parts) => crypto.createHash('sha256').update(Buffer.concat(parts.map(p => Buffer.isBuffer(p) ? p : Buffer.from(p)))).digest();
const tagged = (tag, ...parts) => { const t = sha(tag); return sha(t, t, ...parts); };

// x-only public key of a 32-byte secret (kept: a lobby signs every message with the same key)
const pkCache = new Map();
function pubkey(sk) {
    const k = Buffer.from(sk).toString('hex');
    let pk = pkCache.get(k);
    if (!pk) { pk = to32(mul(G, toBig(sk))[0]); if (pkCache.size > 64) pkCache.clear(); pkCache.set(k, pk); }
    return pk;
}

// x-only public key -> its point (the even y), null if it isn't on the curve
function lift(pk) {
    const x = toBig(pk);
    if (x <= 0n || x >= P) return null;
    const y2 = mod(x * x * x + 7n);
    let y = 1n, b = y2, ex = (P + 1n) / 4n;
    while (ex > 0n) { if (ex & 1n) y = mod(y * b); b = mod(b * b); ex >>= 1n; }
    if (mod(y * y) !== y2) return null;
    return [x, y % 2n === 0n ? y : P - y];
}

// the secret two keys share (ECDH): mine x theirs = theirs x mine; the x alone, so the y we
// guessed for an x-only key doesn't matter
function ecdh(sk, pk) {
    const pt = lift(pk);
    if (!pt) throw new Error('bad public key');
    return sha('fightcord-ecdh', to32(mul(pt, toBig(sk))[0]));
}

// BIP340 Schnorr signature of a 32-byte message
function sign(msg, sk, aux) {
    const d0 = toBig(sk);
    if (d0 <= 0n || d0 >= N) throw new Error('bad secret key');
    const Pp = mul(G, d0);
    const d = Pp[1] % 2n === 0n ? d0 : N - d0;
    const t = Buffer.from(to32(d).map((b, i) => b ^ tagged('BIP0340/aux', aux || Buffer.alloc(32))[i]));
    const k0 = mod(toBig(tagged('BIP0340/nonce', t, to32(Pp[0]), msg)), N);
    if (k0 === 0n) throw new Error('bad nonce');
    const R = mul(G, k0);
    const k = R[1] % 2n === 0n ? k0 : N - k0;
    const e = mod(toBig(tagged('BIP0340/challenge', to32(R[0]), to32(Pp[0]), msg)), N);
    return Buffer.concat([to32(R[0]), to32(mod(k + e * d, N))]);
}

// BIP340 verification (the tests check our signatures; relays do the same)
function verify(msg, pk, sig) {
    const x = toBig(pk);
    if (x >= P) return false;
    const y2 = mod(x * x * x + 7n);
    let y = 1n, b = y2, ex = (P + 1n) / 4n;
    while (ex > 0n) { if (ex & 1n) y = mod(y * b); b = mod(b * b); ex >>= 1n; }
    if (mod(y * y) !== y2) return false;
    const Pt = [x, y % 2n === 0n ? y : P - y];
    const r = toBig(sig.slice(0, 32)), s = toBig(sig.slice(32));
    if (r >= P || s >= N) return false;
    const e = mod(toBig(tagged('BIP0340/challenge', sig.slice(0, 32), pk, msg)), N);
    const R = sum([[G, s], [Pt, N - e]]);
    return !!R && R[1] % 2n === 0n && R[0] === r;
}

/* ============================================================== nostr events */

// a signed nostr event -> what relays accept
function makeEvent(sk, kind, tags, content, at) {
    const pk = pubkey(sk).toString('hex');
    const created = at || Math.floor(Date.now() / 1000);
    const id = sha(JSON.stringify([0, pk, created, kind, tags, content]));
    return { id: id.toString('hex'), pubkey: pk, created_at: created, kind, tags, content, sig: sign(id, sk, crypto.randomBytes(32)).toString('hex') };
}
function checkEvent(ev) {
    try {
        // (Buffer.from(x, 'hex') stops at the first odd character: 'the key"><img' would count as the key)
        if (!/^[0-9a-f]{64}$/.test(ev.pubkey) || !/^[0-9a-f]{128}$/.test(ev.sig)) return false;
        const id = sha(JSON.stringify([0, ev.pubkey, ev.created_at, ev.kind, ev.tags, ev.content]));
        return id.toString('hex') === ev.id && verify(id, Buffer.from(ev.pubkey, 'hex'), Buffer.from(ev.sig, 'hex'));
    } catch (e) { return false; }
}

/* ===================================================================== room */

// the two players -> the same room for both, whichever order
const pair = (a, b) => [lc(a), lc(b)].sort().join('|');
const roomTopic = (a, b) => sha('fightcord-voice-v1|topic|' + pair(a, b)).toString('hex');
const dayKey = (at) => new Date(at).toISOString().slice(0, 10);
const roomKey = (a, b, at) => sha('fightcord-voice-v1|key|' + pair(a, b) + '|' + dayKey(at));
// the one who calls (sends the WebRTC offer): the name that sorts first
const isCaller = (me, opp) => lc(me) < lc(opp);

function seal(key, obj) {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', key, iv);
    const body = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
    return Buffer.concat([iv, body, c.getAuthTag()]).toString('base64');
}
// tries today's key and yesterday's (a set across midnight)
function open(keys, text) {
    const raw = Buffer.from(String(text || ''), 'base64');
    if (raw.length < 29) return null;
    for (const key of keys) {
        try {
            const d = crypto.createDecipheriv('aes-256-gcm', key, raw.slice(0, 12));
            d.setAuthTag(raw.slice(raw.length - 16));
            return JSON.parse(Buffer.concat([d.update(raw.slice(12, raw.length - 16)), d.final()]).toString('utf8'));
        } catch (e) { /* the other key */ }
    }
    return null;
}

/* ======================================================= who joins, and when */

// join mode + friend -> 'auto' | 'ask'
function decide(mode, friend) {
    if (mode === 'everyone') return 'auto';
    if (mode === 'friends' && friend) return 'auto';
    return 'ask';
}

// The handshake, without any network or audio: messages in, actions out. One per set.
//   actions: { send: msg } | { ask: true } | { call: true } | { answer: sdp } | { accept: sdp } | { end: why }
function Session(me, opp, opts) {
    const o = opts || {};
    const s = {
        me, opp, sid: o.sid || crypto.randomBytes(6).toString('hex'),
        state: 'announce',               // announce -> (ask) -> joined -> calling / connected -> ended
        peer: null,                      // the opponent's session id once heard
        meJoined: false, peerJoined: false, called: false,
        mode: o.mode || 'ask', friend: !!o.friend
    };
    const msg = (t, extra) => Object.assign({ t, from: lc(me), sid: s.sid }, extra);
    s.hello = () => [{ send: msg('hello') }];
    function maybeCall() {
        if (!(s.meJoined && s.peerJoined) || s.called || !isCaller(me, opp)) return [];
        s.called = true;
        s.state = 'calling';
        return [{ call: true }];
    }
    s.join = () => {
        if (s.meJoined || s.state === 'ended') return [];
        s.meJoined = true;
        s.state = 'joined';
        return [{ send: msg('join') }].concat(maybeCall());
    };
    s.leave = (why) => {
        if (s.state === 'ended') return [];
        s.state = 'ended';
        return [{ send: msg('leave') }, { end: why || 'left' }];
    };
    s.receive = (m) => {
        if (!m || m.from !== lc(opp) || s.state === 'ended') return [];
        if (s.peer && m.sid !== s.peer) {
            // a new session from them (a rematch): only a hello may replace the old one
            if (m.t !== 'hello') return [];
            s.peerJoined = false; s.called = false;
        }
        const out = [];
        if (m.t === 'hello') {
            const first = s.peer !== m.sid;
            s.peer = m.sid;
            if (first) {
                out.push({ send: msg('hello') });                     // they may have missed ours
                if (s.meJoined) out.push({ send: msg('join') });
                else if (decide(s.mode, s.friend) === 'auto') out.push(...s.join());
                else { s.state = 'ask'; out.push({ ask: true }); }
            }
            return out;
        }
        if (!s.peer) s.peer = m.sid;
        if (m.t === 'join') {
            const first = !s.peerJoined;
            s.peerJoined = true;
            if (first && s.meJoined) out.push({ send: msg('join') });
            return out.concat(maybeCall());
        }
        // n: which try this is, so a late answer to an older offer isn't used (Fightcords before 4.2 send none)
        const nth = m.n ? { n: m.n } : {};
        if (m.t === 'offer' && s.meJoined && !isCaller(me, opp)) { s.state = 'connected'; return [Object.assign({ answer: m.sdp }, nth)]; }
        if (m.t === 'answer' && s.called) { s.state = 'connected'; return [Object.assign({ accept: m.sdp }, nth)]; }
        if (m.t === 'again' && s.called) return [{ again: true }];      // their side lost the line: call once more
        if (m.t === 'leave') { s.state = 'ended'; return [{ end: 'they left' }]; }
        return out;
    };
    s.offerMsg = (sdp, n) => msg('offer', n ? { sdp, n } : { sdp });
    s.answerMsg = (sdp, n) => msg('answer', n ? { sdp, n } : { sdp });
    s.againMsg = () => msg('again');
    return s;
}

// voice-activated: open above the threshold, stay open `hold` ms after the last loud moment
function gate(st, level, now, threshold, hold) {
    if (level >= threshold) { st.until = now + (hold || 300); st.open = true; }
    else if (!st.until || now > st.until) st.open = false;
    return st.open;
}

// 4.4: how a test recording went. t: { peak 0..1, open: how much of it got through the gate 0..1, clip: how
// much of it was as loud as a mic can go 0..1 } -> 'none' | 'quiet' | 'loud' | 'ok'
function micVerdict(t, threshold) {
    if (!t || !(t.peak >= 0.012)) return 'none';
    if (t.peak < threshold || !(t.open > 0)) return 'quiet';
    return t.clip > 0.15 ? 'loud' : 'ok';
}

module.exports = {
    id: 'voice', name: 'Voice chat',
    start: (f) => start(f),
    // pure parts, for the tests
    pubkey, lift, ecdh, sign, verify, makeEvent, checkEvent, roomTopic, roomKey, isCaller, seal, open, decide, Session, gate, micVerdict, RELAYS, KIND
};

/* ===================================================== relays (the handshake) */

// One room on a few relays: publish to all, hear from all, each event once.
//   opts.kind: the event kind (default KIND); opts.reconnect: reopen dropped relays (long-lived rooms);
//   opts.replay: how many recent sends a (re)opened relay gets (default 20; 0 for presence)
function Relays(topic, keys, sk, onMsg, WS, opts) {
    const o = opts || {};
    const W = WS || (typeof WebSocket !== 'undefined' ? WebSocket : null);
    const kind = o.kind || KIND, keep = o.replay != null ? o.replay : 20;
    const socks = {}, seen = new Set(), queue = [];
    const sub = 'fcv' + crypto.randomBytes(4).toString('hex');
    const myPk = pubkey(sk).toString('hex');
    let closed = false;
    function connect(url, tries) {
        let ws;
        try { ws = new W(url); } catch (e) { return; }
        socks[url] = ws;
        ws.onopen = () => {
            tries = 0;
            ws.send(JSON.stringify(['REQ', sub, { kinds: [kind], '#t': [topic], since: Math.floor(Date.now() / 1000) - 30 }]));
            queue.forEach(ev => ws.send(JSON.stringify(['EVENT', ev])));
        };
        ws.onmessage = (m) => {
            let d;
            try { d = JSON.parse(m.data); } catch (e) { return; }
            if (d[0] !== 'EVENT' || d[1] !== sub || !d[2]) return;
            const ev = d[2];
            if (seen.has(ev.id) || ev.pubkey === myPk) return;
            seen.add(ev.id);
            if (seen.size > 2000) seen.clear();
            const body = open(keys(), ev.content);
            if (body) onMsg(body);
        };
        ws.onerror = () => {};
        ws.onclose = () => {
            if (closed || !o.reconnect || socks[url] !== ws) return;
            setTimeout(() => { if (!closed) connect(url, tries + 1); }, Math.min(300000, 5000 * Math.pow(2, tries || 0)));
        };
    }
    RELAYS.forEach(url => connect(url, 0));
    const all = () => Object.keys(socks).map(k => socks[k]);
    return {
        send(obj) {
            if (closed) return;
            const ev = makeEvent(sk, kind, [['t', topic]], seal(keys()[0], obj));
            if (keep) { queue.push(ev); if (queue.length > keep) queue.shift(); }
            all().forEach(ws => { if (ws.readyState === 1) ws.send(JSON.stringify(['EVENT', ev])); });
        },
        close() {
            closed = true;
            all().forEach(ws => { try { if (ws.readyState === 1) ws.send(JSON.stringify(['CLOSE', sub])); ws.close(); } catch (e) { /* gone */ } });
        },
        open: () => all().filter(ws => ws.readyState === 1).length
    };
}
module.exports.Relays = Relays;

/* ======================================================= the call (browser) */

let sess = null;      // { s: Session, relays, pc, mic, micLevel, noMic, gateSt, timers[], opp, status, muted, remoteEl, remoteLevel }
let declined = '';    // you said "Not now" or left: not asked again for this set (the match starting asks too)

function status(text, kind) {
    if (!sess) return;
    sess.status = text;
    sess.kind = kind || '';
    renderPill();
}

async function getMic() {
    const c = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
    if (cfg.mic) c.deviceId = { exact: cfg.mic };
    try { return await navigator.mediaDevices.getUserMedia({ audio: c }); }
    catch (e) {
        if (cfg.mic) return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
        throw e;
    }
}

// Your mic's level for the noise gate. It listens to a copy: the gate switches the mic's own track off, and
// an off track is silent for the meter too, so before 4.2 the gate closed at once and never opened again
function ear(stream) {
    const copy = stream.clone ? stream.clone() : stream;
    const read = meter(copy);
    const level = () => read();
    level.stop = () => { if (read.stop) read.stop(); if (copy !== stream) copy.getTracks().forEach(t => t.stop()); };
    return level;
}
// no microphone: an empty line, so you still hear the others
function silence() {
    const ctx = fc.sound.ctx();
    return ctx && ctx.createMediaStreamDestination ? ctx.createMediaStreamDestination().stream : null;
}
// Opens your mic for x (a set's voice, a lobby's voice room), or puts another one in while you talk (picked in
// Settings, plugged in, unplugged). x gets mic, micLevel, noMic. false: x ended meanwhile, and the mic is off again
async function useMic(x, alive, lines) {
    const turn = x.micTurn = (x.micTurn || 0) + 1;
    let s = null, err = null;
    try { s = await getMic(); } catch (e) { err = e; s = silence(); if (!s) throw e; }
    if (!alive() || x.micTurn !== turn) { s.getTracks().forEach(t => t.stop()); return false; }
    const old = x.mic, oldLevel = x.micLevel;
    x.mic = s;
    x.noMic = err ? (err.name || err.message || 'error') : '';
    x.micLevel = err ? () => 0 : ear(s);
    x.gateSt = {};
    const tr = s.getAudioTracks()[0] || null;
    if (tr) {
        tr.enabled = false;                                   // the gate opens it
        if (!err) tr.onended = () => { if (alive() && x.mic === s) useMic(x, alive, lines).catch(e => fc.log.warn('voice mic', e.message)); };
    }
    lines().forEach(pc => { const se = pc && pc.getSenders ? pc.getSenders().find(q => q.track && q.track.kind === 'audio') : null; if (se) se.replaceTrack(tr).catch(() => {}); });
    if (oldLevel && oldLevel.stop) oldLevel.stop();
    if (old) old.getTracks().forEach(t => t.stop());
    if (err) fc.ui.toast(T('Microphone unavailable ({error})', { error: x.noMic }), { kind: 'warning', icon: 'mic', sub: T('You can still listen. Pick a microphone in Settings → Voice chat.') });
    return true;
}

// level 0..1 of a stream, read by the caller every ~50 ms
function meter(stream) {
    const ctx = fc.sound.ctx();
    if (!ctx) return () => 0;
    const src = ctx.createMediaStreamSource(stream);
    const an = ctx.createAnalyser();
    an.fftSize = 512;
    src.connect(an);
    const buf = new Uint8Array(an.fftSize);
    const read = () => {
        an.getByteTimeDomainData(buf);
        let peak = 0;
        for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i] - 128));
        return peak / 128;
    };
    read.stop = () => { try { src.disconnect(); } catch (e) { /* gone */ } };
    return read;
}

// SDP with the ICE candidates in it (one message instead of many over the relays): done when
// gathering completes, or ~0.6 s after the first public (STUN) address, at most 3 s
function gathered(pc) {
    return new Promise((res) => {
        if (pc.iceGatheringState === 'complete') { res(pc.localDescription); return; }
        let done = false, soon = 0;
        const finish = () => { if (done) return; done = true; clearTimeout(cap); clearTimeout(soon); res(pc.localDescription); };
        const cap = setTimeout(finish, 3000);
        pc.addEventListener('icecandidate', (e) => { if (e.candidate && / typ srflx /.test(e.candidate.candidate) && !soon) soon = setTimeout(finish, 600); });
        pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') finish(); });
    });
}

// let go of the line to them (the mic stays)
function dropLine(x) {
    const pc = x.pc;
    x.pc = null;
    clearTimeout(x.lineT);
    if (pc) { try { pc.close(); } catch (e) { /* closed */ } }
    if (x.remoteLevel && x.remoteLevel.stop) x.remoteLevel.stop();
    x.remoteLevel = null;
    if (x.remoteEl) { x.remoteEl.pause(); x.remoteEl.srcObject = null; }
}
// a new line for this session; null when the session ended, or a newer try started, while the mic was opening
async function makePc(x) {
    const turn = x.turn = (x.turn || 0) + 1;
    dropLine(x);
    if (!x.mic) {
        if (!x.micP) x.micP = useMic(x, () => sess === x, () => [x.pc]);
        try { await x.micP; } finally { x.micP = null; }
    }
    if (sess !== x || x.turn !== turn || !x.mic) return null;
    const pc = new RTCPeerConnection({ iceServers: ICE });
    x.pc = pc;
    x.mic.getAudioTracks().forEach(tr => pc.addTrack(tr, x.mic));
    pc.ontrack = (e) => {
        if (sess !== x || x.pc !== pc) return;
        const el = x.remoteEl || (x.remoteEl = new Audio());
        el.srcObject = e.streams[0];
        el.volume = Math.max(0, Math.min(1, cfg.volume == null ? 0.9 : +cfg.volume));
        if (cfg.output && el.setSinkId) el.setSinkId(cfg.output).catch(() => {});
        el.play().catch(() => {});
        if (x.remoteLevel && x.remoteLevel.stop) x.remoteLevel.stop();
        x.remoteLevel = meter(e.streams[0]);
    };
    pc.onconnectionstatechange = () => {
        if (sess !== x || x.pc !== pc) return;
        const st = pc.connectionState;
        if (st === 'connected') {
            clearTimeout(x.lineT);
            x.tries = 0;
            status(x.noMic ? T('No microphone, listening only') : T('Connected'), 'on');
            if (!x.greeted) { x.greeted = true; fc.sound.tone([[660, 0, .08], [990, .08, .12]], { volume: .6 }); }
        } else if (st === 'failed') lineLost(x, 0);
        else if (st === 'disconnected') { status(T('Reconnecting…')); lineLost(x, 6000); }
    };
    lineLost(x, LINE_MS);                                     // not up by then: a message got lost, or no way through
    return pc;
}
// The line didn't come up, or broke: try again a few times. The caller calls; the other side asks for it
const LINE_MS = 15000, TRIES = 4;
function lineLost(x, wait) {
    clearTimeout(x.lineT);
    x.lineT = setTimeout(() => {
        if (sess !== x || (x.pc && x.pc.connectionState === 'connected')) return;
        x.tries = (x.tries || 0) + 1;
        if (x.tries > TRIES) { dropLine(x); status(T('Couldn’t connect — your networks don’t allow a direct line'), 'bad'); return; }
        status(T('Reconnecting…'));
        if (isCaller(x.s.me, x.s.opp)) call(); else { x.relays.send(x.s.againMsg()); lineLost(x, LINE_MS); }
    }, wait);
}

function apply(actions) {
    if (!sess) return;
    actions.forEach(a => {
        if (!sess) return;
        if (a.send) sess.relays.send(a.send);
        if (a.ask) askCard();
        if (a.call) call();
        if (a.again && !(sess.pc && sess.pc.connectionState === 'connected' && Date.now() - (sess.calledAt || 0) < 5000)) call();
        if (a.answer) answer(a.answer, a.n);
        if (a.accept) accept(a.accept, a.n);
        if (a.end) end(a.end, true);
    });
    if (sess && sess.ask && sess.s.state !== 'ask') { sess.ask.close(); sess.ask = null; }      // joined with the key or the bar
    renderPill();
}

async function call() {
    const x = sess;
    if (!x) return;
    try {
        status(T('Connecting…'));
        x.calledAt = Date.now();
        const pc = await makePc(x);
        if (!pc) return;
        const n = x.offerN = (x.offerN || 0) + 1;
        await pc.setLocalDescription(await pc.createOffer());
        const sdp = await gathered(pc);
        if (sess === x && x.pc === pc) x.relays.send(x.s.offerMsg(sdp.sdp, n));
    } catch (e) { lineError(x, 'voice call', e); }
}
async function answer(sdp, n) {
    const x = sess;
    if (!x) return;
    try {
        status(T('Connecting…'));
        const pc = await makePc(x);
        if (!pc) return;
        await pc.setRemoteDescription({ type: 'offer', sdp });
        await pc.setLocalDescription(await pc.createAnswer());
        const local = await gathered(pc);
        if (sess === x && x.pc === pc) x.relays.send(x.s.answerMsg(local.sdp, n));
    } catch (e) { lineError(x, 'voice answer', e); }
}
async function accept(sdp, n) {
    const x = sess;
    try { if (x && x.pc && (!n || n === x.offerN) && x.pc.signalingState === 'have-local-offer') await x.pc.setRemoteDescription({ type: 'answer', sdp }); }
    catch (e) { fc.log.warn('voice accept', e.message); }
}
function lineError(x, what, e) {
    fc.log.warn(what, e.message);
    if (sess === x) status(T('Microphone unavailable ({error})', { error: e.name || e.message }), 'bad');
}

// every 50 ms: the noise gate on your mic, who's speaking, the music ducking under voices
function audioTick() {
    if (!sess || !sess.pc) return;
    const now = Date.now();
    const lvl = sess.micLevel ? sess.micLevel() : 0;
    const open = !sess.muted && !sess.noMic && gate(sess.gateSt, lvl, now, +cfg.gate || 0.08, 350);
    if (sess.mic) sess.mic.getAudioTracks().forEach(tr => { if (tr.enabled !== open) tr.enabled = open; });
    const rl = sess.remoteLevel ? sess.remoteLevel() : 0;
    const talking = rl > 0.06;
    if (talking !== sess.remoteTalking) { sess.remoteTalking = talking; fc.sound.duck(talking || !!sess.meTalking); }
    if (open !== sess.meTalking) { sess.meTalking = open; }
    const pill = document.querySelector('.fcvPill');
    if (pill) { pill.classList.toggle('them', talking); pill.classList.toggle('me', open); }
    tellState();
}

// 4.4: what the overlay over the game shows (game-overlay.js): null, or { kind, name, ask, live, muted, me, who }.
// Only sent when something changed
let toldState = 'null';
function stateNow() {
    if (!sess) return null;
    const ask = sess.s.state === 'ask', live = !!sess.pc && sess.s.state === 'connected' && sess.kind !== 'bad';
    if (!ask && !live) return null;
    return { kind: 'set', name: sess.opp, ask, live, muted: !!sess.muted, noMic: !!sess.noMic, me: !!sess.meTalking, who: [{ name: sess.opp, on: !!sess.remoteTalking }] };
}
function tellState() {
    const st = stateNow(), j = JSON.stringify(st);
    if (j === toldState || !fc) return;
    toldState = j;
    fc.emit('voice:state', st);
}

// you said yes: waiting for them (or straight on, if they already did)
function join() {
    if (!sess) return;
    status(T('Waiting for {name}…', { name: sess.opp }));
    apply(sess.s.join());
}

function toggleMute() {
    if (!sess) return;
    if (sess.s.state === 'ask') { join(); return; }      // the key also says "yes"
    sess.muted = !sess.muted;
    fc.sound.tone(sess.muted ? [[700, 0, .07], [440, .08, .1]] : [[440, 0, .07], [700, .08, .1]], { volume: .7 });
    renderPill();
}

// one Ctrl+Shift+M for everyone who needs it (a set's voice, a lobby's voice room): the set wins
const keyUsers = new Map();              // who -> fn
let hotOn = false;
function hotkey(on, who, fn) {
    const w = who || 'set';
    if (on) keyUsers.set(w, fn || toggleMute); else keyUsers.delete(w);
    try {
        const re = require('electron').remote;
        // Fightcade minimized or hidden behind the game would run our timers once a second: the gate needs 20
        const wc = re.getCurrentWebContents();
        if (wc.setBackgroundThrottling) wc.setBackgroundThrottling(!keyUsers.size);
        const gs = re.globalShortcut;
        if (keyUsers.size && !hotOn) {
            gs.unregister(HOTKEY);                            // one left over from before a reload would do nothing
            gs.register(HOTKEY, () => { const f = keyUsers.get('set') || [...keyUsers.values()].pop(); if (f) f(); });
            hotOn = gs.isRegistered(HOTKEY);
            if (!hotOn) fc.log.warn('mute key', 'another app uses ' + HOTKEY);
        }
        if (!keyUsers.size && hotOn) { gs.unregister(HOTKEY); hotOn = false; }
    } catch (e) { fc.log('mute key unavailable:', e.message); }
}

// a set starts (challenge accepted): only with an opponent who has Fightcord voice on
// (Fightcord players tells us; not heard of yet -> ask them directly, 4 s)
function begin(opp, channel) {
    if (!crypto || !cfg.enabled || !opp || cfg.blocked.indexOf(lc(opp)) >= 0) return;
    const me = fc.app.me();
    if (!me || lc(me) === lc(opp)) return;
    if (declined === lc(opp)) return;
    const lb = fc.modules.get('lobbies');
    if (lb && lb.inVoiceWith && lb.inVoiceWith(opp)) { fc.log('voice: already in a lobby call with', opp); return; }
    if (sess && lc(sess.opp) === lc(opp) && sess.s.state !== 'ended') return;      // the same set
    const pr = fc.modules.get('presence');
    if (!pr || !pr.check) { announce(me, opp, channel); return; }
    if (!pr.visible()) { fc.log('voice: hidden from Fightcord players, so no voice'); return; }
    const want = opp;
    pr.check(opp, 4000).then(i => {
        if (!i || !i.voice) { fc.log('voice:', opp, i ? 'has voice off' : 'has no Fightcord'); return; }
        if (cfg.enabled && fc.app.me() === me && want === opp && !(sess && lc(sess.opp) === lc(opp) && sess.s.state !== 'ended')) announce(me, opp, channel);
    });
}
function announce(me, opp, channel) {
    end('new set', false);
    const fr = fc.modules.get('friends');
    const s = Session(me, opp, { mode: cfg.join, friend: !!(fr && fr.isFriend && fr.isFriend(opp)) });
    const keys = () => [roomKey(me, opp, Date.now()), roomKey(me, opp, Date.now() - 86400000)];
    sess = { s, opp, channel, gateSt: {}, timers: [], muted: !!cfg.startMuted, status: T('Waiting for {name}…', { name: opp }), kind: 'wait' };
    sess.relays = Relays(roomTopic(me, opp), keys, crypto.randomBytes(32), (m) => { if (sess && sess.s === s) apply(s.receive(m)); }, undefined, { reconnect: true });
    // ephemeral: they only hear what's sent after they're listening -- say hello a few times
    [400, 3000, 7000, 12000, 20000].forEach(ms => sess.timers.push(setTimeout(() => { if (sess && sess.s === s && !s.peer) apply(s.hello()); }, ms)));
    sess.timers.push(setTimeout(() => { if (sess && sess.s === s && !s.peer) end('no voice on their side', false); }, 45000));
    sess.timers.push(setInterval(audioTick, 50));
    hotkey(true);
    fc.log('voice: announcing for', opp);
    renderPill();
}

// the set is over (or someone left): hang up, release the mic, stop listening
function end(why, fromPeer) {
    if (!sess) return;
    const x = sess;
    if (!fromPeer && x.s.state !== 'ended' && x.s.peer) { try { x.relays.send({ t: 'leave', from: lc(fc.app.me()), sid: x.s.sid }); } catch (e) { /* closing */ } }
    if (why === 'declined' || why === 'left') declined = lc(x.opp);
    sess = null;
    x.timers.forEach(t => { clearTimeout(t); clearInterval(t); });
    const wasUp = !!x.greeted;
    dropLine(x);
    if (x.mic) x.mic.getTracks().forEach(t => t.stop());
    if (x.micLevel && x.micLevel.stop) x.micLevel.stop();
    setTimeout(() => x.relays.close(), 600);                 // let the goodbye go out
    if (x.remoteTalking) fc.sound.duck(false);
    if (x.ask) x.ask.close();
    hotkey(false);
    if (wasUp) fc.sound.tone([[600, 0, .08], [400, .09, .12]], { volume: .5 });
    fc.log('voice: ended,', why);
    renderPill();
}

/* ======================================================================== UI */

function askCard() {
    if (!sess) return;
    const opp = sess.opp;
    sess.ask = fc.ui.toast(T('{name} has Fightcord voice', { name: opp }), {
        icon: 'mic', ms: 25000,
        sub: T('Talk during this set? Ctrl+Shift+M also joins.'),
        actions: [
            { label: T('Join'), fn: () => { if (sess && sess.opp === opp && sess.s.state === 'ask') join(); } },
            { label: T('Not now'), kind: 'sec', fn: () => { if (sess && sess.opp === opp) end('declined', false); } }
        ]
    });
    fc.sound.tone([[880, 0, .08], [1175, .1, .14]], { volume: .6 });
}

// the pill in the channel bar while a voice session is up
function pillHtml() {
    if (!sess) return '';
    const live = !!sess.pc && sess.kind !== 'bad';
    const ask = sess.s.state === 'ask';
    return `<span class="ic">${fc.ui.ic('mic')}</span><span class="tx"><b>${E(sess.opp)}</b><small>${E(ask ? T('wants to talk') : sess.muted && live ? T('You’re muted') : sess.status || '')}</small></span>` +
        (ask ? `<span class="b go" data-v="join">${E(T('Join'))}</span>` : '') +
        (live ? `<span class="b" data-v="mute" title="${E(T('Mute / unmute (Ctrl+Shift+M, works in the emulator too)'))}">${fc.ui.ic(sess.muted ? 'close' : 'mic')}</span>` : '') +
        `<span class="b x" data-v="leave" title="${E(T('Leave voice'))}">${fc.ui.ic('logout')}</span>`;
}
function renderPill() {
    tellState();
    document.querySelectorAll('.channelToolbar .channelActions').forEach(a => {
        let p = a.querySelector('.fcvPill');
        if (!sess || sess.s.state === 'announce') { if (p) p.remove(); return; }
        if (!p) {
            p = document.createElement('div');
            p.className = 'fcvPill';
            p.addEventListener('mousedown', (e) => e.stopPropagation());
            p.addEventListener('click', (e) => {
                e.stopPropagation();
                const b = e.target.closest('[data-v]');
                if (!b || !sess) return;
                if (b.dataset.v === 'join') join();
                else if (b.dataset.v === 'mute') toggleMute();
                else if (b.dataset.v === 'leave') end('left', false);
            });
            fc.ui.header.place(a, p, 'voice');
        }
        p.classList.toggle('muted', !!sess.muted);
        p.classList.toggle('bad', sess.kind === 'bad');
        const html = pillHtml();
        if (p.__html !== html) { p.__html = html; p.innerHTML = html; }
    });
}

// Settings: devices, the gate with a live meter, the blocked list
let testMic = null;
function devicesHtml(d) {
    const opt = (list, cur) => '<option value="">' + E(T('Windows default')) + '</option>' + list.map(x => `<option value="${E(x.deviceId)}"${x.deviceId === cur ? ' selected' : ''}>${E(x.label || T('Device'))}</option>`).join('');
    const ins = devices.filter(x => x.kind === 'audioinput' && x.deviceId && x.deviceId !== 'default' && x.deviceId !== 'communications');
    const outs = devices.filter(x => x.kind === 'audiooutput' && x.deviceId && x.deviceId !== 'default' && x.deviceId !== 'communications');
    return `<div class="fcvDev"><label><span>${E(T('Microphone'))}</span><select class="fc-select" data-dev="mic">${opt(ins, cfg.mic)}</select></label>` +
        `<label><span>${E(T('Speakers / headset'))}</span><select class="fc-select" data-dev="output">${opt(outs, cfg.output)}</select></label>` +
        `<div class="fcvMeter"><span>${E(T('Mic level'))}</span><i><u></u><b style="left:${Math.round((+cfg.gate || 0.08) * 100 / 0.5)}%"></b></i>` +
        fc.ui.btn(testMic ? 'Stop test' : 'Test mic', { kind: 'sec', size: 'sm', act: 'voice-test' }) + `</div>${hearHtml()}</div>`;
}
// 4.4: hear yourself: 4 seconds recorded the way the others get it (after the noise gate), then played back
// once. Never live, so speakers can't feed back into the mic. It only ever exists in memory
const HEAR_MS = 4000;
const HEARD = {
    none: ['bad', N_('Nothing came in. Check that the right microphone is picked and not muted in Windows.')],
    quiet: ['bad', N_('Your mic works, but you’re too quiet for your sensitivity, so nobody would hear you. Lower Mic sensitivity or speak closer.')],
    loud: ['warn', N_('You come through, but too loud, so it can sound distorted. Lower your mic’s volume in Windows.')],
    ok: ['good', N_('You come through fine.')]
};
function hearHtml() {
    const h = testMic && testMic.hear;
    if (!testMic) return '';
    const st = h ? h.state : '';
    const rec = st === 'rec', play = st === 'play';
    const v = play || st === 'done' ? HEARD[h.verdict] : null;
    const text = rec ? T('Say something…') : v ? T(v[1]) : T('Record 4 seconds and hear what the other player would hear.');
    return `<div class="fcvHear"><span class="${v ? v[0] : ''}">${E(text)}</span>` +
        fc.ui.btn(rec ? 'Recording…' : play ? 'Playing…' : 'Record 4 seconds', { kind: 'sec', size: 'sm', icon: 'mic', act: 'voice-hear', disabled: rec || play }) + `</div>`;
}
function dropHear(h) {
    if (!h) return;
    clearTimeout(h.timer);
    h.off = true;
    if (h.rec && h.rec.state !== 'inactive') { try { h.rec.stop(); } catch (e) { /* stopped */ } }
    if (h.stream) h.stream.getTracks().forEach(t => t.stop());
    if (h.el) { try { h.el.pause(); } catch (e) { /* gone */ } }
    if (h.url) URL.revokeObjectURL(h.url);
    h.stream = h.el = h.rec = null;
    h.url = '';
}
function recordHear() {
    const x = testMic;
    if (!x || (x.hear && (x.hear.state === 'rec' || x.hear.state === 'play'))) return;
    dropHear(x.hear);
    const h = x.hear = { state: 'rec', peak: 0, ticks: 0, open: 0, clip: 0, verdict: '' };
    const live = () => testMic === x && x.hear === h && !h.off;
    const fail = (e) => { if (!live()) return; dropHear(h); x.hear = null; fc.ui.toast(T('Couldn’t record a test ({error})', { error: (e && (e.name || e.message)) || '?' }), { kind: 'danger', icon: 'mic' }); fc.settings.refresh('voice'); };
    try {
        h.stream = x.stream.clone();                          // a copy: the gate switches it, the meter keeps listening
        h.track = h.stream.getAudioTracks()[0];
        h.track.enabled = false;
        const parts = [];
        h.rec = new MediaRecorder(h.stream);
        h.rec.ondataavailable = (e) => { if (e.data && e.data.size) parts.push(e.data); };
        h.rec.onerror = (e) => fail(e.error);
        h.rec.onstop = () => {
            if (!live()) return;
            const n = Math.max(1, h.ticks);
            h.verdict = micVerdict({ peak: h.peak, open: h.open / n, clip: h.clip / n }, +cfg.gate || 0.08);
            h.stream.getTracks().forEach(t => t.stop());
            h.track = null;
            // nothing got through: there's nothing to play
            if (h.verdict === 'none' || h.verdict === 'quiet') { h.state = 'done'; fc.settings.refresh('voice'); return; }
            h.state = 'play';
            h.url = URL.createObjectURL(new Blob(parts, { type: h.rec.mimeType || 'audio/webm' }));
            const el = h.el = new Audio(h.url);
            el.volume = +cfg.volume;
            const over = () => { if (live() && h.state === 'play') { h.state = 'done'; fc.settings.refresh('voice'); } };
            el.onended = over;
            const go = () => { if (live()) el.play().catch(fail); };
            if (cfg.output && el.setSinkId) el.setSinkId(cfg.output).then(go, go); else go();
            h.timer = setTimeout(over, HEAR_MS + 3000);        // (a recording without a length may never say it ended)
            fc.settings.refresh('voice');
        };
        h.rec.start();
        h.timer = setTimeout(() => { if (live() && h.rec && h.rec.state !== 'inactive') h.rec.stop(); }, HEAR_MS);
        fc.settings.refresh('voice');
    } catch (e) { fail(e); }
}
let devices = [];
function loadDevices() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    navigator.mediaDevices.enumerateDevices().then(list => { devices = list; fc.settings.refresh('voice'); }).catch(() => {});
}
function blockedHtml(d) {
    if (!d.enabled || !cfg.blocked.length) return '';
    return `<div class="fcvBlocked"><span>${E(T('Never voice with'))}</span>${cfg.blocked.map(n => `<span class="fc-chip">${E(n)}<i data-unblock="${E(n)}">×</i></span>`).join('')}</div>`;
}
async function toggleTest() {
    if (testMic) { dropHear(testMic.hear); testMic.stream.getTracks().forEach(t => t.stop()); clearInterval(testMic.timer); if (testMic.read.stop) testMic.read.stop(); testMic = null; fc.settings.refresh('voice'); return; }
    try {
        const stream = await getMic();
        const read = meter(stream);
        testMic = { stream, read, st: {}, gone: 0 };
        loadDevices();                                        // labels appear once the mic is allowed
        testMic.timer = setInterval(() => {
            // Settings closed: don't leave the mic on
            if (!document.querySelector('.fcvMeter')) { if (++testMic.gone > 20) toggleTest(); return; }
            testMic.gone = 0;
            const l = read(), open = gate(testMic.st, l, Date.now(), +cfg.gate || 0.08, 350);
            const h = testMic.hear;
            if (h && h.state === 'rec' && h.track) { h.track.enabled = open; h.ticks++; if (open) h.open++; if (l >= 0.985) h.clip++; h.peak = Math.max(h.peak, l); }
            document.querySelectorAll('.fcvMeter u').forEach(u => { u.style.width = Math.min(100, l * 100 / 0.5) + '%'; u.classList.toggle('open', open); });
        }, 50);
        fc.settings.refresh('voice');
    } catch (e) { fc.ui.toast(T('Microphone unavailable ({error})', { error: e.name || e.message }), { kind: 'danger' }); }
}
function onSettingsClick(e) {
    const a = e.target.closest && e.target.closest('[data-act="voice-test"]');
    if (a) { e.stopPropagation(); toggleTest(); return; }
    if (e.target.closest && e.target.closest('[data-act="voice-hear"]')) { e.stopPropagation(); recordHear(); return; }
    const u = e.target.closest && e.target.closest('[data-unblock]');
    if (u) { e.stopPropagation(); setBlocked(u.dataset.unblock, false); }
}
function onSettingsChange(e) {
    const s = e.target.closest && e.target.closest('[data-dev]');
    if (!s) return;
    cfg[s.dataset.dev] = s.value;
    store.save();
    if (testMic && s.dataset.dev === 'mic') { toggleTest(); toggleTest(); }
    devicesPicked(s.dataset.dev);
}

// another mic or headset, or the volume: at once, also in the middle of a call (lobbies listen too)
function devicesPicked(what) {
    const x = sess;
    if (x && what === 'mic' && x.mic) useMic(x, () => sess === x, () => [x.pc]).then(ok => { if (ok && x.pc && x.pc.connectionState === 'connected') status(x.noMic ? T('No microphone, listening only') : T('Connected'), 'on'); }).catch(e => fc.log.warn('voice mic', e.message));
    if (x && x.remoteEl) {
        if (what === 'output' && x.remoteEl.setSinkId) x.remoteEl.setSinkId(cfg.output || '').catch(() => {});
        if (what === 'volume') x.remoteEl.volume = +cfg.volume;
    }
    fc.emit('voice:devices', { what });
}
// plugged in while you were listening only: use it
function onDeviceChange() {
    loadDevices();
    if (sess && sess.noMic) devicesPicked('mic'); else fc.emit('voice:devices', { what: 'plugged' });
}

function setBlocked(name, on) {
    const k = lc(name);
    cfg.blocked = cfg.blocked.filter(x => x !== k);
    if (on) { cfg.blocked.push(k); if (sess && lc(sess.opp) === k) end('blocked', false); }
    store.save();
    fc.settings.refresh('voice');
}

const CSS = `
.fcvPill { display: inline-flex; align-items: center; height: 32px; padding: 0 4px 0 8px; margin-right: 8px; border-radius: var(--fc-r1, 8px);
    background: var(--fc-btn); color: #fff; font: 600 var(--fc-fs-ui)/1 var(--fc-font); user-select: none; box-shadow: inset 0 0 0 1px rgba(35,165,90,.45); transition: box-shadow var(--fc-fast); }
.fcvPill { text-transform: none; letter-spacing: 0; }
.fcvDev label > span, .fcvMeter > span, .fcvBlocked > span:first-child { font-size: var(--fc-fs-md); font-weight: 500; color: var(--fc-head); }
.fcvPill .ic { display: inline-flex; width: 20px; height: 20px; align-items: center; justify-content: center; border-radius: 50%; margin-right: 6px; background: rgba(35,165,90,.25); color: var(--fc-success); }
.fcvPill .ic .fc-ic { width: 13px; height: 13px; }
.fcvPill.them { box-shadow: inset 0 0 0 2px var(--fc-success), 0 0 12px rgba(35,165,90,.45); }
.fcvPill.me .ic { background: var(--fc-success); color: #fff; }
.fcvPill.muted .ic { background: rgba(242,63,67,.25); color: var(--fc-danger); }
.fcvPill.bad { box-shadow: inset 0 0 0 1px rgba(242,63,67,.5); }
.fcvPill .tx { display: flex; flex-direction: column; line-height: 1.1; margin-right: 6px; max-width: 170px; }
.fcvPill .tx b { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.fcvPill .tx small { font-size: var(--fc-fs-2xs); font-weight: 500; color: var(--fc-muted); overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.fcvPill .b { display: inline-flex; align-items: center; justify-content: center; min-width: 26px; height: 26px; padding: 0 6px; margin-left: 2px; border-radius: 6px; cursor: pointer; color: var(--fc-text); }
.fcvPill .b:hover { background: var(--fc-btn-h); }
.fcvPill .b .fc-ic { width: 14px; height: 14px; }
.fcvPill .b.go { background: var(--fc-success); color: #fff; font-weight: 700; }
.fcvPill .b.x:hover { background: var(--fc-danger); color: #fff; }
.fcvDev label { display: flex; align-items: center; justify-content: space-between; padding: 6px 0; }
.fcvDev label .fc-select { max-width: 320px; }
.fcvMeter { display: flex; align-items: center; padding: 8px 0; }
.fcvMeter > span { width: 120px; color: var(--fc-text); }
.fcvMeter > i { position: relative; flex: 1; height: 8px; margin-right: 12px; border-radius: var(--fc-r1); background: var(--fc-tint-3); overflow: hidden; }
.fcvMeter > i > u { position: absolute; left: 0; top: 0; bottom: 0; width: 0; background: var(--fc-muted); transition: width .05s; }
.fcvMeter > i > u.open { background: var(--fc-success); }
.fcvHear { display: flex; align-items: center; justify-content: space-between; padding: 4px 0 8px; }
.fcvHear > span { flex: 1; min-width: 0; margin-right: 12px; font-size: var(--fc-fs-sm); line-height: 1.4; color: var(--fc-muted); }
.fcvHear > span.good { color: var(--fc-success); }
.fcvHear > span.warn { color: var(--fc-warning); }
.fcvHear > span.bad { color: var(--fc-danger); }
.fcvHear > .fc-btn { flex: none; }
.fcvMeter > i > b { position: absolute; top: -2px; bottom: -2px; width: 2px; background: var(--fc-warning); }
.fcvBlocked { display: flex; flex-wrap: wrap; align-items: center; padding: 6px 0; }
.fcvBlocked > span:first-child { margin-right: 10px; color: var(--fc-text); }
.fcvBlocked .fc-chip { margin: 2px 4px 2px 0; }
.fcvBlocked .fc-chip i { margin-left: 6px; cursor: pointer; font-style: normal; opacity: .7; }
`;

function start(f) {
    fc = f;
    store = fc.config('voice', { enabled: false, join: 'ask', startMuted: false, gate: 0.08, volume: 0.9, mic: '', output: '', blocked: [] });
    cfg = store.data;
    if (!Array.isArray(cfg.blocked)) cfg.blocked = [];
    fc.ui.style('fcvStyle', CSS);
    fc.own(() => { end('unloaded', false); fc.ui.style('fcvStyle', null); if (testMic) toggleTest(); });
    if (typeof navigator !== 'undefined' && navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
        navigator.mediaDevices.addEventListener('devicechange', onDeviceChange);
        fc.own(() => navigator.mediaDevices.removeEventListener('devicechange', onDeviceChange));
    }
    if (typeof window !== 'undefined' && window.addEventListener) {
        const bye = () => end('Fightcade closed', false);
        window.addEventListener('beforeunload', bye);
        fc.own(() => window.removeEventListener('beforeunload', bye));
    }
    fc.on('match:accepted', (ev) => { declined = ''; begin(ev && ev.opp, ev && ev.channel); });
    fc.on('match:start', (ev) => { if (ev && ev.opp) begin(ev.opp); });
    // (a rematch may start its own session in these 1.5 seconds: that one stays)
    fc.on('match:end', () => { declined = ''; const x = sess; setTimeout(() => { if (sess === x) end('the set is over', false); }, 1500); });
    fc.watch(renderPill, { selector: '.channelToolbar' });
    if (typeof document !== 'undefined') {
        document.addEventListener('click', onSettingsClick, true);
        document.addEventListener('change', onSettingsChange, true);
        fc.own(() => { document.removeEventListener('click', onSettingsClick, true); document.removeEventListener('change', onSettingsChange, true); });
    }
    fc.settings.section('voice', N_('Voice chat'), 'mic', 75);
    fc.settings.block({
        id: 'voice', section: 'voice', title: 'Voice chat', hint: '— talk to your opponent during a set (Fightcord players only)', store, order: 10,
        fields: [
            { key: 'enabled', type: 'switch', label: 'Voice chat with opponents', hint: 'Only with players who also have Fightcord and voice on. Both have to join.',
                onChange: (v) => { if (v) loadDevices(); else end('turned off', false); fc.emit('voice:changed', { on: !!v }); } },
            { key: 'join', type: 'select', label: 'When a set starts', show: (d) => d.enabled,
                options: [['ask', N_('Ask me each time')], ['friends', N_('Join with friends, ask for others')], ['everyone', N_('Join with everyone')]] },
            { key: 'startMuted', type: 'switch', label: 'Start muted', hint: 'Ctrl+Shift+M unmutes, even inside the emulator', show: (d) => d.enabled },
            { type: 'note', label: 'These also count for calls in private lobbies and DMs:' },
            { key: 'volume', type: 'slider', label: 'Voice volume', min: 0, max: 100, scale: 100, unit: '%',
                live: () => devicesPicked('volume') },
            { key: 'gate', type: 'slider', label: 'Mic sensitivity', hint: 'Higher = only louder sound opens your mic (keeps stick clicks out)', min: 2, max: 40, scale: 100, unit: '%',
                live: () => fc.settings.refresh('voice') },
            { type: 'html', id: 'voice-devices', html: devicesHtml },
            { type: 'html', id: 'voice-blocked', html: blockedHtml },
            { type: 'note', label: 'Like the match itself, voice goes straight between your PC and your opponent’s. The handshake passes through free public relays, encrypted. Nothing is stored or recorded. Ctrl+Shift+M mutes / unmutes.' }
        ]
    });
    loadDevices();
    return api;
}

const api = {
    setBlocked: (n, on) => setBlocked(n, on),
    isBlocked: (n) => !!cfg && cfg.blocked.indexOf(lc(n)) >= 0,
    enabled: () => !!(cfg && cfg.enabled),
    state: () => stateNow(),
    _session: () => sess && { opp: sess.opp, state: sess.s.state, status: sess.status, muted: sess.muted, relays: sess.relays.open(), pc: sess.pc ? sess.pc.connectionState : '' },
    _begin: (opp) => begin(opp),
    // the dev harness can't make calls: draw the pill / card in a given state
    _demo(opp, state, muted) {
        end('demo', false);
        const s = Session(fc.app.me() || 'Me', opp, { sid: 'demo' });
        s.state = state;
        sess = { s, opp, gateSt: {}, timers: [], muted: !!muted, status: state === 'connected' ? T('Connected') : T('Connecting…'), kind: '',
            relays: { send() {}, close() {}, open: () => 0 }, pc: state === 'connected' ? { connectionState: 'connected', close() {} } : null };
        if (state === 'ask') askCard();
        renderPill();
    },
    _demoTest: (verdict) => { testMic = { stream: { getTracks: () => [], clone: () => ({}) }, read: () => 0, st: {}, gone: 0, timer: 0, hear: verdict ? { state: 'done', verdict } : null }; fc.settings.refresh('voice'); },
    _end: (why) => end(why || 'test', false),
    // private lobbies' voice rooms use the same mic, devices, gate and mute key
    rtc: { getMic: () => getMic(), meter: (st) => meter(st), gathered: (pc) => gathered(pc), gate, ICE,
        ear: (st) => ear(st), useMic: (x, alive, lines) => useMic(x, alive, lines),
        settings: () => cfg || {}, hotkey: (on, who, fn) => hotkey(on, who, fn) },
    _toggleMute: () => toggleMute()
};
Object.keys(api).forEach(k => Object.defineProperty(module.exports, k, Object.getOwnPropertyDescriptor(api, k)));
