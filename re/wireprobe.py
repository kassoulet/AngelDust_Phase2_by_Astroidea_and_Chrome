#!/usr/bin/env python3
"""wireprobe.py - direct calls of the line drawer 0x426634.

usage: python3 wireprobe.py OUTDIR

0x426634 takes its four coordinates from globals: 0x865028 x1, 0x865030 x0, 0x865034 y1,
0x86503c y0.  It also advances x1 and y1 while it walks, so the probe writes the four values
before every call and records them after the call as well.  Each case starts from a zero frame and
writes OUTDIR/NN.bin (64,000 bytes) and a line in OUTDIR/lines.json.
"""
import json
import os
import struct
import sys

os.environ.setdefault('EMULOG', '0')
sys.path.insert(0, '/mnt/data/SynologyDrive/code/current/demoports/dilemma_angeldust2/re')
import emu as E
from unicorn import UcError
from unicorn.x86_const import UC_X86_REG_ESP, UC_X86_REG_EAX, UC_X86_REG_EIP

out = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/tmp/claude/ad2/wireprobe')
os.makedirs(out, exist_ok=True)

E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.mem_write(E.STACK - 0x100, b'\0\0\0\0')
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)
E.mu.emu_start(E.BASE + E.OEP, 0x4044af, count=400_000_000)
FRAME = E.rd(0x8764e4)
E.wr(0x42677d, FRAME)

CASES = [
    (0, 0, 10, 5), (10, 5, 0, 0), (0, 0, 10, 20), (10, 20, 0, 0),
    (0, 0, 20, 10), (20, 10, 0, 0), (5, 5, 5, 20), (5, 20, 5, 5),
    (100, 50, 120, 60), (37, 90, 12, 91), (-5, -5, 10, 10), (300, 190, 320, 199),
    (319, 199, 0, 0), (160, 100, 160, 100), (1, 1, 319, 199),
]
meta = []
for i, (x0, y0, x1, y1) in enumerate(CASES):
    E.mu.mem_write(FRAME, bytes(0xfa00))
    E.wr(0x865030, x0 & 0xffffffff)
    E.wr(0x86503c, y0 & 0xffffffff)
    E.wr(0x865028, x1 & 0xffffffff)
    E.wr(0x865034, y1 & 0xffffffff)
    esp = E.STACK - 0x400
    E.mu.mem_write(esp, struct.pack('<I', 0xdeadbeef))
    E.mu.mem_write(esp + 4, struct.pack('<I', FRAME))
    E.W(UC_X86_REG_ESP, esp)
    try:
        E.mu.emu_start(0x426634, 0xdeadbeef, count=10_000_000)
    except UcError as ex:
        print('case %d fault: %s' % (i, ex), flush=True)
    open(os.path.join(out, '%02d.bin' % i), 'wb').write(bytes(E.mu.mem_read(FRAME, 0xfa00)))
    meta.append({'i': i, 'x0': x0, 'y0': y0, 'x1': x1, 'y1': y1,
                 'x1out': E.rd(0x865028), 'y1out': E.rd(0x865034),
                 'lit': sum(1 for b in bytes(E.mu.mem_read(FRAME, 0xfa00)) if b)})
    print('case %d (%d,%d)-(%d,%d): %d pixels lit' % (i, x0, y0, x1, y1, meta[-1]['lit']),
          flush=True)
json.dump(meta, open(os.path.join(out, 'lines.json'), 'w'))
print('wrote', out, flush=True)
