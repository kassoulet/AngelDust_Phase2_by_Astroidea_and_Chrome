// Order 7's phase C (0x407539 .. 0x407fe1): the order's own setup, three music-order tunnel
// loops, and the per-row dispatch loop whose present call is 0x407fdc.
//
// The setup (0x407539):
//
//   0x418718(0x6d9a10, [0x8764f4], 0xfa00)   archive call 17 over the rotozoom page
//   0x41872a([0x8764ec], 0xfa00)             clear the tunnel frame
//   0x41872a([0x8764e8], 0xfa00)             clear the second frame (the dispatch's strobe)
//   [0x87646c] = 0, [0x87c119] = 3, [0x876514] = 0, [0x8764ac] = float32 0.02
//   [0x865110] = 0x6d9a10, [0x865114] = 0x832a28, [0x87c11c] = 0, [0x87c11a] = 0,
//   [0x8764cc] = EAX (the order counter)
//
// The three loops are the same screen per music order: they fill the terrain frame 0x49c338 with
// one colour dword, advance the terrain (0x402fca(t)), copy it over the tunnel's page 0x832a28,
// and run the tunnel screen 0x425350([0x8764f4], [0x8764ec]).  The fill is
//
//   loop 1 (0x4075cd)  (0x40 - row) * 0x04040404     (the setup's 0x876528 = that dword)
//   loop 2 (0x407728)  row * 0x04040404, or 0x01010101 when that is zero
//   loop 3 (0x407865)  (0x40 - row) * 0x04040404
//
// and loop 1 fades the frame by (8 - row) << 5 while `pages == cur` and row < 8; loop 3 runs the
// terrain only below row 0x20, and presents twice for rows above 0x30: [0x8764ec] when
// `fprem(t, 0.1) > 0.05` and the cleared [0x8764e8] when it is below (a 10 Hz black strobe at the
// demo's 0.02 time step).  Row 0x30 presents nothing at all.  They end when `cur + 1 == pages`.
//
// The dispatch loop (0x407a3c) ends when `cur + 2 == pages` and picks a body per row with the
// value table at 0x40476f and the jump table at 0x40478f.  Its measured row map (rows whose
// value is not in the table take the default 0x4083a0) is in DISPATCH_ROWS; the distinct bodies:
//
//   'band'    0x407a65  rotozoom (0x41a0e0) + warp (0x41b4a0) into [0x8764f0] + 0xfa00
//   'scratch' 0x407e00  rotozoom, then present [0x8764f4] + 0x1f400
//   'picture' 0x407ea4 / 0x407ed3 / 0x40819f / 0x4083a0
//              copy 0x752d28 over [0x8764f4], crossfade 0x723928 into it with
//              level = trunc(55*sin(t) + 200) (0x418abf), blit 0x812a28 at (0x96, 0x32) with
//              zoom = trunc((35*sin(t/3) + 650) * 65535) (0x419a75), present [0x8764f4]
//   'mosaic'  0x4081c9  order 3's warp 0x41996c: the parameter block is exactly order 3's
//              (re/order03.js warpParams), source 0x7d2a28, destination [0x8764e4], then the
//              9,600-byte plate 0x6efa28 added at +0x6a88 (0x41873d), present [0x8764e4]
//   'picC'    0x408337  present the static page 0x713f28
//   'picD'    0x408352  present the static page 0x6f4528
//   'morph'   0x40836d  clear [0x8764f4], the metaball 0x4040e8 with [0x87c124] = 1, present it
//
// Palette bookkeeping: the dispatch bodies are the only code that touches the palette pair
// [0x8764d8] / [0x8764dc] and the flag [0x87c11f] (set at load by 0x404446..0x404529, read and
// walked here and in order 8; checked over the whole image).  It changes no pixel, so the
// port keeps it only for the hand-off to order 8: order 8's rows loop starts from the pair as
// order 7 leaves it and displays [0x8764dc] (expanded by 0x409d04) on its row path.  The
// bodies differ:
//
//   0x407ea4 / 0x40819f  if [0x87c11f] == 1 fill [0x8764dc] with 0x3f (0x418706); clear the
//                        flag; walk [0x8764dc] five steps towards [0x8764d8] (0x417e60)
//   0x407ed3             walk five steps (no flag work)
//   0x4083a0 (default), 0x407a65 ('band'), 0x407e00 ('scratch'), 0x4081c9 ('mosaic'),
//   0x408337 ('picC'), 0x408352 ('picD'), 0x40836d ('morph'):  set [0x87c11f] = 1
//
// At the load state [0x8764d8] holds archive entry 30 (`web/data/order8/pal_d8.bin`: a 1..63
// ramp, decoded there by 0x404bc7), [0x8764dc] is all zero, and the flag is 0.  By the end of
// order 7 the walk has moved [0x8764dc] onto [0x8764d8] and the last dispatch pass has set the
// flag.  `order7PaletteAfter()` replays just that bookkeeping over a measured timeline, which
// is what the player uses to start order 8 with order 7's state.
//
// The entry state is what phases A/B and orders 0-6 leave: the terrain camera (ec / f0 / g104),
// the rotozoom's two scan knobs 0x41a078 / 0x41a07c, the metaball's phases 0x865074 / 0x865080,
// the tunnel's rotating ramp 0x42585b and the bytes of [0x8764f4] outside the setup's copy (the
// rotozoom's scratch page and the tunnel page reads past 64,000).  `start(state)` takes them.

