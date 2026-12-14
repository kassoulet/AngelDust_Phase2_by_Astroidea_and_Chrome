// node web/tools/test-player.mjs [URL] : drive the player in headless Chrome and check both
// frame sources (captured frames, JS port) with play / pause / seek.
//
// Start the page and the browser first:
//   cd web && python3 -m http.server 8765 &
//   google-chrome --headless=new --no-sandbox --remote-debugging-port=9222 \
//       --user-data-dir=/tmp/ad2/chrome about:blank &
//   node tools/test-player.mjs
// Screenshots go to /tmp/ad2/shots (SHOTS=<dir> overrides).
import fs from 'fs';
import { openBrowser } from './cdp.mjs';

const URL = process.argv[2] || 'http://127.0.0.1:8765/index.html';
const SHOTS = process.env.SHOTS || '/tmp/ad2/shots';
fs.mkdirSync(SHOTS, { recursive: true });

let bad = 0;
const ok = (name, cond, extra = '') => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${extra ? ' - ' + extra : ''}`);
  if (!cond) bad++;
};

const distinct = (px) => new Set(px).size;
const sum = (px) => px.reduce((a, v) => (a + v) % 1e9, 0);

const page = await openBrowser('about:blank');
await page.goto(URL + (URL.includes('?') ? '&' : '?') + 't=' + Date.now());   // no stale HTML/JS
await page.waitFor('/frames captured/.test(document.getElementById("status").textContent)');

const status = await page.eval('document.getElementById("status").textContent');
ok('capture loaded', /frames captured/.test(status), status.slice(0, 90));

// -- captured frames ---------------------------------------------------------
// the first captured frame is the fade-in at level 255, i.e. black, so look at the end of
// the capture first and at the start only for the play check
await page.eval(`(() => { const s = document.getElementById('seek'); s.value = '900';
  s.dispatchEvent(new Event('input')); })()`);
const cap0 = await page.pixels();
await page.shot(SHOTS + '/capture-end.png');
ok('capture frame is not blank', distinct(cap0) > 3, distinct(cap0) + ' distinct colours');
await page.eval(`(() => { const s = document.getElementById('seek'); s.value = '0';
  s.dispatchEvent(new Event('input')); })()`);
const capStart = await page.pixels();
ok('the capture starts black (fade-in)', distinct(capStart) === 1, distinct(capStart) + ' colours');

// play for a moment, the picture must change (the fade-in is running)
await page.click('#play');
await new Promise((r) => setTimeout(r, 1200));
await page.click('#play');
const cap1 = await page.pixels();
await page.shot(SHOTS + '/capture-play.png');
ok('capture plays', sum(cap0) !== sum(cap1));

// seek to 90 %: the fade is nearly finished, so the frame must be much brighter
await page.eval(`(() => { const s = document.getElementById('seek'); s.value = '900';
  s.dispatchEvent(new Event('input')); })()`);
const cap2 = await page.pixels();
await page.shot(SHOTS + '/capture-seek.png');
const bright = (px) => px.reduce((a, v) => a + (v & 255), 0) / px.length;
ok('capture seek changes the frame', sum(cap1) !== sum(cap2),
  `mean at seek ${bright(cap2).toFixed(1)} vs ${bright(cap1).toFixed(1)}`);
ok('seek shows a brighter frame', bright(cap2) > bright(cap1));

// -- the JS port, order 0 ----------------------------------------------------
await page.click('#m-order0');
await page.waitFor('/present \\d+/.test(document.getElementById("modenote").textContent)');
const note = await page.eval('document.getElementById("modenote").textContent');
ok('port mode reports state', /present \d+/.test(note), note);
const port0 = await page.pixels();
await page.shot(SHOTS + '/port-seek.png');
ok('port starts black like the capture (fade-in)', distinct(port0) === 1, distinct(port0) + ' colours');
await page.eval(`(() => { const s = document.getElementById('seek'); s.value = '900';
  s.dispatchEvent(new Event('input')); })()`);
const portBright = await page.pixels();
ok('port frame is not blank at 90 %', distinct(portBright) > 3, distinct(portBright) + ' distinct colours');
ok('port differs from the capture at the same time', sum(port0) !== sum(cap2));

// the port frame must be deterministic: leave the mode and come back
await page.click('#m-capture');
await page.click('#m-order0');
await page.waitFor('/present \\d+/.test(document.getElementById("modenote").textContent)');
const port0b = await page.pixels();
ok('port frame is a pure function of the time', sum(port0) === sum(port0b));

// seek changes the port's present/row and the pixels
const before = await page.eval('document.getElementById("modenote").textContent');
await page.eval(`(() => { const s = document.getElementById('seek'); s.value = '100';
  s.dispatchEvent(new Event('input')); })()`);
const port1 = await page.pixels();
const after = await page.eval('document.getElementById("modenote").textContent');
await page.shot(SHOTS + '/port-seek2.png');
ok('port seek moves the present', before !== after, after);
ok('port seek changes the frame', sum(portBright) !== sum(port1));

// play the port for a bit: it must animate
await page.eval(`(() => { const s = document.getElementById('seek'); s.value = '500';
  s.dispatchEvent(new Event('input')); })()`);
await page.click('#play');
await new Promise((r) => setTimeout(r, 1000));
await page.click('#play');
const port2 = await page.pixels();
await page.shot(SHOTS + '/port-play.png');
ok('port animates', sum(port1) !== sum(port2));

// -- the JS ports of orders 1-4 ----------------------------------------------
// order 4 stays hidden until its presents have been dumped from the demo's own timeline
// (re/o4run.py + node tools/mkscenes.mjs); the test covers it only when the data is there.
const portIds = ['order1', 'order2', 'order3'];
if (await page.eval('!document.getElementById("m-order4").hidden')) portIds.push('order4');
if (await page.eval('!document.getElementById("m-order5").hidden')) portIds.push('order5');
if (await page.eval('!document.getElementById("m-order6").hidden')) portIds.push('order6');
for (const id of portIds) {
  await page.click('#m-' + id);
  await page.waitFor(`/present \\d+/.test(document.getElementById("modenote").textContent)`);
  const note1 = await page.eval('document.getElementById("modenote").textContent');
  ok(`${id} reports its state`, /present \d+/.test(note1), note1);
  const f0 = await page.pixels();
  await page.shot(SHOTS + '/' + id + '0.png');
  if (id === 'order4') {
    // this order opens on the brightness flash at 0x40648e: (0x10 - row) << 4 over the whole
    // frame, so its first presents are pure white
    ok(`${id} starts on the white flash`, distinct(f0) === 1, distinct(f0) + ' distinct colours');
  } else {
    ok(`${id} frame is not blank`, distinct(f0) > 3, distinct(f0) + ' distinct colours');
  }
  await page.eval(`(() => { const s = document.getElementById('seek'); s.value = '500';
    s.dispatchEvent(new Event('input')); })()`);
  const f1 = await page.pixels();
  const note2 = await page.eval('document.getElementById("modenote").textContent');
  await page.shot(SHOTS + '/' + id + '1.png');
  ok(`${id} seek moves the present`, note1 !== note2, note2);
  ok(`${id} seek changes the frame`, sum(f0) !== sum(f1));
  // seeking back to the same point must give the same frame (replay is deterministic)
  await page.eval(`(() => { const s = document.getElementById('seek'); s.value = '0';
    s.dispatchEvent(new Event('input')); })()`);
  const g0 = await page.pixels();
  await page.eval(`(() => { const s = document.getElementById('seek'); s.value = '500';
    s.dispatchEvent(new Event('input')); })()`);
  const g1 = await page.pixels();
  ok(`${id} replay is deterministic`, sum(f1) === sum(g1) && sum(f0) === sum(g0));
}

// -- the JS port, order 7: the measured per-present timeline ------------------
// order 7 is one sequence of loop passes whose presents are not evenly spaced, so the seek
// bar maps a measured millisecond to the pass the demo was in then (timeline.json, re/o7seq.py)
if (await page.eval('!document.getElementById("m-order7").hidden')) {
  const tl = JSON.parse(fs.readFileSync(new URL('../data/order7/timeline.json', import.meta.url), 'utf8'));
  const ms = [], passOf = [];
  const base = tl[0].ms;
  tl.forEach((m, i) => { for (let j = 0; j < m.presents; j++) { ms.push(m.ms - base); passOf.push(i); } });
  const end = ms[ms.length - 1];
  const kAt = (t) => {
    if (t <= ms[0]) return 0;
    let lo = 0, hi = ms.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (ms[mid] <= t) lo = mid; else hi = mid - 1; }
    return lo;
  };
  await page.click('#m-order7');
  await page.waitFor('/^order 7,/.test(document.getElementById("modenote").textContent)');
  ok('order 7 reports its state', /^order 7, /.test(await page.eval('document.getElementById("modenote").textContent')),
    await page.eval('document.getElementById("modenote").textContent'));
  const tend7 = await page.eval('document.getElementById("tend").textContent');
  ok('order 7 timeline shows its own length', tend7 === '1:07.5', tend7);
  const hashes = [];
  for (const frac of [0.25, 0.5, 0.75]) {
    const k = Math.round(frac * (ms.length - 1));
    const v = Math.round((ms[k] / end) * 1000);
    const idx = passOf[kAt((v / 1000) * end)], m = tl[idx];
    await page.eval(`(() => { const s = document.getElementById('seek'); s.value = '${v}';
      s.dispatchEvent(new Event('input')); })()`);
    await page.waitFor('!document.getElementById("modenote").textContent.includes("seeking")');
    const got = await page.eval('document.getElementById("modenote").textContent');
    ok(`order 7 seek ${(frac * 100).toFixed(0)} % shows the timeline's pass`,
      got.startsWith(`order 7, ${m.phase}, row ${m.row}, pass ${idx + 1}`), got);
    hashes.push(await page.pixels());
  }
  await page.shot(SHOTS + '/order7.png');
  const v50 = Math.round((ms[Math.round(0.5 * (ms.length - 1))] / end) * 1000);
  await page.eval(`(() => { const s = document.getElementById('seek'); s.value = '${v50}';
    s.dispatchEvent(new Event('input')); })()`);
  await page.waitFor('!document.getElementById("modenote").textContent.includes("seeking")');
  ok('order 7 frame is a pure function of the time', sum(hashes[1]) === sum(await page.pixels()));
}

