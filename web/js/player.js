// Player for the angeldust2 page.  It runs only the readable JavaScript ports in
// web/js/scenes/ (one module per music order, shared effects in web/js/effects/), with a
// part list (each order on its own, plus the all-orders timeline of the whole demo, 271.1 s).
// No captured frames, original executable or recompiled x86 code are shipped here.
//
// data/scenes.json carries, for every present of the ported orders, the tracker row the demo
// used and the noise window it was at (measured from the harness - re/frame_oracle.py SKIP=1
// for order 1, re/o2probe.py for order 2), so a scene seek is a replay from the order's first
// present and lands on the same state.
//
// Order 0 is a pure function of the present clock: the frame routine advances its time 0.2 per
// present and the harness runs 2 presents per 19 ms tick, so
//
//   k = floor(ms / 9.5),  t = ts[k] (float32 sum of 0.2, k times),  window = advance^k(0)
//
// with the tracker row from the libopenmpt position table in data/order0/itpos.json; that clock
// reproduces the harness's 120 consecutive presents 350..469 frame for frame and order 0 runs
// 2,106 presents, to t = 421.2073.  Orders 1 and 2 keep their own rolling buffers, so they are
// replayed present by present from the order's first present (fast: ~1 ms a present).

import { ChiptuneJsPlayer } from '../vendor/chiptune3.js';
import { levelForRow, stepTime, crossfade } from './effects/fade.js';
import { dither, advance, watcomNoise } from './effects/noise.js';
import { Order0Scene } from './scenes/order00.js';
import { Order1Scene } from './scenes/order01.js';
import { Order2Scene, zoomForRow } from './scenes/order02.js';
import { Order3Scene } from './scenes/order03.js';
import { Order4Scene } from './scenes/order04.js';
import { Order5Scene } from './scenes/order05.js';
import { Order6Scene } from './scenes/order06.js';
import { Order7Order } from './scenes/order07order.js';
import { order7PaletteAfter } from './scenes/order07c.js';
import { Order8Rows } from './scenes/order08.js';
import { Order8Ending } from './scenes/ending08.js';
import { sineTable } from './scenes/order04.js';
import { Loop5Scene } from './scenes/loop05.js';
import { Loop6Scene } from './scenes/loop06.js';
import { buildSinTable, buildTimeTable } from './effects/mesh.js';

const canvas = document.getElementById('screen');
const ctx = canvas.getContext('2d');
const playBtn = document.getElementById('play');
const bigBtn = document.getElementById('big');
const seek = document.getElementById('seek');
const tcur = document.getElementById('tcur');
const tend = document.getElementById('tend');
const status = document.getElementById('status');
const modenote = document.getElementById('modenote');
const muteBtn = document.getElementById('mute');
const volSlider = document.getElementById('vol');
const partSelect = document.getElementById('part');

// the ported orders in the order the demo plays them; 'seq' runs them on one timeline
const PORT_ORDERS = ['order0', 'order1', 'order2', 'loops', 'order3', 'order4', 'order5', 'order6',
  'order7', 'order8'];

const W = 320, H = 200, NPIX = W * H;
const PORT_PRESENT_MS = 9.5;      // the original's present clock (2 presents per 19 ms tick)
const PORT_KMAX = 2106;           // order 0's length in presents

let playing = false;
let pos = 0;              // current time in ms: inside the selected order, or on the all-orders timeline
let last = 0;             // clock value at the last tick (see clockMs)
let lastFromAudio = false;
let mode = 'seq';
const PORT_STATUS = 'Readable JavaScript port of all nine music orders (0-8), on one timeline of'
  + ' 271.1 s: the demo from its first present to the last frame of the ending. The site ships'
  + ' only the port; the original executable and the Unicorn harness are reference tools in re/.';
let assets = null;        // {archive blocks, palette, lut, img, rgba, scenes}
let port = null;          // the selected port scene: {id, scene, k, pixels, total, msAt, seek}

const fmt = (ms) => {
  const s = ms / 1000;
  return Math.floor(s / 60) + ':' + (s % 60).toFixed(1).padStart(4, '0');
};

// ---- the music: AD2.IT through libopenmpt -------------------------------------------
// The demo plays AD2.IT through Firelight FMOD; this player plays the same module through
// libopenmpt (the chiptune3 AudioWorklet in vendor/, the one acme_303 ships), not fmod's own
// mixer.  Audio starts on the first Play press, because browsers only start it from a gesture.
// Each mode has an offset into the module (data/music.json, re/mkmusicmap.py): the position of
// the music order the demo is on when that scene begins, measured from the module through
// libopenmpt.  The all-orders sequence takes each part's own offset, so the music jumps where
// the picture cuts.  The picture clock (below) never follows the module; the module is
// re-seeked when it drifts more than 0.4 s from its own baseline.
let musicMap = null;             // data/music.json
let music = null;                // {cp, ac, buf, ended, part, seekAt, bias}
let musicLoading = null;
// The picture clock runs at a fixed rate on every machine: the audio context's own clock
// when the module is playing (so the picture and the module cannot drift apart), and the
// page's monotonic clock otherwise.  The module never moves the picture clock; the player
// only re-seeks the module if it is more than 0.4 s away from its own drift-free baseline.
const audioRunning = () => !!(music && music.ac && music.ac.state === 'running');
const clockMs = () => (audioRunning() ? music.ac.currentTime * 1000 : performance.now());
function restartClock() { last = clockMs(); lastFromAudio = audioRunning(); }
function setPos(ms) { pos = Math.max(rangeStart(), Math.min(rangeEnd(), ms)); restartClock(); }
let volume = 1, muted = false;   // 0..1, applied to the module's gain
const targetGain = () => (musicMap ? musicMap.gain : 1) * (muted ? 0 : volume);
function applyVolume() {
  if (music) music.cp.gain.gain.value = targetGain();
  muteBtn.textContent = muted ? 'Unmute' : 'Mute';
  muteBtn.setAttribute('aria-pressed', String(muted));
  volSlider.value = String(Math.round(volume * 100));
}
muteBtn.addEventListener('click', () => { muted = !muted; applyVolume(); });
volSlider.addEventListener('input', () => {
  volume = Number(volSlider.value) / 100;
  if (volume > 0 && muted) muted = false;       // moving the slider unmutes
  applyVolume();
});
// which part is at a sequence time, and the time inside that part
function partAt(ms) {
  if (mode === 'seq' && port && port.parts) {
    let part = port.parts[0];
    for (const p of port.parts) if (ms >= p.start) part = p;
    return { id: part.id, local: Math.max(0, ms - part.start) };
  }
  return { id: mode, local: ms };
}
const musicOffset = () => {
  if (!musicMap) return 0;
  const { id } = partAt(pos);
  return (musicMap.offset[id] || 0) / 1000;
};
const musicTarget = () => {
  const { id, local } = partAt(pos);
  const off = musicMap ? (musicMap.offset[id] || 0) : 0;
  return Math.max(0, off / 1000 + local / 1000);
};

