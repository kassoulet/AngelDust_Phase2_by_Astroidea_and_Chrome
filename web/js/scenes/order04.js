// The music order after the sprite/mosaic order.
//
// The order's setup runs at 0x406099..0x406123 after order 3's loop exits, and its per-frame
// loop is 0x406123..0x4064dd; its presents return to 0x4064cb.  Per present:
//
//   0x406123  call 0x4010b3            music order and row ([0x876550] / [0x87654c])
//   0x406128  row in GLOW_ROWS -> [0x876514] = 0xc8 (200)
//   0x4061d3  pages != cur and row in FADE_ROWS -> [0x8764fc] = 0xc8
//   0x406373  [0x876514] -= 0x19 when not 0
//   0x406383  [0x8764fc] -= 0x32 when not 0
//   0x406393  clear [0x8764ec] (0x41872a, 0xfa00 bytes)
//   0x4063a6  call 0x4240e7            add a starfield into [0x8764ec]
//   0x4063ab  u = t/100; index = trunc(100*(sin u + cos u));
//             phase = (sin u + cos(t/10))/40
//   0x4063fc  call 0x402439(index, phase)  rebuild the sine table at 0x843927
//   0x406401  crossfade(0x822a28, frame, frame, [0x876514])   archive entry 15
//   0x406420  crossfade(0x802a28, frame, frame, [0x8764fc])   archive entry 16
//   0x406444  pages != cur: if row >= 0x38 and row is even, call 0x4251f0
//   0x406474  row < 0x38 -> call 0x4251f0
//   0x406482  dither [0x8764ec] (0x401180; [0x87c119] = 2)
//   0x40648e  pages == cur and row <= 0x10: add (0x10 - row) << 4 (0x418781)
//   0x4064c1  present [0x8764ec] (0x409d3f)
//
// [0x8764b0] (t) is set to 0 at 0x4060b3; the loop itself does not advance it, but the demo's
// 16 ms timer (0x401150) adds [0x8764ac] = 0.01 on every tick, so t rises by about 0.006 per
// present and the sine table is rebuilt with a slightly different (index, phase) each time.
// The dump carries t per present and render() takes it.
//
// The two drawn layers are now ported and checked against direct calls in re/o4probe.py:
//
//   0x4240e7  the starfield: five passes of 100 rows x 160 columns, each a 2x2 pixel block.
//             The texture is [0x8764f4] (the zoom page, archive entry 14); the per-pixel and
//             per-row steps come from four 256-word tables.  The five (index, speed) pairs
//             start at (0,500), (32,400), (64,300), (96,200), (128,100) and advance by
//             +2 / -10 on every call; on the 10th call (0x4248a5) the indices rotate one slot
//             down, index 1 gains 16, and the speeds restart.
//   0x4251f0  a band: the 50x80 word map at 0x5866b8 (built once by 0x402304) indexes archive
//             entry 2 through the sine table at 0x843927, then a 0x64 border is stored around
//             it.  Its only state is the 16-bit scroll byte pair at 0x4252c7.
//
// 0x4252d0, 0x4257be, 0x42580d, 0x4040e8 belong to the *next* order's loop.
// No frame of this order has been dumped from the demo's own timeline yet (it is reached after
// about 10,700 presents, roughly an hour of harness time), so the scene's whole-frame output is
// not checked against the demo.  The layers are checked one by one against the probe.

import { crossfade2 } from '../effects/fade.js';
import { dither } from '../effects/noise.js';
import { addBrightness } from '../effects/zoom.js';

export const ORDER4_PRESENT = 0x4064cb;      // return address of the present call
export const KEY_VALUE = 0xc8;               // the value the row keys store (200)
export const GLOW_STEP = 0x19;               // [0x876514] decays 25 per present
export const FADE_STEP = 0x32;               // [0x8764fc] decays 50 per present
export const FRAME_W = 320;
export const FRAME_LEN = 0xfa00;

// rows that set [0x876514] = 200 (0x406128..0x4061d0)
export const GLOW_ROWS = [0x00, 0x0e, 0x10, 0x1e, 0x20, 0x26, 0x28, 0x2e, 0x30];
// rows that set [0x8764fc] = 200 when pages != cur (0x4061d3..0x406370)
export const FADE_ROWS = [
  0x00, 0x03, 0x06, 0x08, 0x0b, 0x0e, 0x10, 0x16, 0x1c, 0x20, 0x23,
  0x26, 0x28, 0x2b, 0x2e, 0x30, 0x33, 0x36, 0x38, 0x3b, 0x3e,
];

