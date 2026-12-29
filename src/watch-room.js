/**
 * Fightcord: live rooms (4.5)
 *
 * A match opens a room inside Fightcord, laid out like a private lobby: the players and other live matches on the
 * left, the game in the middle, who's watching and a live chat on the right. It opens when you watch someone, and
 * when a challenge of yours is accepted (or you accept one). It shows a loading screen until the game is up.
 *
 *   - Watching works the way Fightcade always did it: your emulator spectates the match, so nobody has to send any
 *     video. It runs out of sight, and this page draws its picture (emu-picture.js). When that can't be done, and always
 *     in your own matches, the game is the emulator's own window, laid over a gap in this page (emu-dock.js).
 *   - The chat is public for everyone with Fightcord: live messages over the relays the lobbies use, signed with
 *     the Fightcord ID. The room follows from the match's own number, so there's nothing to create and no server.
 *     Text and emoji only, no links, 300 characters, one message every 2 seconds. Nothing is kept: someone who
 *     comes in later starts with an empty chat, and it closes 10 minutes after the set.
 *   - The players only see how many are watching while they play. The chat is there for them after the set.
 *
 *   - In a replay both players' inputs stand next to the game (4.6.2), in the space the chat takes in a live match.
 *   - In a watch party (4.7, watch-party.js) the right column is the lobby's own chat, and a replay waits for the host.
 *   - Replays open in the same room (4.6), without a chat. From any match you watch you can clip the last 30 seconds (clips.js).
 *
 * Windows + FBNeo only. Everywhere else (and with the switches off) a match opens as it always did.
 */
'use strict';

const path = require('path');
const crypto = (() => { try { return require('crypto'); } catch (e) { return null; } })();

const N_ = (s) => s;                   // marks text translated where it's shown
const LIVE = 25052;                    // ephemeral: forwarded live, never stored (as in lobbies.js)
const MAX_TEXT = 300, SEND_MS = 2000, KEEP_MSGS = 200;
const BEAT = 30000, TTL = 80000;       // say "here" this often; gone if not heard for this long
const CLOSE_MS = 10 * 60000;           // the chat closes this long after the set
const NOPIC_MS = 6000;                 // the game runs but there's no picture to draw: its window goes in instead
const READY_MS = 2000;                 // how long a match waits for the helper before the emulator starts anyway
const WAIT_MS = 90000, OPEN_MS = 60000, SLOW_MS = 20000;
// Checking a signature takes about 35 ms here, so they wait in line, one at a time. In your own set that's one
// every 2 seconds and never a message: those are kept and checked after it.
const CHECK_MS = 200, CHECK_SET_MS = 2000, QUEUE = 200;
const HEX64 = /^[0-9a-f]{64}$/;

let fc = null, store = null, cfg = null, V = null;
const T = (s, v) => (fc && fc.t ? fc.t(s, v) : String(s).replace(/\{(\w+)\}/g, (m, k) => (v && v[k] != null ? v[k] : m)));
const E = (s) => fc.fmt.esc(s);
const mod = (id) => fc.modules.get(id);
const lc = (s) => String(s || '').toLowerCase();
const now = () => Date.now();

/* ==================================================================== pure */

const STREAM = /^fcade:\/\/stream\/([\w-]+)\/([\w-]+)\/(\d+-\d+)(?:\.(\d+))?,(\d+)$/;
const REPLAY = /^https:\/\/replay\.fightcade\.com\/([\w-]+)\/([\w-]+)\/(\d+-\d+)\/?$/i;
const REPLAY_PORT = 7100;              // where Fightcade's replay page sends the emulator (".7" = a replay)
// Fightcade's own spectate link -> { emu, rom, quark, port } or null; a replay's (its page, or where that leads) also has replay: true and the url to open
function parseStream(url) {
    const u = String(url || ''), p = REPLAY.exec(u);
    if (p) return { emu: p[1], rom: p[2], quark: p[3], port: REPLAY_PORT, replay: true, url: `fcade://stream/${p[1]}/${p[2]}/${p[3]}.7,${REPLAY_PORT}` };
    const m = STREAM.exec(u);
    return m ? Object.assign({ emu: m[1], rom: m[2], quark: m[3], port: +m[5] }, m[4] === '7' ? { replay: true, url: u } : {}) : null;
}

const sha = (s) => crypto.createHash('sha256').update(s).digest();
const topicOf = (quark) => sha('fightcord-room-v1|topic|' + quark).toString('hex').slice(0, 40);
const keyOf = (quark) => sha('fightcord-room-v1|key|' + quark);

const LINK = /(?:https?:|www\.|\/\/)\S|\b[a-z0-9-]{2,}\.(?:com|net|org|gg|io|tv|me|co|xyz|ru|link|app|dev|be|ly|site|online|shop|club|info)\b/i;
const hasLink = (t) => LINK.test(String(t || ''));
// one line of plain text: no control or direction characters, no towers of accents
function cleanText(t) {
    return String(t == null ? '' : t).replace(/[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, ' ')
        .replace(/([\u0300-\u036f\u0483-\u0489\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]{2})[\u0300-\u036f\u0483-\u0489\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]+/g, '$1')
        .replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
}
const cleanName = (n) => cleanText(n).slice(0, 40);

// The room's people and messages. o: { me, pk, players(): [names], idOf(name) -> their Fightcord ID or '' }
function Talk(o) {
    const people = new Map(), msgs = [], removed = new Set(), muted = new Set(), rate = new Map();
    let off = false;
    const isPlayer = (n) => !!n && (o.players() || []).some(p => lc(p) === lc(n));
    // may this key use this name? Only a known, different ID says no
    const nameOk = (pk, n) => {
        if (!n) return true;
        if (lc(n) === lc(o.me)) return pk === o.pk;
        const id = o.idOf(n);
        return !id || id === pk;
    };
    // the players' own keys: only a name whose ID is known counts
    const byPlayer = (pk) => (o.players() || []).some(p => (lc(p) === lc(o.me) ? o.pk : o.idOf(p)) === pk);
    return {
        people, msgs,
        // -> 'people' | 'msg' | 'rm' | 'off' | '' (nothing changed)
        apply(pk, b, at) {
            if (!HEX64.test(String(pk || '')) || !b || typeof b.t !== 'string') return '';
            if (b.t === 'off') { if (off || !byPlayer(pk)) return ''; off = true; return 'off'; }
            if (b.t === 'rm') {
                if (!byPlayer(pk) || !HEX64.test(String(b.pk || '')) || removed.has(b.pk) || byPlayer(b.pk)) return '';
                removed.add(b.pk);
                for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i].pk === b.pk) msgs.splice(i, 1);
                return 'rm';
            }
            const n = cleanName(b.n);
            if (!nameOk(pk, n)) return '';
            if (b.t === 'bye') return people.delete(pk) ? 'people' : '';
            if (b.t === 'hi' || b.t === 'h') {
                if (!people.has(pk) && people.size >= 500) return '';
                const had = people.get(pk);
                people.set(pk, { n, at });
                return !had || had.n !== n ? 'people' : '';
            }
            if (b.t === 'm') {
                if (removed.has(pk) || off) return '';
                const x = cleanText(b.x);
                if (!x || !n || hasLink(x)) return '';
                // two seconds apart; the clock of a relay isn't exact, so three in six
                const r = (rate.get(pk) || []).filter(t => at - t < 3 * SEND_MS);
                if (r.length >= 3) return '';
                r.push(at); rate.set(pk, r);
                if (!people.has(pk)) people.set(pk, { n, at });
                msgs.push({ id: pk.slice(0, 8) + at, pk, n, x, at });
                if (msgs.length > KEEP_MSGS) msgs.shift();
                return 'msg';
            }
            return '';
        },
        prune(t) { let k = 0; people.forEach((p, pk) => { if (pk !== o.pk && t - p.at > TTL) { people.delete(pk); k++; } }); return k; },
        // who watches (the players aren't watching): names first, then how many didn't give one
        watching() {
            const names = [];
            let hidden = 0;
            people.forEach((p, pk) => { if (isPlayer(p.n)) return; if (p.n) names.push({ pk, n: p.n, me: pk === o.pk }); else hidden++; });
            names.sort((a, b) => (b.me - a.me) || a.n.localeCompare(b.n));
            return { names, hidden, count: names.length + hidden };
        },
        mute(pk) { muted.add(pk); },
        seen: (hide) => msgs.filter(m => !muted.has(m.pk) && !(hide && hide(m))),
        isPlayer, byPlayer,
        get off() { return off; },
        set off(v) { off = !!v; },
        removed: (pk) => removed.has(pk)
    };
}

// other matches in the same channel -> [{ quark, players, port, rom, channel }]
function liveMatches(users, channel, notQuark, me) {
    const q = new Map();
    Object.keys(users || {}).forEach(n => {
        const p = users[n] && users[n].playing;
        if (!p || !p.quarkId || p.channelId !== channel || p.quarkId === notQuark) return;
        const m = q.get(p.quarkId) || { quark: p.quarkId, players: [], port: p.port, rom: p.gameId, channel };
        if (m.players.length < 2) m.players.push(n);
        q.set(p.quarkId, m);
    });
    return [...q.values()].filter(m => m.players.length === 2 && m.port != null && m.players.indexOf(me) < 0)
        .sort((a, b) => a.players.join().localeCompare(b.players.join()));
}
function playersOf(users, quark) {
    return Object.keys(users || {}).filter(n => users[n] && users[n].playing && users[n].playing.quarkId === quark).slice(0, 2);
}

/* ==================================================================== state */

// R: the room you're in. { mode: 'watch' | 'play', quark, rom, channel, url, players, step, at, stepAt, page, dock, talk, ... }
//   party = the watch party this room is for ('meet': waiting for its host to press Start)
//   step: wait (challenge accepted, no match yet) -> open (emulator starting) -> ready (its window is there) -> live -> over
//   'own' = the game is in its own window; 'fail' = it didn't work, see R.why
let R = null;
let demo = false;
let timers = [];

const dockMod = () => mod('emu-dock');
const can = () => demo || !!(dockMod() && dockMod().supported);
const shortGame = (ch) => String(ch || '').replace(/\s*\([^)]*\)\s*$/, '');
const isFbneo = (emu) => /^fbneo$/i.test(emu || '');
const chanOf = (r) => fc.app.channel(r.channel) || {};
// a game is in the room, or on its way: Esc doesn't throw it out, Leave does
const playing = (r) => !r.halt && ['wait', 'meet', 'open', 'ready', 'live'].indexOf(r.step) >= 0;
const WP = () => mod('watch-party');
const cfgIn = (r) => (r.mode === 'play' ? cfg.own : cfg.watch);
const inSet = (r) => r.mode === 'play' && !r.overAt;
const hiding = () => { const s = mod('streamer'); return !!(s && s.active && s.active()); };

