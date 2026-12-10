// The polar tables of angeldust2 (0x402477), the flat row table (0x4027e6) and the warp
// (0x41b4a0), plus the fixed-point sin/cos tables 0x842928 / 0x863a28 that the rotozoom uses.
//
// 0x402477 builds, once at load, a 320x200 map at 0x5178b8: three bytes per pixel,
//
//   dx = x - 160,  dy = y - 100
//   r  = sqrt(0.83*0.83*dx*dx + dy*dy)            (the asm squares the 0.83-scaled dx)
//   [0] = trunc(1.35 * r) mod 256                  the radius
//   [1] = +-trunc(41 * acos(dy / r)) mod 256       the angle, negated for x < 160
//   [2] = 0
//
// and a 256x256 table of source offsets at 0x5466b8 (the warp reads it at `entry + 1` row, so
// the first row of the region 0x5462b8 is unused):
//
//   for angle a = 0..255:  A = 2 * a / 81
//     for radius b = 0..255:
//       row = 100 + trunc(cos(A) * b / 2.22)
//       col = 160 + trunc(sin(A) * b / 1.38)
//       tab[a][b] = 320 * row + col                (32-bit, wraps: negative rows go before 0)
//
// Both are exact: 64000/64000 and 65536/65536 bytes match the tables the original built
// (re/o1probe.py dumps them; web/tools/test-scene1.mjs checks).
//
// The warp 0x41b4a0 then turns the rotozoomed scratch frame into the tunnel frame:
//
//   al = map[3i], ah = map[3i+1]; ah += rowtab[ah]     (mod 256, the scroll offset)
//   dst[i] = src[tab[(ah << 8) | al]]
//
// and 0x4027e6 makes the row table flat: all 256 entries are trunc([0x86510c]), the scroll
// value the frame routine recomputes after every present
// (0x405059: sin(t/10)*50 + cos(t/3)*40 + sin(t/7)*30, stored as a float32).

export const MAP_LEN = 3 * 64000;
export const WARP_LEN = 256 * 256;

// 0x40467d: 1024 entries, trunc(sin(i/161) * 8192) and trunc(cos(i/161) * 8192)
export function sinCosTables() {
  const sin = new Int32Array(1024), cos = new Int32Array(1024);
  for (let i = 0; i < 1024; i++) {
    sin[i] = Math.trunc(Math.sin(i / 161) * 8192);
    cos[i] = Math.trunc(Math.cos(i / 161) * 8192);
  }
  return { sin, cos };
}

export function buildPolarMap() {
  const map = new Uint8Array(MAP_LEN);
  for (let y = 0, i = 0; y < 200; y++) {
    const dy = y - 100;
    for (let x = 0; x < 320; x++, i++) {
      const dx = x - 160;
      const r = Math.sqrt(0.83 * 0.83 * dx * dx + dy * dy);
      map[3 * i] = Math.trunc(1.35 * r) & 0xff;
      let a = 0;
      if (r !== 0) a = Math.trunc(41 * Math.acos(dy / r));
      map[3 * i + 1] = (x < 160 ? -a : a) & 0xff;
    }
  }
  return map;
}

export function buildWarpTable() {
  const tab = new Int32Array(WARP_LEN);
  for (let a = 0; a < 256; a++) {
    const A = (a / 81) * 2;
    const c = Math.cos(A), s = Math.sin(A);
    for (let b = 0; b < 256; b++) {
      const row = 100 + Math.trunc((c * b) / 2.22);
      const col = 160 + Math.trunc((s * b) / 1.38);
      tab[(a << 8) | b] = (320 * row + col) | 0;
    }
  }
  return tab;
}

// 0x4045da: the 16-bit "column displacement" table at 0x843a28.  It rewrites the 65,536-byte
// block at 0x843a28 (archive call 5) in place, from the end: word[i] = (32 - (byte[i] >> 3)) *
// 320 for i = 0xffff..1 (word[i] is the two bytes at 2i, 2i+1, written as the loop walks down,
// so the result is 131,072 bytes), and word[0] = byte[0] * 320 from the tail at 0x40461b.
// The demo then reads it as `word[table + 2 * index]`, i.e. all 65,536 words.
export function buildWordTable(block) {
  const s = new Uint8Array(2 * 65536);
  s.set(block.subarray(0, 65536));
  for (let i = 0xffff; i > 0; i--) {
    const v = ((32 - (s[i] >> 3)) * 320) & 0xffff;
    s[2 * i] = v & 0xff;
    s[2 * i + 1] = v >> 8;
  }
  const v0 = (s[0] * 320) & 0xffff;
  s[0] = v0 & 0xff;
  s[1] = v0 >> 8;
  const w = new Uint16Array(65536);
  for (let i = 0; i < 65536; i++) w[i] = s[2 * i] | (s[2 * i + 1] << 8);
  return w;
}

// 0x4027e6: every entry of the 256-byte row table is trunc(scroll) (the constant is the same
// for all of them; the sine-shaped variants at 0x402811/0x40278c are other orders' calls)
export function rowTable(scroll) {
  const t = new Uint8Array(256);
  t.fill(Math.trunc(scroll) & 0xff);
  return t;
}

// 0x41b4a0(dst, src): src is the frame buffer at `base` inside the scene's scratch array, so a
// table entry can point before it (negative rows) as it does in the original
export function warp(src, base, map, tab, rows, dst = new Uint8Array(64000)) {
  for (let i = 0; i < 64000; i++) {
    const al = map[3 * i], ah = map[3 * i + 1];
    const v = (((ah + rows[ah]) & 0xff) << 8) | al;
    dst[i] = src[base + tab[v]];
  }
  return dst;
}
