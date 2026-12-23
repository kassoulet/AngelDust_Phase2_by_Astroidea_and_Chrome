#!/usr/bin/env python3
"""o6probe.py - ground truth for the order-6 drawing routines, by calling them directly.

usage: python3 o6probe.py OUTDIR

The demo needs about an hour to reach order 6, so this probe does not run its timeline.  It
loads the exe image (re/emu.py) and calls the routines the order's loop calls, with the
buffers at the addresses the demo loads them to:

  0x4250f8  the left-hand band, no arguments.  It draws 80x50 bytes at frame + 0x9605 +
            [0x87653c], samples [0x865110] through the sine table at 0x843927 and the 50x80
            word map at 0x5866b8, then stores a 0x64 border.  Its scroll word is 0x4251eb.
                                                          -> OUTDIR/band/NN.bin (64000 bytes)
  0x425776  a 32x200 strip copy from 0x6ca010 (archive entry 18) into the frame argument,
            scrolled by the dword at 0x425772 (+0x20 per call, wrap at 0x7d00).
                                                          -> OUTDIR/strip/NN.bin (64000 bytes)
  0x425350  the tunnel screen, (page, frame + 0x14).  It calls 0x425464 (two 256-byte tables
            from the ring bytes 0x42571b / 0x42571c), 0x425414 (fill 0x832a28 from the ramp at
            0x42585b) when [0x87c11c] == 1, 0x425389 (draw 200 x 255 pixels), 0x425442 (rotate
            the ramp) and 0x42571d (store the 0xc8 border).
                                                          -> OUTDIR/tunnel/NN.bin (64000 bytes)
                                                             OUTDIR/tunnel/tables_NN.bin (512)
                                                             OUTDIR/tunnel/ramp_NN.bin (256)
                                                             OUTDIR/tunnel/src_NN.bin (64000)
  0x41873d  the saturated add, dst[i] = min(dst[i] + src[i], 0xff).  Four direct calls with
            the loop's three source/destination pairs (entry 20 at 0x6aac10 + 0x2580, entry 21
            at 0x6ba610 + 0xa280 and entry 21 at its start) and one 64,000-byte case.
                                                          -> OUTDIR/adds/NN.bin (64000 bytes)
            then the loop's own three-call block 0x406ba9..0x406c35 for four
            ([0x8764cc], [0x876550], [0x876514]) combinations.
                                                          -> OUTDIR/adds/block_NN.bin (64000 bytes)

The sine table and the 50x80 map are built once by order 4 (0x402439 and 0x402304) and order 6
never rebuilds them, so the probe builds the table with order 4's last arguments (index 100,
phase float32 0.025) and copies web/data/order4/bandmap.bin to 0x5866b8.  They are inputs of
the port, not state of this order.

0x425350 samples the page [0x8764f4].  At order 6 the setup copies archive call 17 (64,000
bytes, at 0x6d9a10) over that page, so the real input is entry 17; the routine does not care
what the bytes are, and these calls use archive entry 14 at 0x812a28 (65,536 bytes) instead.
0x425389 samples up to offset 81,856 in principle, so the probe also loads archive entry 15 at
0x822a28, which is what follows the page in the demo; `meta.json` records the highest offset
the draw reached.  re/o6run.py dumps the real page from the demo's own timeline.
"""
import json
import math
import os
import struct
import sys

os.environ.setdefault('EMULOG', '0')
sys.path.insert(0, '/mnt/data/SynologyDrive/code/current/demoports/dilemma_angeldust2/re')
import emu as E
from unicorn import UcError
from unicorn import UC_HOOK_CODE
from unicorn.x86_const import (UC_X86_REG_EAX, UC_X86_REG_EIP, UC_X86_REG_ESI,
                              UC_X86_REG_ESP, UC_X86_REG_FPCW)

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
FRAME = 0xfa00
out = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/tmp/claude/ad2/o6probe')
os.makedirs(out, exist_ok=True)


def read(rel):
    return open(os.path.join(ROOT, rel), 'rb').read()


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


def distinct(b):
    return len(set(b))


E.W(UC_X86_REG_ESP, E.STACK - 0x100)
# the demo's C runtime leaves the x87 in double precision; the sine table and the band map of
# order 4 depend on it (see re/NOTES.md session 16)
E.mu.reg_write(UC_X86_REG_FPCW, 0x027F)