async function initMusic() {
  const ac = new AudioContext();                 // created in the click's own task
  ac.resume().catch(() => {});
  if (!musicMap) {
    try { musicMap = await (await fetch('data/music.json')).json(); } catch { musicMap = null; }
  }
  const cp = new ChiptuneJsPlayer({ context: ac, repeatCount: 0, interpolationFilter: 8 });
  const ready = new Promise((r) => cp.onInitialized(r));
  cp.gain.gain.value = targetGain();              // measured peak x gain stays under 0.9
  cp.gain.connect(ac.destination);
  await ready;
  let buf;
  try {
    buf = await (await fetch(musicMap ? musicMap.module : 'assets/ad2.it')).arrayBuffer();
  } catch (e) {
    console.warn('angeldust2: no music:', e);
    ac.close();
    return;
  }
  const m = music = { cp, ac, buf, ended: false, part: null, seekAt: -1e9, lastProg: 0, bias: null };
  cp.onEnded(() => { m.ended = true; });
  cp.onProgress((msg) => {
    const t = performance.now();
    if (t - m.lastProg < 100) return;              // the worklet posts every render quantum
    m.lastProg = t;
    if (!playing || m.ended || t - m.seekAt < 300) return;
    // `msg.pos` is the module position just rendered, so it sits ahead of the heard audio by
    // the machine's audio latency.  That latency is a constant bias; compare the module with
    // its own bias instead of with the picture clock, and only correct a real drift.
    const want = musicTarget(), drift = msg.pos - want;
    if (m.bias === null) { m.bias = drift; return; }
    if (Math.abs(drift - m.bias) > 0.4) {
      m.bias = null;
      m.seekAt = t;
      m.cp.setPos(want);
    }
  });
  cp.play(buf);
  cp.setPos(musicTarget());
  if (!playing) cp.pause();                       // paused while the module was loading
}

async function musicPlay() {
  if (!music) {
    musicLoading ||= initMusic().finally(() => { musicLoading = null; });
    await musicLoading;
  }
  if (!music) return;
  if (playing) music.ac.resume().catch(() => {});
  if (music.ended) { music.ended = false; music.cp.play(music.buf); }
  else music.cp.unpause();
  music.seekAt = performance.now();
  music.bias = null;
  music.part = partAt(pos).id;
  music.cp.setPos(musicTarget());
}
const musicPause = () => { if (music) music.cp.pause(); };
function musicSeek() {
  if (!music) return;
  music.seekAt = performance.now();
  music.bias = null;
  music.part = partAt(pos).id;
  music.cp.setPos(musicTarget());
}
// the all-orders timeline cuts between orders: move the module to the new part's section
function musicFollowPart() {
  if (!music || mode !== 'seq') return;
  const id = partAt(pos).id;
  if (!id || id === music.part) return;
  music.part = id;
  if (playing) musicSeek();
}
// for the tests: the all-orders timeline's parts ({id, start, dur} in ms)
window.__seqParts = () => (port && port.parts) || null;
// for web/tools/test-skip.mjs: a fresh port of one part, once the data is loaded
window.__newPort = (id) => loadAssetsOnce().then(() => selectPort(id));
window.__music = () => music && {
  duration: music.cp.duration, pos: music.cp.currentTime, state: music.ac.state,
  target: musicTarget(), offset: musicOffset(), mode, part: partAt(pos).id,
  local: partAt(pos).local, bias: music.bias,
  gain: music.cp.gain.gain.value, volume, muted,
};

// the tracker row at a time, from the libopenmpt table ([[ms, row], ...], ascending)
function rowAt(ms) {
  const rows = assets.rows;
  let lo = 0, hi = rows.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (rows[mid][0] <= ms) lo = mid; else hi = mid - 1;
  }
  return rows[lo][1];
}

// Hand the thread back between two slices of a long seek.  A message is not subject to the 4 ms
// minimum of nested timers, which cost a third of the time of an 8 ms slice.
const breath = new MessageChannel();
const waiting = [];
breath.port1.onmessage = () => waiting.shift()();
const breathe = () => new Promise((r) => { waiting.push(r); breath.port2.postMessage(0); });

// ---- the ports -------------------------------------------------------------------------
// Every port exposes: total (presents), msAt(k), seek(k) (state at present k) and pixels.
// They share one palette, so the canvas conversion is shared too.

