// node tools/perf.mjs [BASE_URL] : how fast the player draws, in muted headless Firefox.
//   1. for each scene (every loop of every order) seek there, play SECS seconds (default 3) and
//      report pictures per second (animation frames that painted), the distinct presents shown,
//      and the ms the page's thread spends per picture (mean, 95 %, worst),
//   2. first-jump times: the page is reloaded, one cold seek per part on the all-orders
//      timeline, from the start to the end of that part (the longest replay the part has).
// SECS=, ONLY=play|jump, LOAD is printed with the results: the numbers move with the machine's
// load.  Headless Firefox refreshes at 60 Hz, so 60 pictures/s is the ceiling here.
import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';

const ROOT = new URL('../', import.meta.url).pathname;
const SECS = Number(process.env.SECS || 3), ONLY = process.env.ONLY || '';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.wasm': 'application/wasm' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
    res.writeHead(404); res.end(); return;
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = process.argv[2] || `http://127.0.0.1:${server.address().port}/`;

// a port nobody listens on: another Firefox may hold one of them
const isFree = (p) => new Promise((r) => {
  const s = http.createServer().once('error', () => r(false)).listen(p, '127.0.0.1', () => s.close(() => r(true)));
});
let port; do port = 9700 + Math.floor(Math.random() * 90); while (!await isFree(port));
const prof = fs.mkdtempSync(path.join(os.homedir(), 'snap/firefox/common/ffperf-'));
fs.writeFileSync(path.join(prof, 'user.js'),
  'user_pref("browser.shell.checkDefaultBrowser", false);\nuser_pref("media.volume_scale", "0.0");\n'
  + 'user_pref("media.autoplay.default", 0);\nuser_pref("media.autoplay.blocking_policy", 0);\n'
  + 'user_pref("media.autoplay.block-webaudio", false);\nuser_pref("privacy.reduceTimerPrecision", false);\n');
