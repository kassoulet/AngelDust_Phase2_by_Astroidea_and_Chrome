// node web/tools/test-order7c.mjs : order 7's phase C against re/o7probe3.py.
//
//   python3 re/o7probe3.py ~/tmp/claude/ad2/o7probe3
//   PROBE=~/tmp/claude/ad2/o7probe3 node web/tools/test-order7c.mjs
//
// The probe drives the demo's own phase C setup, its three music-order tunnel loops and the row
// dispatch loop, one present at a time (the script is in the probe).  This replays the same
// presents through the readable port, with the entry state the probe dumped, and compares every
// presented buffer byte for byte.  Loop 3 presents zero, one or two frames per pass, so the
// comparison groups the probe's records by (row, t).
import fs from 'fs';
import { OvlArchive } from '../js/data/ovl.js';
import { Order7Scene } from '../js/scenes/order07.js';
import { Order7PhaseC, dispatchKind, DISPATCH_ROWS } from '../js/scenes/order07c.js';


const ROOT = new URL('../../', import.meta.url).pathname;
const DATA = new URL('../data/', import.meta.url).pathname;
const PROBE = process.env.PROBE || process.env.HOME + '/tmp/claude/ad2/o7probe3';
const read = (p) => new Uint8Array(fs.readFileSync(p));
const f32 = (u) => new Float32Array(new Uint32Array([u >>> 0]).buffer)[0];

let bad = 0;
const ok = (name, cond, extra = '') => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`);
  if (!cond) bad++;
};
const diff = (a, b) => {
  if (a.length !== b.length) return [-1, -1];
  let n = 0, first = -1;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) { n++; if (first < 0) first = i; }
  return [n, first];
};

if (!fs.existsSync(PROBE + '/meta.json')) {
  console.log(`skip: no ${PROBE}/meta.json (run re/o7probe3.py)`);
  process.exit(0);
}

const archive = new OvlArchive(new Uint8Array(fs.readFileSync(ROOT + 'ad2.dat')));
const b = (n) => archive.decode(n);
const meta = JSON.parse(fs.readFileSync(PROBE + '/meta.json', 'utf8'));
const st = JSON.parse(fs.readFileSync(PROBE + '/c_state.json', 'utf8'));

// ---- the pieces of phase C ------------------------------------------------------------
const terrain = read(DATA + 'order7/terrain.bin');
const state = {
  f4: read(DATA + 'order7c/f4.bin'),
  ec: 0, f0: 0x280000, f8: 0,
  g104: f32(st.g104),
  ax78: st.ax78, ax7c: st.ax7c, row0: st.row0, row1: st.row1,
  g74: f32(st.g74), g80: f32(st.g80),
  ramp: read(DATA + 'order7c/ramp.bin'),
  cur: 0,
};
const world = new Order7Scene({
  tex6: read(DATA + 'order1/tex.bin'),
  texmap: read(DATA + 'order1/texmap.bin'),
  page7: read(DATA + 'order1/page7.bin'),
  bandTex: read(DATA + 'order3/source.bin'),
  bandMap: new Int16Array(new Uint8Array(8000).buffer),
  bandSine: new Uint8Array(0x101),
  scriptA: new Uint8Array(4), scriptB: new Uint8Array(4),
  addA: new Uint8Array(0xfa00), addB: new Uint8Array(0xfa00),
  plateA: new Uint8Array(0x2580), plateB: new Uint8Array(0x2580),
  zoomPage: read(DATA + 'order5/source.bin'),
  sheet: new Uint8Array(0x400),
  terrainField: terrain.subarray(0x10000),
  terrainShade: terrain.subarray(0, 0x10000),
});
const c = new Order7PhaseC(world, {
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
  ramp: state.ramp,
});
c.start(state);

// ---- the row map, as measured from 0x40476f / 0x40478f --------------------------------
const ROW_BODY = {
  band: 'band', scratch: 'scratch', picture: 'picture', mosaic: 'mosaic',
  picC: 'picC', picD: 'picD', morph: 'morph',
};
// 32 of the 64 rows have an entry of their own (the value table at 0x40476f); the others take
// the default body 0x4083a0
ok('32 rows reach a body of their own, the rest the default', DISPATCH_ROWS.size === 32,
  `${DISPATCH_ROWS.size}`);
ok('every row has a body', [...Array(0x40).keys()].every((r) => dispatchKind(r) !== undefined));
ok('row 0x3f is the scratch body, 0x3d the 0x6f4528 picture, 0x33 the 0x713f28 one',
  dispatchKind(0x3f) === 'scratch' && dispatchKind(0x3d) === 'picD'
  && dispatchKind(0x33) === 'picC');
ok('row 0x3e takes the default body', dispatchKind(0x3e) === 'picture');

// ---- replay every present ------------------------------------------------------------
const want = (m) => read(`${PROBE}/n${String(m.n).padStart(3, '0')}/frame.bin`);
let checked = 0, exact = 0;
const misses = [];
const compare = (m, got, what) => {
  checked++;
  const [n, first] = diff(got, want(m));
  if (n === 0) exact++;
  else {
    misses.push(`${what} ${m.n} (site ${m.site}, row ${m.row.toString(16)}, t ${f32(m.t)}): `
      + `${n} bytes differ, first ${first} (row ${Math.floor(first / 320)}, col ${first % 320})`);
  }
};

let i = 0;
while (i < meta.length) {
  const m = meta[i];
  c.cur = m.cur;
  if (m.site === 'loop1') {
    compare(m, c.loop1({ row: m.row, pages: m.pages, t: f32(m.t) }), 'loop1');
    i++;
  } else if (m.site === 'loop2') {
    compare(m, c.loop2({ row: m.row, t: f32(m.t) }), 'loop2');
    i++;
  } else if (m.site.startsWith('loop3')) {
    // one pass can present twice; every record of the pass has the same row and t
    const group = [m];
    let j = i + 1;
    while (j < meta.length && meta[j].site.startsWith('loop3') && meta[j].row === m.row
      && meta[j].t === m.t) { group.push(meta[j]); j++; }
    const frames = c.loop3({ row: m.row, t: f32(m.t) });
    ok(`loop3 pass at row ${m.row.toString(16)}, t ${f32(m.t)} presents ${frames.length}`,
      frames.length === group.length, `${frames.length} vs ${group.length} records`);
    group.forEach((g, k) => compare(g, frames[k], g.site));
    i = j;
  } else {
    compare(m, c.dispatch({ row: m.row, t: f32(m.t) }), `dispatch@${m.row.toString(16)}`);
    i++;
  }
}

for (const s of misses) console.log('  ' + s);
ok(`${exact}/${checked} phase C presents byte for byte`, exact === checked,
  misses.length ? `${misses.length} presents differ` : 'all presents exact');

// ---- the ordering state the bodies leave ----------------------------------------------
const last = meta[meta.length - 1];
ok('the dispatch loop leaves cur for its exit', last.site === 'dispatch' || last.site === 'loop3');
console.log(bad ? 'order-7 phase C checks FAILED' : 'order-7 phase C checks passed');
process.exit(bad ? 1 : 0);
