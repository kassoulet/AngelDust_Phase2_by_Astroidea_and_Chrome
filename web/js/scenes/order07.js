// Order 7 of angeldust2, first stage.
//
// Order 7's setup is 0x406c57 and its first phase's loop runs 0x406d23..0x4072c0, presenting
// [0x8764f0] at 0x40727a.  Per present the loop:
//
//   row keys (0x406d39): rows 3, 0xa, 0xe, 0x13, 0x19, 0x1d, 0x23, 0x2b, 0x33, 0x3c set the
//            glow to 200 when pages == cur; 0x407cec/0x407cfe subtract 25 / 50 when it is
//            above 0 (same shape as order 6's keys)
//   angle = trunc((400 - 2*glow) * sin(t/10))        stored as float32
//   0x4046eb(angle)     the lens table at 0x842428
//   0x41872a            clear [0x8764f0]
//   0x41a0e0            order 1's rotozoom page ([0x8764f4] + 0x1f400), already ported
//   0x42595c            warp [0x8764b8] into [0x8764bc] = the frame, then the 0xc8 border
//   adds 0x69b210 / 0x743328 at frame + 0x2580 / + 0xa280 (0x41873d) when pages == cur and the
//            glow is not 0, and 0x425a45 / 0x425ab6 sprite-script steps while [0x87c11e] == 0
//   0x418759            subtract fade by [0x876514]
//   present [0x8764f0]; 0x409095 (palette step, not part of the frame)
//
// This module holds the primitives the probe checks (re/o7probe.py): the lens table, the warp
// with its border, the subtract fade, and the sprite script walkers with their 32x32 additive
// blit - and the two loops themselves (re/o7probe2.py drives them): Order7PhaseA and
// Order7PhaseB, with the height-field terrain (0x402fca / 0x402dd4 / 0x402bc9) phase B needs.

import { Rotozoom, SCRATCH } from './order01.js';
import { leftBand, leftBandStep, leftBandStart } from './order06.js';
import { clear, addBuffers, scaleBlitAdd } from '../effects/zoom.js';
import { rowTable, warp, buildPolarMap, buildWarpTable } from '../effects/polar.js';

export const FRAME_W = 320;
export const FRAME_LEN = 0xfa00;

// 0x4046eb's constants: A = 0x415598, B = 0x41559c, C = the double at 0x4155a4, D = 0x4155ac.
export const LENS_A = 14;
export const LENS_B = 100;
export const LENS_C = 10;
export const LENS_D = 12;
export const LENS_LEN = 320;
export const LENS_ADDR = 0x842428;

// x87 `fistp` to a 32-bit integer: out of range or NaN stores the integer indefinite.
function fistp32(v) {
  if (!Number.isFinite(v)) return -2147483648;
  const t = Math.trunc(v);
  if (t < -2147483648 || t > 2147483647) return -2147483648;
  return t;
}

// 0x4046eb(angle): 320 offsets, one per row and one per column of the warp.
// The x87 control word is 0x027f (53-bit precision), so every step is a double.
export function lensTable(angle) {
  const tA = Math.fround(angle / LENS_A);      // `fstp dword [ebp-4]`
  const tB = angle / LENS_B;
  const tab = new Int32Array(LENS_LEN);
  for (let i = 0; i < LENS_LEN; i++) {
    let v = i / LENS_D;                        // fild i; fdiv 12
    v = v - tA;                                // fsub
    v = Math.sin(v);
    v = v * LENS_C;
    v = v / tB;
    tab[i] = fistp32(v);
  }
  return tab;
}

// 0x42595c: rows 10..0xbd, columns 10..0x135 step 2.  The source index is compared
// unsigned against 0xfa00 and the source is read as a word, so a word at index 0xfa00 is
// still read (two bytes past a 64,000-byte page).
export function lensWarp(dst, src, tab, dstOff = 0, srcOff = 0) {
  for (let row = 10; row < 0xbe; row++) {
    const ry = (tab[row] + row) | 0;
    for (let col = 10; col < 0x136; col += 2) {
      const cx = (tab[col] + col) | 0;
      const idx = (Math.imul(ry, FRAME_W) + cx) | 0;
      if ((idx >>> 0) <= FRAME_LEN) {
        const d = dstOff + row * FRAME_W + col;
        dst[d] = src[srcOff + idx];
        dst[d + 1] = src[srcOff + idx + 1];
      }
    }
  }
  lensBorder(dst, dstOff);
}

