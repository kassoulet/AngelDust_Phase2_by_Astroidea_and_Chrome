// Order 1 of angeldust2: the tunnel, a polar warp of a rotated band of page 7, blended with
// the dithered page.  Two consecutive loops of the demo draw this passage:
//
//   loop 1 (0x404efe..0x4050b0, module order 1): dither page 0x7c2a28 (archive entry 10)
//   loop 2 (0x4050cf..0x405287, module order 2): the same code with page 0x7b2a28 (entry 11)
//                                                and level = 0xff - 4*row + trunc(30*sin(2t))
//
// Per present, loop 1:
//
//   row   = tracker row (0x4010b3)                   level = 4*row + trunc(30*sin(t))
//   c2    = trunc(sin(t/10)*350 + 650)               0x41a0c2
//   c0    = trunc(750 - |sin(t/20)*300|)             0x41a0c0
//   0x41a0e0(scratch)     slide page 7 through the scratch frame, then draw the rotozoomed
//                         band of texture 6 over it (0x41a428, 0x41a1ba)
//   0x4027e6(sin(t)*3000) flat row table from the scroll value 0x86510c (the argument is unused)
//   0x41b4a0(base+0xfa00, scratch)   the polar warp -> the tunnel buffer
//   0x401180(page, dithered)         noise pass (mode 1)
//   0x418abf(tunnel, dithered, base, level)
//   present(base);  [0x86510c] = sin(t/10)*50 + cos(t/3)*40 + sin(t/7)*30
//
// The frame time 0x8764b0 advances by the demo's 16 ms timer (0.1 per tick: 0x401150 adds
// [0x8764ac] to it; loop 0's exit sets [0x8764ac] = 0.1), so c0, c2, the level term and the
// scroll value all move from present to present.  The earlier port assumed t frozen at
// 421.2073059082031: that was true of the pre-session-22 harness dumps (its timer did not run)
// but not of the demo.  re/fullrun.py measures t for every present and the scene takes it per
// present now (`render(row, window, t, variant)`).
//
// 0x41a0e0 slides a 64,000-byte page 7 through the scratch frame: src = page + (0x578 - c2) +
// 320*(c0>>1), and it copies to the end of the 0xfa00-byte page with one wrap; the rest of the
// scratch frame keeps the previous frame's bytes. The rotozoom then writes a 220-row band that
// starts 10,560 bytes before the scratch frame and ends at +61,440, so the scene keeps one big
// buffer (the demo's 240,000-byte allocation at [0x8764f4]) with the frame at SCRATCH.
//
// The rotozoom is 16.16 fixed point with the 8192-scale sin/cos tables (0x842928 / 0x863a28),
// samples texture 6, and reads archive block 4 as 16-bit column displacements (0x843a28 holds
// the raw texture by the time the frame loop runs - 0x4045da's transform is overwritten by the
// archive decode that follows it).

import { sinCosTables, buildPolarMap, buildWarpTable, buildWordTable, rowTable, warp } from '../effects/polar.js';
import { dither, watcomNoise } from '../effects/noise.js';
import { crossfade2 } from '../effects/fade.js';

export const PAGE_CALL = 10;              // loop 1 dithers the "LIES" page 0x7c2a28
export const PAGE2_CALL = 11;             // loop 2 dithers page 0x7b2a28 (the one order 2 blurs)
export const SCROLL_CALL = 7;             // page 7, what the copy slides through the scratch
export const TEX_CALL = 6;                // 256x256 texture the rotozoom samples
export const TEXMAP_CALL = 5;             // block 0x4045da turns into the column-offset table
export const NOISE_MODE = 1;

export const T_FROZEN = Math.fround(421.2073059082031);   // 0x8764b0 at loop 1's first present
export const SCRATCH = 0x1f400;           // the scratch frame inside the scene buffer
export const F4_LEN = 240000;             // the demo's scratch allocation at [0x8764f4]

const u32 = (v) => Number(BigInt.asUintN(32, v)) | 0;     // low 32 bits as an int32
const mul = (a, b) => BigInt(a) * BigInt(b);              // exact 64-bit product

