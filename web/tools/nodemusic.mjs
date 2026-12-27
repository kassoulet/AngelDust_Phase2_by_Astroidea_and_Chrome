// The player's own AudioWorklet (vendor/chiptune3.worklet.js) run in node: what it really plays, sample
// by sample.  Used by test-musicseek.mjs, and by fftest.mjs (ff-music.mjs) as the uninterrupted music.
import fs from 'fs';

const WEB = new URL(process.env.WEB ? 'file://' + process.env.WEB + '/' : '../', import.meta.url);
const QUANTUM = 128;
let Processor = null;
globalThis.AudioWorkletProcessor = class { constructor() { this.port = { sent: [], postMessage(m) { this.sent.push(m); } }; } };
globalThis.registerProcessor = (_name, cls) => { Processor = cls; };
globalThis.sampleRate = 48000;
globalThis.currentTime = 0;
await import(new URL('vendor/chiptune3.worklet.js', WEB));
await new Promise((r) => setTimeout(r, 200));                    // libopenmpt starts by itself
const song = fs.readFileSync(new URL('assets/ad2.it', WEB));

export class NodeMusic {
  constructor(rate = 48000) {
    this.rate = rate;
    this.frames = 0;                                             // the context's clock
    this.mpt = new Processor();
    this.send('config', { repeatCount: 0, stereoSeparation: 100, interpolationFilter: 8 });
    globalThis.sampleRate = rate;
    this.send('play', song);
    this.left = new Float32Array(QUANTUM);
    this.right = new Float32Array(QUANTUM);
  }
  get time() { return this.frames / this.rate; }
  send(cmd, val) { this.mpt.handleMessage_({ data: { cmd, val } }); }
  // the next `frames` samples (whole quanta), left + right
  play(frames) {
    const out = new Float32Array(Math.ceil(frames / QUANTUM) * QUANTUM);
    globalThis.sampleRate = this.rate;
    for (let at = 0; at < out.length; at += QUANTUM) {
      globalThis.currentTime = this.time;
      this.left.fill(0); this.right.fill(0);
      this.mpt.process([], [[this.left, this.right]], {});
      this.frames += QUANTUM;
      for (let i = 0; i < QUANTUM; i++) out[at + i] = this.left[i] + this.right[i];
    }
    this.last = this.mpt.port.sent.at(-1);
    this.mpt.port.sent.length = 0;
    return out;
  }
}

// the whole module without a jump
export const wholeSong = (rate) => new NodeMusic(rate).play(281 * rate);

// Which time of `whole` the samples `heard` start at, looked for within `reach` s around `about` (s):
// the best normalised correlation, first with every 8th sample, then with all around the best one.
export function timeOf(heard, whole, rate, about, reach = 0.4) {
  const n = heard.length, base = Math.round(about * rate), R = Math.round(reach * rate);
  const like = (lag, step) => {
    let xy = 0, xx = 0, yy = 0;
    for (let i = 0; i < n; i += step) {
      const x = heard[i], y = whole[base + lag + i] || 0;
      xy += x * y; xx += x * x; yy += y * y;
    }
    return xy / Math.sqrt(xx * yy + 1e-20);
  };
  let best = [-2, 0];
  for (let lag = -R; lag <= R; lag += 2) { const c = like(lag, 8); if (c > best[0]) best = [c, lag]; }
  const near = best[1]; best = [-2, 0];
  for (let lag = near - 24; lag <= near + 24; lag++) { const c = like(lag, 1); if (c > best[0]) best = [c, lag]; }
  return { time: (base + best[1]) / rate, like: best[0] };
}
