// node web/tools/test-order3.mjs : check the sprite/mosaic order (web/js/scenes/order03.js)
// against frames dumped by re/o3probe.py.
//
//   PROBE=~/tmp/claude/ad2/o3probe6 node tools/test-order3.mjs
//
// o3probe writes, for presents of that order (its present returns to 0x406081),
//   pNNNNN/mosaic.bin    [0x865110], the warp's source (65,536 bytes)
//   pNNNNN/page.bin      [0x865114], the warp's destination, which 0x401180 then dithers
//   pNNNNN/pretile.bin   the frame [0x8764f0] as 0x41a4b6 saw it
//   pNNNNN/sprite.bin    the 80x50 sprite 0x41a500 it built
//   pNNNNN/prebright.bin the frame after the 13 adds, before the brightness pass
//   pNNNNN/frame.bin     the presented frame
//   pNNNNN/overlay.bin   the text plate 0x6efa28 that is added at frame offset 0x6a88
//   tab1.bin / tab2.bin  the two warp tables (640x400 words at 0x5885f8, 65,536 words at 0x6055f8)
// and meta.json with {n, ret, row, flag, level, pages, cur, win, t, dh, dl, d2, arg, src, dst}
// per present of the whole run.
import fs from 'fs';
import { spriteFromMask } from '../js/effects/zoom.js';
import { watcomNoise, advance, NOISE_STEP, NOISE_WRAP } from '../js/effects/noise.js';
import { OvlArchive } from '../js/data/ovl.js';
import {
  warpPage, warpParams, ditherPage, applyMosaicTiles, applyMosaicStrip, mosaicBrightness,
  Order3Scene, MOSAIC_TILES, STRIP_LEN, MAP_LEN, MAP2_LEN, buildWarpMap,
} from '../js/scenes/order03.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const DATA = new URL('../data/order3/', import.meta.url).pathname;
const read = (p) => new Uint8Array(fs.readFileSync(p));
const STRIP = read(DATA + 'strip.bin');
if (STRIP.length !== STRIP_LEN) throw new Error(`strip.bin is ${STRIP.length}, want ${STRIP_LEN}`);

const PROBE = process.env.PROBE || process.env.HOME + '/tmp/claude/ad2/o3probe6';
const diff = (a, b, n = a.length) => {
  let c = 0, first = -1;
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) { c++; if (first < 0) first = i; }
  return [c, first];
};

const ARC = new OvlArchive(new Uint8Array(fs.readFileSync(ROOT + 'ad2.dat')));

// ---- the warp tables
const hasTables = fs.existsSync(PROBE + '/tab1.bin') && fs.existsSync(PROBE + '/tab2.bin');
if (!hasTables) console.log(`no tab1.bin/tab2.bin in ${PROBE}; burning in on the tiles only`);
let map = null, tab = null, t2n = 0, mapBuilt = null;
if (hasTables) {
  const tab1raw = fs.readFileSync(PROBE + '/tab1.bin');
  const tab2raw = fs.readFileSync(PROBE + '/tab2.bin');
  if (tab1raw.length !== MAP_LEN * 2) throw new Error(`tab1.bin is ${tab1raw.length}, want ${MAP_LEN * 2}`);
  if (tab2raw.length !== MAP2_LEN * 2) throw new Error(`tab2.bin is ${tab2raw.length}, want ${MAP2_LEN * 2}`);
  map = new Uint16Array(tab1raw.buffer, tab1raw.byteOffset, MAP_LEN);
  tab = new Uint16Array(tab2raw.buffer, tab2raw.byteOffset, MAP2_LEN);

  // table 2 is archive entry 0 (it lands at 0x6055f8 when the archive is decoded)
  const entry0 = ARC.decode(0);
  [t2n] = diff(entry0, tab2raw);
  console.log(`archive entry 0 (${entry0.length} bytes) vs tab2.bin: ${t2n} bytes differ`);
  for (const name of ['warp1.bin', 'warp2.bin']) {
    if (fs.existsSync(DATA + name)) {
      const [n] = diff(read(DATA + name), read(PROBE + '/tab' + (name === 'warp1.bin' ? 1 : 2) + '.bin'));
      console.log(`${name} vs the probe dump: ${n} bytes differ`);
    } else {
      console.log(`${name}: missing (python3 re/mkorder3data.py ${PROBE})`);
    }
  }

  // the builder of the 640x400 map (0x40219a), against the shipped map
  if (fs.existsSync(DATA + 'warp1.bin')) {
    const built = buildWarpMap();
    const [bn, bf] = diff(new Uint8Array(built.buffer), read(DATA + 'warp1.bin'));
    console.log(`buildWarpMap (0x40219a) vs warp1.bin: ${bn} bytes differ`);
    if (bn) console.log(`  first at word ${bf >> 1} (row ${(bf >> 1) / 640 | 0}, column ${(bf >> 1) % 640})`);
    mapBuilt = bn === 0;
  }
}

