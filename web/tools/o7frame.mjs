// web/tools/o7frame.mjs - order 7 as the player builds it, from the data web/ ships, so a
// browser frame can be compared with a node one pixel for pixel.  Same asset list as
// makeOrder7() in js/player.js; the timeline is web/data/order7/timeline.json (re/fullrate.py).
import fs from 'fs';
import { presentAt, passPresentTimes } from '../js/clock.js';
import { Order7Order } from '../js/scenes/order07order.js';

const DATA = new URL('../data/', import.meta.url).pathname;
const read = (p) => new Uint8Array(fs.readFileSync(p));
const words = (b) => new Int16Array(b.buffer, b.byteOffset, b.length >> 1);

export function loadTimeline() {
  const tl = JSON.parse(fs.readFileSync(DATA + 'order7/timeline.json', 'utf8'));
  const ms = passPresentTimes(tl), passOf = [];
  tl.forEach((m, i) => { for (let j = 0; j < m.presents; j++) passOf.push(i); });
  return { tl, ms, passOf, end: ms[ms.length - 1] };
}

export const kAt = presentAt;

export function makeOrder7() {
  const terrain = read(DATA + 'order7/terrain.bin');
  return new Order7Order({
    carry: { ...JSON.parse(fs.readFileSync(DATA + 'order7/carry.json', 'utf8')),
      scratch: read(DATA + 'order7/scratch.bin') },
    a: {
      tex6: read(DATA + 'order1/tex.bin'),
      texmap: read(DATA + 'order1/texmap.bin'),
      page7: read(DATA + 'order1/page7.bin'),
      bandTex: read(DATA + 'order3/source.bin'),
      bandMap: words(read(DATA + 'order4/bandmap.bin')),
      bandSine: read(DATA + 'order6/sine.bin'),
      scriptA: read(DATA + 'order7/scriptA.bin'),
      scriptB: read(DATA + 'order7/scriptB.bin'),
      addA: read(DATA + 'order7/addA.bin'),
      addB: read(DATA + 'order7/addB.bin'),
      plateA: read(DATA + 'order7/plateA.bin'),
      plateB: read(DATA + 'order7/plateB.bin'),
      zoomPage: read(DATA + 'order5/source.bin'),
      sheet: read(DATA + 'order7/sprite.bin'),
      terrainField: terrain.subarray(0x10000),
      terrainShade: terrain.subarray(0, 0x10000),
    },
    c: {
      page17: read(DATA + 'order7c/page17.bin'),
      mosaic: read(DATA + 'order3/source.bin'),
      mosaicMap: read(DATA + 'order3/warp1.bin'),
      mosaicTab: read(DATA + 'order3/warp2.bin'),
      picA: read(DATA + 'order7c/picA.bin'),
      picB: read(DATA + 'order7c/picB.bin'),
      picC: read(DATA + 'order7c/picC.bin'),
      picD: read(DATA + 'order7c/picD.bin'),
      zoom: read(DATA + 'order2/zoom.bin'),
      plate: read(DATA + 'order7c/plate.bin'),
      mcube: read(DATA + 'order5/mcube.bin'),
      ramp: read(DATA + 'order7c/ramp.bin'),
      palD8: read(DATA + 'order8/pal_d8.bin'), palDc: read(DATA + 'order8/pal_dc.bin'),
    },
  });
}

// replay the order from its first pass, keeping {pixels, palette} of the presents in `wanted`
export function replayFrames(tl, wanted) {
  const order = makeOrder7();
  const out = new Map();
  let k = -1;
  for (const m of tl) {
    const frames = order.pass({ row: m.row, pages: m.pages, t: m.t });
    for (const f of frames) {
      k++;
      if (wanted.has(k)) out.set(k, { pixels: Uint8Array.from(f), palette: order.palette(m) });
    }
    if (k >= Math.max(...wanted)) break;
  }
  return out;
}

// the player's palette lookup (drawPort): lut[i] = 0xAABBGGRR, so the bytes are R, G, B, A
export function paletteRGBA(palette) {
  const p = palette || read(DATA + 'order0/palette.bin');
  const lut = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    lut[i] = (0xff000000 | (p[3 * i + 2] << 16) | (p[3 * i + 1] << 8) | p[3 * i]) >>> 0;
  }
  return lut;
}

export function frameRGBA(px, lut) {
  const v = new Uint32Array(64000);
  for (let i = 0; i < 64000; i++) v[i] = lut[px[i]];
  return new Uint8Array(v.buffer);
}
