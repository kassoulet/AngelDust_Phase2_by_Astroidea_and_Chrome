// node tools/fftest.mjs : the player in headless Firefox over WebDriver BiDi (this machine has
// no Chrome; tools/test-player.mjs needs it).  Serves web/ itself, then checks
//
//   * the pages load and their local links and images resolve,
//   * the default all-orders JS port: starts on order 0, black at the fade-in, a picture
//     at 90 %, 4:3 canvas, and no captured-frames mode in the page,
//   * orders 1, 2 and loops 5-6 (the two-loop passages): a seek lands on the table's present
//     and the canvas equals the node replay of that present,
//   * order 7 (the order with the measured per-present timeline): a time on the seek bar
//     shows the pass and row the timeline says that millisecond is, frame hashes are a pure
//     function of the time, play moves it and pause freezes it,
//   * the all-orders timeline ends in order 7,
//   * the clock the pictures follow (ff-clock.mjs),
//   * the music against the pictures, by the samples really played (ff-music.mjs),
//   * no console errors.
//
// Options: a live URL; --clock: the clock's and the music's checks only; --music: only the music's; --hz=144: a screen of that refresh rate.
//
// The expected pass for a time is computed from web/data/order7/timeline.json (re/fullrate.py),
// the same table the player reads.
import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import { loadTimeline, kAt as nodeKAt, replayFrames, paletteRGBA, frameRGBA } from './o7frame.mjs';
import { loadOrder8, kAt as o8kAt, replayOrder8, frameRGBA as o8frameRGBA } from './o8frame.mjs';
import { clockChecks, AUDIO_HOOK } from './ff-clock.mjs';
import { RECORD_HOOK } from './ff-music.mjs';
import { tunnelPort, blurzoomPort, loopsPort, kAt as o12kAt } from './o12frame.mjs';

const ROOT = new URL('../', import.meta.url).pathname;
const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.bin': 'application/octet-stream',
  '.png': 'image/png', '.it': 'audio/it',
};
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
    res.writeHead(404); res.end('not found'); return;
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const option = (name) => process.argv.find((a) => a.startsWith('--' + name));
const HZ = option('hz=') && Number(option('hz=').slice(5));
const BASE = process.argv.slice(2).find((a) => !a.startsWith('--')) || `http://127.0.0.1:${server.address().port}/`;   // or a live URL

// ---- the timeline the player ships ------------------------------------------------
const { tl, ms, passOf, end } = loadTimeline();
const total = ms.length;
const scenes = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/scenes.json'), 'utf8'));
// the module position each part must start at: its first present's time in the recorded run
const START = { order1: scenes.order1.start_ms, loops: scenes.inter5.start_ms, order7: tl[0].ms,
  order8: loadOrder8().tl[0].ms };
const startsAt = (offset, id) => Math.abs(offset - START[id] / 1000) < 0.002;
const kAt = (t) => nodeKAt(ms, t);
// the order-7 port replayed here from the shipped data, for the canvas comparison
const LUT = paletteRGBA();

// ---- Firefox ----------------------------------------------------------------------
// a port nobody listens on: another Firefox may hold one of them
const isFree = (p) => new Promise((r) => {
  const s = http.createServer().once('error', () => r(false)).listen(p, '127.0.0.1', () => s.close(() => r(true)));
});
let port; do port = 9900 + Math.floor(Math.random() * 90); while (!await isFree(port));
const snapDir = path.join(os.homedir(), 'snap/firefox/common');   // snap Firefox cannot see the host /tmp
const prof = fs.mkdtempSync(path.join(fs.existsSync(snapDir) ? snapDir : os.tmpdir(), 'ffprof-'));
fs.writeFileSync(path.join(prof, 'user.js'),
  'user_pref("browser.shell.checkDefaultBrowser", false);\nuser_pref("network.dns.disableIPv6", false);\n'
  + 'user_pref("media.autoplay.default", 0);\nuser_pref("media.volume_scale", "0.0");\nuser_pref("media.autoplay.blocking_policy", 0);\n'
  + 'user_pref("media.autoplay.block-webaudio", false);\n' + (HZ ? `user_pref("layout.frame_rate", ${HZ});\n` : ''));
