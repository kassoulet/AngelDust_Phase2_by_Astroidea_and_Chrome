// Order 8, the demo's ending: the part from its setup 0x407ff9 to the end of the first
// music-order loop (the credits/row phase 0x40803e .. 0x40858a).  The three ending loops that
// follow (end-a 0x40858b, end-b 0x408654, end-c 0x408720, whose picture is drawn by 0x4032c8)
// are in web/js/scenes/ending08.js.
//
// Entry state: in the demo order 8 follows order 7, and its rows loop starts from the palette
// pair [0x8764d8] / [0x8764dc], the flag [0x87c11f] and the row history [0x876524] that order 7
// left (re/o8join.py).  `palD8`, `palDc`, `flag` and `rowhist` are the constructor options for
// that state; without them it is the load state (0x01 / 0x00, flag 0, history 0), which is
// what re/o8probe.py's standalone run used.
//
// The setup (0x407ff9):
//
//   0x418718(0x68b810, [0x8764ec], 0xfa00)   archive call 17 over the ec page
//   [0x8764b0] = 0, [0x8764ac] = float32 0.1, [0x8764cc] = EAX (the order counter)
//   [0x865110] = 0x7d2a28, [0x865114] = [0x8764e4]
//
// The loop head 0x40803e runs the tracker clock (0x4010b3) and then:
//
//   if (cur == pages)            -> the row dispatcher 0x4083ed
//   else if (row <= 0x22)        -> the row dispatcher 0x4083ed
//   else                         -> the text path 0x408061
//
// and at the end, `cur + 2 != pages` loops (0x408585), otherwise the ending loops.
//
// The row dispatcher 0x4083ed looks the row up in the value table 0x404813 (rows 63,62,61,60,
// 56,54,48,46,44,40,38,32,31,30,29,28,24,22,16,14,12,8,6,0) and jumps through 0x40482b; a row
// that is not in the table (or > 0x3f) takes the default 0x4087fd:
//
//   default   0x4087fd   [0x87c11f] = 1, then the present (no palette step, no frame change
//                        beyond the picture)
//   clear     0x40840e   rows 28..31 and 60..63: if [0x876524] != row, fill the palette
//                        [0x8764dc] with 0x3f3f3f (0x418706, 0x300 bytes) and store the row;
//                        then the shared block
//   normal    0x40843d   the shared block
//
// the shared block at 0x40843d: if [0x87c11f] == 1, fill [0x8764dc] with 0x3f3f3f and clear
// the flag; then walk [0x8764dc] one step towards [0x8764d8] (0x417e60, 0x300 bytes, byte-wise
// +-1) five times.
//
// The present (0x408465..0x40856e, shared by both paths):
//
//   0x409d04([0x8764dc])                    expand the display palette (byte << 2, B,G,R)
//   0x418718(0x752d28, [0x8764f4], 0xfa00)  the picture over the frame
//   level = trunc(55*sin(t) + 200)
//   0x418abf([0x8764f4], 0x752d28-page, 0x723928-page, level)   crossfade
//   zoom = trunc((35*sin(t/3) + 650) * 65535)
//   0x419a75(0x96, 0x32, 0x812a28, [0x8764f4], zoom)           the lens inset
//   0x409d3f([0x8764f4])                    present
//
// The text path 0x408061 (reached only once the music has moved on and the row passed 0x22):
//
//   0x409d04([0x8764d8])                    the *other* palette is displayed
//   0x418718(0x752d28, [0x8764f4], 0xfa00); zoom the lens inset (same numbers)
//   0x41872a([0x8764ec], 0xfa00)            clear the text page
//   zoom = ((0x8c - (0x40 - min(row, 0x32)) * 10) << 16); 0x419a75(0xa0, 0x6e, 0x733328, ec, zoom)
//   if (pages != cur && row > 0x26)
//     zoom = ((0x1f4 - min(row - 0x20, 0x12) * 10) << 16); 0x419a75(0xa0, 0x64, 0x703f28, ec, zoom)
//   level = 0xff - 8 * (row - 0x22)
//   0x418abf([0x8764f4], [0x8764f4], [0x8764ec], level)       the text over the picture
//
// 0x418abf's own convention (measured): out = trunc(a*level/255) + trunc(b*(255-level)/255)
// with a the second push and b the third, i.e. the first argument of crossfade2() below.
// 0x40a698 is the truncation helper.