// 0x402439(index, phase): fills the byte table at 0x843927.  edx starts at 0, the store happens
// after `inc edx`, and the sine is of the *old* edx, so tab[k] = trunc(sin((k-1)*phase)*index)
// for k = 1..0x100; tab[0] is left alone.  The phase arrives as a float32 (0x4063de).
export function sineTable(index, phase, out = new Int8Array(0x101)) {
  for (let i = 1; i <= 0x100; i++) {
    out[i] = Math.trunc(Math.sin((i - 1) * phase) * index) & 0xff;
  }
  return out;
}

// 0x4063ab..0x4063f6: the per-present frequency.  t is the float32 [0x8764b0].
//   u = t/100 (as a float32 division of the float), index = trunc(100*(sin u + cos u)),
//   phase = (sin u + cos(t/10))/40, all with the 0x40a698 truncation where the demo takes a
//   fistp.  The phase is stored with `fstp dword [esp]`, so it is a float32.
export function loopPhase(t) {
  const tf = Math.fround(t);
  const u = tf / 100;
  const index = Math.trunc(100 * (Math.sin(u) + Math.cos(u)));
  const phase = Math.fround((Math.sin(u) + Math.cos(tf / 10)) / 40);
  return { u, index, phase };
}

// The state the loop keeps in [0x876514] and [0x8764fc]: a row key sets it to 200, every
// present subtracts 25 or 50 (to 0, not below), and the crossfade uses it as its level.
export function stepCounters(row, pages, cur, state = { glow: 0, fade: 0 }) {
  if (GLOW_ROWS.includes(row)) state.glow = KEY_VALUE;
  if (pages !== cur && FADE_ROWS.includes(row)) state.fade = KEY_VALUE;
  // 0x406373/0x406383 test for 0 and then always subtract, so a value never goes below 0 here
  // only because 200 is a multiple of both steps (200 - 8*25 = 200 - 4*50 = 0)
  if (state.glow !== 0) state.glow -= GLOW_STEP;
  if (state.fade !== 0) state.fade -= FADE_STEP;
  return state;
}

// 0x40648e: when the order is about to change and the row is in its first 17, the frame gets a
// flat add that fades out: (0x10 - row) << 4.
export function brightnessFor(row, pages, cur) {
  return pages === cur && row <= 0x10 ? (0x10 - row) << 4 : 0;
}

// ---- 0x4240e7, the starfield ------------------------------------------------
//
// star.bin holds the four 256-word tables in address order:
//   0  0x4248f5  1  0x424af5  2  0x424cf5  3  0x424ef5
// Their use, from 0x424102..0x4241bb:
//   table 1 x speed -> the x step per column      ([0x424069])
//   table 0 x speed -> the y step per column      ([0x42406b])
//   table 3 x speed -> the x step per row         ([0x42406d])
//   table 2 x speed -> the y step per row         ([0x42406f])
// Each product is a signed 16x16 multiply; `shld dx,ax,8` keeps its low 16 bits after >> 8.
// The start is 0x8000 - 80*stepX - 25*stepRowX for x and 0x8000 - 80*stepY - 50*stepRowY for
// y, all 16-bit.  The inner loop adds before sampling, so the first sample is one step in.
export const STAR_TABLES = 4;
export const STAR_TABLE_LEN = 256;
export const STAR_SHIFT = [5, 4, 3, 2, 1];             // 0x424068 per pass
export const STAR_SKIP_ZERO = [false, false, false, true, true];   // passes 4 and 5 `cmp` 0

export function starfieldSetup() {
  // 0x42408b: 0x424079/7a, 0x424078/7c, 0x424077/7e, 0x424076/80, 0x424075/82
  return { index: [0, 32, 64, 96, 128], speed: [500, 400, 300, 200, 100], calls: 10 };
}

function stepWord(tables, k, idx, speed) {
  return (Math.imul(tables[k * STAR_TABLE_LEN + idx], speed) >> 8) & 0xffff;
}