function order0Port() {
  const scene = Order0Scene.fromBuffers(assets.page, assets.palette);
  const ts = new Float32Array(PORT_KMAX + 1);        // 0x8764b0 after k presents
  const offsets = new Int32Array(PORT_KMAX + 1);     // noise window after k presents
  for (let k = 1; k <= PORT_KMAX; k++) {
    ts[k] = stepTime(ts[k - 1]);
    offsets[k] = advance(offsets[k - 1]);
  }
  const p = {
    id: 'order0', total: PORT_KMAX, msAt: (k) => k * PORT_PRESENT_MS, pixels: scene.pixels,
    seek(k) {
      const row = rowAt(Math.min(k * PORT_PRESENT_MS, assets.rows[assets.rows.length - 1][0]));
      const t = ts[k];
      const level = levelForRow(row, t);
      dither(scene.page, scene.noise, offsets[k], 1, scene.dithered);
      crossfade(scene.dithered, level, scene.pixels);
      this.note = 'order 0, present ' + k + ', row ' + row + ', level ' + level
        + ' (t ' + t.toFixed(3) + ')';
    },
  };
  return p;
}

// Present k needs a replay from the start: it is behind the scene's state, or it is the state's
// own present but a cancelled seek went over it without drawing it.
const behind = (p, k) => k < p.k || (k === p.k && p.drawn === false);

function replayPort(id, makeScene, table) {
  let scene = null;
  const p = {
    id, scene: null, k: -1, total: table.row.length, pixels: null,
    msAt: (k) => (table.ms ? table.ms[k] : k * PORT_PRESENT_MS),
    // the present on screen at a measured time: the orders whose presents are not evenly
    // spaced ship a per-present ms table, so seek to the last present at or before t
    kAt(t) {
      if (!table.ms) return Math.round(t / PORT_PRESENT_MS);
      const ms = table.ms;
      let lo = 0, hi = ms.length - 1;
      if (t <= ms[0]) return 0;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (ms[mid] <= t) lo = mid; else hi = mid - 1;
      }
      return lo;
    },
    seek(k) {                                        // synchronous: forward steps are cheap
      token++;
      if (!scene || behind(p, k)) restart();         // replay from the order's first present
      advance(k, 0);
      p.note = id + ', present ' + k + ', row ' + table.row[k];
    },
    // a replay runs skip() for the presents it passes (0.4 ms each in the tunnel, 1.4 s to its
    // end in node; far less elsewhere), so a
    // backward or long forward seek runs in ~8 ms slices and a newer seek cancels this one
    async seekSlow(k) {
      const my = ++token;
      if (!scene || behind(p, k)) restart();
      while (p.k < k) {
        advance(k, performance.now() + 8);
        if (my !== token) return false;
        if (p.k < k) {
          p.note = id + ', seeking to present ' + (k + 1) + ' of ' + p.total + '...';
          await breathe();
        }
      }
      p.note = id + ', present ' + k + ', row ' + table.row[k];
      return my === token;
    },
  };
  let token = 0;
  const restart = () => { scene = makeScene(); p.scene = scene; p.k = -1; };
  // replay while p.k < to; with a deadline it stops early and returns false
  const advance = (to, until) => {
    while (p.k < to) {
      p.k++;
      const win = table.win ? table.win[p.k] : 0;
      // the presents before the wanted one are not shown: run their state only
      p.drawn = p.k === to || !scene.skip;
      if (p.drawn) p.pixels = scene.render(table.row[p.k], win, p.k).pixels;
      else scene.skip(table.row[p.k], win, p.k);
      if (until && performance.now() > until) return false;
    }
    return true;
  };
  return p;
}

// A passage made of two demo loops (two music orders): the second table's measured times are
// moved onto the first table's clock, and `split` says where the loop changes.
function combineTables(a, b) {
  if (!a) return null;
  if (!b) return a;
  const off = b.start_ms - a.start_ms;
  const both = (k) => (a[k] && b[k] ? a[k].concat(b[k]) : null);
  return {
    row: a.row.concat(b.row), win: a.win.concat(b.win),
    t: a.t && b.t ? a.t.concat(b.t) : null,
    pages: both('pages'), cur: both('cur'),
    split: a.row.length, first: a.first, start_ms: a.start_ms,
    ms: a.ms.concat(b.ms.map((m) => +(m + off).toFixed(2))),
  };
}

// Loops 5 + 6 (music orders 5-8): the two 3D-mesh loops between the blur/zoom passage and the
// mosaic order.  Loop 5's warped page 0x7d2a28 is order 3's source, its zoom page 0x7f2a28 is
// order 5's source; loop 6 warps page 0x792a28 and crossfades page 0x7a2a28.  Loop 6's setup
// does not reset the warp scroll byte 0x419958 nor the fade level 0x876514, so the first
// loop-6 present starts with loop 5's values (the scroll byte has taken +2 per present).
function makeLoops() {
  const table = assets.loops;
  const sinTable = assets.meshSin || (assets.meshSin = buildSinTable());
  const timeTable = assets.meshTime || (assets.meshTime = buildTimeTable());
  const sc5 = new Loop5Scene({
    page: assets.o3source, zoomSrc: assets.o5source, fadePage: assets.l5page8,
    flagPage: assets.l5flag, map1: assets.o3map, map2: assets.o3tab,
    mesh: assets.l5mesh, sinTable,
  });
  const sc6 = new Loop6Scene({
    page: assets.l6page3, fadePage: assets.l6page9, flagPage: assets.l6flag,
    map1: assets.o3map, map2: assets.o3tab, mesh: assets.l6mesh, sinTable, timeTable,
  });
  let seam = false;
  const join = () => {
    if (!seam) { sc6.scroll = sc5.scroll; sc6.level = sc5.level; seam = true; }
  };
  return {
    skip(row, win, k) {
      if (k < table.split) { sc5.skip(row, table.t[k]); return; }
      join();
      sc6.skip(row, table.pages[k], table.cur[k], table.t[k]);
    },
    render(row, win, k) {
      if (k < table.split) return sc5.render(row, table.pages[k], table.cur[k], table.t[k]);
      join();
      return sc6.render(row, table.pages[k], table.cur[k], table.t[k]);
    },
  };
}

