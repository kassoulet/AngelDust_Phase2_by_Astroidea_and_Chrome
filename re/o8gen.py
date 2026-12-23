#!/usr/bin/env python3
"""o8gen.py - order 8's ending picture on direct calls: the matrix, the grid, the renderer.

usage: python3 o8gen.py OUTDIR

`re/o8probe.py` runs the whole ending from 0x407ff9 and records what the demo drew, which is the
right oracle for the loops but a slow one for the three stages the ending's picture is made of:

    0x403061  builds the 9-double rotation matrix at 0x47bcf0 from the three angles
              0x47bd48 / 0x44bce8 / 0x47bd38
    0x403152  out = M * v for a three-double vector
    0x4032c8  builds the matrix, rotates the three base vectors, derives the column/row steps,
              fills the 26 x 41 vertex grid at [0x8650e4] (12 bytes each) and calls 0x426024
    0x426024  the renderer: interpolates each row of 41 vertices 8 times and paints 320-pixel
              scanlines into [0x8650e8] through the two 64 KB tables [0x8650d0] / [0x8650e0]

This probe boots the demo to its load state (0x404dac, so 0x4031b5 has run and the grid exists),
then calls 0x4032c8 with controlled inputs - the three angles, the timer [0x8764b0] and two
texture tables filled with a known pattern - and dumps what every stage left behind:

    OUTDIR/vec.bin    0x47bc80 .. 0x47be40: the matrix, the base and rotated vectors, the steps,
                      the angles and the y centre 0x47bd80 after the call (0x1c0 bytes)
    OUTDIR/grid.bin   the 0x31f8 bytes at [0x8650e4]
    OUTDIR/frame.bin  the 64,000 bytes at [0x8650e8]
    OUTDIR/tabA.bin / tabB.bin   the two tables as written (0x10000 each)
    OUTDIR/meta.json  per case: t, the angles it started with, the table pattern

The cases walk t across the range the ending uses and set the angles to 0 / pi/6 / -pi/4 / the
values of a later frame, so the port can be diffed stage by stage without waiting for the demo.
"""
import json
import os
import struct
import sys

os.environ.setdefault('EMULOG', '0')
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import emu as E
from unicorn import UcError
from unicorn.x86_const import UC_X86_REG_EBP, UC_X86_REG_EIP, UC_X86_REG_ESP

LOAD_END = 0x404dac
GEN = 0x4032c8
GRID_PTR = 0x8650e4
FRAME_PTR = 0x8650e8
TAB_A = 0x8650d0
TAB_B = 0x8650e0
ANGLES = (0x47bd48, 0x44bce8, 0x47bd38)
VEC_LO, VEC_HI = 0x47bc80, 0x47be40
GRID_LEN = 0x31f8
FRAME = 0xfa00
RET = 0x5f000000                         # emu_start(until=) stops here, never executes it

out = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/tmp/claude/ad2/o8gen')
os.makedirs(out, exist_ok=True)

# (t, angle1, angle2, angle3) - the angles the demo's previous frame leaves in the globals
CASES = [
    (0.0, 0.0, 0.0, 0.0),
    (16.0, 0.0, 0.0, 0.0),
    (160.0, 0.5235987755982988, 0.8660254037844387, -0.7853981633974483),
    (1600.0, -0.392564, 0.919760, 0.141592),
    (16000.0, 0.706716, 0.707514, -0.706024),
    (240000.0, 0.999999, -0.731700, 0.682000),
    (271100.0, -0.309017, 0.951057, 0.587785),
]


def run(addr, until, count=400_000_000):
    try:
        E.mu.emu_start(addr, until, count=count)
    except UcError as ex:
        print('FAULT from %#x to %#x: %s at eip %#x' % (addr, until, ex,
                                                        E.R(UC_X86_REG_EIP)), flush=True)
        raise
    return E.R(UC_X86_REG_EIP)


def call(addr):
    sp = E.R(UC_X86_REG_ESP) - 4
    E.mu.mem_write(sp, struct.pack('<I', RET))
    E.W(UC_X86_REG_ESP, sp)
    E.W(UC_X86_REG_EIP, addr)
    run(addr, RET, 400_000_000)


def rd(a, n):
    return bytes(E.mu.mem_read(a, n))


def wr(a, b):
    E.mu.mem_write(a, b)


def ptr(a):
    return int.from_bytes(rd(a, 4), 'little')


E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.mem_write(E.STACK - 0x100, b'\0\0\0\0')
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)
print('running the init to %#x' % LOAD_END, flush=True)
eip = E.R(UC_X86_REG_EIP)
while eip != LOAD_END:
    eip = run(eip, LOAD_END, 50_000_000)
print('init done; grid %#x frame %#x' % (ptr(GRID_PTR), ptr(FRAME_PTR)), flush=True)

# the two texture tables are only filled by the end-a setup; give the renderer a known pattern
tn = ptr(TAB_A)
tn2 = ptr(TAB_B)
print('tables %#x %#x' % (tn, tn2), flush=True)
PAT_A = bytes(((i * 37 + 11) & 0xff) for i in range(0x10000))
PAT_B = bytes(((i * 5 + 3) & 0xff) for i in range(0x10000))


# the two tables the end-a setup copies into [0x8650d0] / [0x8650e0]: the sources are part of the
# load image, so they are the assets a port ships
open(os.path.join(out, 'tableA_src.bin'), 'wb').write(rd(0x7d2a28, 0x10000))
open(os.path.join(out, 'tableB_src.bin'), 'wb').write(rd(0x6549f8, 0x10000))
print('tables dumped', flush=True)

meta = []
for k, (t, a1, a2, a3) in enumerate(CASES):
    wr(tn, PAT_A)
    wr(tn2, PAT_B)
    grid = ptr(GRID_PTR)
    frame = ptr(FRAME_PTR)
    wr(grid, bytes(GRID_LEN))
    wr(frame, bytes(FRAME))
    wr(0x8650c4, struct.pack('<I', 0))       # vertices written
    wr(0x8650c8, struct.pack('<I', 0))       # column
    wr(0x8650cc, struct.pack('<I', 0))       # row
    wr(0x8764b0, struct.pack('<f', t))       # the timer the angle update reads
    for addr, val in zip(ANGLES, (a1, a2, a3)):
        wr(addr, struct.pack('<d', val))
    call(GEN)
    d = os.path.join(out, str(k))
    os.makedirs(d, exist_ok=True)
    open(os.path.join(d, 'vec.bin'), 'wb').write(rd(VEC_LO, VEC_HI - VEC_LO))
    open(os.path.join(d, 'grid.bin'), 'wb').write(rd(grid, GRID_LEN))
    open(os.path.join(d, 'frame.bin'), 'wb').write(rd(frame, FRAME))
    open(os.path.join(d, 'tabA.bin'), 'wb').write(rd(tn, 0x10000))
    open(os.path.join(d, 'tabB.bin'), 'wb').write(rd(tn2, 0x10000))
    meta.append({'k': k, 't': t, 'angles': [a1, a2, a3], 'grid': grid, 'frame': frame})
    now = tuple(struct.unpack('<d', rd(a, 8))[0] for a in ANGLES)
    print('case %d t %g: angles now %.17g %.17g %.17g' % ((k, t) + now), flush=True)

json.dump(meta, open(os.path.join(out, 'meta.json'), 'w'))
print('done, %d cases in %s' % (len(meta), out), flush=True)
