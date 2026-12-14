// Order 8's ending picture: the demo's own 0x4032c8 (rotation, grid, projection) and its
// renderer 0x426024, which draws the 26 x 41 vertex grid as 208 interpolated scanlines through
// the two 64 KB texture tables the end-a setup copies over [0x8650d0] / [0x8650e0].
//
// The ending has no bitmap of its own: every pass clears the frame, builds this grid from three
// angles that follow the timer and paints it, then zooms the two credit pages on top.
//
//   const m = endingMatrix(a1, a2, a3);        // 0x403061, nine doubles
//   const p = applyMatrix(m, v);               // 0x403152, out = M * v
//   buildGrid(...)                             // 0x4032c8: 1,066 vertices, 12 bytes each
//   drawMesh(grid, frame, tabA, tabB)          // 0x426024

export const GRID_COLS = 41;                   // 0x29
export const GRID_ROWS = 26;                   // 0x1a
export const GRID_LEN = GRID_COLS * GRID_ROWS * 12;   // 0x31f8 bytes at [0x8650e4]
export const FRAME_LEN = 320 * 200;

// 0x403061: the nine doubles at 0x47bcf0..0x47bd38 from the three angles.  The instruction
// sequence is Rx(-a1) * Rz(-a2) * Ry(-a3) - checked against the dumped matrix on 5 cases in
// web/tools/test-o8gen.mjs, where the largest difference is 1.1e-16 (rounding).  Stored
// row-major: m[0..2] is the row 0x403152 multiplies into out.x, m[3..5] into out.y, m[6..8]
// into out.z.
export function endingMatrix(a1, a2, a3) {
  const c1 = Math.cos(a1), s1 = Math.sin(a1);
  const c2 = Math.cos(a2), s2 = Math.sin(a2);
  const c3 = Math.cos(a3), s3 = Math.sin(a3);
  // Rx(-a1) = [[1,0,0],[0,c1,s1],[0,-s1,c1]]
  // Rz(-a2) = [[c2,s2,0],[-s2,c2,0],[0,0,1]]
  // Ry(-a3) = [[c3,0,-s3],[0,1,0],[s3,0,c3]]
  const m = new Float64Array(9);
  m[0] = c2 * c3;
  m[1] = s2;
  m[2] = -c2 * s3;
  m[3] = -c1 * s2 * c3 + s1 * s3;
  m[4] = c1 * c2;
  m[5] = c1 * s2 * s3 + s1 * c3;
  m[6] = -s1 * s2 * c3 - c1 * s3;
  m[7] = -s1 * c2;
  m[8] = -s1 * s2 * s3 + c1 * c3;
  return m;
}

// 0x40a698 sets the control word to 0x1f7f (RC = 11, round toward zero) and runs frndint, so
// every "round" the projection does is a truncation
const roundTowardZero = Math.trunc;

// 0x403152: out.x = in.y*m[1] + in.x*m[0] + in.z*m[2], and the same for the other two rows
export function applyMatrix(m, v) {
  return [
    v[1] * m[1] + v[0] * m[0] + v[2] * m[2],
    v[1] * m[4] + v[0] * m[3] + v[2] * m[5],
    v[1] * m[7] + v[0] * m[6] + v[2] * m[8],
  ];
}

// the scene's constants: the three base vectors are built from sin() of two of them at init
// (0x4031b5), and the projection is 0x4154c4 / depth, scaled and rounded
const SIN_A_CONST = 0.785382413395;
const SIN_B_CONST = 0.5235882755966667;
const PROJ = 6.0;                                  // 0x4154c4
const FAR = 65.4;                                  // 0x4154cc
const XSCALE = 1024.0;                             // 0x4154a4
const LSCALE = 1000.0;                             // 0x4154ac
const T_DIV = [12.0, 10.0, 13.0];                  // the angle update's float divisors
const CENTRE_SCALE = 2600.0;                       // 0x4154c0

export const baseVectors = () => {
  const sa = Math.sin(SIN_A_CONST), sb = Math.sin(SIN_B_CONST);
  // 0x4031b5: 0x47bdc0 = (-sin a, sin b, 1), 0x47be20 = (sin a, sin b, 1),
  // 0x47bdd8 = (-sin a, -sin b, 1) - read back from the probe's memory, since the second one
  // is the low dword of +sin(a), not -sin(b)
  return { a: [-sa, sb, 1.0], b: [sa, sb, 1.0], c: [-sa, -sb, 1.0] };
};

