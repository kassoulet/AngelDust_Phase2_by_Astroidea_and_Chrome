// node web/tools/test-musicseek.mjs : where the music is after a jump, by the samples the player's own
// worklet puts out (nodemusic.mjs), against an uninterrupted rendering of the module.  ROUGH=1 uses the
// worklet's old jump (setPos), which goes to the next row.
import { NodeMusic, wholeSong, timeOf } from './nodemusic.mjs';

let fails = 0;
const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) fails++; };
for (const rate of [48000, 44100]) {
  const whole = wholeSong(rate), m = new NodeMusic(rate);
  let worst = 0, sum = 0, like = 1, slow = 0, told = 0, n = 0;
  m.play(rate);
  for (let t = 0.013; t < 271; t += 7.919) {
    // asked for in the past, as the page's message arrives late: the music must be ahead by that much
    const late = 0.03;
    if (process.env.ROUGH) m.send('setPos', t); else m.send('setPosAt', { pos: t, at: m.time - late });
    const want = process.env.ROUGH ? t : t + late, t0 = performance.now();
    const first = m.play(128), ms = performance.now() - t0, from = m.time - 128 / rate;
    const heard = new Float32Array(rate * 0.6); heard.set(first); heard.set(m.play(heard.length - 128).subarray(0, heard.length - 128), 128);
    const at = timeOf(heard, whole, rate, want), off = Math.abs(at.time - want) * 1000;
    if (process.env.V) console.log(t.toFixed(2), off.toFixed(2), at.like.toFixed(3), ms.toFixed(1));
    told = Math.max(told, Math.abs(m.last.pos - m.last.at - (want - from)) * 1000);
    worst = Math.max(worst, off); sum += off; like = Math.min(like, at.like); slow = Math.max(slow, ms); n++;
  }
  check(worst < 3 && told < 0.1, `${rate} Hz, ${n} jumps: ${(sum / n).toFixed(2)} ms from the asked time on average,`
    + ` ${worst.toFixed(2)} at worst (likeness at least ${like.toFixed(2)}); reported position ${told.toFixed(3)} ms off;`
    + ` slowest jump ${slow.toFixed(1)} ms of work`);
}
console.log(fails ? `${fails} check(s) failed` : 'all checks passed');
process.exit(fails ? 1 : 0);