// The tunnel passage: loop 1 (order1, 0x404efe) then loop 2 (inter2, 0x4050cf).  One scene
// carries the rotozoom knobs, the scratch frame and the scroll value across the seam; loop 2
// dithers page 11 and uses the other level formula (variant 2).
function makeOrder1() {
  const table = assets.tunnel1;
  const sc = new Order1Scene({
    page: assets.page, page2: assets.o2page, page7: assets.page7, tex: assets.tex,
    texmap: assets.texmap, palette: assets.palette,
  });
  return {
    skip(row, win, k) { sc.skip(row, win, table.t ? table.t[k] : 0, k < table.split ? 1 : 2); },
    render(row, win, k) {
      return sc.render(row, win, table.t ? table.t[k] : 0, k < table.split ? 1 : 2);
    },
  };
}

// The blur/zoom passage: loop 3 (order2, 0x4052b2) then loop 4 (inter4, 0x4053ad).  The page at
// 0x7b2a28 (archive entry 11) is blurred in place across both loops, so every replay needs its
// own copy; the noise window comes from the table (the demo's 0x87646c runs through both).
function makeOrder2() {
  const table = assets.blurzoom;
  const sc = new Order2Scene({
    page: assets.o2page.slice(), zoomSrc: assets.zoom, noise: assets.noise2,
  });
  return {
    skip(row, win, k) { sc.skip(row, win, k < table.split ? 3 : 4); },
    render(row, win, k) {
      return { pixels: sc.frame(row, null, win, k < table.split ? 3 : 4) };
    },
  };
}

function makeOrder3() {
  const t = assets.scenes.order3;
  const sc = new Order3Scene({
    source: assets.o3source, map: assets.o3map, tab: assets.o3tab, strip: assets.o3strip,
    noise: assets.noise3,
  });
  const glow = (t && t.glow) || [];
  // the 16 ms timer moves t ([0x8764b0]), which moves the warp scroll; the table has it per present
  return {
    skip() { sc.skip(); },
    render(row, win, k) { return { pixels: sc.render(row, glow[k] || 0, t.t ? t.t[k] : 0).pixels }; },
  };
}

// All ported orders on one timeline.  Each order keeps its own clock (order 0 is a function of
// the present number, the others replay from their first present), so the sequence is a list of
// [start, duration) spans in milliseconds and a time in the span maps to the present that order
// shows then (kAt over its measured ms table; order 0: round(local / 9.5)).  Seeking backwards
// replays the order from the top, in slices (see longJump), as the individual modes do.  Gaps
// between the orders in the original (the tracker rows between one order's last present and the
// next order's first) are not modelled.
function sequencePort() {
  const parts = [];
  let at = 0;
  for (const id of PORT_ORDERS) {
    const port = selectPort(id);
    if (!port || !port.total) continue;
    const dur = port.msAt(port.total - 1);
    parts.push({ id, port, start: at, dur });
    at += dur;
  }
  if (!parts.length) return null;
  return {
    id: 'all orders', pixels: null, endMs: at,
    parts: parts.map((p) => ({ id: p.id, start: p.start, dur: p.dur })),
    seekTime(ms) {
      let part = parts[0];
      for (const p of parts) if (ms >= p.start) part = p;
      const local = Math.max(0, Math.min(part.dur, ms - part.start));
      const k = Math.min(part.port.total - 1,
        part.port.kAt ? part.port.kAt(local) : Math.round(local / PORT_PRESENT_MS));
      const done = () => {
        this.pixels = part.port.pixels;
        this.palette = part.port.palette;         // order 8 displays its own palette
        this.partId = part.id;                    // the music follows the part's own section
        this.note = 'all orders: ' + part.port.note;
      };
      // order 7 replays seconds' worth of passes: defer instead of blocking the page
      if (part.port.seekSlow && longJump(part.port, k)) {
        return part.port.seekSlow(k).then((ok) => { if (ok) done(); return ok; });
      }
      part.port.seek(k);
      done();
      return null;
    },
  };
}

function makeOrder4() {
  const t = assets.scenes.order4;
  const sc = new Order4Scene({
    source15: assets.o4s15, source16: assets.o4s16, zoom: assets.zoom,
    bandSrc: assets.o3source, star: assets.o4tables, bandmap: assets.o4bandmap,
    noise: assets.noise4,
  });
  return {
    skip(row, win, k) { sc.skip(row, t.pages[k], t.cur[k], t.t[k]); },
    render(row, win, k) { return { pixels: sc.render(row, t.pages[k], t.cur[k], t.t[k]) }; },
  };
}

function makeOrder5() {
  const t = assets.scenes.order5;
  const sc = new Order5Scene({
    source: assets.o5blit, map: assets.o5map, mapTail: assets.o5mapTail,
    plate: assets.o5plate, tables: assets.o5tables,
  });
  return {
    skip(row, win, k) { sc.skip({ row: t.row[k], t: t.t[k], c124: t.c124[k] }); },
    render(row, win, k) {
      return { pixels: sc.render({ row: t.row[k], t: t.t[k], scroll: t.scroll[k], c124: t.c124[k] }) };
    },
  };
}

// Order 6 has no skip(): its frame is never cleared, so every present has to be drawn.  It
// keeps every buffer inside the scene: the frame is only cleared by the setup, the strip
// and the tunnel overwrite parts of it every present, and the band's two flags decide the first
// strip and band call.  The table carries the music order (pages), cur and the float32 t.
function makeOrder6() {
  const t = assets.scenes.order6;
  const sc = new Order6Scene({
    tex: assets.o3source, map: assets.o4bandmap, sine: assets.o6sine, page: assets.o6page,
    strip: assets.o6strip, ramp: assets.o6ramp, glowA: assets.o6glowA, glowB: assets.o6glowB,
  });
  return {
    render(row, win, k) {
      return { pixels: sc.render({ row: t.row[k], pages: t.pages[k], cur: t.cur[k], t: t.t[k] }) };
    },
  };
}