// ---- the frames
const meta = JSON.parse(fs.readFileSync(`${PROBE}/meta.json`, 'utf8'));
const frames = [];
for (const m of meta) {
  const d = `${PROBE}/p${String(m.n).padStart(5, '0')}`;
  if (fs.existsSync(`${d}/frame.bin`)) frames.push({
    m,
    pre: read(`${d}/pretile.bin`),
    sprite: read(`${d}/sprite.bin`),
    frame: read(`${d}/frame.bin`),
    page: fs.existsSync(`${d}/page.bin`) ? read(`${d}/page.bin`) : null,
    mosaic: fs.existsSync(`${d}/mosaic.bin`) ? read(`${d}/mosaic.bin`) : null,
    prebright: fs.existsSync(`${d}/prebright.bin`) ? read(`${d}/prebright.bin`) : null,
  });
}
console.log(`mosaic presents dumped: ${frames.length}`);
let win = 0;                                   // the window the present's dither used
if (!frames.length) { console.log('no frames yet (o3probe still running?)'); process.exit(0); }

const noise = watcomNoise();
let warpOk = 0, warpN = 0, ditherOk = 0, ditherN = 0, srcOk = 0, srcChecked = false;
let spriteOk = 0, tileOk = 0, glowOk = 0, glowN = 0, flagOk = 0;
let flag = 0;                                  // [0x87650c] as the loop enters the present
for (const f of frames) {
  const m = f.m;

  // 0. the warp's source page is archive entry 2 at 0x7d2a28 (the order sets [0x865110] =
  // 0x7d2a28 at 0x405cf8)
  if (f.mosaic && !srcChecked) {
    srcChecked = true;
    const [n] = diff(f.mosaic, ARC.decode(2));
    if (n === 0) srcOk++;
    else console.log(`warp source vs archive entry 2: ${n} bytes differ`);
  }

  // 1. the warp (0x41996c), with the two scroll bytes from warpParams(t)
  if (f.mosaic && f.page && hasTables && m.dh !== undefined) {
    warpN++;
    const f32 = new Float32Array(new Uint32Array([m.t]).buffer)[0];
    const p = warpParams(f32);
    const out = warpPage(f.mosaic, map, tab, m.dh, m.dl);
    const [n, first] = diff(out, f.page);
    if (n === 0 && p.dh === m.dh && p.dl === m.dl) warpOk++;
    else console.log(`present ${m.n}: warp, ${n} bytes differ, first ${first}`
      + ` at y ${Math.floor(first / 320)}, x ${first % 320};`
      + ` scroll is ${m.dh}:${m.dl}, warpParams(t ${f32}) gives ${p.dh}:${p.dl}`);
  }

  // 2. the noise pass (0x401180, mode 3).  The order sets [0x87646c] = 0 when it starts
  // (0x405d02) and 0x401187 adds 0x367 after every pass, resetting to 0 when it reaches 0xfa00
  // (a reset, not a wrap: the run of passes restarts at 0).  `win` follows that from the
  // order's first present, and the dumped [0x87646c] must be one step further on.
  if (f.page && m.win !== undefined) {
    ditherN++;
    if (m.win !== advance(win)) console.log(`present ${m.n}: window is ${m.win}, port says ${advance(win)}`);
    const [n, firstByte] = diff(ditherPage(f.page, noise, win), f.pre);
    if (n === 0) ditherOk++;
    else console.log(`present ${m.n}: dither, ${n} bytes differ, first ${firstByte}`);
  }

  // 3. the sprite (0x41a4b6)
  const [sn, sf] = diff(spriteFromMask(f.pre), f.sprite);
  if (sn === 0) spriteOk++;
  else console.log(`present ${m.n}: sprite 0x41a4b6, ${sn} bytes differ, first ${sf}`);

  win = advance(win);                          // 0x401187, after the pass

  // 4. the 13 adds, the brightness pass and the plate
  const out = Uint8Array.from(f.pre);
  applyMosaicTiles(out, m.row, f.sprite);
  let tn, tf;
  if (f.prebright) {
    [tn, tf] = diff(out, f.prebright);          // the tiles alone, before the brightness pass
  } else {
    applyMosaicStrip(out, STRIP);
    [tn, tf] = diff(out, f.frame);
  }
  if (tn !== 0) {
    console.log(`present ${m.n} (row ${m.row}): tiling, ${tn} bytes differ, first ${tf}`
      + ` at y ${Math.floor(tf / 320)}, x ${tf % 320}`);
  }
  if (f.prebright) {
    glowN++;
    flag = mosaicBrightness(out, m.row, m.pages, m.cur, flag);
    if (m.flag === flag) flagOk++;
    else console.log(`present ${m.n}: flag 0x87650c is ${m.flag}, port says ${flag}`);
    if (tn === 0) {
      applyMosaicStrip(out, STRIP);
      const [gn, gf] = diff(out, f.frame);
      if (gn === 0) { tileOk++; glowOk++; }
      else console.log(`present ${m.n} (row ${m.row}, pages ${m.pages}/${m.cur}): brightness+plate,`
        + ` ${gn} bytes differ, first ${gf}`);
    }
  } else if (tn === 0) {
    tileOk++;
    glowOk++;
  }
}