import { crossfade2 } from '../effects/fade.js';
import { scaleBlitAdd } from '../effects/zoom.js';
import { pictureParams } from './order07c.js';

export const O8_SETUP = 0x407ff9;
export const O8_HEAD = 0x40803e;
export const O8_PRESENT = 0x40856e;
export const O8_ROW_DISPATCH = 0x4083ed;
export const O8_END = 0x40858a;                // the exit to the ending loops
export const O8_FRAME = 0xfa00;
export const O8_PICTURE_A = 0x752d28;
export const O8_PICTURE_B = 0x723928;
export const O8_ZOOM = 0x812a28;
export const O8_TEXT_A = 0x733328;
export const O8_TEXT_B = 0x703f28;
export const O8_ZOOM_X = 0x96;
export const O8_ZOOM_Y = 0x32;

// the row table at 0x404813 (the values whose case is 0x40840e are the `clear` rows)
export const O8_ROWS = [63, 62, 61, 60, 56, 54, 48, 46, 44, 40, 38, 32, 31, 30, 29, 28,
  24, 22, 16, 14, 12, 8, 6, 0];
export const O8_CLEAR_ROWS = new Set([60, 61, 62, 63, 28, 29, 30, 31]);

// 0x4046dc: min(eax, edx); negative values take an error path that never runs here
const minClamp = (a, b) => (a > b ? b : a);

function concat(a, b) {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0); out.set(b, a.length);
  return out;
}

export class Order8Rows {
  constructor({ picA, picB, zoom, textA, textB, textATail = null, textBTail = null,
    palD8, palDc, flag = 0, rowhist = 0 }) {
    this.picA = picA;           // 0x752d28
    this.picB = picB;           // 0x723928
    this.zoom = zoom;           // 0x812a28
    // 0x733328 / 0x703f28: the blit samples them with a 256-byte row stride, so its bottom
    // rows read past the 64,000 bytes; in the original the next bytes of flat memory are
    // returned (0x743328 / 0x713928).  `*Tail` is that 1,536-byte run (re/o8probe.py).
    this.textA = textATail ? concat(textA, textATail) : textA;
    this.textB = textBTail ? concat(textB, textBTail) : textB;
    this.d8 = palD8.slice();    // 0x8764d8's palette, the walk target
    this.dc = palDc.slice();    // 0x8764dc's palette, the walking one
    this.f4 = new Uint8Array(O8_FRAME);   // [0x8764f4]
    this.ec = new Uint8Array(O8_FRAME);   // [0x8764ec]
    this.palette = new Uint8Array(768);   // 0x864a68, what 0x409d04 expands into
    this.flag = flag;           // 0x87c11f
    this.rowhist = rowhist;     // 0x876524
    this.palRaw = this.dc;      // the palette the present expands
    this.rows = 0;
  }

  // 0x418706(dst, 0x300, 0x3f3f3f3f)
  fillWhite(pal) {
    pal.fill(0x3f);
  }

  // 0x417e60(a, b): walk `a` one step towards `b`, byte by byte
  stepPalette() {
    const a = this.dc, b = this.d8;
    for (let i = 0; i < 0x300; i++) {
      if (a[i] > b[i]) a[i]--;
      else if (a[i] < b[i]) a[i]++;
    }
  }

  // 0x409d04: palette -> the display table, each byte shifted left 2, stored B,G,R
  expand(pal) {
    const p = this.palette;
    for (let i = 0; i < 256; i++) {
      p[3 * i] = pal[3 * i + 2] << 2;
      p[3 * i + 1] = pal[3 * i + 1] << 2;
      p[3 * i + 2] = pal[3 * i] << 2;
    }
  }