// -- all ported orders on one timeline ---------------------------------------
await page.click('#m-seq');
await page.waitFor(`/present \\d+/.test(document.getElementById("modenote").textContent)`);
const seqNote = await page.eval('document.getElementById("modenote").textContent');
ok('sequence starts with order 0', /order 0, present \d+/.test(seqNote), seqNote);
const seq0 = await page.pixels();
await page.shot(SHOTS + '/seq-start.png');
// 44 % of the timeline: order 0 is ~20 s (2,106 presents) and order 1 follows it
await page.eval(`(() => { const s = document.getElementById('seek'); s.value = '440';
  s.dispatchEvent(new Event('input')); })()`);
const seqNoteMid = await page.eval('document.getElementById("modenote").textContent');
const seq1 = await page.pixels();
await page.shot(SHOTS + '/seq-mid.png');
ok('sequence seek lands in order 1', /order 1, present \d+/.test(seqNoteMid), seqNoteMid);
ok('sequence seek moves to a later order', seqNoteMid !== seqNote, seqNoteMid);
ok('sequence seek changes the frame', sum(seq0) !== sum(seq1));
await page.eval(`(() => { const s = document.getElementById('seek'); s.value = '1000';
  s.dispatchEvent(new Event('input')); })()`);
await page.waitFor('!document.getElementById("modenote").textContent.includes("seeking")');
const seqNoteEnd = await page.eval('document.getElementById("modenote").textContent');
const lastOrder = await page.eval('!document.getElementById("m-order7").hidden') ? 'order 7'
  : portIds.includes('order6') ? 'order 6'
  : portIds.includes('order5') ? 'order 5'
  : portIds.includes('order4') ? 'order 4' : 'order 3';
// order 7 labels passes, the others presents
const endRe = lastOrder === 'order 7' ? /order 7, / : new RegExp(`${lastOrder}, present \\d+`);
ok(`sequence ends with ${lastOrder}`, endRe.test(seqNoteEnd), seqNoteEnd);
await page.eval(`(() => { const s = document.getElementById('seek'); s.value = '0';
  s.dispatchEvent(new Event('input')); })()`);
const seqBack = await page.pixels();
ok('sequence seek back is deterministic', sum(seqBack) === sum(seq0));

// 4:3 aspect and integer scaling, as the CSS promises
const box = await page.eval(`(() => { const c = document.getElementById('screen');
  const b = c.getBoundingClientRect();
  return { w: b.width, h: b.height, cw: c.width, ch: c.height }; })()`);
ok('canvas keeps 4:3', Math.abs(box.w / box.h - 4 / 3) < 0.02, `${box.w}x${box.h}`);

const errs = page.consoleErrors();
ok('no console errors', errs.length === 0, errs.slice(0, 3).join(' | '));
await page.close();
console.log(bad ? `${bad} check(s) failed` : 'all checks passed');
process.exit(bad ? 1 : 0);
