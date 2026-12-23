// node web/tools/test-scene1.mjs : check the order 1 port (web/js/scenes/order01.js) against
//    1. the tables the original built (re/o1probe.py static/), stage by stage, and
//    2. the frames the original presented during order 1 (re/frame_oracle.py captures).
//
//   PROBE=~/tmp/claude/ad2/o1probe      stage dumps: polar map, warp table, sin/cos tables, and for a
//                              present in order 1 the scratch frame, tunnel, dithered page and
//                              presented frame
//   FRAMEDIR=~/tmp/claude/ad2/frames-o1seq  consecutive order-1 presents (START=FIRST SKIP=1)
//   FIRST=2105                  the present order 1 starts at (from the scan offset 0x41a078)
//
// The captures are every 10th present; the port is replayed from the first present of order 1
// with the scene's own rolling buffers, so a capture can only match if the whole chain and its
// carry-over state are right.
import fs from 'fs';
import { OvlArchive } from '../js/data/ovl.js';
import { Order1Scene, frameParams, levelForRow, T_FROZEN, SCRATCH } from '../js/scenes/order01.js';
import { buildPolarMap, buildWarpTable, sinCosTables, rowTable, warp } from '../js/effects/polar.js';
import { dither, advance } from '../js/effects/noise.js';
import { crossfade2 } from '../js/effects/fade.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const PROBE = process.env.PROBE || process.env.HOME + '/tmp/claude/ad2/o1probe';
const FRAMEDIR = process.env.FRAMEDIR || process.env.HOME + '/tmp/claude/ad2/frames-o1';
const FIRST = Number(process.env.FIRST || 2105);
const archive = new OvlArchive(new Uint8Array(fs.readFileSync(ROOT + 'ad2.dat')));
let bad = 0;
const ok = (name, cond, extra = '') => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`);
  if (!cond) bad++;
};

const haveProbe = fs.existsSync(PROBE + '/static/polar_map.bin');
const block = (n) => archive.decode(n);
const diff = (a, b) => {
  if (a.length !== b.length) return -1;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return i;
  return -1;
};

// ---- the generated tables against the original's
if (haveProbe) {
  const st = (n) => new Uint8Array(fs.readFileSync(PROBE + '/static/' + n));
  const map = buildPolarMap(), m0 = st('polar_map.bin');
  ok(`polar map 0x5178b8 (${map.length} bytes)`, diff(map, m0) < 0, `first diff ${diff(map, m0)}`);

  const tab = buildWarpTable(), w0 = new Int32Array(st('warptab.bin').buffer.slice(0));
  let firstT = -1;
  for (let i = 0; i < tab.length; i++) if (tab[i] !== w0[i]) { firstT = i; break; }
  ok('warp table 0x5466b8 (65536 dwords)', firstT < 0, `first diff ${firstT}`);

  const { sin, cos } = sinCosTables();
  const s0 = new Int32Array(st('tab863a28.bin').buffer.slice(0));
  const c0 = new Int32Array(st('tab842928.bin').buffer.slice(0));
  let fs_ = -1, fc = -1;
  for (let i = 0; i < 1024; i++) {
    if (fs_ < 0 && sin[i] !== s0[i]) fs_ = i;
    if (fc < 0 && cos[i] !== c0[i]) fc = i;
  }
  ok('sin/cos tables 0x863a28 / 0x842928', fs_ < 0 && fc < 0, `first diff ${fs_} / ${fc}`);

  // the row table and c0/c2 come from the first dumped present's own time (the probe writes
  // rowtable.bin at 0x404ffc of present 2151, so T_FROZEN is not the right time any more)
  const s1 = JSON.parse(fs.readFileSync(PROBE + '/p02151/state.json', 'utf8'));
  const p = frameParams(Math.fround(s1.t));
  const rt = rowTable(p.scroll), r0 = st('rowtable.bin');
  ok('row table 0x5177b8', diff(rt, r0) < 0, `trunc(${p.scroll}) = ${Math.trunc(p.scroll)}`);
  ok('c0 / c2 at present 2151', p.c0 === s1.c0 && p.c2 === s1.c2,
    `${p.c0} / ${p.c2} want ${s1.c0} / ${s1.c2}`);

  // ---- stage by stage on a dumped present (p02155 is present 2155, order-1 frame 50)
  const dir = PROBE + '/p02155';
  if (fs.existsSync(dir)) {
    const s = JSON.parse(fs.readFileSync(dir + '/state.json', 'utf8'));
    const rot = new Order1Scene({
      page: block(10), page7: block(7), tex: block(6), texmap: block(5),
    }).rot;
    rot.ax78 = s.scan[0] + 8; rot.ax7c = s.scan[1] - 4;
    // state.json is read at the present call, i.e. *after* 0x41a0e0 has already advanced the two
    // scan offsets (-8 / +4 at 0x41a428) for this frame; frame() advances them again, so the
    // pre-frame values are the dumped ones undone by that step
    rot.row0 = s.scan[2]; rot.row1 = s.scan[3];
    // the scratch frame carries over between presents: seed it with the previous present's
    // frame (the copy leaves the tail untouched), which is also what the band's out-of-frame
    // writes leave behind
    const buf = new Uint8Array(240000);
    const prev = PROBE + '/p02154/scratch.bin';
    if (fs.existsSync(prev)) buf.set(new Uint8Array(fs.readFileSync(prev)), SCRATCH);
    rot.frame(buf, SCRATCH, s.c0, s.c2);
    const got = buf.subarray(SCRATCH, SCRATCH + 64000);
    const want = new Uint8Array(fs.readFileSync(dir + '/scratch.bin'));
    ok('0x41a0e0 scratch frame (copy + band)', diff(got, want) < 0, `first diff ${diff(got, want)}`);

    // the row table is per present (0x4027e6 at 0x404ff7): the probe dumped this one as rowtab.bin
    const rows = new Uint8Array(fs.readFileSync(dir + '/rowtab.bin'));
    const tun = warp(buf, SCRATCH, buildPolarMap(), buildWarpTable(), rows);
    const wantT = new Uint8Array(fs.readFileSync(dir + '/tunnel.bin'));
    ok('0x41b4a0 warp -> tunnel', diff(tun, wantT) < 0, `first diff ${diff(tun, wantT)}`);

    const dith = new Uint8Array(fs.readFileSync(dir + '/dither.bin'));
    const out = crossfade2(tun, dith, s.level);
    const wantP = new Uint8Array(fs.readFileSync(dir + '/present.bin'));
    ok('0x418abf crossfade -> presented', diff(out, wantP) < 0, `first diff ${diff(out, wantP)}`);

    // state.json's `used` is the window *after* 0x401180 moved it by 0x367
    const winBefore = s.used >= 0x367 ? s.used - 0x367 : s.used - 0x367 + 0xfa00;
    const myDith = dither(block(10), new Order1Scene({
      page: block(10), page7: block(7), tex: block(6), texmap: block(5),
    }).noise, winBefore, 1);
    ok('noise pass on page 10', diff(myDith, dith) < 0, `first diff ${diff(myDith, dith)}`);
  }
}

// ---- the 45 captures: replay order 1 from its first present
if (fs.existsSync(FRAMEDIR + '/frames.json')) {
  const meta = JSON.parse(fs.readFileSync(FRAMEDIR + '/frames.json', 'utf8'));
  const scene = new Order1Scene({
    page: block(10), page7: block(7), tex: block(6), texmap: block(5),
  });
  // the noise window advances once per present from the demo's start
  const wins = [];
  let win = 0;
  for (let n = 0; n <= FIRST + meta.length; n++) { wins.push(win); win = advance(win); }
  const t0 = Date.now();
  // the captures are consecutive presents starting at FIRST (frame_oracle START=FIRST SKIP=1),
  // so the port replays them in order and every present must match byte for byte
  let found = 0;
  const misses = [];
  for (let i = 0; i < meta.length; i++) {
    // frame_oracle records the window this present actually used; fall back to the advance chain
    const win = meta[i].used !== undefined ? meta[i].used : wins[FIRST + i];
    // the frame time 0x8764b0: the pre-session-22 dumps have it frozen; a dump that recorded
    // the moving timer has its own t per present
    const { pixels } = scene.render(meta[i].row, win,
      meta[i].t !== undefined ? meta[i].t : T_FROZEN);
    const want = fs.readFileSync(`${FRAMEDIR}/${meta[i].file}`);
    if (Buffer.from(pixels).equals(want)) found++;
    else {
      let first = -1;
      for (let j = 0; j < want.length; j++) if (pixels[j] !== want[j]) { first = j; break; }
      misses.push(`present ${FIRST + i} (first diff ${first})`);
    }
  }
  ok(`${found}/${meta.length} consecutive order-1 presents`, found === meta.length,
    `${Date.now() - t0} ms` + (misses.length ? `, first misses: ${misses.slice(0, 3).join(', ')}` : ''));
}

process.exit(bad ? 1 : 0);
