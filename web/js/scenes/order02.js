// Order 2 of angeldust2: the zoom/blur chain.  Two consecutive loops draw this passage:
//
//   loop 3 (0x4052b2..0x405382, module order 3): the loop below
//   loop 4 (0x4053ad..0x40550f, module order 4): clear + blur + dither on the same page
//          (0x7b2a28, archive entry 11), then the zooms gated by the page flag:
//            row 0, flag 0  -> 0x419a75 at ((-0x538) << 16) = 0xfac80000
//            row 0, flag 1  -> 0x419a75 at 0x0ac80000
//            row > 0, flag 1 -> 0x419a75 at ((row << 6) - 0x538) << 16
//            row > 0, flag 0 -> no zoom
//          (0x407bfb / 0x405464 / 0x40548f).  Its level computation
//          ((row << 1) + 0x80 + trunc(30*sin(2t)), 0x4053c5..0x40541a) is stored at 0x876514 and
//          never read by this loop.
//
// Loop 3, per present:
//
//   0x41872a(dst, 0xfa00)          clear the frame
//   0x41a454(page)                 blur the page in place: p[i] = (p[i-1] + p[i+1] + p[i-320]
//                                  + p[i+320]) >> 2, forward, so the page dissolves a little
//                                  more every frame (nothing redraws it in this loop)
//   0x401180(page, dst)            the noise pass (mode 1), as in orders 0 and 1
//   0x419a75(160, 100, entry 14, dst, zoom)
//                                  an additive saturating zoom of archive entry 14 every frame.
//                                  The zoom argument is 0xfac80000 only when the tracker row is
//                                  0 *and* the order has already passed a row 0 (0x87650c == 1);
//                                  otherwise Watcom's split block at 0x407bc6 computes
//                                  (200 - 24*row) << 16, so row 0's first pass and every row
//                                  get their own extent.
//   present(dst)                   the frame is the dithered page plus that zoom, no crossfade
//
// The two loops share the page and the noise window, which is why one scene object handles
// both: variant 3 is loop 3, variant 4 is loop 4.  The page is archive entry 11 (0x7b2a28),
// the same page loop 2 (the tunnel's second loop) dithers.

import { clear, blur, scaleBlitAdd, PAGE_LEN } from '../effects/zoom.js';
import { dither, watcomNoise, advance } from '../effects/noise.js';

export const ZOOM_CALL = 14;              // archive entry 14 lands at 0x812a28
export const PAGE_CALL = 11;              // the blurred page 0x7b2a28
export const NOISE_MODE = 1;
export const ZOOM_ROW0 = 0xfac80000;      // the row-0 argument at 0x405314 = ((-0x538) << 16)
export const ZOOM_ROW0_B = 0x0ac80000;    // loop 4's other row-0 argument (0x4054a1)

// loop 3's zoom argument: 0xfac80000 on a row 0 that is not the order's first pass, otherwise
// the split block at 0x407bc6: `imul $0x18,row; 0xc8 - that; << 16`
export function zoomForRow(row, started) {
  if (started === 1 && row === 0) return ZOOM_ROW0;
  return ((200 - 24 * row) << 16) | 0;
}

// loop 4's zoom argument, or null when it draws no zoom (0x40544a..0x4054bd, 0x407bfb)
export function zoomForRow4(row, started) {
  if (row === 0) return started === 1 ? ZOOM_ROW0_B : ZOOM_ROW0;
  return started === 1 ? (((row << 6) - 0x538) << 16) : null;
}

export class Order2Scene {
  // page: the 64,000-byte buffer at 0x7b2a28 (blurred in place), archive entry 11
  // zoomSrc: archive entry 14
  // before/after: the 320 bytes either side of the page in the original's memory, which the
  // blur reads on its first and last rows
  constructor({ page, zoomSrc, before = null, after = null, noise = null }) {
    this.page = page;
    this.zoomSrc = zoomSrc;
    this.before = before;
    this.after = after;
    this.noise = noise || watcomNoise();
    this.noiseOffset = 0;                 // 0x87646c when the replay starts here
    this.started = false;                 // 0x87650c
    this.variant = 3;
  }

  // one present.  `window` is the noise window 0x87646c for this present (pass null to use the
  // scene's own rolling counter, for replays that start with the window at 0); `variant` is 3
  // for loop 3 and 4 for loop 4 (whose flag 0x87650c loop 3's exit clears again).
  frame(row, started = null, window = null, variant = 3) {
    if (variant !== this.variant) { this.variant = variant; this.started = false; }
    if (started === null) started = this.started;
    else this.started = started;
    if (row > 0) this.started = true;
    const win = window === null ? this.noiseOffset : window;
    const dst = new Uint8Array(PAGE_LEN);
    clear(dst);
    blur(this.page, this.before, this.after);
    dither(this.page, this.noise, win, NOISE_MODE, dst);
    this.noiseOffset = advance(win);
    const zoom = variant === 4 ? zoomForRow4(row, this.started ? 1 : 0)
      : zoomForRow(row, this.started ? 1 : 0);
    if (zoom !== null) scaleBlitAdd(this.zoomSrc, dst, 160, 100, zoom);
    return dst;
  }

  // the state one present leaves, without its picture: a seek runs this for the presents
  // nobody sees (tools/test-skip.mjs compares it with render())
  skip(row, window, variant) {
    if (variant !== this.variant) { this.variant = variant; this.started = false; }
    if (row > 0) this.started = true;
    blur(this.page, this.before, this.after);
    this.noiseOffset = advance(window);
  }
}
