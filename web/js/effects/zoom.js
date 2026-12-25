// The four routines the zoom orders (loops 0x4052b2 and 0x4053ad) drive, transcribed from the
// disassembly in the DGROUP section of ad2.exe (they are overlay code loaded into DGROUP, so
// they only show up with `objdump -D`).
//
//   0x41872a(dst, len)             rep stosd of 0: len >> 2 dwords, no tail
//   0x41a454(page)                 in-place 3x3 "cross" average, forward, 64,000 bytes
//   0x419a75(x, y, src, dst, zoom) additive saturating 16.16 zoom blit
//   0x41a4b6(src) / 0x41a487(dst)  the 80x50 sprite: built from a 4-byte-per-pixel source and
//                                  added with saturation at the top-left of a 320-wide frame

export const PAGE_W = 320;
export const PAGE_H = 200;
export const PAGE_LEN = 0xfa00;          // 64,000

// 0x41872a
export function clear(dst, len = PAGE_LEN) {
  dst.fill(0, 0, (len >>> 2) << 2);
  return dst;
}

// 0x41a454: al = page[i-1], bl = page[i+1], ax = al + bl as 16-bit; then + page[i-320] and
// + page[i+320] in the same 16-bit al accumulator; al = ax >> 2 stored back at i.  It runs
// forward, so the left neighbour is already blurred and the up neighbour is from the previous
// row's pass.  The reads at i-1 and i-320 for the first row, and i+320 for the last, fall
// outside the page: `before` and `after` are the 320+1 bytes on either side in the original's
// flat memory (the pages at 0x7b2a28 live next to the 0x7a2a28 and 0x7c2a28 pages).
export function blur(page, before = null, after = null) {
  const at = (i) => (i < 0 ? (before ? before[before.length + i] : 0)
    : i >= PAGE_LEN ? (after ? after[i - PAGE_LEN] : 0) : page[i]);
  const edge = (i) => {
    page[i] = ((at(i - 1) + at(i + 1) + at(i - 320) + at(i + 320)) & 0xffff) >> 2;
  };
  for (let i = 0; i < 320; i++) edge(i);
  let left = page[319];                          // page[i - 1], already blurred
  for (let i = 320; i < PAGE_LEN - 320; i++) {   // every neighbour is inside the page here
    left = (left + page[i + 1] + page[i - 320] + page[i + 320]) >> 2;
    page[i] = left;
  }
  for (let i = PAGE_LEN - 320; i < PAGE_LEN; i++) edge(i);
  return page;
}