const ff = spawn('firefox', ['--headless', '--no-remote', '--profile', prof,
  `--remote-debugging-port=${port}`, '--width=1100', '--height=900'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, id = 0;
const pend = new Map();
const send = (method, params = {}) => new Promise((r) => {
  const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params }));
});
const load = () => os.loadavg().map((v) => v.toFixed(1)).join(' ');
let code = 0;
try {
  for (let i = 0; i < 100 && !ws; i++) {
    await sleep(300);
    try {
      const w = new WebSocket(`ws://127.0.0.1:${port}/session`);
      await new Promise((ok, ko) => { w.onopen = ok; w.onerror = ko; });
      ws = w;
    } catch { /* not up yet */ }
  }
  if (!ws) throw new Error('could not connect to firefox');
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); }
  };
  await send('session.new', { capabilities: {} });
  const ctx = (await send('browsingContext.getTree')).result.contexts[0].context;
  const ev = async (expression) => {
    const r = await send('script.evaluate', { expression, target: { context: ctx },
      awaitPromise: true, resultOwnership: 'none' });
    if (r.error || r.result?.type === 'exception') {
      throw new Error(r.message || r.result.exceptionDetails.text);
    }
    return r.result.result.value;
  };
  // The page's own functions are timed from outside: requestAnimationFrame's callback is the
  // player's tick (advance the scene + paint), putImageData marks a painted picture.
  const open = async () => {
    await send('browsingContext.navigate', { context: ctx, wait: 'complete',
      url: BASE + 'index.html?t=' + Date.now() });
    await ev(`(async () => {
      const note = document.getElementById('modenote');
      while (!/^all orders: order/.test(note.textContent)) await new Promise((r) => setTimeout(r, 50));
      const P = window.__perf = { paints: 0, ms: [], at: [], notes: new Set() };
      const put = CanvasRenderingContext2D.prototype.putImageData;
      CanvasRenderingContext2D.prototype.putImageData = function (...a) {
        P.paints++; P.at.push(performance.now()); return put.apply(this, a);
      };
      const raf = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (f) => raf((t) => {
        const n = P.paints, t0 = performance.now();
        f(t);
        if (P.paints > n) { P.ms.push(performance.now() - t0); P.notes.add(note.textContent); }
      });
      window.__settle = async () => {          // a seek is done when the note names the present
        const t0 = performance.now();
        await new Promise((r) => setTimeout(r, 90));        // the slider's 80 ms debounce
        const n = () => note.textContent;
        while (/seeking/.test(n())) await new Promise((r) => setTimeout(r, 5));
        return performance.now() - t0;
      };
      window.__slide = (pos) => {              // the slider with a fine step, so ms are exact
        const s = document.getElementById('seek');
        s.step = 'any'; s.value = String(pos * 1000);
        s.dispatchEvent(new Event('input'));
      };
    })()`);
  };
  const parts = async () => JSON.parse(await ev('JSON.stringify(window.__seqParts())'));

  const read = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, 'data', f), 'utf8'));
  const sc = read('scenes.json'), o7 = read('order7/timeline.json'), o8 = read('order8/timeline.json');
  const phase = (tl, name) => tl.find((m) => m.phase === name).ms - tl[0].ms;
  const SCENES = [                             // name, part, ms inside the part
    ['order 0', 'order0', 8000],
    ['order 1 (tunnel, loop 1)', 'order1', 6000],
    ['order 1 (tunnel, loop 2)', 'order1', sc.inter2.start_ms - sc.order1.start_ms + 4000],
    ['order 2 (blur/zoom, loop 3)', 'order2', 2000],
    ['order 2 (blur/zoom, loop 4)', 'order2', sc.inter4.start_ms - sc.order2.start_ms + 200],
    ['loops 5-6 (mesh 1)', 'loops', 5000],
    ['loops 5-6 (mesh 2)', 'loops', sc.inter6.start_ms - sc.inter5.start_ms + 5000],
    ['order 3 (mosaic)', 'order3', 7000],
    ['order 4 (starfield)', 'order4', 7000],
    ['order 5 (zooms, metaball)', 'order5', 7000],
    ['order 6 (tunnel screen)', 'order6', 9000],
    ...['A', 'B', 'loop1', 'loop2', 'loop3', 'dispatch']
      .map((p) => [`order 7 ${p}`, 'order7', phase(o7, p) + 2500]),
    ...['rows', 'end-a', 'end-b', 'end-c']
      .map((p) => [`order 8 ${p}`, 'order8', phase(o8, p) + 2500]),
  ];
  if (ONLY !== 'jump') {
    await open();
    const seq = await parts(), total = seq.at(-1).start + seq.at(-1).dur;
    console.log(`playing ${SECS} s per scene, load ${load()}`);
    console.log('scene                          pictures/s presents/s  ms/picture mean   95%  worst');
    for (const [name, part, at] of SCENES) {
      const p = seq.find((q) => q.id === part);
      const r = JSON.parse(await ev(`(async () => {
        const P = window.__perf;
        window.__slide(${(p.start + at) / total});
        await window.__settle();
        const btn = document.getElementById('play');
        btn.click();
        await new Promise((r) => setTimeout(r, 700));       // let the audio and the JIT start
        P.ms = []; P.at = []; P.notes = new Set();
        const t0 = performance.now();
        await new Promise((r) => setTimeout(r, ${SECS * 1000}));
        const dt = performance.now() - t0;
        const ms = P.ms.slice().sort((a, b) => a - b);
        const out = { fps: P.at.length / dt * 1000, shown: P.notes.size / dt * 1000,
          mean: ms.reduce((a, b) => a + b, 0) / ms.length,
          p95: ms[Math.floor(ms.length * 0.95)], max: ms.at(-1),
          note: document.getElementById('modenote').textContent };
        btn.click();
        return JSON.stringify(out);
      })()`));
      console.log(name.padEnd(30), r.fps.toFixed(1).padStart(9), r.shown.toFixed(1).padStart(10),
        r.mean.toFixed(2).padStart(16), r.p95.toFixed(1).padStart(6), r.max.toFixed(1).padStart(6),
        '  ' + r.note.slice(0, 60));
    }
  }
  if (ONLY !== 'play') {
    console.log(`first jumps on the all-orders timeline, each on a fresh page, load ${load()}`);
    for (const p of [...await (async () => { await open(); return parts(); })()]) {
      await open();
      const seq = await parts(), total = seq.at(-1).start + seq.at(-1).dur;
      const ms = await ev(`(async () => { window.__slide(${(p.start + p.dur - 1) / total});
        return window.__settle(); })()`);
      console.log(p.id.padEnd(10), `to its end: ${Math.round(ms)} ms (80 ms of them the slider's delay)`);
    }
  }
  console.log(`load at the end ${load()}`);
  await send('session.end');
} catch (e) {
  console.log('failed:', e.message);
  code = 1;
}
if (ws) ws.close();
ff.kill();
server.close();
await sleep(500);
fs.rmSync(prof, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
process.exit(code);