// Order 7 is played as a sequence of loop passes, not presents: loop 3's row 0x30 pass presents
// nothing but still advances the terrain, the tunnel ramp and the scroll.  data/order7/timeline.json
// is measured from the demo's own order 7 (re/o7seq.py: one continuous run of 0x406c57..0x407ff9
// with the tracker from libopenmpt and the demo's 16 ms timer), one record per pass.
function makeOrder7() {
  const o = assets.o7;
  return new Order7Order({
    a: {
      tex6: assets.tex, texmap: assets.texmap, page7: assets.page7,
      bandTex: assets.o3source, bandMap: assets.o4bandmap, bandSine: o.sine,
      scriptA: o.scriptA, scriptB: o.scriptB, addA: o.addA, addB: o.addB,
      plateA: o.plateA, plateB: o.plateB, zoomPage: assets.o5source, sheet: o.sprite,
      terrainField: o.terrain.subarray(0x10000), terrainShade: o.terrain.subarray(0, 0x10000),
    },
    c: {
      page17: o.page17, mosaic: assets.o3source, mosaicMap: assets.o3map,
      mosaicTab: assets.o3tab, picA: o.picA, picB: o.picB, picC: o.picC, picD: o.picD,
      zoom: assets.zoom, plate: o.plate, mcube: assets.o5tables, ramp: o.ramp,
      palD8: assets.o8 ? assets.o8.palD8 : null, palDc: assets.o8 ? assets.o8.palDc : null,
    },
  });
}

function order7Port() {
  const seq = assets.o7seq;
  const total = seq.reduce((a, m) => a + m.presents, 0);
  const ms = new Float64Array(total);
  let n = 0;
  for (const m of seq) {
    for (let j = 0; j < m.presents; j++) ms[n++] = m.ms - seq[0].ms;
  }
  let scene = null;
  let pass = 0, frames = null, f = 0;
  let token = 0;                                 // a newer seek invalidates a sliced one
  // replay while this.k < k; with a deadline it stops early and returns false
  const advance = (to, until) => {
    while (p.k < to) {
      if (!frames) {
        const m = seq[pass++];
        p.drawn = p.k + m.presents >= to;          // draw only a pass that is shown
        frames = scene.pass(m, p.drawn);
        f = 0;
        if (!frames.length) { frames = null; continue; }
      }
      p.pixels = frames[f++];
      p.k++;
      if (f >= frames.length) frames = null;
      if (until && !frames && performance.now() > until) return false;
    }
    return true;
  };
  const restart = () => {
    scene = makeOrder7();
    p.k = -1;
    pass = 0;
    frames = null;
    f = 0;
  };
  const label = () => {
    const m = seq[pass - 1];
    p.note = 'order 7, ' + m.phase + ', row ' + m.row + ', pass ' + pass + ' (t ' + m.t + ')';
  };
  const p = {
    id: 'order 7', total, pixels: null, k: -1,
    msAt: (k) => ms[Math.min(k, total - 1)],
    // the passes are not evenly spaced (a pass presents 0, 1 or 2 frames), so the timeline
    // maps a measured millisecond to the present the demo is showing then
    kAt(t) {
      if (t <= ms[0]) return 0;
      let lo = 0, hi = total - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (ms[mid] <= t) lo = mid; else hi = mid - 1;
      }
      return lo;
    },
    seek(k) {                                     // synchronous: forward steps are cheap
      token++;
      if (!scene || behind(p, k)) restart();      // replay from the order's first pass
      advance(k, 0);
      label();
    },
    // a long replay costs about 0.1 ms per undrawn pass (0.8 s to the end, node), so it runs in
    // ~8 ms slices: the page keeps painting the frame it has and a newer seek cancels this one
    async seekSlow(k) {
      const my = ++token;
      if (!scene || behind(p, k)) restart();
      while (p.k < k) {
        advance(k, performance.now() + 8);
        if (my !== token) return false;
        if (p.k < k) {
          p.note = 'order 7, seeking to present ' + (k + 1) + ' of ' + total + '...';
          await breathe();
        }
      }
      label();
      return my === token;
    },
  };
  return p;
}

// Order 8 (the ending): 5,131 passes, one present each, from re/o8probe.py's continuous run -
// 1,579 row passes and the three ending loops (end-a and end-b draw the mesh, end-c moves the
// two credit pages).  web/js/scenes/order08.js and ending08.js replay them.
// `entry` is the state order 7 leaves (order7PaletteAfter of its measured timeline): the
// palette pair, the page flag and the row history order 8's rows loop starts from.
function makeOrder8(entry) {
  const texts = (a, b) => {
    const o = new Uint8Array(a.length + b.length);
    o.set(a, 0); o.set(b, a.length);
    return o;
  };
  const tA = texts(assets.o8.textA, assets.o8.textATail);
  const tB = texts(assets.o8.textB, assets.o8.textBTail);
  const e = entry || assets.o8entry;
  return {
    rows: new Order8Rows({
      picA: assets.o7.picA, picB: assets.o7.picB, zoom: assets.zoom,
      textA: tA, textB: tB, palD8: e ? e.palD8 : assets.o8.palD8,
      palDc: e ? e.palDc : assets.o8.palDc, flag: e ? e.flag : 0,
      rowhist: e && e.rowhist ? e.rowhist : 0,
    }),
    end: new Order8Ending({
      tableA: assets.o8.meshA, tableB: assets.o8.meshB, textA: tA, textB: tB,
      palD8: e ? e.palD8 : assets.o8.palD8, palDc: e ? e.palDc : assets.o8.palDc,
    }),
  };
}