import { paletteFromBlock } from './order00.js';
import { SCRATCH } from './order01.js';
import { tunnelScreen, tunnelRotate } from './order06.js';
import { warpParams, warpPage, FRAME_W } from './order03.js';
import { rowTable, warp } from '../effects/polar.js';
import { crossfade2 } from '../effects/fade.js';
import { scaleBlitAdd, clear, addBuffers } from '../effects/zoom.js';
import { Metaball } from '../effects/metaball.js';
import { terrainAdvance, terrainMove, TERRAIN_FRAME, subtractFade, FRAME_LEN } from './order07.js';

export const C_SETUP = 0x407539;
export const C_LOOP1 = 0x4075cd;
export const C_LOOP2 = 0x407728;
export const C_LOOP3 = 0x407865;
export const C_LOOP = 0x407a3c;
export const C_PRESENT = 0x407fdc;
export const C_END = 0x407ff9;                 // the dispatch loop's exit

export const C_STEP = 0.02;                    // 0x3ca3d70a, the loops' [0x8764ac]
export const C_STEP_DISPATCH = 0.1;            // 0x3dcccccd, the dispatch loop's
export const C_PAGE17 = 0x6d9a10;              // the page the setup copies into [0x8764f4]
export const C_TUNNEL_PAGE = 0x832a28;         // the terrain frame is copied here
export const C_MOSAIC = 0x7d2a28;              // order 3's warp source
export const C_PIC_A = 0x752d28;               // the picture the 'picture' body starts from
export const C_PIC_B = 0x723928;               // and the one it crossfades into it
export const C_ZOOM = 0x812a28;                // order 2's zoom page, blitted at (0x96, 0x32)
export const C_PIC_C = 0x713f28;               // presented by the row 0x33 body
export const C_PIC_D = 0x6f4528;               // presented by the row 0x3d body
export const C_PLATE = 0x6efa28;               // added at [0x8764e4] + 0x6a88
export const C_PLATE_OFF = 0x6a88;
export const C_PLATE_LEN = 0x2580;             // 9,600
export const C_ZOOM_X = 0x96;
export const C_ZOOM_Y = 0x32;
export const C_STROBE = 0.05;                  // fprem(t, 0.1) against this
export const C_STROBE_STEP = 0.1;

// 0x418706: fill `len >> 2` dwords with `dword` (its bytes repeat)
export function fillDword(dst, dword, len, off = 0) {
  const b0 = dword & 0xff, b1 = (dword >>> 8) & 0xff;
  const b2 = (dword >>> 16) & 0xff, b3 = (dword >>> 24) & 0xff;
  for (let i = 0; i < (len >> 2) * 4; i += 4) {
    dst[off + i] = b0; dst[off + i + 1] = b1; dst[off + i + 2] = b2; dst[off + i + 3] = b3;
  }
  return dst;
}