// 0x8764b0 -> the globals the tunnel loops derive from it (loop 1 and loop 2 share the code
// except for level: loop 1 adds trunc(30*sin(t)), loop 2 adds trunc(30*sin(2t)))
export function frameParams(t) {
  const c2 = Math.trunc(Math.sin(t / 10) * 350 + 650);            // 0x404f78 / 0x40515b
  const c0 = Math.trunc(750 - Math.abs(Math.sin(t / 20) * 300));  // 0x404f9a / 0x40517d
  const scroll = Math.fround(Math.fround(Math.sin(t / 10) * 50)
    + Math.fround(Math.cos(t / 3) * 40) + Math.fround(Math.sin(t / 7) * 30));   // tail of both
  const levelAdd = Math.trunc(Math.sin(t) * 30);                  // loop 1: 0x404f3a
  const levelAdd2 = Math.trunc(Math.sin(t * 2) * 30);             // loop 2: 0x405117
  return { c0, c2, scroll, levelAdd, levelAdd2 };
}

// loop 1: level = 4*row + trunc(30*sin(t)), with the demo's "row 0 after the first row" special
// case (level 255 instead of 0) and the clamp at [0, 255] (0x407b8e)
export function levelForRow(row, levelAdd, started) {
  let level = 4 * row;
  if (level === 0 && started) level = 0xff;
  level += levelAdd;
  if (level > 0xff) level = 0xff;
  if (level < 0) level = 0;
  return level;
}

// loop 2 (0x4050e7..0x405158): level = 0xff - 4*row + trunc(30*sin(2t)); the row-0 special case
// sets the base to 0 (not 0xff) after the first row, then clamps to [0, 255] (0x407baa)
export function levelForRow2(row, levelAdd2, started) {
  let level = 0xff - 4 * row;
  if (level === 0xff && started) level = 0;
  level += levelAdd2;
  if (level > 0xff) level = 0xff;
  if (level < 0) level = 0;
  return level;
}

// 0x41a1ba: 220 rows of 320 columns; each source texel writes five scanlines (0x280, 0x3c0,
// 0x500, 0x640, 0x780 bytes apart)
export class Rotozoom {
  constructor(page7, tex6, texMap4) {
    this.page = page7;                     // 64,000 bytes, archive call 7
    this.tex = tex6;                       // 65,536 bytes, archive call 6 (256x256)
    this.words = buildWordTable(texMap4);  // 0x843a28 as 65,536 16-bit column displacements
    const { sin, cos } = sinCosTables();
    this.sin = sin;
    this.cos = cos;
    this.ax78 = 110;                       // 0x41a078, -= 8 per frame
    this.ax7c = 120;                       // 0x41a07c, += 4 per frame
    this.row0 = 230;                       // 0x41a080
    this.row1 = 250;                       // 0x41a084
  }

  // 0x41a0e0(dest): dest is the scratch frame inside `buf`
  frame(buf, dest, c0, c2) {
    // the sliding copy (rep movsl, so whole dwords only)
    let src = (0x578 - c2) + 320 * (c0 >> 1);
    let len = 64000 - src;
    if (len <= 0) {
      len += src;
      src -= 64000;
      len -= src;
    }
    const page = this.page, n = len & ~3;
    buf.set(page.subarray(src, src + n), dest);
    this.row1 = (230 + ((c0 - 0x15e) >> 3)) & 0xffff;
    // 0x41a428 (ax78 -= 8, ax7c += 4) is called *before* the band at 0x41a1ba, so the band
    // samples with the already-advanced scan offsets (measured: 0x41a078 = 102, 0x41a07c = 124
    // inside the band at order 7's first present, from the load's 110 / 120)
    this.ax78 = (this.ax78 - 8) | 0;
    this.ax7c = (this.ax7c + 4) | 0;
    this.band(buf, dest, c0, c2);
    // the clamp after the band
    if (this.row0 < 1) this.row0 = 1;
    const last = (this.row1 - 1) & 0xffff;
    if (this.row0 > last) this.row0 = last;
  }