function step(r, s, why) {
    if (r.step === s && r.why === (why || '')) return;
    r.step = s; r.why = why || ''; r.stepAt = now();
    render();
}

/* ----------------------------------------------------------------- the chat */

function relay() { const L = mod('lobbies'); return !demo && L && L.relay ? L.relay() : null; }
function myKey() { const L = mod('lobbies'); return L && L.roomKey ? L.roomKey() : null; }

// Your ID can be looked up, so without your name you're here under a key made up for this room
const showsName = () => cfg.name && !hiding();
function anonKey() {
    if (!crypto || !V) return null;
    const sk = crypto.randomBytes(32);
    return { sk, pk: V.pubkey(sk).toString('hex'), anon: true };
}
function openTalk(r) {
    if (r.talk || !r.quark || r.replay || r.party) return;
    const id = demo ? { sk: null, pk: 'a'.repeat(64) } : r.mode === 'watch' && !showsName() ? anonKey() : myKey();
    const P = mod('presence');
    r.id = id;
    r.talk = Talk({ me: fc.app.me(), get pk() { return r.id ? r.id.pk : ''; }, players: () => r.players, idOf: (n) => { const i = P && P.info ? P.info(n) : null; return (i && i.dk) || ''; } });
    if (demo || !id || !crypto || !V) return;
    r.topic = topicOf(r.quark); r.key = keyOf(r.quark);
    const pool = relay();
    if (!pool) return;
    r.pool = pool;
    r.seen = new Set();
    r.queue = [];
    r.check = setInterval(() => { if (r === R) nextCheck(r); }, 100);
    r.sub = pool.sub(() => [{ kinds: [LIVE], '#t': [r.topic], since: Math.floor(now() / 1000) - 5 }], (ev) => onEvent(r, ev));
    if (r.mode === 'watch') { hello(r, 'hi'); }
    else if (cfg.chat) say(r, { t: 'hi', n: fc.app.me() });
    else say(r, { t: 'off' });
}

function onEvent(r, ev) {
    if (r !== R || !ev || typeof ev.content !== 'string' || ev.content.length > 4000 || ev.kind !== LIVE || r.seen.has(ev.id) || ev.pubkey === r.id.pk) return;
    r.seen.add(ev.id);
    if (r.seen.size > 2000) r.seen = new Set([...r.seen].slice(-500));
    if (!Array.isArray(ev.tags) || !ev.tags.some(x => x && x[0] === 't' && x[1] === r.topic) || Math.abs(ev.created_at * 1000 - now()) > 120000) return;
    const b = V.open([r.key], ev.content);
    if (!b || typeof b.t !== 'string') return;
    // someone already here says so again: nothing new to check
    const had = r.talk.people.get(ev.pubkey);
    if (b.t === 'h' && had && had.n === cleanName(b.n)) { had.at = now(); return; }
    if (r.queue.length < QUEUE && r.queue.filter(q => q.ev.pubkey === ev.pubkey).length < 6) r.queue.push({ ev, b, at: now() });
}
// the next one in line whose turn it is
function nextCheck(r) {
    if (!r.queue || !r.queue.length || now() - (r.checkedAt || 0) < (inSet(r) ? CHECK_SET_MS : CHECK_MS)) return;
    const i = inSet(r) ? r.queue.findIndex(q => q.b.t !== 'm') : 0;
    if (i < 0) return;
    const { ev, b, at } = r.queue.splice(i, 1)[0];
    r.checkedAt = now();
    if (!V.checkEvent(ev)) return;
    const had = r.talk.people.has(ev.pubkey);
    const what = r.talk.apply(ev.pubkey, b, at);
    if (b.t === 'hi' && !had) answer(r);
    if (what === 'msg' && r.page && !r.stick) r.fresh = (r.fresh || 0) + 1;
    if (what) { render(); if (what === 'people') fc.emit('room:watching', { quark: r.quark, count: r.talk.watching().count }); }
}

// someone came in: the others say they're here too, spread out so a full room doesn't answer at once
function answer(r) {
    if (r.answering) return;
    r.answering = true;
    setTimeout(() => {
        r.answering = false;
        if (r !== R) return;
        if (r.mode === 'play' && !cfg.chat) say(r, { t: 'off' });
        else hello(r, 'h');
    }, 300 + Math.random() * Math.min(8000, 400 * (r.talk.people.size + 1)));
}
function say(r, b) {
    if (!r.pool || !r.id || !r.id.sk) return false;
    try { r.pool.pub(V.makeEvent(r.id.sk, LIVE, [['t', r.topic]], V.seal(r.key, b))); return true; } catch (e) { fc.log.warn('room', e.message); return false; }
}
function hello(r, t) {
    // players don't count as watching, and they give their name (it's their match)
    const n = r.id.anon ? '' : fc.app.me();
    r.beatAt = now();
    r.talk.apply(r.id.pk, { t: 'h', n }, now());
    say(r, { t, n });
}
const closed = (r) => !!r.overAt && now() - r.overAt > CLOSE_MS;
// why you can't write right now -> '' or the reason
function noWrite(r) {
    if (r.party) return WP().noWrite(r.party);
    if (!r.talk) return N_('The chat opens with the match');
    if (inSet(r)) return N_('The chat opens after your set');
    if (r.talk.off || (r.mode === 'play' && !cfg.chat)) return N_('The chat is off for this match');
    if (closed(r)) return N_('This chat is closed');
    if (r.id && r.talk.removed(r.id.pk)) return N_('A player removed you from this chat');
    if (!demo && !r.pool) return N_('The chat can’t connect right now');
    return '';
}
function send(text) {
    const r = R;
    if (!r || noWrite(r)) return false;
    if (r.party) { if (!WP().say(r.party, text)) return false; r.stick = true; render(); return true; }
    const em = mod('emoji');
    let x = String(text || '');
    if (em && em.convertShortcodes) { try { x = String(em.convertShortcodes(x) || x); } catch (e) { /* as typed */ } }
    x = cleanText(x);
    if (!x) return false;
    if (hasLink(x)) { fc.ui.toast(T('No links in this chat'), { icon: 'link', kind: 'warning' }); return false; }
    if (now() - (r.sentAt || 0) < SEND_MS) { fc.ui.toast(T('One message every 2 seconds'), { icon: 'clock', ms: 2500 }); return false; }
    r.sentAt = now();
    const n = fc.app.me();
    // writing shows who you are: from here on with your own ID
    if (r.id.anon) { const own = myKey(); if (!own) return false; say(r, { t: 'bye' }); r.talk.people.delete(r.id.pk); r.id = own; hello(r, 'h'); }
    say(r, { t: 'm', n, x });
    r.talk.apply(r.id.pk, { t: 'm', n, x }, now());
    r.stick = true;
    render();
    return true;
}
const hidden = (m) => {
    const u = fc.app.user(m.n)[1], D = mod('dms');
    return !!(u && u.ignored) || !!(D && D.blocked && D.blocked(m.pk));
};

/* ------------------------------------------------------------------ opening */

function leave(o) {
    const r = R;
    if (!r) return;
    R = null;
    if (r.party && !(o && o.party)) WP().left(r.party);
    if (r.talk && r.id) say(r, { t: 'bye' });
    if (r.sub) setTimeout(() => r.sub.close(), 300);
    stopDraw(r); forget(r);
    if (r.dock) { if (o && o.keep) r.dock.release(); else r.dock.close(); r.dock = null; }
    if (r.page) { const p = r.page; r.page = null; p.close(); }
    clearInterval(r.fast); clearInterval(r.check);
}

const canWatch = (url) => { const s = parseStream(url); return !!(s && cfg.watch && can() && isFbneo(s.emu)); };
// Watch, from anywhere in Fightcord: true = the room takes it from here.
// pt (from watch-party.js): { party, wait }: it's for a watch party, and with wait nothing starts yet
function take(url, names, pt) {
    const s = parseStream(url);
    if (!canWatch(url)) return false;
    if (fc.app.inMatch(fc.app.me())) return false;                 // in a set of your own: Fightcade decides
    if (R && R.party && !pt && WP().put(url, names)) return true;    // the host of a watch party: everyone watches it
    if (pt) leave({ party: true });
    if (R && R.mode === 'watch' && R.quark === s.quark && R.page) { R.page.refresh(); return true; }
    const users = fc.app.users();
    const who = s.replay ? replayNames(s.quark, names) : playersOf(users, s.quark);
    const p = !s.replay && who.length ? users[who[0]].playing : null;
    const home = s.replay ? (fc.app.channels ? fc.app.channels() : []).find(c => c && c.gameid === s.rom) : null;
    leave();
    R = { mode: 'watch', party: pt ? pt.party : '', replay: !!s.replay, quark: s.quark, rom: s.rom, channel: (p && p.channelId) || (home && home.id) || (!s.replay && fc.app.activeChannelId()) || '', url: s.url || url, link: url, players: who, step: '', at: now(), stick: true };
    show();
    if (pt && pt.wait) { step(R, 'meet'); return true; }
    step(R, 'open');
    attach(R);
    openTalk(R);
    launch(R);
    return true;
}
// the watch party's countdown is over
function goParty() {
    const r = R;
    if (!r || !r.party || r.step !== 'meet') return;
    r.at = now(); step(r, 'open'); attach(r); launch(r);
}
// this room becomes a watch party's (id), or one of its own again (''): the chat changes, the game goes on
function setParty(id) {
    const r = R;
    if (!r || r.party === id) return;
    if (r.talk && r.id) { say(r, { t: 'bye' }); const s = r.sub; if (s) setTimeout(() => s.close(), 300); }
    clearInterval(r.check);
    r.talk = null; r.sub = null; r.queue = null; r.pool = null;
    r.party = id; r.stick = true; r.fresh = 0; r.holeKey = '';
    if (!id && r.step === 'meet') { leave(); return; }
    openTalk(r);
    render(); place();
}
// a replay's players aren't playing it now: from whoever opened it, or your own sets
function replayNames(quark, names) {
    const l = (names || []).filter(Boolean).slice(0, 2);
    if (l.length === 2) return l;
    const s = fc.history && fc.history.all ? fc.history.all().find(x => x.quark === quark) : null;
    return s && s.opp ? [fc.app.me(), s.opp] : [];
}
// (a match the page draws: the helper first, so the emulator's window is out of sight from the start)
function launch(r) {
    if (!r.url) return;
    if (!r.draw || !r.dock || !r.dock.ready) { fc.app.launch(r.url); return; }
    const d = r.dock;
    Promise.race([d.ready, new Promise(ok => setTimeout(ok, READY_MS))]).then(() => { if (r === R && r.dock === d) fc.app.launch(r.url); });
}

