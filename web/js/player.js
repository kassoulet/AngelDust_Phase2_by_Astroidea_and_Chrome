// Player for the captured golden frames (data/capture.json + data/capture/*.png).
//
// Only the first scene has a readable port so far (js/scenes/order00.js), and it is not wired
// into this player, so this plays the frames the original produced under the Unicorn harness
// (re/capture_site.py), at the virtual times recorded with them.  Each PNG is an 8-bit index frame with the demo's own 256-entry colour table (the
// table at 0x864a68 that 0x4090cb expands into its 32bpp DIB) embedded as a palette.

const canvas = document.getElementById('screen');
const ctx = canvas.getContext('2d');
const playBtn = document.getElementById('play');
const bigBtn = document.getElementById('big');
const seek = document.getElementById('seek');
const tcur = document.getElementById('tcur');
const tend = document.getElementById('tend');
const status = document.getElementById('status');

let frames = [];          // {img, ms}
let t0 = 0, t1 = 0;       // first / last capture time (ms)
let playing = false;
let pos = 0;              // current time in ms
let last = 0;             // performance.now() of the last tick

const fmt = (ms) => {
  const s = ms / 1000;
  return Math.floor(s / 60) + ':' + (s % 60).toFixed(1).padStart(4, '0');
};

function draw() {
  if (!frames.length) return;
  let lo = 0, hi = frames.length - 1;
  while (lo < hi) {                       // last frame at or before pos
    const mid = (lo + hi + 1) >> 1;
    if (frames[mid].ms <= pos) lo = mid; else hi = mid - 1;
  }
  ctx.drawImage(frames[lo].img, 0, 0, canvas.width, canvas.height);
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

async function load() {
  const meta = await (await fetch('data/capture.json')).json();
  status.textContent = 'loading ' + meta.frames.length + ' captured frames…';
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
