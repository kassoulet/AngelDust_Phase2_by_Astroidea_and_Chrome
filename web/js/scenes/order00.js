// Order 0 of angeldust2: the "LIES are filling up your body" page, dithered and faded in.
//
// The demo loads its archive into fixed buffers (0x401876(index, dest); the call list is in
// ovl.js) and then runs one hand-written loop per music order.  The first loop
// (0x404d3f..0x404ed9) does, per frame:
//
//   level = 256 - 4*row + trunc(10*sin(t/2)), clamp 255      (0x404dc4)
//   0x401180(0x7c2a28, dithered)                            noise pass, mode 1 (0x87c119)
//   0x418abf([0x8764f0]=0, dithered, out, level)            crossfade over black
//   0x409d3f(out)                                           present
//   t += 0.2                                                (0x404e78)
//
// 0x7c2a28 is the page from archive call 10 and stays there for the whole order; the palette
// is archive call 1, expanded by 0x4010e0/0x409d04 as 4 * the 6-bit values in BGR order.

import { dither, advance, watcomNoise } from '../effects/noise.js';
import { levelForRow, stepTime, crossfade } from '../effects/fade.js';

export const PAGE_CALL = 10;              // "LIES are filling up my body"
export const PALETTE_CALL = 1;            // 768-byte 6-bit palette -> 0x864a68
export const NOISE_MODE = 1;              // [0x87c119] = 1 for this scene

// 0x864a68: out[3i+0] = 4*in[3i+2], out[3i+1] = 4*in[3i+1], out[3i+2] = 4*in[3i]
export function paletteFromBlock(block) {
  const out = new Uint8Array(768);
  for (let i = 0; i < 256; i++) {
    out[3 * i] = 4 * block[3 * i + 2];
    out[3 * i + 1] = 4 * block[3 * i + 1];
    out[3 * i + 2] = 4 * block[3 * i];
  }
  return out;
}

export class Order0Scene {
  constructor(archive) {
    this.page = archive.decode(PAGE_CALL);
    this.palette = paletteFromBlock(archive.decode(PALETTE_CALL));
    this.noise = watcomNoise();
    this.offset = 0;                     // 0x87646c
    this.t = 0;                          // 0x8764b0
    this.dithered = new Uint8Array(this.page.length);
    this.pixels = new Uint8Array(this.page.length);
  }

  // The browser has no archive: the site ships the two blocks themselves (web/data/order0/,
  // written by web/tools/mkorder0data.mjs with the same decoder), so build the scene from them.
  static fromBuffers(page, palette) {
    const scene = Object.create(Order0Scene.prototype);
    scene.page = page;
    scene.palette = palette;
    scene.noise = watcomNoise();
    scene.offset = 0;
    scene.t = 0;
    scene.dithered = new Uint8Array(page.length);
    scene.pixels = new Uint8Array(page.length);
    return scene;
  }

  // level for the current t and the given tracker row
  level(row) {
    return levelForRow(row, this.t);
  }

  // one frame: returns the 8-bit index frame and advances the window and the frame time
  render(row, level = levelForRow(row, this.t)) {
    dither(this.page, this.noise, this.offset, NOISE_MODE, this.dithered);
    this.offset = advance(this.offset);
    crossfade(this.dithered, level, this.pixels);
    this.t = stepTime(this.t);
    return { level, pixels: this.pixels };
  }
}
