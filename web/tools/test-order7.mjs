// node web/tools/test-order7.mjs : check order 7's first-stage port against re/o7probe.py.
//
//   python3 re/o7probe.py ~/tmp/claude/ad2/o7probe
//   PROBE=~/tmp/claude/ad2/o7probe node web/tools/test-order7.mjs
//
// o7probe calls the three routines of the order's first stage directly in the harness:
//   lens/NN.bin   0x4046eb's 320 offsets at 0x842428, angles 0 / 12.5 / -40.25 / 400
//   src.bin       the source page the warp cases read
//   init.bin      the destination pattern each case starts from
//   warp/NN.bin   the frame after 0x42595c (the warp and 0x4259c3's border)
//   fade/NN.bin   four 0x418759 calls, levels 0 / 37 / 255 / 300 (300 is clamped to 255)
//   sprite.bin    the 32x32 sheet at 0x425b39
//   blit/NN.bin   nine direct 0x425f4e calls, positions covering every clip branch
//   walk/NN.bin   one 0x425a45 run and one 0x425ab6 run over the synthetic scripts in meta.json
import fs from 'fs';
import {
  lensTable, lensWarp, subtractFade, spriteBlit, spriteStart, spriteScript,
  Order7Scene, LENS_LEN, FRAME_LEN,
} from '../js/scenes/order07.js';

const DATA = new URL('../data/', import.meta.url).pathname;
const PROBE = process.env.PROBE || process.env.HOME + '/tmp/claude/ad2/o7probe';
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
const src = read(PROBE + '/src.bin');
const init = read(PROBE + '/init.bin');
check('src.bin is the probe source', src.length === 0x14000);
check('init.bin is the 64,000-byte frame pattern', init.length === FRAME_LEN);

// ---- 0x4046eb, the lens table
let lensOk = 0;
for (const [i, angle] of meta.angles.entries()) {
  const id = String(i).padStart(2, '0');
  const raw = read(`${PROBE}/lens/${id}.bin`);
  const want = new Int32Array(raw.buffer, raw.byteOffset, raw.length >> 2);
  const got = lensTable(Math.fround(angle));
  let bad = 0, first = -1;
  for (let k = 0; k < LENS_LEN; k++) {
    if (got[k] !== want[k]) { bad++; if (first < 0) first = k; }
  }
  if (bad === 0 && got.length === want.length) lensOk++;
  else console.log(`  lens ${i} (angle ${angle}): ${bad} entries differ, first ${first}`
    + ` (${got[first]} want ${want[first]})`);
}
check(`lens table 0x4046eb, ${meta.angles.length} angles`, lensOk === meta.angles.length,
  `${lensOk}/${meta.angles.length} exact`);

// ---- 0x42595c + 0x4259c3, the warp and its border
// The warp reads a word at index <= 0xfa00, so its source must hold 0xfa02 bytes.
check('the warp never reads past 0xfa00 of the source',
  meta.warp.every((c) => c.maxread <= 0xfa00),
  meta.warp.map((c) => c.maxread.toString(16)).join(','));

const frame = new Uint8Array(FRAME_LEN);
let warpOk = 0;
for (const c of meta.warp) {
  const id = String(c.i).padStart(2, '0');
  frame.set(init);
  lensWarp(frame, src, lensTable(Math.fround(c.angle)));
  const [n, first] = diff(frame, read(`${PROBE}/warp/${id}.bin`));
  if (n === 0) warpOk++;
  else console.log(`  warp ${c.i} (angle ${c.angle}): ${n} bytes differ, first at ${first}`
    + ` (y ${Math.floor(first / 320)}, x ${first % 320})`);
}
check(`lens warp 0x42595c + border 0x4259c3, ${meta.warp.length} cases`,
  warpOk === meta.warp.length, `${warpOk}/${meta.warp.length} exact`);

// ---- 0x418759, the subtract fade
let fadeOk = 0;
for (const c of meta.fade) {
  const id = String(c.i).padStart(2, '0');
  frame.set(init);
  subtractFade(frame, c.level);
  const [n, first] = diff(frame, read(`${PROBE}/fade/${id}.bin`));
  if (n === 0) fadeOk++;
  else console.log(`  fade ${c.i} (level ${c.level}): ${n} bytes differ, first at ${first}`);
}
check(`subtract fade 0x418759, ${meta.fade.length} levels`, fadeOk === meta.fade.length,
  `${fadeOk}/${meta.fade.length} exact`);

// ---- 0x425f4e, the sprite blit
const sheet = read(DATA + 'order7/sprite.bin');
check('order7/sprite.bin is the 1,024-byte sheet at 0x425b39', sheet.length === 0x400);
const [sh] = diff(sheet, read(PROBE + '/sprite.bin'));
check('order7/sprite.bin is the probe\'s sheet', sh === 0, `${sh} bytes differ`);
let blitOk = 0;
for (const [i, [x, y]] of meta.blits.entries()) {
  const id = String(i).padStart(2, '0');
  frame.set(init);
  spriteBlit(frame, 0, sheet, x, y);
  const [n, first] = diff(frame, read(`${PROBE}/blit/${id}.bin`));
  if (n === 0) blitOk++;
  else console.log(`  blit ${i} (${x},${y}): ${n} bytes differ, first at ${first}`
    + ` (y ${Math.floor(first / 320)}, x ${first % 320})`);
}
check(`sprite blit 0x425f4e, ${meta.blits.length} positions`, blitOk === meta.blits.length,
  `${blitOk}/${meta.blits.length} exact`);

