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
  0x406393  the order's whole frame chain (clear, starfield, sine table, the two crossfades,
            the band, the dither, the brightness add) with the counters set directly
                                                        -> OUTDIR/chain/NN.bin (64000 bytes each)

The starfield reads the texture pointer [0x8764f4] (the zoom page, archive entry 14 =
web/data/order2/zoom.bin) and the frame pointer [0x8764ec].  The band reads [0x865110] (archive
entry 2 = web/data/order3/source.bin) and [0x865114] (the frame); its frame starts as a fixed
pattern so the test can tell an untouched byte from a written one.

Call 0 returns 0x4240e7's first 5 passes with the setup values, call 5 advances the parameters,
call 9 is the 10th and rotates the five indices (0x4248a5).
"""
import json
import os
import struct
import sys

os.environ.setdefault('EMULOG', '0')
sys.path.insert(0, '/mnt/data/SynologyDrive/code/current/demoports/dilemma_angeldust2/re')
import emu as E
from unicorn import UcError
from unicorn import UC_HOOK_CODE, UC_HOOK_MEM_WRITE
from unicorn.x86_const import (UC_X86_REG_EAX, UC_X86_REG_EBP, UC_X86_REG_EIP, UC_X86_REG_ESP,
                              UC_X86_REG_FPCW)

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
FRAME = 0xfa00
out = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/tmp/claude/ad2/o4probe')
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
# The demo's C runtime leaves the x87 in double precision (control word 0x027f), so its
# `(a/255)*b` products are rounded to 53 bits before `fistp`; the reset default (0x037f,
# extended) rounds later and gives a table that is one higher in 12 entries.
E.mu.reg_write(UC_X86_REG_FPCW, 0x027F)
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
dump('fade.bin', 0x6549f8, 0x10000)          # the 256x256 multiply table it builds
os.makedirs(os.path.join(out, 'cross'), exist_ok=True)
for i, (page, level) in enumerate(((src15, 200), (src16, 137))):
    E.mu.mem_write(dst, pat)
    call(0x418abf, [page, dst, dst, level])
    dump('cross/%02d.bin' % i, dst, FRAME)
    print('cross %d: level %d, %d distinct bytes'
          % (i, level, distinct(bytes(E.mu.mem_read(dst, FRAME)))), flush=True)

# ---- the whole frame chain (0x406393 .. 0x4064c1)
#
# The chain is inline in the order's loop, so this starts at 0x406393 with the counters set and
# stops just before the present call (0x4064c6).  Its only locals are [ebp-0xc] / [ebp-8], so
# ebp points at scratch memory.  The noise table at 0x664ee0 is the demo's Watcom rand() table
# (0x40115c); it is a pure LCG from seed 1, so it is generated here and dumped for the JS test.
def noise_table(n):
    seed, out_ = 1, bytearray(n)
    for i in range(n):
        seed = (seed * 0x41C64E6D + 0x3039) & 0xffffffff
        out_[i] = (seed >> 23) & 0xff
    return bytes(out_)


E.mu.mem_write(0x664ee0, noise_table(128000))
dump('noise.bin', 0x664ee0, 128000)
E.mu.mem_write(0x822a28, open(os.path.join(ROOT, 'web/data/order4/source15.bin'), 'rb').read())
E.mu.mem_write(0x802a28, open(os.path.join(ROOT, 'web/data/order4/source16.bin'), 'rb').read())
E.wr(0x8764f4, tex)                    # the starfield's texture: the zoom page
E.wr(0x8764ec, frame)                  # the frame the chain draws into
E.wr(0x865114, frame)                  # the band's frame ([0x865114] = [0x8764ec], 0x40611e)
E.wr(0x865110, src)                    # the band's texture: archive entry 2
E.wr(0x8764b0, 0)                      # t = 0 for this order
E.mu.mem_write(0x87c119, b'\x02')      # dither mode 2
E.wr(0x4252c7, 0)                      # the band's scroll word
E.wr(0x87646c, 0)                      # the dither's noise window
E.wr(0x8764e4, E.alloc(FRAME))         # the next order's buffer; unused here
call(0x42408b)                         # the five (index, speed) pairs of the starfield

chain = [
    (0x00, 1, 1, 0x00, 0x00),      # row key sets nothing; row < 0x38 -> band; brightness 0x100
    (0x00, 1, 0, 0xc8, 0xc8),      # pages != cur: fade keys, band, no brightness (pages != cur)
    (0x38, 1, 0, 0xaf, 0x96),      # row 0x38: band (even), brightness 0
    (0x39, 1, 0, 0x96, 0x64),      # row 0x39: no band (odd), no brightness
    (0x3a, 1, 0, 0x7d, 0x32),      # row 0x3a: band again
    (0x10, 0, 0, 0x64, 0x00),      # pages == cur: no fade keys, brightness (0x10-0x10)<<4 = 0
    (0x0e, 1, 1, 0x4b, 0x00),      # glow key; brightness (0x10-0x0e)<<4 = 32
    (0x20, 1, 1, 0x00, 0x00),      # pages == cur, row >= 0x38: nothing but the chain
]
sp = E.alloc(0x200) + 0x100
bp = E.alloc(0x400) + 0x200
os.makedirs(os.path.join(out, 'chain'), exist_ok=True)
# the frame after each stage of the chain, for the last present only
stages = {0x4063ab: 'star', 0x40641d: 'cross1', 0x40643c: 'cross2',
          0x406482: 'band', 0x40648e: 'dither', 0x4064c1: 'bright'}
meta = []
for i, (row, pages, cur, glow, fade) in enumerate(chain):
    E.wr(0x87654c, row)
    E.wr(0x876550, pages)
    E.wr(0x8764cc, cur)
    E.wr(0x876514, glow)
    E.wr(0x8764fc, fade)
    win = E.rd(0x87646c)
    E.W(UC_X86_REG_ESP, sp)
    E.W(UC_X86_REG_EBP, bp)
    def hook(uc, addr, size, ud, stages=stages, i=i):
        if addr in stages:
            dump('chain/stage_%02d_%s.bin' % (i, stages[addr]), frame, FRAME)
    h = E.mu.hook_add(UC_HOOK_CODE, hook)
    E.mu.emu_start(0x406393, 0x4064cb, count=200_000_000)
    E.mu.hook_del(h)
    dump('chain/%02d.bin' % i, frame, FRAME)
    dump('chain/sine_%02d.bin' % i, 0x843927, 0x101)
    scroll = E.rd(0x4252c7, 2)
    meta.append({'i': i, 'row': row, 'pages': pages, 'cur': cur, 'glow': glow,
                 'fade': fade, 'win': win, 'scroll': struct.unpack('<H', scroll)[0]})
    print('chain %d: row %#04x pages %d cur %d glow %d fade %d win %#x band %#06x,'
          ' esp back %s, %d distinct'
          % (i, row, pages, cur, glow, fade, win, struct.unpack('<H', scroll)[0],
             E.R(UC_X86_REG_ESP) == sp, distinct(bytes(E.mu.mem_read(frame, FRAME)))),
          flush=True)
json.dump(meta, open(os.path.join(out, 'chain.json'), 'w'))

print('wrote', out, flush=True)