// 0x4032c8: rotate the three base vectors, derive the column and row steps, and fill the grid.
// The projection and the renderer both look at (x, depth, y): the depth is rotated vector 2,
// the screen y is rotated vector 3 (0x47bda0), plus the centre [0x47bd80].
export function gridFromState(state, out = new Int32Array(GRID_COLS * GRID_ROWS * 3)) {
  const a = state.angles;
  const m = endingMatrix(a[0], a[1], a[2]);
  const bv = baseVectors();
  const rA = applyMatrix(m, bv.a), rB = applyMatrix(m, bv.b), rC = applyMatrix(m, bv.c);
  const col = [(rB[0] - rA[0]) / 40, (rB[1] - rA[1]) / 40, (rB[2] - rA[2]) / 40];
  const row = [(rC[0] - rA[0]) / 25, (rC[1] - rA[1]) / 25, (rC[2] - rA[2]) / 25];
  const centre = state.centre || 0;
  const base = [rA[0], rA[1], rA[2]];
  let n = 0;
  for (let j = 0; j < GRID_ROWS; j++) {
    const p = [base[0], base[1], base[2]];
    for (let i = 0; i < GRID_COLS; i++) {
      const t = Math.abs(PROJ / p[1]);              // 0x47bd98 is the depth
      if (!(t <= FAR)) {                            // the test is ja after fcompl 0x4154cc
        out[n * 3 + 2] = 0xff;                      // only the level byte is written
        n++;
      } else {
        out[n * 3] = roundTowardZero(t * p[0] * XSCALE);
        out[n * 3 + 1] = roundTowardZero(t * p[2] * XSCALE + centre);
        out[n * 3 + 2] = roundTowardZero(-t * LSCALE);
        n++;
      }
      p[0] += col[0]; p[1] += col[1]; p[2] += col[2];
    }
    base[0] += row[0]; base[1] += row[1]; base[2] += row[2];
  }
  return { grid: out, matrix: m, rot: [rA, rB, rC], col, row, count: n };
}

// the tail of 0x4032c8: the next frame's angles and y centre, from the timer [0x8764b0]
export function advanceState(state, t) {
  const tf = Math.fround(t);
  state.angles = [
    Math.sin(tf / T_DIV[0]),
    Math.cos(tf / T_DIV[1]),
    Math.sin(tf / T_DIV[2]),
  ];
  state.centre = tf * CENTRE_SCALE;
  return state;
}

// 0x426024: the renderer.  Every pair of grid rows gives 8 scanlines: the row is held in a copy
// (the demo's scratch at 0x42623c) that is advanced by (next - current) >> 3 after each
// scanline, and each of its 40 segments is walked in 9 steps of (v[c+1] - v[c]) >> 3, sampling
//   a = tabA[((y >> 8) & 0xff) << 8 | ((x >> 8) & 0xff)]
//   b = tabB[(a << 8) | ((level >> 8) & 0xff)]
// and storing b every pixel (the 9th step of a column is the 1st of the next, which overwrites
// it).  Writes run 8 scanlines past the 200-line frame, as the demo's do.
export function drawMesh(grid, frame, tabA, tabB) {
  const n = GRID_COLS * 3;
  const scr = new Int32Array(n);
  const d = new Int32Array(n);
  for (let i = 0; i < n; i++) scr[i] = grid[i];
  let edi = 8;
  for (let row = 1; row < GRID_ROWS; row++) {
    const base = row * n;
    for (let i = 0; i < n; i++) d[i] = ((grid[base + i] - scr[i]) << 16) >> 19;
    for (let sub = 0; sub < 8; sub++) {
      for (let c = 0; c < GRID_COLS - 1; c++) {
        const o = c * 3, o2 = o + 3;
        const dx = ((scr[o2] - scr[o]) << 16) >> 19;
        const dy = ((scr[o2 + 1] - scr[o + 1]) << 16) >> 19;
        const dl = ((scr[o2 + 2] - scr[o + 2]) << 16) >> 19;
        let x = scr[o], y = scr[o + 1], lv = scr[o + 2];
        for (let k = 0; k < 9; k++) {
          const a = tabA[(((y >> 8) & 0xff) << 8) | ((x >> 8) & 0xff)];
          const b = tabB[((a << 8) | ((lv >> 8) & 0xff)) & 0xffff];
          const at = edi + k - 8;
          if (at >= 0 && at < frame.length) frame[at] = b;
          x += dx; y += dy; lv += dl;
        }
        edi += 8;
      }
      for (let i = 0; i < n; i++) scr[i] += d[i];
    }
  }
}
