// The order after the starfield/band order: the loop at 0x406536..0x4068ed.
//
// Setup 0x4064e3:
//
//   0x418718(0x7f2a28, [0x8764f4], 0xfa00)   copy archive entry 4 (64,000 of its 65,536 bytes)
//                                            over the zoom page [0x8764f4]
//   [0x87c124] = 0, [0x8764cc] = [0x876550] (cur = pages), t = 0, [0x87646c] = 0,
//   [0x876514] = 0, noise mode [0x87c119] = 2, [0x8764ac] = float32 0.01 (the t step)
//
// Per present, from 0x406536:
//
//   0x4010b3  music order/row ([0x876550] / [0x87654c])
//   0x40653b  rows 3, 0xa, 0xe, 0x13, 0x19, 0x1d, 0x23, 0x2b, 0x33 -> [0x876514] = 200
//   0x4065e6  row >= 0x38 -> jump to 0x4065fd; below it, 0x407c96 jumps there only when the
//             counter is not 0 (a 0 - 25 would underflow)
//   0x4065fd  [0x876514] -= 25
//   0x406604  0x41872a([0x8764ec], 0xfa00)  clear the frame
//   0x406614  six 0x419a75 blits of 0x7f2a28 into [0x8764ec], see blitArgs() below
//   0x406871  0x4252d0([0x8764ec], [0x8764e8], [0x8764e4])   warp through the map [0x8764e8]
//   0x40688b  0x4040e8([0x8764e4])                            the metaball, effects/metaball.js
//   0x406895  0x42580d([0x8764e4])                            the shade
//   0x4068a8  0x4257be([0x8764e4] + 0xd480)                   the plate
//   0x4068b6  present([0x8764e4])
//   0x4068c5  row >= 0x38: t += -0.2 (0x415724)
//   0x4068e0  cur += 2; cur != pages -> back to 0x406536
//
// This module ports the blit stage and the three buffer stages after it.  The warp (0x4252d0),
// the shade (0x42580d) and the plate (0x4257be) are written below, and the metaball wireframe
// (0x4040e8, which draws lines into the frame with 0x426634) is in effects/metaball.js.  The
// stages are separate functions because the warp map [0x8764e8] is built by other code
// (0x404639, from archive entry 17) that this order's loop does not run.
//
// The six blits read 0x7f2a28.  The setup copies 64,000 bytes into it from the zoom page
// [0x8764f4] (0x418718(src, dst, 0xfa00)), so the zooms show what the previous order left in
// that page.  0x419a75 samples past that copy, up to 65,536 bytes, so the source is the full
// 65,536-byte archive entry 4: with it the four presents dumped from the demo's timeline
// reproduce byte for byte (data/order5/blit.bin, written by re/mkorder5data.py).

import { clear, scaleBlitAdd, PAGE_LEN } from '../effects/zoom.js';
import { Metaball } from '../effects/metaball.js';

export const PRESENT_RET = 0x4068c0;         // the order's present returns here
export const BLIT_SOURCE = 0x7f2a28;         // archive entry 4
export const BLIT_COUNT = 6;
export const GLOW_KEY = 0xc8;                // 200, the counter's value on a key row
export const GLOW_STEP = 0x19;               // and its decay
export const ZOOM_BASE = 0x1f4;              // 500 - glow, then << 16
export const FRAME_LEN = PAGE_LEN;
export const FRAME_W = 320;

// rows that set [0x876514] = 200 (0x40653b..0x4065e6)
export const GLOW_ROWS = [0x03, 0x0a, 0x0e, 0x13, 0x19, 0x1d, 0x23, 0x2b, 0x33];
export const ROW_SPLIT = 0x38;               // at and above it the key is unconditional