const ff = spawn('firefox', ['--headless', '--no-remote', '--profile', prof,
  `--remote-debugging-port=${port}`, '--width=1100', '--height=900'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
for (let i = 0; i < 100 && !ws; i++) {
  await sleep(300);
  try {
    const w = new WebSocket(`ws://127.0.0.1:${port}/session`);
    await new Promise((ok, ko) => { w.onopen = ok; w.onerror = ko; });
    ws = w;
  } catch {}
}
if (!ws) { console.log('could not connect to firefox'); ff.kill(); server.close(); process.exit(1); }
let id = 0; const pend = new Map(), logs = [];
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); }
  else if (d.method === 'log.entryAdded') logs.push(d.params.level + ': ' + d.params.text);
};
const send = (method, params = {}) => new Promise((r) => {
  const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params }));
});
await send('session.new', { capabilities: {} });
await send('session.subscribe', { events: ['log.entryAdded'] });
await send('script.addPreloadScript', { functionDeclaration: AUDIO_HOOK });
await send('script.addPreloadScript', { functionDeclaration: RECORD_HOOK });
const ctx = (await send('browsingContext.getTree', {})).result.contexts[0].context;
const ev = async (expr) => {
  const r = await send('script.evaluate', {
    expression: expr, target: { context: ctx }, awaitPromise: true, resultOwnership: 'none',
  });
  if (r.error || r.result?.type === 'exception') {
    return { err: r.message || r.result?.exceptionDetails?.text };
  }
  const v = r.result.result;
  return v.type === 'undefined' || v.type === 'null' ? null : v.value;
};
const nav = (u) => send('browsingContext.navigate', { context: ctx, url: u, wait: 'complete' });
let fails = 0;
const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) fails++; };
const waitFor = async (expr, secs = 90) => {
  for (let i = 0; i < secs * 4; i++) { if (await ev(expr)) return true; await sleep(250); }
  return false;
};
const PX = `(() => {
  const d = document.getElementById('screen').getContext('2d').getImageData(0, 0, 320, 200).data;
  let s = 2166136261; const seen = new Set();
  for (let i = 0; i < 64000; i++) {
    seen.add(d[i*4]);
    s = (Math.imul(s ^ d[i*4], 16777619) ^ Math.imul(d[i*4+1], 31) ^ Math.imul(d[i*4+2], 7)) >>> 0;
  }
  return JSON.stringify({ n: seen.size, s: s });
})()`;
const px = async () => JSON.parse(await ev(PX));
const canvasBytes = async () => Buffer.from(await ev(`(() => {
  const d = document.getElementById('screen').getContext('2d').getImageData(0, 0, 320, 200).data;
  let s = ''; for (let i = 0; i < d.length; i += 8192) s += String.fromCharCode(...d.subarray(i, i + 8192));
  return btoa(s);
})()`), 'base64');
const seekTo = (v) => ev(`(() => { const s = document.getElementById('seek'); s.value = '${v}';
  s.dispatchEvent(new Event('input')); })()`);
const note = () => ev("document.getElementById('modenote').textContent");
// a long order-7 seek replays in slices and labels itself "seeking": wait for it to finish
const settled = () => waitFor("!document.getElementById('modenote').textContent.includes('seeking')", 120);
const clock = () => ev("document.getElementById('tcur').textContent");
const pickPart = (id) => ev(`(() => { const s = document.getElementById('part'); s.value = '${id}';`
  + ` s.dispatchEvent(new Event('change')); })()`);

if (!option('clock') && !option('music')) await siteChecks();
await clockChecks({ ev, send, ctx, url: BASE + 'index.html', check, sleep, logs,
  musicOnly: !!option('music') });