// your own match: from the moment a challenge is accepted
function begin(o) {
    const ch = fc.app.channel(o.channel) || {};
    if (R && R.mode === 'watch') leave();                          // (nothing you watch goes on beside your own set, whatever the switches say)
    if (!can() || (ch.emulator ? !isFbneo(ch.emulator) : !o.rom)) return;
    if (R && R.mode === 'play' && !R.overAt && (!R.quark || !o.quark || R.quark === o.quark)) {
        const r = R;
        if (o.quark && !r.quark) { r.quark = o.quark; r.rom = o.rom || r.rom; if (r.dock) r.dock.quark(o.quark); openTalk(r); if (r.step === 'wait') step(r, 'open'); }
        if (o.opp && r.players.indexOf(o.opp) < 0) { r.players = [fc.app.me(), o.opp]; render(); }
        return;
    }
    if (!cfg.own && !(cfg.chat && o.quark)) return;
    leave();
    R = { mode: 'play', quark: o.quark || '', rom: o.rom || ch.gameid || '', channel: o.channel || '', players: [fc.app.me(), o.opp].filter(Boolean), step: '', at: now(), stick: true };
    if (cfg.own) { show(); attach(R); }
    step(R, !cfg.own ? 'own' : o.quark ? 'open' : 'wait');
    openTalk(R);
}

// the match is over (match:end, or nobody plays it any more)
function over(r, res) {
    if (r.overAt) { if (res) { r.result = res; render(); } return; }
    r.overAt = now();
    r.result = res || null;
    if (r.mode === 'play' && r.talk) {
        const w = r.talk.watching().count;
        if (cfg.chat) hello(r, 'h');
        if (!r.page && w) {
            fc.ui.toast(fc.t.plural(w, '{n} person watched your set', '{n} people watched your set'), { icon: 'eye', ms: 12000,
                actions: r.talk.seen(hidden).length || (r.queue || []).some(q => q.b.t === 'm') ? [{ label: T('Read the chat'), fn: () => { if (R === r) { show(); render(); } } }] : [] });
        }
    }
    if (r.mode === 'play') step(r, 'over'); else render();
}

/* ----------------------------------------------------------- the game's window */

function attach(r) {
    const D = dockMod();
    if (demo || !D) return;
    forget(r);
    r.dock = D.open({ quark: r.quark, mode: r.mode, onState: (s) => { if (r === R) onDock(r, s); } });
    if (!r.dock) { r.why = 'dock'; step(r, 'own', 'dock'); return; }
    r.dock.show(false);
    r.holeKey = ''; r.sized = false;                               // a new helper: it doesn't know the spot yet
    if (r.mode === 'watch' && !r.noDraw) startDraw(r);
    place();
}

// watching: this page draws the game itself. r.draw = { rx, paint, n (pictures so far), at }, null = the emulator's window is in here
function startDraw(r) {
    const D = dockMod(), h = r.page && r.page.body.querySelector('.fcrmHole');
    if (!D.receiver || !D.painter || !r.dock.draw || !h) return;
    const d = { n: 0, at: 0, el: document.createElement('canvas') };
    d.el.className = 'fcrmPic';
    h.appendChild(d.el);
    const lost = (why) => { if (r.draw === d) giveUp(r, why); };
    r.draw = d;
    d.paint = D.painter(d.el, lost);
    if (r.draw !== d) return;
    // (4.6.2) the drawing thread fetches the pictures itself: through this page they'd wait whenever it's busy
    if (d.paint.own && !r.noWs) {
        d.word = require('crypto').randomBytes(16).toString('hex');
        r.dock.draw({ pipe: 'ws-' + d.word, close() {} });
        clipOn(r);
        return;
    }
    // (the pipe's end alone says nothing: the emulator closing ends it too, and onDock hears about that)
    d.rx = D.receiver((b, w, hh, tag) => { d.n++; d.at = now(); d.paint.put(b, w, hh, tag); }, (why) => { if (why === 'stream') lost(why); else setTimeout(() => lost(why), 3000); }, (n) => d.paint.spare(n));
    if (!d.rx) { stopDraw(r); return; }
    r.dock.draw(d.rx);
    clipOn(r);
}
function clipOn(r) { const C = mod('clips'); if (r.dock.clip && C && C.on()) r.dock.clip(true); }
// the helper waits for the drawing thread
function fetchPics(r, port) {
    const d = r.draw;
    if (!d || !d.word) return;
    d.paint.listen(port, d.word, (n) => { if (n > d.n) { d.n = n; d.at = now(); } }, (why) => {
        if (r !== R || r.draw !== d) return;
        if (why === 'ws' && !d.n) viaPage(r, why); else if (why === 'stream') giveUp(r, why); else setTimeout(() => { if (r.draw === d) giveUp(r, why); }, 3000);
    });
}
// that way is closed here (something on this PC is in between): the old one, through the page
function viaPage(r, why) {
    if (r.noWs) return;
    r.noWs = why || 'ws';
    fc.log('room: the drawing thread can\'t fetch the pictures (' + why + '), they come through the page');
    stopDraw(r);
    if (r.dock) { startDraw(r); r.holeKey = ''; place(); }
}

// ---- both players' inputs, next to a replay (4.6.2). The drawing thread draws them; this gives it two canvases and what they need
const PAD_MIN = 104, PAD_MAX = 230;
// how wide a panel can be next to the game: 0 = no room. stretch: the game takes all there is, so it gives up some
function padWidth(w, h, stretch) {
    const side = Math.floor((w - (stretch ? Math.min(w, h * 4 / 3) : h * 4 / 3)) / 2) - 16;
    if (side >= PAD_MIN) return Math.min(PAD_MAX, side);
    return 0;
}
const padsOn = (r) => !!(r.replay && cfg.pad && r.pad && r.draw && r.draw.paint.pads);
function placePads(r, f, b) {
    const box = r.page.body.querySelector('.fcrmStage'), w = r.padW || 0;
    box.classList.toggle('pads', !!w);
    if (!w) return;
    const top = f.y - Math.round(b.top), els = [...box.querySelectorAll('.fcrmPad')];
    els[0].style.left = (f.x - Math.round(b.left) - w - 8) + 'px'; els[1].style.left = (f.x - Math.round(b.left) + f.w + 8) + 'px';
    els.forEach(e => { e.style.top = top + 'px'; e.style.width = w + 'px'; e.style.height = f.h + 'px'; });
    const c = els.map(e => e.querySelector('.fcrmPadC').getBoundingClientRect()), k = window.devicePixelRatio || 1;
    const css = getComputedStyle(box), v = (n, d) => css.getPropertyValue(n).trim() || d;
    const look = { font: v('--fc-font', 'sans-serif'), text: v('--fc-head', '#fff'), l: '#7cc4ff', m: '#ffd35c', h: '#ff7a6b', any: v('--fc-text', '#ddd'), ink: '#16181c' };
    const col = { line: v('--fc-s4', '#444'), well: v('--fc-s1', '#222'), muted: v('--fc-muted', '#999'), on: v('--fc-accent', '#5865f2') };
    const conf = { k, w: Math.round(c[0].width), h: Math.round(c[0].height), n: r.pad.map(p => p.length), col };
    const key = JSON.stringify([conf, look]), d = r.draw;
    if (d.padKey === key || !(conf.w > 0) || !(conf.h > 0)) return;
    d.padKey = key;
    const P = dockMod(), cell = Math.round(30 * k);
    createImageBitmap(P.atlas(r.pad.map(p => p.map(P.padLabel)), cell, look)).then((atlas) => {
        if (r !== R || r.draw !== d || d.padKey !== key) return;
        let own = null;
        if (!d.pads) {
            own = d.pads = [document.createElement('canvas'), document.createElement('canvas')];
            els.forEach((e, i) => { const q = e.querySelector('.fcrmPadC'); q.textContent = ''; q.appendChild(own[i]); });
        }
        d.paint.pads(own, Object.assign({ atlas, cell }, conf));
    }).catch((e) => fc.log.warn('inputs', e && e.message));
}
// what was kept of a match whose emulator closed
function forget(r) { if (r.past) { const d = r.past; r.past = null; d.release(); } }
// the helper that has the last half minute, when there's one to clip
const clipFrom = (r) => { const C = mod('clips'); return !C || !C.on() || r.mode !== 'watch' ? null : r.past || (r.dock && r.dock.save && r.draw && r.draw.n > 60 && r.step === 'live' ? r.dock : null); };
function clip() {
    const r = R, d = r && clipFrom(r);
    if (!d) return false;
    const two = facts(r);
    mod('clips').take({ save: (f) => d.save(f), players: two.map(p => p.n).filter(Boolean), game: shortGame(chanOf(r).name || r.rom), channel: r.channel });
    return true;
}
function stopDraw(r) {
    const d = r.draw;
    if (!d) return;
    r.draw = null;
    if (d.rx) d.rx.close();
    if (d.paint) d.paint.close();
    d.el.remove();
}
// no picture to be had: the emulator's window comes in, as in your own matches
function giveUp(r, why) {
    if (!r.draw) return;
    fc.log('room: no picture to draw (' + why + '), its window goes in');
    r.noDraw = why || 'no';
    stopDraw(r);
    if (r.dock) r.dock.draw(null);
    render(); cover();
}
function onDock(r, s) {
    if (s.past === 0) { if (r.past) { r.past = null; render(); } return; }
    if (s.front) { r.front = s.front; render(); return; }
    if (s.frame != null) { if (r.party) WP().frame(+s.frame || 0); return; }
    if (s.note != null) {                                          // the emulator says something and waits: you can't see that in here
        r.note = cleanText(String(s.note).replace(/\s+/g, ' ')); r.noteAt = now();
        if (r.note) fc.log('room: the emulator says: ' + r.note);
        render(); cover(); return;
    }
    if (s.busy != null) { r.busy = !!s.busy; r.busyAt = now(); return; }
    if (s.port) { fetchPics(r, s.port); return; }
    if (s.pad) { r.pad = s.pad.slice(0, 2).map(p => (p || []).slice(0, 10).map(n => cleanText(n))); r.holeKey = ''; render(); place(); return; }
    if (s.pics != null) { if (!s.pics && s.why === 'ws') viaPage(r, 'ws'); else if (!s.pics && !r.shut) giveUp(r, s.why); return; }
    if (s.st === 'docked') {
        r.away = '';
        if (r.step === 'open' || r.step === 'wait' || r.step === 'fail') step(r, 'ready'); else render();
        cover();
    } else if (s.st === 'away') { r.away = s.why; render(); }
    else if (s.st === 'gone') {
        stopDraw(r);
        r.past = s.past ? r.dock : null;
        r.dock = null; r.away = ''; r.note = ''; r.halt = false;
        if (r.redo) { again(r); return; }
        if (r.step !== 'over') { if (r.mode === 'watch') step(r, 'over', 'gone'); else step(r, r.overAt ? 'over' : 'own', 'gone'); }
    } else if (s.st === 'failed') {
        // (its window can be out of sight then: a new helper gets it back, once)
        const again = !!r.draw && !r.noDraw;
        stopDraw(r); r.dock = null;
        if (again) { r.noDraw = 'failed'; attach(r); if (r.dock) return; }
        step(r, 'own', 'dock');
    }
}
// the picture is up: the emulator is done reading the game, and 3rd Strike's own files say so (else after a few seconds)
function pictureUp(r) {
    if (r.note || r.busy && now() - r.busyAt < 30000) return false;
    const t = now() - Math.max(r.stepAt, r.busyAt || 0, r.noteAt || 0);
    if (r.mode === 'play') return t > 400;
    if (r.draw && !r.draw.n) { if (t > NOPIC_MS) giveUp(r, 'none'); return false; }
    return (t > 900 && !!fc.emu.match(r.quark)) || t > 6000;
}

