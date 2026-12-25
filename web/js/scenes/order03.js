// The sprite/mosaic order (0x405e8b).
//
// Per present this order warps a page through a table (0x41996c -> [0x865114]), dithers that
// page into the frame [0x8764f0] with noise mode 3 (0x401180), builds one 80x50 sprite out of
// that frame (0x41a4b6) and adds it back to the frame 13 times with saturation (0x41a487),
// gated by the tracker row [0x87654c], adds a static 30-row text plate (0x41873d), and adds a
// flat brightness level when the order is about to change (0x418781):
//
//   0x405e67  0x41996c(src=[0x865110], dst=[0x865114], [0x876494], [0x876498], [0x8764a0])
//   0x405e80  0x401180(page, frame)              noise mode 3
//   0x405e8b  0x41a4b6(frame) -> sprite 0x41a500
//   0x405e99  0x41a487(frame)                    unconditional
//   0x405ea1  12 more adds, `cmp [0x87654c], N / jle` gates
//   0x405fef  if [0x876550] != [0x8764cc] and row >= 0x30: (row - 0x30) << 4, 0x418781(frame),
//             [0x87650c] = 1; if flag == 1 and row == 0 and [0x876550] != [0x8764cc]: 0x418781
//             (frame, 0xff)
//   0x40605a  0x41873d(frame + 0x6a88, 0x6efa28, 0x2580)
//   0x40607c  present(frame)
//
// The warp's three arguments (0x419960/0x419964/0x419968) are stored but never read by
// 0x41996c; the scroll it uses is the byte pair dh = [0x419a12], dl = [0x419a13] that
// 0x405e16..0x405e29 writes from the loop's own sine/cosine block.
//
// Measured against the harness: re/o3probe.py dumps page.bin, mosaic.bin, the frame as
// 0x41a4b6 saw it (pretile.bin), the frame before the brightness pass (prebright.bin), the
// sprite, the plate, and the two warp tables (tab1.bin = 640x400 words at 0x5885f8, tab2.bin =
// 65,536 words at 0x6055f8, which is archive entry 0).  web/tools/test-order3.mjs checks each
// stage against those dumps.

import { spriteFromMask, addSprite, addBuffers, addBrightness } from '../effects/zoom.js';
import { dither, advance, watcomNoise } from '../effects/noise.js';

export const MOSAIC_CALLS = 0x40607c;      // the order's present call site
export const NOISE_MODE = 3;               // [0x87c119] = 3 at 0x405d0c

// [row threshold, byte offset into the 320-wide frame]; added when row > threshold.
export const MOSAIC_TILES = [
  [2, 0xbb80], [0xf, 0xf0], [0x12, 0xbc70], [0x19, 0x78], [0x1a, 0xbbf8], [0x1f, 0x5dc0],
  [0x22, 0x5eb0], [0x2f, 0x2e7c], [0x32, 0x8d7c], [0x38, 0x2ef4], [0x3a, 0x8df4], [0x3d, 0x5e38],
];

export const FRAME_W = 320;
export const FRAME_LEN = 0xfa00;

// After the tiles, 0x40605a..0x40606f adds a 30-row text plate: the 9600 bytes at 0x6efa28 are
// added (saturating, 0x41873d) to the frame starting at 0x6a88.  0x6a88 is not a row boundary
// (27272 = 85 * 320 + 72), so the plate is a sheared band: frame row 85 + k from x 72 + k.
// The plate is a static asset (web/data/order3/strip.bin, made by re/mkorder3data.py); the demo
// builds it once at startup, out of this loop.
export const STRIP_OFFSET = 0x6a88;
export const STRIP_LEN = 0x2580;             // 9600 = 30 rows of 320

// ---- 0x41996c, the warp copy
//
//   esi = [0x865110] (source), edi = [0x865114] (destination), 320x200 bytes
//   ebp = 0xfaa0 and grows by 1 per pixel, by 0x140 per row
//   row loop, 320 pixels each:
//     bx  = table1[ebp]                    the 640x400 word map at 0x5885f8
//     bx += dx                             dx = dh:dl, the scroll bytes
//     ax  = table2[bx]                     the 65,536-word table at 0x6055f8 (archive entry 0)
//     ah += dl; al += dh                   two independent byte adds
//     dst[i] = src[ax]
//
// `movsb` copies src[ax] unchecked, so there is no saturation here; 0x4199e8 (the variant that
// does `add %bh` and saturates) is not reachable from 0x41996c.  0xfaa0 = 100 * 640 + 160, so
// the map is sampled from its middle: table row 100..299, columns 160..479.
export const MAP_OFFSET = 0xfaa0;
export const MAP_ROW = 0x140;                // added after the 320 in-loop steps: 0x280 = 640
                                             // words per output row (0x4022c6 builds it 640 wide)
export const MAP_W = 640;
export const MAP_H = 400;
export const MAP_LEN = MAP_W * MAP_H;        // 640 x 400 words = 512,000 bytes
export const MAP2_LEN = 0x10000;             // 65,536 words = 131,072 bytes (archive entry 0)