// 0x4259c3: four lines of 0xc8 - verticals at row 10 columns 10 and 310, horizontals of 300
// bytes at rows 10 and 189.
export const LENS_BORDER = 0xc8;

export function lensBorder(dst, dstOff = 0) {
  for (let r = 0; r < 0xb4; r++) {
    dst[dstOff + 0xc8a + r * FRAME_W] = LENS_BORDER;
    dst[dstOff + 0xdb6 + r * FRAME_W] = LENS_BORDER;
  }
  for (let i = 0; i < 0x12c; i++) {
    dst[dstOff + 0xc8a + i] = LENS_BORDER;
    dst[dstOff + 0xec4a + i] = LENS_BORDER;
  }
}

// 0x418759(dst, level): subtract, clamped at 0; the level is clamped to 0xff first.
export function subtractFade(dst, level, dstOff = 0) {
  const lvl = level > 0xff ? 0xff : level;
  for (let i = 0; i < FRAME_LEN; i++) {
    const v = dst[dstOff + i] - lvl;
    dst[dstOff + i] = v < 0 ? 0 : v;
  }
}

// The sprite sheet: 32x32 bytes of 2-bit values at 0x425b39, up to 0x425f39.
export const SPRITE_ADDR = 0x425b39;
export const SPRITE_LEN = 0x400;
export const SPRITE_W = 32;
export const SPRITE_H = 32;

// 0x425f4e: draw the sheet at (x - 16, y - 16) with a saturating add of 4 * the sheet value.
// The routine checks `y - 16` unsigned against 200, then clips: x - 16 in [0, 288] is a plain
// 32-column row, x - 16 in [289, ...] draws 320 - (x - 16) columns and skips the rest of the
// sheet, and x - 16 in [-16, -1] starts the row at column 0 with the sheet advanced.  A more
// negative x (only reachable by calling the blit directly) lays the 32 bytes at the negative
// column and then advances 288 per row, so later rows do land in the frame.
export function spriteBlit(dst, dstOff, sheet, xIn, yIn) {
  const mx = (xIn - 16) | 0;                       // 0x425b29
  const my = (yIn - 16) | 0;                       // 0x425b2d
  if ((my >>> 0) > 0xc8) return;
  let edi = (Math.imul(my, FRAME_W) + mx + dstOff) | 0;
  let edx = (0x140 - mx) | 0;
  let skipSrc = 0, skipDst, start = 0;
  if ((edx >>> 0) >= 0x20) {
    if ((mx >>> 0) < 0xfffffff0) {                 // x - 16 <= -17
      edx = 0x20; skipSrc = 0; skipDst = 0x120;
    } else {                                       // x - 16 in [-16, -1]
      const nx = (-mx) | 0;
      start = nx;
      edi = (Math.imul(my, FRAME_W) + dstOff) | 0;
      edx = (0x20 - nx) | 0;
      skipDst = (0x120 + nx) | 0;
      skipSrc = nx;
    }
  } else {                                         // x - 16 > 288
    skipSrc = (0x20 - edx) | 0;
    skipDst = (0x140 - edx) | 0;
  }
  let si = start, di = edi;
  const lo = dstOff, hi = dstOff + FRAME_LEN;
  for (let r = 0; r < SPRITE_H; r++) {
    for (let c = 0; c < edx; c++) {
      const v = (sheet[si] << 2) & 0xff;
      if (di >= lo && di < hi) {
        const s = dst[di] + v;
        dst[di] = s > 0xff ? 0xff : s;
      }
      si++;
      di = (di + 1) | 0;
    }
    si += skipSrc;
    di = (di + skipDst) | 0;
  }
}

// 0x425a45 (script A) and 0x425ab6 (script B): one call walks the script from the current
// record and draws every record until the terminator (the pointer persists between calls).  The words are little-endian
// (x, y << 1); the *next* record's x is the terminator - 0xfffe stops after skipping six bytes
// (the record that peeked it is not drawn), 0xffff restarts the script from its start.
// `state.start` and `state.cur` are word indices into `words` (the demo keeps byte addresses).
export function spriteStart(start = 0) {
  return { start, cur: start };
}

