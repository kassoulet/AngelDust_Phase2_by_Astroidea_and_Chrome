#!/usr/bin/env python3
"""o8join.py - the order 7 -> order 8 hand-off: what order 8 starts with in the real demo.

usage: python3 o8join.py OUTDIR [NROWS]

re/o7seq.py and re/o8probe.py ran order 7 and order 8 separately, each from the load state
(0x404dac).  The player runs them one after the other, so the buffers order 8 reads have to be
the ones order 7 leaves.  The one that matters is the palette pair 0x8764d8 / 0x8764dc (768
bytes each: at the load state 0x8764d8 holds 0x01 everywhere and 0x8764dc 0x00) and the page
flag 0x87c11f.  Order 7's dispatch bodies walk 0x8764dc one step towards 0x8764d8 (0x417e60)
and fill it with 0x3f when the flag is set (0x418706); only order 7's dispatch loop and order
8 touch them (checked over the whole image: 0x404446..0x404529 set the pointers at load, the
rest of the references are 0x407a41..0x4087fd).

This probe runs the demo's own phase C dispatch loop 0x407a3c with its real tracker rows and
then lets it fall into order 8 (0x407ff9) and the rows loop (0x40803e) for NROWS passes.

To reach the dispatch loop without the 7,103 passes of orders 7's earlier phases and its three
music-order loops, it loads to 0x404dac, seeds the scratch like re/o7seq.py, sets the virtual
clock to the dispatch loop's first measured millisecond (207,399, the pass after loop 3 in
web/data/order7/timeline.json), jumps to the phase C setup 0x407539 with EAX = 21 and forces
the three loops to exit on their first pass by setting the page counter to cur + 1 at each
loop head (each loop's own exit check then stores cur = pages, exactly as in the real run).
The palette walk is not affected by that shortcut: phases A/B and loops 1-3 do not touch the
palette pair or the flag.

It writes to OUTDIR:

  entry.json         the state at 0x407ff9 (before order 8's setup): flag 0x87c11f, row
                     history 0x876524, cur, the palette pointers and contents
  entry_d8.bin       [0x8764d8], 768 bytes; entry_dc.bin: [0x8764dc], 768 bytes
  dispatch_dc.bin    1,578 x 768 bytes: [0x8764dc] at every dispatch loop head (state before
                     that pass), in order, to diff the port's palette walk pass by pass
  meta.json          {dispatch: [{n,row,pages,cur,t,ms}], rows: [{n,row,pages,cur,t,ms,flag,
                     rowhist,dc,d8,frame,pal}]}  - rows records are taken at the rows loop head
                     (flag/rowhist before the pass, like re/o8probe.py)
  rNNN.bin           the presented frame of rows pass NNN (64,000 bytes)
  rNNN.exp           the expanded display palette 0x864a68 at that present (768 bytes)
  rNNN.dc / rNNN.d8  both source palettes at that present (768 bytes each)

env: NROWS=<n> (default 60).
"""
import json
import os
import struct
import sys

os.environ.setdefault('EMULOG', '0')
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import emu as E
from unicorn import UcError, UC_HOOK_CODE
from unicorn.x86_const import (UC_X86_REG_EAX, UC_X86_REG_EIP, UC_X86_REG_ESP,
                               UC_X86_REG_FPCW)

FRAME = 0xfa00
SETUP_C = 0x407539
LOAD_END = 0x404dac
DISPATCH_HEAD = 0x407a41            # after the loop head's `call 0x4010b3`
O7_ORDER_END = 0x407ff9             # order 8's setup
O8_HEAD = 0x408043                  # after order 8's rows loop head `call 0x4010b3`
O8_PRESENT = 0x40856e
CLK_DISPATCH = 207399               # the dispatch loop's first measured ms (re/o7seq.py)

out = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/tmp/claude/ad2/o8join')
nrows = int(sys.argv[2]) if len(sys.argv) > 2 else int(os.environ.get('NROWS', '60'))
os.makedirs(out, exist_ok=True)


def dump(name, addr, n):
    open(os.path.join(out, name), 'wb').write(bytes(E.mu.mem_read(addr, n)))


