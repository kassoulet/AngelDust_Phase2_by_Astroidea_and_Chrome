// web/tools/test-o8join.mjs - the order 7 -> order 8 hand-off against re/o8join.py.
//
//   ~/venv/bin/python3 re/o8join.py ~/tmp/claude/ad2/o8join        # the dispatch loop + 60 rows passes
//   cd web && O8JOIN=~/tmp/claude/ad2/o8join node tools/test-o8join.mjs
//
// re/o8join.py runs the demo's own phase C dispatch loop (0x407a3c) with its real tracker
// rows, lets it fall into order 8's setup (0x407ff9) and the rows loop (0x40803e), and dumps:
//
//   * dispatch_dc.bin: [0x8764dc] at every dispatch loop head (state before that pass)
//   * entry.json, entry_d8.bin, entry_dc.bin: the state at 0x407ff9
//   * meta.json: every dispatch pass and the first rows passes, and rNNN.bin/.exp/.dc/.d8
//
// The test checks
//
//   1. the palette walk model (order07c.js: dispatchBody + paletteStep/paletteWalk) against
//      every dispatch pass's [0x8764dc] and flag,
//   2. the state order 8 starts with (the probe's entry vs the model over the probe's rows,
//      and vs order7PaletteAfter over the shipped order-7 timeline),
//   3. order 8's rows loop started from that entry state against every probe pass: flag and
//      row history before the pass, the frame, the expanded display palette and the raw
//      source palette (all byte for byte),
//   4. and that the old load-state start would have shown a different palette.
import fs from 'fs';
import { dispatchBody, order7PaletteAfter } from '../js/scenes/order07c.js';
import { Order8Rows, O8_ROWS } from '../js/scenes/order08.js';

const PROBE = process.env.O8JOIN || process.env.HOME + '/tmp/claude/ad2/o8join';
const DATA = new URL('../data/', import.meta.url).pathname;
const read = (p) => new Uint8Array(fs.readFileSync(p));
const cat = (a, b) => { const o = new Uint8Array(a.length + b.length); o.set(a, 0); o.set(b, a.length); return o; };
const f32 = (u) => new Float32Array(new Uint32Array([u >>> 0]).buffer)[0];