export function spriteScript(dst, dstOff, sheet, words, state) {
  let cur = state.cur;
  for (;;) {
    if (cur + 2 >= words.length) {           // a port safety guard: the demo would read on
      state.cur = cur;
      return;
    }
    const x = words[cur];
    const y = words[cur + 1] >> 1;
    const peek = words[cur + 2];
    if (peek === 0xffff) { cur = state.start; continue; }
    if (peek === 0xfffe) { state.cur = cur + 3; return; }
    spriteBlit(dst, dstOff, sheet, x, y);
    cur += 2;
  }
}

// a script block as the walker sees it: little-endian (x, y << 1) words
export function scriptWords(bytes) {
  const w = new Uint16Array(bytes.length >> 1);
  for (let i = 0; i < w.length; i++) w[i] = bytes[2 * i] | (bytes[2 * i + 1] << 8);
  return w;
}

// 0x407d10..0x407db4: 160 sprite blits of the same sheet along a spiral, only when the
// sprite flag is on and the glow is 0.  The phase time P = (t + 60)/360/5 and the radius is
// i*0.9, so the sprites march out to 143 pixels on a rotating spiral.
//
//   y = trunc(100 + i*0.9 * cos(i*P*6))        x = trunc(160 + i*0.9 * sin(i*P*6))
//
// [0x8764b4] is the loop counter (also read by the *next* present, but it is reset to 0 at
// 0x407d1d before the loop).
export const RING_N = 0xa0;

export function ringPoint(i, t) {
  const P = ((Math.fround(t) + 60) / 360) / 5;   // three dword divisions
  const r = i * 0.9;                             // fild i; fmul qword 0.9
  const a = i * 6 * P;                           // P * (i * 6), the imul's product
  return { x: Math.trunc(160 + r * Math.sin(a)), y: Math.trunc(100 + r * Math.cos(a)) };
}

export function spriteRing(dst, sheet, t) {
  for (let i = 0; i < RING_N; i++) {
    const p = ringPoint(i, t);
    spriteBlit(dst, 0, sheet, p.x, p.y);
  }
}

// ---------------------------------------------------------------------------------------
// the order itself: setup 0x406c57; phase A 0x406d23..0x4072c0 (present 0x40727a, frame
// [0x8764f0]); phase B 0x4072c6..0x407533 (present 0x40751c, frame [0x8764f0] + 0xfa00).
//
// The two phases share the demo's buffers, so one object holds them:
//
//   f4     [0x8764f4], 240,000 bytes; phase A's rotozoom draws at +0x1f400 and the lens warp
//          reads that page (the setup sets 0x8764b8 to f4 + 0x1f400)
//   buf    [0x8764f0], 128,000 bytes: phase A presents the first 64,000, phase B the second
//
// Both phases start from state the earlier orders leave behind.  Everything phase A derives
// from t is recomputed per present, but the rotozoom's scan offsets 0x41a078 / 0x41a07c are
// only ever moved by 0x41a0e0 itself (-8 / +4 per call, 0x41a428), so a run that starts at
// order 7 with the file's initial 110 / 120 sees 110 - 8k after k presents; `rot.ax78` and
// `rot.ax7c` are the two knobs for a run that inherits another count.

export const A_KEY_GLOW = 200;
export const A_DECAY_SAME = 25;             // pages == cur
export const A_DECAY_OTHER = 50;            // pages != cur
export const A_KEYS_SAME = [0x03, 0x0a, 0x0e, 0x13, 0x19, 0x1d, 0x23, 0x2b, 0x33, 0x3c];
export const A_KEYS_OTHER = [0x00, 0x03, 0x06, 0x08, 0x0b, 0x0e, 0x10, 0x16, 0x1c, 0x20,
  0x23, 0x26, 0x28, 0x2b, 0x2e, 0x30, 0x33, 0x36, 0x38, 0x3b, 0x3e];
