// fftest.mjs's checks of the clock the pictures follow (js/clock.js, SmoothClock): at every
// refresh of a stretch of play, the picture on the canvas, that clock and the audio clock.
import fs from 'fs';
import os from 'os';
import { musicChecks, NEAR } from './ff-music.mjs';

const read = (f) => JSON.parse(fs.readFileSync(new URL('../data/' + f, import.meta.url), 'utf8'));
const sc = read('scenes.json'), o7 = read('order7/timeline.json'), o8 = read('order8/timeline.json');
const phase = (tl, name) => tl.find((m) => m.phase === name).ms - tl[0].ms;
const VGA = 70.086, SLOW = 2000 / 67, O6 = 1000 / 17.5;       // presents/s (see js/clock.js)
// name, part, ms inside the part, the demo's own presents/s there
const SPOTS = [
  ['order 0', 'order0', 8000, VGA],
  ['tunnel, loop 1', 'order1', 6000, VGA],
  ['tunnel, loop 2', 'order1', sc.inter2.start_ms - sc.order1.start_ms + 4000, VGA],
  ['blur/zoom, loop 3', 'order2', 2000, VGA],
  ['blur/zoom, loop 4', 'order2', sc.inter4.start_ms - sc.order2.start_ms + 200, VGA],
  ['mesh 1', 'loops', 5000, VGA],
  ['mesh 2', 'loops', sc.inter6.start_ms - sc.inter5.start_ms + 5000, VGA],
  ['order 3', 'order3', 5000, VGA],
  ['order 4', 'order4', 7000, SLOW], ['order 5', 'order5', 5000, SLOW],
  ['order 6', 'order6', 9000, O6],
  ...['A', 'B', 'loop1', 'loop2', 'loop3', 'dispatch']
    .map((p) => ['order 7 ' + p, 'order7', phase(o7, p) + 2500, VGA]),
  ...['rows', 'end-a', 'end-b', 'end-c']
    .map((p) => ['order 8 ' + p, 'order8', phase(o8, p) + 2500, VGA]),
];

// runs before the page's own code: the AudioContext as window.__audio, and one that stays silent
// while window.__holdAudio is set
export const AUDIO_HOOK = `() => { const Real = window.AudioContext;
  window.AudioContext = class extends Real {
    constructor(...a) { super(...a); window.__audio = this; if (window.__holdAudio) super.suspend(); }
    resume() { return window.__holdAudio ? Promise.resolve() : super.resume(); } }; }`;

const PAGE = `(() => {
  const canvas = document.getElementById('screen').getContext('2d'), bar = document.getElementById('seek');
  window.__hash = () => { const d = new Uint32Array(canvas.getImageData(0, 0, 320, 200).data.buffer);
    let h = 0; for (let i = 0; i < d.length; i++) h = Math.imul(h ^ d[i], 16777619); return h; };
  // every refresh for some seconds: [refresh time, smooth clock, audio clock, present, picture]
  window.__watch = (secs) => new Promise((done) => {
    const rows = [], end = performance.now() + secs * 1000;
    (function look(stamp) { const c = __clock();
      if (stamp) rows.push([stamp, c.pos, c.heard, c.present ?? c.picture, __hash()]);
      if (performance.now() < end) requestAnimationFrame(look); else done(rows); })(); });
  window.__jump = async (ms) => { const p = __seqParts().at(-1);
    bar.step = 'any'; bar.value = String(ms / (p.start + p.dur) * 1000); bar.dispatchEvent(new Event('input'));
    await new Promise((r) => setTimeout(r, 120));
    while (/seeking/.test(__clock().picture)) await new Promise((r) => setTimeout(r, 10)); };
})()`;

const signed = (rows) => rows.reduce((a, r) => a + r[1] - r[2], 0) / rows.length;
function summary(rows) {
  const secs = (rows.at(-1)[0] - rows[0][0]) / 1000, off = rows.map((r) => Math.abs(r[1] - r[2]));
  const count = (f) => rows.filter((r, i) => i && f(r, rows[i - 1])).length;
  return { refresh: (rows.length - 1) / secs, presents: count((r, q) => r[3] !== q[3]) / secs,
    pictures: count((r, q) => r[4] !== q[4]) / secs, back: count((r, q) => r[1] < q[1]),
    mean: off.reduce((a, b) => a + b, 0) / off.length, worst: Math.max(...off) };
}
const text = (s) => `clock ${s.mean.toFixed(1)} ms from the audio clock (worst ${s.worst.toFixed(1)}),`
  + ` ${s.back} steps back`;

