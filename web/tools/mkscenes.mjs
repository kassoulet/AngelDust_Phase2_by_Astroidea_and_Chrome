// node web/tools/mkscenes.mjs : write what the browser-side ports of orders 1 and 2 need.
//
//   data/order1/tex.bin      archive call 6  (256x256 texture the rotozoom samples)
//   data/order1/page7.bin    archive call 7  (page 7, what the copy slides through the scratch)
//   data/order1/texmap.bin   archive call 5  (block 0x4045da turns into the column-offset table)
//   data/order2/zoom.bin     archive entry 14 (source of the zoom blit at 0x812a28)
//   data/order2/page.bin     archive entry 11 (the page at 0x7b2a28 that loops 2-4 dither and
//                            order 2 / loop 4 blur in place)
//   data/order3/source.bin   archive entry 2 (the sprite/mosaic order's warp source, 0x7d2a28)
//   data/order4/source15.bin archive entry 15 (order 4's first crossfade source, 0x822a28)
//   data/order4/source16.bin archive entry 16 (order 4's second crossfade source, 0x802a28)
//   data/order5/source.bin   archive entry 4  (order 5's zoom-blit source, 0x7f2a28)
//   data/order5/mcube.bin    the metaball's tables: 0x415fb8 edge (512 bytes) + 0x4161b8
//                            triangle (256 x 16 bytes)
//   data/order6/page.bin     [0x8764f4] at order 6's first present, the tunnel's page (re/o6run.py)
//   data/order7/sprite.bin   the 32x32 sprite sheet at 0x425b39 (1,024 bytes of program data)
//
// Order 3's other three assets (strip.bin, warp1.bin, warp2.bin) come from the Python side:
// `python3 re/mkorder3data.py ~/tmp/claude/ad2/o3probe5`.
// The per-present tables (data/scenes.json, order7 and order8/timeline.json) are written by
// web/tools/mkrate.mjs.  The archives are decoded here by the ported decoder (web/js/data/ovl.js).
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
put('order2/page.bin', archive.decode(11));   // the page 0x7b2a28 loops 2-4 dither and blur
put('order3/source.bin', archive.decode(2));
put('order4/source15.bin', archive.decode(15));
put('order4/source16.bin', archive.decode(16));
put('order5/source.bin', archive.decode(4));

// order 5's metaball tables are program data in the exe's DGROUP (0x415000 at file offset 0x13a00)
const exe = new Uint8Array(fs.readFileSync(ROOT + 'ad2.exe'));
const dgroup = (addr, len) => exe.subarray(0x13a00 + addr - 0x415000, 0x13a00 + addr - 0x415000 + len);
put('order5/mcube.bin', Buffer.concat([Buffer.from(dgroup(0x415fb8, 512)),
  Buffer.from(dgroup(0x4161b8, 256 * 16))]));

// order 6: the strip copy at 0x425776 reads archive entry 18, which the demo decodes twice in a
// row (to 0x6ca010 and 0x6d1d10); the 256-byte ramp at 0x42585b is program data.  The sequence
// needs a fresh archive because every decode shares the 12-bit ring.
const o6 = new OvlArchive(new Uint8Array(fs.readFileSync(ROOT + 'ad2.dat'))).decodeAll();
put('order6/strip.bin', Buffer.concat([Buffer.from(o6[18]), Buffer.from(o6[19])]));
put('order6/ramp.bin', Buffer.from(dgroup(0x42585b, 0x100)));
// the three 0x41873d adds read entry 20 at 0x6aac10 (loader call 21) and entry 21 at 0x6ba610
// (loader call 22)
put('order6/glowA.bin', Buffer.from(o6[21]));
put('order6/glowB.bin', Buffer.from(o6[22]));
// order 7's sprite blit 0x425f4e copies the 32x32 sheet at 0x425b39 (up to 0x425f39, where
// the routine's other entry starts), which is program data
put('order7/sprite.bin', Buffer.from(dgroup(0x425b39, 0x400)));
// order 7's two sprite scripts (0x6842e0 = archive call 23, entry 22, 28,012 bytes; 0x6e9a10
// = call 24, entry 23, 14,458), the two pages its loop adds whole (0x69b210 = call 25, entry
// 24; 0x743328 = call 26, entry 25) and the two 9,600-byte plates phase B adds at frame +
// 0xc800 (0x6ed4a8 = call 27, entry 26; 0x6f1fa8 = call 28, entry 27).  The same decode
// sequence as the demo's own 38 loader calls (the ring is shared), so the bytes are the ones
// the loader leaves in memory; re/o7probe2.py dumps those addresses and the test compares.
put('order7/scriptA.bin', Buffer.from(o6[23]));
put('order7/scriptB.bin', Buffer.from(o6[24]));
put('order7/addA.bin', Buffer.from(o6[25]));
put('order7/addB.bin', Buffer.from(o6[26]));
put('order7/plateA.bin', Buffer.from(o6[27]));
put('order7/plateB.bin', Buffer.from(o6[28]));

// two pieces of state the earlier loops leave, dumped by the probes: the 640 bytes after order 5's
// warp field (re/o5run.py) and order 6's tunnel page and sine table (re/o6run.py)
for (const [from, to] of [['o5run/maptail.bin', 'order5/map_tail.bin'],
  ['o6run/p00000/page.bin', 'order6/page.bin'], ['o6run/sine.bin', 'order6/sine.bin']]) {
  const f = `${process.env.HOME}/tmp/claude/ad2/${from}`;
  if (fs.existsSync(f)) put(to, fs.readFileSync(f));
}
