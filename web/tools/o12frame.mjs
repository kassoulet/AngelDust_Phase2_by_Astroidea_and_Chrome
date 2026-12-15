// web/tools/o12frame.mjs - the tunnel (order 1: loops 1 + 2) and blur/zoom (order 2: loops 3 +
// 4) modes as the player builds them from the data web/ ships, so a browser frame can be
// compared with a node one pixel for pixel.  The tables are the combined per-present tables
// of js/player.js (combineTables), read from web/data/scenes.json (web/tools/mkfullrun.mjs).
// `render(k)` replays from the first present when needed, like the player's replayPort.seek.
import fs from 'fs';
import { Order1Scene, T_FROZEN } from '../js/scenes/order01.js';
import { Order2Scene } from '../js/scenes/order02.js';
import { Loop5Scene } from '../js/scenes/loop05.js';
import { Loop6Scene } from '../js/scenes/loop06.js';
import { buildSinTable, buildTimeTable } from '../js/effects/mesh.js';

const DATA = new URL('../data/', import.meta.url).pathname;
const read = (p) => new Uint8Array(fs.readFileSync(DATA + p));
const scenes = JSON.parse(fs.readFileSync(DATA + 'scenes.json', 'utf8'));

export function combineTables(a, b) {
  if (!a) return null;
  if (!b) return a;
  const off = b.start_ms - a.start_ms;
  const both = (k) => (a[k] && b[k] ? a[k].concat(b[k]) : null);
  return {
    row: a.row.concat(b.row), win: a.win.concat(b.win),
    t: a.t && b.t ? a.t.concat(b.t) : null,
    pages: both('pages'), cur: both('cur'),
    split: a.row.length, first: a.first, start_ms: a.start_ms,
    ms: a.ms.concat(b.ms.map((m) => +(m + off).toFixed(2))),
  };
}

// the present the player's replayPort.kAt shows at local time t (ms)
export function kAt(table, t) {
  const ms = table.ms;
  if (!ms) return Math.round(t / 9.5);
  let lo = 0, hi = ms.length - 1;
  if (t <= ms[0]) return 0;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ms[mid] <= t) lo = mid; else hi = mid - 1;
  }
  return lo;
}

export function tunnelPort() {
  const table = combineTables(scenes.order1, scenes.inter2);
  const make = () => new Order1Scene({
    page: read('order0/page.bin'), page2: read('order2/page.bin'), page7: read('order1/page7.bin'),
    tex: read('order1/tex.bin'), texmap: read('order1/texmap.bin'),
    palette: read('order0/palette.bin'),
  });
  let sc = make(), k = -1, pixels = null;
  return {
    table,
    render(want) {
      if (want < k) { sc = make(); k = -1; }
      while (k < want) {
        k++;
        pixels = sc.render(table.row[k], table.win[k], table.t ? table.t[k] : T_FROZEN,
          k < table.split ? 1 : 2).pixels;
      }
      return pixels;
    },
  };
}

export function blurzoomPort() {
  const table = combineTables(scenes.order2, scenes.inter4);
  const make = () => new Order2Scene({
    page: read('order2/page.bin').slice(), zoomSrc: read('order2/zoom.bin'),
  });
  let sc = make(), k = -1, pixels = null;
  return {
    table,
    render(want) {
      if (want < k) { sc = make(); k = -1; }
      while (k < want) {
        k++;
        pixels = sc.frame(table.row[k], null, table.win[k], k < table.split ? 3 : 4);
      }
      return pixels;
    },
  };
}

function meshFrom(b) {
  const dv = new DataView(b.buffer, b.byteOffset);
  const nv = dv.getUint32(0, true);
  const verts = new Int32Array(nv * 3);
  for (let i = 0; i < nv * 3; i++) verts[i] = dv.getInt32(4 + 4 * i, true);
  const off = 4 + 12 * nv;
  const nf = dv.getUint32(off, true);
  const faces = new Int32Array(nf * 3);
  for (let i = 0; i < nf * 3; i++) faces[i] = dv.getInt32(off + 4 + 4 * i, true);
  return { verts, faces };
}

// loops 5 + 6 (music orders 5-8): the two 3D-mesh loops, as the player builds them
export function loopsPort() {
  const table = combineTables(scenes.inter5, scenes.inter6);
  const u16 = (p) => { const b = read(p); return new Uint16Array(b.buffer, b.byteOffset, b.length >> 1); };
  const m1 = u16('order3/warp1.bin'), m2 = u16('order3/warp2.bin');
  const sinTable = buildSinTable(), timeTable = buildTimeTable();
  const make = () => ({
    sc5: new Loop5Scene({
      page: read('order3/source.bin'), zoomSrc: read('order5/source.bin'),
      fadePage: read('order5/page8.bin'), flagPage: read('order5/flag.bin'),
      map1: m1, map2: m2, mesh: meshFrom(read('order5/mesh.bin')), sinTable,
    }),
    sc6: new Loop6Scene({
      page: read('order6/page3.bin'), fadePage: read('order6/page9.bin'),
      flagPage: read('order6/flag.bin'), map1: m1, map2: m2,
      mesh: meshFrom(read('order6/mesh.bin')), sinTable, timeTable,
    }),
  });
  let s = make(), k = -1, pixels = null, seam = false;
  return {
    table,
    render(want) {
      if (want < k) { s = make(); k = -1; seam = false; }
      while (k < want) {
        k++;
        if (k < table.split) {
          pixels = s.sc5.render(table.row[k], table.pages[k], table.cur[k], table.t[k]).pixels;
        } else {
          if (!seam) { s.sc6.scroll = s.sc5.scroll; s.sc6.level = s.sc5.level; seam = true; }
          pixels = s.sc6.render(table.row[k], table.pages[k], table.cur[k], table.t[k]).pixels;
        }
      }
      return pixels;
    },
  };
}