  band(buf, dest, c0, c2) {
    const words = this.words, page = this.tex;
    const A = this.cos[c0], C = this.sin[c0], F = this.cos[c2], G = this.sin[c2];
    // 0x41a094: cos(c0)*110 + (-sin(c0))*64 (0x41a206 negates sin and shifts it left by 6)
    let D = (Math.imul(A, 110) + Math.imul(-C, 64)) | 0;
    let B = ((A << 7) + Math.imul(C, 110)) | 0;                  // 0x41a090
    let E = (Math.imul(F, -160) + u32(mul(G, B) >> 13n)) | 0;    // 0x41a08c
    B = (u32(mul(F, B) >> 13n) - Math.imul(G, -160)) | 0;
    const H = u32(mul(G, C) >> 13n);                             // 0x41a09c
    const Cn = u32(mul(F, C) >> 13n);                            // 0x41a0a0
    const Gn = -G;
    let Ev = E, Bv = B, Dv = D;
    const span = (-((this.row1 - this.row0) << 16)) | 0;         // 0x41a0b4
    let d0 = 0x13240;                                           // 0x41a0d0
    for (let r = 0; r < 220; r++) {
      // 0x41a2f0's `cmp $0xfffe0000` is dead (0x41a2fa compares again and its flags win): the
      // row is drawn only when Dv > 0x20000
      if (Dv > 0x20000) {
        // idiv: the dividend is the 64-bit pair (edx:eax) built at 0x41a311-0x41a314, with
        // `shld $16` only - the asm does not shift eax, unlike the 0x419a75 variant
        const hi = (((span < 0 ? 0xffff : 0) << 16) | ((span >>> 16) & 0xffff)) >>> 0;
        const dividend = BigInt.asIntN(64, (BigInt(hi) << 32n) | BigInt(span >>> 0));
        const step = Number(dividend / BigInt(Dv)) | 0;
        // ecx = low32(step*E') with its low half replaced by the top 16 bits of
        // low32(step*B' >> 16), then cl by (step*B' >> 32) + 0x41a07c
        const pe = Math.imul(step, Ev);
        const pb = u32(mul(step, Bv) >> 16n);
        let cl = (((u32(mul(step, Bv) >> 32n)) & 0xff) + (this.ax7c & 0xff)) & 0xff;
        let bl = ((u32(mul(step, Ev) >> 32n) & 0xff) + (this.ax78 & 0xff)) & 0xff;
        let ecx = ((pe & 0xffff0000) | (pb & 0xff00) | cl) | 0;
        // ebx = (bits 16..31 of step*B') << 16 | ch(=cl)<<8 | bl; the top half comes in through
        // `ror $16` + `xor %ax,%ax` + `or %eax,%ebx` (0x41a34a-0x41a35d)
        let ebx = ((((pb & 0xffff) << 16) | (cl << 8) | bl)) | 0;
        // ebp = low32(step*F) with bp = bits 32..47 of step*G ; esi = ror16(low32(step*G>>16))
        const pg = mul(step, Gn);
        const g16 = u32(pg >> 16n);                       // low32 of step*G >> 16
        const f16 = u32(mul(step, F) >> 16n);             // low32 of step*F >> 16
        const ebp = ((Math.imul(step, F) & 0xffff0000) | ((g16 >>> 16) & 0xffff)) | 0;
        const esi = (((g16 & 0xffff) << 16) | (f16 >>> 16)) | 0;
        // 0x41a393..0x41a39a: `edi = 0x10900 - d0; add edi,[0x41a0dc]`.  That add's carry is
        // still set when the column loop's first `adc ecx,ebp` runs (the two movs in between
        // leave the flags alone), and for the band's first 33 rows 0x10900 - d0 is negative, so
        // edi is a huge unsigned value and adding the scratch pointer carries: the demo's scan
        // accumulator is one higher from the first column on.  Measured on order 7's phase A
        // present 8 (the band trace at 0x41a3af in re/o7probe2.py).
        let cf = (0x10900 - d0) < 0 ? 1 : 0;
        let edi = 0x10900 - d0 + dest;
        // both adds are `adc`: the carry out of bit 31, from the operands and the sum
        for (let c = 0; c < 320; c++) {
          const a = (ecx + ebp + cf) | 0;
          cf = ((ecx & ebp) | ((ecx | ebp) & ~a)) >>> 31;
          ecx = a;
          const b = (ebx + esi + cf) | 0;
          cf = ((ebx & esi) | ((ebx | esi) & ~b)) >>> 31;
          const idx = (b & 0xff) | ((a & 0xff) << 8);
          ebx = (b & 0xffff0000) | idx;                             // mov %cl,%bh
          const v = page[idx];                                      // mov %bx,%dx
          const at = edi + words[idx];
          buf[at + 0x280] = v;
          buf[at + 0x3c0] = v;
          buf[at + 0x500] = v;
          buf[at + 0x640] = v;
          buf[at + 0x780] = v;
          edi++;
        }
      }
      Ev = (Ev - H) | 0;
      Bv = (Bv - Cn) | 0;
      Dv = (Dv - A) | 0;
      d0 -= 0x140;
    }
  }
}

