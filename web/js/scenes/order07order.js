// Order 7 as one order: the demo's own setup 0x406c57 and then its three phases in the order
// the code falls through, with the gating the loops themselves use:
//
//   phase A  loop 0x406d23, present 0x40727a, frame [0x8764f0]
//            after the present: eax = cur + 2; if eax == pages the loop falls through and
//            0x4072c6 stores eax = pages into cur
//   phase B  loop 0x4072f7, present 0x40751c, frame [0x8764f0] + 0xfa00
//            the same check, then 0x407539 (the phase-C setup) stores eax = pages into cur
//   phase C  loop 1 0x4075cd, loop 2 0x407728, loop 3 0x407865, each ends when
//            eax = cur + 1 == pages and stores eax into cur; then the dispatch loop
//            0x407a3c ends when eax = cur + 2 == pages, which falls through to order 8
//
// What is joined here is *state*, not just control flow: the three phases share the demo's
// globals.  Phase C's setup copies page 17 over [0x8764f4] and clears [0x8764ec] / [0x8764e8],
// but the rotozoom's two scan knobs 0x41a078 / 0x41a07c, the terrain camera 0x8650ec / 0x8650f0
// / 0x865104 and the metaball phases 0x865074 / 0x865080 keep what phases A and B left, so a
// phase-C body draws from a different state than it would in `re/o7probe3.py` (which starts at
// the load state).  `re/o7seq.py` runs the demo's own order 7 from 0x406c57 to 0x407ff9 in one
// go (the virtual clock starts at AD2.IT order 17 and the demo's 16 ms timer advances t), and
// `web/tools/test-order7order.mjs` compares this module's passes against that run.
//
// A pass, not a present, is the unit: loop 3's row 0x30 pass presents nothing but still
// advances the terrain, the tunnel ramp and the scroll, so it must run in the sequence.
//
//   const order = new Order7Order({ a: {...}, c: {...} });
//   for (const pass of passes) order.pass(pass);   // -> the frames that pass presented
//
// `a` is Order7Scene's options (web/js/scenes/order07.js), `c` is Order7PhaseC's data
// (web/js/scenes/order07c.js).

import { Order7Scene, lensTable } from './order07.js';
import { SCRATCH } from './order01.js';
import { Order7PhaseC } from './order07c.js';

export const CARRY_ROWS = 33;                // the rows the rotozoom's band draws above the scratch
export const ORDER7_SETUP = 0x406c57;
export const ORDER7_FIRST_PAGE = 17;         // the page order 6 leaves, 0x406c61 stores it
export const PHASE_A_END = 0x4072c6;
export const PHASE_B_END = 0x407539;
export const PHASE_C_END = 0x407ff9;         // order 8's setup

export class Order7Order {
  // `carry` is what the earlier orders leave in the globals order 7 never sets: the rotozoom's
  // scratch page and scan knobs (the tunnel, orders 1-2), one byte of its column table (order 4), the metaball phases and the terrain's angle (order 5), the
  // band scroll and the tunnel ramp (order 6).  Without it the order starts as the probe
  // re/o7seq.py does, from the load state with a seeded scratch.
  constructor({ a, c, carry = null }) {
    this.world = new Order7Scene(a);
    this.c = new Order7PhaseC(this.world, c);
    this.phase = null;
    this.passIndex = 0;
    this.start();
    if (!carry) return;
    this.world.f4.set(carry.scratch, SCRATCH - CARRY_ROWS * 320);
    Object.assign(this.world.rot, carry.rot);          // ax78, ax7c, row0, row1
    Object.assign(this.world.band, carry.band);        // dl, dh
    Object.assign(this.c.mb, carry.metaball);          // g74, g80
    this.world.angle = carry.angle;                    // 0x865100
    const { words } = this.world.rot;                  // 0x843a28, one byte overwritten by order 4
    words[0] = (words[0] & 0xff00) | carry.spill;
    this.c.tunnel.ramp.set(carry.ramp);
  }

  // 0x406c57: EAX is the order counter order 6 leaves, and the setup stores it in [0x8764cc]
  start(page = ORDER7_FIRST_PAGE) {
    this.world.lens = lensTable(0);          // 0x406c9f calls 0x4046eb(0)
    this.world.setupA(page);
    this.phase = 'A';
    this.passIndex = 0;
    this.done = false;
  }

  // the display palette of the pass just made, or null for the main one (all but dispatch)
  palette({ phase, row }) {
    return phase === 'dispatch' ? this.c.displayPalette(row) : null;
  }

  // one pass of the phase the demo is in; returns the frames it presented (0, 1 or 2)
  // (with `draw` false the pass only leaves its state: the frames' bytes are not the pass's)
  pass({ row, pages, t }, draw = true) {
    const tf = Math.fround(t);
    this.passIndex++;
    switch (this.phase) {
      case 'A': {
        const frame = draw ? this.world.renderA(row, pages, tf)
          : this.world.skipA(row, pages, tf);
        if (pages === this.world.cur + 2) {          // 0x4072b3..0x4072c0
          this.world.setupB(pages);                  // 0x4072f2 stores eax = pages
          this.phase = 'B';
        }
        return [frame];
      }
      case 'B': {
        const frame = draw ? this.world.renderB(row, pages, tf)
          : this.world.skipB(row, pages, tf);
        if (pages === this.world.cur + 2) {          // 0x407526..0x407533
          this.c.start({ cur: pages });              // 0x407553 stores eax = pages
          this.phase = 'loop1';
        }
        return [frame];
      }
      case 'loop1': {
        const frame = draw ? this.c.loop1({ row, pages, t: tf })
          : this.c.skipLoop1({ t: tf });
        if (pages === this.c.cur + 1) {              // 0x407711..0x407723
          this.c.cur = pages;
          this.phase = 'loop2';
        }
        return [frame];
      }
      case 'loop2': {
        const frame = draw ? this.c.loop2({ row, t: tf }) : this.c.skipLoop2({ t: tf });
        if (pages === this.c.cur + 1) {              // 0x40784e..0x407865
          this.c.cur = pages;
          this.phase = 'loop3';
        }
        return [frame];
      }
      case 'loop3': {
        const frames = draw ? this.c.loop3({ row, t: tf })
          : this.c.skipLoop3({ row, t: tf }); // rows > 0x30 present twice, 0x30 not at all
        if (pages === this.c.cur + 1) {              // 0x4079e0..0x407a3c
          this.c.cur = pages;
          this.phase = 'dispatch';
        }
        return frames;
      }
      case 'dispatch': {
        const frame = draw ? this.c.dispatch({ row, t: tf })
          : this.c.skipDispatch({ row, t: tf });
        if (pages === this.c.cur + 2) {              // 0x407feb..0x407ff9
          this.done = true;
          this.phase = 'end';
        }
        return [frame];
      }
      default:
        throw new Error(`order 7 is over (pass ${this.passIndex}, row ${row})`);
    }
  }
}