// The six blits, 0x406614..0x40686e.  Each one is
//
//   angle = t + 0, 1, 2, 3, 4, 5      (the float32 [0x8764b0] plus a float offset)
//   r     = 80, 100, 80, 100, 80, 100 (0x415674 / 0x415684)
//   x     = trunc(sin(angle) * r + 160)     the second value the block computes
//   y     = trunc(cos(angle) * r + 100)     the first one; it is pushed last
//   zoom  = (500 - [0x876514]) << 16
//   0x419a75(x, y, 0x7f2a28, [0x8764ec], zoom)
//
// So the six blits walk a ring around (160, 100): the horizontal coordinate comes from the sine
// and the vertical one from the cosine, both truncated toward zero.
//
// The truncation is the shared helper 0x40a698 (`frndint` under a control word whose rounding
// byte is set to 0x1f, i.e. toward zero) followed by `fistp`.
export const BLIT_ANGLES = [0, 1, 2, 3, 4, 5];
export const BLIT_RADIUS = [80, 100, 80, 100, 80, 100];
export const BLIT_CENTER = [160, 100];       // x from sin, y from cos

export function blitArgs(t, glow) {
  const tf = Math.fround(t);
  const zoom = ((ZOOM_BASE - glow) << 16) | 0;
  const out = [];
  for (let i = 0; i < BLIT_COUNT; i++) {
    const a = tf + BLIT_ANGLES[i];
    out.push({
      x: Math.trunc(Math.sin(a) * BLIT_RADIUS[i] + BLIT_CENTER[0]),
      y: Math.trunc(Math.cos(a) * BLIT_RADIUS[i] + BLIT_CENTER[1]),
      zoom,
    });
  }
  return out;
}

// 0x406536..0x406604: the row keys, the row >= 0x38 branch and the decay.  `glow` is
// [0x876514] as the previous present left it.
export function glowFor(row, glow) {
  let g = glow;
  if (GLOW_ROWS.includes(row) || row >= ROW_SPLIT) g = GLOW_KEY;
  if (g !== 0) g -= GLOW_STEP;
  return g;
}

// the blit stage: clear, then the six additive zooms, 0x406604..0x40686e
export function blitStage(frame, source, t, glow) {
  clear(frame, FRAME_LEN);
  for (const a of blitArgs(t, glow)) scaleBlitAdd(source, frame, a.x, a.y, a.zoom);
  return frame;
}

// ---- 0x4252d0, the warp -----------------------------------------------------
//
//   pusha; src = [esp+0x24]; edi = map; esi = dest
//   the map pointer advances by 2 bytes per pixel, so for pixel k = bp*320 + cx (1..64000):
//     bx = (int16 map[k+1]   - int16 map[k]) >> 3      (16-bit, arithmetic)
//     dx = (int16 map[k+320] - int16 map[k]) >> 3
//     dx = (dx + cx) & 0xffff
//     bx = ((bx + bp) & 0xffff); bx = (bx << 6) & 0xffff; bx = (bx * 5) & 0xffff; bx += dx
//     dest[k] = src[(bx & 0xffff)]
//
// The map is a 320x200 word field at [0x8764e8]; a zero map turns the stage into a copy with
// pixel 0 left alone.  The dest pointer is incremented before every store, so dest[0] is never
// written.  The last row reads map words past the field (k+320 > 64000); the demo reads
// whatever its heap holds there, so this port reads 0.
export const MAP_W = 320;
export const MAP_H = 200;

export function warp(src, map, dest, mapTail = null) {
  // word i of the field; past the dumped 128,000 bytes the demo reads its heap, which the
  // order-5 probes dump as the 640-byte mapTail (every last-row pixel needs one of them)
  const s16 = (i) => {
    const o = 2 * i;
    if (o + 1 < map.length) return (map[o] | (map[o + 1] << 8)) << 16 >> 16;
    const j = o - map.length;
    if (mapTail && j + 1 < mapTail.length) {
      return (mapTail[j] | (mapTail[j + 1] << 8)) << 16 >> 16;
    }
    return 0;
  };
  for (let bp = 0; bp < MAP_H; bp++) {
    for (let cx = 1; cx <= MAP_W; cx++) {
      const k = bp * MAP_W + cx;
      const m0 = s16(k);
      // both differences are 16-bit subtractions and wrap before the arithmetic shift
      const bx0 = ((((s16(k + 1) - m0) << 16 >> 16) >> 3) + bp) & 0xffff;
      const dx = ((((s16(k + MAP_W) - m0) << 16 >> 16) >> 3) + cx) & 0xffff;
      const off = (((bx0 << 6) & 0xffff) * 5 + dx) & 0xffff;
      dest[k] = src[off] === undefined ? 0 : src[off];
    }
  }
  return dest;
}

