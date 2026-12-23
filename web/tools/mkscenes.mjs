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
//   data/scenes.json         per-present tracker row and noise window, measured from the harness
//
// Order 3's other three assets (strip.bin, warp1.bin, warp2.bin) come from the Python side:
// `python3 re/mkorder3data.py ~/tmp/claude/ad2/o3probe5`.
//
// The archives are decoded here by the ported decoder itself (web/js/data/ovl.js).  The scene
// table is measured: re/frame_oracle.py (order 1, SKIP=1) and re/o2probe.py (order 2) record for
// every presented frame the tracker row the demo used and the noise window, so a port that
// replays from the scene's first present lands on the same state.
import fs from 'fs';
import { OvlArchive } from '../js/data/ovl.js';
import { TEX_CALL, SCROLL_CALL, TEXMAP_CALL } from '../js/scenes/order01.js';
import { ZOOM_CALL } from '../js/scenes/order02.js';
import { NOISE_STEP, NOISE_WRAP } from '../js/effects/noise.js';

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

// ---- per-present scene tables
// One pass of the demo's own timeline (re/clockrun.py) records the harness clock of every
// present.  Orders 2, 3, 4 and 6's probes predate that record, so their tables used a
// synthetic 9.5 ms/present clock; measuredClock() replaces it, aligned by the present call's
// return address and checked against the row the probe recorded.
const clkDir = process.env.CLOCKRUN || process.env.HOME + '/tmp/claude/ad2/clockrun';
const clock = (() => {
  const p = clkDir + '/meta.json';
  if (!fs.existsSync(p)) {
    console.log('no clock run (CLOCKRUN), orders 2/3/4/6 keep the synthetic clock');
    return null;
  }
  const meta = JSON.parse(fs.readFileSync(p, 'utf8'));
  const byRet = {};
  for (const f of meta) (byRet[f.ret] ||= []).push(f);
  console.log(`clock run ${meta.length} presents, ${meta.at(-1).ms.toFixed(0)} ms`);
  return byRet;
})();

function measuredClock(ret, rows, label) {
  const h = clock && clock[ret];
  if (!h || h.length < rows.length) {
    console.log(`  ${label}: no measured clock (${h ? h.length : 0} of ${rows.length} presents)`);
    return null;
  }
  const pick = h.slice(0, rows.length);
  let bad = 0;
  for (let i = 0; i < rows.length; i++) if (pick[i].row !== rows[i]) bad++;
  const ms0 = pick[0].ms;
  console.log(`  ${label}: measured clock ${ms0.toFixed(1)}..${pick.at(-1).ms.toFixed(1)} ms,`
    + ` ${bad} row mismatches`);
  if (bad) return null;
  return { start_ms: ms0, ms: pick.map((f) => +(f.ms - ms0).toFixed(2)) };
}

// Tables whose dump is not on this machine are kept from the shipped scenes.json: the merge
// starts from it, so a missing /tmp directory can never erase a ported order.
const shipped = fs.existsSync(ROOT + 'web/data/scenes.json')
  ? JSON.parse(fs.readFileSync(ROOT + 'web/data/scenes.json', 'utf8')) : {};
