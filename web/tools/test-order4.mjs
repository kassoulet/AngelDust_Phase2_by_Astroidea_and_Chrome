// node web/tools/test-order4.mjs : check order 4's ported routines against re/o4probe.py.
//
//   python3 re/o4probe.py ~/tmp/claude/ad2/o4probe
//   PROBE=~/tmp/claude/ad2/o4probe node tools/test-order4.mjs
//
// o4probe calls the routines directly in the harness (the demo's own timeline reaches this
// order after about 10,700 presents):
//   star.bin          the four 256-word starfield tables (initialised data in ad2.exe)
//   bandmap.bin       the 50x80 word map at 0x5866b8, built by 0x402304
//   sine.bin          the table 0x402439 builds for index 100, phase float32 0.025
//   star/NN.bin       twenty-two calls of 0x4240e7 on [0x8764f4] = the zoom page
//   band/NN.bin       eight calls of 0x4251f0 on [0x865110] = archive entry 2
//   cross/NN.bin      two calls of 0x418abf with archive entries 15 and 16 as their first arg
// The shipped data is web/data/order4/star.bin and bandmap.bin (re/mkorder4data.py) and the
// two crossfade sources (data/order4/source15.bin, source16.bin; node tools/mkscenes.mjs).
import fs from 'fs';
import {
  sineTable, loopPhase, starfield, starfieldSetup, bandFrame, bandStart, Order4Scene,
  STAR_TABLES, STAR_TABLE_LEN, BAND_MAP_LEN, FRAME_LEN,
} from '../js/scenes/order04.js';
import { crossfade2 } from '../js/effects/fade.js';
import { watcomNoise, NOISE_LEN } from '../js/effects/noise.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const DATA = new URL('../data/', import.meta.url).pathname;
const PROBE = process.env.PROBE || process.env.HOME + '/tmp/claude/ad2/o4probe';
const read = (p) => new Uint8Array(fs.readFileSync(p));
const diff = (a, b) => {
  let c = 0, first = -1;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) { c++; if (first < 0) first = i; }
  return [c, first];
};

const star = read(DATA + 'order4/star.bin');
const bandmapRaw = read(DATA + 'order4/bandmap.bin');
if (star.length !== STAR_TABLES * STAR_TABLE_LEN * 2) throw new Error(`star.bin is ${star.length}`);
if (bandmapRaw.length !== BAND_MAP_LEN * 2) throw new Error(`bandmap.bin is ${bandmapRaw.length}`);
const tables = new Int16Array(star.buffer, star.byteOffset, star.length >> 1);
const bandmap = new Int16Array(bandmapRaw.buffer, bandmapRaw.byteOffset, bandmapRaw.length >> 1);
const zoom = read(DATA + 'order2/zoom.bin');
const source = read(DATA + 'order3/source.bin');

let ok = true;
const check = (name, cond, detail = '') => {
  if (!cond) { ok = false; console.log(`FAIL ${name}${detail ? ': ' + detail : ''}`); }
  else console.log(`ok   ${name}`);
};

// ---- the data files are the probe's
const [sn] = diff(star, read(PROBE + '/star.bin'));
check('star.bin is the probe tables', sn === 0, `${sn} bytes differ`);
const [bn] = diff(bandmapRaw, read(PROBE + '/bandmap.bin'));
check('bandmap.bin is the probe map', bn === 0, `${bn} bytes differ`);

// ---- the sine table (0x402439)
const p = loopPhase(0);
check('loopPhase(0) is index 100, phase 0.025', p.index === 100 && p.phase === Math.fround(0.025),
  `index ${p.index}, phase ${p.phase}`);
const sine = sineTable(p.index, p.phase);
const sineBytes = new Uint8Array(sine.buffer, sine.byteOffset, sine.length);
const probeSine = read(PROBE + '/sine.bin');
const [sin, sif] = diff(sineBytes, probeSine);
check('sine table 0x402439', sin === 0, `${sin} bytes differ, first ${sif}`);

// ---- the starfield (0x4240e7)
const state = starfieldSetup();
const frame = new Uint8Array(FRAME_LEN);
let starOk = 0;
for (let i = 0; i < 22; i++) {
  const want = read(`${PROBE}/star/${String(i).padStart(2, '0')}.bin`);
  frame.fill(0);
  starfield(frame, zoom, tables, state);
  const [n, first] = diff(frame, want);
  if (n === 0) starOk++;
  else console.log(`  star call ${i}: ${n} bytes differ, first at ${first}`
    + ` (y ${Math.floor(first / 320)}, x ${first % 320})`);
}
check('starfield 0x4240e7, 22 calls', starOk === 22, `${starOk}/22 exact`);

// ---- the band (0x4251f0)
const bstate = bandStart();
const bframe = new Uint8Array(FRAME_LEN);
const pattern = new Uint8Array(FRAME_LEN);
for (let i = 0; i < FRAME_LEN; i++) pattern[i] = (i * 13) & 0xff;
let bandOk = 0;
for (let i = 0; i < 8; i++) {
  bframe.set(pattern);
  bandFrame(bframe, source, bandmap, sine, bstate);
  const want = read(`${PROBE}/band/${String(i).padStart(2, '0')}.bin`);
  const [n, first] = diff(bframe, want);
  if (n === 0) bandOk++;
  else console.log(`  band call ${i}: ${n} bytes differ, first at ${first}`
    + ` (y ${Math.floor(first / 320)}, x ${first % 320})`);
}
check('band 0x4251f0, 8 calls', bandOk === 8, `${bandOk}/8 exact`);

