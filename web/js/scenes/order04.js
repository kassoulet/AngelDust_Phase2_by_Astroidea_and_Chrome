// The music order after the sprite/mosaic order.  Started, not finished: the loop and its state
// machine are decoded, but the routines that draw the stars are not ported yet (see the end).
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
//   0x4063a6  call 0x4240e7            add a starfield into [0x8764ec]      NOT PORTED
//   0x4063ab  u = t/100; index = trunc(100*(sin u + cos u));
//             phase = (sin u + cos(t/10))/40
//   0x4063fc  call 0x402439(index, phase)  rebuild the sine table at 0x843927
//   0x406401  crossfade(0x822a28, frame, frame, [0x876514])   archive entry 15
//   0x406420  crossfade(0x802a28, frame, frame, [0x8764fc])   archive entry 16
//   0x40643c  pages != cur: if row is odd (fmod(row, 2) == 1) and row >= 0x38, skip;
//             otherwise call 0x4251f0                                  NOT PORTED
//   0x406474  row < 0x38 -> call 0x4251f0                              NOT PORTED
//   0x406482  dither [0x8764ec] (0x401180; [0x87c119] = 2)
//   0x40648e  pages == cur and row <= 0x10: add (0x10 - row) << 4 (0x418781)
//   0x4064c1  present [0x8764ec] (0x409d3f)
//
// [0x8764b0] (t) is set to 0 at 0x4060b3 and is not advanced anywhere in this loop (the
// `fadd -0.2` at 0x4068ce belongs to the *next* order's loop), so u = 0, index = 100 and
// phase = 0.025 for this order unless something outside the loop changes t.
//
// Not ported yet, and needed before a frame can be produced:
//   0x4240e7  the starfield: 100 rows x 160 columns, each with a 2x2 pixel taken from
//             [0x8764f4] (the zoom texture, archive entry 14), positions and steps from four
//             256-word tables at 0x4248f5 / 0x424af5 / 0x424cf5 / 0x424ef5, saturating add
//   0x4251f0  a band routine at [0x865114] + 0x96d2
//   0x4252d0, 0x4257be, 0x42580d, 0x4040e8   used by the *next* order's loop only
// No frames from this order have been dumped yet, so nothing here is checked against the demo.

import { crossfade2 } from '../effects/fade.js';
import { dither } from '../effects/noise.js';
import { addBrightness } from '../effects/zoom.js';

export const ORDER4_PRESENT = 0x4064cb;      // return address of the present call
export const KEY_VALUE = 0xc8;               // the value the row keys store (200)
export const GLOW_STEP = 0x19;               // [0x876514] decays 25 per present
export const FADE_STEP = 0x32;               // [0x8764fc] decays 50 per present

// rows that set [0x876514] = 200 (0x406128..0x4061d0)
export const GLOW_ROWS = [0x00, 0x0e, 0x10, 0x1e, 0x20, 0x26, 0x28, 0x2e, 0x30];
// rows that set [0x8764fc] = 200 when pages != cur (0x4061d3..0x406370)
export const FADE_ROWS = [
  0x00, 0x03, 0x06, 0x08, 0x0b, 0x0e, 0x10, 0x16, 0x1c, 0x20, 0x23,
  0x26, 0x28, 0x2b, 0x2e, 0x30, 0x33, 0x36, 0x38, 0x3b, 0x3e,
];

// 0x402439(index, phase): fills the byte table at 0x843927 with tab[i] = trunc(sin(i*phase)*index)
// for i = 1..0x100 (the store happens after the increment, 0x402463, so tab[0] is left alone).
// The index and the phase arrive as the call's arguments: eax and the float pushed at 0x4063de.
export function sineTable(index, phase, out = new Int8Array(0x101)) {
  for (let i = 1; i <= 0x100; i++) {
    out[i] = Math.trunc(Math.sin(i * phase) * index) & 0xff;
  }
  return out;
}

// 0x4063ab..0x4063f6: the per-present frequency.  t is the float32 [0x8764b0].
//   u = t/100 (as a float32 division of the float), index = trunc(100*(sin u + cos u)),
//   phase = (sin u + cos(t/10))/40, all with the 0x40a698 truncation where the demo takes a fistp.
export function loopPhase(t) {
  const u = Math.fround(t) / 100;
  const index = Math.trunc(100 * (Math.sin(u) + Math.cos(u)));
  const phase = (Math.sin(u) + Math.cos(Math.fround(t) / 10)) / 40;
  return { u, index, phase };
}

// The state the loop keeps in [0x876514] and [0x8764fc]: a row key sets it to 200, every
// present subtracts 25 or 50 (to 0, not below), and the crossfade uses it as its level.
export function stepCounters(row, pages, cur, state = { glow: 0, fade: 0 }) {
  if (GLOW_ROWS.includes(row)) state.glow = KEY_VALUE;
  if (pages !== cur && FADE_ROWS.includes(row)) state.fade = KEY_VALUE;
  state.glow = state.glow > GLOW_STEP ? state.glow - GLOW_STEP : 0;
  state.fade = state.fade > FADE_STEP ? state.fade - FADE_STEP : 0;
  return state;
}

// 0x40648e: when the order is about to change and the row is in its first 17, the frame gets a
// flat add that fades out: (0x10 - row) << 4.
export function brightnessFor(row, pages, cur) {
  return pages === cur && row <= 0x10 ? (0x10 - row) << 4 : 0;
}

// The chain up to the two crossfades and the dither.  `starfield(frame, t)` is 0x4240e7; the
// band routine 0x4251f0 is skipped.  Without a starfield this returns false: the order cannot
// draw a frame yet.
export class Order4Scene {
  constructor({ source15, source16, noise = null, starfield = null, t = 0 }) {
    this.source15 = source15;              // 64,000 bytes, archive entry 15 (0x822a28)
    this.source16 = source16;              // 64,000 bytes, archive entry 16 (0x802a28)
    this.noise = noise;
    this.starfield = starfield;
    this.t = t;
    this.state = { glow: 0, fade: 0 };
    this.win = 0;                          // [0x87646c] = 0 at the order's start
    this.frame = new Uint8Array(0xfa00);
    this.tmp = new Uint8Array(0xfa00);
    this.table = new Int8Array(0x101);
  }

  // one present; `pages` and `cur` are [0x876550] and [0x8764cc]
  render(row, pages, cur) {
    stepCounters(row, pages, cur, this.state);
    if (!this.starfield) return false;
    this.frame.fill(0);                    // 0x406393
    this.starfield(this.frame, this.t);    // 0x4063a6
    const { index, phase } = loopPhase(this.t);
    sineTable(index, phase, this.table);   // 0x4063fc
    crossfade2(this.source15, this.frame, this.state.glow, this.tmp);   // 0x406401
    crossfade2(this.source16, this.tmp, this.state.fade, this.frame);   // 0x406420
    if (this.noise) {                      // 0x406482, mode 2 ([0x87c119] = 2)
      dither(this.frame, this.noise, this.win, 2, this.frame);
      this.win += 0x367;
      if (this.win >= 0xfa00) this.win = 0;
    }
    const glow = brightnessFor(row, pages, cur);
    if (glow) addBrightness(this.frame, glow);
    return true;
  }
}