// where the game goes, and whether something else is on top of that spot
// (4.6.1, Mushn1k: "black bars either side") the chat takes the space the game's 4:3 picture leaves over, up to a
// quarter of the window: total = game + chat side by side -> how wide the chat is
function chatWidth(total, height, win) {
    const least = win <= 1180 ? 280 : 320;
    return Math.max(least, Math.min(Math.round(win * .26), Math.floor(total - height * 4 / 3)));
}
const OVER = '#fcmsOverlay';           // the VS / WIN screens: clicks go through them, so ask for them by name
function place() {
    const r = R;
    if (!r || !r.page) return null;
    const st = r.page.body.querySelector('.fcrmStage');
    if (!st) return null;
    const D = dockMod(), mem = r.page.body.querySelector('.fclbMem');
    let b = st.getBoundingClientRect();
    if (mem) {
        const m = mem.getBoundingClientRect(), win = typeof window !== 'undefined' ? window.innerWidth : 0;
        // (narrow windows put the chat under the game; a room without a chat has none)
        const w = cfg.fill || win <= 860 || !m.width ? '' : chatWidth(b.width + m.width, b.height, win) + 'px';
        if (mem.style.width !== w) { mem.style.width = w; b = st.getBoundingClientRect(); }
    }
    const fits = r.replay ? padWidth(b.width, b.height, cfg.fill) : 0, pad = r.padW = padsOn(r) ? fits : 0, give = pad && cfg.fill ? pad + 16 : 0;
    const f = D && D.fitBox ? D.fitBox({ x: b.left + give, y: b.top, w: b.width - 2 * give, h: b.height }, cfg.fill && b.height > 0 ? (b.width - 2 * give) / b.height : 4 / 3) : null;
    if (!f) return null;
    if (r.padFits !== !!fits) { r.padFits = !!fits; setTimeout(() => { if (r === R) render(); }, 0); }       // (the button for them)
    const key = [f.x, f.y, f.w, f.h, pad].join();
    if (r.holeKey !== key) {
        r.holeKey = key;
        const g = st.querySelector('.fcrmHole');
        g.style.left = (f.x - Math.round(b.left)) + 'px'; g.style.top = (f.y - Math.round(b.top)) + 'px';
        g.style.width = f.w + 'px'; g.style.height = f.h + 'px';
        if (r.draw && r.draw.paint) { const k = window.devicePixelRatio || 1; r.draw.paint.size(Math.round(f.w * k), Math.round(f.h * k)); }
        placePads(r, f, b);
        clearTimeout(r.sizeT);
        // (a window being dragged bigger: the new size once it rests, the emulator redraws for each)
        r.sizeT = setTimeout(() => { if (r === R && r.dock) r.dock.hole(f); }, r.sized ? 180 : 0);
        r.sized = true;
    }
    return f;
}
function cover() {
    const r = R;
    if (!r || !r.page || !r.dock) return;
    const f = place();
    if (r.draw) { r.dock.show(false); r.dock.see(!document.hidden && r.away !== 'min'); return; }        // a part of this page: pop-ups just open over it
    let free = !!f && r.step === 'live' && !r.away && !document.querySelector(OVER);
    if (free) {
        const st = r.page.body.querySelector('.fcrmStage');
        for (const [x, y] of [[.5, .5], [.06, .06], [.94, .06], [.06, .94], [.94, .94], [.5, .06], [.5, .94]]) {
            const el = document.elementFromPoint(f.x + f.w * x, f.y + f.h * y);
            if (!el || !st.contains(el)) { free = false; break; }
        }
    }
    r.dock.show(free);
}

/* ------------------------------------------------------------------ ticking */

function fastTick() {
    const r = R;
    if (!r || !r.page) return;
    if (r.party && WP().fast()) render();
    if (r !== R) return;
    if (r.step === 'ready' && !r.away && pictureUp(r)) { step(r, 'live'); if (r.mode === 'play' && r.front !== 'emu' && r.dock) r.dock.focus(); }
    cover();
}
// the emulator doesn't close when a replay is over, or a match you watched: it stands still on the last picture for good.
// (d.at: the last picture that was new. Not while Fightcade is out of sight: no pictures come in then)
// First the room says so, and a new picture takes that back: a game can stand still for a while (someone pressed Start).
// The emulator is closed only after a minute. A replay that had hardly begun gets the message later, and is never closed
const HALT_MS = 3500, SHORT_MS = 30000, STILL_MS = 60000;
function stoodStill(d, t, seen) {
    if (!seen || t - (d.tick || 0) > 4000) d.at = t;
    d.tick = t;
    return t - d.at;
}
// -> 0: it goes on, 1: say it's over, 2: close the emulator too
const ended = (n, still, replay) => (n > 600 ? still > STILL_MS ? 2 : still > HALT_MS ? 1 : 0 : replay && still > SHORT_MS ? 1 : 0);
function slowTick() {
    const r = R;
    if (!r) return;
    const t = now(), users = fc.app.users();
    if (r.quark && !r.replay) {
        const who = playersOf(users, r.quark);
        if (who.length) { r.on = t; if (who.length > r.players.length) r.players = who; }
        // watching: neither of them plays it any more, for a while (a reconnect looks the same for a moment)
        else if (r.mode === 'watch' && r.on && !r.overAt && t - r.on > 8000) over(r);
    }
    if (r.talk) {
        r.talk.prune(t);
        if (r.talk.people.has(r.id.pk) && !closed(r) && t - (r.beatAt || 0) > BEAT) hello(r, 'h');
    }
    if (r.overAt && closed(r) && r.sub) { r.sub.close(); r.sub = null; }
    if (r.overAt && closed(r) && !r.page) { leave({ keep: true }); return; }
    if (r.draw && r.step === 'live') {
        const still = stoodStill(r.draw, t, !document.hidden && r.away !== 'min' && !r.note && !r.busy);
        const end = r.draw.n && (r.replay || r.overAt) ? ended(r.draw.n, still, r.replay) : 0;
        r.halt = !!end || !!r.shut;
        if (end === 2 && !r.shut && r.dock && r.dock.shut) {
            r.shut = true;                                         // 'gone' comes next, and the same message stays
            fc.log('room: the game stands still, closing the emulator');
            r.dock.shut();
        }
    }
    if (r.step === 'wait' && t - r.stepAt > WAIT_MS) step(r, 'fail', 'start');
    else if (r.step === 'open' && !r.note && t - r.stepAt > OPEN_MS) step(r, 'fail', 'emu');
    else render();
}

/* ================================================================== the page */

function show() {
    const r = R;
    if (!r || r.page) return;
    const page = fc.ui.page('room', {
        title: T(r.replay ? 'Replay' : 'Live match'), icon: r.replay ? 'play' : 'live', bare: true, cls: 'fclbPage',
        onEsc: () => { const i = r.page && r.page.body.querySelector('.fcrmIn'); if (i && document.activeElement === i) { i.blur(); return false; } return !playing(r); },
        onClose: () => {
            if (r.page !== page) return;
            r.page = null;
            clearInterval(r.fast);
            if (r !== R) return;
            // closing the page never ends your own set: the game goes on in its own window
            if (inSet(r) && r.dock) {
                r.dock.release(); r.dock = null; step(r, 'own');
                fc.ui.toast(T('Your match is in its own window now'), { icon: 'pad', ms: 8000, actions: [{ label: T('Bring it back here'), fn: () => backIn(r) }] });
            } else if (!inSet(r)) leave();
        }
    });
    r.page = page;
    page.body.innerHTML = '<div class="fclbWrap fcrm' + (r.replay ? ' alone' : '') + '"><div class="fclbSide" data-l3-dock="1"></div>' +
        '<div class="fclbMain"><div class="fclbBar"><div class="fclbTop"></div><div class="fclbEnd"></div></div>' +
        '<div class="fcrmStage"><div class="fcrmPad"><div class="t"></div><div class="fcrmPadC" role="img"></div></div><div class="fcrmPad"><div class="t"></div><div class="fcrmPadC" role="img"></div></div><div class="fcrmHole"></div><div class="fcrmOn" role="status"></div></div><div class="fcrmInfo"></div></div>' +
        '<div class="fclbMem"><div class="fcrmWho"></div><div class="fcrmChat"><div class="fcrmCh"></div><div class="fcrmLog" role="log"></div><div class="fcrmNew"></div><div class="fcrmFt"></div></div></div></div>';
    page.el.addEventListener('click', onClick);
    page.el.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.getAttribute('role') === 'button') { e.preventDefault(); onClick(e); } });
    page.body.querySelector('.fcrmLog').addEventListener('scroll', (e) => {
        const l = e.target;
        const s = l.scrollTop + l.clientHeight > l.scrollHeight - 40;
        if (s !== r.stick) { r.stick = s; if (s) r.fresh = 0; render(); }
    });
    r.holeKey = ''; r.sized = false;
    clearInterval(r.fast);
    r.fast = setInterval(fastTick, 120);
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('resize'));       // your panel moves to this page's left column
    render();
    place();
}
function backIn(r) {
    if (r !== R || r.overAt) return;
    show();
    r.step = ''; step(r, 'open');
    attach(r);
}