# ---- the sources at the addresses the demo loads them to
E.mu.mem_write(0x7d2a28, read('web/data/order3/source.bin'))      # entry 2, 65,536
E.mu.mem_write(0x812a28, read('web/data/order2/zoom.bin'))        # entry 14, 65,536
E.mu.mem_write(0x822a28, read('web/data/order4/source15.bin'))    # entry 15, 64,000
E.mu.mem_write(0x6ca010, read('web/data/order6/strip.bin'))       # entry 18 twice, 64,000
E.mu.mem_write(0x5866b8, read('web/data/order4/bandmap.bin'))     # 50x80 words, 8,000

# ---- the sine table order 4 left at 0x843927 (index 100, phase float32 0.025)
E.W(UC_X86_REG_EAX, 100)
call(0x402439, [struct.unpack('<I', struct.pack('<f', 0.025))[0]])
dump('sine.bin', 0x843927, 0x101)
print('sine: tab[1..4] = %s' % list(bytes(E.mu.mem_read(0x843927, 4))), flush=True)

frame = E.alloc(FRAME)
E.wr(0x865114, frame)                       # the band's frame
E.wr(0x8764ec, frame)
E.wr(0x865110, 0x7d2a28)                    # the band's texture: archive entry 2
pattern = bytes((i * 13) & 0xff for i in range(FRAME))

# ---- 0x4250f8, the left-hand band (four calls; the scroll word carries)
BAND_CASES = [
    {'row': 0x20, 'state': 0x0000},
    {'row': 0x20, 'state': None},           # continue from the first call
    {'row': 0x50, 'state': 0x03fe},
    {'row': 0x00, 'state': 0x18f0},
]
band_meta = []
for i, case in enumerate(BAND_CASES):
    E.mu.mem_write(frame, pattern)
    for r in range(0x6e, 0xc8):             # the loop clears rows 0x6e..0xc7 first (0x406ab0)
        E.mu.mem_write(frame + r * 320, b'\0' * 0x36)
    if case['state'] is not None:
        E.wr(0x4251eb, case['state'], 2)
    E.wr(0x87653c, case['row'] * 320)
    before = struct.unpack('<H', bytes(E.mu.mem_read(0x4251eb, 2)))[0]
    call(0x4250f8)
    dump('band/%02d.bin' % i, frame, FRAME)
    after = struct.unpack('<H', bytes(E.mu.mem_read(0x4251eb, 2)))[0]
    band_meta.append({'i': i, 'row': case['row'], 'state': before, 'after': after})
    print('band %d: row %#04x state %#06x -> %#06x, %d distinct'
          % (i, case['row'], before, after, distinct(bytes(E.mu.mem_read(frame, FRAME)))),
          flush=True)

# ---- 0x425776, the strip copy (four calls; the scroll dword carries)
STRIP_CASES = [{'off': 0}, {'off': 0x28}, {'off': 0x140}, {'off': 0x140}]
E.wr(0x425772, 0)
strip_meta = []
for i, case in enumerate(STRIP_CASES):
    E.mu.mem_write(frame, pattern)
    call(0x425776, [frame + 0x0a + case['off']])
    dump('strip/%02d.bin' % i, frame, FRAME)
    scroll = E.rd(0x425772)
    strip_meta.append({'i': i, 'off': case['off'], 'after': scroll})
    print('strip %d: dst frame+%#x, scroll %#x' % (i, 0x0a + case['off'], scroll), flush=True)
dump('strip_src.bin', 0x6ca010, 0xfa00)

# ---- 0x425350, the tunnel screen (three draws with [0x87c11c] = 1, one with it 0)
dump('ramp.bin', 0x42585b, 0x100)           # the image's initialised ramp
TUNNEL_CASES = [{'t': 0.0, 'flag': 1}, {'t': 0.5, 'flag': 1},
                {'t': 2.0, 'flag': 1}, {'t': 2.0, 'flag': 0}]
MAXREAD = [0]


def hook(uc, addr, size, ud):
    if addr == 0x4253e7:                    # `mov ax, word[esi]`, the page read
        esi = E.R(UC_X86_REG_ESI)
        if 0x812a28 <= esi < 0x900000:
            MAXREAD[0] = max(MAXREAD[0], esi - 0x812a28)


