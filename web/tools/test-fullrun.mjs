// node web/tools/test-fullrun.mjs : replay the tunnel and blur/zoom passages against the
// frames re/fullrun.py dumped from one continuous run of the whole demo.
//
//   FULLRUN=~/tmp/claude/ad2/fullrun node web/tools/test-fullrun.mjs
//
// That run is the emulator's own timing (two presents per 19 ms, 105.3 a second), not the rate the
// player shows: test-fullrate.mjs checks the player.  This one checks that the scenes also follow
// the demo at another frame rate.  Row, window, t and order counters come from the run's own
// record, the frames are compared; the scenes are built from the archive entries exactly as the player builds them:
//
//   tunnel   loop 1 (order1, variant 1) then loop 2 (inter2, variant 2): one Order1Scene, so the
//            rotozoom scan knobs, the scratch frame and the scroll value 0x86510c carry over
//   blurzoom loop 3 (order2, variant 3) then loop 4 (inter4, variant 4): one Order2Scene, so the
//            page at 0x7b2a28 (archive entry 11) keeps dissolving across the seam
//   loops    loop 5 (inter5, 0x405577) then loop 6 (inter6, 0x40599c): the two 3D-mesh loops,
//            Loop5Scene then Loop6Scene, carrying the warp scroll byte and the fade level
//            across the seam
//
// For every present of the passages the run's level is compared with the scene's, and every
// frame the run dumped for those presents must be byte for byte the same.
import fs from 'fs';
import { OvlArchive } from '../js/data/ovl.js';
import { Order1Scene, T_FROZEN } from '../js/scenes/order01.js';
import { Order2Scene } from '../js/scenes/order02.js';
import { Loop5Scene } from '../js/scenes/loop05.js';
import { Loop6Scene } from '../js/scenes/loop06.js';
import { buildSinTable, buildTimeTable } from '../js/effects/mesh.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const DIR = process.env.FULLRUN || process.env.HOME + '/tmp/claude/ad2/fullrun';
if (!fs.existsSync(DIR + '/meta.json')) {
  console.log(`no fullrun dump at ${DIR} (run re/fullrun.py ${DIR}) - skipped`);
  process.exit(0);
}
const meta = JSON.parse(fs.readFileSync(DIR + '/meta.json', 'utf8'));
const table = (ret) => {
  const hits = meta.filter((r) => r.ret === ret), col = (c) => hits.map((r) => r[c]);
  return hits.length ? { first: hits[0].n, row: col('row'), win: col('used'), t: col('t'),
    pages: col('pages'), cur: col('cur') } : null;
};
const arc = new OvlArchive(new Uint8Array(fs.readFileSync(ROOT + 'ad2.dat')));
const b = (n) => arc.decode(n);
let bad = 0;
const ok = (name, cond, extra = '') => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`);
  if (!cond) bad++;
};
const dif = (a, c) => {
  let n = 0, first = -1;
  for (let i = 0; i < a.length; i++) if (a[i] !== c[i]) { n++; if (first < 0) first = i; }
  return [n, first];
};

// every block of the run, for the record (the ones not ported yet show up here too)
{
  const seen = [];
  let prev = null;
  for (const r of meta) if (r.ret !== prev) { seen.push([r.ret, r.n]); prev = r.ret; }
  console.log('present-site blocks in the run: '
    + seen.map(([ret, n]) => `${ret}@${n}`).join(' '));
}

// ---- the tunnel: order1 + inter2
{
  const a = table('0x405059'), c = table('0x40523c');
  const hits = meta.filter((r) => r.ret === '0x405059' || r.ret === '0x40523c');
  ok('tunnel tables cover the run', a && c
    && a.first === hits[0].n && c.first === meta.find((r) => r.ret === '0x40523c').n
    && a.row.length + c.row.length === hits.length,
    `${a ? a.row.length : 0} + ${c ? c.row.length : 0} presents, run has ${hits.length}`);
  if (a && c) {
    const sc = new Order1Scene({
      page: b(10), page2: b(11), page7: b(7), tex: b(6), texmap: b(5),
    });
    const split = a.row.length;
    let lvl = 0, frames = 0, frameBad = 0, firstBad = '';
    for (let i = 0; i < hits.length; i++) {
      const r = hits[i];
      const tbl = i < split ? a : c;
      const k = i < split ? i : i - split;
      const t = tbl.t ? tbl.t[k] : T_FROZEN;
      const { pixels, level } = sc.render(tbl.row[k], tbl.win[k], t, i < split ? 1 : 2);
      if (level !== r.level) lvl++;
      if (r.file) {
        frames++;
        const want = new Uint8Array(fs.readFileSync(`${DIR}/${r.file}`));
        const [n, f] = dif(pixels, want);
        if (n) { frameBad++; if (!firstBad) firstBad = `n ${r.n}: ${n} bytes, first ${f}`; }
      }
    }
    ok(`tunnel: level matches the run on every present`, lvl === 0, `${hits.length} presents, ${lvl} differ`);
    ok(`tunnel: dumped frames byte for byte (loop 1 ${a.row.length} + loop 2 ${c.row.length})`,
      frameBad === 0, `${frames - frameBad}/${frames} exact${firstBad ? ', first ' + firstBad : ''}`);
  }
}

// ---- the blur/zoom: order2 + inter4
{
  const a = table('0x40533d'), c = table('0x4054ca');
  const hits = meta.filter((r) => r.ret === '0x40533d' || r.ret === '0x4054ca');
  const hit4 = meta.find((r) => r.ret === '0x4054ca');
  ok('blur/zoom tables cover the run', a && (c || !hit4)
    && a.first === meta.find((r) => r.ret === '0x40533d').n
    && (!c || (c.first === hit4.n && a.row.length + c.row.length === hits.length)),
    `${a ? a.row.length : 0} + ${c ? c.row.length : 0} presents, run has ${hits.length}`);
  if (a && (c || !hit4)) {
    const sc = new Order2Scene({ page: b(11), zoomSrc: arc.decode(14) });
    const split = a.row.length;
    let frames = 0, frameBad = 0, firstBad = '';
    for (let i = 0; i < hits.length; i++) {
      const r = hits[i];
      const tbl = i < split ? a : c;
      const k = i < split ? i : i - split;
      const pixels = sc.frame(tbl.row[k], null, tbl.win[k], i < split ? 3 : 4);
      if (r.file) {
        frames++;
        const want = new Uint8Array(fs.readFileSync(`${DIR}/${r.file}`));
        const [n, f] = dif(pixels, want);
        if (n) { frameBad++; if (!firstBad) firstBad = `n ${r.n}: ${n} bytes, first ${f}`; }
      }
    }
    ok('blur/zoom: dumped frames byte for byte (loop 3 + loop 4)',
      frameBad === 0, `${frames - frameBad}/${frames} exact${firstBad ? ', first ' + firstBad : ''}`);
  }
}
// ---- loops 5 + 6: the two 3D-mesh loops (inter5 + inter6)
{
  const a = table('0x405938'), c = table('0x405ce0');
  const hit5 = meta.find((r) => r.ret === '0x405938');
  const hit6 = meta.find((r) => r.ret === '0x405ce0');
  const hits5 = meta.filter((r) => r.ret === '0x405938');
  const hits6 = meta.filter((r) => r.ret === '0x405ce0');
  const hits = hits5.concat(hits6);
  ok('loops 5-6 tables cover the run', a && c
    && a.first === hit5.n && c.first === hit6.n
    && a.row.length === hits5.length && c.row.length === hits6.length,
    `${a ? a.row.length : 0} + ${c ? c.row.length : 0} presents, run has ${hits.length}`);
  if (a && c) {
    const meshFrom = (path) => {
      const b = new Uint8Array(fs.readFileSync(ROOT + path));
      const dv = new DataView(b.buffer, b.byteOffset);
      const nv = dv.getUint32(0, true);
      const verts = new Int32Array(nv * 3);
      for (let i = 0; i < nv * 3; i++) verts[i] = dv.getInt32(4 + 4 * i, true);
      const off = 4 + 12 * nv;
      const nf = dv.getUint32(off, true);
      const faces = new Int32Array(nf * 3);
      for (let i = 0; i < nf * 3; i++) faces[i] = dv.getInt32(off + 4 + 4 * i, true);
      return { verts, faces };
    };
    // shipped page bins equal the archive entries the demo decodes; the meshes equal DGROUP
    const pageChecks = [[8, 'order5/page8.bin'], [12, 'order5/flag.bin'],
      [13, 'order6/flag.bin'], [3, 'order6/page3.bin'], [9, 'order6/page9.bin']];
    let pageBad = 0;
    for (const [entry, rel] of pageChecks) {
      const want = b(entry), got = new Uint8Array(fs.readFileSync(ROOT + 'web/data/' + rel));
      const [n] = dif(got, want);
      if (got.length !== want.length || n) pageBad++;
    }
    ok('loops 5-6 page assets equal archive entries 3, 8, 9, 12, 13', pageBad === 0,
      `${pageChecks.length} files, ${pageBad} differ`);
    const exe = new Uint8Array(fs.readFileSync(ROOT + 'ad2.exe'));
    const dg = (addr, len) => exe.subarray(0x13a00 + addr - 0x415000, 0x13a00 + addr - 0x415000 + len);
    let meshBad = 0;
    for (const [rel, va, count] of [['order5/mesh.bin', 0x41c18a, 361], ['order6/mesh.bin', 0x41fcba, 468]]) {
      const want = Buffer.concat([Buffer.from(dg(va, 4)), Buffer.from(dg(va + 4, count * 12)),
        Buffer.from(dg(va + 4 + count * 12, 4)), Buffer.from(dg(va + 8 + count * 12, (rel.includes('5') ? 604 : 932) * 12))]);
      const got = new Uint8Array(fs.readFileSync(ROOT + 'web/data/' + rel));
      const [n] = dif(got, new Uint8Array(want));
      if (got.length !== want.length || n) meshBad++;
    }
    ok('loops 5-6 meshes equal their DGROUP tables', meshBad === 0, `2 files, ${meshBad} differ`);
    // the two 640x400 word maps are built by the demo at runtime (re/mkorder3data.py)
    const u16 = (rel) => {
      const u = new Uint8Array(fs.readFileSync(ROOT + 'web/data/' + rel));
      return new Uint16Array(u.buffer, u.byteOffset, u.length >> 1);
    };
    const m1 = u16('order3/warp1.bin'), m2 = u16('order3/warp2.bin');
    const sc5 = new Loop5Scene({
      page: b(2), zoomSrc: b(4), fadePage: b(8), flagPage: b(12), map1: m1, map2: m2,
      mesh: meshFrom('web/data/order5/mesh.bin'), sinTable: buildSinTable(),
    });
    const sc6 = new Loop6Scene({
      page: b(3), fadePage: b(9), flagPage: b(13), map1: m1, map2: m2,
      mesh: meshFrom('web/data/order6/mesh.bin'), sinTable: buildSinTable(),
      timeTable: buildTimeTable(),
    });
    // the run's meta `flag` field is [0x87650c], not the mesh loops' 0x8764fc, so only the level
    // is compared per present; the flag is checked by the frames it crossfades
    let lvl = 0, frames = 0, frameBad = 0, firstBad = '';
    let seam = false;
    const split = a.row.length;
    for (let i = 0; i < hits.length; i++) {
      const r = hits[i];
      const tbl = i < split ? a : c;
      const k = i < split ? i : i - split;
      let out;
      if (i < split) out = sc5.render(tbl.row[k], tbl.pages[k], tbl.cur[k], tbl.t[k]);
      else {
        if (!seam) { sc6.scroll = sc5.scroll; sc6.level = sc5.level; seam = true; }
        out = sc6.render(tbl.row[k], tbl.pages[k], tbl.cur[k], tbl.t[k]);
      }
      if (out.level !== r.level) lvl++;
      if (r.file) {
        frames++;
        const want = new Uint8Array(fs.readFileSync(`${DIR}/${r.file}`));
        const [n, f] = dif(out.pixels, want);
        if (n) { frameBad++; if (!firstBad) firstBad = `n ${r.n}: ${n} bytes, first ${f}`; }
      }
    }
    ok('loops 5-6: level matches the run on every present', lvl === 0, `${hits.length} presents, ${lvl} differ`);
    ok('loops 5-6: dumped frames byte for byte (loop 5 + loop 6)', frameBad === 0,
      `${frames - frameBad}/${frames} exact${firstBad ? ', first ' + firstBad : ''}`);
  }
}
console.log(bad ? `fullrun checks FAILED (${bad})` : 'fullrun checks passed');
process.exit(bad ? 1 : 0);
