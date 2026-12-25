// Shared helpers of the two 3D-mesh loops of angeldust2 (loop 5, 0x41b623, and loop 6,
// 0x41f11b): the sine table, the 0x4198cc page warp, the glint stamp and the fixed-point
// helpers.  All addresses are the demo's DGROUP addresses (see re/loop5probe.py and
// re/NOTES.md session 43).

// 0x402875: table at 0x4ac238 (byte offset 0x4ac238+eax, index eax>>2), 0x1400 dwords:
//
//   table[i] = trunc(sin(i / 651.8986) * 65536)
//
// 651.8986 is the double constant at 0x41543c (0x40845f305532617c, slightly below
// 4096/(2*pi)), so i is a 12-bit angle (i = 1024 is a quarter turn, and its entry is 65535,
// not 65536) and the value is 16.16 fixed point; the routine's stack is (65536, 651.8986,
// i) so the fdiv is i / 651.8986, fsin, then * 65536 (0x40288b..0x4028b3).  Entries 0..0x13ff
// cover 1.25 turns.  All 5,120 entries match re/loop5probe.py's dump of the table (sin.bin).
export const SIN_LEN = 0x1400;
export function buildSinTable() {
  const T = new Int32Array(SIN_LEN);
  for (let i = 0; i < SIN_LEN; i++) T[i] = Math.trunc(Math.sin(i / 651.8986) * 65536);
  return T;
}

// 0x4028c3(t) (ret 4, the argument is never read): table at 0x4d31f8, 0x3e8 dwords:
//
//   table[i] = trunc(sin(i / 10) * 4 * 65536)     (fild i, fdiv 10, fsin, fmul 4, fmul 65536)
export const TIME_TABLE_LEN = 0x3e8;
export function buildTimeTable() {
  const T = new Int32Array(TIME_TABLE_LEN);
  for (let i = 0; i < T.length; i++) T[i] = Math.trunc(Math.sin(i / 10) * 4 * 65536);
  return T;
}

// `shrd $16,-,%eax` after `shl $16; imull c;`: the low 32 bits of (a << 16) * c >> 16,
// arithmetic.  For small a this is a * c exactly; for a already 16.16 it is floor(a*c/65536).
export function mul16(a, c) {
  return (Math.floor((a * c) / 65536) | 0);
}
export function shl16(v) {
  return Math.imul(v, 65536);
}

// signed 64/32 division, truncating toward zero (`idiv`): p is an exact integer below 2^53
export function truncDiv(p, d) {
  let q = Math.trunc(p / d);
  let r = p - q * d;
  if (r !== 0 && ((r < 0) !== (p < 0))) q += p < 0 ? 1 : -1;
  return q | 0;
}

// 0x4198cc: the 320x200 page warp into the "previous" buffer [0x8764f0] through the two
// 640x400 word maps (0x5885f8 = map1, 0x6055f8 = map2; archive entries 0 and 1).  The loop
// walks word index idx = 640*(100 + m0 + y) + (160 + m1 + x): [esp+4] is the LAST pushed
// argument, 0x280*m0 + m1 (0x4057f5), which is 0x4198c0; the other two pushes (640*m2 + m0
// and 640*trunc(m1/2) + m2) are stored at 0x4198c4/c8 and never read.  It adds the scroll
// byte (0x419958, +2 per present) to the low byte of map1's word, indexes map2 with the
// 16-bit word, adds the scroll byte to its low byte and reads the page (0x865110) at that
// 16-bit offset.
export function wideWarp(src, map1, map2, scroll, m0, m1, out) {
  let idx = 640 * (100 + m0) + 160 + m1;
  let o = 0;
  for (let y = 0; y < 200; y++) {
    for (let x = 0; x < 320; x++, idx++, o++) {
      const a = map1[idx];
      const ib = (a & 0xff00) | ((a + scroll) & 0xff);
      const b = map2[ib];
      out[o] = src[(b & 0xff00) | ((b + scroll) & 0xff)];
    }
    idx += 320;
  }
  return out;
}

