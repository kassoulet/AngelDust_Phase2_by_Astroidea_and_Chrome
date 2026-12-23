#!/usr/bin/env python3
"""o5probe.py - ground truth for the order-5 loop's zoom-blit stage (0x406536 .. 0x40686e).

usage: python3 o5probe.py OUTDIR

The order's setup is 0x4064e3, its loop 0x406536..0x4068ed and its present call is at 0x4068b6
(the caller returns to 0x4068c0).  re/o4run.py dumps presents from the demo's own timeline, which
takes about an hour of harness time; this probe does not wait for that.  It starts the loop's own
code at 0x406536 with the tracker row and the counter set, and stops at 0x40686e, before the
0x4252d0 warp, so the six 0x419a75 blits are the only writers of the frame.

The tracker position comes from the harness's fixed ORDER/ROW (ITCLOCK=0), so 0x4010b3 sets
[0x87654c] to the row of the case and [0x876550] to the order.  The noise window and the other
globals are not touched by this part of the loop.

For every case it writes

  OUTDIR/blit/NN.bin   the 64,000-byte frame [0x8764ec] after the six blits
  OUTDIR/blit.json     one record per case: row, pages, glow before and after the row-key block,
                       t (the float32 at 0x8764b0) and the five arguments every 0x419a75 call got
                       (x, y, src, dst, zoom)

Cases cover rows below and above 0x38 (the loop's two entries into this block), rows that are
glow keys, glow 0 / >0, and tracker times from 0 to 421.2073 (order 1's frozen t).
"""
import json
import os
import struct
import sys

os.environ['ITCLOCK'] = '0'                     # fixed ORDER/ROW, so the row can be set
os.environ.setdefault('EMULOG', '0')
sys.path.insert(0, '/mnt/data/SynologyDrive/code/current/demoports/dilemma_angeldust2/re')
import emu as E
from unicorn import UcError
from unicorn import UC_HOOK_CODE
from unicorn.x86_const import UC_X86_REG_EBP, UC_X86_REG_ESP, UC_X86_REG_FPCW

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
FRAME = 0xfa00
BLIT = 0x419a75
STOP = 0x40686e                                 # right after the sixth blit's `add esp,0x14`
out = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/tmp/claude/ad2/o5probe')
os.makedirs(os.path.join(out, 'blit'), exist_ok=True)

# (row, glow before the loop, t) - the row keys are 3, 0xa, 0xe, 0x13, 0x19, 0x1d, 0x23, 0x2b, 0x33
CASES = [
    (0x00, 0, 0.0),
    (0x00, 0xc8, 0.0),
    (0x03, 0, 1.5),                             # a glow key below 0x38
    (0x38, 0, 2.0),                             # first row of the other branch
    (0x39, 0x64, 10.0),
    (0x10, 0, -3.25),
    (0x33, 0x32, 0.0),
    (0x56, 0, 123.5),
    (0x39, 0xaf, 0.5),
    (0x39, 0xaf, 1.25),
    (0x39, 0xaf, 2.5),
    (0x39, 0xaf, 3.75),
    (0x39, 0xaf, 7.77),
    (0x39, 0xaf, 33.3),
    (0x39, 0xaf, 100.25),
    (0x39, 0xaf, 421.2073),
]

E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.mem_write(E.STACK - 0x100, b'\0\0\0\0')
E.mu.reg_write(UC_X86_REG_FPCW, 0x027F)         # the demo's runtime control word (double)

src = os.path.join(ROOT, 'web/data/order5/source.bin')
if not os.path.exists(src):
    sys.exit('missing %s - run: cd . && node web/tools/mkscenes.mjs' % src)
srcBytes = open(src, 'rb').read()
E.mu.mem_write(0x7f2a28, srcBytes)              # archive entry 4, the blit's source
open(os.path.join(out, 'src.bin'), 'wb').write(srcBytes)
E.wr(0x8764b0, 0)                               # t, set per case
E.wr(0x87646c, 0)                               # the dither's window (not used here)
E.mu.mem_write(0x87c119, b'\x02')               # the order's noise mode
E.mu.mem_write(0x87c124, b'\x00')
frame = E.alloc(FRAME)
E.wr(0x8764ec, frame)                           # [0x8764ec], the frame the blits draw into
E.wr(0x8764e4, E.alloc(FRAME))                  # [0x8764e4], the next stage's buffer
E.wr(0x8764e8, E.alloc(FRAME))                  # [0x8764e8], the warp map (not read here)
sp = E.R(UC_X86_REG_ESP)
bp = E.alloc(0x1000)

calls = []


def on_blit(uc, addr, size, ud):
    esp = uc.reg_read(UC_X86_REG_ESP)
    a = [int.from_bytes(uc.mem_read(esp + 4 + 4 * i, 4), 'little') for i in range(5)]
    calls.append(a)


E.mu.hook_add(UC_HOOK_CODE, on_blit, begin=BLIT, end=BLIT)

meta = []
for i, (row, glow, t) in enumerate(CASES):
    E.W(UC_X86_REG_ESP, sp)
    E.W(UC_X86_REG_EBP, bp)
    E.ROW[0] = row
    E.ORDER[0] = 4                              # only [0x876550]; nothing reads it here
    E.wr(0x876514, glow)
    # the clear at 0x406604 zeroes the frame, but start from a pattern so a missed write shows
    E.mu.mem_write(frame, bytes((k * 11) & 0xff for k in range(FRAME)))
    E.wr(0x8764b0, struct.unpack('<I', struct.pack('<f', t))[0])
    del calls[:]
    try:
        E.mu.emu_start(0x406536, STOP, count=200_000_000)
    except UcError as ex:
        print('FAULT in case %d: %s' % (i, ex), flush=True)
    open(os.path.join(out, 'blit/%02d.bin' % i), 'wb').write(
        bytes(E.mu.mem_read(frame, FRAME)))
    meta.append({'i': i, 'row': row, 'pages': E.rd(0x876550), 'glow_in': glow,
                 'glow': E.rd(0x876514),
                 't': int.from_bytes(bytes(E.mu.mem_read(0x8764b0, 4)), 'little'),
                 'calls': list(calls)})          # a copy: `calls` is cleared for the next case
    print('case %d: row %#04x glow %d -> %d, %d blits, first %s'
          % (i, row, glow, E.rd(0x876514), len(calls),
             ['%#x' % v for v in calls[0][:2]] if calls else '-'), flush=True)

json.dump(meta, open(os.path.join(out, 'blit.json'), 'w'))
print('wrote', out, flush=True)
