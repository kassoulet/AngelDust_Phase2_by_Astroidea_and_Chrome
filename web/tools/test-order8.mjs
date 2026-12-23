// web/tools/test-order8.mjs - order 8's row/credits phase against re/o8probe.py's dumps.
//
// usage: O8=~/tmp/claude/ad2/o8probe node tools/test-order8.mjs
//
// The probe (re/o8probe.py) runs the demo's own order 8 from 0x407ff9 and records every loop
// pass (row, pages, cur, t, the flag 0x87c11f and the row history 0x876524) plus a sample of
// presents: the frame bytes (p<pass>-0.bin) and the two palettes at the present
// (p<pass>-0.pal = [0x8764d8] 0x300 bytes then [0x8764dc] 0x300 bytes).
//
// This replays every pass through web/js/scenes/order08.js and compares the frame, the
// displayed palette and the two palette globals.  Only the passes the probe sampled have
// frames; every pass is compared for the flag/row history.

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Order8Rows } from '../js/scenes/order08.js';
import { Order8Ending } from '../js/scenes/ending08.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(here, '..', 'data');
const PROBE = process.env.O8 || process.env.HOME + '/tmp/claude/ad2/o8probe';
const read = (p) => new Uint8Array(fs.readFileSync(p));
const concat = (a, b) => { const o = new Uint8Array(a.length + b.length); o.set(a, 0); o.set(b, a.length); return o; };
const f32 = (u) => new Float32Array(Uint32Array.of(u).buffer)[0];

if (!fs.existsSync(path.join(PROBE, 'meta.json'))) {
  console.error(`missing ${PROBE}/meta.json (run re/o8probe.py first)`);
  process.exit(1);
}
const all = JSON.parse(fs.readFileSync(path.join(PROBE, 'meta.json'), 'utf8'));
// only the row phase is ported: the ending loops (end-a / end-b / end-c) are measured by the
// probe but not ported yet
const meta = all.filter((m) => m.phase === 'rows');
const rest = all.filter((m) => m.phase !== 'rows');

const sc = new Order8Rows({
  picA: read(path.join(DATA, 'order7c/picA.bin')),
  picB: read(path.join(DATA, 'order7c/picB.bin')),
  zoom: read(path.join(DATA, 'order2/zoom.bin')),
  textA: read(path.join(DATA, 'order8/textA.bin')),
  textB: read(path.join(DATA, 'order8/textB.bin')),
  // the 1,536 bytes each text page's blit reads past its end (flat memory in the original)
  textATail: read(path.join(DATA, 'order8/textA_tail.bin')),
  textBTail: read(path.join(DATA, 'order8/textB_tail.bin')),
  palD8: read(path.join(DATA, 'order8/pal_d8.bin')),
  palDc: read(path.join(DATA, 'order8/pal_dc.bin')),
});

let bad = 0;
const fail = (msg) => { if (bad++ < 20) console.log('FAIL ' + msg); };

let frames = 0, frameBad = 0, pals = 0, palBad = 0, stateBad = 0;
const rowsPath = (m) => m.cur === m.pages || m.row <= 0x22;

for (const m of meta) {
  // the probe records the pass at the loop head, i.e. the flag/row history *before* this
  // pass's dispatcher runs
  if (sc.flag !== m.c11f) { stateBad++; fail(`pass ${m.n}: flag ${sc.flag} vs ${m.c11f}`); }
  if (sc.rowhist !== m.rowhist) { stateBad++; fail(`pass ${m.n}: rowhist ${sc.rowhist} vs ${m.rowhist}`); }
  const out = sc.pass({ row: m.row, pages: m.pages, cur: m.cur, t: f32(m.t) });
  const [fr] = out;
  const file = m.presents.length ? path.join(PROBE, m.presents[0].file) : null;
  if (file && fs.existsSync(file)) {
    const want = read(file);
    let d = 0;
    for (let i = 0; i < want.length; i++) if (fr.pixels[i] !== want[i]) d++;
    frames++;
    if (d) { frameBad++; fail(`pass ${m.n} (${m.phase} row ${m.row}): ${d} frame bytes differ`); }
    const palFile = file.replace(/\.bin$/, '.pal');
    if (fs.existsSync(palFile)) {
      const pp = read(palFile);
      const want2 = rowsPath(m) ? pp.subarray(0x300) : pp.subarray(0, 0x300);
      let pd = 0;
      for (let i = 0; i < 0x300; i++) if (fr.palRaw[i] !== want2[i]) pd++;
      pals++;
      if (pd) { palBad++; fail(`pass ${m.n}: ${pd} palette bytes differ`); }
    }
  }
}

// ---- the ending loops: end-a / end-b draw the mesh, end-c only moves the two credit pages ---
const end = new Order8Ending({
  tableA: read(path.join(DATA, 'order8/meshA.bin')),
  tableB: read(path.join(DATA, 'order8/meshB.bin')),
  textA: concat(read(path.join(DATA, 'order8/textA.bin')), read(path.join(DATA, 'order8/textA_tail.bin'))),
  textB: concat(read(path.join(DATA, 'order8/textB.bin')), read(path.join(DATA, 'order8/textB_tail.bin'))),
});
let eMesh = 0, eMeshOk = 0, eFrames = 0, eFramesOk = 0;
let prevPhase = 'rows';
for (const m of rest) {
  if (m.phase === 'end-b' && prevPhase !== 'end-b') end.startB();   // 0x40865e
  prevPhase = m.phase;
  const t = f32(m.t);
  const out = (m.phase === 'end-a' ? end.passA(t)
    : m.phase === 'end-b' ? end.passB(m.row, t)
      : end.passC(m.row, t)).pixels;
  const meshFile = path.join(PROBE, `m${String(m.n).padStart(5, '0')}.bin`);
  if (m.phase !== 'end-c' && fs.existsSync(meshFile)) {
    const want = new Int32Array(read(meshFile).buffer.slice(0));
    let d = 0, first = -1;
    for (let i = 0; i < want.length; i++) if (end.grid[i] !== want[i]) { d++; if (first < 0) first = i; }
    eMesh++;
    if (d === 0) eMeshOk++;
    else if (eMeshOk + 1 === eMesh) console.log(`  pass ${m.n} (${m.phase}): ${d}/${want.length} mesh values differ, first ${first}`);
  }
  for (const pr of m.presents) {
    const file = path.join(PROBE, pr.file);
    if (!fs.existsSync(file)) continue;
    const want = read(file);
    let d = 0, first = -1;
    for (let i = 0; i < want.length; i++) if (out[i] !== want[i]) { d++; if (first < 0) first = i; }
    eFrames++;
    if (d === 0) eFramesOk++;
    else if (eFramesOk + 1 === eFrames) console.log(`  pass ${m.n} (${m.phase}, row ${m.row}): ${d} frame bytes differ, first ${first}`);
  }
}

console.log(`passes ${meta.length} rows + ${rest.length} ending`);
if (eMesh) console.log(`ending mesh: ${eMeshOk}/${eMesh} passes byte for byte`);
console.log(`ending frames: ${eFramesOk}/${eFrames} presents byte for byte`);
if (eMesh && eMeshOk !== eMesh) bad++;
if (eFramesOk !== eFrames) bad++;
console.log(`frames ${frames - frameBad}/${frames}, palettes ${pals - palBad}/${pals}, `
  + `state ${meta.length - stateBad}/${meta.length}`);
if (bad) { console.log(`order 8 rows: ${bad} differences`); process.exit(1); }
console.log('order 8 rows checks passed');