const mark = (n) => { const P = mod('presence'); return P && P.mark ? P.mark(n) : ''; };
function avatar(n, size, st) { return fc.ui.avatar(n, { size, status: st || '' }); }
// what's known about the two: Fightcade's lobby, and the emulator's own files once it runs (score, rank, country)
function facts(r) {
    const m = r.quark ? fc.emu.match(r.quark) : null;
    // A character counts once it's written after this match (or this room) began. They come seconds after the rest, and
    // not at all when you join a set halfway: the files still have an older fight's then
    const from = m ? Math.min(r.at, m.at || r.at) : 0;
    const rk = (u) => (u && u.channelRank && u.channelRank[r.channel]) || 0;
    const of = (n) => {
        const u = n ? fc.app.user(n)[1] : null;
        const f = m && n ? [m.p1, m.p2].find(p => lc(p.name) === lc(n)) : null;
        return { n: n || '', rank: (f && f.rank) || rk(u), cc: (f && f.cc) || (u && u.country && u.country.iso_code) || '', score: f && f.score != null ? f.score : null, char: (f && f.charAt >= from && f.char) || '' };
    };
    // the emulator's order (P1 left), when it says
    const names = m && m.p1.name && m.p2.name ? [m.p1.name, m.p2.name] : [r.players[0] || '', r.players[1] || ''];
    return [of(names[0]), of(names[1])];
}

function sideHtml(r, two) {
    const ch = chanOf(r), art = r.rom ? fc.data.artUrl(r.rom, 'https://web.fightcade.com/') : '';
    const col = fc.data.hashColor(two[0].n || r.rom);
    const row = (p) => p.n ? `<div class="fcrmP">${avatar(p.n, 24)}<span class="nm">${E(p.n)}</span>${mark(p.n)}${p.rank ? fc.ui.tag(p.rank, '', 16) : ''}</div>` : '';
    const live = r.mode === 'watch' && !r.replay && ch.spectators !== false ? liveMatches(fc.app.users(), r.channel, r.quark, fc.app.me()).slice(0, 8) : [];
    return `<div class="fclbHd fcrmHd"><span class="nm">${E(r.mode === 'play' ? T('Your match') : r.replay ? T('Replay') : T('Live match'))}</span></div>` +
        `<div class="fclbGame" style="--lc:${col}${art ? `;--art:url('${E(art)}')` : ''}"><span class="gn fcrmGn">${fc.ui.icon('pad')}<span>${E(shortGame(ch.name || r.channel) || T('No game'))}</span></span></div>` +
        `<div class="fclbCat">${E(T('Players'))}</div>` + two.map(row).join('') +
        (live.length ? `<div class="fclbCat">${E(T('Also live'))}</div>` + live.map(m =>
            `<div class="fclbCh fcrmL" role="button" tabindex="0" data-act="wr-go" data-url="${E(fc.data.watchUrl({ emu: ch.emulator, rom: m.rom, quark: m.quark, port: m.port }))}" title="${E(T('Watch this match'))}">` +
            `${fc.ui.icon('eye')}<span>${E(m.players.join(' ' + T('vs') + ' '))}</span></div>`).join('') : '');
}
function topHtml(r, two) {
    const vs = two[1].n ? `${E(two[0].n)} <i>${E(T('vs'))}</i> ${E(two[1].n)}` : E(two[0].n || T(r.replay ? 'Replay' : 'Live match'));
    return `<span class="ti">${fc.ui.icon(r.replay ? 'play' : 'live')}</span><b class="fcrmT">${vs}</b><span class="sub">${E(statusLine(r))}</span>`;
}
function statusLine(r) {
    if (r.overAt || r.step === 'over' || r.halt) return r.replay ? T('The replay is over') : T('The set is over');
    if (r.step === 'live') return r.mode === 'play' ? T('You’re playing') : r.replay ? T('Replay') : T('Live');
    if (r.step === 'own') return T('In its own window');
    if (r.step === 'meet') return T('Watch party');
    return r.step === 'fail' ? '' : T('Opening…');
}

const LIFT_MS = 420;                 // (= the longest of .fcrmStage.live's transitions)
const STEPS = { watch: [N_('Opening the emulator'), N_('Joining the match')], play: [N_('Starting the match'), N_('Opening the emulator'), N_('Getting the game ready')], replay: [N_('Opening the emulator'), N_('Loading the replay')] };
function stageHtml(r, two) {
    const box = (icon, title, sub, btns) => `<div class="fcrmMsg0">${icon ? fc.ui.icon(icon) : ''}<b>${E(T(title))}</b>${sub ? `<p>${E(T(sub))}</p>` : ''}${btns ? `<div class="b">${btns}</div>` : ''}</div>`;
    const btn = (label, act, kind, icon) => fc.ui.btn(label, { kind: kind == null ? 'sec' : kind, act, icon });
    if (r.away === 'full') return box('screen', N_('The game is in fullscreen'), N_('Leave fullscreen in the emulator and it comes back in here.'));
    if (r.note && r.dock && r.step !== 'over') return `<div class="fcrmMsg0">${fc.ui.icon('warn')}<b>${E(T('The emulator has a message'))}</b>${r.note === '?' ? '' : `<p>${E(r.note)}</p>`}<div class="b">${btn('Answer it', 'wr-note', '')}${btn('Leave', 'wr-leave', 'sec')}</div></div>`;
    if (r.step === 'live' && !r.halt) return '';
    const face = (p) => `<div class="p">${avatar(p.n || '?', 88)}<span class="nm">${E(p.n || '…')}</span>${p.rank ? fc.ui.tag(p.rank, '', 20) : ''}</div>`;
    const both = `<div class="f">${face(two[0])}<span class="v">${E(T('vs'))}</span>${face(two[1])}</div>`;
    if (r.step === 'meet') return WP().stageHtml(r.party, two[0].n && two[1].n ? both : '');
    if (r.step === 'over' || r.halt) {
        const s = r.result, st = s && s.mine != null && s.theirs != null;
        const again = r.mode === 'watch' && !r.overAt, pe = r.party ? WP().endHtml(r.party) : null;
        return `<div class="fcrmMsg0">${st ? `<div class="fcrmSc">${E(s.mine)}<i></i>${E(s.theirs)}</div>` : ''}<b>${E(s && s.result === 'won' ? T('You won the set') : s && s.result === 'lost' ? T('You lost the set') : again ? r.replay ? T('The replay is over') : T('The emulator closed') : T('The set is over'))}</b>` +
            (r.mode === 'play' && !noWrite(r) ? `<p>${E(T('The chat is open for 10 more minutes.'))}</p>` : '') +
            (pe && pe.text ? `<p>${E(pe.text)}</p>` : '') +
            `<div class="b">${pe ? pe.btn : again ? btn('Watch again', 'wr-again', '', 'eye') : ''}${clipFrom(r) ? btn('Clip the last 30 seconds', 'wr-clip', 'sec', 'video') : ''}${btn('Leave', 'wr-leave', 'sec')}</div></div>`;
    }
    if (r.step === 'own') {
        return r.why === 'dock' ? box('warn', N_('The game couldn’t be put in here'), N_('It runs in its own window. The chat works as usual.'))
            : r.why === 'gone' ? box('pad', N_('The emulator closed'), '', btn('Leave', 'wr-leave', 'sec'))
                : box('pad', N_('The game is in its own window'), '', r.overAt ? '' : btn('Bring it back here', 'wr-back', ''));
    }
    if (r.step === 'fail') {
        return r.why === 'start' ? box('warn', N_('The match didn’t start'), N_('The other player may have left, or Fightcade is still trying.'), btn('Leave', 'wr-leave', 'sec'))
            : box('warn', N_('The emulator didn’t open'), r.replay ? N_('Fightcade may not have this replay any more.') : r.mode === 'watch' ? N_('The match may have just ended.') : N_('It may have opened in its own window.'),
                (r.mode === 'watch' ? btn('Try again', 'wr-again', '', 'refresh') : '') + btn('Leave', 'wr-leave', 'sec'));
    }
    // loading: who plays, what's happening, how far along
    const list = STEPS[r.replay ? 'replay' : r.mode], at = r.mode === 'watch' ? (r.step === 'ready' ? 1 : 0) : r.step === 'wait' ? 0 : r.step === 'ready' ? 2 : 1;
    return `<div class="fcrmLoad">${both}` +
        `<div class="bar" style="--p:${Math.round(100 * (at + .4) / list.length)}%"><i></i></div><ol>${list.map((s, i) => `<li class="${i < at ? 'done' : i === at ? 'on' : ''}">${i < at ? fc.ui.icon('check') : '<u></u>'}${E(T(s))}</li>`).join('')}</ol>` +
        `<p>${E(now() - r.at > SLOW_MS ? T('This is taking longer than usual.') : r.mode === 'watch' ? T('This usually takes about 10 seconds.') : '')}</p>` +
        (now() - r.at > SLOW_MS && r.step !== 'wait' ? `<div class="b">${btn('Open it in its own window', 'wr-out', 'sec')}</div>` : '') + '</div>';
}

function infoHtml(r, two) {
    const p = (x, side) => {
        const tx = `<span class="tx"><b><span class="nm">${E(x.n || '…')}</span>${mark(x.n)}</b><small>${x.cc ? fc.ui.flag(x.cc) : ''}${x.rank ? fc.ui.tag(x.rank, '', 16) : ''}${x.char ? `<span>${E(x.char)}</span>` : ''}</small></span>`;
        return `<div class="pl ${side}">${x.n ? avatar(x.n, 40) : ''}${tx}</div>`;
    };
    const s = r.result && r.mode === 'play' && r.result.mine != null ? null : two;
    const score = s && s[0].score != null && s[1].score != null ? `<div class="sc"><b>${s[0].score}</b><i></i><b>${s[1].score}</b></div>` : `<div class="sc vs">${E(T('vs'))}</div>`;
    const play = r.mode === 'play' && r.step === 'live' && r.front && r.front !== 'emu';
    const w = r.talk ? r.talk.watching().count : 0;
    return `<div class="fcrmVs">${p(two[0], 'l')}${score}${p(two[1], 'r')}</div>` +
        '<div class="ac">' + (r.replay || r.party ? '' : `<span class="w" title="${E(T('People watching with Fightcord'))}">${fc.ui.icon('eye')}${E(fc.t.plural(w, '{n} watching', '{n} watching'))}</span>`) +
        (r.step === 'live' && clipFrom(r) ? fc.ui.btn('Clip', { size: 'sm', act: 'wr-clip', icon: 'video', title: 'Make a clip of the last 30 seconds (C)' }) : '') +
        (r.replay && r.pad && r.padFits && r.draw && r.step === 'live' ? fc.ui.btn(cfg.pad ? 'Hide inputs' : 'Show inputs', { kind: 'sec', size: 'sm', act: 'wr-pad', icon: 'pad', title: 'What both players press, next to the game' }) : '') +
        (r.party ? WP().infoHtml(r.party) : r.mode === 'watch' && !r.overAt && !r.halt && r.step !== 'fail' && WP() && WP().canPick() ? fc.ui.btn('Watch with a lobby', { kind: 'sec', size: 'sm', act: 'wr-party', icon: 'users', title: 'Watch this together: your lobby gets a Join button' }) : '') +
        (play ? `<span class="hint">${E(T('Click the game to play'))}</span>` : '') +
        (r.dock && !r.halt && (r.step === 'live' || r.step === 'ready') ? fc.ui.btn('Pop out', { kind: 'sec', size: 'sm', act: 'wr-out', title: 'Play or watch in the emulator’s own window' }) : '') +
        (r.step === 'own' && !r.overAt && (r.why === '' || r.why === 'out') && cfgIn(r) ? fc.ui.btn('Bring it back here', { kind: 'sec', size: 'sm', act: 'wr-back' }) : '') +
        (r.mode === 'watch' ? fc.ui.btn('Leave', { kind: 'sec', size: 'sm', act: 'wr-leave' }) : '') + '</div>';
}