// 0x419a75.  The zoom argument is a 32-bit fixed-point number near 0x03200000: the visible
// half-extent is
//
//   scale  = trunc(((0x03200000 - zoom) << 16) / 0x03200000)      idiv, 64-bit dividend
//   extent = (scale * 0x800000) >> 28                              shrd 16 then sar 12
//   step   = floor(0x800000 / extent)                              unsigned div
//
// and the blit covers the square (x +- extent, y +- extent), sampling `src` with a 256-byte
// row stride, one byte per `step >> 16` pixels plus a 16.16 fraction.  Each pixel is
// dst[i] = min(255, dst[i] + src[...]).
export function scaleBlitAdd(src, dst, x, y, zoom) {
  const u32 = (v) => Number(BigInt.asUintN(32, v)) | 0;
  const a = (0x03200000 - (zoom | 0)) | 0;
  const scale = Number((BigInt(a) << 16n) / 0x03200000n) | 0;
  const eax = Number(BigInt.asIntN(32, (BigInt(scale) * 0x800000n) >> 16n));
  // `mov 0x419a2c,%cl` reads the byte inside the routine's *data area*: it is 0x10 there, so
  // the sar takes 16, not 12 (measured: zoom 0xc80000 draws the 192x192 square at 160,100)
  const extent = eax >> 16;
  if (extent === 0) return dst;
  const step = Math.floor(0x800000 / (extent >>> 0)) >>> 0;

  // clip: give up when the square is entirely off the 320x200 frame
  if (x + extent < 0 || y + extent < 0 || x - extent >= 320 || y - extent >= 200) return dst;

  // source offsets for the part of the square that is on screen
  let dx, dy, sx, sy, fracX;
  if (x > extent) {
    dx = x - extent; sx = 0; fracX = 0;
  } else {
    dx = 0;
    const t = Math.imul(extent - x, step);
    fracX = t & 0xffff;
    sx = t >>> 16;
  }
  if (y > extent) {
    dy = y - extent; sy = 0;
  } else {
    dy = 0;
    sy = (Math.imul(extent - y, step) >>> 16);
  }
  x = (x + extent) | 0;
  y = (y + extent) | 0;
  const xEnd = x < 320 ? x : 0x13f;                    // 0x419a4d (319, not 320)
  const yEnd = y < 200 ? y : 0xc8;                     // 0x419a51
  const w = xEnd - dx;
  const h = yEnd - dy;
  if (w <= 0 || h <= 0) return dst;

  const stepLo = step & 0xffff;
  const stepHi = step >>> 16;
  const rowStep = (stepHi << 8) >>> 0;                 // 0x419a61
  let edi = dx + dy * 320;
  let esi = sx + sy * 256;
  let vfrac = 0;                                       // word at 0x419a69
  for (let r = 0; r < h; r++) {
    let cx = fracX;                                    // cx = word[0x419a73] every row
    let colOff = 0;                                    // 0x419a65
    for (let i = 0; i < w; i++) {
      const v = dst[edi] + src[esi];
      dst[edi] = v > 255 ? 255 : v;
      const c = cx + stepLo;
      cx = c & 0xffff;
      if (c > 0xffff) { esi++; colOff++; }
      esi += stepHi;
      colOff += stepHi;
      edi++;
    }
    edi += 320 - w;
    esi -= colOff;
    esi += rowStep;
    vfrac += stepLo;
    if (vfrac > 0xffff) { vfrac &= 0xffff; esi += 256; }
  }
  return dst;
}

export const SPRITE_W = 80;
export const SPRITE_H = 50;

// 0x41a4b6: the sprite is 80x50 bytes taken from byte 0 of every 4th byte of a 320-wide image
// (row stride 1280 = 320 * 4), pixel 0 of each row.
export function spriteFromMask(src, out = new Uint8Array(SPRITE_W * SPRITE_H)) {
  let esi = 0;
  for (let r = 0; r < SPRITE_H; r++) {
    for (let c = 0; c < SPRITE_W; c++) {
      out[r * SPRITE_W + c] = src[esi];
      esi += 4;
    }
    esi += 0x3c0;                                      // 960, i.e. the rest of the 320-wide row
  }
  return out;
}

// 0x41873d(dst, src, n): dst[i] = min(255, dst[i] + src[i]) - the additive plate blit the
// sprite/mosaic order uses for its text strip (9600 bytes at frame offset 0x6a88).
export function addBuffers(dst, src, n) {
  for (let i = 0; i < n; i++) {
    const v = dst[i] + src[i];
    dst[i] = v > 255 ? 255 : v;
  }
  return dst;
}

// 0x418781(dst, level): add `level` (clamped to 255) to all 0xfa00 bytes, saturating.  The order
// uses it for the white flash at a new `pages` value and the fade near its end.
export function addBrightness(dst, level) {
  const v = level > 255 ? 255 : level & 0xff;
  for (let i = 0; i < PAGE_LEN; i++) {
    const s = dst[i] + v;
    dst[i] = s > 255 ? 255 : s;
  }
  return dst;
}

// 0x41a487(dst): add the 80x50 sprite with saturation at (0, 0) of a 320-wide frame
export function addSprite(dst, sprite) {
  let edi = 0;
  let j = 0;
  for (let r = 0; r < SPRITE_H; r++) {
    for (let c = 0; c < SPRITE_W; c++) {
      const v = dst[edi] + sprite[j];
      dst[edi] = v > 255 ? 255 : v;
      edi++; j++;
    }
    edi += 320 - SPRITE_W;
  }
  return dst;
}