export async function clockChecks({ ev, send, ctx, url, check, sleep, logs, musicOnly }) {
  const json = async (e) => {
    const v = await ev(`(async () => JSON.stringify(await ${e}))()`);
    if (typeof v !== 'string') throw new Error(e.slice(0, 60) + ': ' + JSON.stringify(v));
    return JSON.parse(v);
  };
  const click = () => ev("document.getElementById('play').click()");
  const open = async () => {
    await send('browsingContext.navigate', { context: ctx, url, wait: 'complete' });
    while (!await ev('!!(window.__seqParts && window.__seqParts())')) await sleep(200);
    await ev(PAGE);
  };
  await open();
  const parts = await json('__seqParts()');
  await click();
  await sleep(3000);
  // music minus picture in ms, by the samples really played (ff-music.mjs)
  const music = await musicChecks({ json, ev, click, check, sleep }), apart = async () => (await music()).off;
  if (musicOnly) return;

  // every scene: a new present at every refresh, as far as the demo has one; some again as jumps
  console.log(`     load ${os.loadavg()[0].toFixed(1)}`);
  let sum = 0, worst = 0;
  for (const [name, part, at, rate] of SPOTS) {
    await ev(`__jump(${parts.find((p) => p.id === part).start + at})`);
    await sleep(500);
    const rows = await json('__watch(3)'), s = summary(rows), want = Math.min(s.refresh, rate);
    await click();
    let equal = 0;
    const some = [0.8, 0.2, 0.5].map((f) => rows[Math.floor(f * rows.length)]);
    for (const r of some) if (await json(`(async () => { await __jump(${r[1]}); return __hash(); })()`) === r[4]) equal++;
    await click();
    sum += s.mean; worst = Math.max(worst, s.worst);
    check(s.presents > want * 0.95 && s.back === 0 && s.worst < 60 && equal === some.length,
      `${name}: ${s.presents.toFixed(1)} new presents/s (${s.pictures.toFixed(1)} different pictures) at`
      + ` ${s.refresh.toFixed(1)} refreshes/s, ${text(s)}; ${equal}/${some.length} equal a jump to their time`);
  }
  console.log(`     all scenes: ${(sum / SPOTS.length).toFixed(1)} ms from the audio clock on average,`
    + ` worst ${worst.toFixed(1)} ms`);

  // no drift, against the audio clock and the module
  await ev('__jump(20000)'); await sleep(1500);
  const a0 = await apart(), long = await json('__watch(40)'), a1 = await apart(), n = long.length >> 3;
  const from = signed(long.slice(0, n)), to = signed(long.slice(-n));
  check(Math.abs(from) < 10 && Math.abs(to) < 10 && Math.abs(to - from) < 5 && Math.abs(a0) < NEAR && Math.abs(a1) < NEAR,
    `40 s of play: ${from.toFixed(1)} ms from the audio clock at first, ${to.toFixed(1)} ms at the end;`
    + ` ${text(summary(long))}; music minus picture ${a0.toFixed(1)} -> ${a1.toFixed(1)} ms`);

  // pause holds the picture of its time, play goes on, a jump lands
  await click();
  const p = await json('({ t: __clock().pos, h: __hash() })');
  await ev('__jump(5000)');
  check(await json(`(async () => { await __jump(${p.t}); return __hash(); })()`) === p.h,
    `pause at ${(p.t / 1000).toFixed(3)} s: the picture a jump to that time shows`);
  await sleep(1500);
  for (const [what, act] of [['after play', "document.getElementById('play').click()"],
    ['after a jump ahead', '__jump(200000)'], ['after a jump back', '__jump(50000)']]) {
    const rows = await json(`(async () => { await ${act}; return __watch(2); })()`), s = summary(rows);
    const gone = rows.at(-1)[1] - rows[0][1], wall = rows.at(-1)[0] - rows[0][0], m = await apart();
    check(s.back === 0 && s.worst < 60 && Math.abs(gone - wall) < 50 && Math.abs(m) < NEAR,
      `${what}: ${(gone / 1000).toFixed(2)} s in ${(wall / 1000).toFixed(2)} s, ${text(s)},`
      + ` music minus picture ${m.toFixed(1)} ms`);
  }

  // a page nobody looks at gets hardly any refreshes: afterwards picture and module must agree
  const other = (await send('browsingContext.create', { type: 'tab' })).result.context;
  await send('browsingContext.activate', { context: other });
  await sleep(6000);
  const hidden = await ev('document.hidden'), t0 = (await json('__clock()')).pos;
  await send('browsingContext.activate', { context: ctx });
  let rows = await json('__watch(2)'), s = summary(rows), m = await apart();
  await send('browsingContext.close', { context: other });
  check(hidden === true && s.back === 0 && Math.abs(signed(rows.slice(-30))) < 25 && Math.abs(m) < NEAR,
    `6 s behind another tab (at ${(t0 / 1000).toFixed(1)} s): ${text(s)}, music minus picture ${m.toFixed(1)} ms`);

  // the sound stops and comes back: the picture goes on by the computer's clock, the module follows
  rows = await json(`(async () => { const w = __watch(4); await __audio.suspend();
    setTimeout(() => __audio.resume(), 1500); return w; })()`);
  s = summary(rows); m = await apart();
  check(s.back === 0 && s.worst < 130 && Math.abs(m) < NEAR,
    `the sound stops for 1.5 s: ${text(s)}, music minus picture ${m.toFixed(1)} ms`);

  // the sound starts 3 s late
  await open();
  await ev('window.__holdAudio = true; __jump(30000)');
  await sleep(500);
  await click();
  await sleep(3000);
  const state = await ev('__audio.state');
  rows = await json('(() => { __holdAudio = false; __audio.resume(); return __watch(3); })()');
  s = summary(rows); m = await apart();
  check(state === 'suspended' && rows[0][1] > 32000 && s.back === 0 && s.worst < 60 && Math.abs(m) < NEAR,
    `the sound starts 3 s late (${state} at ${(rows[0][1] / 1000).toFixed(2)} s): ${text(s)},`
    + ` music minus picture ${m.toFixed(1)} ms`);
  await click();
  check(logs.filter((l) => /^error/.test(l)).length === 0, "no console errors in the clock's checks");
}