// ---- 0x42580d, the shade ----------------------------------------------------
//
// The top five rows lose 250, 200, 150, 100 and 50 (to 0, not below), then eleven rows starting
// at +0xf230 lose 0, 25, ..., 250.  0xf230 is 62,000, so the last few rows run past the 64,000
// byte frame; the demo's buffer is larger, so that part is harmless.
export function shade(frame) {
  for (let r = 0, b = 0xfa; b > 0; r++, b -= 0x32) {
    for (let c = 0; c < FRAME_W; c++) {
      const i = r * FRAME_W + c;
      frame[i] = frame[i] >= b ? frame[i] - b : 0;
    }
  }
  for (let r = 0, b = 0; b <= 0xfa; r++, b += 0x19) {
    for (let c = 0; c < FRAME_W; c++) {
      const i = 0xf230 + r * FRAME_W + c;
      if (i < frame.length) frame[i] = frame[i] >= b ? frame[i] - b : 0;
    }
  }
  return frame;
}

// ---- 0x4257be, the plate ----------------------------------------------------
//
// A 320x26 picture at 0x876564 is added to the frame at +0xd480 (row 170).  Each row of the
// source is 320 bytes plus a 0x1a7 gap.  The scroll counter [0x4257ba] is incremented before
// use and wraps at 0x2bc.
export const PLATE_AT = 0xd480;
export const PLATE_ROWS = 0x1a;
export const PLATE_STRIDE = FRAME_W + 0x1a7;
export const PLATE_WRAP = 0x2bc;

export function plateAdd(frame, plate, scroll) {
  let off = scroll & 0xffff;
  let p = PLATE_AT;
  for (let r = 0; r < PLATE_ROWS; r++) {
    for (let c = 0; c < FRAME_W; c++) {
      const v = frame[p] + plate[off++];
      frame[p++] = v > 255 ? 255 : v;
    }
    off += PLATE_STRIDE - FRAME_W;
  }
  return frame;
}

export class Order5Scene {
  constructor({ source, map = null, mapTail = null, plate = null, tables = null }) {
    this.source = source;                  // the six blits' source, 0x7f2a28
    this.map = map;                        // 0x8764e8, the warp's 64,000-word field
    this.mapTail = mapTail;                // the 640 heap bytes its last row reads past it
    this.plate = plate;                    // 0x876564, the plate 0x4257be adds
    this.mb = tables ? new Metaball(tables) : null;
    this.blit = new Uint8Array(FRAME_LEN); // [0x8764ec], the blits' frame
    this.frame = new Uint8Array(FRAME_LEN);// [0x8764e4], the warped frame
    this.t = 0;                            // [0x8764b0], set to 0 by the setup
    this.glow = 0;                         // [0x876514]
  }

  // the state one present leaves, without its picture: a seek runs this for the presents
  // nobody sees (tools/test-skip.mjs compares it with render())
  skip({ row, t, c124 = 0 }) {
    this.t = t;
    this.glow = glowFor(row, this.glow);
    if (this.mb) this.mb.step(t, c124);
  }

  // one present, 0x406536..0x4068b6: row keys, six blits, warp, metaball, shade and plate.
  // `t` is [0x8764b0] (the table has it per present), `scroll` is [0x4257ba] as the plate call
  // used it, and `c124` is the metaball's mode byte ([0x87c124]).  Without a map it stops after
  // the blits, as the direct-call probe does.
  render({ row, t = this.t, scroll = 0, c124 = 0 }) {
    this.t = t;
    this.glow = glowFor(row, this.glow);
    blitStage(this.blit, this.source, t, this.glow);
    if (!this.map) return this.blit;
    warp(this.blit, this.map, this.frame, this.mapTail);
    if (this.mb) this.mb.draw(this.frame, t, c124);
    shade(this.frame);
    if (this.plate) plateAdd(this.frame, this.plate, scroll & 0xffff);
    return this.frame;
  }
}
