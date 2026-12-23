// Diff the order-2 chain (web/js/scenes/order02.js) against frames dumped by re/o2probe.py.
//
//   PROBE=~/tmp/claude/ad2/o2probe node tools/test-order2.mjs
//
// o2probe writes, for a run of consecutive presents of the 0x4052b2 loop,
//   pNNNNN/pre.bin   the page 0x7b2a28 just before 0x41a454 blurred it
//   pNNNNN/post.bin  the page at the present (after the blur)
//   pNNNNN/dst.bin   the presented frame (0x8764e4)
//   pNNNNN/zoom.bin  the first 64,000 bytes of archive entry 14 (0x812a28)
//   window.bin       [0x87646c] at the first dumped present
// and meta.json with row/flag per present.

import fs from 'fs';
import { clear, blur, scaleBlitAdd, PAGE_LEN } from '../js/effects/zoom.js';
import { dither, watcomNoise, NOISE_STEP, NOISE_WRAP } from '../js/effects/noise.js';
import { OvlArchive } from '../js/data/ovl.js';
import { ZOOM_ROW0, ZOOM_CALL, NOISE_MODE, zoomForRow } from '../js/scenes/order02.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const PROBE = process.env.PROBE || process.env.HOME + '/tmp/claude/ad2/o2probe';
const noise = watcomNoise();

const diff = (a, b) => {
  let n = 0, first = -1;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) { n++; if (first < 0) first = i; }
  return [n, first];
};


const meta = JSON.parse(fs.readFileSync(`${PROBE}/meta.json`, 'utf8'));
const frames = [];
for (const m of meta) {
  const d = `${PROBE}/p${String(m.n).padStart(5, '0')}`;
  if (fs.existsSync(`${d}/dst.bin`)) {
    frames.push({
      meta: m,
      pre: new Uint8Array(fs.readFileSync(`${d}/pre.bin`)),
      post: new Uint8Array(fs.readFileSync(`${d}/post.bin`)),
      dst: new Uint8Array(fs.readFileSync(`${d}/dst.bin`)),
      zoom: new Uint8Array(fs.readFileSync(`${d}/zoom.bin`)),
    });
  }
}
console.log(`order-2 frames dumped: ${frames.length}`);
if (!frames.length) { console.log('no frames yet (o2probe still running?)'); process.exit(0); }

// 1. the blur, in place, with zero halo bytes outside the page
let blurOk = 0;
for (const f of frames) {
  const a = Uint8Array.from(f.pre);
  blur(a);
  const [n, first] = diff(a, f.post);
  if (n === 0) blurOk++;
  else console.log(`blur at ${f.meta.n}: ${n} bytes differ, first ${first}`);
}
console.log(`blur (0x41a454): ${blurOk}/${frames.length} frames exact`);

// 2. dither, then the zoom
//
// The source of the blit is 256 bytes per row and the blit walks up to 256 rows, i.e. 65,536
// bytes; the probe only dumps the first 64,000, so the archive entry itself is used here (and
// the dump is checked as its prefix).
const arc = new OvlArchive(new Uint8Array(fs.readFileSync(ROOT + 'ad2.dat')));
const zoomSrc = arc.decode(ZOOM_CALL);
let [zoomBytes] = diff(frames[0].zoom, zoomSrc.slice(0, 64000));
console.log(`archive entry ${ZOOM_CALL} (${zoomSrc.length} bytes) vs the dumped 0x812a28 prefix: ${zoomBytes} bytes differ`);

// The window: [0x87646c] is advanced by 0x401187 *inside* the pass, so the dumped value at the
// first present is one step past the window that frame used.  window.bin is the measurement, so
// the chain starts there instead of assuming the order began at the first dumped present.
const w0 = fs.readFileSync(`${PROBE}/window.bin`);
const usedAtDump = ((w0[0] | (w0[1] << 8) | (w0[2] << 16) | (w0[3] << 24)) >>> 0);
const base = (usedAtDump - NOISE_STEP + NOISE_WRAP) % NOISE_WRAP;
console.log(`window at the first dumped present: 0x${base.toString(16)}`);
let ok = 0;
for (let k = 0; k < frames.length; k++) {
  const f = frames[k];
  const out = new Uint8Array(PAGE_LEN);
  const win = (base + k * NOISE_STEP) % NOISE_WRAP;
  dither(f.post, noise, win, NOISE_MODE, out);
  scaleBlitAdd(zoomSrc, out, 160, 100, zoomForRow(f.meta.row, f.meta.flag === 1));
  const [n, first] = diff(out, f.dst);
  if (n === 0) ok++;
  else console.log(`frame ${f.meta.n} (row ${f.meta.row}, flag ${f.meta.flag}, window 0x${win.toString(16)}): ${n} bytes differ, first ${first}`);
}
console.log(`dither + zoom (0x401180 + 0x419a75): ${ok}/${frames.length} frames exact`);
process.exit(ok === frames.length && blurOk === frames.length ? 0 : 1);