function whoHtml(r) {
    if (r.party) return WP().whoHtml(r.party);
    const w = r.talk ? r.talk.watching() : { names: [], hidden: 0, count: 0 };
    const top = `<div class="fclbMh">${E(T('Watching'))}<em>${w.count}</em></div>`;
    if (inSet(r)) return top;                                           // while you play: only how many
    return top +
        w.names.slice(0, 60).map(p => `<div class="fclbM fcrmV" role="button" tabindex="0" data-act="wr-who" data-pk="${E(p.pk)}" data-n="${E(p.n)}">${avatar(p.n, 24)}<span class="nm">${E(p.n)}</span>${p.me ? `<small>${E(T('You'))}</small>` : ''}</div>`).join('') +
        (w.names.length > 60 ? `<div class="fcrmMore">${E(T('+{n} more', { n: w.names.length - 60 }))}</div>` : '') +
        (w.hidden ? `<div class="fcrmMore">${E(fc.t.plural(w.hidden, '{n} without a name', '{n} without a name'))}</div>` : '') +
        (!w.count ? `<div class="fcrmMore">${E(T('Nobody with Fightcord yet.'))}</div>` : '');
}
function logHtml(r) {
    if (r.party) return WP().logHtml(r.party);
    if (r.mode === 'play' && inSet(r)) {
        return `<div class="fcrmQ">${fc.ui.icon('chat')}<b>${E(T('Play first'))}</b><p>${E(cfg.chat ? T('What people write is here for you after the set.') : T('The chat is off for your matches.'))}</p></div>`;
    }
    const ms = r.talk ? r.talk.seen(hidden) : [];
    if (!ms.length) {
        if (r.talk && r.talk.off) return `<div class="fcrmQ">${fc.ui.icon('chatoff')}<b>${E(T('The players turned the chat off'))}</b></div>`;
        return `<div class="fcrmQ">${fc.ui.icon('chat')}<b>${E(r.overAt && r.mode === 'play' ? T('Nobody wrote anything') : T('No messages yet'))}</b>${r.mode === 'watch' ? `<p>${E(T('Everyone with Fightcord can read this chat, the players too after their set.'))}</p>` : ''}</div>`;
    }
    return ms.map(m => `<div class="fcrmM"><span class="a" role="button" tabindex="0" data-act="wr-who" data-pk="${E(m.pk)}" data-n="${E(m.n)}" style="--c:${fc.data.hashColor(m.n)}">${E(m.n)}</span>` +
        `${r.talk.byPlayer(m.pk) ? `<i class="pt">${E(T('Player'))}</i>` : ''}<span class="x">${E(m.x)}</span></div>`).join('');
}

function render() {
    const r = R;
    if (!r || !r.page) return;
    const b = r.page.body, set = (sel, h) => { const el = b.querySelector(sel); if (el) fc.ui.setHtml(el, h); return el; };
    const two = facts(r);
    const solo = r.replay && !r.party;                                  // a replay on your own has no chat
    if (r.solo !== solo) { r.solo = solo; b.querySelector('.fcrm').classList.toggle('alone', solo); r.holeKey = ''; }
    if (r.party) { const l = WP().last(r.party); if (r.lastMsg != null && l && l !== r.lastMsg && !r.stick) r.fresh = (r.fresh || 0) + 1; r.lastMsg = l; }
    b.querySelector('.fclbMain').style.setProperty('--lc', fc.data.hashColor(two[0].n || r.rom));
    r.page.setTitle(two[1].n ? two[0].n + ' vs ' + two[1].n : T(r.replay ? 'Replay' : 'Live match'));
    set('.fclbSide', sideHtml(r, two));
    set('.fclbTop', topHtml(r, two));
    set('.fclbEnd', `<span class="fclbTopB" role="button" tabindex="0" data-act="wr-close" title="${E(T('Close (Esc)'))}">${fc.ui.icon('close')}</span>`);
    // the game is there: the two players step aside and the loading screen lifts off it. Its words stay until it's gone
    const live = r.step === 'live' && !(r.note && r.dock) && !r.away && !r.halt, st = b.querySelector('.fcrmStage');
    if (live && !r.shown && fc.ui.moves && fc.ui.moves() && b.querySelector('.fcrmLoad')) { r.lift = Date.now() + LIFT_MS; setTimeout(() => { if (r === R) render(); }, LIFT_MS + 30); }
    if (!live || !(r.lift > Date.now())) set('.fcrmOn', stageHtml(r, two));
    if (!live) r.lift = 0;
    r.shown = live;
    st.classList.toggle('live', live);
    set('.fcrmInfo', infoHtml(r, two));
    if (r.padW) b.querySelectorAll('.fcrmPad').forEach((el, i) => {
        fc.ui.setHtml(el.firstChild, `<b>${E(two[i].n || T('Player {n}', { n: i + 1 }))}</b><small>${E(two[i].char)}</small>`);
        const l = T('What {name} presses', { name: two[i].n || T('Player {n}', { n: i + 1 }) });
        if (el.lastChild.getAttribute('aria-label') !== l) el.lastChild.setAttribute('aria-label', l);
    });
    if (fc.ui.land) {
        // a round went to someone: that number lands. And the final score, the first time it shows
        const sc = two.map(p => p.score);
        if (r.sc && live) sc.forEach((n, i) => { if (n != null && r.sc[i] != null && n !== r.sc[i]) fc.ui.land(b.querySelectorAll('.fcrmInfo .sc b')[i]); });
        r.sc = sc;
        const end = r.step === 'over' && !r.ended && b.querySelector('.fcrmSc');
        if (end) { r.ended = true; fc.ui.land(end); }
    }
    set('.fcrmWho', whoHtml(r));
    set('.fcrmCh', r.party ? WP().chatHead(r.party) : `<b>${E(T('Live chat'))}</b><small>${E(T('Public'))}</small>`);
    const log = set('.fcrmLog', logHtml(r));
    if (r.party) WP().fill(log);
    if (r.stick) { log.scrollTop = log.scrollHeight; r.fresh = 0; }
    set('.fcrmNew', !r.stick && r.fresh ? `<span role="button" tabindex="0" data-act="wr-down">${E(fc.t.plural(r.fresh, '{n} new message', '{n} new messages'))}</span>` : '');
    const no = noWrite(r), ft = b.querySelector('.fcrmFt');
    if (ft.__no !== r.party + no) {                                     // (kept between renders: you may be typing)
        ft.__no = r.party + no;
        const ph = r.party ? WP().placeholder(r.party) : T('Say something');
        ft.innerHTML = no ? `<div class="no">${E(T(no))}</div>` : `<div class="fclbBox"><input class="fcrmIn" type="text" maxlength="${MAX_TEXT}" placeholder="${E(ph)}" aria-label="${E(ph)}"></div>`;
        const i = ft.querySelector('.fcrmIn');
        if (i) i.addEventListener('keydown', (e) => { if (e.key !== 'Enter' || e.isComposing) return; e.preventDefault(); e.stopPropagation(); if (send(i.value)) i.value = ''; });
    }
}

