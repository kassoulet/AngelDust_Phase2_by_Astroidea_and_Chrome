// Loop 5 of angeldust2 (0x405577..0x405938, module orders 5-6, presents 6,840..8,417 of the
// full run): a flat-shaded 3D mesh over a warped page.  This is the first of the two mesh
// loops (the free-running 3D object between the zoom passage and order 3); loop 6 (0x40599c)
// is its sibling with another model and constants, see loop06.js.
//
// Per present, the shell:
//
//   row = tracker row (0x4010b3)
//   0x876514 = 200 on rows {3, 0xa, 0xe, 0x13, 0x19, 0x1d, 0x23, 0x2b, 0x33, 0x3b}
//   flag 0x8764fc = 0; if [0x8764cc] != [0x876550] then 1 on rows
//     {0, 2, 0xe, 0x10, 0x12, 0x2e, 0x30, 0x32, 0x3e}
//   if [0x876514] > 0: [0x876514] -= 25
//   m0, m1, m2 = the three integers of order 3's warpParams(t) (the same x87 block, 0x405710)
//   addb $2, 0x419958                    the warp's scroll byte
//   0x41872a(frame, 0xfa00)              clear the frame
//   0x4198cc(640*m2 + m0, ...)           warp page 0x7d2a28 (archive entry 2) into [0x8764f0]
//   counter1 = trunc(8*cos t)*128 + 0x1000   0x41eed2, stage 1 of the rotation
//   counter2 = trunc(8*sin t)*128 + 0x2000   0x41eed6, stage 2 (0x41eeda stays 0: stage 3
//                                             is the identity)
//   0x41b623                             the mesh engine (MeshEngine in effects/mesh.js)
//   0x4028c3(t)                          rebuilds the 1000-entry sin table (its argument is
//                                        ignored; the table is not read by loop 5)
//   x = trunc(20*sin t), y = trunc(20*cos t)   0x876504 / 0x876500
//   0x419a75(x+100, y+125, 0x7f2a28, frame, 0x640000)   two zoom blits of archive entry 4
//   0x419a75(x+225, y+125, 0x7f2a28, frame, 0x640000)
//   0x418abf(0x7e2a28, frame, frame, [0x876514])   crossfade page 8 over the frame, level
//   if flag: 0x418abf(0x782a28, frame, frame, 0x80)  page 12 at level 128 (0x407c1a)
//   present(frame)
//
// The model is web/data/order5/mesh.bin (re/mkmesh5data.py), the static DGROUP data at
// 0x41c18a / 0x41d27a; the fade table is fade.js's formula (same 256x256 table 0x6549f8).
// The setup 0x405521 resets [0x8764b0] (t), [0x876514] (level) and [0x8764ac] (0.0667 per
// 16 ms timer tick) but not the scroll byte 0x419958, which keeps the value the earlier loops
// left: measured from the loop-5 probe (re/loop5probe.py).

import { clear, scaleBlitAdd, PAGE_LEN } from '../effects/zoom.js';
import { crossfade2 } from '../effects/fade.js';
import { warpParams } from './order03.js';
import { buildSinTable, wideWarp, MeshEngine, K_CONST } from '../effects/mesh.js';

export const TRIGGER_ROWS = [3, 0xa, 0xe, 0x13, 0x19, 0x1d, 0x23, 0x2b, 0x33, 0x3b];
export const FLAG_ROWS = [0, 2, 0xe, 0x10, 0x12, 0x2e, 0x30, 0x32, 0x3e];
export const ZOOM = 0x640000;
export const FLAG_LEVEL = 0x80;               // 0x407c1a
export const SCROLL0 = 0;                     // 0x419958 before the loop's first +2 (measured: k=0 fits with 2)

export class Loop5Scene {
  // page: frame buffer page (archive entry 2, 0x7d2a28); zoomSrc: entry 4 (0x7f2a28);
  // fadePage: entry 8 (0x7e2a28); flagPage: entry 12 (0x782a28); map1/map2 the two 640x400
  // word maps (archive entries 0 and 1); mesh: {verts, faces}
  constructor({ page, zoomSrc, fadePage, flagPage, map1, map2, mesh, sinTable }) {
    this.page = page;
    this.zoomSrc = zoomSrc;
    this.fadePage = fadePage;
    this.flagPage = flagPage;
    this.map1 = map1;
    this.map2 = map2;
    this.mesh = new MeshEngine({ verts: mesh.verts, faces: mesh.faces, sinTable });
    this.frameBuf = new Uint8Array(PAGE_LEN);
    this.warped = new Uint8Array(PAGE_LEN);
    this.level = 0;                 // 0x876514 (setup 0x405563)
    this.scroll = SCROLL0;          // 0x419958
  }

  // the state one present leaves, without its picture: a seek runs this for the presents
  // nobody sees (tools/test-skip.mjs compares it with render())
  skip(row, t) {
    if (TRIGGER_ROWS.includes(row)) this.level = 200;
    if (this.level > 0) this.level -= 25;
    this.scroll = (this.scroll + 2) & 0xff;
    const tf = Math.fround(t);
    this.mesh.skip(Math.trunc(8 * Math.cos(tf)) * 128 + 0x1000,
      Math.trunc(8 * Math.sin(tf)) * 128 + 0x2000, 0);
  }

  // `pages`, `cur` are the measured tracker values [0x876550], [0x8764cc]; `t` is the
  // float32 frame time 0x8764b0.
  render(row, pages, cur, t) {
    if (TRIGGER_ROWS.includes(row)) this.level = 200;
    let flag = 0;
    if (cur !== pages && FLAG_ROWS.includes(row)) flag = 1;
    if (this.level > 0) this.level -= 25;
    const tf = Math.fround(t);
    const p = warpParams(tf);
    this.scroll = (this.scroll + 2) & 0xff;
    const frame = this.frameBuf;
    clear(frame);
    wideWarp(this.page, this.map1, this.map2, this.scroll, p.m0, p.m1, this.warped);
    const cA = Math.trunc(8 * Math.cos(tf));
    const sA = Math.trunc(8 * Math.sin(tf));
    const counter1 = cA * 128 + 0x1000;
    const counter2 = sA * 128 + 0x2000;
    this.mesh.frame({ frame, warped: this.warped }, counter1, counter2, 0, K_CONST, null);
    const zx = Math.trunc(20 * Math.sin(tf));    // 0x876504
    const zy = Math.trunc(20 * Math.cos(tf));    // 0x876500
    scaleBlitAdd(this.zoomSrc, frame, zx + 100, zy + 125, ZOOM);
    scaleBlitAdd(this.zoomSrc, frame, zx + 225, zy + 125, ZOOM);
    crossfade2(this.fadePage, frame, this.level, frame);
    if (flag) crossfade2(this.flagPage, frame, FLAG_LEVEL, frame);
    this.flag = flag;
    return { pixels: frame, level: this.level, flag };
  }
}