// 0x41ef5e: the 9x9 glint stamp, 81 bytes at 0x41efcc, added (saturated) with each byte >> 3
// at (x-4, y-4) when 0 <= x <= 320 and 10 <= y <= 190.
export const GLINT = new Uint8Array([
  0, 0, 0, 7, 12, 8, 0, 0, 0,
  0, 0, 38, 65, 72, 65, 38, 0, 0,
  0, 38, 84, 122, 133, 122, 84, 38, 0,
  7, 65, 122, 172, 194, 172, 121, 65, 7,
  12, 72, 133, 194, 255, 194, 133, 72, 12,
  7, 65, 121, 172, 194, 172, 121, 65, 7,
  0, 38, 84, 122, 133, 122, 84, 38, 0,
  0, 0, 38, 65, 72, 65, 38, 0, 0,
  0, 0, 0, 7, 12, 8, 0, 0, 0,
]);
export function glint(frame, x, y) {
  if ((x >>> 0) > 320) return;
  if ((y >>> 0) > 190 || y < 10) return;
  let off = (y - 4) * 320 + (x - 4);
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const v = frame[off] + (GLINT[r * 9 + c] >> 3);
      frame[off] = v > 255 ? 255 : v;
      off++;
    }
    off += 320 - 9;
  }
}

export const K_CONST = 0x03200000;            // 800.0 in 16.16, 0x41ef52 / 0x41f238 base

// 0x41b8f4's three edge orderings (also 0x41f424): which vertex pair starts each branch
// (A = v0, B = v1, C = v2 of the face triple).
const EDGE_BRANCHES = {
  ab: [[0, 1], [1, 2], [2, 0]],               // 0x41ba48: A->B (left), B->C, C->A (right)
  bc: [[1, 2], [0, 1], [2, 0]],               // 0x41bb1c: B->C (left), A->B, C->A (right; its row wins)
  ca: [[2, 0], [0, 1], [1, 2]],               // 0x41b974: C->A (left), A->B, B->C (right)
};

// 0x41c0bd / 0x41fbed: one edge of the face into `arr` (the patched array 0x4d2578 or
// 0x4d257c) and a glint at its start point (0x41ef5e / 0x423ef6, the same 9x9 pattern).
function drawEdge(frame, arr, x0, y0, x1, y1) {
  glint(frame, x0, y0);
  if (y0 > y1) {
    let t = x0; x0 = x1; x1 = t;
    t = y0; y0 = y1; y1 = t;
  }
  let sx = 1, dx = x1 - x0;
  if (dx < 0) { sx = -1; dx = -dx; }
  const x1s = x1 + sx;
  let sy = 1, dy = y1 - y0;
  if (dy < 0) { sy = -1; dy = -dy; }
  const y1s = y1 + sy;
  let err = (dx - dy) >> 1;
  let x = x0, y = y0;
  for (let guard = 0; guard < 10000; guard++) {
    if ((y >>> 0) < 200) arr[y] = x;
    if (err > 0) {
      err -= dy;
      x += sx;
      if (dy <= dx) {
        if (x !== x1s) continue;
        return;
      }
    }
    err += dx;
    y += sy;
    if (dx >= dy) {
      err -= dy;
      x += sx;
      if (x !== x1s) continue;
      return;
    }
    if (y !== y1s) continue;
    return;
  }
}

