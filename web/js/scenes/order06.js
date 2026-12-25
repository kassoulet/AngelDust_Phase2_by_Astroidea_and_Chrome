// The order after the metaball scene.  This file starts its port from the setup at 0x4068f3.
//
// Setup, 0x4068f3..0x406996 (the order-5 loop leaves to it when cur reaches pages):
//
//   0x418718(0x6d9a10, [0x8764f4], 0xfa00)   copy archive call 17 over the page [0x8764f4]
//   [0x415f88] = 0x20
//   [0x8764b0] = 0                            t
//   [0x8764cc] = [0x8764cc] + 2               cur
//   0x41872a([0x8764ec], 0xfa00)              clear the frame
//   [0x87646c] = 0                            the dither window
//   [0x87c119] = 3                            the noise mode
//   [0x876514] = 0                            the glow counter
//   [0x8764ac] = float32 0.02                 the t step
//   [0x865110] = 0x7d2a28                     archive entry 2, the band source
//   [0x87c11c] = 1, [0x87c11b] = 1
//   [0x876508] = 0, [0x87c121] = 0, [0x87c123] = 0
//   [0x865114] = [0x8764ec]                   the frame the bands draw into
//
// Per present, from 0x406996 (the loop ends at 0x406c51):
//
//   0x4010b3
//   rows 3, 0xa, 0xe, 0x13, 0x19, 0x1d, 0x23, 0x2b, 0x33, 0x3a -> glow = 200
//   0x407ca8  glow > 0 -> glow -= 25
//   0x406a64  x = trunc(sin(t) * 30 + 13)   stored as a byte at 0x42571b
//   0x406a88  y = trunc(cos(t) * 20)        stored as a byte at 0x42571c
//   0x406ab0  rows 0x6e..0xc7: clear 0x36 bytes at [0x865114] + row * 320
//   0x406adf  gate = pages != cur and row > 0x20
//   gate:     0x425776([0x8764ec] + 0xa + [0x876508] / 2), then [0x87c121] = 1
//   0x406b1f  0x425350([0x8764f4], [0x8764ec] + 0x14)     every present
//   gate:     if [0x87c11b] == 1: [0x87652c] = t, [0x87c11b] = 0
//             [0x876508] = trunc((t - [0x87652c]) * 40); [0x87c123] = 1
//             [0x87653c] = [0x876508] * 320; 0x4250f8()   the left-hand band
//   not gate and [0x87c123] == 0:  0x4250f8() at the old [0x87653c]
//   not gate and [0x87c121] == 0:  0x425776([0x8764ec] + 0xa)   no delay
//   pages == cur and glow != 0:  0x41873d(0x6ad190, [0x8764ec] + 0x2580, 0x4b00)   (src, dst, len)
//   pages != cur and glow != 0:  0x41873d(0x6c4890, [0x8764ec] + 0xa280, 0x4b00)
//   glow == 0:                   0x41873d(0x6ba610, [0x8764ec] + 0xa280, 0x4b00)
//   0x406c3a  present([0x8764ec]); 0x409095
//   0x406c44  cur += 2; cur != pages -> back to 0x406996
//
// t advances outside the loop: 0x402187 loads [0x8764ac] and adds it to [0x8764b0] (0x40218d),
// so the 0.02 step is applied by that shared routine, not by the loop body.
//
// This file holds the setup, the row keys, the t step, the ring bytes, the cleared window, the
// routines the loop calls and the whole-frame scene.  The routines are checked against
// re/o6probe.py, which calls them directly.  re/o6run.py runs the demo's own timeline to this
// order and dumps its presents; Order6Scene is checked against them present by present.

export const ORDER6_SETUP = 0x4068f3;
export const ORDER6_LOOP = 0x406996;
export const ORDER6_PRESENT = 0x406c3a;      // the call returns to 0x406c3f
export const ORDER6_END = 0x406c57;          // after the loop's cur check

