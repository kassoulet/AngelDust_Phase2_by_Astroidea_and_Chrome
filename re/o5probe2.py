#!/usr/bin/env python3
"""o5probe2.py - direct calls of order 5's stages, without the demo's timeline.

usage: python3 o5probe2.py OUTDIR

The demo's init (0x4043be) allocates the buffers and sets the fixed 3D matrix at 0x47bd80
(0x4031b5).  This probe runs from the entry point to 0x4044af, just after that call, and then
calls the stages itself:

  warp  0x4252d0(src 0x8764ec, map 0x8764e8, dest 0x8764e4)
  shade 0x42580d(frame)
  plate 0x4257be(frame + 0xd480)
  morph 0x4040e8(frame)          the metaball wireframe

For the warp it tries three maps (all zero, a ramp, signed extremes) and writes
warp/NN.bin.  For the shade and the plate it starts from a fixed pattern and writes shade.bin
and plate.bin.  For the morph it tries three t values and both settings of [0x87c124], writes
morph/NN.bin (the frame), morph/NN.field (the 0x1a5e0-byte float grid) and morph/NN.json with
every 0x426634 line call (x0, y0, x1, y1), the 0x403556 masks and the triangle counts.
"""
import json
import os
import struct
import sys

os.environ.setdefault('EMULOG', '0')
sys.path.insert(0, '/mnt/data/SynologyDrive/code/current/demoports/dilemma_angeldust2/re')
import emu as E
from unicorn import UcError
from unicorn import UC_HOOK_CODE
from unicorn.x86_const import (
    UC_X86_REG_ESP, UC_X86_REG_EIP, UC_X86_REG_EAX, UC_X86_REG_ECX, UC_X86_REG_EDX,
    UC_X86_REG_EBX)

FRAME = 0xfa00
MAP = 0x1f400
out = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/tmp/claude/ad2/o5probe2')
os.makedirs(out, exist_ok=True)
os.makedirs(os.path.join(out, 'warp'), exist_ok=True)
os.makedirs(os.path.join(out, 'morph'), exist_ok=True)

E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.mem_write(E.STACK - 0x100, b'\0\0\0\0')
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)

print('running init to 0x4044af', flush=True)
try:
    E.mu.emu_start(E.BASE + E.OEP, 0x4044af, count=400_000_000)
except UcError as ex:
    sys.exit('init fault: %s' % ex)
print('init done at', hex(E.R(UC_X86_REG_EIP)), flush=True)

# the plate 0x4257be adds is decoded into 0x876564 by a later init routine (0x404aaf); run on
# until that has happened, since this probe drives the plate itself
for _ in range(600):
    if E.rd(0x876564) != 0:
        break
    try:
        E.mu.emu_start(E.R(UC_X86_REG_EIP), 0, count=5_000_000)
    except UcError as ex:
        print('stopped looking for the plate: %s' % ex, flush=True)
        break
print('plate source loaded:', E.rd(0x876564) != 0, flush=True)


def call_std(addr, vals):
    # a return address at [esp], the arguments above it, as after a real `call`
    esp = E.STACK - 0x400
    E.mu.mem_write(esp, struct.pack('<I', 0xdeadbeef))
    for i, v in enumerate(vals):
        E.mu.mem_write(esp + 4 + 4 * i, struct.pack('<I', v & 0xffffffff))
    E.W(UC_X86_REG_ESP, esp)
    E.mu.emu_start(addr, 0xdeadbeef, count=400_000_000)
    return E.R(UC_X86_REG_EAX)


def call_eax(addr, val):
    """0x4040e8 takes its frame pointer in EAX, not on the stack (0x40688b)"""
    esp = E.STACK - 0x400
    E.mu.mem_write(esp, struct.pack('<I', 0xdeadbeef))
    E.W(UC_X86_REG_ESP, esp)
    E.W(UC_X86_REG_EAX, val & 0xffffffff)
    E.mu.emu_start(addr, 0xdeadbeef, count=400_000_000)
    return E.R(UC_X86_REG_EAX)


def frame_at(addr):
    return bytes(E.mu.mem_read(addr, FRAME))


