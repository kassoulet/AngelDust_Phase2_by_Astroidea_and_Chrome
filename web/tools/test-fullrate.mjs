// node web/tools/test-fullrate.mjs [ID,ID] : every present of the player against the demo's own.
//
//   FULLRATE=~/tmp/claude/ad2/fullrate70 node web/tools/test-fullrate.mjs
//
// re/fullrate.py ran the whole demo once, from boot to its end, at the frame rate the player
// shows, and kept the MD5 of the 64,000 bytes and of the display palette of every present.  Here
// js/player.js is loaded with a stub page (nodeplayer.mjs) and each of its parts draws all its
// presents; pixels, palette, count and time must be the run's.  For a present that differs and
// whose picture the run kept, the number of differing bytes is printed.
import fs from 'fs';
import crypto from 'crypto';
import { PARTS, newPort, WEB } from './nodeplayer.mjs';

const DIR = process.env.FULLRATE || process.env.HOME + '/tmp/claude/ad2/fullrate70';
const run = JSON.parse(fs.readFileSync(DIR + '/presents.json', 'utf8'));
const FIRST = {                                  // each part's first present, by return address
  order0: '0x404e78', order1: '0x405059', order2: '0x40533d', loops: '0x405938',
  order3: '0x406081', order4: '0x4064cb', order5: '0x4068c0', order6: '0x406c3f',
  order7: '0x40727f', order8: '0x408573',
};
const md5 = (b) => crypto.createHash('md5').update(b).digest('hex');
const basePal = fs.readFileSync(WEB + '/data/order0/palette.bin');
const ids = process.argv[2] ? process.argv[2].split(',') : PARTS;
let fails = 0, compared = 0;
for (const id of ids) {
  const first = run.findIndex((r) => r.ret === FIRST[id]);
  const next = PARTS[PARTS.indexOf(id) + 1];
  const end = next ? run.findIndex((r) => r.ret === FIRST[next]) : run.length;
  if (first < 0) { console.log(`skip ${id}: not in the run`); continue; }
  const p = await newPort(id);
  const n = Math.min(p.total, (end < 0 ? run.length : end) - first);
  const bad = [];
  let badPal = 0, late = 0;
  for (let k = 0; k < n; k++) {
    p.seek(k);
    const r = run[first + k], px = p.pixels.subarray(0, 64000);
    if (md5(px) !== r.md5) {
      const f = `${DIR}/p${String(first + k).padStart(5, '0')}.bin`;
      let d = '';
      if (fs.existsSync(f)) {
        const want = fs.readFileSync(f);
        d = ':' + px.reduce((a, v, i) => a + (v !== want[i]), 0) + ' bytes';
      }
      bad.push(k + d);
    }
    if (md5(p.palette || basePal) !== r.pal) badPal++;
    late = Math.max(late, Math.abs(p.startMs + p.msAt(k) - r.ms));
  }
  compared += n;
  const ok = !bad.length && !badPal && late < 0.02 && end >= 0 && p.total === end - first;
  if (!ok) fails++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${id}: ${n} presents, ${bad.length} pictures and ${badPal}`
    + ` palettes differ; port ${p.total}, run ${end < 0 ? 'cut' : end - first}; times within`
    + ` ${late.toFixed(3)} ms` + (bad.length ? `\n     ${bad.filter((s) => s.includes(':')).slice(0, 6).join(', ')} (first ${bad[0]}, last ${bad.at(-1)})` : ''));
}
console.log(fails ? `${fails} part(s) FAILED` : `all ${compared} presents are the run's`);
process.exit(fails ? 1 : 0);