function order8Port() {
  const seq = assets.o8seq;
  const total = seq.length;
  const ms = new Float64Array(total);
  for (let i = 0; i < total; i++) ms[i] = seq[i].ms - seq[0].ms;
  let sc = null;
  let pass = 0;
  let token = 0;
  const p = {
    id: 'order 8', total, pixels: null, k: -1,
    msAt: (k) => ms[Math.min(k, total - 1)],
    kAt(t) {
      if (t <= ms[0]) return 0;
      let lo = 0, hi = total - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (ms[mid] <= t) lo = mid; else hi = mid - 1;
      }
      return lo;
    },
    // one pass; it presents exactly one frame.  Without `draw` it only leaves its state.
    next(draw = true) {
      const m = seq[pass];
      let frame;
      p.drawn = draw;
      if (!draw) {
        if (m.phase === 'rows') sc.rows.skip(m);
        else {
          if (m.phase === 'end-b' && seq[pass - 1].phase !== 'end-b') sc.end.startB();
          sc.end.skip(m.phase, m.row, m.t);
        }
        pass++;
        p.k++;
        return;
      }
      if (m.phase === 'rows') {
        frame = sc.rows.pass({ row: m.row, pages: m.pages, cur: m.cur, t: m.t })[0];
      } else if (m.phase === 'end-a') {
        frame = sc.end.passA(m.t);
      } else if (m.phase === 'end-b') {
        if (pass === 0 || seq[pass - 1].phase !== 'end-b') sc.end.startB();   // 0x40865e
        frame = sc.end.passB(m.row, m.t);
      } else {
        frame = sc.end.passC(m.row, m.t);
      }
      pass++;
      p.k++;
      p.pixels = frame.pixels;
      p.palette = frame.palette;
      p.note = 'order 8, ' + m.phase + ', row ' + m.row + ', pass ' + pass;
    },
    seek(k) {
      token++;
      if (!sc || behind(p, k)) { sc = makeOrder8(); p.k = -1; pass = 0; }
      while (p.k < k) p.next(p.k + 1 === k);
    },
    async seekSlow(k) {
      const my = ++token;
      if (!sc || behind(p, k)) { sc = makeOrder8(); p.k = -1; pass = 0; }
      while (p.k < k) {
        const stop = performance.now() + 8;
        while (p.k < k && performance.now() < stop) p.next(p.k + 1 === k);
        if (my !== token) return false;
        if (p.k < k) {
          p.note = 'order 8, seeking to pass ' + (k + 1) + ' of ' + total + '...';
          await breathe();
        }
      }
      return my === token;
    },
  };
  return p;
}

function selectPort(id) {
  if (!assets) return null;
  if (id === 'seq') return sequencePort();
  if (id === 'order0') return order0Port();
  if (id === 'order1' && assets.tunnel1) {
    return replayPort('order 1', makeOrder1, assets.tunnel1);
  }
  if (id === 'order2' && assets.blurzoom) {
    return replayPort('order 2', makeOrder2, assets.blurzoom);
  }
  if (id === 'loops' && assets.loops) {
    return replayPort('loops 5-6', makeLoops, assets.loops);
  }
  if (id === 'order3' && assets.scenes.order3) {
    return replayPort('order 3', makeOrder3, assets.scenes.order3);
  }
  if (id === 'order4' && assets.scenes.order4) {
    return replayPort('order 4', makeOrder4, assets.scenes.order4);
  }
  if (id === 'order5' && assets.scenes.order5) {
    return replayPort('order 5', makeOrder5, assets.scenes.order5);
  }
  if (id === 'order6' && assets.scenes.order6) {
    return replayPort('order 6', makeOrder6, assets.scenes.order6);
  }
  if (id === 'order7' && assets.o7seq && assets.o7seq.length) {
    return order7Port();
  }
  if (id === 'order8' && assets.o8seq && assets.o8seq.length) {
    return order8Port();
  }
  return null;
}

let drawToken = 0;

// a seek the port cannot reach in a few steps: backwards (a replay from the order's first
// present) or more than 400 presents ahead, including the first entry into a part
const longJump = (p, k) => behind(p, k) || k - Math.max(p.k, 0) > 400;

// a seek that would replay hundreds of passes is deferred: returns a promise, else null
function seekAt(p, t) {
  const k = Math.min(p.total - 1, Math.max(0,
    p.kAt ? p.kAt(t) : Math.round(t / PORT_PRESENT_MS)));
  // backwards always replays from the order's first pass, and a long forward jump costs the
  // same: both go through the sliced path
  if (p.seekSlow && longJump(p, k)) return p.seekSlow(k);
  p.seek(k);
  return null;
}

function drawPort() {
  if (!port) {                                  // still loading
    modenote.textContent = 'loading the port...';
    return;
  }
  const p = port, my = ++drawToken;
  const paint = () => {
    // a frame carries its own expanded display palette when the demo's is not order 0's
    const pal = p.palette;
    let lut = assets.lut;
    if (pal) {
      lut = new Uint32Array(256);
      for (let i = 0; i < 256; i++) {
        lut[i] = (0xff000000 | (pal[3 * i + 2] << 16) | (pal[3 * i + 1] << 8) | pal[3 * i]) >>> 0;
      }
    }
    const px = p.pixels, rgba = assets.rgba;
    for (let i = 0; i < NPIX; i++) rgba[i] = lut[px[i]];
    ctx.putImageData(assets.img, 0, 0);
    modenote.textContent = p.note;
  };
  const pending = p.seekTime ? p.seekTime(pos) : seekAt(p, pos);
  if (pending) {
    // the sequence's own note is the previous part's until the slices finish
    modenote.textContent = p.parts ? 'all orders: seeking...' : (p.note || 'seeking...');
    pending.then((ok) => {
      if (ok !== false && my === drawToken && port === p) paint();
    });
    return;
  }
  paint();
}

function draw() {
  drawPort();
  const end = portEnd();
  tcur.textContent = fmt(pos);
  tend.textContent = fmt(end);
  seek.value = String(end > 0 ? Math.round((pos / end) * 1000) : 0);
}

function portEnd() {
  if (!port) return 0;
  return port.endMs !== undefined ? port.endMs : port.msAt(port.total - 1);
}

function rangeEnd() {
  return portEnd();
}
function rangeStart() {
  return 0;
}

function tick() {
  if (!playing) return;
  const t = clockMs(), fromAudio = audioRunning();
  if (fromAudio === lastFromAudio) pos += t - last;   // never mix the two clocks in one step
  last = t;
  lastFromAudio = fromAudio;
  if (pos >= rangeEnd()) { pos = rangeEnd(); setPlaying(false); }
  draw();
  musicFollowPart();
  if (playing) requestAnimationFrame(tick);
}

