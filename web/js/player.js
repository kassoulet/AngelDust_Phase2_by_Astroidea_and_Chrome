// Player for the angeldust2 page.  Two frame sources, switched with the buttons above the
// timeline:
//
//   * "captured frames": the PNGs the original produced under the Unicorn harness
//     (re/capture_site.py), at the virtual times recorded with them, in the demo's own palette;
//   * "JS port, order 0": web/js/scenes/order00.js rendering the first scene from the two
//     blocks it needs (data/order0/page.bin = archive call 10, palette.bin = call 1 expanded,
//     written by web/tools/mkorder0data.mjs) - the same code web/tools/test-scene0.mjs diffs
//     against the harness frames.
//
// The port keeps the original's present clock instead of replaying: the frame routine advances
// its frame time 0.2 per present, and the harness runs 2 presents per 19 ms tick during order 0,
// so the state at any moment is a pure function of the time -
//
//   k = floor(ms / 9.5),  t = ts[k] (float32 sum of 0.2, k times),  window = advance^k(0)
//
// with the tracker row from the libopenmpt position table in data/order0/itpos.json.  That clock
// reproduces the harness's 120 consecutive presents 350..469 (3.326 s to 4.464 s) frame for
// frame; order 0 runs 2,106 presents, to t = 421.2073.

import { levelForRow, stepTime, crossfade } from './effects/fade.js';
import { dither, advance } from './effects/noise.js';
import { Order0Scene } from './scenes/order00.js';

const canvas = document.getElementById('screen');
const ctx = canvas.getContext('2d');
const playBtn = document.getElementById('play');
const bigBtn = document.getElementById('big');
const seek = document.getElementById('seek');
const tcur = document.getElementById('tcur');
const tend = document.getElementById('tend');
const status = document.getElementById('status');
const modenote = document.getElementById('modenote');
const modeBtns = {
  capture: document.getElementById('m-capture'),
  port: document.getElementById('m-port'),
};

const W = 320, H = 200, NPIX = W * H;

// the original's present clock during order 0 (2 presents per 19 ms tick) and its length
const PORT_PRESENT_MS = 9.5;
const PORT_KMAX = 2106;

let frames = [];          // {img, ms}
let t0 = 0, t1 = 0;       // first / last capture time (ms)
let playing = false;
let pos = 0;              // current time in ms
let last = 0;             // performance.now() of the last tick
let mode = 'capture';
let port = null;          // {scene, rows, ts, offsets, lut, img, rgba}

const fmt = (ms) => {
  const s = ms / 1000;
  return Math.floor(s / 60) + ':' + (s % 60).toFixed(1).padStart(4, '0');
};

function drawCapture() {
  if (!frames.length) return;
  let lo = 0, hi = frames.length - 1;
  while (lo < hi) {                       // last frame at or before pos
    const mid = (lo + hi + 1) >> 1;
    if (frames[mid].ms <= pos) lo = mid; else hi = mid - 1;
  }
  ctx.drawImage(frames[lo].img, 0, 0, canvas.width, canvas.height);
}

// the tracker row at a time, from the libopenmpt table ([[ms, row], ...], ascending)
function rowAt(ms) {
  const rows = port.rows;
  let lo = 0, hi = rows.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (rows[mid][0] <= ms) lo = mid; else hi = mid - 1;
  }
  return rows[lo][1];
}

function drawPort() {
  const k = Math.min(PORT_KMAX, Math.max(0, Math.floor(pos / PORT_PRESENT_MS)));
  const row = rowAt(Math.min(pos, port.rows[port.rows.length - 1][0]));
  const t = port.ts[k];
  const level = levelForRow(row, t);
  const scene = port.scene;
  dither(scene.page, scene.noise, port.offsets[k], 1, scene.dithered);
  crossfade(scene.dithered, level, scene.pixels);
  const lut = port.lut, px = scene.pixels, rgba = port.rgba;
  for (let i = 0; i < NPIX; i++) rgba[i] = lut[px[i]];
  ctx.putImageData(port.img, 0, 0);
  modenote.textContent = 'order 0, present ' + k + ', row ' + row + ', level ' + level
    + ' (t ' + t.toFixed(3) + ')';
}

