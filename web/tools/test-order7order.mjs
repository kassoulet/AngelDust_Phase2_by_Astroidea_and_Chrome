// node web/tools/test-order7order.mjs : order 7 as one sequence against re/o7seq.py.
//
//   python3 re/o7seq.py ~/tmp/claude/ad2/o7seq            # the whole order, ~30 min
//   O7SEQ=~/tmp/claude/ad2/o7seq node web/tools/test-order7order.mjs
//
// re/o7seq.py runs the demo's own order 7 from 0x406c57 to 0x407ff9 in one continuous run:
// phase A, the fall-through into phase B, the fall-through into phase C's setup, the three
// music-order loops and the dispatch loop, with the tracker from libopenmpt at the virtual
// clock and the demo's own 16 ms timer advancing t.  Every loop pass is a record there
// (including loop 3's row 0x30 pass, which presents nothing); this test replays the same
// passes through web/js/scenes/order07order.js and compares
//
//   * the phase and cur every pass starts with (the demo's own cur/page gating),
//   * the number of frames each pass presented,
//   * every sampled frame byte for byte (the probe dumps every 25th present plus every present
//     of the last four passes of each phase, so both joins and row 0x30 are covered).
//
// It also checks the A -> B fall-through on `re/o7probe2.py`'s scripted phase-A and phase-B
// presents, which is an independent, much shorter emulator run (its last phase-A present uses
// pages = cur + 2, exactly as the demo's loop sees the music order catch up).
import fs from 'fs';
import { Order7Order } from '../js/scenes/order07order.js';

const DATA = new URL('../data/', import.meta.url).pathname;
const PROBE = process.env.O7SEQ || process.env.HOME + '/tmp/claude/ad2/o7seq';
const P2 = process.env.P2 || process.env.HOME + '/tmp/claude/ad2/o7probe2';
const read = (p) => new Uint8Array(fs.readFileSync(p));
const f32 = (u) => new Float32Array(new Uint32Array([u >>> 0]).buffer)[0];

let bad = 0;
const ok = (name, cond, extra = '') => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`);
  if (!cond) bad++;
};
const diff = (a, b) => {
  if (a.length !== b.length) return [-1, -1];
  let n = 0, first = -1;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) { n++; if (first < 0) first = i; }
  return [n, first];
};

if (!fs.existsSync(PROBE + '/meta.json')) {
  console.log(`skip: no ${PROBE}/meta.json (run re/o7seq.py)`);
  process.exit(0);
}
const meta = JSON.parse(fs.readFileSync(PROBE + '/meta.json', 'utf8'));
// a meta.json written while the probe is still running ends at the head of the pass it is in,
// before that pass's present has been recorded: drop that one (only loop 3 may present nothing)
if (meta.length && meta[meta.length - 1].presents.length === 0
  && meta[meta.length - 1].phase !== 'loop3') {
  console.log(`  note: dropping pass ${meta[meta.length - 1].n} (the probe is still in it)`);
  meta.pop();
}

// ---- the data the order reads, as the player ships it ---------------------------------
const terrain = read(DATA + 'order7/terrain.bin');
const words = (b) => new Int16Array(b.buffer, b.byteOffset, b.length >> 1);
const data = {
  a: {
    tex6: read(DATA + 'order1/tex.bin'),
    texmap: read(DATA + 'order1/texmap.bin'),
    page7: read(DATA + 'order1/page7.bin'),
    bandTex: read(DATA + 'order3/source.bin'),
    bandMap: words(read(PROBE + '/band_map.bin')),
    bandSine: new Uint8Array(257),           // the probe's load state: order 4 never ran
    scriptA: read(DATA + 'order7/scriptA.bin'),
    scriptB: read(DATA + 'order7/scriptB.bin'),
    addA: read(DATA + 'order7/addA.bin'),
    addB: read(DATA + 'order7/addB.bin'),
    plateA: read(DATA + 'order7/plateA.bin'),
    plateB: read(DATA + 'order7/plateB.bin'),
    zoomPage: read(DATA + 'order5/source.bin'),
    sheet: read(DATA + 'order7/sprite.bin'),
    terrainField: terrain.subarray(0x10000),
    terrainShade: terrain.subarray(0, 0x10000),
  },
  c: {
    page17: read(DATA + 'order7c/page17.bin'),
    mosaic: read(DATA + 'order3/source.bin'),
    mosaicMap: read(DATA + 'order3/warp1.bin'),
    mosaicTab: read(DATA + 'order3/warp2.bin'),
    picA: read(DATA + 'order7c/picA.bin'),
    picB: read(DATA + 'order7c/picB.bin'),
    picC: read(DATA + 'order7c/picC.bin'),
    picD: read(DATA + 'order7c/picD.bin'),
    zoom: read(DATA + 'order2/zoom.bin'),
    plate: read(DATA + 'order7c/plate.bin'),
    mcube: read(DATA + 'order5/mcube.bin'),
    ramp: read(DATA + 'order7c/ramp.bin'),
  },
};
const order = new Order7Order(data);

const inC = (phase) => ['loop1', 'loop2', 'loop3', 'dispatch'].includes(phase);
const curNow = () => (inC(order.phase) ? order.c.cur : order.world.cur);
const curs = new Set(['A', 'B', 'loop1', 'loop2', 'loop3', 'dispatch']);

// ---- replay the passes ----------------------------------------------------------------
const phaseMiss = [], curMiss = [], countMiss = [], frameMiss = [];
let frameChecks = 0, frameExact = 0;
for (const m of meta) {
  if (!curs.has(m.phase)) { phaseMiss.push(`pass ${m.n}: unknown probe phase ${m.phase}`); continue; }
  if (order.phase !== m.phase) phaseMiss.push(`pass ${m.n}: starts in ${m.phase}, port in ${order.phase}`);
  if (curNow() !== m.cur) curMiss.push(`pass ${m.n} (${m.phase}): cur ${curNow()}, probe ${m.cur}`);
  const frames = order.pass({ row: m.row, pages: m.pages, t: f32(m.t) });
  if (frames.length !== m.presents.length) {
    countMiss.push(`pass ${m.n} (${m.phase}, row ${m.row.toString(16)}, t ${f32(m.t)}): `
      + `${frames.length} frames, probe ${m.presents.length}`);
  }
  m.presents.forEach((pr, k) => {
    const path = `${PROBE}/${pr.file}`;
    if (!fs.existsSync(path)) return;
    frameChecks++;
    const [n, first] = diff(frames[k], read(path));
    if (n === 0) frameExact++;
    else frameMiss.push(`pass ${m.n} frame ${k} (${m.phase}, row ${m.row.toString(16)}, `
      + `t ${f32(m.t)}, site ${pr.site.toString(16)}): ${n} bytes differ, first ${first} `
      + `(row ${Math.floor(first / 320)}, col ${first % 320})`);
  });
  if (order.done) break;
}
for (const s of [...phaseMiss, ...curMiss, ...countMiss, ...frameMiss].slice(0, 40)) {
  console.log('  ' + s);
}
const totalMiss = phaseMiss.length + curMiss.length + countMiss.length + frameMiss.length;
if (totalMiss > 40) console.log(`  ... and ${totalMiss - 40} more`);

const presents = meta.reduce((a, m) => a + m.presents.length, 0);
ok(`every pass starts in the probe's phase (${meta.length} passes)`, phaseMiss.length === 0,
  `${phaseMiss.length} differ`);