export const GLOW_KEY = 0xc8;                // 200
export const GLOW_STEP = 0x19;               // 25, applied only when the counter is above 0
export const GLOW_ROWS = [0x03, 0x0a, 0x0e, 0x13, 0x19, 0x1d, 0x23, 0x2b, 0x33, 0x3a];
export const T_STEP = 0.02;                  // 0x3ca3d70a, added at 0x40218d
export const NOISE_MODE = 3;                 // [0x87c119]
export const BAND_SRC = 0x7d2a28;            // archive entry 2, [0x865110]
export const FRAME_W = 320;
export const FRAME_LEN = 0xfa00;
export const ZOOM_COPY = 0x6d9a10;           // archive call 17, copied into [0x8764f4] by the setup
export const WINDOW_FIRST = 0x6e;            // the cleared rows, 0x406ab0..0x406add
export const WINDOW_LAST = 0xc7;
export const WINDOW_BYTES = 0x36;            // 54 bytes at the start of each of those rows

// the setup's globals
export function setupState() {
  return {
    t: 0,                                    // [0x8764b0]
    glow: 0,                                 // [0x876514]
    win: 0,                                  // [0x87646c]
    curStep: 2,                              // [0x8764cc] += 2
    noiseMode: NOISE_MODE,
    step: T_STEP,
    bandSrc: BAND_SRC,
    zoomCopy: ZOOM_COPY,
    delay: 0,                                // [0x876508]
    tRef: 0,                                 // [0x87652c]
  };
}

// 0x406a46..0x407cb5: a key row stores 200, then the counter loses 25 if it is above 0.
export function glowFor(row, glow) {
  let g = GLOW_ROWS.includes(row) ? GLOW_KEY : glow;
  if (g > 0) g -= GLOW_STEP;
  return g;
}

// 0x406a64..0x406aab: the two bytes the loop stores at 0x42571b and 0x42571c.  The x87 computes
// sin(t) * 30 + 13 and cos(t) * 20 in double precision and truncates toward zero (0x40a698).
export function ringBytes(t) {
  const tf = Math.fround(t);
  return {
    x: Math.trunc(Math.sin(tf) * 30 + 13) & 0xff,
    y: Math.trunc(Math.cos(tf) * 20) & 0xff,
  };
}

// 0x406ab0..0x406add: clear the first 0x36 bytes of rows 0x6e..0xc7 of the frame.
export function clearWindow(frame) {
  for (let r = WINDOW_FIRST; r <= WINDOW_LAST; r++) {
    frame.fill(0, r * FRAME_W, r * FRAME_W + WINDOW_BYTES);
  }
  return frame;
}

// ---- 0x4250f8, the left-hand band -------------------------------------------
//
// 80 columns x 50 rows at frame + 0x9605 + [0x87653c], i.e. row 120, column 5 when the loop's
// row offset is 0.  Each pixel: the 16-bit word of the 50x80 map at 0x5866b8 (little-endian,
// with no byte swap - 0x4251f0 has one) takes the scroll word added, then the low byte feeds
// the column and the high byte feeds the row through the sine table at 0x843927 with the
// one-based index.  The scroll word at 0x4251eb is {"dl": 0, "dh": 0} at start-up and the
// routine adds 2 to dl and -2 to dh before it draws.  The sine table and the map are order 4's
// data (0x402439, 0x402304); order 6 never rebuilds them.
export const BAND_LEFT_OFF = 0x9605;          // row 120, column 5
// The two 80x50 borders: rows 119 and 170 get 0x29 words, columns 4 and 85 get 0x34 bytes.
export const BAND_BORDER = 0x64;
export const BAND_W = 80;
export const BAND_H = 50;
export const BAND_MAP_LEN = BAND_W * BAND_H;

export function leftBandStart() {
  return { dl: 0, dh: 0 };                    // the word at 0x4251eb
}

// 0x4250f8(frame base + rowOffset, map, sine, state); frame is the whole 320x200 buffer.
// the scroll alone, one step per call
export function leftBandStep(state) {
  state.dl = (state.dl + 2) & 0xff;
  state.dh = (state.dh - 2) & 0xff;
}

