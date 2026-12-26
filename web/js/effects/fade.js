// The crossfade at 0x418abf and the fade level it is driven with.
//
// The frame routine (0x404d3f, one block per music order) zeroes the "previous frame" buffer
// 0x8764f0 every frame (0x41872a), so the crossfade of a black buffer and the dithered frame
// is the demo's fade.  Its level is
//
//   level = 256 - 4 * row + trunc(10 * sin(t / 2))       clamped to 0..255
//
// read from 0x87654c (the tracker row, 0x4010b3) and the frame time 0x8764b0, which advances
// by 0.2 (as a float) per frame.  `trunc` is the 0x40a698 helper before every `fistpl` in the
// demo: the x87 value is truncated toward zero, not rounded (measured on 40 frames: level
// 251 at t 6.6 with sin(t/2) = -0.158 -> -1, not -2).
//
// The lookup table at 0x6549f8 is built by 0x40212b as
//
//   table[a * 256 + b] = trunc((a / 255) * b)
//
// and all 65,536 entries match that formula in double precision (re/o4probe.py dumps the table
// as fade.bin; `web/tools/test-order4.mjs` checks the formula against it).  The x87's control
// word matters here: the demo's runtime leaves the unit in double precision (0x027f), so each
// product is rounded to 53 bits before `fistp`.  The reset default (0x037f, extended) rounds
// later and gives a table that is one higher in 12 entries, e.g. (147, 85): 49 instead of 48.
// With the black previous frame the result is
//
//   out = table[(255 - level) * 256 + dithered] = trunc((255 - level) / 255 * dithered)

// The base is 0 instead of 256 once the row has left 0 (flag 0x87650c, set at 0x404dba): the last
// present of order 0 already reads the next order's row 0, and stays bright instead of black.
export function levelForRow(row, t, pastRow0 = row > 0) {
  const base = row === 0 && pastRow0 ? 0 : 256 - 4 * row;
  return Math.max(0, Math.min(255, base + Math.trunc(10 * Math.sin(0.5 * t))));
}

// the frame time is a float32 (flds/fadds/fstps at 0x402187); 0.2 per frame
export function stepTime(t, dt = 0.2) {
  return Math.fround(Math.fround(t) + Math.fround(dt));
}

// one row of the table: trunc(k * v) for the 256 byte values (a Float64 k, as above).  Int32
// entries, so a level outside 0..255 still gives the unclamped products.
const ROW_A = new Int32Array(256), ROW_B = new Int32Array(256);
function fadeRow(k, row) {
  for (let v = 0; v < 256; v++) row[v] = Math.floor(k * v);
  return row;
}

export function crossfade(dithered, level, out = new Uint8Array(dithered.length)) {
  const a = fadeRow((255 - level) / 255, ROW_A);
  for (let i = 0; i < dithered.length; i++) out[i] = a[dithered[i]];
  return out;
}

// The same routine with both sources live (order 1 passes the tunnel frame as arg1 and the
// dithered page as arg2): out = trunc(level * a / 255) + trunc((255 - level) * b / 255).
export function crossfade2(a, b, level, out = new Uint8Array(a.length)) {
  const la = fadeRow(level / 255, ROW_A), lb = fadeRow((255 - level) / 255, ROW_B);
  const n = a.length;
  for (let i = 0; i < n; i++) out[i] = la[a[i]] + lb[b[i]];
  return out;
}
