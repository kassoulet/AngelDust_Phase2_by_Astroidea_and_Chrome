// fftest.mjs's checks of the music against the pictures: the samples the player's worklet really puts out
// are recorded in the page with the audio clock's time, found again in an uninterrupted rendering of the
// module (nodemusic.mjs), and compared with the picture clock at every refresh of the same stretch.
// Not the module's own reported position.
import fs from 'fs';
import { wholeSong, timeOf } from './nodemusic.mjs';

const OFFSET = JSON.parse(fs.readFileSync(new URL('../data/music.json', import.meta.url), 'utf8')).offset;
export const NEAR = 8;           // ms, on average over a stretch; a single reading of the audio clock can be 21 ms old
const JUMPS = [5330, 12100, 23000, 33700, 50000, 58200, 70000, 85000, 100100, 112000, 130000, 150200, 170000,
  215500, 240000, 260000];

// before the page's own code: every AudioWorkletNode is also connected to a recorder
export const RECORD_HOOK = `() => { const Real = window.AudioWorkletNode; if (!Real) return;
  const code = 'registerProcessor("recorder", class extends AudioWorkletProcessor { constructor() { super();'
    + ' this.port.onmessage = (m) => { this.want = m.data; this.got = []; }; }'
    + ' process(i) { if (this.got) { if (!this.got.length) this.from = currentTime;'
    + ' const a = i[0][0], b = i[0][1] || a; this.got.push(...(a ? a.map((x, j) => x + b[j]) : new Float32Array(128)));'
    + ' if (this.got.length >= this.want) { this.port.postMessage({ from: this.from, got: this.got }); this.got = null; } }'
    + ' return true; } })';
  window.AudioWorkletNode = class extends Real { constructor(ac, name, o) { super(ac, name, o);
    if (name === 'recorder') return;
    ac.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))).then(() => {
      const r = new Real(ac, 'recorder', { numberOfOutputs: 0 }); this.connect(r); window.__recorder = r; }); } }; }`;

// some seconds of sound, and the picture clock against the audio clock during them
const LISTEN = (secs) => `(async () => { const ac = __audio, rows = []; let on = true;
  const sound = new Promise((r) => { __recorder.port.onmessage = (m) => { on = false; r(m.data); }; });
  __recorder.port.postMessage(Math.round(${secs} * ac.sampleRate));
  (function look() { rows.push([ac.currentTime, __clock().pos]); if (on) requestAnimationFrame(look); })();
  const { from, got } = await sound; let s = '';
  const b = new Uint8Array(new Float32Array(got).buffer);
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return { rate: ac.sampleRate, from, sound: btoa(s), rows: rows.slice(1) }; })()`;

export async function musicChecks({ json, ev, click, check, sleep }) {
  let whole = null, parts = await json('__seqParts()');
  // music minus picture in ms: where the module is when the audio clock says a refresh's time, less where
  // the original has it for the picture of that refresh
  const measure = async (secs = 0.7) => {
    const r = await json(LISTEN(secs));
    whole ??= wholeSong(r.rate);
    const b = Buffer.from(r.sound, 'base64'), heard = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
    const wanted = (ms) => { const p = parts.findLast((q) => ms >= q.start) ?? parts[0]; return OFFSET[p.id] + ms - p.start; };
    const diff = r.rows.map(([t, pos]) => wanted(pos) / 1000 - t);
    const picture = diff.reduce((a, d) => a + d, 0) / diff.length;           // module time wanted at audio time 0
    const found = timeOf(heard, whole, r.rate, picture + r.from);
    return { off: (found.time - r.from - picture) * 1000, like: found.like };
  };
  const say = (m) => `${m.off.toFixed(1)} ms (likeness ${m.like.toFixed(2)})`;
  const good = (m) => Math.abs(m.off) < NEAR && m.like > 0.6;

  await sleep(500);
  let m = await measure();
  check(good(m), `music minus picture, played from the start: ${say(m)}`);
  const all = [], bad = [];
  for (const at of JUMPS) {
    await ev(`__jump(${at})`);
    await sleep(350);
    m = await measure();
    all.push(m.off);
    if (!good(m)) bad.push(at / 1000);
    console.log(`       jump to ${(at / 1000).toFixed(1)} s: ${say(m)}`);
  }
  check(!bad.length, `music minus picture after ${all.length} jumps: ${Math.min(...all).toFixed(1)} to`
    + ` ${Math.max(...all).toFixed(1)} ms${bad.length ? ', too far at ' + bad.join(', ') : ''}`);
  await ev('__jump(80000)'); await sleep(350);
  const before = await measure(); await sleep(20000); const after = await measure();
  check(good(before) && good(after), `20 s on, over a change of part: ${say(before)} -> ${say(after)}`);
  await click(); await sleep(700); await click(); await sleep(350);
  m = await measure();
  check(good(m), `after a pause: ${say(m)}`);
  return measure;
}