function draw() {
  if (mode === 'port') {
    if (!port) return;                    // still loading
    drawPort();
  } else {
    drawCapture();
  }
  tcur.textContent = fmt(pos - t0);
  seek.value = String(Math.round(((pos - t0) / (t1 - t0)) * 1000));
}

function tick(now) {
  if (!playing) return;
  pos += now - last;
  last = now;
  if (pos >= t1) { pos = t1; setPlaying(false); }
  draw();
  if (playing) requestAnimationFrame(tick);
}

function setPlaying(on) {
  playing = on;
  playBtn.textContent = on ? '\u23F8' : '\u25B6';
  bigBtn.hidden = on;
  if (on) {
    if (pos >= t1) pos = t0;
    last = performance.now();
    requestAnimationFrame(tick);
  }
}

async function loadPort() {
  const getBin = (url) => fetch(url).then((r) => {
    if (!r.ok) throw new Error(url + ' ' + r.status);
    return r.arrayBuffer();
  }).then((b) => new Uint8Array(b));
  const [page, palette, itpos] = await Promise.all([
    getBin('data/order0/page.bin'),
    getBin('data/order0/palette.bin'),
    fetch('data/order0/itpos.json').then((r) => r.json()),
  ]);
  const scene = Order0Scene.fromBuffers(page, palette);
  const ts = new Float32Array(PORT_KMAX + 1);        // 0x8764b0 after k presents
  const offsets = new Int32Array(PORT_KMAX + 1);     // noise window after k presents
  for (let k = 1; k <= PORT_KMAX; k++) {
    ts[k] = stepTime(ts[k - 1]);
    offsets[k] = advance(offsets[k - 1]);
  }
  const lut = new Uint32Array(256);                  // palette as the canvas wants it (ABGR)
  for (let i = 0; i < 256; i++) {
    lut[i] = 0xff000000 | (palette[3 * i + 2] << 16) | (palette[3 * i + 1] << 8) | palette[3 * i];
  }
  const img = new ImageData(W, H);
  port = { scene, rows: itpos.rows, ts, offsets, lut, img, rgba: new Uint32Array(img.data.buffer) };
}

function setMode(next) {
  mode = next;
  for (const [name, btn] of Object.entries(modeBtns)) btn.classList.toggle('on', name === next);
  if (next === 'port' && !port) {
    modenote.textContent = 'loading the port...';
    loadPort()
      .then(() => { modenote.textContent = ''; draw(); })
      .catch((e) => {
        modenote.textContent = '';
        status.textContent = 'could not load the port: ' + e.message;
      });
  }
  draw();
}

async function load() {
  const meta = await (await fetch('data/capture.json')).json();
  status.textContent = 'loading ' + meta.frames.length + ' captured frames...';
  frames = await Promise.all(meta.frames.map(async (f) => {
    const img = new Image();
    img.src = 'data/capture/' + f.file;
    await img.decode();
    return { img, ms: f.ms };
  }));
  t0 = frames[0].ms;
  t1 = frames[frames.length - 1].ms;
  pos = t0;
  tend.textContent = fmt(t1 - t0);
  status.textContent = meta.frames.length + ' frames captured from the original under the '
    + 'Unicorn harness (' + meta.palette + '), ' + fmt(t1 - t0) + ' of virtual time.';
  draw();
}

playBtn.addEventListener('click', () => setPlaying(!playing));
bigBtn.addEventListener('click', () => setPlaying(true));
modeBtns.capture.addEventListener('click', () => setMode('capture'));
modeBtns.port.addEventListener('click', () => setMode('port'));
seek.addEventListener('input', () => {
  pos = t0 + (Number(seek.value) / 1000) * (t1 - t0);
  draw();
});
addEventListener('keydown', (e) => {
  if (e.code === 'Space') { e.preventDefault(); setPlaying(!playing); }
  if (e.code === 'ArrowRight') { pos = Math.min(t1, pos + 200); draw(); }
  if (e.code === 'ArrowLeft') { pos = Math.max(t0, pos - 200); draw(); }
  if (e.code === 'Home') { pos = t0; draw(); }
  if (e.code === 'End') { pos = t1; draw(); }
});

load().catch((e) => { status.textContent = 'could not load the capture: ' + e.message; });
