// node web/tools/mkscenes.mjs : write what the browser-side ports of orders 1 and 2 need.
//
//   data/order1/tex.bin      archive call 6  (256x256 texture the rotozoom samples)
//   data/order1/page7.bin    archive call 7  (page 7, what the copy slides through the scratch)
//   data/order1/texmap.bin   archive call 5  (block 0x4045da turns into the column-offset table)
//   data/order2/zoom.bin     archive entry 14 (source of the zoom blit at 0x812a28)
//   data/scenes.json         per-present tracker row and noise window, measured from the harness
//
// The archives are decoded here by the ported decoder itself (web/js/data/ovl.js).  The scene
// table is measured: re/frame_oracle.py (order 1, SKIP=1) and re/o2probe.py (order 2) record for
// every presented frame the tracker row the demo used and the noise window, so a port that
// replays from the scene's first present lands on the same state.
import fs from 'fs';
import { OvlArchive } from '../js/data/ovl.js';
import { TEX_CALL, SCROLL_CALL, TEXMAP_CALL } from '../js/scenes/order01.js';
import { ZOOM_CALL } from '../js/scenes/order02.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const archive = new OvlArchive(new Uint8Array(fs.readFileSync(ROOT + 'ad2.dat')));
const put = (rel, buf) => {
  fs.mkdirSync(ROOT + 'web/data/' + rel.replace(/[^/]+$/, ''), { recursive: true });
  fs.writeFileSync(ROOT + 'web/data/' + rel, buf);
  console.log(`${rel} ${buf.length} bytes`);
};

put('order1/tex.bin', archive.decode(TEX_CALL));
put('order1/page7.bin', archive.decode(SCROLL_CALL));
put('order1/texmap.bin', archive.decode(TEXMAP_CALL));
put('order2/zoom.bin', archive.decode(ZOOM_CALL));

// ---- per-present scene tables
const scenes = {};
const o1 = process.env.O1DIR || '/tmp/ad2/frames-o1seq';
if (fs.existsSync(o1 + '/frames.json')) {
  const meta = JSON.parse(fs.readFileSync(o1 + '/frames.json', 'utf8'));
  const ms0 = meta[0].ms;
  scenes.order1 = {
    first: 2105,
    ms: meta.map((f) => +(f.ms - ms0).toFixed(1)),
    row: meta.map((f) => f.row),
    win: meta.map((f) => (f.used === undefined ? 0 : f.used)),
  };
  console.log(`scenes.order1 ${meta.length} presents, ${scenes.order1.ms.at(-1)} ms`);
}
const o2 = process.env.O2PROBE || '/tmp/ad2/o2probe';
const LOOP2_RET = '0x40533d';
if (fs.existsSync(o2 + '/meta.json')) {
  const meta = JSON.parse(fs.readFileSync(o2 + '/meta.json', 'utf8'));
  const hits = meta.filter((f) => f && f.ret === LOOP2_RET);
  // 0x404d48 zeroes the noise window at the order's start and 0x401187 adds 0x367 per pass,
  // wrapping to 0 at 0xfa00; the dumped presents start at the order's first loop pass.
  let w = 0;
  const win = hits.map(() => { const v = w; w += 0x367; if (w >= 0xfa00) w = 0; return v; });
  scenes.order2 = {
    first: hits[0].n,
    ms: hits.map((f, i) => +(i * 9.5).toFixed(1)),
    row: hits.map((f) => f.row),
    win,
  };
  console.log(`scenes.order2 ${hits.length} presents from ${hits[0].n}`);
}
put('scenes.json', Buffer.from(JSON.stringify(scenes)));
