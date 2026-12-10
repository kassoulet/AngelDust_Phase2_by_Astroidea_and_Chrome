// Order 2 of angeldust2: the zoom/blur chain, from the loop at 0x4052b2.
//
// Per present:
//
//   0x41872a(dst, 0xfa00)          clear the frame
//   0x41a454(page)                 blur the page in place: p[i] = (p[i-1] + p[i+1] + p[i-320]
//                                  + p[i+320]) >> 2, forward, so the page dissolves a little
//                                  more every frame (nothing redraws it in this loop)
//   0x401180(page, dst)            the noise pass (mode 1), as in orders 0 and 1
//   0x419a75(160, 100, entry 14, dst, 0xfac80000)
//                                  only when the tracker row is 0 and the order is not on its
//                                  first frame (0x87650c == 1): an additive saturating zoom of
//                                  archive entry 14, half-extent ~175 pixels, centred
//   present(dst)                   the frame is the dithered page, no crossfade
//
// The next loop (0x4053ad) repeats this with a per-frame zoom argument
// ((row << 6) - 0x538) << 16 plus a second 0x0ac80000 blit on the first row 0; that one is not
// ported yet.

import { clear, blur, scaleBlitAdd, PAGE_LEN } from '../effects/zoom.js';
import { dither, watcomNoise, advance } from '../effects/noise.js';

export const ZOOM_CALL = 14;              // archive entry 14 lands at 0x812a28
export const NOISE_MODE = 1;
export const ZOOM_ROW0 = 0xfac80000;      // the row-0 argument at 0x405314

export class Order2Scene {
  // page: the 64,000-byte buffer at 0x7b2a28 (blurred in place)
  // zoomSrc: archive entry 14
  // before/after: the 320 bytes either side of the page in the original's memory, which the
  // blur reads on its first and last rows
  constructor({ page, zoomSrc, before = null, after = null, noise = null }) {
    this.page = page;
    this.zoomSrc = zoomSrc;
    this.before = before;
    this.after = after;
    this.noise = noise || watcomNoise();
    this.noiseOffset = 0;                 // 0x87646c
  }

  frame(row, started) {
    const dst = new Uint8Array(PAGE_LEN);
    clear(dst);
    blur(this.page, this.before, this.after);
    dither(this.page, this.noise, this.noiseOffset, NOISE_MODE, dst);
    this.noiseOffset = advance(this.noiseOffset);
    if (started === 1 && row === 0) {
      scaleBlitAdd(this.zoomSrc, dst, 160, 100, ZOOM_ROW0);
    }
    return dst;
  }
}
