// node web/tools/test-order6.mjs : check order 6's ported routines against re/o6probe.py.
//
//   node web/tools/mkscenes.mjs
//   python3 re/o6probe.py ~/tmp/claude/ad2/o6probe
//   PROBE=~/tmp/claude/ad2/o6probe node web/tools/test-order6.mjs
//
// o6probe calls the order's drawing routines directly in the harness (the demo's timeline
// reaches this order after about an hour):
//   sine.bin              the 0x101-byte table at 0x843927 (built by 0x402439, index 100,
//                         phase float32 0.025 - order 4's last value)
//   band/NN.bin           four calls of 0x4250f8 with the scroll word 0x4251eb and the row
//                         offset 0x87653c set per case, the frame cleared like the loop
//   strip/NN.bin          four calls of 0x425776 on archive entry 18 at 0x6ca010
//   strip_src.bin         the 64,000 bytes at 0x6ca010 afterwards (the shipped strip.bin)
//   ramp.bin              the 256 bytes at 0x42585b before any call
//   tunnel/NN.bin         four calls of 0x425350 (three with [0x87c11c] = 1, one with it 0)
//   tunnel/tables_NN.bin  the two 256-byte tables at 0x42549b and 0x42559b after each call
//   tunnel/ramp_NN.bin    the ramp after each call (0x425442 rotates it)
//   tunnel/src_NN.bin     the 0x832a28 buffer after each call
//   adds/NN.bin           four direct calls of 0x41873d with the loop's three pairs and one
//                         64,000-byte saturation case
//   adds/block_NN.bin     the loop's own three-call block (0x406ba9..0x406c35) for four
//                         ([0x8764cc], [0x876550], [0x876514]) combinations
// meta.json holds the case parameters (row, initial scroll, dst offset, t, flag, src, glow).
//
//   python3 re/o6run.py ~/tmp/claude/ad2/o6run
//
// runs the demo's own timeline to order 6 and dumps every present (pNNNNN/frame.bin) plus the
// page [0x8764f4] (p00000/page.bin).  When that dump is there the test also replays the whole
// order through Order6Scene and compares every present byte for byte.
import fs from 'fs';
import {
  leftBand, leftBandStart, strip, stripStart, tunnelScreen, tunnelStart, clearWindow,
  saturatingAdd, glowAdds, ADD_A_OFF, ADD_B_OFF, ADD_LEN, Order6Scene,
  BAND_MAP_LEN, FRAME_LEN, STRIP_OFF, STRIP_WRAP,
} from '../js/scenes/order06.js';
import { sineTable } from '../js/scenes/order04.js';

const DATA = new URL('../data/', import.meta.url).pathname;
const PROBE = process.env.PROBE || process.env.HOME + '/tmp/claude/ad2/o6probe';
const read = (p) => new Uint8Array(fs.readFileSync(p));
const diff = (a, b) => {
  let c = 0, first = -1;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) { c++; if (first < 0) first = i; }
  return [c, first];
};

let ok = true;
const check = (name, cond, detail = '') => {
  if (!cond) { ok = false; console.log(`FAIL ${name}${detail ? ': ' + detail : ''}`); }
  else console.log(`ok   ${name}`);
};

const meta = JSON.parse(fs.readFileSync(PROBE + '/meta.json', 'utf8'));
const frame = new Uint8Array(FRAME_LEN);
const pattern = new Uint8Array(FRAME_LEN);
for (let i = 0; i < FRAME_LEN; i++) pattern[i] = (i * 13) & 0xff;

const mapRaw = read(DATA + 'order4/bandmap.bin');
const map = new Int16Array(mapRaw.buffer, mapRaw.byteOffset, mapRaw.length >> 1);
const tex = read(DATA + 'order3/source.bin');
const sine = read(PROBE + '/sine.bin');
const ramp = read(DATA + 'order6/ramp.bin');
const stripSrc = read(DATA + 'order6/strip.bin');

// ---- the data the routines read
const [rb] = diff(ramp, read(PROBE + '/ramp.bin'));
check('ramp.bin is the probe ramp', rb === 0, `${rb} bytes differ`);
const [sb] = diff(stripSrc, read(PROBE + '/strip_src.bin'));
check('strip.bin is the probe memory', sb === 0, `${sb} bytes differ`);
check('strip.bin is 64,000 bytes', stripSrc.length === 2 * STRIP_WRAP);

