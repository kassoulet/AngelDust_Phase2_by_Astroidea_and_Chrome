// node web/tools/mkrate.mjs : write every per-present table the player reads from one run of
// re/fullrate.py (the whole demo at the shown frame rate).
//
//   FULLRATE=~/tmp/claude/ad2/fullrate70 node web/tools/mkrate.mjs
//   ~/venv/bin/python3 re/mkmusicmap.py                          # then the music offsets
//
//   data/scenes.json           order0, order1 + inter2, order2 + inter4, inter5 + inter6,
//                              order3 .. order6: first (present number in the run), start_ms,
//                              ms from there, and the values the scenes read
//   data/order7/timeline.json  one record per loop pass (a pass presents 0, 1 or 2 pictures)
//   data/order8/timeline.json  the same for the ending
//   data/order6/sine.bin       order 4's last sine table, which the bands of orders 6 and 7 read
//   data/order7/carry.json, scratch.bin   the other globals order 7 inherits (order07order.js)
//
// The last two are computed by the port's own scenes, run to the end of the orders that leave
// them; test-fullrate.mjs checks them through the pictures.
import fs from 'fs';
import { Order1Scene, SCRATCH } from '../js/scenes/order01.js';
import { sineTable, loopPhase } from '../js/scenes/order04.js';
import { Order5Scene } from '../js/scenes/order05.js';
import { Order6Scene } from '../js/scenes/order06.js';
import { CARRY_ROWS } from '../js/scenes/order07order.js';

const DATA = new URL('../data/', import.meta.url).pathname;
const DIR = process.env.FULLRATE || process.env.HOME + '/tmp/claude/ad2/fullrate70';
const read = (f) => JSON.parse(fs.readFileSync(`${DIR}/${f}.json`, 'utf8'));
const presents = read('presents'), passes = read('passes');
const f32 = (u) => new Float32Array(Uint32Array.of(u >>> 0).buffer)[0];
const r2 = (v) => +v.toFixed(2);

const COLUMNS = {
  row: (r) => r.row, win: (r) => r.used, t: (r) => f32(r.t),
  pages: (r) => r.pages, cur: (r) => r.cur, scroll: (r) => r.scroll, c124: (r) => r.c124,
};
const BLOCKS = {
  order0: ['0x404e78', 'row'],
  order1: ['0x405059', 'row', 'win', 't'],
  inter2: ['0x40523c', 'row', 'win', 't'],
  order2: ['0x40533d', 'row', 'win'],
  inter4: ['0x4054ca', 'row', 'win'],
  inter5: ['0x405938', 'row', 'win', 't', 'pages', 'cur'],
  inter6: ['0x405ce0', 'row', 'win', 't', 'pages', 'cur'],
  order3: ['0x406081', 'row', 't'],
  order4: ['0x4064cb', 'row', 'pages', 'cur', 't'],
  order5: ['0x4068c0', 'row', 'pages', 't', 'scroll', 'c124'],
  order6: ['0x406c3f', 'row', 'pages', 'cur', 't'],
};
const scenes = {};
for (const [key, [ret, ...cols]] of Object.entries(BLOCKS)) {
  const first = presents.findIndex((r) => r.ret === ret);
  if (first < 0) { console.log(`${key}: not in the run`); continue; }
  let end = first;
  while (end < presents.length && presents[end].ret === ret) end++;
  if (presents.slice(end).some((r) => r.ret === ret)) throw new Error(key + ': not one block');
  const hits = presents.slice(first, end), start = hits[0].ms;
  const s = scenes[key] = { first, start_ms: r2(start), ms: hits.map((r) => r2(r.ms - start)) };
  for (const c of cols) s[c] = hits.map(COLUMNS[c]);
  if (key === 'order3') {              // the brightness added at the order's end, 0x405fef..0x406057
    let flag = false;
    s.glow = hits.map((r) => {
      if (r.pages === r.cur) return 0;
      if (r.row >= 0x30) { flag = true; return (r.row - 0x30) << 4; }
      return flag && r.row === 0 ? 0xff : 0;
    });
  }
  if (key === 'order5') s.mapTail = true;                       // data/order5/map_tail.bin
  const last = hits.at(-1);
  console.log(`${key}: ${hits.length} presents from ${first}, ${start.toFixed(2)}..`
    + `${last.ms.toFixed(2)} ms, order ${hits[0].pages} row ${hits[0].row} .. order `
    + `${last.pages} row ${last.row}`);
}
fs.writeFileSync(DATA + 'scenes.json', JSON.stringify(scenes));