// one of the five passes (shift 5..1); writes 2x2 blocks to the whole 320x200 frame
export function starfieldPass(frame, tex, tables, idx, speed, shift, skipZero) {
  const m16 = (v) => v & 0xffff;
  const sx = stepWord(tables, 1, idx, speed);     // 0x424069
  const sy = stepWord(tables, 0, idx, speed);     // 0x42406b
  const rx = stepWord(tables, 3, idx, speed);     // 0x42406d
  const ry = stepWord(tables, 2, idx, speed);     // 0x42406f
  let x = m16(0x8000 - 80 * sx - 25 * rx);
  let y = m16(0x8000 - 80 * sy - 50 * ry);
  let p = 0;
  for (let r = 0; r < 100; r++) {
    let ax = x, dx = y;
    for (let c = 0; c < 160; c++) {
      ax = m16(ax + sx);
      dx = m16(dx + sy);
      const t = tex[((dx >>> 8) << 8) | (ax >>> 8)];
      if (!(skipZero && t === 0)) {
        const v = t >>> shift;
        for (let o = 0; o < 4; o++) {
          const i = p + (o & 1) + (o >> 1) * FRAME_W;
          const s = frame[i] + v;
          frame[i] = s > 255 ? 255 : s;
        }
      }
      p += 2;
    }
    x = m16(x + rx);
    y = m16(y + ry);
    p += FRAME_W;                                 // the inner loop left p at the row's end
  }
  return frame;
}

// the parameters after one call of 0x4240e7
export function starfieldStep(state) {
  for (let k = 0; k < 5; k++) {
    state.index[k] = (state.index[k] + 2) & 0xff;
    state.speed[k] = (state.speed[k] - 10) & 0xffff;
  }
  state.calls -= 1;
  if (state.calls === 0) {
    const old = state.index.slice();
    // ror dword [0x424075], 8 : i5=i4, i4=i3, i3=i2, i2=i1 (then i1 += 16)
    state.index[4] = old[3];
    state.index[3] = old[2];
    state.index[2] = old[1];
    state.index[1] = old[0];
    state.index[0] = (old[0] + 0x10) & 0xff;
    state.speed = [500, 400, 300, 200, 100];
    state.calls = 10;
  }
}

// one call of 0x4240e7: five passes, then the parameters advance; every 10th call rotates
// the five indices (0x4248a5) and restarts the speeds.
export function starfield(frame, tex, tables, state) {
  for (let k = 0; k < 5; k++) {
    starfieldPass(frame, tex, tables, state.index[k] & 0xff, state.speed[k],
      STAR_SHIFT[k], STAR_SKIP_ZERO[k]);
  }
  starfieldStep(state);
  return frame;
}

// ---- 0x4251f0, the band -----------------------------------------------------
//
// The routine draws 80x50 bytes at frame offset 0x96d2 (row 120, column 210) and then stores a
// 0x64 border: 0x29 words at 0x9591 and at 0xd551 (rows 119 and 170, columns 209..290) and two
// 0x34-byte columns at 0x9591 and 0x95e2.  Its scroll is the word at 0x4252c7: dl += 3 and
// dh -= 2 on every call, and it is kept for the next call.  (0x4250f8 is the twin routine for
// the left-hand band: 0x9605, border 0x94c4/0xd484/0x9515; this order does not call it.)
export const BAND_W = 80;
export const BAND_H = 50;
export const BAND_SRC = 0x96d2;
export const BAND_LEVEL = 0x64;
export const BAND_MAP_LEN = BAND_W * BAND_H;

export function bandStart() {
  return { dh: 0, dl: 0 };
}

export function bandFrame(frame, tex, bandmap, sine, state) {
  const dl = (state.dl + 3) & 0xff;
  const dh = (state.dh - 2) & 0xff;
  const scroll = (dh << 8) | dl;
  let p = BAND_SRC;
  let k = 0;
  for (let r = 0; r < BAND_H; r++) {
    for (let c = 0; c < BAND_W; c++, k++) {
      const raw = bandmap[k] & 0xffff;
      let bx = ((raw & 0xff) << 8) | (raw >>> 8);        // xchg bl,bh
      bx = (bx + scroll) & 0xffff;
      let bh = bx >>> 8;
      const bl = bx & 0xff;
      const al = bh;
      bh = (bh + sine[al + 1] + al) & 0xff;              // 0x42513d..0x425143
      const b = (bl + bh) & 0xff;
      frame[p] = tex[(bh << 8) | b];
      p++;
    }
    p += FRAME_W - BAND_W;
  }
  for (let i = 0; i < 0x29; i++) {
    frame[0x9591 + 2 * i] = BAND_LEVEL;
    frame[0x9591 + 2 * i + 1] = BAND_LEVEL;
  }
  for (let i = 0; i < 0x29; i++) {
    frame[0xd551 + 2 * i] = BAND_LEVEL;
    frame[0xd551 + 2 * i + 1] = BAND_LEVEL;
  }
  for (let i = 0; i < 0x34; i++) frame[0x9591 + i * FRAME_W] = BAND_LEVEL;
  for (let i = 0; i < 0x34; i++) frame[0x95e2 + i * FRAME_W] = BAND_LEVEL;
  state.dl = dl;
  state.dh = dh;
  return frame;
}

