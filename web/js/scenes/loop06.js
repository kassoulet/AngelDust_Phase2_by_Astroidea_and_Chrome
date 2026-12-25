// Loop 6 of angeldust2 (0x40599c..0x405ce0, module orders 7-8, presents 8,418..9,995 of the
// full run): the sibling of loop 5's mesh scene (loop05.js), same engine structure with its
// own model, pages and constants.  Per present, the shell:
//
//   row = tracker row (0x4010b3)
//   0x876514 = 200 on rows {3, 0xa, 0xe, 0x13, 0x19, 0x1d, 0x23, 0x2b, 0x33, 0x3b}
//   flag 0x8764fc = 0
//   rows {0, 2, 0xe, 0x10, 0x12} -> flag = 1
//   if cur == pages and row in {0x1e, 0x1f} -> flag = 1    (0x407c3d)
//   rows {0x20, 0x22, 0x2e, 0x30, 0x32, 0x3e} -> flag = 1
//   if row == 0x3d: if pages == cur then [0x876514] = 200; then if > 0 subtract 25
//     (0x407c4f: pages != cur skips the assignment)
//   m0, m1, m2 = warpParams(t), addb $2 to 0x419958, clear the frame, 0x4198cc(first arg)
//     warping page 0x792a28 (archive entry 3; 0x865110) into [0x8764f0]
//   0x41f11b   the mesh engine: stage 1 counter fixed 0x1000, stage 2 counter 0x423e6a
//              advances 0x80 per frame from 0 at setup 0x41f141 (wraps at 0x4000), stage 3
//              counter 0x423e6e constant 0; every coordinate multiply is preceded by a
//              0x41f1ad call that adds one entry of the 1000-entry sin table (0x4d31f8, built
//              by 0x4028c3(t): trunc(sin(i/10)*4*65536)) to the 16.16 coordinate, six calls
//              per vertex (y, z, y, z, x, x), index 0x41f1dc advancing one per call mod 1000;
//              projection K = 0x03200000 + [0x423eda]
//   0x4028c3(t)  rebuild the 1000-entry table
//   [0x423eda] = trunc(sin(t) * 550 * 65536)   the projection's pulsating offset for the NEXT
//              present (0x405cbb writes it after the engine call, so k=0 uses 0 and each later
//              present's engine uses the offset from the previous present)
//   0x418abf(0x7a2a28, frame, frame, [0x876514])   crossfade page 9 (entry 9) over the frame
//   if flag: 0x418abf(0x772a28, frame, frame, 0x80)  page 13 (entry 13) at level 128 (0x407c61)
//   present(frame)
//
// The model is web/data/order6/mesh.bin (re/mkmesh6data.py), static DGROUP data at
// 0x41fcba (468 vertices) and 0x4212ae (932 faces).  The setup 0x405950 resets t and the
// timer step (0.0333) and 0x865110/0x865114 but not the scroll byte 0x419958 nor the level.

import { clear, PAGE_LEN } from '../effects/zoom.js';
import { crossfade2 } from '../effects/fade.js';
import { warpParams } from './order03.js';
import { buildSinTable, buildTimeTable, wideWarp, MeshEngine, K_CONST } from '../effects/mesh.js';

export const TRIGGER_ROWS = [3, 0xa, 0xe, 0x13, 0x19, 0x1d, 0x23, 0x2b, 0x33, 0x3b];
export const FLAG_ROWS_A = [0, 2, 0xe, 0x10, 0x12];
export const FLAG_ROWS_B = [0x20, 0x22, 0x2e, 0x30, 0x32, 0x3e];
export const FLAG_LEVEL = 0x80;               // 0x407c61
// 0x419958 before this loop's first +2: loop 5 leaves 2*1578 = 3156 -> 84, and the combined
// player scene copies loop 5's scroll byte at the seam (measured from the full run).
export const SCROLL0 = 84;

export class Loop6Scene {
  // page: archive entry 3 (0x792a28, the warp source); fadePage: entry 9 (0x7a2a28);
  // flagPage: entry 13 (0x772a28); map1/map2 the two 640x400 word maps; mesh {verts, faces}
  constructor({ page, fadePage, flagPage, map1, map2, mesh, sinTable, timeTable }) {
    this.page = page;
    this.fadePage = fadePage;
    this.flagPage = flagPage;
    this.map1 = map1;
    this.map2 = map2;
    this.timeTable = timeTable || buildTimeTable();
    this.mesh = new MeshEngine({
      verts: mesh.verts, faces: mesh.faces, sinTable, timeTable: this.timeTable,
    });
    this.frameBuf = new Uint8Array(PAGE_LEN);
    this.warped = new Uint8Array(PAGE_LEN);
    this.level = 0;                 // 0x876514
    this.scroll = SCROLL0;          // 0x419958
    this.wobble = { idx: 0 };       // 0x41f1dc
    this.counter2 = 0;              // 0x423e6a
    this.kOffset = 0;               // 0x423eda, used by the engine next present
  }

  // the state one present leaves, without its picture: a seek runs this for the presents
  // nobody sees (tools/test-skip.mjs compares it with render())
  skip(row, pages, cur, t) {
    if (TRIGGER_ROWS.includes(row)) this.level = 200;
    if (row === 0x3d && pages === cur) this.level = 200;
    if (this.level > 0) this.level -= 25;
    this.scroll = (this.scroll + 2) & 0xff;
    this.counter2 = (this.counter2 + 0x80) & 0x3fff;
    this.mesh.skip(0x1000, this.counter2, 0, (K_CONST + this.kOffset) | 0, this.wobble);
    this.kOffset = Math.trunc(Math.sin(Math.fround(t)) * 550 * 65536) | 0;
  }

  render(row, pages, cur, t) {
    if (TRIGGER_ROWS.includes(row)) this.level = 200;
    let flag = 0;
    if (FLAG_ROWS_A.includes(row)) flag = 1;
    if (cur === pages && (row === 0x1e || row === 0x1f)) flag = 1;
    if (FLAG_ROWS_B.includes(row)) flag = 1;
    if (row === 0x3d && pages === cur) this.level = 200;
    if (this.level > 0) this.level -= 25;
    const tf = Math.fround(t);
    const p = warpParams(tf);
    this.scroll = (this.scroll + 2) & 0xff;
    const frame = this.frameBuf;
    clear(frame);
    wideWarp(this.page, this.map1, this.map2, this.scroll, p.m0, p.m1, this.warped);
    // 0x41f141/0x41f160: counter2 += 0x80, wrap to 0 at 0x4000
    this.counter2 = (this.counter2 + 0x80) & 0x3fff;
    // 0x423eda is written at 0x405cbb, AFTER the engine call 0x41f11b, so this present's
    // engine uses the offset computed at the end of the previous present (0 at setup):
    // K = 0x03200000 + [0x423eda], then [0x423eda] = trunc(sin(t) * 550 * 65536) for the next.
    const K = (K_CONST + this.kOffset) | 0;
    this.mesh.frame({ frame, warped: this.warped }, 0x1000, this.counter2, 0, K, this.wobble);
    this.kOffset = Math.trunc(Math.sin(tf) * 550 * 65536) | 0;
    crossfade2(this.fadePage, frame, this.level, frame);
    if (flag) crossfade2(this.flagPage, frame, FLAG_LEVEL, frame);
    this.flag = flag;
    return { pixels: frame, level: this.level, flag };
  }
}
