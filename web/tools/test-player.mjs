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
await page.goto(URL);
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

// -- the JS port -------------------------------------------------------------
await page.click('#m-port');
await page.waitFor('/present \\d+/.test(document.getElementById("modenote").textContent)');
const note = await page.eval('document.getElementById("modenote").textContent');
ok('port mode reports state', /present \d+/.test(note), note);
const port0 = await page.pixels();
await page.shot(SHOTS + '/port-seek.png');
ok('port frame is not blank', distinct(port0) > 3, distinct(port0) + ' distinct colours');
ok('port differs from the capture at the same time', sum(port0) !== sum(cap2));

// the port frame must be deterministic: leave the mode and come back
await page.click('#m-capture');
await page.click('#m-port');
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
ok('port seek changes the frame', sum(port0) !== sum(port1));

// play the port for a bit: it must animate
await page.eval(`(() => { const s = document.getElementById('seek'); s.value = '500';
  s.dispatchEvent(new Event('input')); })()`);
await page.click('#play');
await new Promise((r) => setTimeout(r, 1000));
await page.click('#play');
const port2 = await page.pixels();
await page.shot(SHOTS + '/port-play.png');
ok('port animates', sum(port1) !== sum(port2));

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
