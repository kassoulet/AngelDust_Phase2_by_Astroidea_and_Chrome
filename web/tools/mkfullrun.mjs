// node web/tools/mkfullrun.mjs : rebuild the per-present tables of the loops that
// re/fullrun.py measured from one continuous run of the whole demo.
//
//   FULLRUN=~/tmp/claude/ad2/fullrun node web/tools/mkfullrun.mjs
//
// The demo's present call (0x409d3f) returns to one address per loop.  The blocks here are the
// tunnel and blur/zoom passages that the earlier probes had entered at their own state:
//
//   order1  ret 0x405059  loop 1 (0x404efe), module order 1, tunnel, page 10
//   inter2  ret 0x40523c  loop 2 (0x4050cf), module order 2, tunnel, page 11
//   order2  ret 0x40533d  loop 3 (0x4052b2), module order 3, blur + zoom
//   inter4  ret 0x4054ca  loop 4 (0x4053ad), module order 4, blur + zoom (other zooms)
//   inter5  ret 0x405938  loop 5 (0x405577), module orders 5-6, 3D mesh over the warped page
//   inter6  ret 0x405ce0  loop 6 (0x40599c), module orders 7-8, the sibling mesh
//
// Each table gets: first (global present index in the run), start_ms (the harness clock of the
// block's first present, for re/mkmusicmap.py), ms (relative to start_ms, 2 decimals), row,
// win (the noise window 0x423fbc read for that present: `used` in the run's meta) and t
// (0x8764b0, the frame time that moves the tunnel).  Loops 5 and 6 also record pages
// ([0x876550], the music order) and cur ([0x8764cc]), which select their flag rows.
import fs from 'fs';

const ROOT = new URL('../../', import.meta.url).pathname;
const DIR = process.env.FULLRUN || process.env.HOME + '/tmp/claude/ad2/fullrun';
const meta = JSON.parse(fs.readFileSync(DIR + '/meta.json', 'utf8'));
console.log(`fullrun: ${meta.length} presents, ${meta[0].ms}..${meta.at(-1).ms} ms`);
const BLOCKS = {
  order1: '0x405059', inter2: '0x40523c', order2: '0x40533d', inter4: '0x4054ca',
  inter5: '0x405938', inter6: '0x405ce0',
};
const scenesPath = ROOT + 'web/data/scenes.json';
const scenes = JSON.parse(fs.readFileSync(scenesPath, 'utf8'));
for (const [key, ret] of Object.entries(BLOCKS)) {
  const hits = meta.filter((r) => r.ret === ret);
  if (!hits.length) {
    console.log(`${key}: no presents of ${ret} in the run (kept the shipped table)`);
    continue;
  }
  let contiguous = true;
  for (let i = 1; i < hits.length; i++) if (hits[i].n !== hits[i - 1].n + 1) contiguous = false;
  const ms0 = hits[0].ms;
  const t = {
    first: hits[0].n,
    start_ms: ms0,
    ms: hits.map((r) => +(r.ms - ms0).toFixed(2)),
    row: hits.map((r) => r.row),
    win: hits.map((r) => r.used),
  };
  if (key !== 'order2') t.t = hits.map((r) => r.t);
  if (key === 'inter5' || key === 'inter6') {
    t.pages = hits.map((r) => r.pages);
    t.cur = hits.map((r) => r.cur);
  }
  scenes[key] = t;
  console.log(`${key}  ret ${ret}: ${hits.length} presents from n ${hits[0].n}, `
    + `${ms0}..${hits.at(-1).ms} ms (${(hits.at(-1).ms - ms0).toFixed(1)} ms), `
    + `rows ${Math.min(...t.row)}..${Math.max(...t.row)}, `
    + `pages ${hits[0].pages}..${hits.at(-1).pages}, ${contiguous ? 'contiguous' : 'NOT CONTIGUOUS'}`);
}
fs.writeFileSync(scenesPath, JSON.stringify(scenes));
console.log(`wrote ${scenesPath}`);
