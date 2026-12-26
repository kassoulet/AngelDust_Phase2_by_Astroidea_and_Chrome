// The picture clock of the demo.
//
// Every present of the DOS build waits for the vertical retrace (0x26227 in ad2.dat) in BIOS
// mode 13h, so it shows at most one picture per screen refresh: the 25.175 MHz VGA dot clock
// over the mode's 800 x 449 clocks per frame, 70.086 Hz.  The tables in web/data were recorded
// from the demo's own code with one present per refresh (re/fullrate.py), except orders 4 to 6,
// which the Windows build holds back itself (one present per 33.5 and 17.5 ms).
export const REFRESH_MS = 1000 * 800 * 449 / 25175000;         // 14.268 ms

// the present on screen at a time: the last one whose recorded time is at or before t
export function presentAt(ms, t) {
  let lo = 0, hi = ms.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ms[mid] <= t) lo = mid; else hi = mid - 1;
  }
  return lo;
}

// Order 7's timeline has one record per loop pass, and a pass presents 0, 1 or 2 pictures, one
// per refresh.  The time of every present, from the order's first:
export function passPresentTimes(passes) {
  const ms = [];
  for (const m of passes) {
    for (let j = 0; j < m.presents; j++) ms.push(m.ms - passes[0].ms + j * REFRESH_MS);
  }
  return ms;
}

// The clock the pictures follow while the demo plays.  Firefox moves AudioContext.currentTime in
// steps of 512 or 1024 samples (10.7 or 21.3 ms at 48 kHz) and a refresh is 16.7 ms at 60 Hz: read
// at every refresh, it shows some pictures twice and skips others.  This clock goes by the time of
// the refreshes instead and is pulled gently towards the audio clock, so it cannot drift.  All ms.
const PULL = 3 / 1000;             // a third of a second to close most of a distance
const FAR = 100;                   // more is not a step but a clock that was late, stopped or moved

export class SmoothClock {
  constructor() { this.restart(); }

  // after a jump or a pause: the next reading is taken as it is
  restart() { this.time = null; }

  // the picture's time at a refresh, from the audio clock then and the refresh's own time
  at(audio, now) {
    const passed = this.time === null ? 0 : Math.max(0, now - this.now);
    this.now = now;
    if (this.time === null) return this.time = audio;
    const next = this.time + passed, off = audio - next;
    if (off > FAR) this.time = audio;                       // behind: catch up at once
    else if (off > -FAR) this.time = next + off * Math.min(1, PULL * passed);
    // else too far ahead: wait for the audio clock, never run backwards
    return this.time;
  }
}