export function leftBand(frame, tex, map, sine, state, rowOffset = 0) {
  const dl = (state.dl + 2) & 0xff;
  const dh = (state.dh - 2) & 0xff;
  const scroll = (dh << 8) | dl;
  let p = BAND_LEFT_OFF + rowOffset;
  let k = 0;
  for (let r = 0; r < BAND_H; r++) {
    for (let c = 0; c < BAND_W; c++, k++) {
      const bx = ((map[k] & 0xffff) + scroll) & 0xffff;
      const bl = bx & 0xff;                   // low byte stays a column
      let bh = bx >>> 8;                      // high byte says which row of the texture
      const al = bh;
      bh = (bh + sine[al + 1] + al) & 0xff;   // 0x42513d: sine[1 + bh]
      const b = (bl + bh) & 0xff;
      frame[p] = tex[(bh << 8) | b];
      p++;
    }
    p += FRAME_W - BAND_W;
  }
  state.dl = dl;
  state.dh = dh;
  // 0x42517c..0x4251e5: 0x29 words at 0x94c4 and 0xd484, then two 0x34-byte columns
  for (let i = 0; i < 0x29; i++) {
    frame[rowOffset + 0x94c4 + 2 * i] = BAND_BORDER;
    frame[rowOffset + 0x94c4 + 2 * i + 1] = BAND_BORDER;
  }
  for (let i = 0; i < 0x29; i++) {
    frame[rowOffset + 0xd484 + 2 * i] = BAND_BORDER;
    frame[rowOffset + 0xd484 + 2 * i + 1] = BAND_BORDER;
  }
  for (let i = 0; i < 0x34; i++) frame[rowOffset + 0x94c4 + i * FRAME_W] = BAND_BORDER;
  for (let i = 0; i < 0x34; i++) frame[rowOffset + 0x9515 + i * FRAME_W] = BAND_BORDER;
  return frame;
}

// ---- 0x425776, the strip copy ------------------------------------------------
//
// 200 rows of 32 bytes from 0x6ca010 + the scroll into the frame argument.  The source is
// archive entry 18, decoded twice in a row by the loader, so the 64,000 bytes at 0x6ca010 are
// two copies of it; the dword at 0x425772 gains 0x20 per call and goes back to 0 at 0x7d00.
export const STRIP_SRC = 0x6ca010;           // entry 18 decoded twice (64,000 bytes)
export const STRIP_OFF = 0x0a;               // dst = frame + 0x0a + [0x876508] / 2
export const STRIP_W = 32;
export const STRIP_ROWS = 200;
export const STRIP_STEP = 0x20;
export const STRIP_WRAP = 0x7d00;            // 32,000, one decode

export function stripStart() {
  return { scroll: 0 };                      // the dword at 0x425772
}

export function strip(frame, src, state, dst = STRIP_OFF) {
  let scroll = state.scroll + STRIP_STEP;
  if (scroll >= STRIP_WRAP) scroll = 0;
  state.scroll = scroll;
  let s = scroll;
  let p = dst;
  for (let r = 0; r < STRIP_ROWS; r++) {
    // the copy runs past the 64,000-byte frame once the delay moves the destination right,
    // so the last rows are clipped to the frame here
    const n = Math.max(0, Math.min(STRIP_W, FRAME_LEN - p));
    if (n) frame.set(src.subarray(s, s + n), p);
    s += STRIP_W;
    p += FRAME_W;
  }
  return frame;
}

// ---- 0x425350, the tunnel screen ---------------------------------------------
//
// The loop calls it with (the zoom page, frame + 0x14).  The ring bytes at 0x42571b / 0x42571c
// come from t (0x406a64, 0x406a88) and are its only input besides the page.
//
//   0x425464  tableA[j] = (160*(0xff-j))>>8 + x, tableB[j] = (100*(0xff-j))>>8 + y for
//             j = 0..254; index 255 keeps the byte of the previous call
//   0x425414  when [0x87c11c] == 1: fill 0x832a28 with 200 rows of 160 words, both bytes
//             (ramp[col] + ramp[row]) & 0xff
//   0x425389  draw 200 rows x 255 columns into the frame at dest + 0x20.  The source byte at
//             0x832a28 + row*320 + col picks the texture row and column through tableB and
//             tableA, the word at that page offset has its low byte reduced by tableA[row]
//             (to 0, not below) and both bytes are stored; the store overlaps, so the high
//             byte only survives on the last column
//   0x425442  rotate the 256-byte ramp at 0x42585b right by one (entry 0xff stays)
//   0x42571d  the 0xc8 border: columns 0x20 and 0x11f over 200 rows, rows 0 and 199 over
//             0x100 bytes
// The draw can sample past the page's 65,536 bytes in principle (row 255, column 255), but the
// direct-call probe reached only offset 0xef17, so the page alone is enough for this order.
export const TUNNEL_SRC = 0x832a28;
export const TUNNEL_DST = 0x14;              // the loop passes [0x8764ec] + 0x14
export const TUNNEL_RAMP = 0x42585b;
export const TUNNEL_BORDER = 0xc8;

