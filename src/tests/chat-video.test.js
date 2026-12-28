// node --test tests/      videos in the chat with HDR on (4.7): the file is fetched on play and shown the way clips.js does
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const X = require('../chat-extras.js'), C = require('../clips.js');

// the piece of an MP4 that says how it's packed: High (100) for the graphics card, 110 for the way around it
const mp4 = (profile) => Buffer.concat([Buffer.alloc(60), Buffer.from('avcC'), Buffer.from([1, profile, 0, 31, 255, 225, 0, 9, 0x67, profile, 0, 31]), Buffer.alloc(40)]);
const tick = () => new Promise(r => setTimeout(r, 15));

test('fetched once, shown the other way, played on; anything odd plays from its link; old ones are let go, never a playing one', async () => {
    const was = { fetch: global.fetch, on: URL.createObjectURL, off: URL.revokeObjectURL }, gets = [], freed = [], blobs = [];
    let answer = null, n = 0;
    global.fetch = (u) => { gets.push(u); return answer ? answer(u) : Promise.reject(new Error('cors')); };
    URL.createObjectURL = (b) => { blobs.push(b); return 'blob:' + (++n); }; URL.revokeObjectURL = (u) => freed.push(u);
    const file = (b, size) => () => Promise.resolve({ ok: true, headers: { get: () => String(size || b.length) }, arrayBuffer: () => Promise.resolve(new Uint8Array(b).buffer) });
    const video = (src) => { const v = { src, dataset: {}, paused: true, isConnected: true, currentTime: 0, plays: 0, h: null, getAttribute: () => v.src, addEventListener: (e, f) => { v.h = f; }, pause() { v.paused = true; }, play() { v.plays++; v.paused = false; const h = v.h; v.h = null; if (h) h(); return Promise.resolve(); } }; return v; };
    try {
        X._fc({ modules: { get: (id) => (id === 'clips' ? C : null) } });
        const go = async (u) => { const v = video(u); X._video(v); if (v.h) await v.play(); await tick(); return v; };
        answer = file(mp4(100));
        const a = await go('https://files.example/a.mp4');
        assert.equal(a.src, 'blob:1'); assert.equal(a.paused, false); assert.equal(gets.length, 1);
        assert.equal(Buffer.from(await blobs[0].arrayBuffer())[65], 110);
        a.paused = true; await a.play(); await tick(); assert.equal(gets.length, 1, 'only the first time');
        // nothing to change, too big, not reachable, not an mp4: its own link
        answer = file(mp4(77)); let v = await go('https://files.example/b.mp4'); assert.deepEqual([v.src, v.paused], ['https://files.example/b.mp4', false]);
        answer = file(mp4(100), 50e6); v = await go('https://files.example/c.mp4'); assert.deepEqual([v.src, v.paused], ['https://files.example/c.mp4', false]);
        answer = null; v = await go('https://files.example/d.mp4?x=1'); assert.deepEqual([v.src, v.paused], ['https://files.example/d.mp4?x=1', false]);
        const k = gets.length; v = await go('https://files.example/e.webm'); assert.equal(gets.length, k);
        // three stay in memory; the one that's still playing is not the one to go
        answer = file(mp4(100));
        const b = await go('https://files.example/2.mp4'); b.paused = true; await go('https://files.example/3.mp4'); await go('https://files.example/4.mp4');
        assert.deepEqual(freed, ['blob:2']); assert.equal(b.src, 'https://files.example/2.mp4'); assert.equal(a.src, 'blob:1');
        await b.play(); await tick(); assert.match(b.src, /^blob:/, 'and it works again');
    } finally { global.fetch = was.fetch; URL.createObjectURL = was.on; URL.revokeObjectURL = was.off; }
});