function whoMenu(el, pk, n) {
    const r = R, me = r && r.id && pk === r.id.pk;
    if (!r || me) return;
    const items = [{ label: T('Mute for me'), icon: 'ban', fn: () => { r.talk.mute(pk); render(); fc.ui.toast(T('{name} is muted in this room', { name: n }), { icon: 'ban', ms: 4000 }); } }];
    // the two players keep their own room tidy
    if (r.mode === 'play' && !r.talk.isPlayer(n) && r.overAt) {
        items.push('sep', { label: T('Remove from the chat'), icon: 'trash', danger: true, fn: () => { say(r, { t: 'rm', pk }); r.talk.apply(r.id.pk, { t: 'rm', pk }, now()); render(); } });
    }
    fc.ui.menu(el, items, { side: 'left' });
}
function onClick(e) {
    const a = e.target.closest('[data-act]'), r = R;
    // a link in the lobby's chat: a replay opens here (from the host: for everyone), the rest in your browser
    const u = r && r.party && !a && e.target.closest('[data-href]');
    if (u) { const h = u.dataset.href; if (REPLAY.test(h)) fc.app.openReplay(h); else if (/^https?:\/\//.test(h)) { try { require('electron').shell.openExternal(h); } catch (err) { window.open(h, '_blank'); } } return; }
    if (!a || !r) return;
    const act = a.dataset.act;
    if (/^pt-/.test(act)) { WP().click(act, a, ''); return; }
    if (act === 'wr-party') { WP().pick(a, r.link || r.url, facts(r).map(p => p.n)); return; }
    if (act === 'wr-close') { r.page.close(); return; }
    if (act === 'wr-leave') { leave(); return; }
    if (act === 'wr-go') { fc.app.openUri(a.dataset.url); return; }
    if (act === 'wr-who') { whoMenu(a, a.dataset.pk, a.dataset.n); return; }
    if (act === 'wr-down') { r.stick = true; render(); return; }
    if (act === 'wr-note') { if (r.dock && r.dock.note) r.dock.note(); return; }
    if (act === 'wr-clip') { clip(); return; }
    if (act === 'wr-pad') { cfg.pad = !cfg.pad; store.save(); fc.settings.refresh('live-rooms'); r.holeKey = ''; place(); render(); return; }
    if (act === 'wr-back') { backIn(r); return; }
    if (act === 'wr-out') { r.halt = r.shut = r.redo = false; stopDraw(r); if (r.dock) { r.dock.release(true); r.dock = null; } step(r, 'own'); return; }
    if (act === 'wr-again') {
        if (!r.halt || !r.dock || !r.dock.shut) { again(r); return; }
        // the old emulator still stands there: that one closes first, or the new helper takes it for the new one
        r.dock.shut();
        r.shut = true; r.redo = true; r.halt = false; r.at = now(); stopDraw(r); step(r, 'open');
        setTimeout(() => { if (r === R && r.redo) again(r); }, 6000);
    }
}
function again(r) {
    stopDraw(r);
    if (r.dock) { r.dock.release(); r.dock = null; }
    r.at = now(); r.step = ''; r.note = ''; r.shut = r.halt = r.redo = false; step(r, 'open'); attach(r); launch(r);
}

const CSS = `
#fcPage-room .fc-page-b { padding: 0; overflow: hidden; display: flex; }
.fcrm .fcrmHd { cursor: default; }
.fcrm .fcrmHd:hover { background: none; }
.fcrm .fclbGame .fcrmGn { left: 10px; bottom: 10px; }
.fcrmP { flex: none; display: flex; align-items: center; height: 34px; margin: 0 8px; padding: 0 8px; color: var(--fc-text); font: 500 var(--fc-fs-md)/1 var(--fc-font); }
.fcrmP .fc-avatar { margin-right: 8px; }
.fcrmP .nm { flex: 1; min-width: 0; line-height: 1.3; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.fcrmP .fc-tag { margin-left: 6px; }
.fcrm .fcrmL { font-size: var(--fc-fs-ui); }
.fcrm .fcrmL span { line-height: 1.3; }
.fcrmT { flex: none; max-width: 60%; color: var(--fc-head); font: 600 var(--fc-fs-lg)/1.3 var(--fc-font); overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.fcrmT i { font-style: normal; font-weight: 500; color: var(--fc-muted); }
.fcrm .fclbSide, .fcrm .fclbMem { flex-shrink: 0; }
.fcrm .fclbMain { overflow: hidden; }
.fcrm.alone .fclbMem { display: none; }

/* the game: a gap the emulator's window lies over; until then, the loading screen */
.fcrmStage { position: relative; flex: 1; min-height: 0; overflow: hidden; background: var(--fc-s0, #000); }
.fcrmHole { position: absolute; background: #000; }
.fcrmPic { display: block; width: 100%; height: 100%; }
/* what both players press, on the sides of a replay */
.fcrmPad { position: absolute; display: none; flex-direction: column; box-sizing: border-box; padding: 12px 6px 0; }
.fcrmStage.pads .fcrmPad { display: flex; }
.fcrmPad .t { flex: none; margin-bottom: 12px; }
.fcrmPad .t b { display: block; color: var(--fc-head); font: 600 var(--fc-fs-chat)/1.3 var(--fc-font); overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.fcrmPad .t small { display: block; min-height: 17px; color: var(--fc-muted); font: var(--fc-fs-ui)/1.3 var(--fc-font); overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.fcrmPadC { position: relative; flex: 1; min-height: 0; overflow: hidden; }
.fcrmPadC canvas { position: absolute; left: 0; top: 0; width: 100%; height: 100%; }
.fcrmOn { position: absolute; left: 0; top: 0; right: 0; bottom: 0; display: flex; align-items: center; justify-content: center; padding: 16px; background: var(--fc-s1); }
/* Ann and Ben part, left and right like on the VS screen, the rest just goes, and the game is there. Coming back it only fades in */
.fcrmOn { transition: opacity var(--fc-med) ease, visibility 0s; }
.fcrmStage.live .fcrmOn { opacity: 0; visibility: hidden; pointer-events: none; transition: opacity .3s ease .1s, visibility 0s linear .42s; }
.fcrmStage.live .fcrmLoad .bar, .fcrmStage.live .fcrmLoad ol, .fcrmStage.live .fcrmLoad > p, .fcrmStage.live .fcrmLoad .v { opacity: 0; transition: opacity var(--fc-fast) ease; }
.fcrmStage.live .fcrmLoad .p { transition: transform .4s var(--fc-ease-io); }
.fcrmStage.live .fcrmLoad .p:first-child { transform: translateX(calc(-120px * var(--fc-move, 1))); }
.fcrmStage.live .fcrmLoad .p:last-child { transform: translateX(calc(120px * var(--fc-move, 1))); }
.fcrmOn p { margin: 0; min-height: 20px; color: var(--fc-muted); font: var(--fc-fs-md)/20px var(--fc-font); text-align: center; }
.fcrmOn .b { display: flex; justify-content: center; margin-top: 16px; }
.fcrmOn .b .fc-btn + .fc-btn { margin-left: 8px; }
.fcrmMsg0 { display: flex; flex-direction: column; align-items: center; max-width: 440px; text-align: center; }
.fcrmMsg0 > .fc-ic { width: 32px; height: 32px; margin-bottom: 12px; color: var(--fc-muted); }
.fcrmMsg0 > b { margin-bottom: 6px; color: var(--fc-head); font: 600 var(--fc-fs-xl)/1.25 var(--fc-font); }
.fcrmSc { display: flex; align-items: center; margin-bottom: 8px; color: var(--fc-head); font: 400 72px/1 'FC Display', var(--fc-font); font-variant-numeric: tabular-nums; }
.fcrmSc i { width: 18px; height: 6px; margin: 0 18px; background: var(--fc-muted); }
.fcrmLoad { width: 100%; max-width: 460px; }
.fcrmLoad .f { display: flex; align-items: flex-start; justify-content: center; margin-bottom: 28px; }
.fcrmLoad .p { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; align-items: center; }
.fcrmLoad .p .nm { max-width: 100%; margin: 12px 0 8px; color: var(--fc-head); font: 600 var(--fc-fs-lg)/1.3 var(--fc-font); overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.fcrmLoad .v { flex: none; margin: 0 20px; color: var(--fc-muted); font: 400 32px/88px 'FC Display', var(--fc-font); }
.fcrmLoad .bar { height: 4px; margin-bottom: 20px; border-radius: 2px; background: var(--fc-s4); overflow: hidden; }
.fcrmLoad .bar i { display: block; width: 34%; height: 100%; border-radius: 2px; background: var(--fc-accent); animation: fcrmBar 1.5s cubic-bezier(.45,0,.55,1) infinite alternate; }
@keyframes fcrmBar { from { transform: translateX(-10%); } to { transform: translateX(204%); } }
.fcrmLoad ol { list-style: none; margin: 0 auto 12px; padding: 0; width: -webkit-max-content; max-width: 100%; }
.fcrmLoad li { display: flex; align-items: center; height: 28px; color: var(--fc-muted); font: 500 var(--fc-fs-chat)/1.2 var(--fc-font); }
.fcrmLoad li .fc-ic, .fcrmLoad li u { flex: none; width: 18px; height: 18px; margin-right: 10px; box-sizing: border-box; color: var(--fc-success); text-decoration: none; }
.fcrmLoad li u::before { content: ''; display: block; width: 8px; height: 8px; margin: 5px; border-radius: 50%; background: var(--fc-s4); }
.fcrmLoad li.on { color: var(--fc-head); }
.fcrmLoad li.on u::before { background: var(--fc-accent); }
/* Animations off: a bar that stands still and shows how far it is */
html.fc-still .fcrmLoad .bar i { animation: none; width: var(--p); }

/* who plays, under the game */
.fcrmInfo { flex: none; display: flex; align-items: center; min-height: 72px; padding: 8px 16px; box-sizing: border-box; border-top: 1px solid var(--fc-divider); }
.fcrmVs { flex: 1; min-width: 0; display: flex; align-items: center; }
.fcrmInfo .pl { min-width: 0; display: flex; align-items: center; }
.fcrmInfo .pl .fc-avatar { flex: none; margin-right: 10px; }
.fcrmInfo .tx { min-width: 0; }
.fcrmInfo .tx b { display: flex; align-items: center; color: var(--fc-head); font: 600 var(--fc-fs-chat)/1.3 var(--fc-font); }
.fcrmInfo .tx b .nm { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.fcrmInfo .tx small { display: flex; align-items: center; min-height: 18px; color: var(--fc-muted); font: var(--fc-fs-ui)/1.3 var(--fc-font); white-space: nowrap; }
.fcrmInfo .tx small > * { margin-right: 6px; }
.fcrmInfo .sc { flex: none; display: flex; align-items: center; margin: 0 24px; color: var(--fc-head); font: 400 34px/1 'FC Display', var(--fc-font); font-variant-numeric: tabular-nums; }
.fcrmInfo .sc b { display: inline-block; font-weight: 400; }
.fcrmInfo .sc i { width: 10px; height: 4px; margin: 0 10px; background: var(--fc-muted); }
.fcrmInfo .sc.vs { color: var(--fc-muted); font-size: 22px; }
.fcrmInfo .ac { flex: none; display: flex; align-items: center; margin-left: 16px; }
.fcrmInfo .ac > * { margin-left: 10px; }
.fcrmInfo .w { display: flex; align-items: center; color: var(--fc-muted); font: 500 var(--fc-fs-md)/1 var(--fc-font); white-space: nowrap; }
.fcrmInfo .w .fc-ic { width: 18px; height: 18px; margin-right: 6px; }
.fcrmInfo .hint { color: var(--fc-warning); font: 600 var(--fc-fs-md)/1 var(--fc-font); white-space: nowrap; }

/* watching + the chat */
.fcrm .fclbMem { width: 320px; padding: 0; display: flex; flex-direction: column; overflow: hidden; }
.fcrmWho { flex: none; max-height: 30%; padding: 0 8px 8px; overflow: auto; }
.fcrmWho .fclbMh { display: flex; align-items: center; justify-content: space-between; }
.fcrmWho .fclbMh em { font-style: normal; font-variant-numeric: tabular-nums; }
.fcrmWho .fcrmV { padding: 4px 8px; }
.fcrmV .fc-avatar { margin-right: 10px; }
.fcrmV .nm { flex: 1; min-width: 0; color: var(--fc-text); font: 500 var(--fc-fs-md)/1.3 var(--fc-font); overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.fcrmV small, .fcrmMore { color: var(--fc-muted); font: var(--fc-fs-ui)/1.4 var(--fc-font); }
.fcrmMore { padding: 4px 8px; }
.fcrmChat { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; border-top: 1px solid var(--fc-divider); }
.fcrmCh { flex: none; display: flex; align-items: baseline; justify-content: space-between; padding: 12px 16px 8px; }
html.l4 .fcrmCh b { position: relative; padding-left: 9px; }
html.l4 .fcrmCh b::before { content: ''; position: absolute; left: 0; top: 3px; height: 14px; width: 3px; background: var(--fc-accent); transform: skewX(-12deg); }
.fcrmCh b { color: var(--fc-head); font: 600 var(--fc-fs-chat)/1.3 var(--fc-font); }
.fcrmCh small { color: var(--fc-muted); font: var(--fc-fs-ui)/1.3 var(--fc-font); }
.fcrmLog { flex: 1; min-height: 0; overflow-y: auto; padding: 0 16px 8px; }
.fcrmM { padding: 3px 0; color: var(--fc-text); font: var(--fc-fs-md)/1.45 var(--fc-font); word-wrap: break-word; overflow-wrap: anywhere; }
.fcrmM .a { margin-right: 6px; color: var(--c); font-weight: 600; cursor: pointer; }
.fcrmM .a:hover { text-decoration: underline; }
.fcrmM .pt { margin-right: 6px; padding: 0 5px; border-radius: 3px; background: var(--fc-accent); color: var(--fc-on-accent, #fff); font: 600 var(--fc-fs-xs)/16px var(--fc-font); display: inline-block; vertical-align: 1px; }
.fcrmQ { display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; text-align: center; }
.fcrmQ .fc-ic { width: 26px; height: 26px; margin-bottom: 10px; color: var(--fc-muted); }
.fcrmQ b { color: var(--fc-head); font: 600 var(--fc-fs-chat)/1.3 var(--fc-font); }
.fcrmQ p { margin: 6px 0 0; max-width: 240px; color: var(--fc-muted); font: var(--fc-fs-md)/1.45 var(--fc-font); }
.fcrmNew { position: absolute; left: 0; right: 0; bottom: 68px; display: flex; justify-content: center; pointer-events: none; }
.fcrmNew span { padding: 7px 12px; border-radius: 14px; background: var(--fc-accent); color: var(--fc-on-accent, #fff); font: 600 var(--fc-fs-ui)/1 var(--fc-font); cursor: pointer; pointer-events: auto; }
.fcrmFt { flex: none; padding: 0 12px 12px; }
.fcrmFt .fclbBox { padding: 0 12px; }
.fcrmIn { flex: 1; min-width: 0; height: 42px; padding: 0; border: 0; outline: 0; background: transparent; color: var(--fc-text); font: var(--fc-fs-md)/1.4 var(--fc-font); }
.fcrmIn::placeholder { color: var(--fc-muted); }
.fcrmFt .fclbBox:focus-within { box-shadow: 0 0 0 2px var(--fc-accent); }
.fcrmFt .no { padding: 12px; border-radius: var(--fc-r2); background: var(--fc-s4); color: var(--fc-muted); font: var(--fc-fs-md)/1.35 var(--fc-font); text-align: center; }
.fcrm [role="button"]:focus-visible, .fcrm .fc-btn:focus-visible { outline: 2px solid var(--fc-accent); outline-offset: 1px; }

/* less room: first the left column goes, then the chat moves under the game */
@media (max-width: 1180px) { .fcrm .fclbSide { display: none; } .fcrm .fclbMem { width: 280px; } }
@media (max-width: 860px) { .fcrm { flex-direction: column; } .fcrm .fclbMain { flex: 1 1 60%; } .fcrm .fclbMem { width: auto; flex: 1 1 40%; min-height: 0; border-left: 0; border-top: 1px solid var(--fc-divider); } .fcrmWho { display: none; } }
/* (room for the names first: who's watching is in the right column too, and the button keeps its icon and its hint) */
@media (max-width: 1600px) { .fcrmInfo .ac [data-act="wr-party"] { font-size: 0; } .fcrmInfo .ac [data-act="wr-party"] .fc-ic { margin: 0; } }
@media (max-width: 1500px) { .fcrmInfo .w { display: none; } }
@media (max-width: 1400px) { .fcrmInfo .sc { margin: 0 14px; } .fcrmInfo .tx small > span:not(.fc-tag) { display: none; } }
`;

/* ------------------------------------------------------------------ module */

// Fightcade's own Spectate (its match list, its right-click menu) opens the room too
const patched = new Set();
function patchNative() {
    document.querySelectorAll('.usersListWrapper').forEach(el => {
        let vm = el.__vue__;
        for (let i = 0; vm && i < 4 && typeof vm.spectateMatch !== 'function'; i++) vm = vm.$parent;
        if (!vm || typeof vm.spectateMatch !== 'function' || patched.has(vm)) return;
        const was = vm.spectateMatch;
        patched.add(vm);
        vm.spectateMatch = function (u) {
            try {
                const c = vm.channel, p = u && u.playing;
                if (c && c.spectators && p && take(fc.data.watchUrl({ emu: c.emulator, rom: p.gameId, quark: p.quarkId, port: p.port }))) return undefined;
            } catch (e) { fc.log.warn('spectate', e.message); }
            return was.apply(this, arguments);
        };
        vm.spectateMatch.__fcWas = was;
    });
}
function unpatchNative() { patched.forEach(vm => { if (vm.spectateMatch && vm.spectateMatch.__fcWas) vm.spectateMatch = vm.spectateMatch.__fcWas; }); patched.clear(); }

// a link to a replay, wherever it stands (a chat, Fightcade's own lists)
function onLink(e) {
    const a = e.button || e.ctrlKey || e.shiftKey || !e.target || !e.target.closest ? null : e.target.closest('a[href^="https://replay.fightcade.com/"]');
    try { if (a && take(a.href)) { e.preventDefault(); e.stopPropagation(); } } catch (err) { fc.log.warn('replay link', err.message); }
}
// C: clip it. Not while you type, and not behind a pop-up
function onKey(e) {
    if (!R || !R.page || e.repeat || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || String(e.key).toLowerCase() !== 'c') return;
    const t = e.target, tag = String((t && t.tagName) || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable) || document.querySelector('.fc-mask')) return;
    if (clip()) { e.preventDefault(); e.stopPropagation(); }
}

let bootAt = Date.now();
function start(f) {
    fc = f;
    store = fc.config('live-rooms', { own: true, watch: true, chat: true, name: true, fill: false, pad: true });
    cfg = store.data;
    try { V = require(path.join(__dirname, 'voice.js')); } catch (e) { V = null; }
    fc.ui.style('fcrmStyle', CSS);
    fc.on('match:accepted', (m) => { if (m && m.opp) begin({ opp: m.opp, channel: m.channel }); });
    // (a set that was already on when Fightcord started stays in its own window)
    fc.on('match:start', (m) => { if (m && m.quark && (R || now() - bootAt > 15000)) begin(m); });
    fc.on('match:end', (m) => { if (R && R.mode === 'play' && m && m.quark === R.quark) over(R, m); });
    fc.watch(patchNative, { selector: '.usersListWrapper' });
    timers.push(setInterval(slowTick, 1000));
    fc.on('clips:on', (on) => { if (R && R.dock && R.dock.clip && R.draw) R.dock.clip(!!on); });
    if (document.addEventListener) {
        document.addEventListener('click', onLink, true);
        document.addEventListener('keydown', onKey, true);
        fc.own(() => { document.removeEventListener('click', onLink, true); document.removeEventListener('keydown', onKey, true); });
    }
    fc.own(() => { timers.forEach(clearInterval); timers = []; leave(); unpatchNative(); fc.ui.style('fcrmStyle', null); });

    const ok = can() || (typeof process !== 'undefined' && process.platform === 'win32');
    fc.settings.block({
        id: 'live-rooms', section: 'match', title: 'Live rooms', hint: 'Matches open inside Fightcord, with a chat for everyone watching',
        store, order: 12,
        fields: ok ? [
            { key: 'watch', type: 'switch', label: 'Watch matches and replays inside Fightcord', hint: 'FBNeo games. Off: the emulator opens in its own window' },
            { key: 'own', type: 'switch', label: 'Play your matches inside Fightcord', hint: 'A room opens when a challenge is accepted. Off: the emulator opens in its own window' },
            { key: 'fill', type: 'switch', label: 'Stretch the game to fill the room', hint: 'No black bars, but wider than the original 4:3 picture. Off: the chat gets the space next to the game' },
            { key: 'pad', type: 'switch', label: 'Show both players’ inputs in replays', hint: 'Next to the game, with how many frames each was held' },
            { key: 'chat', type: 'switch', label: 'Let people chat about my matches', hint: 'You see it after the set. People can still watch through Fightcade when this is off' },
            { key: 'name', type: 'switch', label: 'Show my name when I watch', hint: 'Writing in the chat always shows it' }
        ] : [{ type: 'note', label: 'Live rooms need Windows, so matches open in the emulator’s own window here.' }]
    });
    return api;
}

const api = {
    take: (url, names) => take(url, names),
    // 4.7, for watch-party.js
    parseStream, cleanText, canWatch,
    openParty: (o) => take(o.url, o.names, { party: o.party, wait: o.wait }),
    goParty, joinParty: (id) => setParty(id), dropParty: () => setParty(''), leaveAll: () => leave(),
    showParty: () => { if (!R) return; if (!R.page) show(); const L = mod('lobbies'); if (L && L.closePage) L.closePage(); render(); },
    shown: () => !!(R && R.page), refresh: () => render(),
    state: () => (R ? { step: R.step, halt: !!R.halt, over: !!R.overAt, party: R.party || '' } : null),
    room: () => (R ? { mode: R.mode, quark: R.quark, step: R.step, shown: !!R.page } : null),
    watching: () => (R && R.talk ? R.talk.watching().count : 0),
    leave: () => leave({ keep: true }),
    diag: () => ['Live rooms: watch ' + (cfg.watch ? 'on' : 'off') + ', own ' + (cfg.own ? 'on' : 'off') + (R ? ', now ' + R.mode + ' / ' + R.step + (R.why ? ' (' + R.why + ')' : '') + (R.mode === 'watch' ? R.draw ? ', drawn here (' + R.draw.n + ' pictures' + (R.noWs ? ' through the page' : '') + ', ' + JSON.stringify(R.draw.paint.stats()) + ')' : ', in its window' + (R.noDraw ? ' (' + R.noDraw + ')' : '') : '') : '')],
    // for the tests and the dev harness: a room with made-up people and no emulator
    _demo(o) {
        demo = true;
        leave();
        R = Object.assign({ mode: 'watch', quark: '1790000000001-1', rom: '', channel: fc.app.activeChannelId(), players: [], step: 'open', why: '', at: now(), stepAt: now(), stick: true }, o);
        openTalk(R);
        if (R.talk) (o.people || []).forEach((n, i) => R.talk.apply(String(i + 1).padStart(64, '0'), { t: 'h', n }, now()));
        if (R.talk) (o.msgs || []).forEach(([n, x], i) => R.talk.apply(String((o.people || []).indexOf(n) + 1).padStart(64, '0'), { t: 'm', n, x }, now() - 600000 + i * 5000));
        if (R.talk && (R.mode === 'watch' || R.overAt)) hello(R, 'h');
        show();
        return R;
    },
    _state: () => R,
    _chatWidth: chatWidth, _padWidth: padWidth, _onDock: (s) => { if (R) onDock(R, s); }, _still: stoodStill, _ended: ended,
    _booted: () => { bootAt = 0; },
    _send: (t) => send(t),
    _render: () => render()
};

module.exports = { id: 'watch-room', name: 'Live rooms', needs: ['lobbies', 'emu-dock'], start, parseStream, topicOf, keyOf, hasLink, cleanText, Talk, liveMatches, playersOf, LIVE };
Object.keys(api).forEach(k => { if (!(k in module.exports)) Object.defineProperty(module.exports, k, Object.getOwnPropertyDescriptor(api, k)); });
