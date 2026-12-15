// web/tools/o12frame.mjs - the tunnel (order 1: loops 1 + 2) and blur/zoom (order 2: loops 3 +
// 4) modes as the player builds them from the data web/ ships, so a browser frame can be
// compared with a node one pixel for pixel.  The tables are the combined per-present tables
// of js/player.js (combineTables), read from web/data/scenes.json (web/tools/mkfullrun.mjs).
// `render(k)` replays from the first present when needed, like the player's replayPort.seek.
import fs from 'fs';
import { Order1Scene, T_FROZEN } from '../js/scenes/order01.js';
import { Order2Scene } from '../js/scenes/order02.js';

const DATA = new URL('../data/', import.meta.url).pathname;
const read = (p) => new Uint8Array(fs.readFileSync(DATA + p));
const scenes = JSON.parse(fs.readFileSync(DATA + 'scenes.json', 'utf8'));

export function combineTables(a, b) {
  if (!a) return null;
  if (!b) return a;
  const off = b.start_ms - a.start_ms;
  return {
    row: a.row.concat(b.row), win: a.win.concat(b.win),
    t: a.t && b.t ? a.t.concat(b.t) : null,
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