ok('every pass starts with the probe\'s cur', curMiss.length === 0, `${curMiss.length} differ`);
ok('every pass presents the probe\'s frames', countMiss.length === 0, `${countMiss.length} differ`);
ok(`${frameExact}/${frameChecks} sampled frames byte for byte`, frameChecks > 0
  && frameMiss.length === 0, `${frameMiss.length} differ`);
ok('the replay ends at order 8\'s setup', order.done && order.phase === 'end',
  order.done ? 'done' : `stopped at phase ${order.phase}, pass ${order.passIndex}`);
const byPhase = {};
for (const m of meta) byPhase[m.phase] = (byPhase[m.phase] || 0) + 1;
console.log('  passes per phase:', Object.keys(byPhase).map((p) => `${p} ${byPhase[p]}`).join(', '));
console.log('  presents:', presents);

// ---- the A -> B join on re/o7probe2.py's scripted presents ---------------------------
if (fs.existsSync(P2 + '/meta.json')) {
  const m2 = JSON.parse(fs.readFileSync(P2 + '/meta.json', 'utf8'));
  const o2 = new Order7Order({
    ...data,
    a: { ...data.a, bandMap: words(read(P2 + '/band_map.bin')),
      bandSine: read(P2 + '/band_sine.bin') },
  });
  o2.start(0);                         // the probe enters the setup with EAX = 0
  let n2 = 0, e2 = 0;
  const pad = (n) => String(n).padStart(2, '0');
  let fellThrough = false;
  for (const m of m2) {
    const frames = o2.pass({ row: m.row, pages: m.pages, t: f32(m.t) });
    if (m.phase === 'B' && !fellThrough) fellThrough = o2.phase === 'B' && o2.world.cur === 2;
    const file = `${P2}/${m.phase.toLowerCase()}${pad(m.n)}/frame.bin`;
    if (fs.existsSync(file)) {
      n2++;
      if (diff(frames[0], read(file))[0] === 0) e2++;
    }
  }
  ok(`A -> B join: ${e2}/${n2} phase-probe presents byte for byte`, n2 > 0 && e2 === n2,
    `${n2 - e2} differ`);
  ok('the last phase-A present falls through to B with cur = pages', fellThrough,
    `phase ${o2.phase}, world.cur ${o2.world.cur}`);
} else {
  console.log(`skip the A -> B join check: no ${P2}/meta.json (run re/o7probe2.py)`);
}

console.log(bad ? 'order-7 sequence checks FAILED' : 'order-7 sequence checks passed');
process.exit(bad ? 1 : 0);