// The chain: clear, starfield, sine table, the two crossfades, the band, the dither and the
// brightness add.  `zoom` is archive entry 14 ([0x8764f4]), `bandSrc` entry 2 ([0x865110]),
// `source15`/`source16` are archive entries 15 and 16 (the crossfade sources).  As in order 3,
// the dither's window starts at 0 and 0x401180 advances it by 0x367 after the pass.
export class Order4Scene {
  constructor({ source15, source16, zoom, bandSrc, star, bandmap, noise = null, t = 0 }) {
    this.source15 = source15;              // 64,000 bytes, archive entry 15 (0x822a28)
    this.source16 = source16;              // 64,000 bytes, archive entry 16 (0x802a28)
    this.zoom = zoom;                      // 65,536 bytes, archive entry 14
    this.bandSrc = bandSrc;                // 65,536 bytes, archive entry 2
    this.star = new Int16Array(star.buffer, star.byteOffset, STAR_TABLES * STAR_TABLE_LEN);
    this.bandmap = bandmap;                // 4,000 words, 0x5866b8
    this.noise = noise;
    this.t = t;
    this.state = { glow: 0, fade: 0 };
    this.starState = starfieldSetup();     // [0x424075..0x424084], set by 0x42408b
    this.bandState = bandStart();          // [0x4252c7] = 0
    this.win = 0;                          // [0x87646c] = 0 at the order's start
    this.frame = new Uint8Array(FRAME_LEN);
    this.tmp = new Uint8Array(FRAME_LEN);
    this.table = new Int8Array(0x101);
  }

  // one present; `pages` and `cur` are [0x876550] and [0x8764cc] and `t` is the float32
  // [0x8764b0] for this present (the 16 ms timer adds [0x8764ac] = 0.01 between presents)
  render(row, pages, cur, t = this.t) {
    this.t = t;
    stepCounters(row, pages, cur, this.state);
    return this.draw(row, pages, cur);
  }

  // the state one present leaves, without its picture: a seek runs this for the presents
  // nobody sees (tools/test-skip.mjs compares it with render())
  skip(row, pages, cur, t) {
    this.t = t;
    stepCounters(row, pages, cur, this.state);
    starfieldStep(this.starState);
    if (row < 0x38 || (pages !== cur && row % 2 !== 1)) {
      this.bandState.dl = (this.bandState.dl + 3) & 0xff;
      this.bandState.dh = (this.bandState.dh - 2) & 0xff;
    }
    this.win += 0x367;
    if (this.win >= FRAME_LEN) this.win = 0;
  }

  // the drawing half, 0x406393..0x4064c1.  `state` holds the two counters [0x876514] and
  // [0x8764fc]; render() steps them from the row keys first, the harness test sets them.
  draw(row, pages, cur, state = this.state) {
    this.frame.fill(0);                    // 0x406393
    starfield(this.frame, this.zoom, this.star, this.starState);   // 0x4063a6
    const { index, phase } = loopPhase(this.t);
    sineTable(index, phase, this.table);   // 0x4063fc
    crossfade2(this.source15, this.frame, state.glow, this.tmp);   // 0x406401
    crossfade2(this.source16, this.tmp, state.fade, this.frame);   // 0x406420
    if (pages !== cur && row >= 0x38 && row % 2 !== 1) {                // 0x406444
      bandFrame(this.frame, this.bandSrc, this.bandmap, this.table, this.bandState);
    }
    if (row < 0x38) {                                                  // 0x406474
      bandFrame(this.frame, this.bandSrc, this.bandmap, this.table, this.bandState);
    }
    if (this.noise) {                      // 0x406482, mode 2 ([0x87c119] = 2)
      dither(this.frame, this.noise, this.win, 2, this.frame);
      this.win += 0x367;
      if (this.win >= FRAME_LEN) this.win = 0;
    }
    const glow = brightnessFor(row, pages, cur);
    if (glow) addBrightness(this.frame, glow);
    return this.frame;
  }
}
