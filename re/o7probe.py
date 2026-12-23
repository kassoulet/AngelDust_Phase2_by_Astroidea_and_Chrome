#!/usr/bin/env python3
"""o7probe.py - ground truth for order 7's first drawing stage, by calling it directly.

usage: python3 o7probe.py OUTDIR

Order 7 (setup 0x406c57) has three phases with their own present calls: 0x40727a (the first,
switching to [0x8764f0]), 0x40751c and 0x407fdc.  Its first phase is order 1's rotozoom page
(0x41a0e0, already ported) followed by a **lens warp** of that page into the frame:

  0x4046eb(angle)    builds 320 int32 column/row offsets at 0x842428:
                       table[i] = trunc(sin(i/12 - angle/14) * 10 / (angle/100))
                     (A = 0x415598 = 14, B = 0x41559c = 100, C = the double at 0x4155a4 =
                     10, D = 0x4155ac = 12; the x87 runs at the demo's 0x027f control word)
  0x42595c           warps [0x8764b8] into [0x8764bc]: for row 10..0xbd and column 10..0x135
                     step 2, src index = (table[row] + row) * 320 + table[col] + col, drawn
                     as a *word* when that index is unsigned <= 0xfa00, then 0x4259c3's
                     border (four 0xc8 lines at row 10 column 10, row 10 column 310, row 189
                     column 10, and the 300-byte horizontals at rows 10 and 189)
  0x418759(dst, lvl) subtracts a brightness: dst[i] = max(0, dst[i] - lvl) over 0xfa00 bytes,
                     with lvl clamped to 0xff
  0x425a45 / 0x425ab6  step one record of the two sprite scripts (0x425a28 / 0x425a30) and
                     draw it with 0x425f4e: a 32x32 additive blit of the sheet at 0x425b39
                     (1,024 bytes), at (x - 16, y - 16), clipped on both sides and skipped
                     when y - 16 is above 200

The lens table is 320 int32 at 0x842428.  The probe calls the three routines with the frame at
an allocated buffer and records, per warp call, the highest source word the routine read
(`maxread`), so the port knows how long its source must be.

  OUTDIR/lens/NN.bin    four tables, angles 0 / 12.5 / -40.25 / 400
  OUTDIR/src.bin        the source page the warp cases read (pattern)
  OUTDIR/init.bin       the destination pattern before each warp
  OUTDIR/warp/NN.bin    the frame after 0x42595c for each of the four tables
  OUTDIR/fade/NN.bin    four 0x418759 calls, levels 0 / 37 / 255 / 300 (300 clamps)
  OUTDIR/sprite.bin     the 1,024-byte sheet at 0x425b39
  OUTDIR/blit/NN.bin    nine direct 0x425f4e calls, positions covering every clip branch
  OUTDIR/walk/NN.bin    one 0x425a45 run and one 0x425ab6 run over two synthetic scripts
  OUTDIR/meta.json      the angles, levels, positions, scripts and maxread
"""
import json
import os
import struct
import sys

os.environ.setdefault('EMULOG', '0')
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import emu as E
from unicorn import UcError
from unicorn import UC_HOOK_CODE
from unicorn.x86_const import (UC_X86_REG_EAX, UC_X86_REG_EIP, UC_X86_REG_ESP,
                               UC_X86_REG_FPCW)

FRAME = 0xfa00
SRC_LEN = 0x14000
out = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/tmp/claude/ad2/o7probe')
os.makedirs(out, exist_ok=True)


def f32(x):
    return struct.unpack('<I', struct.pack('<f', x))[0]


def call(addr, args=(), count=200_000_000):
    """cdecl call of a routine in the image; returns after its ret (sentinel ud2 at E.RA)."""
    sp = E.R(UC_X86_REG_ESP)
    for v in reversed(args):
        sp -= 4
        E.mu.mem_write(sp, struct.pack('<I', v & 0xffffffff))
    sp -= 4
    E.mu.mem_write(sp, struct.pack('<I', E.RA))
    E.W(UC_X86_REG_ESP, sp)
    try:
        E.mu.emu_start(addr, 0, count=count)
    except UcError as ex:
        if E.R(UC_X86_REG_EIP) not in (E.RA, E.RA + 2):
            print('FAULT in %x: %s at eip %x' % (addr, ex, E.R(UC_X86_REG_EIP)), flush=True)
    E.W(UC_X86_REG_ESP, sp + 4 + 4 * len(args))


def dump(name, addr, n):
    path = os.path.join(out, name)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, 'wb').write(bytes(E.mu.mem_read(addr, n)))


E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.reg_write(UC_X86_REG_FPCW, 0x027F)

frame = E.alloc(FRAME)
src = E.alloc(SRC_LEN)
E.mu.mem_write(src, bytes((i * 7 + 3) & 0xff for i in range(SRC_LEN)))
init = bytes((i * 13) & 0xff for i in range(FRAME))
dump('src.bin', src, SRC_LEN)
E.mu.mem_write(frame, init)
dump('init.bin', frame, FRAME)