const built = sineTable(100, Math.fround(0.025));
const [sn] = diff(new Uint8Array(built.buffer, built.byteOffset, built.length), sine);
check('sine table 0x402439 (index 100, phase 0.025)', sn === 0, `${sn} bytes differ`);

// ---- 0x4250f8, the left-hand band
const bstate = leftBandStart();
let bandOk = 0;
for (const c of meta.band) {
  frame.set(pattern);
  clearWindow(frame);
  bstate.dl = c.state & 0xff;
  bstate.dh = (c.state >>> 8) & 0xff;
  leftBand(frame, tex, map, sine, bstate, c.row * 320);
  const [n, first] = diff(frame, read(`${PROBE}/band/${String(c.i).padStart(2, '0')}.bin`));
  const after = (bstate.dh << 8) | bstate.dl;
  if (n === 0 && after === c.after) bandOk++;
  else console.log(`  band ${c.i}: ${n} bytes differ, first at ${first},`
    + ` state ${after.toString(16)} want ${c.after.toString(16)}`);
}
check('left band 0x4250f8, 4 calls', bandOk === meta.band.length, `${bandOk}/${meta.band.length}`);

// ---- 0x425776, the strip copy
const sstate = stripStart();
let stripOk = 0;
for (const c of meta.strip) {
  frame.set(pattern);
  strip(frame, stripSrc, sstate, STRIP_OFF + c.off);
  const [n, first] = diff(frame, read(`${PROBE}/strip/${String(c.i).padStart(2, '0')}.bin`));
  if (n === 0 && sstate.scroll === c.after) stripOk++;
  else console.log(`  strip ${c.i}: ${n} bytes differ, first at ${first},`
    + ` scroll ${sstate.scroll} want ${c.after}`);
}
check('strip copy 0x425776, 4 calls', stripOk === meta.strip.length,
  `${stripOk}/${meta.strip.length}`);

// ---- 0x425350, the tunnel screen
// The page at 0x812a28 is archive entry 14; the probe recorded the highest offset the draw
// sampled, and it stayed inside the page, so its 65,536 bytes are the whole input.
const page = read(DATA + 'order2/zoom.bin');
check('the draw stays inside the 65,536-byte page', meta.maxread < 0x10000,
  `max offset ${meta.maxread.toString(16)}`);

const tstate = tunnelStart(ramp);
let frameOk = 0, tableOk = 0, rampOk = 0, srcOk = 0;
for (const c of meta.tunnel) {
  const id = String(c.i).padStart(2, '0');
  tstate.x = c.x;
  tstate.y = c.y;
  tstate.flag = c.flag;
  frame.set(pattern);
  tunnelScreen(frame, page, tstate);

  let [n, first] = diff(frame, read(`${PROBE}/tunnel/${id}.bin`));
  if (n === 0) frameOk++;
  else console.log(`  tunnel ${c.i}: ${n} bytes differ, first at ${first}`
    + ` (y ${Math.floor(first / 320)}, x ${first % 320})`);

  const tables = read(`${PROBE}/tunnel/tables_${id}.bin`);
  if (diff(tstate.tableA, tables.subarray(0, 256))[0] === 0
    && diff(tstate.tableB, tables.subarray(256))[0] === 0) tableOk++;
  else console.log(`  tunnel ${c.i}: the two tables differ`);

  if (diff(tstate.ramp, read(`${PROBE}/tunnel/ramp_${id}.bin`))[0] === 0) rampOk++;
  else console.log(`  tunnel ${c.i}: the ramp differs`);

  if (diff(tstate.tunnel, read(`${PROBE}/tunnel/src_${id}.bin`))[0] === 0) srcOk++;
  else console.log(`  tunnel ${c.i}: the 0x832a28 buffer differs`);
}
const n = meta.tunnel.length;
check('tunnel screen 0x425350, frames', frameOk === n, `${frameOk}/${n} exact`);
check('tunnel tables 0x425464', tableOk === n, `${tableOk}/${n} exact`);
check('tunnel ramp 0x425442', rampOk === n, `${rampOk}/${n} exact`);
check('tunnel source 0x425414', srcOk === n, `${srcOk}/${n} exact`);

