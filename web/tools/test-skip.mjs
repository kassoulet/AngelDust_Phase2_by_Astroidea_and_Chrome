// node tools/test-skip.mjs [all|ID,ID] : the player's seeks, in node, on its own port objects.
// js/player.js is loaded with a stub page.  For every part it draws every present one after the
// other (what playback at the full rate shows) and hashes pixels + palette; then
//   * a second port hops forward by 1 to 60 presents (what playback at 60 Hz and short seeks
//     do: the presents in between run skip(), not render()),
//   * fresh ports seek straight to 12 presents each (what a first jump does),
//   * a sliced seek is cancelled half way and followed by a seek to the very present the
//     cancelled one stopped at,
// and every picture must have the hash of the full run.
// SAVE=FILE writes the hashes, AGAINST=FILE compares with another version's (WEB=DIR runs the
// player of another copy of web/).
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';

const WEB = path.resolve(process.env.WEB || new URL('..', import.meta.url).pathname);
const el = () => ({ addEventListener() {}, setAttribute() {}, style: {}, value: '',
  textContent: '', getContext: () => ({ putImageData() {} }) });
globalThis.document = { getElementById: el };
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.ImageData = class { constructor(w, h) { this.data = new Uint8ClampedArray(w * h * 4); } };
globalThis.AudioWorkletNode ||= class {};
globalThis.fetch = async (url) => {
  const f = path.join(WEB, url);
  if (!fs.existsSync(f)) return { ok: false, status: 404 };
  const b = fs.readFileSync(f);
  return { ok: true, status: 200, json: async () => JSON.parse(b.toString()),
    arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.length) };
};
await import(pathToFileURL(path.join(WEB, 'js/player.js')));

const PARTS = ['order0', 'order1', 'order2', 'loops', 'order3', 'order4', 'order5', 'order6',
  'order7', 'order8'];
const arg = process.argv[2] || 'all';
const ids = arg === 'all' ? PARTS : arg.split(',');
const hash = (p) => {                           // two 32-bit FNV-style sums over the bytes
  let a = 2166136261, b = 5381;
  const run = (u) => {
    for (let i = 0; i < u.length; i++) {
      a = Math.imul(a ^ u[i], 16777619);
      b = (Math.imul(b, 33) + u[i]) | 0;
    }
  };
  run(p.pixels.subarray(0, 64000));
  if (p.palette) run(p.palette);
  return (a >>> 0).toString(16) + '-' + (b >>> 0).toString(16);
};
let seed = 1;
const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
const other = process.env.AGAINST ? JSON.parse(fs.readFileSync(process.env.AGAINST)) : null;
const saved = {};
let fails = 0;
const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) fails++; };

for (const id of ids) {
  const full = [];
  let p = await window.__newPort(id), t0 = performance.now();
  for (let k = 0; k < p.total; k++) { p.seek(k); full.push(hash(p)); }
  const tFull = performance.now() - t0;
  saved[id] = full;
  if (other) {
    const d = full.filter((h, k) => h !== other[id][k]).length;
    check(d === 0 && other[id].length === full.length,
      `${id}: every present as in the other version - ${d} of ${full.length} differ`);
  }
  if (process.env.SAVE) continue;
  let hops = 0, bad = 0;
  p = await window.__newPort(id);
  for (let k = rnd(5); k < p.total; k += 1 + rnd(rnd(4) ? 4 : 60)) {
    p.seek(k); hops++;
    if (hash(p) !== full[k]) bad++;
  }
  let jumps = 0, badJ = 0, worst = 0;
  for (let i = 0; i < 12; i++) {
    const k = i === 0 ? p.total - 1 : rnd(p.total);
    const q = await window.__newPort(id);
    t0 = performance.now();
    q.seek(k); jumps++;
    worst = Math.max(worst, performance.now() - t0);
    if (hash(q) !== full[k]) badJ++;
  }
  let badC = 0, cancelled = 0;
  if (p.seekSlow) {
    for (let i = 0; i < 4; i++) {
      const q = await window.__newPort(id);
      const slow = q.seekSlow(p.total - 1);           // runs its first slice at once
      const at = q.k;
      if (at < 0 || at === p.total - 1) { await slow; continue; }
      q.seek(at + (i & 1)); cancelled++;
      if (hash(q) !== full[at + (i & 1)]) badC++;
      if (await slow) badC++;
    }
  }
  check(!bad && !badJ && !badC, `${id}: ${p.total} presents; ${bad} of ${hops} hops, ${badJ} of`
    + ` ${jumps} first jumps, ${badC} of ${cancelled} seeks after a cancelled one differ`
    + ` (all drawn ${Math.round(tFull)} ms with hashing, longest jump ${Math.round(worst)} ms)`);
}
if (process.env.SAVE) fs.writeFileSync(process.env.SAVE, JSON.stringify(saved));
console.log(fails ? `${fails} check(s) failed` : 'all checks passed');
process.exit(fails ? 1 : 0);
