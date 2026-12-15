// node web/tools/test-fullrun.mjs : replay the tunnel and blur/zoom passages against the
// frames re/fullrun.py dumped from one continuous run of the whole demo.
//
//   FULLRUN=/tmp/ad2/fullrun node web/tools/test-fullrun.mjs
//
// The tables come from web/data/scenes.json (written by web/tools/mkfullrun.mjs), and the
// scenes are built from the archive entries exactly as the player builds them:
//
//   tunnel   loop 1 (order1, variant 1) then loop 2 (inter2, variant 2): one Order1Scene, so the
//            rotozoom scan knobs, the scratch frame and the scroll value 0x86510c carry over
//   blurzoom loop 3 (order2, variant 3) then loop 4 (inter4, variant 4): one Order2Scene, so the
//            page at 0x7b2a28 (archive entry 11) keeps dissolving across the seam
//
// For every present of the two passages the run's level is compared with the scene's, and
// every frame the run dumped for those presents must be byte for byte the same.
import fs from 'fs';
import { OvlArchive } from '../js/data/ovl.js';
import { Order1Scene, T_FROZEN } from '../js/scenes/order01.js';
import { Order2Scene } from '../js/scenes/order02.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const DIR = process.env.FULLRUN || '/tmp/ad2/fullrun';
if (!fs.existsSync(DIR + '/meta.json')) {
  console.log(`no fullrun dump at ${DIR} (run re/fullrun.py ${DIR}) - skipped`);
  process.exit(0);
}
const meta = JSON.parse(fs.readFileSync(DIR + '/meta.json', 'utf8'));
const scenes = JSON.parse(fs.readFileSync(ROOT + 'web/data/scenes.json', 'utf8'));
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
  const a = scenes.order1, c = scenes.inter2;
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
  const a = scenes.order2, c = scenes.inter4;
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
console.log(bad ? `fullrun checks FAILED (${bad})` : 'fullrun checks passed');
process.exit(bad ? 1 : 0);
