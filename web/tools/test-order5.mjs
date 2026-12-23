// node web/tools/test-order5.mjs : check the order-5 zoom-blit stage against re/o5probe.py.
//
//   cd . && node web/tools/mkscenes.mjs                 (writes data/order5/source.bin)
//   python3 re/o5probe.py ~/tmp/claude/ad2/o5probe
//   PROBE=~/tmp/claude/ad2/o5probe node web/tools/test-order5.mjs
//
// o5probe starts the order's own loop at 0x406536 with the tracker row and the counter set and
// stops at 0x40686e, before the 0x4252d0 warp, so the six 0x419a75 blits are the only writers of
// the frame.  blit.json holds, per case, the row, the counter before and after the row-key
// block, the float32 t and the five arguments every blit got; blit/NN.bin is the frame.
import fs from 'fs';
import {
  blitArgs, blitStage, glowFor, GLOW_ROWS, ROW_SPLIT, BLIT_COUNT, FRAME_LEN,
  warp, shade, plateAdd, MAP_H, PLATE_AT, PLATE_ROWS, PLATE_STRIDE,
} from '../js/scenes/order05.js';
import { drawLine } from '../js/effects/wire.js';
import { Metaball, TABLE_LEN, GRID_LEN } from '../js/effects/metaball.js';

const DATA = new URL('../data/', import.meta.url).pathname;
const PROBE = process.env.PROBE || process.env.HOME + '/tmp/claude/ad2/o5probe';
const read = (p) => new Uint8Array(fs.readFileSync(p));
const diff = (a, b) => {
  let c = 0, first = -1;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) { c++; if (first < 0) first = i; }
  return [c, first];
};
const f32 = (u) => new Float32Array(new Uint32Array([u >>> 0]).buffer)[0];

let ok = true;
const check = (name, cond, detail = '') => {
  if (!cond) { ok = false; console.log(`FAIL ${name}${detail ? ': ' + detail : ''}`); }
  else console.log(`ok   ${name}`);
};

const source = read(DATA + 'order5/source.bin');
check('source.bin is archive entry 4 (65,536 bytes)', source.length === 65536, `${source.length}`);
const probeSrc = read(PROBE + '/src.bin');
const [sn, sf] = diff(source, probeSrc);
check('source.bin is the probe source', sn === 0, `${sn} bytes differ, first ${sf}`);

const meta = JSON.parse(fs.readFileSync(PROBE + '/blit.json', 'utf8'));
check('every case made 6 blits', meta.every((c) => c.calls.length === BLIT_COUNT),
  meta.filter((c) => c.calls.length !== BLIT_COUNT).map((c) => c.calls.length).join(','));

// ---- the row-key block (0x40653b..0x406604), including the row < 0x38 branch
let glowOk = 0;
for (const c of meta) {
  const g = glowFor(c.row, c.glow_in);
  if (g === c.glow) glowOk++;
  else console.log(`  row ${c.row} glow ${c.glow_in}: port ${g}, demo ${c.glow}`);
}
check(`counter ${meta.length} cases`, glowOk === meta.length, `${glowOk}/${meta.length}`);
const keys = [];
for (let row = 0; row < 0x60; row++) if (glowFor(row, 37) === 175) keys.push(row);
check('glow keys are the nine rows plus everything from 0x38',
  GLOW_ROWS.every((r) => ROW_SPLIT ? r < ROW_SPLIT : true) && keys.length === 9 + (0x60 - 0x38),
  `${keys.length} rows set 200 then subtract 25`);
check('a zero counter is not subtracted past zero', glowFor(1, 0) === 0);