export const A_BAND_SAME_OFF = 0x6400;      // 0x407137
export const A_BAND_SAME_SCALE = 2.0;       // 0x415624
export const A_BAND_OTHER_OFF = 0x2580;     // 0x4071e7
export const A_BAND_OTHER_SCALE = 4.0;      // 0x41569c
export const B_PI4 = Math.fround(0.7853981852531433);   // 0x415fb4
export const B_STEP = 0.2;                  // 0x3e4ccccd, the order's t step
export const B_PLATE_OFF = 0x1c200;          // frame + 0xc800 = row 160 of phase B's frame
export const B_PLATE_LEN = 0x2580;
export const B_SCALE = 0x6400;               // 0x402eb7's dividend
export const TERRAIN_FIELD = 0x10000;        // 0x48c338 in the combined buffer
export const TERRAIN_FRAME = 0x20000;        // 0x49c338
// 0x41b4a0 reads src[tab[v]] unchecked and the table's largest entry is 68,824 (0x10cd8):
// 4,824 bytes past the frame, i.e. over the yTop array at 0x4abd38 (+0xfa00) and 3,544 bytes
// past it.  The buffer has to cover that for the port to read what the demo reads.
export const YTOP_OFF = TERRAIN_FRAME + FRAME_LEN;
export const WARP_OVERRUN = 0x11000;
export const TERRAIN_SHADE = 0;              // 0x47c338

// 0x406fad: c2 = trunc(sin(t/10)*350 + 650), c0 = trunc(750 - |sin(t/20)*300|)
function rotParamsA(tf) {
  return {
    c2: Math.trunc(Math.sin(tf / 10) * 350 + 650),
    c0: Math.trunc(750 - Math.abs(Math.sin(tf / 20) * 300)),
  };
}

export class Order7Scene {
  constructor({ tex6, texmap, page7, bandTex, bandMap, bandSine, scriptA, scriptB, addA, addB,
    plateA, plateB, zoomPage, sheet, terrainField, terrainShade }) {
    this.f4 = new Uint8Array(240000);        // [0x8764f4]
    this.buf = new Uint8Array(2 * FRAME_LEN);// [0x8764f0]
    this.frameA = this.buf.subarray(0, FRAME_LEN);
    this.frameB = this.buf.subarray(FRAME_LEN);
    this.rot = new Rotozoom(page7, tex6, texmap);
    this.bandTex = bandTex;                  // [0x865110] = 0x7d2a28, archive entry 2
    this.bandMap = bandMap;                  // 0x5866b8, order 4's 50x80 word map
    this.bandSine = bandSine;                // 0x843927, order 4's last sine table
    this.wordsA = scriptWords(scriptA);
    this.wordsB = scriptWords(scriptB);
    this.addA = addA;                        // 0x69b210, archive entry 24
    this.addB = addB;                        // 0x743328, archive entry 25
    this.plateA = plateA;                    // 0x6ed4a8, archive entry 26
    this.plateB = plateB;                    // 0x6f1fa8, archive entry 27
    this.zoomPage = zoomPage;                // 0x7f2a28, archive entry 4
    this.page7 = page7;                      // 0x68b810, archive entry 7
    this.sheet = sheet;                      // 0x425b39, the 32x32 sprite sheet
    // 0x47c338 (shade) | 0x48c338 (field) | 0x49c338 (the terrain frame the warp reads)
    // 0x4abd38 (yTop) follows the frame at exactly +0xfa00, and the warp's displacement table
    // reaches 68,824 (0x10cd8) - 4,824 bytes past the frame - so 0x41b4a0 reads *into* the yTop
    // array (and past it) with no bounds check.  The original's frames depend on those bytes,
    // so yTop is a view into the same buffer here, exactly where the demo has it.
    this.mem = new Uint8Array(TERRAIN_FRAME + WARP_OVERRUN);
    this.mem.set(terrainShade, TERRAIN_SHADE);
    this.mem.set(terrainField, TERRAIN_FIELD);
    this.yTop = new Int32Array(this.mem.buffer, YTOP_OFF, FRAME_W);
    this.shadeTop = new Int32Array(FRAME_W);
    // 0x41a0e0 only fills part of [0x8764f4] + 0x1f400 per present (the 0x1f400 - off byte
    // slide copy plus the band's rows -33..34); the rows under that keep whatever the buffer
    // held when order 7 started, which in the demo is the previous order's leftover.  This is
    // the fixed pattern re/o7probe2.py seeds the probe with, so the frames are comparable;
    // it is *not* the demo's own start state.
    for (let i = 0; i < 0x2940 + FRAME_LEN; i++) this.f4[SCRATCH - 0x2940 + i] = (i * 73 + 5) & 0xff;
    this.map = buildPolarMap();              // 0x5178b8
    this.tab = buildWarpTable();             // 0x5466b8
    this.lens = lensTable(0);                // the setup's 0x4046eb(0.0)
    this.setupA(0);
  }

