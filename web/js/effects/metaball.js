// 0x4040e8: the metaball wireframe that order 5 draws after its warp.
//
// The routine sums three moving balls into a 30x30x30 float grid (0x42ad60), then walks the
// surface cells and meshes each with a table-driven marching cubes.  The grid is filled lazily:
// 0x40394d computes a cell's value only when a mask asks for it and caches it (a cached +0.0
// does not count, the test is `test dword [cell], 0x7fffffff`).
//
//   0x403937  rad(deg) = deg * 3.14152965 / 180      (the x87 angle helper)
//   0x40394d  field(a, b, c) = sum of radius / d^2 for the three balls  (0x42ad60, 30^3)
//   0x403a73  mask(a, b, c): mark 0x445340[a*900 + b*30 + c] inside, then the eight corner
//             tests `field < 10` packed into bits 0..7.  0 and 0xff mean "no surface".
//   0x403bf5  solidify one cell: build the eight corner records and their field values, mesh
//             the cell, draw the triangle edges, then visit the six neighbours in this order:
//             (a,b,c-1), (a,b+1,c), (a+1,b,c), (a-1,b,c), (a,b-1,c)
//   0x403556  the mesh: edge table 0x415fb8 (bit b = edge b), 12 edge points at 0x42acd0, the
//             256x16 triangle table 0x4161b8 (three edge slots a triangle, 0xff ends)
//
// Cell corner record k (also mask bit k and field value k):
//
//   k&1 = x+1, k&2 = z+1, k&4 = y+1
//
// so record 0 is (a, b+1, c), record 4 is (a, b, c), and the cell is spaced 3 world units with
// the axis centre (a - 12) * 3.  A corner record is (x, y, z); an edge point is the lower corner
// moved by 3 * t along the one axis that changes, with t = (10 - f_low) / (f_high - f_low).
//
// The screen projection is per point: x = 160 + x * 400 / (z + 80), y = 100 + y * 400 / (z + 80),
// truncated toward zero.  Each triangle draws three lines with 0x426634: p0->p1, p2->p1, p2->p0.
// The routine leaves the advanced p1 in the line drawer's globals, so the p2->p1 line actually
// ends one step past p1; lineSteps() reproduces that.
//
// The ball centres come from two phase values (0x865074, 0x865080) that the routine reads
// *before* advancing them from t, so a call uses the phases of the previous call.  0x4040a6
// starts them at 0 and 20.

import { drawLine, lineSteps } from './wire.js';

export const GRID = 30;
export const CELL = 3;                 // world units between cells
export const CENTRE = 12;              // the grid centre, (a - 12) * 3
export const ISO = 10;                 // surface threshold
export const BALL_RADIUS = 600;
export const GRID_LEN = GRID * GRID * GRID;

export const CORNERS = [
  [0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1],
  [0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1],
];

// edge bit -> [corner record to move, axis (0 x, 1 y, 2 z), low field, high field]
export const EDGES = [
  [0, 0, 0, 1], [1, 2, 1, 2], [3, 0, 3, 2], [0, 2, 0, 3],
  [4, 0, 4, 5], [5, 2, 5, 6], [7, 0, 7, 6], [4, 2, 4, 7],
  [4, 1, 4, 0], [5, 1, 5, 1], [6, 1, 6, 2], [7, 1, 7, 3],
];

export const EDGE_BASE = 0;            // 0x415fb8, 512 bytes
export const TRI_BASE = 512;           // 0x4161b8, 256 * 16 bytes
export const TABLE_LEN = 512 + 256 * 16;
export const MAX_TRIS = 5;

const f32 = Math.fround;
const rad = (deg) => deg * 3.14152965 / 180;

// 0x4040ee..0x40426a: the three ball centres for the two phase values.  The stores are float32.
export function ballCentres(g74, g80) {
  return [
    [f32(Math.cos(rad(g74 * 2 + 70)) * 20),
     f32(Math.cos(rad(g80 * 3 * 0.5 + 25)) * 12),
     f32(Math.cos(rad(g74 * 2)) * 16)],
    [f32(Math.sin(rad(g74 * 2 + 40)) * 14),
     f32(Math.sin(rad(g74 + 10)) * 16),
     f32(Math.cos(rad(g80 * 2)) * 20)],
    [f32(Math.cos(rad(g74 * 2 / 3)) * 12),
     f32(Math.sin(rad(g80 - 50)) * 15),
     f32(Math.cos(rad(g74 * 5 / 3) * 2) * 20)],
  ];
}

// fistp: a value that does not fit a 32-bit integer (or is NaN) stores 0x80000000.
export function toInt(v) {
  if (!Number.isFinite(v) || v < -2147483648 || v > 2147483647) return -2147483648;
  return Math.trunc(v);
}

export class Metaball {
  constructor(tables) {
    if (!tables || tables.length < TABLE_LEN) {
      throw new Error(`metaball: need ${TABLE_LEN} bytes of tables, got ${tables ? tables.length : 0}`);
    }
    this.tables = tables;
    this.field = new Float32Array(GRID_LEN);      // 0x42ad60
    this.bits = new Uint32Array(this.field.buffer);
    this.inside = new Uint8Array(GRID_LEN);       // 0x445340
    this.g74 = 0;                                 // 0x865074, 0x4040a6
    this.g80 = 20;                                // 0x865080
    this.dx2 = 0;                                 // 0x865100, see fieldAt
  }

