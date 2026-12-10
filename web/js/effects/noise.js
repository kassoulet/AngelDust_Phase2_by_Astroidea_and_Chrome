// The dither window: 128,000 signed noise bytes at VA 0x664ee0.
//
// The buffer is built at 0x40115c out of Watcom's rand() (0x409efa):
//
//   seed = seed * 0x41C64E6D + 0x3039          (mod 2^32)
//   rand() = (seed >> 16) & 0x7fff
//
// and the fill stores `rand() >> 7` for every byte, i.e. bits 23..30 of the seed, which is
// uniform over 0..255.  The RTL's seed starts at 1 (the demo never calls srand), so the whole
// table is a pure LCG (measured: 128,000/128,000 bytes equal to the harness's dump for order 0).
//
// A scene that calls the builder again (0x404c8b runs it in the scene setup) gets the same LCG
// at a later phase; `watcomNoise(len, seed)` takes that phase explicitly - order 2's seed is the
// state after the first step of its own build (see ORDER2_NOISE_SEED).
//
// The 0x423fbc pass walks this table with a moving window: `mov (%ebp),%ah; sar %cl,%ah`
// (mode 1 = half amplitude, mode 3 = eighth; mode 0 = full), adds it to the picture with
// saturation at 0 and 255, and the window then moves by 0x367 bytes, wrapping at 0xfa00.

export const NOISE_LEN = 128000;
export const NOISE_STEP = 0x367;
export const NOISE_WRAP = 0xfa00;

export function watcomNoise(length = NOISE_LEN, seed = 1) {
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i++) {
    seed = (Math.imul(seed, 0x41c64e6d) + 0x3039) >>> 0;
    out[i] = (seed >>> 23) & 0xff;
  }
  return out;
}

// One frame of the 0x423fbc pass: sign-extend the noise byte, shift it right by `mode`
// (arithmetic, so -128 >> 1 = -64), add it to the picture and clamp.
export function dither(src, noise, offset, mode, out = new Uint8Array(src.length)) {
  const n = noise.length;
  for (let i = 0; i < src.length; i++) {
    let k = offset + i;
    if (k >= n) k -= n;
    let v = src[i] + (((noise[k] << 24) >> 24) >> mode);
    out[i] = v < 0 ? 0 : v > 255 ? 255 : v;
  }
  return out;
}

export function advance(offset) {
  const n = offset + NOISE_STEP;
  return n >= NOISE_WRAP ? 0 : n;
}
