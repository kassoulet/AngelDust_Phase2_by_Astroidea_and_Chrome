#!/usr/bin/env python3
"""o4probe.py - ground truth for the order-4 routines, by calling them directly.

usage: python3 o4probe.py OUTDIR

The demo needs about an hour to reach order 4, so this probe does not run the demo's timeline.
It loads the exe image (re/emu.py) and calls the routines the order uses with prepared memory:

  0x402304  build the 50x80 word map at 0x5866b8      -> OUTDIR/bandmap.bin (8000 bytes)
  0x4248f5  four 256-word tables in the image          -> OUTDIR/star.bin (2048 bytes)
  0x42408b  set up the starfield's five (index, speed) pairs, then
  0x4240e7  the starfield, 22 times                    -> OUTDIR/star/NN.bin (64000 bytes each)
  0x402439  build the sine table (index 100, phase as float32 0.025)
                                                        -> OUTDIR/sine.bin (257 bytes)
  0x4251f0  the band, 8 times                          -> OUTDIR/band/NN.bin (64000 bytes each)
  0x418abf  the two crossfades the order runs after the starfield (0x406401, 0x406420),
            with archive entries 15 and 16 as their first argument
                                                        -> OUTDIR/cross/NN.bin (64000 bytes each)

The starfield reads the texture pointer [0x8764f4] (the zoom page, archive entry 14 =
web/data/order2/zoom.bin) and the frame pointer [0x8764ec].  The band reads [0x865110] (archive
entry 2 = web/data/order3/source.bin) and [0x865114] (the frame); its frame starts as a fixed
pattern so the test can tell an untouched byte from a written one.

Call 0 returns 0x4240e7's first 5 passes with the setup values, call 5 advances the parameters,
call 9 is the 10th and rotates the five indices (0x4248a5).
"""
import os
import struct
import sys

os.environ.setdefault('EMULOG', '0')
sys.path.insert(0, '/mnt/data/SynologyDrive/code/current/demoports/dilemma_angeldust2/re')
import emu as E
from unicorn import UcError
from unicorn.x86_const import UC_X86_REG_EAX, UC_X86_REG_EIP, UC_X86_REG_ESP

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
FRAME = 0xfa00
out = sys.argv[1] if len(sys.argv) > 1 else '/tmp/ad2/o4probe'
os.makedirs(out, exist_ok=True)


def call(addr, args=(), count=200_000_000):
    """cdecl call of a routine in the image; returns after its ret (sentinel ud2 at E.RA)."""
    sp = E.R(E.UC_X86_REG_ESP)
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
    open(os.path.join(out, name), 'wb').write(bytes(E.mu.mem_read(addr, n)))


def distinct(b):
    return len(set(b))


E.W(UC_X86_REG_ESP, E.STACK - 0x100)
os.makedirs(os.path.join(out, 'star'), exist_ok=True)
os.makedirs(os.path.join(out, 'band'), exist_ok=True)

# ---- the band's 50x80 projection map (built once by 0x402304 from 0x404c7c)
call(0x402304)
tbl = bytes(E.mu.mem_read(0x5866b8, 8000))
dump('bandmap.bin', 0x5866b8, 8000)
print('bandmap: %d distinct bytes, first words %s'
      % (distinct(tbl), [hex(w) for w in struct.unpack_from('<8H', tbl)]), flush=True)

# ---- the starfield's four tables (initialised data in the image)
dump('star.bin', 0x4248f5, 2048)
print('star tables: first words %s'
      % [hex(w) for w in struct.unpack_from('<4H', bytes(E.mu.mem_read(0x4248f5, 8)))], flush=True)

# ---- the sine table (0x4063d9 pushes the float32 phase, eax is the index)
E.W(UC_X86_REG_EAX, 100)
call(0x402439, [struct.unpack('<I', struct.pack('<f', 0.025))[0]])
sine = bytes(E.mu.mem_read(0x843927, 0x101))
dump('sine.bin', 0x843927, 0x101)
print('sine: %d distinct, tab[1..4] = %s'
      % (distinct(sine), list(sine[1:5])), flush=True)

# ---- the starfield
tex = E.alloc(0x10000)
E.mu.mem_write(tex, open(os.path.join(ROOT, 'web/data/order2/zoom.bin'), 'rb').read())
frame = E.alloc(FRAME)
E.wr(0x8764f4, tex)
E.wr(0x8764ec, frame)
call(0x42408b)
for i in range(22):
    E.mu.mem_write(frame, b'\0' * FRAME)          # 0x406393 clears it before the call
    call(0x4240e7)
    dump('star/%02d.bin' % i, frame, FRAME)
print('star: 22 frames; last has %d distinct bytes' % distinct(bytes(E.mu.mem_read(frame, FRAME))),
      flush=True)

# ---- the band
src = E.alloc(0x10000)
E.mu.mem_write(src, open(os.path.join(ROOT, 'web/data/order3/source.bin'), 'rb').read())
bfr = E.alloc(FRAME)
E.wr(0x865110, src)
E.wr(0x865114, bfr)
E.wr(0x4252c7, 0)
pattern = bytes((i * 13) & 0xff for i in range(FRAME))
for i in range(8):
    E.mu.mem_write(bfr, pattern)
    call(0x4251f0)
    dump('band/%02d.bin' % i, bfr, FRAME)
    st = bytes(E.mu.mem_read(0x4252c7, 2))
    print('band %d: state %02x:%02x, %d bytes differ from the pattern'
          % (i, st[1], st[0], sum(1 for a, b in zip(bytes(E.mu.mem_read(bfr, FRAME)), pattern) if a != b)),
          flush=True)

# ---- the two crossfades (0x406401 and 0x406420)
#
# 0x418abf(a, b, out, level) stores `out = trunc(level/255 * a) + trunc((255-level)/255 * b)`:
# the level weights its FIRST argument.  The order passes the archive page there and the
# starfield frame as the second (0x406401: push level, push frame, push frame, push 0x822a28).
src15 = E.alloc(FRAME)
src16 = E.alloc(FRAME)
E.mu.mem_write(src15, open(os.path.join(ROOT, 'web/data/order4/source15.bin'), 'rb').read())
E.mu.mem_write(src16, open(os.path.join(ROOT, 'web/data/order4/source16.bin'), 'rb').read())
dst = E.alloc(FRAME)
pat = bytes((i * 7) & 0xff for i in range(FRAME))
# the crossfade reads the 256x256 table at 0x6549f8, which 0x40212b builds at start-up (it ends
# by jumping to the shared epilogue at 0x401a9b, so it can be called like any routine)
call(0x40212b)
os.makedirs(os.path.join(out, 'cross'), exist_ok=True)
for i, (src, level) in enumerate(((src15, 200), (src16, 137))):
    E.mu.mem_write(dst, pat)
    call(0x418abf, [src, dst, dst, level])
    dump('cross/%02d.bin' % i, dst, FRAME)
    print('cross %d: level %d, %d distinct bytes'
          % (i, level, distinct(bytes(E.mu.mem_read(dst, FRAME)))), flush=True)

print('wrote', out, flush=True)