// the ring bytes the three loops push into 0x42571b / 0x42571c:
//   x = trunc(30*sin(t) + 13) & 0xff,  y = trunc(20*cos(t)) & 0xff     (0x4075d2..0x40760f)
export function cRingBytes(t) {
  const tf = Math.fround(t);
  return { x: Math.trunc(Math.sin(tf) * 30 + 13) & 0xff, y: Math.trunc(Math.cos(tf) * 20) & 0xff };
}

// the flat row table's scroll, (cos(t/4)/5 + sin(t/10)) * 60 as a float32 (0x86510c)
export function cScroll(t) {
  const tf = Math.fround(t);
  return Math.fround((Math.cos(tf * 0.25) / 5 + Math.sin(tf / 10)) * 60);
}

// 0x4027e6 ignores the scroll argument it is handed (the sine-shaped variants at 0x402811 /
// 0x40278c are other orders' calls): it fills the 256-byte row table with trunc([0x86510c]),
// the scroll global.  The rot bodies call it before presenting and recompute the global after,
// so the table is one body old.

// 0x407a6f..0x407ac1 / 0x407e0a..0x407e5c: the rotozoom's two parameters at this frame
export function cRotParams(t) {
  const tf = Math.fround(t);
  return {
    c2: Math.trunc(Math.sin(tf / 10) * 350 + 650),
    c0: Math.trunc(750 - Math.abs(Math.sin(tf / 20) * 300)),
  };
}

// the picture body's two numbers
export function pictureParams(t) {
  const tf = Math.fround(t);
  return {
    level: Math.trunc(Math.sin(tf) * 55 + 200),
    zoom: Math.trunc((Math.sin(tf / 3) * 35 + 650) * 65535),
  };
}

// The dispatch (0x407a3c):
//
//   eax = [0x87654c] - 4;  if (eax > 0x3b) goto 0x4083a0
//   ecx = 0x21; edi = 0x40476f; repnz scasb
//   jmp [ecx*4 + 0x40478f]
//
// so the 32 value bytes at 0x40476f are scanned forward (row - 4) and the scan leaves
// ecx = 0x21 - (index + 1) = 32 - index, i.e. the 33-pointer table at 0x40478f is read from
// its end: the first value maps to the last pointer.  A row whose (row - 4) is not in the
// table falls through with ecx = 0 and lands on pointers[0] = 0x4083a0, the same address the
// out-of-range branch jumps to.  Both tables are in the AUTO section of ad2.exe.
export const DISPATCH_VALUES = [
  0x3b, 0x39, 0x37, 0x36, 0x33, 0x32, 0x2f, 0x2e, 0x2d, 0x2c, 0x29, 0x28,
  0x25, 0x24, 0x21, 0x20, 0x1b, 0x19, 0x17, 0x16, 0x13, 0x12, 0x0f, 0x0e,
  0x0d, 0x0c, 0x09, 0x08, 0x05, 0x04, 0x01, 0x00,
];

// the 33 body addresses at 0x40478f, in memory order, by the body they are
const BODY_NAMES = {
  0x4083a0: 'picture',                       // the default handler
  0x407ea4: 'picture', 0x407ed3: 'picture', 0x40819f: 'picture',
  0x407a65: 'band',    0x407e00: 'scratch',
  0x4081c9: 'mosaic',  0x40836d: 'morph',
  0x408337: 'picC',    0x408352: 'picD',
};
export const DISPATCH_POINTERS = [
  0x4083a0, 0x407a65, 0x407a65, 0x407e00, 0x407e00, 0x407ea4, 0x40819f,
  0x4081c9, 0x4081c9, 0x4081c9, 0x4081c9, 0x40836d, 0x40836d, 0x408352,
  0x408352, 0x408352, 0x40836d, 0x407a65, 0x407a65, 0x40819f, 0x407ed3,
  0x407a65, 0x407a65, 0x408337, 0x408337, 0x408337, 0x408337, 0x40836d,
  0x40836d, 0x4081c9, 0x4081c9, 0x408352, 0x407e00,
];
export const DISPATCH_DEFAULT = 'picture';     // 0x4083a0