async function siteChecks() {
// ---- 1. the site pages ------------------------------------------------------------
for (const p of ['about.html', 'porting.html']) {
  await nav(BASE + p);
  const o = JSON.parse(await ev(`JSON.stringify({
    t: document.title, imgs: [...document.images].length,
    broken: [...document.images].filter((i) => !i.complete || !i.naturalWidth).map((i) => i.src),
    links: [...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href'))
      .filter((h) => !/^(https?:|#|\\?)/.test(h)) })`));
  const bad = [];
  for (const h of o.links) {
    const s = await fetch(new URL(h, BASE + p)).then((x) => x.status).catch(() => 0);
    if (s !== 200) bad.push(h + ':' + s);
  }
  check(o.broken.length === 0 && bad.length === 0,
    `${p}: "${o.t}", ${o.imgs} images, ${o.links.length} local links`
    + (o.broken.length ? ' broken images ' + o.broken.join(' ') : '')
    + (bad.length ? ' broken links ' + bad.join(' ') : ''));
}

// ---- 2. the player, default all-orders JS port -------------------------------------
await nav(BASE + 'index.html?t=' + Date.now());
const ready = await waitFor("/^all orders:/.test(document.getElementById('modenote').textContent)", 90);
check(ready, `player ready (the all-orders JS port starts: ${await note()})`);
check(await ev("document.getElementById('m-capture') === null"),
  'the page ships only the JS port (no captured-frames mode)');
const box = JSON.parse(await ev(`JSON.stringify(document.getElementById('screen').getBoundingClientRect())`));
check(Math.abs(box.width / box.height - 4 / 3) < 0.02,
  `canvas ${box.width.toFixed(0)}x${box.height.toFixed(0)}, aspect ${(box.width / box.height).toFixed(3)}`);
await seekTo(900);
await settled();
const capEnd = await px();
check(capEnd.n > 3, `all orders at 90 %: ${capEnd.n} distinct levels`);
await seekTo(0);
await settled();
const capStart = await px();
check(capStart.n === 1, `all orders at 0: ${capStart.n} distinct level (order 0 fade-in)`);

// ---- 3. order 7 on the measured timeline ------------------------------------------
check(await ev("document.getElementById('part').querySelector('option[value=order7]') !== null"),
  'order 7 is in the Part list');
await pickPart('order7');
const t7 = await waitFor("/^order 7,/.test(document.getElementById('modenote').textContent)", 90);
check(t7, `order 7 port reports its state: ${await note()}`);
// the end-of-timeline label must be order 7's own length, not the capture's 20.7 s
const secs = (s) => { const [m, r] = s.split(':'); return Number(m) * 60 + Number(r); };
const tend7 = await ev('document.getElementById("tend").textContent');
check(Math.abs(secs(tend7) - end / 1000) < 1,
  `order 7 timeline ends at ${tend7} (the order is ${(end / 1000).toFixed(1)} s)`);

// each seek slides to a thousandth of the timeline: the player should then show the present
// the measured timeline says that millisecond is, i.e. the pass recorded for it
const seeks = [];
for (const frac of [0.25, 0.5, 0.75]) {
  const k = Math.round(frac * (total - 1));
  const v = Math.round((ms[k] / end) * 1000);
  const pos = (v / 1000) * end;
  const kk = kAt(pos), passIdx = passOf[kk], m = tl[passIdx];
  const t0w = Date.now();
  await seekTo(v);
  await settled();
  seeks.push({ frac, v, kk, ms: Date.now() - t0w });
  const got = await note();
  const want = `order 7, ${m.phase}, row ${m.row}, pass ${passIdx + 1}`;
  check(got.startsWith(want), `seek ${(frac * 100).toFixed(0)} %: want "${want}", got "${got}"`);
}
// the canvas must be the port's own frame for that present: replay the same present in node
// from web/data and compare the RGBA byte for byte
const frames = replayFrames(tl, new Set(seeks.map((s) => s.kk)));
const hash = new Map();
for (const s of seeks) {
  await seekTo(s.v);
  await settled();
  const got = await canvasBytes();
  const { pixels, palette } = frames.get(s.kk);
  const exp = frameRGBA(pixels, palette ? paletteRGBA(palette) : LUT);
  let d = 0, first = -1;
  for (let i = 0; i < exp.length; i++) if (got[i] !== exp[i]) { d++; if (first < 0) first = i; }
  check(got.length === exp.length && d === 0,
    `seek ${(s.frac * 100).toFixed(0)} % (present ${s.kk}): canvas vs the node frame of that`
    + ` present - ${d === 0 ? 'identical' : d + ' bytes differ, first ' + first}`
    + ` (seek took ${s.ms} ms)`);
  hash.set(s.frac, await px());
}

// the frame is a pure function of the time: leave the mode, come back, seek to the same point
await pickPart('order0');
await pickPart('order7');
await waitFor("/^order 7,/.test(document.getElementById('modenote').textContent)", 90);
const v75 = Math.round((ms[Math.round(0.75 * (total - 1))] / end) * 1000);
await seekTo(v75);
await settled();
const again = await px();
check(hash.get(0.75).s === again.s && hash.get(0.75).n === again.n,
  `order 7 frame is a pure function of the time (${again.n} levels, hash ${again.s})`);

// a long seek (back to 50 %, which replays from the order's first pass) must not freeze the
// page: the replay runs in slices, so timers keep firing while it works
const resp = JSON.parse(await ev(`(async () => {
  const s = document.getElementById('seek');
  const t0 = performance.now();
  s.value = '500'; s.dispatchEvent(new Event('input'));
  const marks = [];
  for (let i = 0; i < 40; i++) {              // ~800 ms of polling while the seek replays
    const t = performance.now();
    await new Promise((r) => setTimeout(r, 20));
    marks.push(Math.round(performance.now() - t));
  }
  return JSON.stringify({ marks, elapsed: Math.round(performance.now() - t0) });
})()`));
check(Math.max(...resp.marks) < 250,
  `a long seek keeps the page responsive: over ${resp.elapsed} ms of polling, 20 ms timers took`
  + ` at most ${Math.max(...resp.marks)} ms`);
await settled();

// ---- 4. play / pause --------------------------------------------------------------
await seekTo(400);
await settled();
const playStart = await clock();
await ev("document.getElementById('play').click()");
await sleep(1500);
await ev("document.getElementById('play').click()");
const playEnd = await clock(), playPx = await px();
check(playStart !== playEnd, `play advances the clock: ${playStart} -> ${playEnd}`);
check(playPx.s !== hash.get(0.5).s || playEnd !== '0:00.0', 'play shows a frame');
await sleep(1000);
const pausePx = await px(), pauseClock = await clock();
check(pausePx.s === playPx.s && pauseClock === playEnd,
  `pause freezes clock ${pauseClock} and frame (hash ${pausePx.s})`);

// ---- 4b. the music ------------------------------------------------------------------
// AD2.IT through libopenmpt in an AudioWorklet.  A headless Firefox may have no audio device,
// so the module load and the offsets are always checked; the position advancing is checked
// only if the context is running.
const music = async () => JSON.parse(await ev('JSON.stringify(window.__music && window.__music())') || 'null');
const m0 = await music();
check(!!m0 && Math.abs(m0.duration - 279.851) < 0.05,
  `music: AD2.IT loaded through libopenmpt, duration ${m0 ? m0.duration : 'none'} s`);
check(!!m0 && startsAt(m0.offset, 'order7'),
  `music: order 7 starts at its own module position ${m0 ? m0.offset : 'none'} s`);
if (m0) {
  await ev("document.getElementById('mute').click()");
  const mm = await music();
  await ev("document.getElementById('mute').click()");
  const mu = await music();
  check(mm.gain === 0 && mu.gain > 0.5,
    `mute: gain ${mm.gain} muted, ${mu.gain.toFixed(2)} back`);
  await ev("(() => { const v = document.getElementById('vol'); v.value = '50';" +
    " v.dispatchEvent(new Event('input')); })()");
  const mv = await music();
  check(Math.abs(mv.gain - 0.5) < 0.01, `volume at 50 %: gain ${mv.gain.toFixed(2)}`);
  await ev("(() => { const v = document.getElementById('vol'); v.value = '100';" +
    " v.dispatchEvent(new Event('input')); })()");
}
await seekTo(250);
await settled();
const m2 = await music();
check(!!m2 && Math.abs(m2.target - (m2.offset + 0.25 * end / 1000)) < 0.5,
  `music: a seek moves the module target (${m2 ? m2.target : 'none'} s)`);
if (!m0 || m0.state !== 'running') {
  console.log('skip  music advances: the audio context is ' + (m0 ? m0.state : 'absent'));
} else {
  await ev("document.getElementById('play').click()");
  await sleep(1200);
  const m1 = await music();
  await ev("document.getElementById('play').click()");
  check(m1.pos > m2.target + 0.5,
    `music advances with playback: target ${m2.target.toFixed(2)} -> ${m1.pos.toFixed(2)} s`);
}

// ---- 5. the all-orders timeline ----------------------------------------------------
await pickPart('seq');
const seqT = await waitFor("/^all orders:/.test(document.getElementById('modenote').textContent)", 120);
check(seqT, `all-orders timeline starts: ${await note()}`);
await seekTo(0);
await settled();
check(/^all orders: order 0,/.test(await note()), `at 0 %: ${await note()}`);
await seekTo(1000);
await settled();
const seqEnd = await note();
// the timeline now runs through order 8 (or ends in order 7 if its data is missing)
check(/^all orders: order [78],/.test(seqEnd),
  `at 100 % the timeline is in order 8: ${seqEnd}`);
const mseq = await music();
check(!!mseq && startsAt(mseq.offset, 'order8'),
  `music: the sequence plays order 8's own section (${mseq ? mseq.offset : 'none'} s)`);
// a time inside one part of the all-orders timeline uses that part's offset + the local time
await seekTo(100);
await settled();
const mMid = await music();
check(!!mMid && mMid.part === 'order1'
  && Math.abs(mMid.target - (mMid.offset + mMid.local / 1000)) < 0.05
  && startsAt(mMid.offset, 'order1'),
  `music: all orders at 10 % follows order 1's section (part ${mMid && mMid.part},`
  + ` offset ${mMid && mMid.offset}, local ${mMid && mMid.local}, target ${mMid && mMid.target})`);
await seekTo(1000);
// the all-orders timeline must draw order 8 with each frame's own display palette, as the
// order-8 mode does (it used to fall back to order 0's table on the whole ending)
{
  const o8 = loadOrder8();
  const parts = await ev('JSON.stringify(window.__seqParts && window.__seqParts())');
  const p8 = parts && JSON.parse(parts).find((p) => p.id === 'order8');
  check(!!p8, `all orders: the timeline has an order-8 part (${parts})`);
  if (p8) {
    const endMs = p8.start + p8.dur;
    for (const frac of [0.3, 0.9]) {
      const want = p8.start + frac * p8.dur;
      const v = Math.ceil((want / endMs) * 1000);
      await seekTo(v);
      await settled();
      const local = Math.max(0, Math.min(p8.dur, (v / 1000) * endMs - p8.start));
      const k = o8kAt(o8.ms, local);
      const w = replayOrder8(k);
      const exp = o8frameRGBA(w.pixels, w.palette), got = await canvasBytes();
      let d = 0; for (let i = 0; i < exp.length; i++) if (got[i] !== exp[i]) d++;
      check(d === 0, `all orders, order 8 pass ${k + 1} (${o8.tl[k].phase}, row ${o8.tl[k].row}):`
        + ` canvas vs the node frame with its own palette - ${d} bytes differ (${await note()})`);
    }
  }
}
// a long seek inside a replayed passage (back into the tunnel, ~5 s of replay in node) must
// not freeze the page either: every port now replays in slices
await seekTo(1000);
await settled();
{
  const resp2 = JSON.parse(await ev(`(async () => {
    const s = document.getElementById('seek');
    const t0 = performance.now();
    s.value = '180'; s.dispatchEvent(new Event('input'));
    const marks = [];
    for (let i = 0; i < 40; i++) {
      const t = performance.now();
      await new Promise((r) => setTimeout(r, 20));
      marks.push(Math.round(performance.now() - t));
    }
    return JSON.stringify({ marks, elapsed: Math.round(performance.now() - t0) });
  })()`));
  await settled();
  const n = await note();
  check(Math.max(...resp2.marks) < 250 && /^all orders: order 1,/.test(n),
    `all orders: a seek from the end back into the tunnel keeps the page responsive (20 ms timers`
    + ` took at most ${Math.max(...resp2.marks)} ms over ${resp2.elapsed} ms) and lands: ${n}`);
}
await seekTo(1000);

// order 8's own mode: a pass of its recorded run, with the seek on the measured clock
{
  await pickPart('order8');
  await waitFor("/^order 8,/.test(document.getElementById('modenote').textContent)", 120);
  const n8 = await note();
  check(/^order 8, rows, row [0-9]+, pass 1$/.test(n8), `order 8 starts: ${n8}`);
  await seekTo(500);
  await settled();
  const n8b = await note();
  check(/^order 8, /.test(n8b) && n8b !== n8, `order 8 seek moves the pass: ${n8b}`);
  // the canvas must be the port's own frame, drawn with the frame's own palette (end-a expands
  // [0x8764d8], which is not order 0's table)
  const o8 = loadOrder8();
  const kk = o8kAt(o8.ms, 0.5 * o8.end);
  const diffRGBA = (got, exp) => {
    if (got.length !== exp.length) return `length ${got.length} vs ${exp.length}`;
    let d = 0, first = -1;
    for (let i = 0; i < exp.length; i++) if (got[i] !== exp[i]) { d++; if (first < 0) first = i; }
    return d === 0 ? 'identical' : d + ' bytes differ, first ' + first;
  };
  let w8 = replayOrder8(kk);
  check(diffRGBA(await canvasBytes(), o8frameRGBA(w8.pixels, w8.palette)) === 'identical',
    `order 8 at 50 % (pass ${kk + 1}): canvas vs the node frame of that pass - `
    + diffRGBA(await canvasBytes(), o8frameRGBA(w8.pixels, w8.palette)));
  // a pass whose row flashes the display palette white (rows 28-31): the palette path itself
  const wf = o8.tl.findIndex((m) => m.phase === 'rows' && m.row >= 28 && m.row <= 31);
  if (wf >= 0) {
    const v = Math.ceil((o8.ms[wf] / o8.end) * 1000);   // round up so kAt lands on wf itself
    await seekTo(v);
    await settled();
    const k2 = o8kAt(o8.ms, (v / 1000) * o8.end);
    w8 = replayOrder8(k2);
    const res = diffRGBA(await canvasBytes(), o8frameRGBA(w8.pixels, w8.palette));
    check(res === 'identical',
      `order 8 pass ${k2 + 1} (row ${o8.tl[k2].row}, white palette): canvas vs the node frame - ` + res);
  }
  await seekTo(500);
  await settled();
  const h1 = await px();
  await seekTo(0);
  await settled();
  await seekTo(500);
  await settled();
  const h2 = await px();
  check(h1.s === h2.s && h1.n === h2.n, 'order 8 replay is a pure function of the time');
}
// ---- orders 1 and 2: the two-loop passages (tunnel 1+2, blur/zoom 3+4) -------------
// The measured tables carry every present of both loops (re/fullrate.py); a seek must land on
// the table's present and the canvas must be the node replay of that present.
for (const [mode, label, makePort] of [
  ['order1', 'order 1', tunnelPort], ['order2', 'order 2', blurzoomPort],
  ['loops', 'loops 5-6', loopsPort],
]) {
  const port = makePort();
  const n = port.table.row.length;
  const endMs = port.table.ms[n - 1];
  await pickPart(mode);
  await waitFor(`/^${label},/.test(document.getElementById('modenote').textContent)`, 60);
  const tEnd = await ev('document.getElementById("tend").textContent');
  check(Math.abs(secs(tEnd) - endMs / 1000) < 0.1,
    `${label} is both loops: ${tEnd} (table ${(endMs / 1000).toFixed(1)} s, ${n} presents)`);
  for (const frac of [0.25, 0.5, 0.75, 0.9]) {
    const v = Math.round(frac * 1000);
    const k = o12kAt(port.table, (v / 1000) * endMs);
    await seekTo(v);
    await settled();
    const got = await note();
    const want = `${label}, present ${k}, row ${port.table.row[k]}`;
    check(got.startsWith(want), `${label} seek ${(frac * 100).toFixed(0)} %: want "${want}", got "${got}"`);
    const exp = frameRGBA(port.render(k), LUT);
    const gotB = await canvasBytes();
    let d = 0, first = -1;
    for (let i = 0; i < exp.length; i++) if (gotB[i] !== exp[i]) { d++; if (first < 0) first = i; }
    check(gotB.length === exp.length && d === 0,
      `${label} seek ${(frac * 100).toFixed(0)} % (present ${k}${k < port.table.split ? ', loop A' : ', loop B'}):`
      + ` canvas vs the node frame - ${d === 0 ? 'identical' : d + ' bytes differ, first ' + first}`);
  }
  if (mode === 'loops') {
    const ml = await music();
    check(!!ml && startsAt(ml.offset, 'loops'),
      `music: loops 5-6 starts at its own module position ${ml ? ml.offset : 'none'} s`);
  }
}
// order 5's whole order
{
  await pickPart('order5');
  await waitFor("/^order 5,/.test(document.getElementById('modenote').textContent)", 60);
  const t5 = await ev('document.getElementById("tend").textContent');
  check(Math.abs(secs(t5) - scenes.order5.ms.at(-1) / 1000) < 0.06, `order 5 is the whole order: ${t5}`);
  await seekTo(500);
  await settled();
  check(/^order 5, present [0-9]+, row [0-9]+/.test(await note()),
    `order 5 seek: ${await note()}`);
}
check(await ev('document.getElementById("modenote").textContent') !== '',
  'the timeline labels each moment with its order and pass');
}

const errs = logs.filter((l) => /^error/.test(l));
check(errs.length === 0, `console errors: ${errs.length}`
  + (errs.length ? '\n  ' + errs.slice(0, 8).join('\n  ') : ''));
console.log(fails ? `${fails} check(s) failed` : 'all checks passed');
await send('session.end');
ws.close(); ff.kill(); server.close();
fs.rmSync(prof, { recursive: true, force: true });
process.exit(fails ? 1 : 0);