// 0x41c016 / 0x41fb46 quicksort over (zs, fi), descending Hoare partition.  The original
// works in byte offsets (`ebp`/`ebx` step by 4, `esi = ((ebp+ebx)>>1) & ~3`), loops while
// ebp < ebx, and recurses on the LEFT part first (`if (lo < ebx) qsort(lo, ebx)`) and then
// the right (`if (ebp < hi)`); the recursion order and the unbounded scans (they read the
// stale tail past the count, which the persistent arrays of length 2048 reproduce) decide
// the order of equal z-sums, so they are kept exactly.
function qsort(zs, fi, loB, hiB) {
  let ebp = loB, ebx = hiB;
  const ecx = zs[(((ebp + ebx) >> 1) & ~3) >> 2];
  for (let guard = 0; guard < 100000; guard++) {
    while (zs[ebp >> 2] > ecx) ebp += 4;
    while (zs[ebx >> 2] < ecx) ebx -= 4;
    if (ebp <= ebx) {
      const i = ebp >> 2, j = ebx >> 2;
      const t = zs[i]; zs[i] = zs[j]; zs[j] = t;
      const u = fi[i]; fi[i] = fi[j]; fi[j] = u;
      ebp += 4; ebx -= 4;
    }
    if (!(ebp < ebx)) break;
  }
  if (loB < ebx) qsort(zs, fi, loB, ebx);
  if (ebp < hiB) qsort(zs, fi, ebp, hiB);
}

// The 3D mesh engine shared by loop 5 (0x41b623) and loop 6 (0x41f11b).  Both are the same
// software renderer: three 16.16 rotation stages from the 0x4ac238 sine table (stage 2 at
// +0x1000 bytes = +1024 entries = +90 degrees is cosine), perspective projection by
// K = 0x03200000 (800.0 in 16.16; loop 6 adds its 0x423eda), backface culling on screen
// coordinates, a descending Hoare quicksort of the kept faces by rotated z-sum, face normals
// from the rotated integer coordinates, and a per-face painter loop over the sorted list
// from its END down to 0: three midpoint edges into two edge-x arrays (with a glint stamp at
// each edge's start), then the spans between them filled with the fade table's shaded copy
// of the warped page (warped[i] * 255-scale shade).  Loop 6 additionally adds a 1000-entry
// sine table value to every coordinate before the rotations (0x41f1ad, one table step per
// coordinate multiply: six per vertex, y,z,y,z,x,x) and lets stage 2 advance 0x80 per frame.
//
// `wob` is null for loop 5 and { idx } (the persistent 0x41f1dc index) with `timeTable`
// (0x4d31f8) for loop 6.
export class MeshEngine {
  constructor({ verts, faces, sinTable, timeTable = null }) {
    this.nv = verts.length / 3;
    this.nf = faces.length / 3;
    this.verts = verts;
    this.faces = faces;
    this.T = sinTable || buildSinTable();
    this.timeTable = timeTable;
    this.sx = new Int32Array(this.nv);
    this.sy = new Int32Array(this.nv);
    this.rx = new Int32Array(this.nv);
    this.ry = new Int32Array(this.nv);
    this.rz = new Int32Array(this.nv);            // Z3 >> 16 (0x511a00: sort key and normals)
    this.feat = new Int32Array(2048);            // sorted face indices (0x4ca87c)
    this.zs = new Int32Array(2048);              // z sums (0x4d0638), stale tail kept
    this.normals = new Int32Array(this.nf * 3);  // 0x4c4ab8
    this.left = new Int32Array(200);             // 0x4d2578
    this.right = new Int32Array(200);            // 0x4d257c
  }

