// node web/tools/mkorder5mode.mjs : put order 5's whole order into web/data/scenes.json.
//
//   O5RUN=~/tmp/claude/ad2/o5run node web/tools/mkorder5mode.mjs
//
// `web/tools/mkscenes.mjs` regenerates every scene and therefore needs every probe dump;
// this tool only replaces `scenes.order5` from one run of re/o5run.py and keeps the other
// orders.  It also copies the run's 640-byte `maptail.bin` to `data/order5/map_tail.bin`
// (the warp's last row reads past the 128,000-byte field; without the tail that row differs).
import fs from 'fs';

const DATA = new URL('../data/', import.meta.url).pathname;
const RUN = process.env.O5RUN || process.env.HOME + '/tmp/claude/ad2/o5run';
const read = (p) => new Uint8Array(fs.readFileSync(p));
const f32 = (u) => new Float32Array(Uint32Array.of(u >>> 0).buffer)[0];

if (!fs.existsSync(RUN + '/meta.json')) {
  console.log(`skip: no meta.json in ${RUN} (run re/o5run.py OUTDIR first)`);
  process.exit(0);
}
const meta = JSON.parse(fs.readFileSync(RUN + '/meta.json', 'utf8'));
if (meta.length <= 4) {
  console.log(`skip: ${RUN} holds only ${meta.length} presents (a stage check, not the order)`);
  process.exit(0);
}
const scenes = JSON.parse(fs.readFileSync(DATA + 'scenes.json', 'utf8'));
const ms0 = meta[0].ms;
scenes.order5 = {
  first: meta[0].n,
  start_ms: meta[0].ms,          // the harness clock of the first present, for the music
  ms: meta.map((m) => +(m.ms - ms0).toFixed(2)),
  row: meta.map((m) => m.row),
  pages: meta.map((m) => m.pages),
  t: meta.map((m) => f32(m.t)),
  scroll: meta.map((m) => m.scroll),
  c124: meta.map((m) => m.c124),
};
const tail = RUN + '/maptail.bin';
if (fs.existsSync(tail)) {
  const b = read(tail);
  if (b.length !== 640) throw new Error(`${tail} is ${b.length} bytes, expected 640`);
  fs.writeFileSync(DATA + 'order5/map_tail.bin', b);
  scenes.order5.mapTail = true;
  console.log(`order5/map_tail.bin 640 bytes (from ${tail})`);
}
fs.writeFileSync(DATA + 'scenes.json', JSON.stringify(scenes));
console.log(`scenes.order5 ${meta.length} presents, rows ${meta[0].row}..${meta.at(-1).row},`
  + ` ${(meta.at(-1).ms - ms0).toFixed(0)} ms of the demo's clock`);