// ---- 0x425a45 / 0x425ab6, the two walkers
const words = (recs) => {
  const b = new Uint8Array(recs.length * 4);
  const dv = new DataView(b.buffer);
  recs.forEach(([x, y], k) => { dv.setUint16(k * 4, x, true); dv.setUint16(k * 4 + 2, y, true); });
  return new Uint16Array(b.buffer);
};
const wordsA = words(meta.scriptA);
const wordsB = words(meta.scriptB);
const stateA = spriteStart(0);
const stateB = spriteStart(0);
// the probe records the walker's byte pointer; the port indexes words from the script start
const wp = (addr, base) => (addr - base) / 2;
let walkOk = 0;
for (const c of meta.walk) {
  const id = String(c.i).padStart(2, '0');
  const base = c.who === 'A' ? meta.scriptAAddr : meta.scriptBAddr;
  frame.set(init);
  const st = c.who === 'A' ? stateA : stateB;
  spriteScript(frame, 0, sheet, c.who === 'A' ? wordsA : wordsB, st);
  const [n, first] = diff(frame, read(`${PROBE}/walk/${id}.bin`));
  if (n === 0 && st.cur === wp(c.after, base)) walkOk++;
  else console.log(`  walk ${c.i} (${c.who}): ${n} bytes differ, first at ${first}`
    + ` pointer ${st.cur} want ${wp(c.after, base)} (${c.after.toString(16)})`);
}
check(`sprite walkers 0x425a45 / 0x425ab6, ${meta.walk.length} runs`,
  walkOk === meta.walk.length, `${walkOk}/${meta.walk.length} exact`);

// ---- the archive blocks the order's loop reads (re/o7probe2.py dumps those addresses)
const P2 = process.env.PROBE2 || process.env.HOME + '/tmp/claude/ad2/o7probe2';
const p2 = (name) => read(`${P2}/${name}`);
if (fs.existsSync(P2 + '/meta.json')) {
  const shipped = [
    ['order7/scriptA.bin', 'scriptA.bin', 'archive call 23 (entry 22) at 0x6842e0'],
    ['order7/scriptB.bin', 'scriptB.bin', 'archive call 24 (entry 23) at 0x6e9a10'],
    ['order7/addA.bin', 'addA.bin', 'archive call 25 (entry 24) at 0x69b210'],
    ['order7/addB.bin', 'addB.bin', 'archive call 26 (entry 25) at 0x743328'],
    ['order7/plateA.bin', 'plateA.bin', 'archive call 27 (entry 26) at 0x6ed4a8'],
    ['order7/plateB.bin', 'plateB.bin', 'archive call 28 (entry 27) at 0x6f1fa8'],
  ];
  for (const [rel, dump, what] of shipped) {
    const a = read(DATA + rel);
    const [n, first] = diff(a, p2(dump));
    check(`${rel} is ${what}, ${a.length} bytes`, n === 0 && a.length === p2(dump).length,
      `${n} bytes differ, first ${first}`);
  }
  const terrain = fs.existsSync(DATA + 'order7/terrain.bin') ? read(DATA + 'order7/terrain.bin') : null;
  check('order7/terrain.bin is the height and shade maps (re/mkorder7data.py)',
    terrain !== null && terrain.length === 0x20000);

  const meta2 = JSON.parse(fs.readFileSync(P2 + '/meta.json', 'utf8'));
  const f32b = (u) => new Float32Array(new Uint32Array([u >>> 0]).buffer)[0];
  const pad = (n) => String(n).padStart(2, '0');
  // 0x5866b8 is 4,000 16-bit words; leftBand (0x42512e) reads it as words
  const bandMapRaw = p2('band_map.bin');
  const bandMap = new Int16Array(bandMapRaw.buffer, bandMapRaw.byteOffset, bandMapRaw.length >> 1);
  const scene = new Order7Scene({
    tex6: read(DATA + 'order1/tex.bin'),
    texmap: read(DATA + 'order1/texmap.bin'),
    page7: read(DATA + 'order1/page7.bin'),
    bandTex: read(DATA + 'order3/source.bin'),
    bandMap,
    bandSine: p2('band_sine.bin'),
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
  });

  // ---- phase A
  const aCases = meta2.filter((m) => m.phase === 'A');
  let aOk = 0;
  for (const m of aCases) {
    const got = scene.renderA(m.row, m.pages, f32b(m.t));
    const [n, first] = diff(got, p2(`a${pad(m.n)}/frame.bin`));
    if (n === 0) aOk++;
    else console.log(`  phase A present ${m.n} (row ${m.row}, pages ${m.pages}, glow ${m.glow}):`
      + ` ${n} bytes differ, first ${first} (y ${Math.floor(first / 320)}, x ${first % 320})`);
  }
  check(`phase A loop 0x406d23, ${aCases.length} presents`, aOk === aCases.length,
    `${aOk}/${aCases.length} exact`);

  // ---- phase B (its setup runs in the probe as phase A's fall-through)
  const bCases = meta2.filter((m) => m.phase === 'B');
  if (bCases.length) scene.setupB(bCases[0].cur);
  let bOk = 0;
  for (const m of bCases) {
    const got = scene.renderB(m.row, m.pages, f32b(m.t));
    const [n, first] = diff(got, p2(`b${pad(m.n)}/frame.bin`));
    if (n === 0) bOk++;
    else console.log(`  phase B present ${m.n} (row ${m.row}, pages ${m.pages}, glow ${m.glow}):`
      + ` ${n} bytes differ, first ${first} (y ${Math.floor(first / 320)}, x ${first % 320})`);
  }
  check(`phase B loop 0x4072c6, ${bCases.length} presents`, bOk === bCases.length,
    `${bOk}/${bCases.length} exact`);
} else {
  console.log(`skip the phase A/B frames: no ${P2}/meta.json (run re/o7probe2.py)`);
}

console.log(ok ? 'all order-7 checks passed' : 'order-7 checks FAILED');
process.exit(ok ? 0 : 1);