// ---- 0x41873d, the saturated add
const glowA = read(DATA + 'order6/glowA.bin');
const glowB = read(DATA + 'order6/glowB.bin');
check('glowA.bin is archive entry 20, 64,000 bytes', glowA.length === FRAME_LEN);
check('glowB.bin is archive entry 21, 64,000 bytes', glowB.length === FRAME_LEN);
check('the loop adds at 0x2580 and 0xa280', ADD_A_OFF === 0x2580 && ADD_B_OFF === 0xa280
  && ADD_LEN === 0x4b00);

const extra = new Uint8Array(FRAME_LEN);
for (let i = 0; i < FRAME_LEN; i++) extra[i] = (i * 251) & 0xff;
const addSrc = { A: glowA, B: glowB, X: extra };
let addOk = 0;
for (const c of meta.add) {
  frame.set(pattern);
  saturatingAdd(frame, c.dst, addSrc[c.file], c.srcOff, c.len);
  const [d, first] = diff(frame, read(`${PROBE}/adds/${String(c.i).padStart(2, '0')}.bin`));
  if (d === 0) addOk++;
  else console.log(`  add ${c.i}: ${d} bytes differ, first at ${first}`);
}
check('saturated add 0x41873d, 4 calls', addOk === meta.add.length,
  `${addOk}/${meta.add.length}`);

// ---- the loop's three adds: the glow and page gate
let blockOk = 0;
for (const c of meta.addBlock) {
  const id = String(c.i).padStart(2, '0');
  frame.set(pattern);
  glowAdds(frame, { cur: c.cur, pages: c.pages, glow: c.glow }, glowA, glowB);
  const [d, first] = diff(frame, read(`${PROBE}/adds/block_${id}.bin`));
  if (d === 0) blockOk++;
  else console.log(`  add block ${c.i}: ${d} bytes differ, first at ${first}`);
}
check('the loop\'s three adds, 4 glow/page cases', blockOk === meta.addBlock.length,
  `${blockOk}/${meta.addBlock.length}`);

// ---- the whole order, from the demo's own timeline (re/o6run.py)
const f32 = (u) => new Float32Array(new Uint32Array([u >>> 0]).buffer)[0];
const RUN = process.env.O6RUN || process.env.HOME + '/tmp/claude/ad2/o6run';
const runMeta = fs.existsSync(RUN + '/meta.json')
  ? JSON.parse(fs.readFileSync(RUN + '/meta.json', 'utf8')) : [];
if (runMeta.length && fs.existsSync(DATA + 'order6/page.bin')) {
  const m6 = runMeta;
  const page = read(DATA + 'order6/page.bin');
  const [pg, pgfirst] = diff(page, read(`${RUN}/p00000/page.bin`));
  check('order6/page.bin is the dumped 0x8764f4 page', pg === 0,
    `${pg} bytes differ, first ${pgfirst}`);
  // the timeline's own sine table: order 4's loop left it, so it is not the probe's t=0 table
  const runSine = fs.existsSync(`${RUN}/sine.bin`) ? read(`${RUN}/sine.bin`) : sine;
  if (fs.existsSync(`${RUN}/sine.bin`)) {
    const [sd] = diff(read(DATA + 'order6/sine.bin'), runSine);
    check('order6/sine.bin is the run\'s table', sd === 0, `${sd} bytes differ`);
  }
  const scene = new Order6Scene({
    tex, map, sine: runSine, page, strip: stripSrc, ramp, glowA, glowB,
  });
  let frameOk6 = 0;
  let firstBad = -1;
  for (const c of m6) {
    const id = String(c.n).padStart(5, '0');
    const f = scene.render({ row: c.row, pages: c.pages, cur: c.cur, t: f32(c.t) });
    const [d, first] = diff(f, read(`${RUN}/p${id}/frame.bin`));
    if (d === 0) frameOk6++;
    else {
      if (firstBad < 0) firstBad = c.n;
      console.log(`  present ${c.n}: ${d} bytes differ, first at ${first}`
        + ` (y ${Math.floor(first / 320)}, x ${first % 320})`);
    }
  }
  check(`whole frames, ${m6.length} presents`, frameOk6 === m6.length,
    `${frameOk6}/${m6.length} exact, first bad present ${firstBad}`);
} else {
  console.log(`skip whole frames: no ${RUN}/meta.json (run re/o6run.py)`);
}

console.log(ok ? 'all order-6 checks passed' : 'order-6 checks FAILED');
process.exit(ok ? 0 : 1);
