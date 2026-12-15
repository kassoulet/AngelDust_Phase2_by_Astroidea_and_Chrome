// web/tools/o8frame.mjs - order 8 as the player builds it, from the data web/ ships, so a
// browser frame can be compared with a node one pixel for pixel.  Same assets as makeOrder8()
// in js/player.js; the timeline is web/data/order8/timeline.json (re/o8probe.py).
import fs from 'fs';
import { Order8Rows } from '../js/scenes/order08.js';
import { Order8Ending } from '../js/scenes/ending08.js';
import { order7PaletteAfter } from '../js/scenes/order07c.js';

const DATA = new URL('../data/', import.meta.url).pathname;
const read = (p) => new Uint8Array(fs.readFileSync(p));
const cat = (a, b) => {
  const o = new Uint8Array(a.length + b.length);
  o.set(a, 0); o.set(b, a.length);
  return o;
};

export function loadOrder8() {
  const tl = JSON.parse(fs.readFileSync(DATA + 'order8/timeline.json', 'utf8'));
  const ms = tl.map((m) => m.ms - tl[0].ms);
  return { tl, ms, end: ms[ms.length - 1] };
}

// the same mapping as order8Port().kAt: the last pass at or before t
export function kAt(ms, t) {
  if (t <= ms[0]) return 0;
  let lo = 0, hi = ms.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ms[mid] <= t) lo = mid; else hi = mid - 1;
  }
  return lo;
}

// the palette state order 7 leaves its successor: the same computation the player does
// (order7PaletteAfter over the measured order-7 timeline)
export function order8Entry() {
  const tl = JSON.parse(fs.readFileSync(DATA + 'order7/timeline.json', 'utf8'));
  return order7PaletteAfter(tl, {
    palD8: read(DATA + 'order8/pal_d8.bin'), palDc: read(DATA + 'order8/pal_dc.bin'),
  });
}

export function makeOrder8(entry = order8Entry()) {
  const tA = cat(read(DATA + 'order8/textA.bin'), read(DATA + 'order8/textA_tail.bin'));
  const tB = cat(read(DATA + 'order8/textB.bin'), read(DATA + 'order8/textB_tail.bin'));
  return {
    rows: new Order8Rows({
      picA: read(DATA + 'order7c/picA.bin'), picB: read(DATA + 'order7c/picB.bin'),
      zoom: read(DATA + 'order2/zoom.bin'),
      textA: tA, textB: tB,
      palD8: entry.palD8, palDc: entry.palDc, flag: entry.flag, rowhist: entry.rowhist || 0,
    }),
    end: new Order8Ending({
      tableA: read(DATA + 'order8/meshA.bin'), tableB: read(DATA + 'order8/meshB.bin'),
      textA: tA, textB: tB,
      palD8: entry.palD8, palDc: entry.palDc,
    }),
  };
}

// replay passes 0..k and return copies of the frame and of the palette it displays with
export function replayOrder8(k) {
  const tl = loadOrder8().tl;
  const o = makeOrder8();
  let frame = null;
  for (let i = 0; i <= k; i++) {
    const m = tl[i];
    if (m.phase === 'rows') frame = o.rows.pass({ row: m.row, pages: m.pages, cur: m.cur, t: m.t })[0];
    else if (m.phase === 'end-a') frame = o.end.passA(m.t);
    else if (m.phase === 'end-b') {
      if (i === 0 || tl[i - 1].phase !== 'end-b') o.end.startB();   // 0x40865e
      frame = o.end.passB(m.row, m.t);
    } else frame = o.end.passC(m.row, m.t);
  }
  return { pixels: Uint8Array.from(frame.pixels), palette: Uint8Array.from(frame.palette) };
}

// the canvas bytes the player's drawPort writes: R, G, B, A per pixel
export function frameRGBA(pixels, palette) {
  const pal = palette || read(DATA + 'order0/palette.bin');
  const out = new Uint8Array(64000 * 4);
  for (let i = 0; i < 64000; i++) {
    const c = pixels[i];
    out[4 * i] = pal[3 * c];
    out[4 * i + 1] = pal[3 * c + 1];
    out[4 * i + 2] = pal[3 * c + 2];
    out[4 * i + 3] = 255;
  }
  return out;
}