const PHASES = {
  order7: { '0x406d23': 'A', '0x4072f7': 'B', '0x4075cd': 'loop1', '0x407728': 'loop2',
    '0x407865': 'loop3', '0x407a3c': 'dispatch' },
  order8: { '0x40803e': 'rows', '0x4085de': 'end-a', '0x40866a': 'end-b', '0x408743': 'end-c' },
};
for (const [key, phase] of Object.entries(PHASES)) {
  // the run is cut a little after the last picture: a pass that never got to its present is out
  const all = passes.filter((m) => phase[m.head]);
  if (!all.length) { console.log(`${key}: not in the run`); continue; }
  if (!all.at(-1).presents) all.pop();
  const seq = all.map((m) => ({ phase: phase[m.head], row: m.row, pages: m.pages, cur: m.cur,
    t: f32(m.t), ms: r2(m.ms), presents: m.presents }));
  fs.writeFileSync(`${DATA}${key}/timeline.json`, JSON.stringify(seq));
  const n = {};
  for (const m of seq) n[m.phase] = (n[m.phase] || 0) + 1;
  console.log(`${key}: ${seq.length} passes, ${seq.reduce((a, m) => a + m.presents, 0)} presents`
    + ` from ${all[0].first}, ${seq[0].ms}..${seq.at(-1).ms} ms`, n);
}

// ---- what order 7 inherits
const bin = (f) => new Uint8Array(fs.readFileSync(DATA + f));
const words = (f) => { const b = bin(f); return new Int16Array(b.buffer, b.byteOffset, b.length >> 1); };
if (scenes.order6) {
  const { index, phase } = loopPhase(scenes.order4.t.at(-1));
  const sine = sineTable(index, phase);
  fs.writeFileSync(DATA + 'order6/sine.bin', new Uint8Array(sine.buffer));
  // 0x402439 writes 257 entries after the first byte, one more than the table holds: the last
  // one lands on the low byte of the rotozoom's column table (0x843a28)
  const spill = Math.trunc(Math.sin(256 * phase) * index) & 0xff;

  const tunnel = new Order1Scene({ page: bin('order0/page.bin'), page2: bin('order2/page.bin'),
    page7: bin('order1/page7.bin'), tex: bin('order1/tex.bin'), texmap: bin('order1/texmap.bin') });
  for (const [s, variant] of [[scenes.order1, 1], [scenes.inter2, 2]]) {
    s.row.forEach((row, k) => tunnel.skip(row, 0, s.t[k], variant));
  }
  const zooms = new Order5Scene({ source: bin('order5/source.bin'), tables: bin('order5/mcube.bin') });
  const s5 = scenes.order5, last5 = s5.row.length - 1;
  s5.row.forEach((row, k) => { if (k < last5) zooms.skip({ row, t: s5.t[k], c124: s5.c124[k] }); });
  zooms.mb.draw(new Uint8Array(64000), s5.t[last5], s5.c124[last5]);
  const s6 = scenes.order6;
  const screen = new Order6Scene({ tex: bin('order3/source.bin'), map: words('order4/bandmap.bin'), sine,
    page: bin('order6/page.bin'), strip: bin('order6/strip.bin'), ramp: bin('order6/ramp.bin'),
    glowA: bin('order6/glowA.bin'), glowB: bin('order6/glowB.bin') });
  s6.row.forEach((row, k) => screen.render({ row, pages: s6.pages[k], cur: s6.cur[k], t: s6.t[k] }));
  const { ax78, ax7c, row0, row1 } = tunnel.rot;
  fs.writeFileSync(DATA + 'order7/scratch.bin',
    tunnel.buf.subarray(SCRATCH - CARRY_ROWS * 320, SCRATCH + 64000));
  fs.writeFileSync(DATA + 'order7/carry.json', JSON.stringify({ rot: { ax78, ax7c, row0, row1 },
    band: { dl: screen.band.dl, dh: screen.band.dh }, metaball: { g74: zooms.mb.g74, g80: zooms.mb.g80 },
    angle: zooms.mb.dx2, spill, ramp: [...screen.tunnel.ramp] }));
  console.log('order 7 inherits', { ax78, ax7c, row0, row1, ...screen.band, g74: zooms.mb.g74, g80: zooms.mb.g80,
    angle: zooms.mb.dx2, spill });
}