  // counters are the byte offsets 0x41eed2/6/a (loop 5) or 0x423e66/a/e (loop 6); K is the
  // projection constant (16.16)
  transform(c1, c2, c3 = 0, K = K_CONST, wob = null) {
    const T = this.T;
    const i1 = c1 >> 2, i2 = c2 >> 2, i3 = c3 >> 2;
    const C1 = T[i1], C2 = T[i1 + 1024];         // sin, cos of stage 1
    const C3 = T[i2], C4 = T[i2 + 1024];         // stage 2
    const C5 = T[i3], C6 = T[i3 + 1024];         // stage 3
    const R = (v, c) => (Math.floor((v * c) / 65536) | 0);   // imull + shrd $16, low 32
    const { verts, sx, sy, rx, ry, rz } = this;
    const wobT = wob ? this.timeTable : null;
    let wi = wob ? wob.idx : 0;
    const step = () => {
      const v = wobT[wi];
      wi++; if (wi === 1000) wi = 0;
      return v;
    };
    for (let i = 0, v = 0; i < this.nv; i++, v += 3) {
      const x = verts[v], y = verts[v + 1], z = verts[v + 2];
      const x16 = Math.imul(x, 65536), y16 = Math.imul(y, 65536), z16 = Math.imul(z, 65536);
      let w1 = 0, w2 = 0, w3 = 0, w4 = 0, w5 = 0, w6 = 0;
      if (wob) { w1 = step(); w2 = step(); w3 = step(); w4 = step(); w5 = step(); w6 = step(); }
      const A = (R(y16 + w1, C2) - R(z16 + w2, C1)) | 0;
      const B = (R(y16 + w3, C1) + R(z16 + w4, C2)) | 0;
      const Bp = (R(x16 + w5, C4) + R(B, C3)) | 0;
      const Ap = (R(-(x16 + w6), C3) + R(B, C4)) | 0;
      const X3 = (R(Bp, C6) - R(A, C5)) | 0;
      const Y3 = (R(Bp, C5) + R(A, C6)) | 0;
      const Z3 = Ap;
      const den = (K - Z3) | 0;
      const px = truncDiv(X3 * K, den);
      const py = truncDiv(Y3 * K, den);
      sx[i] = ((Math.imul(px, 2) + 0xa00000) | 0) >> 16;
      sy[i] = ((Math.imul(py, 2) + 0x640000) | 0) >> 16;
      rx[i] = X3 >> 16;
      ry[i] = Y3 >> 16;
      rz[i] = Z3 >> 16;
    }
    if (wob) wob.idx = wi;
  }

  // 0x41bebb / 0x41f9eb: backface cull into the face index list (unsorted yet)
  cull() {
    const { faces, sx, sy, feat, nf } = this;
    let n = 0;
    for (let f = 0; f < nf; f++) {
      const a = faces[3 * f], b = faces[3 * f + 1], c = faces[3 * f + 2];
      // (A.y-C.y)*(B.x-A.x) - (A.x-C.x)*(B.y-A.y); keep when <= 0
      const cr = (Math.imul(sy[a] - sy[c], sx[b] - sx[a])
        - Math.imul(sx[a] - sx[c], sy[b] - sy[a])) | 0;
      if (cr <= 0) feat[n++] = f;
    }
    this.count = n;
  }

  // 0x41bf9a / 0x41faca
  sort() {
    const { feat, faces, rz, zs } = this;
    const n = this.count;
    // 0x41bfae..0x41bff2: zs[i] = Z3>>16 (0x511a00 + 12*vertex) of the three vertices,
    // summed as 32-bit integers
    for (let i = 0; i < n; i++) {
      const f = feat[i];
      zs[i] = (rz[faces[3 * f]] + rz[faces[3 * f + 1]] + rz[faces[3 * f + 2]]) | 0;
    }
    if (n > 1) qsort(zs, feat, 0, (n - 1) << 2);
  }

  // 0x41bd6a / 0x41f89a
  normalsFor() {
    const { feat, faces, rx, ry, rz, normals } = this;
    const n = this.count;
    for (let i = 0; i < n; i++) {
      const f = feat[i];
      const a = faces[3 * f], b = faces[3 * f + 1], c = faces[3 * f + 2];
      const ax = rx[a], ay = ry[a], az = rz[a];
      const bx = rx[b], by = ry[b], bz = rz[b];
      const cx = rx[c], cy = ry[c], cz = rz[c];
      // 0x41bdfd..0x41beaa: nx = (z0-z2)*(y1-y0) - (y0-y2)*(z1-z0); ny = (x0-x2)*(z1-z0)
      // - (z0-z2)*(x1-x0); nz = (y0-y2)*(x1-x0) - (x0-x2)*(y1-y0)
      normals[3 * i] = (Math.imul(az - cz, by - ay) - Math.imul(ay - cy, bz - az)) | 0;
      normals[3 * i + 1] = (Math.imul(ax - cx, bz - az) - Math.imul(az - cz, bx - ax)) | 0;
      normals[3 * i + 2] = (Math.imul(ay - cy, bx - ax) - Math.imul(ax - cx, by - ay)) | 0;
    }
  }

