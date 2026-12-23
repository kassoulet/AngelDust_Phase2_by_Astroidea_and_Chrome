// node web/tools/test-o8gen.mjs : order 8's ending picture, stage by stage, against
// re/o8gen.py's direct calls.
//
//   python3 re/o8gen.py ~/tmp/claude/ad2/o8gen
//   O8GEN=~/tmp/claude/ad2/o8gen node web/tools/test-o8gen.mjs
//
// o8gen boots the demo to its load state, then calls 0x4032c8 with controlled angles, timer and
// two patterned texture tables, dumping the matrix and vectors (vec.bin), the 26x41 grid
// (grid.bin) and the frame the renderer painted (frame.bin).
import fs from 'fs';
import path from 'path';
import {
  drawMesh, applyMatrix, gridFromState, GRID_COLS, GRID_ROWS, GRID_LEN,
} from '../js/scenes/ending08.js';

const PROBE = process.env.O8GEN || process.env.HOME + '/tmp/claude/ad2/o8gen';
const read = (p) => new Uint8Array(fs.readFileSync(p));
let bad = 0;
const ok = (name, cond, extra = '') => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`);
  if (!cond) bad++;
};

if (!fs.existsSync(PROBE + '/meta.json')) {
  console.log(`skip: no ${PROBE}/meta.json (run re/o8gen.py)`);
  process.exit(0);
}
const meta = JSON.parse(fs.readFileSync(PROBE + '/meta.json', 'utf8'));

// ---- the renderer on the demo's own grids: is drawMesh a byte-exact 0x426024? --------------
let frames = 0, frameOk = 0;
for (const m of meta) {
  const dir = path.join(PROBE, String(m.k));
  const gridRaw = read(path.join(dir, 'grid.bin'));
  const want = read(path.join(dir, 'frame.bin'));
  const tabA = read(path.join(dir, 'tabA.bin'));
  const tabB = read(path.join(dir, 'tabB.bin'));
  const grid = new Int32Array(gridRaw.buffer, gridRaw.byteOffset, gridRaw.length >> 2);
  const got = new Uint8Array(64000);
  drawMesh(grid, got, tabA, tabB);
  let d = 0, first = -1;
  for (let i = 0; i < 64000; i++) if (got[i] !== want[i]) { d++; if (first < 0) first = i; }
  frames++;
  if (d === 0) frameOk++; else console.log(`  case ${m.k} (t ${m.t}): ${d} bytes differ, first ${first} (row ${Math.floor(first / 320)}, col ${first % 320})`);
}
ok(`the renderer on the demo's grids: ${frameOk}/${frames} frames byte for byte`,
  frameOk === frames && frames > 0);

// ---- the generator: matrix, rotated vectors, steps, grid -----------------------------------
// the y centre [0x47bd80] is left by the *previous* call's tail (t * 2600), so the cases chain:
// the probe sets the angles before each call but never resets the centre
let centre = 0;
let gridOk = 0, matOk = 0, worstMat = 0;
for (const m of meta) {
  const dir = path.join(PROBE, String(m.k));
  const matRaw = read(path.join(dir, 'vec.bin'));
  // the matrix 0x47bcf0 is at offset 0x70 of vec.bin (which starts at 0x47bc80)
  const vec = new Float64Array(matRaw.buffer, matRaw.byteOffset + 0x70, 9);
  const wantGridRaw = read(path.join(dir, 'grid.bin'));
  const res = gridFromState({ angles: m.angles, t: m.t, centre });
  centre = Math.fround(m.t) * 2600.0;
  // the demo sums the matrix in x87 extended precision, the port in double: entries can differ
  // by an ulp or two (the grid does not, the truncation absorbs it)
  let md = 0, worst = 0;
  for (let i = 0; i < 9; i++) {
    const d = Math.abs(res.matrix[i] - vec[i]);
    if (d > 1e-15) md++;
    worst = Math.max(worst, d);
  }
  if (md === 0) matOk++;
  else console.log(`  case ${m.k}: ${md} matrix entries differ by more than 1e-15 (worst ${worst.toExponential(2)})`);
  worstMat = Math.max(worstMat, worst);
  const dv = new DataView(wantGridRaw.buffer, wantGridRaw.byteOffset, wantGridRaw.length);
  let gd = 0, first = -1;
  for (let i = 0; i < 1066; i++) {
    for (let c = 0; c < 3; c++) {
      if (res.grid[i * 3 + c] !== dv.getInt32(i * 12 + c * 4, true)) {
        gd++;
        if (first < 0) first = i * 3 + c;
      }
    }
  }
  if (gd === 0) gridOk++;
  else console.log(`  case ${m.k}: grid differs at ${gd} of 3198 values, first index ${first}`);
}
// NOT asserted yet: the generator is still being matched.  The renderer above is exact, so a
// grid that matches would make the whole picture exact; until then these are diagnostics.
ok(`the matrix from the three angles: ${matOk}/${meta.length} cases within 1e-15 (worst ${worstMat.toExponential(2)})`,
  matOk === meta.length);
ok(`the grid, all 1,066 vertices x {x, y, level}: ${gridOk}/${meta.length} cases`,
  gridOk === meta.length);
void applyMatrix; void GRID_COLS; void GRID_ROWS; void GRID_LEN;
console.log(bad ? 'ending checks FAILED' : 'ending checks passed');
process.exit(bad ? 1 : 0);
