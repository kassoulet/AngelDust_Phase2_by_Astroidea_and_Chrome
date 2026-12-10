// Diff the order-2 chain (web/js/scenes/order02.js) against frames dumped by re/o2probe.py.
//
//   PROBE=/tmp/ad2/o2probe node tools/test-order2.mjs
//
// o2probe writes, for a run of consecutive presents of the 0x4052b2 loop,
//   pNNNNN/pre.bin   the page 0x7b2a28 just before 0x41a454 blurred it
//   pNNNNN/post.bin  the page at the present (after the blur)
//   pNNNNN/dst.bin   the presented frame (0x8764e4)
//   pNNNNN/zoom.bin  archive entry 14 (0x812a28)
// and meta.json with row/flag per present.

import fs from 'fs';
import { clear, blur, scaleBlitAdd, PAGE_LEN } from '../js/effects/zoom.js';
import { dither, watcomNoise } from '../js/effects/noise.js';
import { OvlArchive } from '../js/data/ovl.js';
import { ZOOM_ROW0, ZOOM_CALL, NOISE_MODE } from '../js/scenes/order02.js';

const PROBE = process.env.PROBE || '/tmp/ad2/o2probe';
const noise = watcomNoise();

const diff = (a, b) => {
  let n = 0, first = -1;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) { n++; if (first < 0) first = i; }
  return [n, first];
};

// the noise window offset that turns `post` into `dst` (unclamped pixels decide)
function findOffset(post, dst) {
  let best = -1, bestScore = -1;
  for (let o = 0; o < 0xfa00; o++) {
    let score = 0;
    for (let i = 0; i < 512; i++) {
      const k = (o + i) % noise.length;
      const v = post[i] + (((noise[k] << 24) >> 24) >> NOISE_MODE);
      if ((v < 0 ? 0 : v > 255 ? 255 : v) === dst[i]) score++;
    }
    if (score > bestScore) { bestScore = score; best = o; }
    if (score === 512) break;
  }
  return [best, bestScore];
}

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

// 2. dither, then the row-0 zoom
const arc = new OvlArchive(new Uint8Array(fs.readFileSync('../ad2.dat')));
const zoomSrc = arc.decode(ZOOM_CALL);
let [zoomBytes] = diff(frames[0].zoom, zoomSrc);
console.log(`archive entry ${ZOOM_CALL} vs the dumped 0x812a28 buffer: ${zoomBytes} bytes differ`);

let ditherOk = 0, ditherN = 0, zoomOk = 0, zoomN = 0;
for (const f of frames) {
  const [off, score] = findOffset(f.post, f.dst);
  if (score !== 512) { console.log(`frame ${f.meta.n}: no dither offset fits (best ${off}: ${score}/512)`); continue; }
  const out = new Uint8Array(PAGE_LEN);
  dither(f.post, noise, off, NOISE_MODE, out);
  const isZoom = f.meta.row === 0 && f.meta.flag === 1;
  if (isZoom) {
    zoomN++;
    scaleBlitAdd(f.zoom, out, 160, 100, ZOOM_ROW0);
    const [n] = diff(out, f.dst);
    if (n === 0) zoomOk++; else console.log(`frame ${f.meta.n} (row 0 zoom): ${n} bytes differ`);
  } else {
    ditherN++;
    const [n, first] = diff(out, f.dst);
    if (n === 0) ditherOk++; else console.log(`frame ${f.meta.n}: ${n} bytes differ, first ${first}`);
  }
}
console.log(`dither (0x401180): ${ditherOk}/${ditherN} frames exact`);
if (zoomN) console.log(`row-0 zoom blit (0x419a75): ${zoomOk}/${zoomN} frames exact`);
