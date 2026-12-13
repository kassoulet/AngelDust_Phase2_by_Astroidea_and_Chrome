// node web/tools/test-order4.mjs : check order 4's ported routines against re/o4probe.py.
//
//   python3 re/o4probe.py /tmp/ad2/o4probe
//   PROBE=/tmp/ad2/o4probe node tools/test-order4.mjs
//
// o4probe calls the routines directly in the harness (the demo's own timeline reaches this
// order after about 10,700 presents):
//   star.bin          the four 256-word starfield tables (initialised data in ad2.exe)
//   bandmap.bin       the 50x80 word map at 0x5866b8, built by 0x402304
//   sine.bin          the table 0x402439 builds for index 100, phase float32 0.025
//   star/NN.bin       twenty-two calls of 0x4240e7 on [0x8764f4] = the zoom page
//   band/NN.bin       eight calls of 0x4251f0 on [0x865110] = archive entry 2
// The shipped data is web/data/order4/star.bin and bandmap.bin (re/mkorder4data.py).
import fs from 'fs';
import {
  sineTable, loopPhase, starfield, starfieldSetup, bandFrame, bandStart,
  STAR_TABLES, STAR_TABLE_LEN, BAND_MAP_LEN, FRAME_LEN,
} from '../js/scenes/order04.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const DATA = new URL('../data/', import.meta.url).pathname;
const PROBE = process.env.PROBE || '/tmp/ad2/o4probe';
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

process.exit(ok ? 0 : 1);