// 5. the whole chain the player runs: the shipped assets plus Order3Scene, from the order's
// first present, must reproduce every dumped frame byte for byte (source page = archive
// entry 2, so nothing comes from the probe except the two tables and the rows).
let sceneOk = 0, sceneN = 0;
if (fs.existsSync(DATA + 'source.bin')) {
  const source = read(DATA + 'source.bin');
  const sc = new Order3Scene({
    source,
    map: new Uint16Array(read(DATA + 'warp1.bin').buffer, 0, MAP_LEN),
    tab: new Uint16Array(read(DATA + 'warp2.bin').buffer, 0, MAP2_LEN),
    strip: STRIP,
  });
  let gflag = 0;
  const f32 = (u) => new Float32Array(new Uint32Array([u >>> 0]).buffer)[0];
  for (const f of frames) {
    const m = f.m;
    let glow = 0;
    if (m.pages !== m.cur && m.row >= 0x30) { glow = (m.row - 0x30) << 4; gflag = 1; }
    if (gflag === 1 && m.pages !== m.cur && m.row === 0) glow = 0xff;
    sceneN++;
    const [n, firstByte] = diff(sc.render(m.row, glow, f32(m.t)).pixels, f.frame);
    if (n === 0) sceneOk++;
    else console.log(`present ${m.n}: scene frame, ${n} bytes differ, first ${firstByte}`);
  }
  console.log(`Order3Scene (archive entry 2 + warp1/warp2/strip): ${sceneOk}/${sceneN} frames exact`);
} else {
  console.log(`source.bin missing (node tools/mkscenes.mjs); scene check skipped`);
}

const rows = [...new Set(frames.map((f) => f.m.row))];
console.log(`rows dumped: ${rows.join(', ')}; tiles in the table: ${MOSAIC_TILES.length + 1}`);
if (srcChecked) console.log(`warp source is archive entry 2: ${srcOk ? 'exact' : 'DIFFERS'}`);
if (warpN) console.log(`warp 0x41996c: ${warpOk}/${warpN} pages exact`);
if (ditherN) console.log(`dither 0x401180 mode 3: ${ditherOk}/${ditherN} frames exact`);
console.log(`sprite 0x41a4b6: ${spriteOk}/${frames.length} exact`);
if (glowN) console.log(`13 adds 0x41a487 + brightness + plate 0x41873d: ${glowOk}/${glowN} frames exact;`
  + ` flag 0x87650c: ${flagOk}/${glowN}`);
console.log(`13 adds + plate: ${tileOk}/${frames.length} frames exact`);
const ok = warpOk === warpN && ditherOk === ditherN && spriteOk === frames.length
  && tileOk === frames.length && flagOk === glowN && t2n === 0 && srcOk === 1
  && mapBuilt !== false && (!sceneN || sceneOk === sceneN);
if (!hasTables) console.log('warp/dither not checked: no tables in this probe dump');
process.exit(ok ? 0 : 1);
