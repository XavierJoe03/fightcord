// the mic test you can hear (4.4): records through the gate, plays back, and leaves no mic on
module.exports = async ({ open, out, sleep }) => {
  const A = await open('Alice');
  const click = (act) => A(`const b = document.createElement('b'); b.dataset.act = ${JSON.stringify(act)}; document.body.appendChild(b); b.click(); b.remove();`);
  await A(`document.body.insertAdjacentHTML('beforeend', '<div class="fcvMeter"><u></u></div>');
    window.played = []; const P = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { const el = this; const r = P.call(this); if (/^blob:/.test(this.src)) { const o = { at: Date.now() }; played.push(o); this.addEventListener('ended', () => { o.ended = Date.now() - o.at; o.length = el.currentTime; }); } return r; };
    window.urls = 0; const c = URL.createObjectURL.bind(URL); URL.createObjectURL = (b) => { urls++; window.blob = b; return c(b); };`);
  await click('voice-test'); await sleep(600);
  await click('voice-hear'); await click('voice-hear'); await sleep(4600);
  out({ playing: await A('return { played, urls, size: blob && blob.size, type: blob && blob.type, live: liveMics() }') });
  await sleep(4600); out({ over: await A('return { played }') });
  // how loud each tenth of a second of the recording is: bursts of talk, silence where the gate was shut
  out({ sound: await A(`const c = new OfflineAudioContext(1, 48000 * 4, 48000); const b = await c.decodeAudioData(await blob.arrayBuffer()); const d = b.getChannelData(0), n = b.sampleRate / 10; let s = ''; for (let i = 0; i + n < d.length; i += n) { let p = 0; for (let j = 0; j < n; j++) p = Math.max(p, Math.abs(d[i + j | 0])); s += p > .03 ? '#' : p > .001 ? '-' : '.'; } return s;`) });
  await A('vcfg.gate = 5'); await click('voice-hear'); await sleep(4500);
  out({ gateTooHigh: await A('return { played: played.length }') });
  await A('vcfg.gate = .08'); await click('voice-hear'); await sleep(1000); await click('voice-test'); await sleep(300);
  out({ stopped: await A('return { live: liveMics(), played: played.length, toasts: toasts.map(t => t.t) }') });
};
