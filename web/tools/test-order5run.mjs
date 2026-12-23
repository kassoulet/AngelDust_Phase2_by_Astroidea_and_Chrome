// web/tools/test-order5run.mjs - replay the whole of order 5 (re/o5run.py's run of the demo's own
// timeline) and compare the port's frame with the demo's at every present the run dumped.
//
//   O5RUN=~/tmp/claude/ad2/o5run node web/tools/test-order5run.mjs
//
// The scene keeps buffers between presents, so the replay starts at the order's first present and
// walks every record; the run dumps every SAMPLEth present (SAMPLE=10) plus the last five.
import fs from 'fs';
import path from 'path';
import { Order5Scene } from '../js/scenes/order05.js';

const DATA = new URL('../data/', import.meta.url).pathname;
const RUN = process.env.O5RUN || process.env.HOME + '/tmp/claude/ad2/o5run';
const read = (p) => new Uint8Array(fs.readFileSync(p));
const f32 = (u) => new Float32Array(Uint32Array.of(u >>> 0).buffer)[0];

if (!fs.existsSync(path.join(RUN, 'meta.json'))) {
  console.log(`skip: no meta.json in ${RUN} (run re/o5run.py OUTDIR first)`);
  process.exit(0);
}
const meta = JSON.parse(fs.readFileSync(path.join(RUN, 'meta.json'), 'utf8'));
const sc = new Order5Scene({
  source: read(DATA + 'order5/blit.bin'), map: read(DATA + 'order5/map.bin'),
  mapTail: fs.existsSync(DATA + 'order5/map_tail.bin') ? read(DATA + 'order5/map_tail.bin') : null,
  plate: read(DATA + 'order5/plate.bin'), tables: read(DATA + 'order5/mcube.bin'),
});

let frames = 0, ok = 0, first = null;
meta.forEach((m, i) => {
  const px = sc.render({ row: m.row, t: f32(m.t), scroll: m.scroll, c124: m.c124 });
  const file = path.join(RUN, 'p' + String(m.n).padStart(5, '0') + '.bin');
  if (!fs.existsSync(file)) return;
  const want = read(file);
  let d = 0, at = -1;
  for (let j = 0; j < want.length; j++) if (px[j] !== want[j]) { d++; if (at < 0) at = j; }
  frames++;
  if (d === 0) ok++;
  else if (first === null) first = { n: m.n, i, row: m.row, d, at };
});
console.log(`order 5: ${ok}/${frames} dumped presents byte for byte`
  + (first ? ` (first miss: present ${first.n} at index ${first.i}, row ${first.row}, ${first.d} bytes, first at ${first.at})` : ''));
console.log(`records ${meta.length}, rows ${meta[0].row}..${meta[meta.length - 1].row},`
  + ` ${(meta[meta.length - 1].ms - meta[0].ms).toFixed(0)} ms of the demo's clock`);
if (first) process.exitCode = 1;