export class Order1Scene {
  constructor({ page, page2 = null, page7, tex, texmap, palette }) {
    this.page = page;                      // page 10, the dithered page of loop 1
    this.page2 = page2;                    // page 11 (0x7b2a28), loop 2's dither page
    this.palette = palette;
    this.rot = new Rotozoom(page7, tex, texmap);
    this.map = buildPolarMap();
    this.tab = buildWarpTable();
    this.noise = watcomNoise();
    this.buf = new Uint8Array(F4_LEN);     // [0x8764f4]
    this.tunnel = new Uint8Array(64000);   // base + 0xfa00
    this.dithered = new Uint8Array(64000);
    this.pixels = new Uint8Array(64000);   // base
    this.rows = new Uint8Array(256);
    this.scroll = frameParams(T_FROZEN).scroll;   // 0x86510c at loop 1's first present
    this.started = false;                  // 0x87650c (reset at each loop's entry)
    this.variant = 1;
    this.k = 0;
  }

  // one present.  `window` is the noise window (0x87646c) the original used for this frame;
  // `t` is the frame time 0x8764b0; `variant` is 1 for loop 1 (0x404efe) and 2 for loop 2
  // (0x4050cf: page 0x7b2a28 and the other level formula; the geometry, the scan knobs and the
  // scratch all carry over from loop 1).
  // the state one present leaves, without its picture: a seek runs this for the presents
  // nobody sees (tools/test-skip.mjs compares it with render()).  The scratch frame is state:
  // bytes the slide copy and the band do not reach keep what earlier presents wrote.
  skip(row, window, t = T_FROZEN, variant = 1) {
    if (variant !== this.variant) { this.variant = variant; this.started = false; }
    const p = frameParams(Math.fround(t));
    if (row > 0) this.started = true;
    this.rot.frame(this.buf, SCRATCH, p.c0, p.c2);
    this.scroll = p.scroll;
    this.k++;
  }

  render(row, window, t = T_FROZEN, variant = 1) {
    if (variant !== this.variant) { this.variant = variant; this.started = false; }
    const tf = Math.fround(t);
    const p = frameParams(tf);
    if (row > 0) this.started = true;
    const level = variant === 2
      ? levelForRow2(row, p.levelAdd2, this.started)
      : levelForRow(row, p.levelAdd, this.started);
    const page = variant === 2 ? this.page2 : this.page;
    this.rot.frame(this.buf, SCRATCH, p.c0, p.c2);
    this.rows = rowTable(this.scroll);
    warp(this.buf, SCRATCH, this.map, this.tab, this.rows, this.tunnel);
    dither(page, this.noise, window, NOISE_MODE, this.dithered);
    crossfade2(this.tunnel, this.dithered, level, this.pixels);
    this.scroll = p.scroll;
    this.k++;
    return { level, pixels: this.pixels };
  }
}
