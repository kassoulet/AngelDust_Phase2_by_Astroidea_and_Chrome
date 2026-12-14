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
// blit.  The order's loop and the archive pages it copies are not ported yet.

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
export function lensWarp(dst, src, tab, dstOff = 0) {
  for (let row = 10; row < 0xbe; row++) {
    const ry = (tab[row] + row) | 0;
    for (let col = 10; col < 0x136; col += 2) {
      const cx = (tab[col] + col) | 0;
      const idx = (Math.imul(ry, FRAME_W) + cx) | 0;
      if ((idx >>> 0) <= FRAME_LEN) {
        const d = dstOff + row * FRAME_W + col;
        dst[d] = src[idx];
        dst[d + 1] = src[idx + 1];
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