// ---- the six blit arguments
let argOk = 0, argBad = 0;
for (const c of meta) {
  const got = blitArgs(f32(c.t), c.glow);
  const bad = got.some((a, i) => a.x !== (c.calls[i][0] << 0) || a.y !== (c.calls[i][1] << 0)
    || (a.zoom >>> 0) !== (c.calls[i][4] >>> 0));
  if (!bad) argOk++;
  else {
    argBad++;
    const i = got.findIndex((a, k) => a.x !== (c.calls[k][0] << 0)
      || a.y !== (c.calls[k][1] << 0) || (a.zoom >>> 0) !== (c.calls[k][4] >>> 0));
    console.log(`  case ${c.i} blit ${i}: port ${got[i].x},${got[i].y},${got[i].zoom} vs demo`
      + ` ${c.calls[i].slice(0, 2)},${c.calls[i][4]}`);
  }
}
check(`blit arguments, ${meta.length} cases x 6`, argOk === meta.length, `${argOk}/${meta.length}`);

// ---- the frames the six blits produce
const frame = new Uint8Array(FRAME_LEN);
let frameOk = 0;
for (const c of meta) {
  blitStage(frame, source, f32(c.t), c.glow);
  const want = read(`${PROBE}/blit/${String(c.i).padStart(2, '0')}.bin`);
  const [n, first] = diff(frame, want);
  if (n === 0) frameOk++;
  else console.log(`  case ${c.i} (row ${c.row}, glow ${c.glow}, t ${f32(c.t)}): ${n} bytes differ`
    + `, first at ${first} (y ${Math.floor(first / 320)}, x ${first % 320})`);
}
check(`blit stage, ${meta.length} cases`, frameOk === meta.length, `${frameOk}/${meta.length} exact`);

// ---- 0x4252d0, the warp, against re/o5probe2.py's direct calls
const P2 = process.env.PROBE2 || process.env.HOME + '/tmp/claude/ad2/o5probe2';
if (fs.existsSync(P2 + '/warp/zero.bin')) {
  const src = new Uint8Array(FRAME_LEN);
  for (let k = 0; k < FRAME_LEN; k++) src[k] = (k * 37 + 11) & 0xff;
  const maps = {
    zero: new Uint8Array(0x1f400),
    ramp: Uint8Array.from({ length: 0x1f400 }, (_, k) => (k * 3) & 0xff),
    signed: new Uint8Array(0x1f400),
  };
  for (let k = 0; k < 0x1f400 / 2; k++) {
    const v = ((k * 211 - 30000 + 0x8000) & 0xffff) - 0x8000;
    maps.signed[2 * k] = v & 0xff;
    maps.signed[2 * k + 1] = (v >> 8) & 0xff;
  }
  for (const name of ['zero', 'ramp', 'signed']) {
    const dest = new Uint8Array(FRAME_LEN);
    warp(src, maps[name], dest);
    const want = read(`${P2}/warp/${name}.bin`);
    // the last row reads map words past the 320x200 field, where the demo reads its own heap;
    // compare the 199 rows the map covers, and the source reads past 64,000 (the probe's heap is
    // zero there, and so is this port's)
    const [n, first] = diff(dest.subarray(0, MAP_H * 320 - 320), want.subarray(0, MAP_H * 320 - 320));
    check(`warp, ${name} map`, n === 0, `${n} bytes differ, first ${first}`);
  }
}

// ---- 0x42580d, the shade
if (fs.existsSync(P2 + '/shade.bin')) {
  const frame = new Uint8Array(0x3a980);
  for (let k = 0; k < frame.length; k++) frame[k] = (k * 11) & 0xff;
  shade(frame);
  const want = read(P2 + '/shade.bin');
  const [n, first] = diff(frame.subarray(0, FRAME_LEN), want);
  check('shade', n === 0, `${n} bytes differ, first ${first}`);
}

// ---- 0x4257be, the plate (the source is zero in the probe, so this checks the offsets)
if (fs.existsSync(P2 + '/plate000.bin')) {
  const plate = read(P2 + '/platesrc.bin');
  for (const [name, scroll, used] of [['plate000.bin', 0, 1], ['plate001.bin', 1, 2], ['platebb.bin', 0x2bb, 0]]) {
    if (!fs.existsSync(P2 + '/' + name)) continue;
    const frame = new Uint8Array(0x3a980);
    for (let k = 0; k < frame.length; k++) frame[k] = (k * 11) & 0xff;
    plateAdd(frame, plate, used);
    const want = read(P2 + '/' + name);
    const [n, first] = diff(frame.subarray(0, FRAME_LEN), want);
    check(`plate, scroll counter ${scroll} -> ${used}`, n === 0, `${n} bytes differ, first ${first}`);
  }
}