# ---- 0x4252d0, the warp
src = bytes((k * 37 + 11) & 0xff for k in range(FRAME))
maps = {
    'zero': bytes(MAP),
    'ramp': bytes(((k * 3) & 0xff) for k in range(MAP)),
    # a signed ramp: words walk from -30000 up, so the >>3 shift sees negatives
    'signed': b''.join(struct.pack('<h', ((k * 211 - 30000 + 0x8000) & 0xffff) - 0x8000)
                       for k in range(MAP // 2)),
}
SRC = E.rd(0x8764ec)
DEST = E.rd(0x8764e4)
MAPB = E.rd(0x8764e8)
print('buffers src %#x dest %#x map %#x' % (SRC, DEST, MAPB), flush=True)
E.mu.mem_write(SRC, bytes(0x3a980))               # the whole allocation, so reads past 64,000 are 0
E.mu.mem_write(SRC, src)
for name, m in maps.items():
    E.mu.mem_write(MAPB, m)
    E.mu.mem_write(DEST, bytes(FRAME))
    call_std(0x4252d0, [SRC, MAPB, DEST])
    open(os.path.join(out, 'warp', name + '.bin'), 'wb').write(frame_at(DEST))
    print('warp', name, 'done', flush=True)

# ---- 0x42580d, the shade
pattern = bytes((k * 11) & 0xff for k in range(0x3a980))
E.mu.mem_write(DEST, pattern)
call_std(0x42580d, [DEST])
open(os.path.join(out, 'shade.bin'), 'wb').write(bytes(E.mu.mem_read(DEST, 0xfa00)))
print('shade done', flush=True)

# ---- 0x4257be, the plate.  The scroll counter is static at 0x4257ba; drive it through
# increments 1, 2 and a wrap by writing it directly.
plate_src = bytes(E.mu.mem_read(0x876564, 20000))
open(os.path.join(out, 'platesrc.bin'), 'wb').write(plate_src)
for scroll in (0, 1, 0x2bb):
    E.wr(0x4257ba, scroll)
    E.mu.mem_write(DEST, pattern)
    call_std(0x4257be, [DEST + 0xd480])
    open(os.path.join(out, 'plate%03x.bin' % (scroll & 0xff)), 'wb').write(frame_at(DEST))
    print('plate', hex(scroll), '-> counter', hex(E.rd(0x4257ba)), flush=True)

# ---- 0x4040e8, the metaball
lines = []
masks = []
tri = [0]
blocks = []


def on_line(uc, addr, size, ud):
    lines.append([E.rd(0x865030), E.rd(0x86503c), E.rd(0x865028), E.rd(0x865034)])


def on_mesh(uc, addr, size, ud):
    tri[0] += 1
    if len(blocks) < 40:
        # the 32 floats 0x403bf5 passes to 0x403556, and the cell the caller was asked for
        blocks.append({'cell': [uc.reg_read(UC_X86_REG_ECX), uc.reg_read(UC_X86_REG_EDX),
                               uc.reg_read(UC_X86_REG_EBX)],
                       'blk': [struct.unpack('<f', bytes(uc.mem_read(a, 4)))[0]
                               for a in range(0x42ac50, 0x42acd0, 4)]})


E.mu.hook_add(UC_HOOK_CODE, on_line, begin=0x426634, end=0x426634)
E.mu.hook_add(UC_HOOK_CODE, on_mesh, begin=0x403556, end=0x403556)

CASES = [(0.0, 0), (0.0, 1), (2.5, 0), (-3.25, 0), (37.5, 1)]
for i, (t, c124) in enumerate(CASES):
    E.mu.mem_write(0x42ad60, bytes(0x1a5e0))
    E.mu.mem_write(0x445340, bytes(0x6978))
    E.mu.mem_write(DEST, bytes(FRAME))
    E.mu.mem_write(0x87c124, bytes([c124]))
    E.wr(0x8764b0, struct.unpack('<I', struct.pack('<f', t))[0])
    E.wr(0x865074, 0)
    E.wr(0x865080, struct.unpack('<I', struct.pack('<f', 20.0))[0])
    del lines[:]
    del masks[:]
    del blocks[:]
    tri[0] = 0
    try:
        call_eax(0x4040e8, DEST)
    except UcError as ex:
        print('morph case %d fault: %s' % (i, ex), flush=True)
    d = os.path.join(out, 'morph')
    open(os.path.join(d, '%02d.bin' % i), 'wb').write(frame_at(DEST))
    open(os.path.join(d, '%02d.field' % i), 'wb').write(bytes(E.mu.mem_read(0x42ad60, 0x1a5e0)))
    meta = {
        'i': i, 't': t, 'c124': c124, 'lines': list(lines), 'meshes': tri[0],
        'd8': E.rd(0x8650d8), 'a4': E.rd(0x8650a4), 'dc': E.rd(0x8650dc),
        'ac': E.rd(0x8650ac), 'g74': E.rd(0x865074), 'g80': E.rd(0x865080),
        'field': sum(1 for b in bytes(E.mu.mem_read(0x42ad60, 0x1a5e0)) if b),
        'blocks': blocks,
    }
    json.dump(meta, open(os.path.join(d, '%02d.json' % i), 'w'))
    print('morph case %d t %s c124 %d: %d meshes, %d lines, frame sum %d'
          % (i, t, c124, tri[0], len(lines), sum(frame_at(DEST))), flush=True)

print('wrote', out, flush=True)