# ---- 0x4046eb, the lens table
ANGLES = [0.0, 12.5, -40.25, 400.0]
for i, a in enumerate(ANGLES):
    call(0x4046eb, [f32(a)])
    dump('lens/%02d.bin' % i, 0x842428, 320 * 4)
    t = struct.unpack('<i', bytes(E.mu.mem_read(0x842428 + 4 * 100, 4)))[0]
    print('lens %d: angle %g, table[100] = %d' % (i, a, t), flush=True)

# ---- 0x42595c, the lens warp + 0x4259c3's border
MAXREAD = [0]


def hook(uc, addr, size, ud):
    if addr == 0x425998:                    # `mov bx, word[ebp+eax]`, the source read
        eax = E.R(UC_X86_REG_EAX)
        MAXREAD[0] = max(MAXREAD[0], eax)


meta = {'angles': ANGLES, 'warp': [], 'fade': []}
for i, a in enumerate(ANGLES):
    call(0x4046eb, [f32(a)])                # rebuild the table for this case
    E.mu.mem_write(frame, init)
    E.wr(0x8764b8, src)
    E.wr(0x8764bc, frame)
    MAXREAD[0] = 0
    h = E.mu.hook_add(UC_HOOK_CODE, hook, begin=0x425998, end=0x425998)
    call(0x42595c)
    E.mu.hook_del(h)
    dump('warp/%02d.bin' % i, frame, FRAME)
    meta['warp'].append({'i': i, 'angle': a, 'maxread': MAXREAD[0]})
    print('warp %d: angle %g, max source byte %#x' % (i, a, MAXREAD[0]), flush=True)

# ---- 0x425f4e, the sprite blit, called directly
# [0x425b29] is x and [0x425b2d] is y before the routine subtracts 16 from each.  The walkers
# store x as an unsigned 16-bit word, so the "x < -16" branch is only reachable this way.
dump('sprite.bin', 0x425b39, 0x400)
BLITS = [(100, 100), (0, 100), (5, 100), (300, 100), (319, 100), (-20, 100),
         (160, 0), (160, 210), (160, 250)]
for i, (x, y) in enumerate(BLITS):
    E.mu.mem_write(frame, init)
    E.wr(0x8764f0, frame)
    E.wr(0x425b29, x)
    E.wr(0x425b2d, y)
    call(0x425f4e)
    dump('blit/%02d.bin' % i, frame, FRAME)
    print('blit %d: x %d y %d' % (i, x, y), flush=True)

# ---- 0x425a34 / 0x425aa5 / 0x425a45 / 0x425ab6, the two sprite-script walkers
# A record is two words (x, y << 1); the walker peeks the next record's x: 0xfffe ends the
# script (skipping the current record) and 0xffff restarts it (which loops, as it does in the
# demo, so no case uses it).
SCRIPT_A_ADDR = 0x6842e0
SCRIPT_B_ADDR = 0x6e9a10
# run A: a plain sprite, one whose y is above 200 (skipped), the three left-clip widths and a
# right-clipped one.  The record that peeks the terminator is not drawn, so the last record is
# a spare.
A_RECS = [(100, 200), (160, 500), (0, 200), (5, 200), (15, 200), (319, 200), (300, 200),
          (0xfffe, 0)]
# run B: two sprites, the second at y = 210 (drawn past the bottom of the frame) and a spare.
B_RECS = [(200, 240), (160, 420), (300, 240), (0xfffe, 0)]


def script_bytes(recs):
    return b''.join(struct.pack('<HH', x & 0xffff, y & 0xffff) for x, y in recs)


WALK = [('A', SCRIPT_A_ADDR, A_RECS), ('B', SCRIPT_B_ADDR, B_RECS)]
walk_meta = []
for i, (who, addr, recs) in enumerate(WALK):
    E.mu.mem_write(addr, script_bytes(recs))
    call(0x425a34 if who == 'A' else 0x425aa5, [addr])
    before = E.rd(0x425a28 if who == 'A' else 0x425a30)
    E.mu.mem_write(frame, init)
    E.wr(0x8764f0, frame)
    call(0x425a45 if who == 'A' else 0x425ab6)
    dump('walk/%02d.bin' % i, frame, FRAME)
    after = E.rd(0x425a28 if who == 'A' else 0x425a30)
    walk_meta.append({'i': i, 'who': who, 'before': before, 'after': after})
    print('walk %d: %s %#x -> %#x' % (i, who, before, after), flush=True)

# ---- 0x418759, the subtract fade
LEVELS = [0, 37, 255, 300]
for i, lvl in enumerate(LEVELS):
    E.mu.mem_write(frame, init)
    E.wr(0x8764f0, frame)
    call(0x418759, [frame, lvl])
    dump('fade/%02d.bin' % i, frame, FRAME)
    meta['fade'].append({'i': i, 'level': lvl})
    print('fade %d: level %d' % (i, lvl), flush=True)

meta['blits'] = BLITS
meta['scriptA'] = A_RECS
meta['scriptB'] = B_RECS
meta['walk'] = walk_meta
meta['scriptAAddr'] = SCRIPT_A_ADDR
meta['scriptBAddr'] = SCRIPT_B_ADDR
json.dump(meta, open(os.path.join(out, 'meta.json'), 'w'), indent=1)
print('wrote', out, flush=True)