// ---- 0x426634, the line drawer, against re/wireprobe.py's direct calls
const W = process.env.WPROBE || process.env.HOME + '/tmp/claude/ad2/wireprobe';
if (fs.existsSync(W + '/lines.json')) {
  const cases = JSON.parse(fs.readFileSync(W + '/lines.json', 'utf8'));
  let wireOk = 0;
  for (const c of cases) {
    const f = new Uint8Array(FRAME_LEN);
    drawLine(f, c.x0, c.y0, c.x1, c.y1);
    const want = read(`${W}/${String(c.i).padStart(2, '0')}.bin`);
    const [n] = diff(f, want);
    if (n === 0) wireOk++;
    else console.log(`  line ${c.i} (${c.x0},${c.y0})-(${c.x1},${c.y1}): ${n} bytes differ`);
  }
  check(`line drawer, ${cases.length} cases`, wireOk === cases.length, `${wireOk}/${cases.length}`);
}

// ---- 0x4040e8, the metaball, against re/o5probe2.py's direct calls
const mtPath = DATA + 'order5/mcube.bin';
if (fs.existsSync(mtPath) && fs.existsSync(P2 + '/morph/00.bin')) {
  const tables = read(mtPath);
  check('mcube.bin is the edge and triangle tables', tables.length === TABLE_LEN,
    `${tables.length}`);
  const names = fs.readdirSync(P2 + '/morph').filter((n) => /^\d\d\.json$/.test(n)).sort();
  let morphOk = 0;
  for (const name of names) {
    const m = JSON.parse(fs.readFileSync(`${P2}/morph/${name}`, 'utf8'));
    const mb = new Metaball(tables);
    mb.g74 = 0;                             // what the probe writes before each call
    mb.g80 = 20;
    const f = new Uint8Array(FRAME_LEN);
    mb.draw(f, f32(m.t), m.c124);
    const want = read(`${P2}/morph/${name.slice(0, 2)}.bin`);
    const [n, first] = diff(f, want.subarray(0, FRAME_LEN));
    if (n === 0) morphOk++;
    else console.log(`  morph ${name} (t ${m.t}, mode ${m.c124}): ${n} bytes differ, first ${first}`
      + ` (y ${Math.floor(first / 320)}, x ${first % 320})`);
    if (name === '00.json') {
      // the lazy field: every cell the demo computed has a value, and no other cell does
      const dump = read(P2 + '/morph/00.field');
      const dv = new Float32Array(dump.buffer, dump.byteOffset, GRID_LEN);
      let cellBad = 0, near = 0;
      for (let i = 0; i < GRID_LEN; i++) {
        if ((dv[i] === 0) !== (mb.field[i] === 0)) cellBad++;
        else if (dv[i] !== 0 && dv[i] !== mb.field[i]) near++;
      }
      check('metaball field: the cells the demo computed', cellBad === 0, `${cellBad} differ`);
      check('metaball field: values within one rounding step', near < 500, `${near} differ in the last bit`);
    }
  }
  check(`metaball, ${names.length} cases`, morphOk === names.length, `${morphOk}/${names.length} exact`);
}

