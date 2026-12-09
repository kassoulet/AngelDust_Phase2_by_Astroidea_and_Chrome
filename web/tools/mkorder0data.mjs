// node web/tools/mkorder0data.mjs : write the two blocks the browser-side order 0 port needs.
//
// The demo's archive (ad2.dat) is the original container and is not shipped with the site; the
// port needs exactly two of its entries, decoded here by the ported decoder itself:
//
//   page.bin      archive call 10 (64,000 bytes, the "LIES" page)
//   palette.bin   archive call 1 (768 bytes, expanded to RPG 0..255 by 0x4010e0/0x409d04)
//
// The tracker position table (itpos.json) is written by re/itclock.py from libopenmpt; this
// tool only regenerates the two binaries.
import fs from 'fs';
import { OvlArchive } from '../js/data/ovl.js';
import { Order0Scene } from '../js/scenes/order00.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const OUT = ROOT + 'web/data/order0/';
fs.mkdirSync(OUT, { recursive: true });
const archive = new OvlArchive(new Uint8Array(fs.readFileSync(ROOT + 'ad2.dat')));
const scene = new Order0Scene(archive);
fs.writeFileSync(OUT + 'page.bin', scene.page);
fs.writeFileSync(OUT + 'palette.bin', scene.palette);
console.log(`page.bin ${scene.page.length} bytes, palette.bin ${scene.palette.length} bytes -> ${OUT}`);