  // 0x406c57: EAX is the order counter (order 6's last value)
  setupA(cur) {
    this.cur = cur;
    this.glow = 0;
    this.t = 0;
    this.step = B_STEP;                      // 0x3e4ccccd is also phase A's step
    this.c11b = 1;                           // 0x406cf0
    this.c123 = 0;
    this.c122 = 0;
    this.c120 = 0;
    // [0x87c11e] = 1 in the load (0x40489a) unless [0x415f80] == 1, which the exe stores as 0
    // and nothing ever writes, so the "ring of 160 sprites" branch at 0x407d10 is the live one
    // and the two script walkers are not reached in phase A
    this.c11e = 1;
    this.delay = 0;                          // 0x876508
    this.tRef = 0;                           // 0x87652c
    this.bandRow = 0;                        // 0x87653c
    this.band = leftBandStart();              // 0x4251eb
    this.sA = spriteStart(0);                 // 0x425a34(0x6842e0)
    this.sB = spriteStart(0);                 // 0x425aa5(0x6e9a10)
    this.c11a = 0;
    this.angle = 0;                           // 0x865100: 0 at load, else order 5's leftover
    this.ec = 0;                              // 0x8650ec, from the load-time 0x402f7e
    this.f0 = 0x280000;                       // 0x8650f0
    this.f8 = 0;                              // 0x8650f8
    this.g104 = Math.fround(4096.0);          // 0x865104
  }

  // 0x4072c6: phase B's setup (EAX is the loop's cur + 2)
  setupB(cur) {
    this.cur = cur;
    this.t = 0;
    this.step = B_STEP;
    this.glow = 0;
    this.c11a = 1;
    this.c120 = 0;
  }

  // 0x40727f..0x4072ab: the angle the next present's lens table is built from
  lensAngle() {
    const v = (400 - 2 * this.glow) * Math.sin(Math.fround(this.t) / 10);
    return Math.fround(v);
  }

  // one present of phase A
  renderA(row, pages, t) {
    const tf = Math.fround(t);
    this.t = tf;
    const same = pages === this.cur;
    let g = (same ? A_KEYS_SAME : A_KEYS_OTHER).includes(row) ? A_KEY_GLOW : this.glow;
    if (g > 0) g -= same ? A_DECAY_SAME : A_DECAY_OTHER;
    this.glow = g;
    const { c0, c2 } = rotParamsA(tf);
    clear(this.frameA);
    this.rot.frame(this.f4, SCRATCH, c0, c2);
    lensWarp(this.frameA, this.f4, this.lens, 0, SCRATCH);
    if (this.c11e !== 0) {
      if (g === 0) spriteRing(this.frameA, this.sheet, tf);        // 0x407d10
    } else if (g === 0 && same) {
      spriteScript(this.frameA, 0, this.sheet, this.wordsA, this.sA);
    }
    if (g !== 0 && same) addBuffers(this.frameA, this.addA, FRAME_LEN);
    if (this.c11e === 0 && g === 0 && !same) spriteScript(this.frameA, 0, this.sheet, this.wordsB, this.sB);
    if (g !== 0 && !same) addBuffers(this.frameA, this.addB, FRAME_LEN);
    if (same && row > 0x20 && row < 0x34) {          // 0x4070d4
      if (this.c11b === 1) { this.tRef = tf; this.c11b = 0; }
      this.delay = Math.trunc((tf - this.tRef) * A_BAND_SAME_SCALE);
      this.bandRow = A_BAND_SAME_OFF - this.delay * FRAME_W;
      this.c123 = 1;
      leftBand(this.frameA, this.bandTex, this.bandMap, this.bandSine, this.band, this.bandRow);
    }
    if (!same && row <= 0x20) {                      // 0x407150
      leftBand(this.frameA, this.bandTex, this.bandMap, this.bandSine, this.band, this.bandRow);
      this.c11b = 1;
    }
    if (same && this.c123 === 1) {                   // 0x407172
      leftBand(this.frameA, this.bandTex, this.bandMap, this.bandSine, this.band, this.bandRow);
    }
    if (!same && row > 0x20) {                       // 0x40718d
      if (this.c11b === 1) { this.tRef = tf; this.c11b = 0; }
      this.delay = Math.trunc((tf - this.tRef) * A_BAND_OTHER_SCALE);
      this.bandRow = A_BAND_OTHER_OFF + this.delay * FRAME_W;
      this.c123 = 1;
      leftBand(this.frameA, this.bandTex, this.bandMap, this.bandSine, this.band, this.bandRow);
    }
    if (!same && row > 0x38) subtractFade(this.frameA, (row - 0x38) << 5);
    if (!same && row > 2) this.c120 = 1;
    if (!same && this.c120 === 1 && row === 0) subtractFade(this.frameA, 0xff);
    this.lens = lensTable(this.lensAngle());         // built after the present, used by the next
    return this.frameA;
  }