if (!fs.existsSync(PROBE + '/meta.json')) {
  console.log(`skip: no ${PROBE}/meta.json (run re/o8join.py)`);
  process.exit(0);
}
const meta = JSON.parse(fs.readFileSync(PROBE + '/meta.json', 'utf8'));
let bad = 0;
const ok = (name, cond, extra = '') => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`);
  if (!cond) bad++;
};
const diff = (a, b) => {
  let n = 0, first = -1;
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) { n++; if (first < 0) first = i; }
  return [n + Math.abs(a.length - b.length), first];
};

// ---- 1. the dispatch loop's palette walk pass by pass ---------------------------------
// the load state: [0x8764d8] = archive entry 30 (pal_d8.bin), [0x8764dc] = zeros, flag = 0
const LOAD_D8 = read(DATA + 'order8/pal_d8.bin');
const LOAD_DC = read(DATA + 'order8/pal_dc.bin');
{
  const d8 = LOAD_D8.slice();
  const dc = LOAD_DC.slice();
  let flag = 0;
  const walk = () => {
    for (let i = 0; i < 0x300; i++) {
      if (dc[i] > d8[i]) dc[i]--;
      else if (dc[i] < d8[i]) dc[i]++;
    }
  };
  const walk5 = () => { for (let k = 0; k < 5; k++) walk(); };
  const all = read(PROBE + '/dispatch_dc.bin');
  let dcBad = 0, flagBad = 0;
  meta.dispatch.forEach((m, n) => {
    if (m.flag !== flag) flagBad++;
    const want = all.subarray(n * 0x300, (n + 1) * 0x300);
    const [d] = diff(dc, want);
    if (d) dcBad++;
    const body = dispatchBody(m.row);
    if (body === 0x407ea4 || body === 0x40819f) {
      if (flag === 1) dc.fill(0x3f);
      flag = 0;
      walk5();
    } else if (body === 0x407ed3) {
      walk5();
    } else {
      flag = 1;
    }
  });
  ok(`dispatch loop: [0x8764dc] before every pass (${meta.dispatch.length} passes)`,
    dcBad === 0, `${dcBad} passes differ`);
  ok(`dispatch loop: flag [0x87c11f] before every pass`, flagBad === 0, `${flagBad} passes differ`);
  // ---- 2. the state at order 8's setup ------------------------------------------------
  const e = meta.entry;
  const wantDc = read(PROBE + '/entry_dc.bin');
  const wantD8 = read(PROBE + '/entry_d8.bin');
  const [ddc] = diff(dc, wantDc);
  const [dd8] = diff(d8, wantD8);
  ok('order 8 setup: [0x8764dc] equals the walk\'s result', ddc === 0, `${ddc} bytes differ`);
  ok('order 8 setup: [0x8764d8] is the load state', dd8 === 0, `${dd8} bytes differ`);
  ok('order 8 setup: flag is the walk\'s result', e.flag === flag, `probe ${e.flag}, model ${flag}`);
  console.log(`  entry: flag ${e.flag}, rowhist ${e.rowhist}, dc ${[...new Set(dc)]}, `
    + `dispatch passes ${meta.dispatch.length}`);

  // the shipped order-7 timeline gives the same entry state
  const tl7 = JSON.parse(fs.readFileSync(DATA + 'order7/timeline.json', 'utf8'));
  const st = order7PaletteAfter(tl7, { palD8: LOAD_D8, palDc: LOAD_DC });
  ok('order7PaletteAfter(shipped timeline): same entry state',
    st.flag === e.flag && diff(st.palDc, wantDc)[0] === 0 && diff(st.palD8, wantD8)[0] === 0,
    `flag ${st.flag}, dc ${[...new Set(st.palDc)]}, d8 ${[...new Set(st.palD8)]}`);
}

// ---- 3. order 8's rows loop from the carried entry state -----------------------------
const base = {
  picA: read(DATA + 'order7c/picA.bin'), picB: read(DATA + 'order7c/picB.bin'),
  zoom: read(DATA + 'order2/zoom.bin'),
  textA: read(DATA + 'order8/textA.bin'), textB: read(DATA + 'order8/textB.bin'),
  textATail: read(DATA + 'order8/textA_tail.bin'),
  textBTail: read(DATA + 'order8/textB_tail.bin'),
};
const entry = {
  palD8: read(PROBE + '/entry_d8.bin'), palDc: read(PROBE + '/entry_dc.bin'),
  flag: meta.entry.flag, rowhist: meta.entry.rowhist,
};
const sc = new Order8Rows({ ...base, ...entry });
let stateBad = 0, frameBad = 0, expBad = 0, rawBad = 0;
meta.rows.forEach((m) => {
  if (sc.flag !== m.flag || sc.rowhist !== m.rowhist) {
    stateBad++;
    console.log(`  pass ${m.n}: state flag ${sc.flag}/${m.flag} rowhist ${sc.rowhist}/${m.rowhist}`);
  }
  const [fr] = sc.pass({ row: m.row, pages: m.pages, cur: m.cur, t: f32(m.t) });
  const file = `${PROBE}/r${String(m.n).padStart(3, '0')}`;
  if (fs.existsSync(file + '.bin')) {
    const [d] = diff(fr.pixels, read(file + '.bin'));
    if (d) { frameBad++; console.log(`  pass ${m.n}: ${d} frame bytes differ`); }
  }
  const [de] = diff(fr.palette, read(file + '.exp'));
  if (de) { expBad++; console.log(`  pass ${m.n}: ${de} display palette bytes differ`); }
  // the rows path expands dc for a listed row, and d8 for a row not in the table (0x4087fd)
  const listed = m.cur === m.pages || m.row <= 0x22
    ? (m.row <= 0x3f && O8_ROWS.includes(m.row)) : false;
  const [dr] = diff(fr.palRaw, read(file + (listed ? '.dc' : '.d8')));
  if (dr) { rawBad++; console.log(`  pass ${m.n}: ${dr} raw palette bytes differ`); }
});
const n = meta.rows.length;
ok(`order 8 rows from the order-7 entry state: state before every pass (${n})`,
  stateBad === 0, `${stateBad} differ`);
ok(`order 8 rows from the order-7 entry state: frames (${n})`, frameBad === 0, `${frameBad} differ`);
ok(`order 8 rows from the order-7 entry state: display palettes (${n})`,
  expBad === 0, `${expBad} differ`);
ok(`order 8 rows from the order-7 entry state: raw palettes (${n})`, rawBad === 0, `${rawBad} differ`);

// ---- 4. the load-state start the probe used to model shows another palette ------------
{
  const old = new Order8Rows({
    ...base,
    palD8: LOAD_D8, palDc: LOAD_DC,
  });
  let palPasses = 0, framePasses = 0;
  for (const m of meta.rows) {
    const [fr] = old.pass({ row: m.row, pages: m.pages, cur: m.cur, t: f32(m.t) });
    const file = `${PROBE}/r${String(m.n).padStart(3, '0')}`;
    if (diff(fr.palette, read(file + '.exp'))[0]) palPasses++;
    if (diff(fr.pixels, read(file + '.bin'))[0]) framePasses++;
  }
  console.log(`  the load-state start differs from the carried run on ${palPasses}/${n} display`
    + ` palettes and ${framePasses}/${n} frames`);
  ok('the carry only changes the palette (load start, no frame differs)', framePasses === 0);
}

console.log(bad ? 'order 7 -> 8 join checks FAILED' : 'order 7 -> 8 join checks passed');
process.exit(bad ? 1 : 0);