// the body address a row dispatches to, exactly as the scan finds it
export function dispatchBody(row) {
  const eax = (row - 4) & 0xffffffff;
  if (eax > 0x3b) return DISPATCH_POINTERS[0];
  const i = DISPATCH_VALUES.indexOf(eax);
  return i < 0 ? DISPATCH_POINTERS[0] : DISPATCH_POINTERS[32 - i];
}

export function dispatchKind(row) {
  return BODY_NAMES[dispatchBody(row)];
}

// rows that reach a body other than the default, for the test and the write-up
export const DISPATCH_ROWS = new Map();
for (let row = 0; row < 0x40; row++) {
  const b = dispatchBody(row);
  if (b !== 0x4083a0) DISPATCH_ROWS.set(row, BODY_NAMES[b]);
}

export class Order7PhaseC {
  constructor(world, data) {
    this.w = world;                            // the Order7Scene: f4, buf, mem, rot, yTop
    this.page17 = data.page17;                 // 0x6d9a10
    this.mosaic = data.mosaic;                 // 0x7d2a28
    // 0x5885f8 and 0x6055f8 are word tables: the bytes are accepted here and read as words
    const words = (b) => (b instanceof Uint16Array ? b
      : new Uint16Array(b.buffer, b.byteOffset, b.length >> 1));
    this.mosaicMap = words(data.mosaicMap);    // 0x5885f8, 640 x 400 words
    this.mosaicTab = words(data.mosaicTab);    // 0x6055f8, 65,536 words
    this.picA = data.picA;                     // 0x752d28
    this.picB = data.picB;                     // 0x723928
    this.picC = data.picC;                     // 0x713f28
    this.picD = data.picD;                     // 0x6f4528
    this.zoom = data.zoom;                     // 0x812a28
    this.plate = data.plate;                   // 0x6efa28, 9,600 bytes
    this.mb = data.mcube ? new Metaball(data.mcube) : null;
    this.ec = new Uint8Array(FRAME_LEN);       // [0x8764ec]
    this.e4 = new Uint8Array(FRAME_LEN);       // [0x8764e4]
    this.e8 = new Uint8Array(FRAME_LEN);       // [0x8764e8], cleared and never drawn
    this.f0 = world.buf.subarray(0, FRAME_LEN);   // [0x8764f0]
    this.f0b = world.buf.subarray(FRAME_LEN);     // [0x8764f0] + 0xfa00
    this.scratch = world.f4.subarray(SCRATCH, SCRATCH + FRAME_LEN);   // [0x8764f4] + 0x1f400
    // the tunnel reads its page from 0x832a28, which each present receives as a copy of the
    // terrain frame 0x49c338; the copy is byte for byte the same buffer, so the port points the
    // tunnel at the terrain frame instead of copying 64,000 bytes per present
    this.tunnelPage = world.mem.subarray(TERRAIN_FRAME, TERRAIN_FRAME + FRAME_LEN);
    this.tunnel = {
      x: 0, y: 0, flag: 0,                     // [0x87c11c] = 0: no ramp fill
      ramp: (data.ramp || new Uint8Array(256)).slice(),   // 0x42585b
      tableA: new Uint8Array(256),
      tableB: new Uint8Array(256),
      tunnel: this.tunnelPage,
    };
    this.scroll = 0;                            // 0x86510c
    this.fill = 0;                              // 0x876528
    this.c11f = 0;                              // 0x87c11f, the page-clear flag
    // the two 768-byte palettes the flag and the walk drive (archive entry 30 at load / zero)
    this.d8 = data.palD8 ? data.palD8.slice() : new Uint8Array(0x300);           // [0x8764d8]
    this.dc = data.palDc ? data.palDc.slice() : new Uint8Array(0x300);           // [0x8764dc]
    this.cur = 0;                               // 0x8764cc
    this.step = C_STEP;                         // 0x8764ac
  }