// 0x40219a: the builder of that map, called once from the load path (0x404c6d).  Every word is
// two indexes into the 65,536-word table: the high byte is a radius index and the low byte an
// angle index.  Column x runs 0..0x27f, row y 0..0x18f; the x87 evaluation is
//
//   ratio = 1.6 * (320.01 - x) / (200.01 - y)
//   angle = atan(ratio) * 40.7436 * 2          then `fstp dword [ebp-8]`, i.e. rounded to
//                                               float32; 0x40a698 is the truncation helper
//   if y > 200: angle = fround(angle + 256)    the other half of the circle (0x4022f3)
//   r     = sqrt(1.6*(200-y)^2 + (320-x)^2)
//   v1    = trunc(r + sin(angle*0.5/8.17))
//   v2    = trunc(v1 + 45*exp(1.2 - r/260)) & 0xffff
//   v3    = trunc(v2 + 10*sqrt(1000*sin(exp(1.2 - r/25))))
//   word  = trunc((v3 << 8) + angle) & 0xffff
//
// The angle really is stored as a float32: without that, one entry in 256,000 comes out one
// too low (row 312, column 468, where the angle is 91.999990478 as a double and 92 as a float).
// Near the centre `sin(exp(1.2 - r/25))` is negative, `fsqrt` gives NaN and the `fistp` stores
// 0x80000000; `truncI32` does the same, so the high byte is 0 there.
function truncI32(x) {
  if (!Number.isFinite(x) || x >= 2147483648 || x < -2147483648) return -2147483648;
  return Math.trunc(x);
}

export function buildWarpMap(out = new Uint16Array(MAP_LEN)) {
  for (let y = 0; y < MAP_H; y++) {
    for (let x = 0; x < MAP_W; x++) {
      const ratio = 1.6 * ((320.01 - x) / (200.01 - y));
      let ang = Math.fround(Math.atan(ratio) * 40.7436 * 2);
      if (y > 200) ang = Math.fround(ang + 256);
      const r = Math.sqrt(1.6 * (200 - y) * (200 - y) + (320 - x) * (320 - x));
      const v1 = truncI32(Math.sin((ang / 8.17) * 0.5) + r);
      const v2 = truncI32(45 * Math.exp(1.2 - r / 260) + v1) & 0xffff;
      const t1 = Math.sqrt(Math.sin(Math.exp(1.2 - r / 25)) * 1000) * 10;
      const v3 = truncI32(t1 + v2);
      out[y * MAP_W + x] = truncI32(((v3 & 0xffff) << 8) + ang) & 0xffff;
    }
  }
  return out;
}

// 0x405d36..0x405e29, the sine/cosine block that feeds the warp (and the three arguments the
// loop pushes but 0x41996c never reads).  Walking the x87 stack of the block symbolically
// (every op is *, +, /, fsin or fcos on t) leaves these six values; the truncation is the
// 0x40a698 helper (frndint with round-to-zero) before every `fistpl`, and the byte stores take
// the low 8 bits.  t is the frame time [0x8764b0], which is frozen for the whole order (the
// probe reads 0 on all 400 dumped presents), so the scroll is constant 64:128 there.
//
//   [0x8764a0] m0 = trunc(50*sin(t/3) + 50*cos(t/4))
//   [0x876498] m1 = trunc(90*sin(t) + 90*cos(t/2))
//   [0x876494] m2 = trunc(30*sin(t/2) + 70*cos(t/3))
//   0x419a13  dl  = trunc(64*sin(t/3) + 128*cos(t/2))        the warp's byte-pair scroll
//   0x419a12  dh  = trunc(80*sin(t/3) + 64*cos(t/4))
//   0x419a14  d2  = trunc(128*sin(t) + 128)                  not read by 0x41996c
//
// and the three arguments 0x405e3e..0x405e66 pushes for the sibling warp 0x4198cc are
// arg1 = 0x280*m2 + m0, arg2 = 0x280*(m1 >> 1) + m2, arg3 = 0x280*m0 + m1.
export function warpParams(t) {
  const m0 = Math.trunc(50 * Math.sin(t / 3) + 50 * Math.cos(t / 4));
  const m1 = Math.trunc(90 * Math.sin(t) + 90 * Math.cos(t / 2));
  const m2 = Math.trunc(30 * Math.sin(t / 2) + 70 * Math.cos(t / 3));
  const dl = Math.trunc(64 * Math.sin(t / 3) + 128 * Math.cos(t / 2)) & 0xff;
  const dh = Math.trunc(80 * Math.sin(t / 3) + 64 * Math.cos(t / 4)) & 0xff;
  const d2 = Math.trunc(128 * Math.sin(t) + 128) & 0xff;
  const arg1 = 0x280 * m2 + m0;
  const arg2 = 0x280 * (m1 >> 1) + m2;
  const arg3 = 0x280 * m0 + m1;
  return { m0, m1, m2, dl, dh, d2, arg1, arg2, arg3 };
}