  // the state one present leaves, without its picture: a seek runs this for the presents
  // nobody sees (tools/test-skip.mjs compares it with the full call)
  skipA(row, pages, t) {
    const tf = Math.fround(t);
    this.t = tf;
    const same = pages === this.cur;
    let g = (same ? A_KEYS_SAME : A_KEYS_OTHER).includes(row) ? A_KEY_GLOW : this.glow;
    if (g > 0) g -= same ? A_DECAY_SAME : A_DECAY_OTHER;
    this.glow = g;
    const { c0, c2 } = rotParamsA(tf);
    this.rot.frame(this.f4, SCRATCH, c0, c2);        // the scratch keeps old bytes: state
    // the band's gates of renderA: its delay, row offset and scroll (one step per call)
    let bands = 0;
    if (same && row > 0x20 && row < 0x34) {
      if (this.c11b === 1) { this.tRef = tf; this.c11b = 0; }
      this.delay = Math.trunc((tf - this.tRef) * A_BAND_SAME_SCALE);
      this.bandRow = A_BAND_SAME_OFF - this.delay * FRAME_W;
      this.c123 = 1;
      bands++;
    }
    if (!same && row <= 0x20) { bands++; this.c11b = 1; }
    if (same && this.c123 === 1) bands++;
    if (!same && row > 0x20) {
      if (this.c11b === 1) { this.tRef = tf; this.c11b = 0; }
      this.delay = Math.trunc((tf - this.tRef) * A_BAND_OTHER_SCALE);
      this.bandRow = A_BAND_OTHER_OFF + this.delay * FRAME_W;
      this.c123 = 1;
      bands++;
    }
    while (bands-- > 0) leftBandStep(this.band);
    if (!same && row > 2) this.c120 = 1;
    this.lens = lensTable(this.lensAngle());
    return this.frameA;
  }

  skipB(row, pages, t) {
    const tf = Math.fround(t);
    this.t = tf;
    let g = this.glow;
    if (row === 0) g = 0xc8;
    if (row === 0x20) { g = 0xc8; g -= 2; } else if (g > 0) g -= 2;
    this.glow = g;
    terrainMove(this, tf);
    if (pages !== this.cur && row > 2) this.c120 = 1;
    return this.frameB;
  }