  // 0x417e60(a, b): walk `a` one step towards `b`, byte by byte
  paletteWalk() {
    const a = this.dc, b = this.d8;
    for (let i = 0; i < 0x300; i++) {
      if (a[i] > b[i]) a[i]--;
      else if (a[i] < b[i]) a[i]++;
    }
  }

  // the shared picture bookkeeping of 0x407ea4 / 0x40819f: fill on the flag, clear it, walk 5
  paletteStep() {
    if (this.c11f === 1) this.dc.fill(0x3f);
    this.c11f = 0;
    for (let k = 0; k < 5; k++) this.paletteWalk();
  }

  // the display palette of the present the dispatch loop just made (each body calls 0x409d04): the
  // default picture shows [0x8764d8], the other three picture bodies the walking [0x8764dc], and
  // the rest the main palette [0x8764e0], for which this returns null
  displayPalette(row) {
    const body = dispatchBody(row);
    if (BODY_NAMES[body] !== 'picture') return null;
    return paletteFromBlock(body === 0x4083a0 ? this.d8 : this.dc);
  }

  // what order 8 inherits from order 7
  paletteEnd() {
    return { palD8: this.d8, palDc: this.dc, flag: this.c11f };
  }

  // 0x407539: `state` is what the earlier phases/orders leave (see the header)
  start(state = {}) {
    const w = this.w;
    w.f4.set(this.page17, 0);
    this.ec.fill(0);
    this.e8.fill(0);
    if (state.f4) w.f4.set(state.f4);
    if (state.ec !== undefined) w.ec = state.ec;
    if (state.f0 !== undefined) w.f0 = state.f0;
    if (state.f8 !== undefined) w.f8 = state.f8;
    if (state.g104 !== undefined) w.g104 = state.g104;
    w.c11a = 0;                                 // 0x87c11a = 0: no page copy, no edi leftover
    if (state.ax78 !== undefined) w.rot.ax78 = state.ax78;
    if (state.ax7c !== undefined) w.rot.ax7c = state.ax7c;
    if (state.row0 !== undefined) w.rot.row0 = state.row0;
    if (state.row1 !== undefined) w.rot.row1 = state.row1;
    if (this.mb) {
      if (state.g74 !== undefined) this.mb.g74 = state.g74;
      if (state.g80 !== undefined) this.mb.g80 = state.g80;
    }
    if (state.ramp) this.tunnel.ramp.set(state.ramp);
    this.scroll = 0;
    this.c11f = 0;
    this.step = C_STEP;
    this.cur = state.cur || 0;
    return this;
  }

  // one pass of the first music-order loop (0x4075cd)
  loop1({ row, pages, t }) {
    const tf = Math.fround(t);
    const dword = Math.imul(0x40 - row, 0x04040404);
    const r = cRingBytes(tf);
    this.tunnel.x = r.x;
    this.tunnel.y = r.y;
    fillDword(this.w.mem, dword, FRAME_LEN, TERRAIN_FRAME);
    terrainAdvance(this.w, tf);
    this.scroll = cScroll(tf);
    this.rows = rowTable(this.scroll);
    tunnelScreen(this.ec, this.w.f4, this.tunnel, 0);
    if (pages === this.cur && row < 8) subtractFade(this.ec, (8 - row) << 5);
    return this.ec;
  }

  // one present of the second loop (0x407728)
  loop2({ row, t }) {
    const tf = Math.fround(t);
    let dword = Math.imul(row, 0x04040404);
    if (dword === 0) dword = 0x01010101;        // 0x40779c
    const r = cRingBytes(tf);
    this.tunnel.x = r.x;
    this.tunnel.y = r.y;
    this.fill = dword;                          // 0x876528 holds this one
    fillDword(this.w.mem, dword, FRAME_LEN, TERRAIN_FRAME);
    terrainAdvance(this.w, tf);
    this.scroll = cScroll(tf);
    this.rows = rowTable(this.scroll);
    tunnelScreen(this.ec, this.w.f4, this.tunnel, 0);
    return this.ec;
  }