def run(addr, until, count=400_000_000):
    try:
        E.mu.emu_start(addr, until, count=count)
    except UcError as ex:
        print('FAULT from %#x to %#x: %s at eip %#x' % (addr, until, ex, E.R(UC_X86_REG_EIP)),
              flush=True)
    return E.R(UC_X86_REG_EIP)


E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.mem_write(E.STACK - 0x100, b'\0\0\0\0')
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)
E.mu.reg_write(UC_X86_REG_FPCW, 0x027F)

print('running the init to %#x' % LOAD_END, flush=True)
CHUNK, MAXCH = 100_000_000, int(os.environ.get('MAXCH', '400'))
eip = E.BASE + E.OEP
for ch in range(MAXCH):
    eip = run(eip, LOAD_END, CHUNK)
    if eip == LOAD_END:
        break
    if ch % 10 == 0:
        print('  chunk %d: eip %#x, clock %.0f ms' % (ch, eip, E.CLK['ms']), flush=True)
if eip != LOAD_END:
    sys.exit('init stopped at %#x, not %#x' % (eip, LOAD_END))
print('init done; buffers f0 %#x ec %#x f4 %#x e4 %#x e8 %#x d8 %#x dc %#x'
      % (E.rd(0x8764f0), E.rd(0x8764ec), E.rd(0x8764f4), E.rd(0x8764e4),
         E.rd(0x8764e8), E.rd(0x8764d8), E.rd(0x8764dc)), flush=True)

# the scratch seed the other order-7 probes use (the phase-C bodies write part of it)
base = E.rd(0x8764f4) + 0x1f400
n = 0x2940 + FRAME
E.mu.mem_write(base - 0x2940, bytes((i * 73 + 5) & 0xff for i in range(n)))

# the demo's own 16 ms timer (0x404d1e registers it during the load; add it if absent)
if any(t[2] == E.TIMER_T_ADD for t in E.TIMERS):
    print('the load already registered the demo 16 ms timer:', E.TIMERS, flush=True)
else:
    E.TIMERS.append((1, 16, E.TIMER_T_ADD, CLK_DISPATCH + 16))
    E.TIMERS.sort(key=lambda t: t[3])
    print('registered the demo 16 ms timer', flush=True)

E.CLK['ms'] = CLK_DISPATCH

disp = []
rows = []
dc_file = open(os.path.join(out, 'dispatch_dc.bin'), 'wb')
state = {'rows_n': 0, 'cur_pass': None, 'dc_at_entry': None}


def on_loop_head(uc, addr, size, ud):
    # force this music-order loop to exit on its first pass: pages = cur + 1
    cur = E.rd(0x8764cc)
    E.wr(0x876550, cur + 1)
    print('loop head %#x: cur %d -> pages %d' % (addr, cur, cur + 1), flush=True)


def on_dispatch_head(uc, addr, size, ud):
    rec = {'n': len(disp), 'row': E.rd(0x87654c), 'pages': E.rd(0x876550),
           'cur': E.rd(0x8764cc), 't': E.rd(0x8764b0), 'ms': E.CLK['ms'],
           'flag': E.mu.mem_read(0x87c11f, 1)[0]}
    disp.append(rec)
    dc_file.write(bytes(E.mu.mem_read(E.rd(0x8764dc), 0x300)))
    if len(disp) % 100 == 0:
        dc_file.flush()
        print('dispatch pass %d: row %#x pages %d cur %d ms %d flag %d'
              % (rec['n'], rec['row'], rec['pages'], rec['cur'], rec['ms'], rec['flag']),
              flush=True)


def on_entry(uc, addr, size, ud):
    d8p, dcp = E.rd(0x8764d8), E.rd(0x8764dc)
    dump('entry_d8.bin', d8p, 0x300)
    dump('entry_dc.bin', dcp, 0x300)
    st = {
        'flag': E.mu.mem_read(0x87c11f, 1)[0],
        'rowhist': E.rd(0x876524),
        'cur': E.rd(0x8764cc), 'pages': E.rd(0x876550),
        't': E.rd(0x8764b0), 'step': E.rd(0x8764ac),
        'd8': d8p, 'dc': dcp,
        'dispatch_passes': len(disp),
    }
    state['dc_at_entry'] = st
    dc_file.flush()
    json.dump(st, open(os.path.join(out, 'entry.json'), 'w'), indent=1)
    print('order 8 setup at %#x: flag %d rowhist %d d8 %#x dc %#x dispatch passes %d'
          % (addr, st['flag'], st['rowhist'], d8p, dcp, len(disp)), flush=True)