tunnel_meta = []
for i, case in enumerate(TUNNEL_CASES):
    tf = struct.unpack('<f', struct.pack('<f', case['t']))[0]
    x = int(math.trunc(math.sin(tf) * 30 + 13)) & 0xff
    y = int(math.trunc(math.cos(tf) * 20)) & 0xff
    E.mu.mem_write(0x42571b, bytes([x]))
    E.mu.mem_write(0x42571c, bytes([y]))
    E.mu.mem_write(0x87c11c, bytes([case['flag']]))
    E.mu.mem_write(frame, pattern)
    h = E.mu.hook_add(UC_HOOK_CODE, hook, begin=0x4253e7, end=0x4253e7)
    call(0x425350, [0x812a28, frame + 0x14])
    E.mu.hook_del(h)
    dump('tunnel/%02d.bin' % i, frame, FRAME)
    dump('tunnel/tables_%02d.bin' % i, 0x42549b, 0x200)
    dump('tunnel/ramp_%02d.bin' % i, 0x42585b, 0x100)
    dump('tunnel/src_%02d.bin' % i, 0x832a28, FRAME)
    tunnel_meta.append({'i': i, 't': tf, 'x': x, 'y': y, 'flag': case['flag'],
                        'maxread': MAXREAD[0]})
    print('tunnel %d: t %g, ring %#04x %#04x, flag %d, %d distinct, max page offset %#x'
          % (i, tf, x, y, case['flag'], distinct(bytes(E.mu.mem_read(frame, FRAME))),
             MAXREAD[0]), flush=True)

# ---- 0x41873d, the saturated page add (the loop's sources, then the loop's own block)
E.mu.mem_write(0x6aac10, read('web/data/order6/glowA.bin'))      # entry 20, 64,000
dump('add_A.bin', 0x6aac10, FRAME)
E.mu.mem_write(0x6ba610, read('web/data/order6/glowB.bin'))      # entry 21, 64,000
dump('add_B.bin', 0x6ba610, FRAME)
extra = E.alloc(FRAME)
E.mu.mem_write(extra, bytes((k * 251) & 0xff for k in range(FRAME)))
ADD_CASES = [
    {'dst': 0x2580, 'src': 0x6ad190, 'file': 'A', 'srcOff': 0x2580, 'len': 0x4b00},
    {'dst': 0xa280, 'src': 0x6c4890, 'file': 'B', 'srcOff': 0xa280, 'len': 0x4b00},
    {'dst': 0xa280, 'src': 0x6ba610, 'file': 'B', 'srcOff': 0, 'len': 0x4b00},
    {'dst': 0x0000, 'src': extra, 'file': 'X', 'srcOff': 0, 'len': FRAME},
]
add_meta = []
for i, case in enumerate(ADD_CASES):
    E.mu.mem_write(frame, pattern)
    call(0x41873d, [case['src'], frame + case['dst'], case['len']])   # (src, dst, len)
    dump('adds/%02d.bin' % i, frame, FRAME)
    add_meta.append({'i': i, 'dst': case['dst'], 'file': case['file'],
                     'srcOff': case['srcOff'], 'len': case['len']})
    print('add %d: dst frame+%#x, src %s+%#x, %#x bytes'
          % (i, case['dst'], case['file'], case['srcOff'], case['len']), flush=True)

# the loop's three calls at 0x406ba9..0x406c35, which read [0x8764cc], [0x876550] and
# [0x876514]; the block writes only frame + 0x2580 and frame + 0xa280
BLOCK_START, BLOCK_STOP = 0x406ba9, 0x406c35
BLOCK_CASES = [
    {'cur': 2, 'pages': 2, 'glow': 200},         # pages == cur, glow != 0
    {'cur': 2, 'pages': 4, 'glow': 200},         # pages != cur, glow != 0
    {'cur': 2, 'pages': 4, 'glow': 0},           # glow == 0
    {'cur': 4, 'pages': 4, 'glow': 0},           # pages == cur and glow == 0
]
block_meta = []
for i, case in enumerate(BLOCK_CASES):
    E.mu.mem_write(frame, pattern)
    E.W(UC_X86_REG_ESP, E.STACK - 0x200)
    E.wr(0x8764ec, frame)
    E.wr(0x8764cc, case['cur'])
    E.wr(0x876550, case['pages'])
    E.wr(0x876514, case['glow'])
    E.mu.emu_start(BLOCK_START, BLOCK_STOP, count=10_000_000)
    dump('adds/block_%02d.bin' % i, frame, FRAME)
    block_meta.append({'i': i, 'cur': case['cur'], 'pages': case['pages'],
                       'glow': case['glow']})
    print('add block %d: cur %d pages %d glow %d'
          % (i, case['cur'], case['pages'], case['glow']), flush=True)

json.dump({'band': band_meta, 'strip': strip_meta, 'tunnel': tunnel_meta,
           'add': add_meta, 'addBlock': block_meta, 'maxread': MAXREAD[0]},
          open(os.path.join(out, 'meta.json'), 'w'), indent=1)
print('wrote', out, flush=True)