  // one pass of the third loop (0x407865); it presents zero, one or two frames
  loop3({ row, t }) {
    const tf = Math.fround(t);
    const dword = Math.imul(0x40 - row, 0x04040404);
    const r = cRingBytes(tf);
    this.tunnel.x = r.x;
    this.tunnel.y = r.y;
    fillDword(this.w.mem, dword, FRAME_LEN, TERRAIN_FRAME);
    if (row < 0x20) terrainAdvance(this.w, tf);
    this.scroll = cScroll(tf);
    this.rows = rowTable(this.scroll);
    tunnelScreen(this.ec, this.w.f4, this.tunnel, 0);
    const out = [];
    if (row > 0x30) {
      // 0x407971..0x4079c1: fprem(t, 0.1) against 0.05 decides the strobe's phase
      const rem = Math.fround(t) % C_STROBE_STEP;
      if (rem > C_STROBE) out.push(this.ec);
      if (rem < C_STROBE) out.push(this.e8);
    } else if (row < 0x30) {
      out.push(this.ec);
    }
    return out;
  }

  // the state one present leaves, without its picture: a seek runs this for the presents
  // nobody sees (tools/test-skip.mjs compares it with the full call)
  skipLoop1({ t }) {
    const tf = Math.fround(t);
    terrainMove(this.w, tf);
    this.scroll = cScroll(tf);
    tunnelRotate(this.tunnel);
    return this.ec;
  }

  skipLoop2(m) {
    return this.skipLoop1(m);
  }

  skipLoop3({ row, t }) {                      // the frames it presents, as loop3 counts them
    const tf = Math.fround(t);
    if (row < 0x20) terrainMove(this.w, tf);
    this.scroll = cScroll(tf);
    tunnelRotate(this.tunnel);
    if (row > 0x30) {
      const rem = tf % C_STROBE_STEP;
      const out = [];
      if (rem > C_STROBE) out.push(this.ec);
      if (rem < C_STROBE) out.push(this.e8);
      return out;
    }
    return row < 0x30 ? [this.ec] : [];
  }

  skipDispatch({ row, t }) {
    const tf = Math.fround(t);
    const body = dispatchBody(row);
    switch (BODY_NAMES[body]) {
      case 'band':
      case 'scratch': {
        const { c0, c2 } = cRotParams(tf);
        this.c11f = 1;
        this.w.rot.frame(this.w.f4, SCRATCH, c0, c2);   // the scratch keeps old bytes: state
        this.scroll = this.bandScroll(tf);
        return BODY_NAMES[body] === 'band' ? this.f0b : this.scratch;
      }
      case 'picture':
        if (body === 0x4083a0) this.c11f = 1;
        else if (body === 0x407ed3) {
          for (let k = 0; k < 5; k++) this.paletteWalk();
        } else this.paletteStep();
        return this.w.f4.subarray(0, FRAME_LEN);
      case 'morph':
        if (this.mb) this.mb.step(tf, 1);
        this.c11f = 1;
        return this.w.f4.subarray(0, FRAME_LEN);
      default:                                 // mosaic, picC, picD: only the page flag
        this.c11f = 1;
        return this.e4;
    }
  }

  // the picture drawing shared by 0x407ea4 / 0x407ed3 / 0x40819f / the default 0x4083a0
  picture(t) {
    const tf = Math.fround(t);
    this.w.f4.set(this.picA, 0);
    const { level, zoom } = pictureParams(tf);
    // 0x418abf(dst, a, b, level): out = trunc(a*level/255) + trunc(b*(255-level)/255) with the
    // picture just copied in as `a` and 0x723928 as `b` (0x407f78..0x407f8a)
    crossfade2(this.w.f4.subarray(0, FRAME_LEN), this.picB, level,
      this.w.f4.subarray(0, FRAME_LEN));
    scaleBlitAdd(this.zoom, this.w.f4, C_ZOOM_X, C_ZOOM_Y, zoom);
    return this.w.f4.subarray(0, FRAME_LEN);
  }

  // the mosaic body 0x4081c9
  mosaicBody(t) {
    const p = warpParams(Math.fround(t));
    warpPage(this.mosaic, this.mosaicMap, this.mosaicTab, p.dh, p.dl, this.e4);
    addBuffers(this.e4.subarray(C_PLATE_OFF, C_PLATE_OFF + C_PLATE_LEN), this.plate,
      C_PLATE_LEN);
    this.c11f = 1;
    return this.e4;
  }