def on_rows_head(uc, addr, size, ud):
    n_ = len(rows)
    if n_ >= nrows:
        uc.emu_stop()
        return
    rec = {'n': n_, 'row': E.rd(0x87654c), 'pages': E.rd(0x876550),
           'cur': E.rd(0x8764cc), 't': E.rd(0x8764b0), 'ms': E.CLK['ms'],
           'flag': E.mu.mem_read(0x87c11f, 1)[0], 'rowhist': E.rd(0x876524),
           'd8': E.rd(0x8764d8), 'dc': E.rd(0x8764dc),
           'frame': None, 'pal': None}
    rows.append(rec)
    state['cur_pass'] = rec
    if n_ % 10 == 0 or n_ < 8:
        print('rows pass %d: row %#x pages %d cur %d ms %d flag %d rowhist %d'
              % (n_, rec['row'], rec['pages'], rec['cur'], rec['ms'], rec['flag'],
                 rec['rowhist']), flush=True)


def on_rows_present(uc, addr, size, ud):
    rec = state['cur_pass']
    if rec is None or rec['pal'] is not None:
        return
    n_ = rec['n']
    frame = E.R(UC_X86_REG_EAX)
    open(os.path.join(out, 'r%03d.bin' % n_), 'wb').write(
        bytes(E.mu.mem_read(frame, FRAME)))
    open(os.path.join(out, 'r%03d.exp' % n_), 'wb').write(bytes(E.mu.mem_read(0x864a68, 0x300)))
    open(os.path.join(out, 'r%03d.dc' % n_), 'wb').write(bytes(E.mu.mem_read(E.rd(0x8764dc), 0x300)))
    open(os.path.join(out, 'r%03d.d8' % n_), 'wb').write(bytes(E.mu.mem_read(E.rd(0x8764d8), 0x300)))
    rec['frame'] = frame
    rec['pal'] = 0x864a68


for a in (0x4075d2, 0x40772d, 0x40786a):
    E.mu.hook_add(UC_HOOK_CODE, on_loop_head, begin=a, end=a)
E.mu.hook_add(UC_HOOK_CODE, on_dispatch_head, begin=DISPATCH_HEAD, end=DISPATCH_HEAD)
E.mu.hook_add(UC_HOOK_CODE, on_entry, begin=O7_ORDER_END, end=O7_ORDER_END)
E.mu.hook_add(UC_HOOK_CODE, on_rows_head, begin=O8_HEAD, end=O8_HEAD)
E.mu.hook_add(UC_HOOK_CODE, on_rows_present, begin=O8_PRESENT, end=O8_PRESENT)

# run the phase C setup (cur = 21) and fall through loops 1-3 into the dispatch loop
E.W(UC_X86_REG_EAX, 21)
eip = run(SETUP_C, 0x4087fa, 4_000_000_000)
ch = 0
while eip != 0x4087fa and len(rows) < nrows and ch < 4000:
    ch += 1
    eip = run(eip, 0x4087fa, 400_000_000)
    if ch % 20 == 0:
        print('  chunk %d: eip %#x, %d dispatch passes, %d rows passes, clock %d ms'
              % (ch, eip, len(disp), len(rows), E.CLK['ms']), flush=True)
dc_file.close()
json.dump({'dispatch': disp, 'rows': rows, 'entry': state['dc_at_entry']},
          open(os.path.join(out, 'meta.json'), 'w'))
print('wrote %s: %d dispatch passes, %d rows passes, flag %d'
      % (out, len(disp), len(rows), state['dc_at_entry']['flag'] if state['dc_at_entry'] else -1),
      flush=True)