export function warpPage(src, map, tab, dh, dl, out = new Uint8Array(FRAME_LEN)) {
  const dx = ((dh << 8) | dl) & 0xffff;
  const hi = (dl << 8) & 0xff00;
  let idx = MAP_OFFSET;
  let o = 0;
  for (let y = 0; y < 200; y++) {
    for (let x = 0; x < 320; x++, idx++, o++) {
      const ax = tab[(((map[idx] + dx) & 0xffff))];
      out[o] = src[((ax + hi) & 0xff00) | ((ax + dh) & 0xff)];
    }
    idx += MAP_ROW;
  }
  return out;
}

// 0x401180(page, frame) with mode 3: the noise pass that makes the frame the dither of the page
export function ditherPage(page, noise, window, out = new Uint8Array(FRAME_LEN)) {
  return dither(page, noise, window, NOISE_MODE, out);
}

// 0x41a487(dst) adds the sprite at the *start* of the buffer, so the offsets are the addresses
// the loop pushes: 0x8764f0 + offset.
export function addSpriteAt(frame, sprite, offset) {
  addSprite(frame.subarray(offset), sprite);
}

// The frame after the 13 adds.  `frame` is the frame as 0x41a4b6 saw it and is modified in place.
export function applyMosaicTiles(frame, row, sprite = spriteFromMask(frame)) {
  addSpriteAt(frame, sprite, 0);                      // 0x405e99, unconditional
  for (const [threshold, offset] of MOSAIC_TILES) {
    if (row > threshold) addSpriteAt(frame, sprite, offset);
  }
  return frame;
}

// 0x41873d(frame + 0x6a88, 0x6efa28, 0x2580): the text plate, added on top of the tiles.
export function applyMosaicStrip(frame, strip) {
  addBuffers(frame.subarray(STRIP_OFFSET, STRIP_OFFSET + STRIP_LEN), strip, STRIP_LEN);
  return frame;
}

// 0x405fef..0x406057: the flat brightness add at the end of an order.
//
//   pages != cur and row >= 0x30   -> add (row - 0x30) << 4, and set the "started" flag
//   0x407c84 (pages == cur or row < 0x30), flag == 1 -> 0x406031:
//     pages != cur and row == 0    -> add 0xff
//
// The 0xff flash therefore needs a row >= 0x30 to have set the flag on an earlier present.
// Returns the flag the loop leaves in [0x87650c].
export function mosaicBrightness(frame, row, pages, cur, flag = 0) {
  if (pages !== cur && row >= 0x30) {
    addBrightness(frame, (row - 0x30) << 4);
    flag = 1;
  }
  if (flag === 1 && pages !== cur && row === 0) addBrightness(frame, 0xff);
  return flag;
}

// The whole tiling stage: 13 gated sprite adds, the brightness pass, then the plate.  `frame`
// is the frame as 0x41a4b6 saw it and is modified in place.
export function renderMosaic(frame, row, strip, sprite = spriteFromMask(frame), glow = null) {
  applyMosaicTiles(frame, row, sprite);
  const flag = glow ? mosaicBrightness(frame, row, glow.pages, glow.cur, glow.flag) : 0;
  applyMosaicStrip(frame, strip);
  return flag;
}

// One present of the order, as the player drives it: the whole chain from the source page
// (archive entry 2 at 0x7d2a28), with the measured brightness level the demo added on this
// present (0 on every present of the 400 dumped frames, rows 0..32).
export class Order3Scene {
  constructor({ source, map, tab, strip, noise = null, t = 0 }) {
    this.source = source;                  // 65,536 bytes, archive entry 2
    this.map = map;                        // Uint16Array, warp1.bin (0x5885f8)
    this.tab = tab;                        // Uint16Array, warp2.bin (0x6055f8, entry 0)
    this.strip = strip;                    // warp1-style 9,600-byte plate 0x6efa28
    this.noise = noise || watcomNoise();
    this.t = t;                            // [0x8764b0]; the 16 ms timer advances it by
    this.p = warpParams(t);                // [0x8764ac] (0.05 here), so the scroll moves
    this.win = 0;                          // 0x87646c is set to 0 at the order's start
    this.page = new Uint8Array(FRAME_LEN);
    this.frame = new Uint8Array(FRAME_LEN);
  }

  // the state one present leaves, without its picture: a seek runs this for the presents
  // nobody sees (tools/test-skip.mjs compares it with render())
  skip() {
    this.win = advance(this.win);
  }

  // `t` is the float32 [0x8764b0] for this present; the loop recomputes the warp's scroll bytes
  // from it every time (0x405d36..0x405e29).  The dumps carry it per present (scenes.order3.t).
  render(row, glow = 0, t = this.t) {
    if (t !== this.t) {
      this.t = t;
      this.p = warpParams(t);
    }
    warpPage(this.source, this.map, this.tab, this.p.dh, this.p.dl, this.page);
    ditherPage(this.page, this.noise, this.win, this.frame);
    this.win = advance(this.win);
    applyMosaicTiles(this.frame, row);
    if (glow) addBrightness(this.frame, glow);
    applyMosaicStrip(this.frame, this.strip);
    return { pixels: this.frame, row };
  }
}