// ---- the whole chain, from the demo's own timeline (re/o5stages.py)
const S = process.env.O5STAGES || process.env.HOME + '/tmp/claude/ad2/o5stages';   // re/o5stages.py OUTDIR [NPRESENTS]
if (fs.existsSync(S + '/meta.json')) {
  const meta5 = JSON.parse(fs.readFileSync(S + '/meta.json', 'utf8'));
  const names = meta5.filter((m) => fs.existsSync(`${S}/${m.k}/blit.bin`) && fs.existsSync(`${S}/${m.k}/frame.bin`));
  if (names.length) {
    const map = read(S + '/map.bin');
    const plate = read(S + '/platesrc.bin');
    const tables = read(DATA + 'order5/mcube.bin');
    const blitSrc = read(DATA + 'order5/blit.bin');
    const SU = process.env.O5SETUP || S;
    if (fs.existsSync(SU + '/setup_blitsrc.bin')) {
      const [n, first] = diff(blitSrc, read(SU + '/setup_blitsrc.bin'));
      check('order5/blit.bin is the dumped 0x7f2a28', n === 0, `${n} bytes differ, first ${first}`);
    } else {
      console.log(`skip order5/blit.bin vs the dump: no ${SU}/setup_blitsrc.bin`);
    }
    // the warp never writes dest[0] (left over from the present before).  Its last row reads
    // map words past the 320x200 field, so without the dumped 640-byte heap tail only rows
    // 0..198 can be compared; with `order5/map_tail.bin` the whole frame is in scope.
    const mapTail = fs.existsSync(DATA + 'order5/map_tail.bin')
      ? read(DATA + 'order5/map_tail.bin') : null;
    const diffRest = (a, b) => {
      let c = 0, first = -1;
      const end = mapTail ? Math.min(a.length, b.length) : Math.min(a.length, 199 * 320);
      for (let i = 1; i < end; i++) if (a[i] !== b[i]) { c++; if (first < 0) first = i; }
      return [c, first];
    };
    const count = (f, name, k, label) => {
      const want = read(`${S}/${k}/${name}`);
      const [n, first] = diffRest(f.subarray(0, FRAME_LEN), want);
      if (n) console.log(`  present ${k} ${label}: ${n} bytes differ, first ${first}`);
      return n === 0;
    };
    const countExact = (f, name, k, label) => {
      const want = read(`${S}/${k}/${name}`);
      const [n, first] = diff(f.subarray(0, FRAME_LEN), want);
      if (n) console.log(`  present ${k} ${label}: ${n} bytes differ, first ${first}`);
      return n === 0;
    };
    let chainOk = 0;
    let prev = null;
    let glow = 0;                            // [0x876514] = 0 at the order's setup
    for (const m of names) {
      const k = m.k;
      const blit = new Uint8Array(FRAME_LEN);
      glow = glowFor(m.row, glow);
      blitStage(blit, blitSrc, f32(m.t), glow);
      let good = countExact(blit, 'blit.bin', k, 'blit');
      const f = new Uint8Array(FRAME_LEN);
      warp(blit, map, f, mapTail);
      good = count(f, 'warp.bin', k, 'warp') && good;
      const mb = new Metaball(tables);
      if (prev === null) { mb.g74 = 0; mb.g80 = 20; }       // 0x4040a6 starts the phases
      else { mb.g74 = f32(prev.g74); mb.g80 = f32(prev.g80); }
      mb.draw(f, f32(m.t), m.c124);
      good = count(f, 'morph.bin', k, 'morph') && good;
      shade(f);
      good = count(f, 'shade.bin', k, 'shade') && good;
      plateAdd(f, plate, m.scroll & 0xffff);                   // 0x4257be increments before use
      good = count(f, 'plate.bin', k, 'plate') && good;
      good = count(f, 'frame.bin', k, 'frame') && good;
      if (good) chainOk++;
      prev = m;
    }
    check(`whole chain from the six blits, ${names.length} presents `
      + (mapTail ? '(whole frames)' : '(rows 0-198)'),
      chainOk === names.length, `${chainOk}/${names.length} exact`);
  } else {
    console.log(`skip whole chain: no present dumps under ${S} (run re/o5stages.py)`);
  }
} else {
  console.log(`skip whole chain: no ${S}/meta.json (run re/o5stages.py ${S} 4)`);
}

process.exit(ok ? 0 : 1);