function setPlaying(on) {
  playing = on;
  playBtn.textContent = on ? '\u23F8' : '\u25B6';
  bigBtn.hidden = on;
  if (on) {
    if (pos >= rangeEnd()) pos = rangeStart();
    restartClock();
    musicPlay().catch((e) => console.warn('angeldust2: no music:', e));
    requestAnimationFrame(tick);
  } else {
    musicPause();
  }
}

// web/data/order{5,6}/mesh.bin (re/mkmesh5data.py): u32 nv, nv*3 i32 vertices, u32 nf, nf*3 i32
// face vertex indices
function meshFromBin(b) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const nv = dv.getUint32(0, true);
  const verts = new Int32Array(nv * 3);
  for (let i = 0; i < nv * 3; i++) verts[i] = dv.getInt32(4 + 4 * i, true);
  const off = 4 + 12 * nv;
  const nf = dv.getUint32(off, true);
  const faces = new Int32Array(nf * 3);
  for (let i = 0; i < nf * 3; i++) faces[i] = dv.getInt32(off + 4 + 4 * i, true);
  return { verts, faces };
}

async function loadAssets() {
  const getBin = (url) => fetch(url).then((r) => {
    if (!r.ok) throw new Error(url + ' ' + r.status);
    return r.arrayBuffer();
  }).then((b) => new Uint8Array(b));
  const [page, palette, tex, page7, texmap, zoom, o3source, o3warp1, o3warp2, o3strip, itpos, scenes,
    o4s15, o4s16, o4star, o4map, o5map, o5blit, o5source, o5plate, o5mcube, o2page,
    l5mesh, l5page8, l5flag, l6mesh, l6page3, l6page9, l6flag]
    = await Promise.all([
      getBin('data/order0/page.bin'),
      getBin('data/order0/palette.bin'),
      getBin('data/order1/tex.bin'),
      getBin('data/order1/page7.bin'),
      getBin('data/order1/texmap.bin'),
      getBin('data/order2/zoom.bin'),
      getBin('data/order3/source.bin'),
      getBin('data/order3/warp1.bin'),
      getBin('data/order3/warp2.bin'),
      getBin('data/order3/strip.bin'),
      fetch('data/order0/itpos.json').then((r) => r.json()),
      fetch('data/scenes.json').then((r) => (r.ok ? r.json() : {})),
      getBin('data/order4/source15.bin'),
      getBin('data/order4/source16.bin'),
      getBin('data/order4/star.bin'),
      getBin('data/order4/bandmap.bin'),
      getBin('data/order5/map.bin'),
      getBin('data/order5/blit.bin'),
      getBin('data/order5/source.bin'),
      getBin('data/order5/plate.bin'),
      getBin('data/order5/mcube.bin'),
      getBin('data/order2/page.bin'),
      getBin('data/order5/mesh.bin'), getBin('data/order5/page8.bin'),
      getBin('data/order5/flag.bin'),
      getBin('data/order6/mesh.bin'), getBin('data/order6/page3.bin'),
      getBin('data/order6/page9.bin'), getBin('data/order6/flag.bin'),
    ]);
  const lut = new Uint32Array(256);            // palette as the canvas wants it (ABGR)
  for (let i = 0; i < 256; i++) {
    lut[i] = 0xff000000 | (palette[3 * i + 2] << 16) | (palette[3 * i + 1] << 8) | palette[3 * i];
  }
  const img = new ImageData(W, H);
  assets = {
    page, palette, tex, page7, texmap, zoom, rows: itpos.rows, scenes, lut, img,
    rgba: new Uint32Array(img.data.buffer), noise2: null, noise3: null,
    o3source, o3strip, o2page,
    o3map: new Uint16Array(o3warp1.buffer, o3warp1.byteOffset, o3warp1.length >> 1),
    o3tab: new Uint16Array(o3warp2.buffer, o3warp2.byteOffset, o3warp2.length >> 1),
  };
  if (scenes.order2 && scenes.order2.noise) assets.noise2 = new Uint8Array(scenes.order2.noise);
  assets.tunnel1 = combineTables(scenes.order1, scenes.inter2);   // loops 1 + 2
  assets.blurzoom = combineTables(scenes.order2, scenes.inter4);  // loops 3 + 4
  if (scenes.inter5 && scenes.inter6) assets.loops = combineTables(scenes.inter5, scenes.inter6);
  assets.l5mesh = meshFromBin(l5mesh);
  assets.l5page8 = l5page8;
  assets.l5flag = l5flag;
  assets.l6mesh = meshFromBin(l6mesh);
  assets.l6page3 = l6page3;
  assets.l6page9 = l6page9;
  assets.l6flag = l6flag;
  // order 4's assets: the two crossfade pages, the four starfield tables and the 4,000-word band
  // map (re/mkorder4data.py), plus the noise table, which is the demo's Watcom rand() from 1
  assets.o4s15 = o4s15;
  assets.o4s16 = o4s16;
  assets.o4tables = new Int16Array(o4star.buffer, o4star.byteOffset, o4star.length >> 1);
  assets.o4bandmap = new Int16Array(o4map.buffer, o4map.byteOffset, o4map.length >> 1);
  assets.noise4 = watcomNoise();
  assets.o5map = o5map;
  assets.o5mapTail = (scenes.order5 && scenes.order5.mapTail)
    ? await getBin('data/order5/map_tail.bin') : null;
  assets.o5blit = o5blit;
  assets.o5source = o5source;             // 0x7f2a28, order 7 phase A's zoom page
  assets.o5plate = o5plate;
  assets.o5tables = o5mcube;
  if (scenes.order6) {                                // its page, strip and glow pages
    const [o6page, o6strip, o6ramp, o6glowA, o6glowB, o6sine] = await Promise.all([
      getBin('data/order6/page.bin'), getBin('data/order6/strip.bin'),
      getBin('data/order6/ramp.bin'), getBin('data/order6/glowA.bin'),
      getBin('data/order6/glowB.bin'), getBin('data/order6/sine.bin'),
    ]);
    assets.o6page = o6page;
    assets.o6strip = o6strip;
    assets.o6ramp = o6ramp;
    assets.o6glowA = o6glowA;
    assets.o6glowB = o6glowB;
    assets.o6sine = o6sine;                            // 0x843927, order 4's last table
  }
  // order 7's sequence (one continuous run of the demo's order 7, re/o7seq.py) and the blocks
  // its three phases read; its own band sine table is 0x843927 at the load state
  const [o7seq, o7sprite, o7terrain, o7sine, o7sA, o7sB, o7aA, o7aB, o7pA, o7pB,
    o7page17, o7picA, o7picB, o7picC, o7picD, o7plate, o7ramp] = await Promise.all([
    fetch('data/order7/timeline.json').then((r) => (r.ok ? r.json() : null)),
    getBin('data/order7/sprite.bin'), getBin('data/order7/terrain.bin'),
    getBin('data/order7/sine.bin'),
    getBin('data/order7/scriptA.bin'), getBin('data/order7/scriptB.bin'),
    getBin('data/order7/addA.bin'), getBin('data/order7/addB.bin'),
    getBin('data/order7/plateA.bin'), getBin('data/order7/plateB.bin'),
    getBin('data/order7c/page17.bin'),
    getBin('data/order7c/picA.bin'), getBin('data/order7c/picB.bin'),
    getBin('data/order7c/picC.bin'), getBin('data/order7c/picD.bin'),
    getBin('data/order7c/plate.bin'), getBin('data/order7c/ramp.bin'),
  ]);
  if (o7seq && o7seq.length) {
    assets.o7seq = o7seq;
    assets.o7 = {
      sprite: o7sprite, terrain: o7terrain, sine: o7sine,
      scriptA: o7sA, scriptB: o7sB, addA: o7aA, addB: o7aB,
      plateA: o7pA, plateB: o7pB,
      page17: o7page17, picA: o7picA, picB: o7picB, picC: o7picC, picD: o7picD,
      plate: o7plate, ramp: o7ramp,
    };
  }
  // order 8's ending: its own continuous run (re/o8probe.py), the two mesh tables, the two
  // credit pages and their palettes
  const [o8seq, o8meshA, o8meshB, o8textA, o8textB, o8tailA, o8tailB, o8palD8, o8palDc]
    = await Promise.all([
      fetch('data/order8/timeline.json').then((r) => (r.ok ? r.json() : null)),
      getBin('data/order8/meshA.bin'), getBin('data/order8/meshB.bin'),
      getBin('data/order8/textA.bin'), getBin('data/order8/textB.bin'),
      getBin('data/order8/textA_tail.bin'), getBin('data/order8/textB_tail.bin'),
      getBin('data/order8/pal_d8.bin'), getBin('data/order8/pal_dc.bin'),
    ]);
  if (o8seq && o8seq.length && assets.o7) {
    assets.o8seq = o8seq;
    assets.o8 = {
      meshA: o8meshA, meshB: o8meshB, textA: o8textA, textB: o8textB,
      textATail: o8tailA, textBTail: o8tailB, palD8: o8palD8, palDc: o8palDc,
    };
    // what order 8 inherits from order 7's dispatch loop: its palette walk over the measured
    // order-7 timeline (the pair converged, the flag set at the last pass)
    assets.o8entry = order7PaletteAfter(assets.o7seq, { palD8: o8palD8, palDc: o8palDc });
  }
}

