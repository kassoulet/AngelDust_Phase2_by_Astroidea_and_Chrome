// node web/tools/test-scene0.mjs [FRAMEDIR] : render order 0 with the readable port
// (web/js/scenes/order00.js) and compare with the frames the original presented under the
// harness (re/frame_oracle.py, default ~/tmp/claude/ad2/frames, override with FRAMEDIR or argv[1]).
//
// frame_oracle.py hooks the present call (0x409d3f) and dumps the buffer it is about to
// expand, which is the frame the recorded state (level, noise window) produced, so f<k>.bin
// is compared with the render of record k directly.
import fs from 'fs';
import { OvlArchive } from '../js/data/ovl.js';
import { Order0Scene } from '../js/scenes/order00.js';
import { levelForRow, stepTime, crossfade } from '../js/effects/fade.js';
import { dither, advance } from '../js/effects/noise.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const DIR = process.env.FRAMEDIR || process.argv[2] || process.env.HOME + '/tmp/claude/ad2/frames';
const meta = JSON.parse(fs.readFileSync(DIR + '/frames.json', 'utf8'));
const archive = new OvlArchive(new Uint8Array(fs.readFileSync(ROOT + 'ad2.dat')));
const scene = new Order0Scene(archive);

// the window step: the demo resets 0x87646c to 0 (not modulo) when the next frame would pass
// 0xfa00, so `scroll` is checked against advance(used)
let steps = 0, stepBad = 0;
for (const m of meta) {
  if (advance(m.used) === m.scroll) steps++;
  else { stepBad++; console.log(`window ${m.file}: ${advance(m.used)} vs ${m.scroll} (used ${m.used})`); }
}
console.log(`window step: ${steps}/${meta.length} exact`);

let levels = 0, levelBad = 0;
for (const m of meta) {
  const want = m.level;
  const got = levelForRow(m.row, m.t);
  if (got === want) levels++;
  else { levelBad++; console.log(`level ${m.file}: ${got} vs ${want} (row ${m.row}, t ${m.t})`); }
}
console.log(`level formula: ${levels}/${meta.length} exact`);

// pixel path: dithered frame + crossfade, using the level and window the demo recorded
let exact = 0, bad = 0;
const t0 = Date.now();
for (let k = 0; k < meta.length; k++) {
  const m = meta[k];
  const want = new Uint8Array(fs.readFileSync(`${DIR}/${m.file}`));
  const dith = dither(scene.page, scene.noise, m.used, m.mode);
  const got = crossfade(dith, m.level);
  let first = -1;
  for (let i = 0; i < got.length; i++) if (got[i] !== want[i]) { first = i; break; }
  if (first < 0) exact++;
  else { bad++; console.log(`frame ${m.file}: first byte differs at ${first} (${got[first]} vs ${want[first]})`); }
}
console.log(`${exact}/${meta.length} frames exact, ${Date.now() - t0} ms`);

// If the oracle set holds consecutive presents (SKIP=1), step the scene with its own state -
// the way a player would - and compare every frame: page -> dither -> fade, with the window
// and the frame time advanced by the scene itself.
let seq = 0, seqBad = 0;
const consecutive = meta.every((m, k) => k === 0 || m.used === advance(meta[k - 1].used));
if (consecutive) {
  scene.t = meta[0].t;
  scene.offset = meta[0].used;
  for (let k = 0; k < meta.length; k++) {
    const m = meta[k];
    const { pixels } = scene.render(m.row);
    const want = new Uint8Array(fs.readFileSync(`${DIR}/${m.file}`));
    let first = -1;
    for (let i = 0; i < pixels.length; i++) if (pixels[i] !== want[i]) { first = i; break; }
    const nextT = k + 1 < meta.length ? meta[k + 1].t : null;
    const tOk = nextT === null || scene.t === nextT;
    if (first < 0 && tOk) seq++;
    else {
      seqBad++;
      console.log(`stateful ${m.file}: first byte ${first}, t ${scene.t} vs ${nextT}`);
    }
  }
  console.log(`stateful run: ${seq}/${meta.length} frames exact`);
} else {
  console.log('stateful run: skipped (oracle set is not consecutive presents)');
}
// The clock of these recordings (not the player's, web/js/clock.js): 2 presents per 19 ms tick in
// order 0, i.e. one present every 9.5 ms, so present k is the one at k * 9.5 ms and the whole
// state is a function of the time: t = ts[k], window = advance^k(0), row from the module.  On a
// consecutive set this must reproduce the same frames as the stepping run above.
let clock = 0, clockBad = 0;
const ts = [0], offs = [0];
for (let k = 1; k <= 2200; k++) { ts.push(stepTime(ts[k - 1])); offs.push(advance(offs[k - 1])); }
for (const m of meta) {
  const k = Math.floor(m.ms / 9.5);
  const got = crossfade(dither(scene.page, scene.noise, offs[k], m.mode),
    levelForRow(m.row, ts[k]));
  const want = new Uint8Array(fs.readFileSync(`${DIR}/${m.file}`));
  let first = -1;
  for (let i = 0; i < got.length; i++) if (got[i] !== want[i]) { first = i; break; }
  if (first < 0) clock++;
  else { clockBad++; console.log(`clock ${m.file} (ms ${m.ms}, present ${k}): first byte ${first}`); }
}
console.log(`recording clock (present k at k*9.5 ms): ${clock}/${meta.length} frames exact`);

process.exit(levelBad || stepBad || bad || seqBad || clockBad ? 1 : 0);