  // 0x418718 + 0x419a75: the picture copy and the lens inset, which both paths share
  pictureCopyZoom(t) {
    this.f4.set(this.picA);
    const { zoom } = pictureParams(t);
    scaleBlitAdd(this.zoom, this.f4, O8_ZOOM_X, O8_ZOOM_Y, zoom);
  }

  // the crossfade the *row* path adds between the copy and the inset (0x4084e8..0x408507)
  picture(t) {
    this.f4.set(this.picA);
    const { level, zoom } = pictureParams(t);
    crossfade2(this.f4, this.picB, level, this.f4);
    scaleBlitAdd(this.zoom, this.f4, O8_ZOOM_X, O8_ZOOM_Y, zoom);
  }

  // the row dispatcher 0x4083ed and the shared present
  rowsPath(row, t) {
    const i = row <= 0x3f ? O8_ROWS.indexOf(row) : -1;
    if (i < 0) {
      // 0x4087fd: the default skips the palette walk, sets the flag and expands *the other*
      // palette ([0x8764d8]) -- the display table is d8 expanded, not dc (0x4084ce)
      this.flag = 1;
      this.expand(this.d8);
      this.palRaw = this.d8;
    } else {
      if (O8_CLEAR_ROWS.has(row) && this.rowhist !== row) {
        this.fillWhite(this.dc);         // 0x40840e
        this.rowhist = row;
      }
      if (this.flag === 1) {
        this.fillWhite(this.dc);         // 0x40843d
        this.flag = 0;
      }
      for (let k = 0; k < 5; k++) this.stepPalette();
      this.expand(this.dc);
      this.palRaw = this.dc;
    }
    this.picture(t);
  }

  // the text path 0x408061
  textPath(row, pages, cur, t) {
    this.expand(this.d8);
    this.palRaw = this.d8;
    // 0x408061 copies the picture and runs the lens inset, but does *not* crossfade 0x723928
    this.pictureCopyZoom(t);
    this.ec.fill(0);
    const z1 = (0x8c - (0x40 - minClamp(row, 0x32)) * 10) << 16;
    scaleBlitAdd(this.textA, this.ec, 0xa0, 0x6e, z1);
    if (pages !== cur && row > 0x26) {
      const z2 = (0x1f4 - minClamp(row - 0x20, 0x12) * 10) << 16;
      scaleBlitAdd(this.textB, this.ec, 0xa0, 0x64, z2);
    }
    const level = 0xff - 8 * (row - 0x22);
    crossfade2(this.f4, this.ec, level, this.f4);
  }

  // the state one present leaves, without its picture: a seek runs this for the presents
  // nobody sees (tools/test-skip.mjs compares it with the full call)
  skip({ row, pages, cur }) {
    this.rows++;
    if (cur !== pages && row > 0x22) return;               // the text path keeps no state
    if (row > 0x3f || O8_ROWS.indexOf(row) < 0) {
      this.flag = 1;
      return;
    }
    if (O8_CLEAR_ROWS.has(row) && this.rowhist !== row) {
      this.fillWhite(this.dc);
      this.rowhist = row;
    }
    if (this.flag === 1) {
      this.fillWhite(this.dc);
      this.flag = 0;
    }
    for (let k = 0; k < 5; k++) this.stepPalette();
  }

  // one loop pass: the demo's head checks, one present
  pass({ row, pages, cur, t }) {
    const tf = Math.fround(t);
    this.rows++;
    if (cur === pages || row <= 0x22) this.rowsPath(row, tf);
    else this.textPath(row, pages, cur, tf);
    return [{ pixels: this.f4, palette: this.palette, palRaw: this.palRaw }];
  }

  get done() { return false; }   // the ending loops are Order8Ending's (ending08.js)
}