let assetsLoading = null;
function loadAssetsOnce() {
  return (assetsLoading ||= loadAssets());
}

function setMode(next) {
  if (![...PORT_ORDERS, 'seq'].includes(next)) return;
  partSelect.value = next;
  mode = next;
  pos = 0;
  restartClock();
  musicSeek();                                  // the new part starts at its own section
  if (!assets) {
    modenote.textContent = 'loading the port...';
    loadAssetsOnce()
      .then(() => {
        port = selectPort(next); modenote.textContent = '';
        status.textContent = PORT_STATUS;
        draw();
      })
      .catch((e) => {
        modenote.textContent = '';
        status.textContent = 'could not load the port: ' + e.message;
      });
    return;
  }
  port = selectPort(next);
  draw();
}

playBtn.addEventListener('click', () => setPlaying(!playing));
bigBtn.addEventListener('click', () => setPlaying(true));
partSelect.addEventListener('change', () => setMode(partSelect.value));
let seekTimer = 0;
seek.addEventListener('input', () => {
  const a = rangeStart(), b = rangeEnd();
  setPos(a + (Number(seek.value) / 1000) * (b - a));
  clearTimeout(seekTimer);
  if (!port || !(port.seekSlow || port.id === 'all orders')) {
    draw();                                     // cheap: keep the drag live
    musicSeek();
  } else {
    modenote.textContent = 'seeking...';        // visible at once: the draw below is deferred
    seekTimer = setTimeout(() => { draw(); musicSeek(); }, 80);   // one seek per drag, not 60
  }
});
addEventListener('keydown', (e) => {
  if (e.code === 'Space') { e.preventDefault(); setPlaying(!playing); }
  if (e.code === 'ArrowRight') { e.preventDefault(); setPos(pos + 200); draw(); musicSeek(); }
  if (e.code === 'ArrowLeft') { e.preventDefault(); setPos(pos - 200); draw(); musicSeek(); }
  if (e.code === 'Home') { e.preventDefault(); setPos(rangeStart()); draw(); musicSeek(); }
  if (e.code === 'End') { e.preventDefault(); setPos(rangeEnd()); draw(); musicSeek(); }
  if (e.code === 'KeyM') { muted = !muted; applyVolume(); }
});

setMode('seq');                            // start on the all-orders timeline: the whole demo