export function tunnelStart(ramp) {
  return {
    x: 0,                                    // 0x42571b
    y: 0,                                    // 0x42571c
    flag: 1,                                 // [0x87c11c], set to 1 at the setup
    ramp: ramp.slice(),                      // 0x42585b, the image's initialised bytes
    tableA: new Uint8Array(256),             // 0x42549b
    tableB: new Uint8Array(256),             // 0x42559b
    tunnel: new Uint8Array(FRAME_LEN),       // 0x832a28
  };
}

export function tunnelTables(state) {
  const { x, y, tableA, tableB } = state;
  for (let j = 0; j < 0xff; j++) {
    const c = 0xff - j;
    tableA[j] = (((160 * c) >> 8) + x) & 0xff;
    tableB[j] = (((100 * c) >> 8) + y) & 0xff;
  }
}

export function tunnelFill(state) {
  const { ramp, tunnel } = state;
  for (let row = 0; row < 200; row++) {
    const d = ramp[row];
    let p = row * FRAME_W;
    for (let c = 0; c < 160; c++) {
      const v = (ramp[c] + d) & 0xff;
      tunnel[p++] = v;
      tunnel[p++] = v;
    }
  }
}

export function tunnelDraw(frame, page, state, dst = TUNNEL_DST) {
  const { tunnel, tableA, tableB } = state;
  let p = dst + 0x20;
  for (let row = 0; row < 200; row++) {
    const s = row * FRAME_W;
    for (let col = 0; col < 255; col++) {
      const texel = tunnel[s + col];
      const wob = (((texel * row) >> 8) + tableB[texel]) & 0xff;
      const colOff = (((texel * col) >> 8) + tableA[texel]) & 0xff;
      const at = wob * FRAME_W + colOff;
      let v = page[at] - tableA[row];
      if (v < 0) v = 0;
      frame[p] = v;
      frame[p + 1] = page[at + 1];
      p++;
    }
    p += FRAME_W - 255;                      // 0x41: edi ends 0x140 further on
  }
  return frame;
}

export function tunnelRotate(state) {
  const r = state.ramp;
  const last = r[0xfe];
  for (let i = 0xfe; i >= 1; i--) r[i] = r[i - 1];
  r[0] = last;
}

export function tunnelBorder(frame, dst = TUNNEL_DST) {
  for (let r = 0; r < 200; r++) frame[dst + 0x20 + r * FRAME_W] = TUNNEL_BORDER;
  for (let r = 0; r < 200; r++) frame[dst + 0x11f + r * FRAME_W] = TUNNEL_BORDER;
  frame.fill(TUNNEL_BORDER, dst + 0x20, dst + 0x120);
  frame.fill(TUNNEL_BORDER, dst + 0xf8e0, dst + 0xf9e0);
}

// ---- 0x41873d, the saturated page add ---------------------------------------
//
// pusha; dst[i] = min(dst[i] + src[i], 0xff) for len bytes (0x418749), len = 0x4b00 here.
// The three sources are the loaded pages: archive entry 20 sits at 0x6aac10, so 0x6ad190 is
// that page + 0x2580, and archive entry 21 sits at 0x6ba610, so 0x6c4890 is that page +
// 0xa280.  The destination offsets equal the source offsets.
export const ADD_LEN = 0x4b00;
export const ADD_A_OFF = 0x2580;             // entry 20 + 0x2580 -> frame + 0x2580
export const ADD_B_OFF = 0xa280;             // entry 21 + 0xa280 -> frame + 0xa280

export function saturatingAdd(dst, dstOff, src, srcOff, len) {
  for (let i = 0; i < len; i++) {
    const v = dst[dstOff + i] + src[srcOff + i];
    dst[dstOff + i] = v > 0xff ? 0xff : v;
  }
  return dst;
}

// 0x406bb4..0x406c32, the loop's three calls; glowA is archive entry 20, glowB entry 21
export function glowAdds(frame, state, glowA, glowB) {
  const { cur, pages, glow } = state;
  if (cur === pages && glow !== 0) saturatingAdd(frame, ADD_A_OFF, glowA, ADD_A_OFF, ADD_LEN);
  if (cur !== pages && glow !== 0) saturatingAdd(frame, ADD_B_OFF, glowB, ADD_B_OFF, ADD_LEN);
  if (glow === 0) saturatingAdd(frame, ADD_B_OFF, glowB, 0, ADD_LEN);
  return frame;
}