// ---- the two crossfades with entries 15 and 16 (0x418abf at 0x406401 and 0x406420)
// The routine weights its FIRST argument with the level, so the order puts the archive page
// there and the starfield frame second.  The probe calls it with a fixed pattern as the frame.
// the 256x256 table 0x40212b builds: table[a*256+b] = trunc((a/255)*b) in double precision
const fadeTable = read(PROBE + '/fade.bin');
let fadeBad = 0, fadeFirst = -1;
for (let a = 0; a < 256; a++) {
  for (let b = 0; b < 256; b++) {
    if (fadeTable[a * 256 + b] !== Math.floor((a / 255) * b)) {
      fadeBad++;
      if (fadeFirst < 0) fadeFirst = a * 256 + b;
    }
  }
}
check('fade table 0x6549f8', fadeBad === 0, `${fadeBad} entries differ, first ${fadeFirst}`);

const src15 = read(DATA + 'order4/source15.bin');
const src16 = read(DATA + 'order4/source16.bin');
check('source15.bin is 64,000 bytes', src15.length === 64000, `${src15.length}`);
check('source16.bin is 64,000 bytes', src16.length === 64000, `${src16.length}`);
const pat = new Uint8Array(FRAME_LEN);
for (let i = 0; i < FRAME_LEN; i++) pat[i] = (i * 7) & 0xff;
const cross = new Uint8Array(FRAME_LEN);
let crossOk = 0;
const levels = [200, 137];
for (let i = 0; i < 2; i++) {
  const src = i === 0 ? src15 : src16;
  crossfade2(src, pat, levels[i], cross);
  const want = read(`${PROBE}/cross/${String(i).padStart(2, '0')}.bin`);
  const [n, first] = diff(cross, want);
  if (n === 0) crossOk++;
  else console.log(`  cross ${i}: ${n} bytes differ, first at ${first}`);
}
check('crossfade 0x418abf with entries 15 and 16', crossOk === 2, `${crossOk}/2 exact`);

// ---- the whole frame chain, 0x406393..0x4064c1, with the two counters set directly
// The probe starts inside the order's loop, so `row`, `pages` ([0x876550]), `cur` ([0x8764cc]),
// the counters and the dither's noise window come from chain.json for every present.
const noiseProbe = read(PROBE + '/noise.bin');
const [nn] = diff(watcomNoise(NOISE_LEN), noiseProbe);
check('noise table 0x664ee0 is the Watcom rand table', nn === 0, `${nn} bytes differ`);
const meta = JSON.parse(fs.readFileSync(PROBE + '/chain.json', 'utf8'));
const scene = new Order4Scene({
  source15: src15, source16: src16, zoom, bandSrc: source, star, bandmap, noise: noiseProbe,
});
let chainOk = 0;
for (const st of meta) {
  scene.state = { glow: st.glow, fade: st.fade };
  scene.win = st.win;
  scene.draw(st.row, st.pages, st.cur);
  const want = read(`${PROBE}/chain/${String(st.i).padStart(2, '0')}.bin`);
  const [n, first] = diff(scene.frame, want);
  if (n === 0) chainOk++;
  else console.log(`  chain ${st.i} (row ${st.row}): ${n} bytes differ, first at ${first}`
    + ` (y ${Math.floor(first / 320)}, x ${first % 320})`);
}
check(`whole frame chain, ${meta.length} presents`, chainOk === meta.length,
  `${chainOk}/${meta.length} exact`);

// ---- the order's own presents, from the demo's timeline (re/o4run.py)
// The run watches the present call and records the row and the two order counters of every
// present of the loop; the port replays the whole order from its first present with its own
// counters and noise window and the dumped frames must match.
const RUN = process.env.O4RUN || process.env.HOME + '/tmp/claude/ad2/o4run';
if (fs.existsSync(RUN + '/meta.json')) {
  const run = JSON.parse(fs.readFileSync(RUN + '/meta.json', 'utf8')).filter((f) => f.loop === '4');
  const live = new Order4Scene({
    source15: src15, source16: src16, zoom, bandSrc: source, star, bandmap, noise: noiseProbe,
  });
  const f32 = (u) => new Float32Array(new Uint32Array([u >>> 0]).buffer)[0];
  let liveOk = 0, liveDumped = 0, liveFirst = -1;
  for (const st of run) {
    live.render(st.row, st.pages, st.cur, f32(st.t));
    const file = `${RUN}/p${String(st.n).padStart(5, '0')}/frame.bin`;
    if (!fs.existsSync(file)) continue;
    liveDumped++;
    const [n, first] = diff(live.frame, read(file));
    if (n === 0) liveOk++;
    else if (liveFirst < 0) liveFirst = st.n;
    if (n !== 0) console.log(`  live present ${st.n} (row ${st.row}): ${n} bytes differ, first ${first}`);
  }
  check(`the order's ${liveDumped} dumped presents, replayed from its first`,
    liveOk === liveDumped, `${liveOk}/${liveDumped} exact, first miss ${liveFirst}`);
  // the 16 ms timer moves t (0.01 per tick); the band's table follows it
  check('t rises with the timer', f32(run[0].t) === 0 && f32(run.at(-1).t) > 1
    && f32(run.at(-1).t) < 10,
  `t ${f32(run[0].t)} -> ${f32(run.at(-1).t)}, ${new Set(run.map((f) => f.t)).size} values`);
  console.log(`  the whole loop is ${run.length} presents, rows ${run[0].row}..${run.at(-1).row}`);
} else {
  console.log(`skip the timeline presents (no ${RUN}/meta.json)`);
}

process.exit(ok ? 0 : 1);