const scenes = { ...shipped };
const o1 = process.env.O1DIR || process.env.HOME + '/tmp/claude/ad2/frames-o1seq';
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
} else if (shipped.order1) {
  // re/frame_oracle.py's frames.json is gone; its rows are in the shipped table.  The clock run
  // hooks every present, so the same presents sit at global index first..first+n-1.
  const o = shipped.order1;
  const ms = o.ms.slice();
  let start_ms = o.start_ms;
  if (clock) {
    const all = [];
    for (const f of Object.values(clock)) all.push(...f);
    const byN = new Map(all.map((f) => [f.n, f]));
    if (byN.has(o.first) && byN.has(o.first + o.row.length - 1)) {
      let bad = 0;
      for (let i = 0; i < o.row.length; i++) {
        const f = byN.get(o.first + i);
        if (!f || f.row !== o.row[i]) bad++;
      }
      if (!bad) {
        const t0 = byN.get(o.first).ms;
        start_ms = t0;
        for (let i = 0; i < o.row.length; i++) ms[i] = +(byN.get(o.first + i).ms - t0).toFixed(2);
        console.log(`scenes.order1 measured clock ${t0.toFixed(1)}..`
          + `${byN.get(o.first + o.row.length - 1).ms.toFixed(1)} ms, 0 row mismatches`);
      } else {
        console.log(`scenes.order1 ${bad} row mismatches with the clock run, keeping its old ms`);
      }
    }
  }
  scenes.order1 = { ...o, start_ms, ms };
  console.log(`scenes.order1 ${o.row.length} presents kept from the shipped table`);
}
const o2 = process.env.O2PROBE || process.env.HOME + '/tmp/claude/ad2/o2probe';
const LOOP2_RET = '0x40533d';
if (fs.existsSync(o2 + '/meta.json')) {
  const meta = JSON.parse(fs.readFileSync(o2 + '/meta.json', 'utf8'));
  const hits = meta.filter((f) => f && f.ret === LOOP2_RET);
  // 0x404d48 zeroes the noise window at the order's start and 0x401187 adds 0x367 per pass,
  // wrapping to 0 at 0xfa00; the dumped presents start at the order's first loop pass.
  let w = 0;
  const win = hits.map(() => { const v = w; w += 0x367; if (w >= 0xfa00) w = 0; return v; });
  // The probe dump only holds its first DUMPN presents; the clock run has the whole order, and
  // its rows equal the shipped table's 789 for every present (checked 789/789).
  const b2 = clock && clock['0x40533d'];
  if (b2 && b2.length > hits.length) {
    let w2 = 0;
    const win2 = b2.map(() => { const v = w2; w2 += 0x367; if (w2 >= 0xfa00) w2 = 0; return v; });
    scenes.order2 = {
      first: b2[0].n,
      start_ms: b2[0].ms,
      ms: b2.map((f) => +(f.ms - b2[0].ms).toFixed(2)),
      row: b2.map((f) => f.row),
      win: win2,
    };
    console.log(`scenes.order2 ${b2.length} presents from the clock run, measured clock`);
  } else if (shipped.order2 && shipped.order2.row.length > hits.length) {
    scenes.order2 = { ...shipped.order2 };
    console.log(`scenes.order2 ${shipped.order2.row.length} presents kept from the shipped table`);
  } else {
    scenes.order2 = {
      first: hits[0].n,
      ...(measuredClock('0x40533d', hits.map((f) => f.row), 'order2')
        || { ms: hits.map((f, i) => +(i * 9.5).toFixed(1)) }),
      row: hits.map((f) => f.row),
      win,
    };
  }
  console.log(`scenes.order2 ${scenes.order2.row.length} presents from ${hits[0].n}`);
}
// order 3: the presents of the sprite/mosaic loop (its present returns to 0x406081).  The
// tracker row comes from the probe; the noise window follows 0x401187 from 0 at the order's
// start; the brightness level is the add the demo applied on that present (0x405fef..0x406057).
const o3 = process.env.O3PROBE || process.env.HOME + '/tmp/claude/ad2/o3probe6';
if (fs.existsSync(o3 + '/meta.json')) {
  const meta = JSON.parse(fs.readFileSync(o3 + '/meta.json', 'utf8'));
  const hits = meta.filter((f) => f && f.ret === '0x406081' && fs.existsSync(`${o3}/p${String(f.n).padStart(5, '0')}/frame.bin`));
  if (hits.length) {
    let flag = 0, w = 0;
    const glow = hits.map((f) => {
      let g = 0;
      if (f.pages !== f.cur && f.row >= 0x30) { g = (f.row - 0x30) << 4; flag = 1; }
      if (flag === 1 && f.pages !== f.cur && f.row === 0) g = 0xff;
      return g;
    });
    const win = hits.map(() => { const v = w; w += NOISE_STEP; if (w >= NOISE_WRAP) w = 0; return v; });
    const f32 = (u) => new Float32Array(new Uint32Array([u >>> 0]).buffer)[0];
    scenes.order3 = {
      first: hits[0].n,
      ...(measuredClock('0x406081', hits.map((f) => f.row), 'order3')
        || { ms: hits.map((f, i) => +(i * 9.5).toFixed(1)) }),
      row: hits.map((f) => f.row),
      win,
      glow,
      // the 16 ms timer adds [0x8764ac] (0.05 here) to [0x8764b0] between presents
      t: hits.map((f) => f32(f.t)),
    };
    console.log(`scenes.order3 ${hits.length} presents from ${hits[0].n}, rows ${hits[0].row}..${hits.at(-1).row}`);
  }
}
// order 4: the presents of the starfield/band loop (its present returns to 0x4064cb), from the
// demo's own timeline (re/o4run.py).  The port replays from the first present and steps its two
// counters from the tracker row, so a seek needs the row and the two order counters of every
// present; the noise window is the scene's own count from 0.
const o4 = process.env.O4RUN || process.env.HOME + '/tmp/claude/ad2/o4run';
if (fs.existsSync(o4 + '/meta.json')) {
  const meta = JSON.parse(fs.readFileSync(o4 + '/meta.json', 'utf8'));
  const hits = meta.filter((f) => f && f.loop === '4');
  if (hits.length) {
    const f32 = (u) => new Float32Array(new Uint32Array([u >>> 0]).buffer)[0];
          scenes.order4 = {
        first: hits[0].n,
        ...(measuredClock('0x4064cb', hits.map((f) => f.row), 'order4')
          || { ms: hits.map((f, i) => +(i * 9.5).toFixed(1)) }),
        row: hits.map((f) => f.row),
      pages: hits.map((f) => f.pages),
      cur: hits.map((f) => f.cur),
      win: hits.map((f) => f.win),
      // the 16 ms timer adds [0x8764ac] (0.01 here) to [0x8764b0] between presents
      t: hits.map((f) => f32(f.t)),
    };
    console.log(`scenes.order4 ${hits.length} presents from ${hits[0].n}, rows ${hits[0].row}..${hits.at(-1).row}`);
  }
}
// order 5, the whole order: re/o5run.py runs the demo's own timeline up to order 5 and records one
// row per present (the harness clock included), so the mode is the order and not just the four
// presents the stage check dumped.  This wins over the stage dump below when both exist.
const o5run = process.env.O5RUN || process.env.HOME + '/tmp/claude/ad2/o5run';
if (fs.existsSync(o5run + '/meta.json')) {
  const meta = JSON.parse(fs.readFileSync(o5run + '/meta.json', 'utf8'));
  if (meta.length > 4) {
    const f32 = (u) => new Float32Array(new Uint32Array([u >>> 0]).buffer)[0];
    const ms0 = meta[0].ms;
    scenes.order5 = {
      first: meta[0].n,
      start_ms: meta[0].ms,          // the harness clock of the first present, for the music
      ms: meta.map((f) => +(f.ms - ms0).toFixed(2)),
      row: meta.map((f) => f.row),
      pages: meta.map((f) => f.pages),
      t: meta.map((f) => f32(f.t)),
      scroll: meta.map((f) => f.scroll),
      c124: meta.map((f) => f.c124),
    };
    const mt = o5run + '/maptail.bin';
    if (fs.existsSync(mt)) {
      put('order5/map_tail.bin', fs.readFileSync(mt));
      scenes.order5.mapTail = true;
    }
    console.log(`scenes.order5 ${meta.length} presents from re/o5run.py (the whole order),`
      + ` rows ${meta[0].row}..${meta.at(-1).row}, ${(meta.at(-1).ms - ms0).toFixed(0)} ms`);
  }
}
// order 5 (fallback): the presents of the warp/metaball loop (its present returns to 0x4068c0), from
// re/o5stages.py.  The port replays those presents, so the table carries the tracker row, the
// float32 t, the plate scroll counter and the metaball mode byte of every dumped present.
const o5 = process.env.O5STAGES || process.env.HOME + '/tmp/claude/ad2/o5stages3';
if (fs.existsSync(o5 + '/meta.json')) {
  const meta = JSON.parse(fs.readFileSync(o5 + '/meta.json', 'utf8'));
  const hits = meta.filter((f) => fs.existsSync(`${o5}/${f.k}/blit.bin`)
    && fs.existsSync(`${o5}/${f.k}/frame.bin`));
  if (hits.length) {
    const f32 = (u) => new Float32Array(new Uint32Array([u >>> 0]).buffer)[0];
    scenes.order5 = {
      first: hits[0].k,
      ms: hits.map((f, i) => +(i * 9.5).toFixed(1)),
      row: hits.map((f) => f.row),
      t: hits.map((f) => f32(f.t)),
      scroll: hits.map((f) => f.scroll),
      c124: hits.map((f) => f.c124),
    };
    console.log(`scenes.order5 ${hits.length} presents, rows ${hits[0].row}..${hits.at(-1).row}`);
  }
}
// order 6: the presents of the tunnel/band loop (present call 0x406c3a), from re/o6run.py.  The
// scene replays from its first present, so the table carries the tracker row, the music order
// (pages), cur (the setup stores it and the loop never changes it) and the float32 t.
const o6run = process.env.O6RUN || process.env.HOME + '/tmp/claude/ad2/o6run';
if (fs.existsSync(o6run + '/meta.json')) {
  const meta = JSON.parse(fs.readFileSync(o6run + '/meta.json', 'utf8'));
  const hits = meta.filter((f) => fs.existsSync(
    `${o6run}/p${String(f.n).padStart(5, '0')}/frame.bin`));
  if (hits.length) {
    const f32 = (u) => new Float32Array(new Uint32Array([u >>> 0]).buffer)[0];
    scenes.order6 = {
      first: hits[0].n,
      ...(measuredClock('0x406c3f', hits.map((f) => f.row), 'order6')
        || { ms: hits.map((f, i) => +(i * 9.5).toFixed(1)) }),
      row: hits.map((f) => f.row),
      pages: hits.map((f) => f.pages),
      cur: hits.map((f) => f.cur),
      t: hits.map((f) => f32(f.t)),
    };
    console.log(`scenes.order6 ${hits.length} presents, rows ${hits[0].row}..${hits.at(-1).row}`);
  }
  const page = `${o6run}/p00000/page.bin`;
  if (fs.existsSync(page)) put('order6/page.bin', fs.readFileSync(page));
  // the sine table at 0x843927 that order 4's loop left behind; the band reads it (0x4250f8)
  const sine = `${o6run}/sine.bin`;
  if (fs.existsSync(sine)) put('order6/sine.bin', fs.readFileSync(sine));
}
put('scenes.json', Buffer.from(JSON.stringify(scenes)));