export const DELAY_SCALE = 40;              // 0x41568c, [0x876508] = trunc((t - tRef) * 40)
export const ROW_GATE = 0x20;               // the strip, tunnel and band need row > 0x20

// The whole order: the setup at 0x4068f3 and the loop at 0x406996, one present per render().
// `cur` is the value order 5 left in EAX (the setup stores it); it does not change, and the
// loop ends when the music order reaches cur + 2.  `pages` is that music order ([0x876550]) and
// `t` is the float32 at [0x8764b0] for this present.
export class Order6Scene {
  constructor({ tex, map, sine, page, strip, ramp, glowA, glowB }) {
    this.tex = tex;                          // [0x865110], archive entry 2
    this.map = map;                          // 0x5866b8, the 50x80 word map
    this.sine = sine;                        // 0x843927, order 4's last table
    this.page = page;                        // [0x8764f4], the tunnel's page
    this.stripSrc = strip;                   // 0x6ca010, archive entry 18 twice
    this.glowA = glowA;                      // 0x6aac10, archive entry 20
    this.glowB = glowB;                      // 0x6ba610, archive entry 21
    this.frame = new Uint8Array(FRAME_LEN);  // [0x8764ec], cleared by the setup
    this.band = leftBandStart();             // 0x4251eb
    this.stripState = stripStart();          // 0x425772
    this.tunnel = tunnelStart(ramp);         // 0x87c11c, the ramp, tables and 0x832a28
    this.t = 0;                              // 0x8764b0
    this.glow = 0;                           // 0x876514
    this.delay = 0;                          // 0x876508
    this.tRef = 0;                           // 0x87652c
    this.bandRow = 0;                        // 0x87653c
    this.delayedStrip = 0;                   // 0x87c121
    this.bandAtRow = 0;                      // 0x87c123
    this.tRefSet = 1;                        // 0x87c11b, set to 1 at the setup
  }

  render({ row, pages, cur, t }) {
    this.glow = glowFor(row, this.glow);
    const ring = ringBytes(t);
    this.tunnel.x = ring.x;
    this.tunnel.y = ring.y;
    clearWindow(this.frame);
    const gate = pages !== cur && row > ROW_GATE;
    if (gate) {                              // 0x406afd: the strip at the delay offset
      strip(this.frame, this.stripSrc, this.stripState, STRIP_OFF + (this.delay >> 1));
      this.delayedStrip = 1;
    } else if (this.delayedStrip === 0) {    // 0x407cba: the strip without a delay, once
      strip(this.frame, this.stripSrc, this.stripState, STRIP_OFF);
    }
    tunnelScreen(this.frame, this.page, this.tunnel);   // 0x406b1f, every present
    if (gate) {                              // 0x406b54: the delay and the band
      if (this.tRefSet === 1) {
        this.tRef = Math.fround(t);
        this.tRefSet = 0;
      }
      this.delay = Math.trunc((Math.fround(t) - this.tRef) * DELAY_SCALE);
      this.bandAtRow = 1;
      this.bandRow = this.delay * FRAME_W;
      leftBand(this.frame, this.tex, this.map, this.sine, this.band, this.bandRow);
    } else if (this.bandAtRow === 0) {       // 0x407cda: the band once, at the old offset
      leftBand(this.frame, this.tex, this.map, this.sine, this.band, this.bandRow);
    }
    glowAdds(this.frame, { cur, pages, glow: this.glow }, this.glowA, this.glowB);
    this.t = t;
    return this.frame;
  }
}

// one call of 0x425350: the five routines in the order the wrapper runs them
// `dst` is the frame's offset the routine writes at: order 6's loop passes [0x8764ec] + 0x14,
// order 7's phase C passes [0x8764ec] itself (0x4076c7, 0x407831, 0x40795a)
export function tunnelScreen(frame, page, state, dst = TUNNEL_DST) {
  tunnelTables(state);                       // 0x425464
  if (state.flag === 1) tunnelFill(state);   // 0x425414
  tunnelDraw(frame, page, state, dst);       // 0x425389
  tunnelRotate(state);                       // 0x425442
  tunnelBorder(frame, dst);                  // 0x42571d
  return frame;
}