  // one present of phase B
  renderB(row, pages, t) {
    const tf = Math.fround(t);
    this.t = tf;
    let g = this.glow;
    if (row === 0) g = 0xc8;
    if (row === 0x20) { g = 0xc8; g -= 2; } else if (g > 0) g -= 2;
    this.glow = g;
    const same = pages === this.cur;
    // 0x418706(0x49c338, 0xfa00, (0x40 - row) * 4 in all four bytes) - the sky
    this.mem.fill(((0x40 - row) * 4) & 0xff, TERRAIN_FRAME,
      TERRAIN_FRAME + FRAME_LEN);
    // 0x402fca(t)
    const ang = terrainAdvance(this, tf);
    // 0x4027e6: the flat row table from the scroll [0x86510c] = trunc((cos(t/4)/5 + sin(t/10))*60)
    const scroll = Math.fround(ang * 60);
    const rows = rowTable(scroll);
    warp(this.mem, TERRAIN_FRAME, this.map, this.tab, rows, this.frameB);
    // 0x419a75(x, 100, 0x7f2a28, frame + 0xfa00, (0x1f4 - glow*6) << 16)
    const zoom = (((0x1f4 - g * 6) | 0) << 16) | 0;
    const x = Math.trunc((Math.cos(tf * 0.25) / 5 + Math.sin(tf / 10)) * 100 + 160);
    scaleBlitAdd(this.zoomPage, this.frameB, x, 0x64, zoom);
    // 0x40740f: the plate, at frame + 0xc800 + (0x28 - min(row*2, 0x28)) * 320
    const plate = same ? this.plateA : this.plateB;
    const n = Math.min(Math.trunc(row * 2), 0x28);
    const dst = B_PLATE_OFF + (0x28 - n) * FRAME_W;
    addBuffers(this.buf.subarray(dst, dst + B_PLATE_LEN), plate, B_PLATE_LEN);
    if (same && row < 8) subtractFade(this.frameB, (8 - row) << 5);
    if (!same && row > 0x38) subtractFade(this.frameB, (row - 0x38) << 5);
    if (!same && row > 2) this.c120 = 1;
    if (!same && this.c120 === 1 && row === 0) subtractFade(this.frameB, 0xff);
    return this.frameB;
  }
}

// 0x402fca(t): advance the two 16.16 camera values from the frame time, then draw the terrain.
// Both phases and phase C call it; it returns the combined angle the flat row table uses.
export function terrainAdvance(sc, t) {
  const ang = terrainMove(sc, t);
  terrainDraw(sc, sc.ec, sc.f0, Math.fround(t));
  return ang;
}

// the camera part alone: the picture is drawn afresh from ec / f0 on every call
export function terrainMove(sc, t) {
  const tf = Math.fround(t);
  const fc9 = Math.fround(16384.0) * 9;           // [0x8650fc] * 0x415458 (9.0f)
  sc.ec = Math.trunc(sc.ec + fc9);
  const ang = Math.cos(tf * 0.25) / 5 + Math.sin(tf / 10);
  sc.f0 = Math.trunc(sc.f0 - ang * fc9);
  sc.g104 = Math.fround(Math.sin(tf) * 4096 * 10);
  sc.f8 = tf;
  return ang;
}

// 0x402dd4(eax = ec, edx = f0, [0x865100] = 0): copy the page over the terrain frame when
// [0x87c11a] == 1, then 120 bowed segments of the height field, each drawn by 0x402bc9.
export function terrainDraw(sc, ec, f0, t) {
  const mem = sc.mem;
  const terr = TERRAIN_FRAME;
  if (sc.c11a === 1) mem.set(sc.page7, terr);
  sc.yTop.fill(0xc8);
  sc.shadeTop.fill(-1);
  const fld = (i) => mem[TERRAIN_FIELD + i] | 0;
  // 0x402ddc: edi = arg1 (= ec) carries the row and v, [ebp-0x8] = arg2 (= f0) the column and u.
  // But when [0x87c11a] == 1 (always in phase B) 0x402f62 copies page 7 over 0x49c338 with
  // 0x418718, whose `rep movs` leaves edi = 0x49c338 + 0xfa00 = 0x4abd38 - so the terrain is
  // drawn around that leftover address, not around ec.  The original has this bug and the
  // frames only come out right when it is reproduced.
  const edi = sc.c11a === 1 ? 0x4abd38 : ec;
  const u = (f0 >> 8) & 0xff;
  const v = (edi >> 8) & 0xff;
  const c = (f0 >> 8) & 0xff00;                // column << 8, the field's x-major stride
  const r = (edi >> 16) & 0xff;                // row
  const r1 = (r + 1) & 0xff;
  const c2 = (c + 0x100) & 0xff00;
  const hA = fld(c + r);
  const h1 = fld(c + r1);
  const hC = fld(c2 + r);
  const hB = fld(c2 + r1);
  const A = (hA << 8) + Math.imul(v, h1 - hA);
  const C = (hC << 8) + Math.imul(v, hB - hC);
  const off = (((A << 8) + Math.imul(C - A, u)) + 0x64 >> 18) - 0x1e;
  let step = 0;
  for (;;) {
    const scale = Math.trunc(B_SCALE / (step + 1));
    const S = Math.imul(step, 0x10000);
    // 0x402eba: the angle is [0x865100] +- 0x415fb4.  Order 7 never sets [0x865100]: it is what
    // order 5's metaball left (effects/metaball.js), so the terrain slides with f0 at one fixed
    // angle and does not rotate.
    const A1 = sc.angle + B_PI4;
    const B1 = sc.angle - B_PI4;
    const p1 = Math.trunc(edi + Math.cos(A1) * S);     // ebx, the row side
    const q1 = Math.trunc(f0 + Math.sin(A1) * S);      // ecx, the column side
    const p2 = Math.trunc(edi + Math.cos(B1) * S);     // eax
    const q2 = Math.trunc(f0 + Math.sin(B1) * S);      // edx
    terrainColumn(sc, q2, p2, q1, p1, off, scale);
    step += (step >> 6) + 1;
    if (step >= 0x78) break;
  }
}