  // 0x40394d
  fieldAt(a, b, c, balls) {
    const i = a * 900 + b * 30 + c;
    if (this.bits[i] & 0x7fffffff) return this.field[i];
    const x = (a - CENTRE) * CELL;
    const y = (b - CENTRE) * CELL;
    const z = (c - CENTRE) * CELL;
    let v = 0;
    for (const ball of balls) {
      const dx = x - ball[0], dy = y - ball[1], dz = z - ball[2];
      v += BALL_RADIUS / (dx * dx + dy * dy + dz * dz);
    }
    this.field[i] = v;
    // 0x40394d also leaves its last ball's dx * dx in 0x865100, which order 7's terrain takes
    // for its view angle (the setup 0x402f7e only zeroes it at load)
    const dx = Math.fround(x) - balls[2][0];
    this.dx2 = Math.fround(dx * dx);
    return this.field[i];
  }

  // 0x403a73: the inside mark, the 0..22 bounds and the eight corner comparisons.
  maskAt(a, b, c, balls) {
    const i = a * 900 + b * 30 + c;
    if (i >= 0 && i < GRID_LEN) this.inside[i] = 1;
    if (a > 22 || b > 22 || c > 22 || a < 0 || b < 0 || c < 0) return 0;
    let m = 0;
    for (let k = 0; k < 8; k++) {
      const q = CORNERS[k];
      if (this.fieldAt(a + q[0], b + q[1], c + q[2], balls) < ISO) m |= 1 << k;
    }
    return m === 0xff ? 0 : m;
  }

  // 0x403bf5: one surface cell, then its neighbours
  solid(frame, a, b, c, mask, balls) {
    const i = a * 900 + b * 30 + c;
    if (i >= 0 && i < GRID_LEN) this.inside[i] = 1;

    const bx = (a - CENTRE) * CELL;
    const by = (b - CENTRE) * CELL;
    const bz = (c - CENTRE) * CELL;
    const cx = [bx, bx + 3, bx + 3, bx, bx, bx + 3, bx + 3, bx];
    const cy = [by + 3, by + 3, by + 3, by + 3, by, by, by, by];
    const cz = [bz, bz, bz + 3, bz + 3, bz, bz, bz + 3, bz + 3];
    const f = [];
    for (let k = 0; k < 8; k++) {
      const q = CORNERS[k];
      f.push(this.fieldAt(a + q[0], b + q[1], c + q[2], balls));
    }

    // the edge table says which of the 12 edges the mask crosses
    const eb = this.tables[2 * mask] | (this.tables[2 * mask + 1] << 8);
    const pts = new Array(12);
    for (let bit = 0; bit < 12; bit++) {
      if (!((eb >> bit) & 1)) continue;
      const [rec, axis, lo, hi] = EDGES[bit];
      const t = (ISO - f[lo]) / (f[hi] - f[lo]) * 3;
      let x = cx[rec], y = cy[rec], z = cz[rec];
      if (axis === 0) x += t; else if (axis === 1) y += t; else z += t;
      pts[bit] = [f32(x), f32(y), f32(z)];
    }

    // 0x403556's triangle loop: three edge slots per triangle, 0xff ends
    const base = TRI_BASE + mask * 16;
    for (let k = 0; k < 16 && this.tables[base + k] !== 0xff; k += 3) {
      this.emit(frame, pts[this.tables[base + k]],
        pts[this.tables[base + k + 1]], pts[this.tables[base + k + 2]]);
    }

    // the five neighbours, in the order 0x403bf5 checks them
    for (const [na, nb, nc] of [[a, b, c - 1], [a, b + 1, c], [a + 1, b, c],
      [a - 1, b, c], [a, b - 1, c]]) {
      const j = na * 900 + nb * 30 + nc;
      if (j >= 0 && j < GRID_LEN && this.inside[j] === 1) continue;
      const m = this.maskAt(na, nb, nc, balls);
      if (m) this.solid(frame, na, nb, nc, m, balls);
    }
  }

  // 0x403ee1: project the three points and draw the three edges
  emit(frame, p0, p1, p2) {
    const s = [p0, p1, p2].map((p) => {
      const sc = 400 / (p[2] + 80);
      return [toInt(160 + p[0] * sc), toInt(100 + p[1] * sc)];
    });
    const A = s[0], B = s[1], C = s[2];
    drawLine(frame, A[0], A[1], B[0], B[1]);
    let [sx, sy] = lineSteps(A[0], A[1], B[0], B[1]);
    const b1 = [B[0] + sx, B[1] + sy];            // left in 0x865028 / 0x865034
    drawLine(frame, C[0], C[1], b1[0], b1[1]);
    drawLine(frame, C[0], C[1], A[0], A[1]);
  }

  // the phases the next call uses (0x4040e8 stores them after computing this call's centres)
  step(t, mode) {
    const tf = f32(t);
    if (mode) {
      this.g74 = f32(tf * 10);                  // 0x41554c, 0x41556c
      this.g80 = f32(tf * 20);
    } else {
      this.g74 = f32(tf * 50);                  // 0x415570, 0x415574
      this.g80 = f32(tf * 100);
    }
  }

  // 0x4040e8
  draw(frame, t, mode) {
    const tf = f32(t);
    const balls = ballCentres(this.g74, this.g80);
    this.step(tf, mode);
    this.field.fill(0);
    this.inside.fill(0);
    for (const ball of balls) {
      const a = Math.trunc(ball[0] / 3 + 12);
      const b = Math.trunc(ball[1] / 3 + 12);
      let c = Math.trunc(ball[2] / 3 + 12);
      let m = 0;
      for (;;) {
        m = this.maskAt(a, b, c, balls);
        if (m !== 0 || c >= 22) break;
        c++;
      }
      if (m !== 0 && c < 22) this.solid(frame, a, b, c, m, balls);
    }
    return frame;
  }
}