  // the metaball body 0x40836d
  morph(t) {
    clear(this.w.f4, FRAME_LEN);
    if (this.mb) this.mb.draw(this.w.f4, Math.fround(t), 1);
    this.c11f = 1;
    return this.w.f4.subarray(0, FRAME_LEN);
  }

  // one present of the dispatch loop: the body the row selects, presented from 0x407fdc (or
  // 0x407b22 for the two rotozoom bodies, which land on the same present instruction)
  dispatch({ row, t }) {
    const tf = Math.fround(t);
    const body = dispatchBody(row);
    const kind = BODY_NAMES[body];
    switch (kind) {
      case 'band': {
        const { c0, c2 } = cRotParams(tf);
        this.c11f = 1;
        this.w.rot.frame(this.w.f4, SCRATCH, c0, c2);
        this.rows = rowTable(this.scroll);
        warp(this.w.f4, SCRATCH, this.w.map, this.w.tab, this.rows, this.f0b);
        this.scroll = this.bandScroll(tf);   // 0x407b27, after the present
        return this.f0b;
      }
      case 'scratch': {
        const { c0, c2 } = cRotParams(tf);
        this.c11f = 1;
        this.w.rot.frame(this.w.f4, SCRATCH, c0, c2);
        this.rows = rowTable(this.scroll);
        this.scroll = this.bandScroll(tf);   // 0x407b27, after the present
        return this.scratch;
      }
      case 'picture':
        if (body === 0x4083a0) this.c11f = 1;              // the default body only raises it
        else if (body === 0x407ed3) {
          for (let k = 0; k < 5; k++) this.paletteWalk();
        } else this.paletteStep();                         // 0x407ea4 / 0x40819f
        return this.picture(tf);
      case 'mosaic':
        return this.mosaicBody(tf);
      case 'picC':
        this.c11f = 1;
        return this.picC;
      case 'picD':
        this.c11f = 1;
        return this.picD;
      case 'morph':
        return this.morph(tf);
      default:
        throw new Error(`order 7 phase C: no body for row ${row} (${kind})`);
    }
  }

  // sin(t/10)*50 + cos(t/3)*40 + sin(t/7)*30, summed in the x87 and stored as a float32
  // (0x407b27..0x407b67); the three divisions are float32 (fdiv dword)
  bandScroll(t) {
    const tf = Math.fround(t);
    return Math.fround(Math.sin(tf / 10) * 50 + Math.cos(tf / 3) * 40 + Math.sin(tf / 7) * 30);
  }
}

// The palette pair and the flag order 7 leaves, from a measured timeline (its records with
// phase 'dispatch' and their row).  Only the dispatch loop's bodies touch them, so the walk
// replays without drawing: this is what the player starts order 8 with.  `state` carries the
// incoming {palD8, palDc, flag}; palD8 is archive entry 30 (`pal_d8.bin`) and palDc the zeroed
// buffer at load.
export function order7PaletteAfter(timeline, state = {}) {
  if (!state.palD8) throw new Error('order7PaletteAfter: state.palD8 (archive entry 30) is required');
  const d8 = state.palD8.slice();
  const dc = state.palDc ? state.palDc.slice() : new Uint8Array(0x300);
  let flag = state.flag || 0;
  const walk = () => {
    for (let i = 0; i < 0x300; i++) {
      if (dc[i] > d8[i]) dc[i]--;
      else if (dc[i] < d8[i]) dc[i]++;
    }
  };
  const walk5 = () => { for (let k = 0; k < 5; k++) walk(); };
  for (const m of timeline) {
    if (m.phase !== 'dispatch') continue;
    const body = dispatchBody(m.row);
    if (body === 0x407ea4 || body === 0x40819f) {
      if (flag === 1) dc.fill(0x3f);
      flag = 0;
      walk5();
    } else if (body === 0x407ed3) {
      walk5();
    } else {
      flag = 1;
    }
  }
  return { palD8: d8, palDc: dc, flag };
}