// 0x402bc9(eax = x2, edx = y2, ebx = x1, ecx = y1, [esp] = off, [esp+4] = scale): 320 columns,
// each a bilinear height (0x48c338) and shade (0x47c338) in 16.16, drawn as the vertical run
// from the previous column's top down to the new one into 0x49c338.
export function terrainColumn(sc, x2, y2, x1, y1, off, scale) {
  const mem = sc.mem;
  const fld = (i) => mem[TERRAIN_FIELD + i] | 0;
  const shd = (i) => mem[TERRAIN_SHADE + i] | 0;
  const terr = TERRAIN_FRAME;
  // 0x402bd1: stepP = (ebx - eax)/320 = (y1 - y2)/320; 0x402be1: stepQ = (ecx - edx)/320
  const stepX = Math.trunc((y1 - y2) / FRAME_W);      // stepP, added to b0 (the f0 side)
  const stepY = Math.trunc((x1 - x2) / FRAME_W);      // stepQ, added to a0 (the ec side)
  let a0 = x2 | 0;
  let b0 = y2 | 0;
  for (let col = 0; col < FRAME_W; col++) {
    const hx = (a0 >> 8) & 0xff00;
    const u = (a0 >> 8) & 0xff;
    const hy = (b0 >> 16) & 0xff;
    const hy1 = (hy + 1) & 0xff;
    const hx2 = (hx + 0x100) & 0xff00;
    const v = (b0 >> 8) & 0xff;
    const iA = hx + hy;
    const iD = hx2 + hy;
    const iD1 = hx + hy1;
    const iB = hx2 + hy1;
    const hA = fld(iA), hD = fld(iD1), hB = fld(iB), hC = fld(iD);
    const e = (hA << 8) + Math.imul(v, hD - hA);
    const f = (hC << 8) + Math.imul(v, hB - hC);
    const h = (((e << 8) + Math.imul(f - e, u)) >> 16);
    const sA = shd(iA), sD = shd(iD1), sB = shd(iB), sC = shd(iD);
    const p = (sA << 8) + Math.imul(v, sD - sA);
    const q = (sC << 8) + Math.imul(v, sB - sC);
    const shade = ((p << 8) + Math.imul(q - p, u));

    const y = ((Math.imul(h - off, scale) >> 11) + 0x64) | 0;
    let top = sc.yTop[col];
    if (y < top) {
      let esi = top * FRAME_W + terr + col;
      if (sc.shadeTop[col] === -1) sc.shadeTop[col] = shade;
      const span = top - y;
      const step = Math.trunc((shade - sc.shadeTop[col]) / span);
      let acc = sc.shadeTop[col];
      let bot = top;
      if (bot > 0xc7) {
        bot -= 0xc7;
        esi -= bot * FRAME_W;
        acc += bot * step;
        bot = 0xc7;
      }
      // 0x402d7f..0x402d9a: `edi` is the y (clamped at 0) and only `ebx` walks up the span -
      // the row counter is the loop bound, not a second index.
      const e2 = y < 0 ? 0 : y;
      for (;;) {
        if (e2 >= bot) break;
        mem[esi] = (acc >> 18) & 0xff;
        bot--;
        acc += step;
        esi -= FRAME_W;
      }
      sc.yTop[col] = e2;
    }
    sc.shadeTop[col] = shade;
    a0 = (a0 + stepY) | 0;
    b0 = (b0 + stepX) | 0;
  }
}