  // 0x41bcfc / 0x41f82c: the shade level of face i's normal
  shade(i) {
    const nx = this.normals[3 * i], ny = this.normals[3 * i + 1], nz = this.normals[3 * i + 2];
    const sum = (Math.imul(nx, nx) + Math.imul(ny, ny) + Math.imul(nz, nz)) | 0;
    const s = Math.round(Math.sqrt(sum >>> 0));    // fildll (high dword 0), fsqrt, fistl
    // ebx = -nz<<16; xchg eax,ebx (eax = -nz<<16, ebx = s); inc ebx; idiv ebx -> (-nz<<16)/(s+1)
    const num = Math.imul(-nz, 65536) | 0;
    const q = truncDiv(num, (s + 1) | 0) >> 8;
    if (q < 0) return 0;
    return q > 255 ? 255 : q;
  }

  // 0x41b8f4 / 0x41f424: the draw loop
  draw(frame, warped) {
    const { faces, sx, sy, feat, count, left, right } = this;
    for (let idx = count - 1; idx >= 0; idx--) {
      const f = feat[idx];
      const a = faces[3 * f], b = faces[3 * f + 1], c = faces[3 * f + 2];
      left.fill(-32000);
      right.fill(-32000);
      const abs = Math.abs;
      const e0 = abs(sy[a] - sy[b]);
      const e1 = abs(sy[b] - sy[c]);
      const e2 = abs(sy[c] - sy[a]);
      let br;
      if (e0 > e1) br = e0 > e2 ? EDGE_BRANCHES.ab : EDGE_BRANCHES.ca;
      else br = e1 > e2 ? EDGE_BRANCHES.bc : EDGE_BRANCHES.ca;
      const x = [sx[a], sx[b], sx[c]];
      const y = [sy[a], sy[b], sy[c]];
      for (let k = 0; k < 3; k++) {
        const p = br[k][0], q = br[k][1];
        drawEdge(frame, k === 0 ? left : right, x[p], y[p], x[q], y[q]);
      }
      const level = this.shade(idx);
      let o = 0;
      for (let yy = 0; yy < 200; yy++, o += 320) {
        let x0 = left[yy], x1 = right[yy];
        if (x0 === -32000 || x1 === -32000) continue;
        if (x0 < 0 && x1 < 0) continue;
        if (x0 > 319 && x1 > 319) continue;
        if (x0 < 0) x0 = 0; else if (x0 > 319) x0 = 319;
        if (x1 < 0) x1 = 0; else if (x1 > 319) x1 = 319;
        if (x1 < x0) { const t = x0; x0 = x1; x1 = t; }
        for (let xx = x0; xx <= x1; xx++) {
          const i = o + xx;
          frame[i] = Math.floor((warped[i] / 255) * level);
        }
      }
    }
  }

  // what a present leaves behind for the next one: the wobble index and the sorted lists (the
  // sort reads their stale tails); the shading and drawing leave nothing
  skip(c1, c2, c3, K = K_CONST, wob = null) {
    this.transform(c1, c2, c3, K, wob);
    this.cull();
    this.sort();
  }

  frame(bufs, c1, c2, c3, K = K_CONST, wob = null) {
    this.transform(c1, c2, c3, K, wob);
    this.cull();
    this.sort();
    this.normalsFor();
    this.draw(bufs.frame, bufs.warped);
  }
}
