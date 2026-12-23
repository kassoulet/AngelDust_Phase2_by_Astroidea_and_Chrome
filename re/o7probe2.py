#!/usr/bin/env python3
"""o7probe2.py - order 7's phase A and phase B presents, from the demo's own setup and loops.

usage: python3 o7probe2.py OUTDIR [NPRES_A] [NPRES_B]

The demo's timeline needs about an hour of harness time to reach order 7, so this probe runs the
init only as far as the archive/generator load (the first frame loop, 0x404d3f) and then jumps
into order 7's own setup (0x406c57) with the order counter in EAX, exactly as order 6's exit
leaves it.  From there nothing is reimplemented: the loop bodies 0x406d23..0x4072c0 (phase A,
present 0x40727a, frame [0x8764f0]) and 0x4072f7..0x407533 (phase B, present 0x40751c, frame
[0x8764f0] + 0xfa00) run for real, one present at a time, with the tracker row and the music
order (the two values 0x4010b3 publishes) and the frame time [0x8764b0] set per present - the
16 ms timer that adds [0x8764ac] to it is modelled by setting t.

Phase A ends when `cur + 2 == pages`; the probe makes the last A present use pages = cur + 2 so
the fall-through into the phase B setup (0x4072c6) is the demo's own.  Phase B's loop starts at
0x4072f7 (its setup has already run) and every present is driven the same way.

Per present it writes

  OUTDIR/aN/frame.bin     [0x8764f0], 64,000 bytes
  OUTDIR/bN/frame.bin     [0x8764f0] + 0xfa00, 64,000 bytes
  OUTDIR/bN/terrain.bin   0x49c338 (what 0x402dd4 drew, before the polar warp), 64,000 bytes
  OUTDIR/meta.json        n, phase, row, pages, cur, glow, t (float32 bits), c11a, c11e, c120,
                          c11b, c123, the rotozoom state 0x41a078 / 0x41a07c / 0x41a080 /
                          0x41a084, the ring bytes 0x41a0c0 / 0x41a0c2, the camera 0x8650ec /
                          0x8650f0 / 0x8650f8 / 0x865104 / 0x865100, the delay 0x876508, the
                          band row 0x87653c, the sprite script pointers 0x425a28 / 0x425a30

and once, at the end of the init:

  OUTDIR/scriptA.bin      0x6842e0, 28,012 bytes (archive call 23, entry 22)
  OUTDIR/scriptB.bin      0x6e9a10, 14,458 bytes (archive call 24, entry 23)
  OUTDIR/addA.bin         0x69b210, 64,000 bytes (archive call 25, entry 24)
  OUTDIR/addB.bin         0x743328, 64,000 bytes (archive call 26, entry 25)
  OUTDIR/plateA.bin       0x6ed4a8, 9,600 bytes (archive call 27, entry 26)
  OUTDIR/plateB.bin       0x6f1fa8, 9,600 bytes (archive call 28, entry 27)
  OUTDIR/page7.bin        0x68b810, 64,000 bytes (archive call 7)
  OUTDIR/terrain_field.bin 0x48c338  (the heightmap 0x402931 builds), 64,000 bytes
  OUTDIR/terrain_shade.bin 0x47c338  (its shade map), 64,000 bytes
  OUTDIR/noise.bin        0x664ee0, 128,000 bytes (the noise table and its one-byte overrun)

The last three show what the load-time generators left behind; the archive bins are the memory
of the demo at order 7, which is what the port ships (they are checked against the ported
decoder by web/tools/test-order7.mjs).
"""
import json
import os
import struct
import sys

os.environ['ITCLOCK'] = '0'
os.environ.setdefault('EMULOG', '0')
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import emu as E
from unicorn import UcError, UC_HOOK_CODE
from unicorn.x86_const import (UC_X86_REG_EAX, UC_X86_REG_EBX, UC_X86_REG_ECX, UC_X86_REG_EDX,
                               UC_X86_REG_EBP, UC_X86_REG_EIP, UC_X86_REG_ESI,
                               UC_X86_REG_ESP, UC_X86_REG_EDI, UC_X86_REG_FPCW)

FRAME = 0xfa00
SETUP = 0x406c57                            # order 7's setup (EAX = the order counter)
A_LOOP = 0x406d23                           # phase A's loop head (calls 0x4010b3 first)
A_PRESENT = 0x40727a                        # `call 0x409d3f`, after `mov eax,[0x8764f0]`
B_SETUP = 0x4072c6                          # phase B's setup, the fall-through
B_LOOP = 0x4072f7                           # phase B's loop head
B_PRESENT = 0x40751c                        # `call 0x409d3f`, frame [0x8764f0] + 0xfa00
# 0x404dac is just after the two calls that set the load-time state order 7 inherits: the
# 0x418718 copy of page 7 (0x68b810) into the rotozoom's slide buffer [0x8764ec] and the
# 0x41872a clear of the frame [0x8764f0].  Stopping earlier (0x404d43) leaves the slide buffer
# holding the archive decoder's scratch, which made the first 18 rows of every phase-A frame
# differ.  The tracker call at 0x404dac is the first thing the probe replaces.
LOAD_END = 0x404dac

# (0x404d3f is *inside* the `mov dword [0x86510c],0` at 0x404d39, so it is not a stop address;
# 0x404d43 is the first instruction boundary after the load.  The order-0 block is only reached
# once the archive has been decoded and the load-time generators have run.)

out = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/tmp/claude/ad2/o7probe2')
os.makedirs(out, exist_ok=True)


def f32bits(x):
    return struct.unpack('<I', struct.pack('<f', x))[0]


def f32(x):
    return struct.unpack('<f', struct.pack('<f', x))[0]


def dump(name, addr, n):
    path = os.path.join(out, name)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, 'wb').write(bytes(E.mu.mem_read(addr, n)))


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

print('running the init to %#x (the archive decode and the load-time generators)' % LOAD_END,
      flush=True)
# the demo's own range decoder runs in guest code, so the load is a few billion instructions:
# step it in chunks and stop when the first frame routine is reached.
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
print('init done; the buffers are at %#x %#x %#x %#x %#x'
      % (E.rd(0x8764f0), E.rd(0x8764ec), E.rd(0x8764f4), E.rd(0x8764e4), E.rd(0x8764e8)),
      flush=True)

# the memory the port ships (or checks), as the load left it
dump('scriptA.bin', 0x6842e0, 28012)
dump('scriptB.bin', 0x6e9a10, 14458)
dump('addA.bin', 0x69b210, FRAME)
dump('addB.bin', 0x743328, FRAME)
dump('plateA.bin', 0x6ed4a8, 0x2580)
dump('plateB.bin', 0x6f1fa8, 0x2580)
dump('page7.bin', 0x68b810, FRAME)
dump('terrain_field.bin', 0x48c338, 0x10000)
dump('terrain_shade.bin', 0x47c338, 0x10000)
dump('noise.bin', 0x664ee0, 0x1f400 + 1)
dump('band_sine.bin', 0x843927, 0x101)
dump('band_map.bin', 0x5866b8, 8000)
print('scriptA head %s, scriptB head %s'
      % (bytes(E.mu.mem_read(0x6842e0, 8)).hex(), bytes(E.mu.mem_read(0x6e9a10, 8)).hex()),
      flush=True)

# ---- the two sequences ---------------------------------------------------------------
# (row, pages delta from cur, t).  Phase A: the glow keys are 3, 0xa, 0xe, 0x13, 0x19, 0x1d,
# 0x23, 0x2b, 0x33, 0x3c with pages == cur and 0, 3, 6, 8, 0xb, 0xe, 0x10, 0x16, 0x1c, 0x20,
# 0x23, 0x26, 0x28, 0x2b, 0x2e, 0x30, 0x33, 0x36, 0x38, 0x3b, 0x3e with pages != cur, decaying
# by 25 (0x3c) / 50 (0x3e) when the counter is above 0.  The sprite steps need glow == 0:
# script A when pages == cur, script B when pages != cur.
SEQ_A = [
    (0x00, 0, 0.0),        # glow 0, pages == cur: script A walks, lens table from the setup (0)
    (0x00, 0, 3.5),        # script A again, the table now built from the previous present
    (0x01, 1, 12.5),       # pages != cur, row 1 is not a key: script B, glow 0
    (0x01, 1, 40.0),       # script B again
    (0x03, 0, 40.0),       # key (pages == cur) -> 200 - 25
    (0x21, 0, 77.7),       # pages == cur, 0x20 < row < 0x34: the band, delay scale 2.0
    (0x22, 0, 77.7),       # the band again through the c123 path
    (0x0a, 1, 100.0),      # key on the pages != cur list; row <= 0x20 -> band, c11b = 1
    (0x21, 1, 123.4),      # pages != cur, row > 0x20: the delayed band at 0x2580
    (0x39, 1, 150.0),      # row > 0x38: the (row - 0x38) << 5 fade
    (0x3a, 1, 150.0),      # glow 0 -> script B, and the fade again
    (0x01, 1, 200.0),      # script B again (c120 was set at row > 2)
    (0x00, 1, 200.0),      # row 0 with c120: the 0xff fade, script B
    (0x3c, 0, 200.0),      # key 0x3c (pages == cur) -> 200 - 25
    (0x00, 0, 220.0),      # the last one: the probe makes it pages = cur + 2 to end phase A
]
# Phase B: rows 0 and 0x20 are keys (0x20 also gets the extra -2), row 0x38 and 0x39 hit the
# `row > 0x38` fade, rows 0..2 the c120 flash, the plate switches on pages != cur.
SEQ_B = [
    (0x00, 0, 0.0),        # the setup: t 0, glow 0, [0x87c11a] = 1 (the page copy)
    (0x01, 0, 2.0),
    (0x20, 0, 8.0),        # the 0x20 key: glow 200, -2
    (0x21, 0, 8.0),
    (0x14, 0, 12.0),       # row 0x14: the plate at offset 0
    (0x15, 1, 12.0),       # pages != cur: plate B
    (0x38, 1, 20.0),
    (0x39, 1, 20.0),       # row > 0x38: the (row - 0x38) << 5 fade
    (0x0a, 1, 60.0),       # row 0x0a: the plate at row 160 + (0x28 - 0x14)
    (0x03, 1, 40.0),       # c120 = 1
    (0x00, 1, 40.0),       # the 0xff flash
    (0x20, 0, 100.0),      # pages == cur again: plate A
]

npres_a = int(sys.argv[2]) if len(sys.argv) > 2 else len(SEQ_A)
npres_b = int(sys.argv[3]) if len(sys.argv) > 3 else len(SEQ_B)
seq_a = SEQ_A[:npres_a]
seq_b = SEQ_B[:npres_b]

# Order 7's rotozoom writes into [0x8764f4] + 0x1f400 and only ever *fills* a varying part of
# it per present: 0x41a0e0 copies (0x1f400 - off) bytes of the previous content to the front
# (off = (0x578 - c2) + 320*(c0>>1), 66,150..120,750, so 7,250..61,850 bytes) and the band
# overwrites rows -33..34.  Rows below that keep what was there before, which in a real run is
# the previous order's leftover, in this probe the heap's.  Seed it with a fixed pattern so the
# frames are a defined function of the start state; web/js/scenes/order07.js seeds the same.
def seed_scratch():
    base = E.rd(0x8764f4) + 0x1f400
    n = 0x2940 + 0xfa00
    E.mu.mem_write(base - 0x2940, bytes((i * 73 + 5) & 0xff for i in range(n)))
    back = bytes(E.mu.mem_read(base - 0x2940, 8))
    print('seed: f4 %#x scratch %#x first bytes %s' % (E.rd(0x8764f4), base, list(back)), flush=True)
    dump('seed.bin', base - 0x2940, n)


seed_scratch()
cur0 = 0
E.W(UC_X86_REG_EAX, cur0)
eip = run(SETUP, A_LOOP)
if eip != A_LOOP:
    sys.exit('order 7 setup stopped at %#x' % eip)

meta = []
LAST_OFF = [0]


def on_off(uc, addr, size, ud):
    # 0x402eaf: just after `mov [ebp-0xc],eax` (a code hook fires *before* the instruction,
    # so reading [ebp-0xc] at 0x402eac gives the previous call's value)
    ebp = E.R(UC_X86_REG_EBP)
    LAST_OFF[0] = int.from_bytes(bytes(uc.mem_read(ebp - 0xc, 4)), 'little', signed=True)


E.mu.hook_add(UC_HOOK_CODE, on_off, begin=0x402eaf, end=0x402eaf)

# YRAW=1: every column of every ring, as 0x402bc9 computes it, so the port's terrainColumn can
# be diffed column by column (7 int32: col, y, top, h, off, scale, q).  Hooked at 0x402d11,
# just after `sar eax,0xb` and the yTop load, so eax+0x64 is the y and ebx the old top.
YRAW = os.environ.get('YRAW')
YBUF = []


def on_y(uc, addr, size, ud):
    ebp = E.R(UC_X86_REG_EBP)

    def i32(a):
        return int.from_bytes(bytes(uc.mem_read(a, 4)), 'little', signed=True)

    def sv(x):
        return x - 0x100000000 if x >= 0x80000000 else x

    eax = sv(E.R(UC_X86_REG_EAX))
    YBUF.append(struct.pack('<7i', i32(ebp - 4), eax + 0x64, sv(E.R(UC_X86_REG_EBX)),
                            i32(ebp - 0x3c), i32(ebp + 0x10), i32(ebp + 0x14), i32(ebp - 0x44)))


if YRAW:
    E.mu.hook_add(UC_HOOK_CODE, on_y, begin=0x402d11, end=0x402d11)

# ARAW=<present index>: dump phase A's frame after the clear (0x407011, just after 0x41872a) and
# after the lens warp (0x40702c, just after 0x42595c), so a failing present can be split into
# the rotozoom, the slide copy and the lens.
ARAW = os.environ.get('ARAW')
CUR_A = [None]


BBUF = []


def on_band(uc, addr, size, ud):
    # 0x41a3af: the column loop's head, so edi/ecx/ebx/ebp/esi are the state the write uses;
    # the row's Dv and the running d0 are globals.
    if CUR_A[0] is None or len(BBUF) >= 400:
        return
    ebp = E.R(UC_X86_REG_EBP)

    def i32(a):
        return int.from_bytes(bytes(uc.mem_read(a, 4)), 'little', signed=True)

    def sv(x):
        return x - 0x100000000 if x >= 0x80000000 else x

    BBUF.append(struct.pack('<7i', sv(E.R(UC_X86_REG_EDI)), sv(E.R(UC_X86_REG_ECX)),
                            sv(E.R(UC_X86_REG_EBX)), sv(E.R(UC_X86_REG_EBP)),
                            sv(E.R(UC_X86_REG_ESI)), i32(0x41a0d0), i32(0x41a094)))


def on_astage(uc, addr, size, ud):
    if CUR_A[0] is None:
        return
    name = {0x407011: 'postclear.bin', 0x40702c: 'postlens.bin'}.get(addr)
    path = os.path.join(out, CUR_A[0], name)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, 'wb').write(bytes(uc.mem_read(E.rd(0x8764f0), FRAME)))
    if addr == 0x40702c:
        open(os.path.join(out, CUR_A[0], 'band.bin'), 'wb').write(b''.join(BBUF))
        print('  band trace: %d columns' % len(BBUF), flush=True)


# 0x41a0e0 has run (0x407024 -> 0x407027) and the lens table 0x4046eb built is at 0x842428
def on_arot(uc, addr, size, ud):
    if CUR_A[0] is None:
        return
    d = os.path.join(out, CUR_A[0])
    os.makedirs(d, exist_ok=True)
    open(os.path.join(d, 'scratch.bin'), 'wb').write(
        bytes(uc.mem_read(E.rd(0x8764f4) + 0x1f400, FRAME)))
    open(os.path.join(d, 'lens.bin'), 'wb').write(bytes(uc.mem_read(0x842428, 4 * 320)))


if ARAW is not None:
    E.mu.hook_add(UC_HOOK_CODE, on_astage, begin=0x407011, end=0x407011)
    E.mu.hook_add(UC_HOOK_CODE, on_astage, begin=0x40702c, end=0x40702c)
    E.mu.hook_add(UC_HOOK_CODE, on_arot, begin=0x407027, end=0x407027)
    E.mu.hook_add(UC_HOOK_CODE, on_band, begin=0x41a3af, end=0x41a3af)


def dump_yraw(name):
    if not YRAW:
        return
    path = os.path.join(out, name)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, 'wb').write(b''.join(YBUF))
    print('  %s: %d ring columns' % (path, len(YBUF)), flush=True)
    del YBUF[:]


def record(phase, n, row, pages):
    return {
        'n': n, 'phase': phase, 'row': row, 'pages': pages,
        'cur': E.rd(0x8764cc), 'glow': E.rd(0x876514),
        't': E.rd(0x8764b0),
        'c11a': E.mu.mem_read(0x87c11a, 1)[0], 'c11e': E.mu.mem_read(0x87c11e, 1)[0],
        'c120': E.mu.mem_read(0x87c120, 1)[0], 'c11b': E.mu.mem_read(0x87c11b, 1)[0],
        'c123': E.mu.mem_read(0x87c123, 1)[0],
        'ax78': E.rd(0x41a078), 'ax7c': E.rd(0x41a07c),
        'ax80': E.rd(0x41a080), 'ax84': E.rd(0x41a084),
        'c0': E.rd(0x41a0c0) & 0xffff, 'c2': E.rd(0x41a0c2) & 0xffff,
        'ec': E.rd(0x8650ec), 'f0': E.rd(0x8650f0), 'f8': E.rd(0x8650f8),
        'g104': E.rd(0x865104), 'g100': E.rd(0x865100),
        'delay': E.rd(0x876508), 'bandRow': E.rd(0x87653c), 'tRef': E.rd(0x87652c),
        'sa': E.rd(0x425a28), 'sb': E.rd(0x425a30),
        'lens': list(struct.unpack('<8i', bytes(E.mu.mem_read(0x842428, 32)))),
    }


for i, (row, delta, t) in enumerate(seq_a):
    last = (i == len(seq_a) - 1)
    pages = cur0 + (2 if last else delta)
    CUR_A[0] = 'a%02d' % i if (ARAW is None or int(ARAW) == i) else None
    E.ROW[0] = row
    E.ORDER[0] = pages
    E.wr(0x8764b0, f32bits(t))
    eip = run(A_LOOP, A_PRESENT)
    if eip != A_PRESENT:
        print('phase A present %d stopped at %#x' % (i, eip), flush=True)
        break
    m = record('A', i, row, pages)
    meta.append(m)
    dump('a%02d/frame.bin' % i, E.rd(0x8764f0), FRAME)
    dump('a%02d/src.bin' % i, E.rd(0x8764b8), FRAME)
    dump('a%02d/slide.bin' % i, E.rd(0x8764ec), FRAME)
    if i == 0:
        dump('pointers.bin', 0x8764b8, 4 * 8)        # f4 bc 4f0 4f4 ec f0 e4 e8 neighbourhood
        dump('slide_tail.bin', E.rd(0x8764ec), 0x3a980)
        dump('f4.bin', E.rd(0x8764f4), 0x61a80)
    print('A %d: row %#x pages %d cur %d glow %d t %.2f ax78 %d ax7c %d'
          % (i, row, pages, m['cur'], m['glow'], t, m['ax78'], m['ax7c']), flush=True)
    if last:
        eip = run(A_PRESENT, B_SETUP)
        if eip != B_SETUP:
            sys.exit('the phase A exit stopped at %#x, not %#x' % (eip, B_SETUP))
        break
    eip = run(A_PRESENT, A_LOOP)
    if eip != A_LOOP:
        print('back to the loop head stopped at %#x' % eip, flush=True)
        break

curb = E.rd(0x8764cc)
E.ROW[0] = seq_b[0][0]
E.ORDER[0] = curb
eip = run(B_SETUP, B_PRESENT)
if eip != B_PRESENT:
    print('the phase B first present stopped at %#x' % eip, flush=True)
else:
    m = record('B', 0, seq_b[0][0], curb)
    meta.append(m)
    dump('b00/frame.bin', (E.rd(0x8764f0) + FRAME), FRAME)
    dump('b00/terrain.bin', 0x49c338, FRAME)
    dump('b00/ytop.bin', 0x4abd38, 4 * 320)
    dump('b00/tail.bin', 0x4abd38, 0x2400)
    dump_yraw('b00/yraw.bin')
    m['off'] = LAST_OFF[0]
    print('B 0: row %#x pages %d glow %d t %.2f' % (seq_b[0][0], curb, m['glow'], seq_b[0][2]),
          flush=True)
    eip = run(B_PRESENT, B_LOOP)

for i, (row, delta, t) in enumerate(seq_b[1:], start=1):
    pages = curb + delta
    E.ROW[0] = row
    E.ORDER[0] = pages
    E.wr(0x8764b0, f32bits(t))
    eip = run(B_LOOP, B_PRESENT)
    if eip != B_PRESENT:
        print('phase B present %d stopped at %#x' % (i, eip), flush=True)
        break
    m = record('B', i, row, pages)
    meta.append(m)
    dump('b%02d/frame.bin' % i, (E.rd(0x8764f0) + FRAME), FRAME)
    dump('b%02d/terrain.bin' % i, 0x49c338, FRAME)
    dump('b%02d/ytop.bin' % i, 0x4abd38, 4 * 320)
    dump('b%02d/tail.bin' % i, 0x4abd38, 0x2400)
    dump_yraw('b%02d/yraw.bin' % i)
    meta[-1]['off'] = LAST_OFF[0]
    print('B %d: row %#x pages %d glow %d t %.2f ec %d f0 %d'
          % (i, row, pages, m['glow'], t, m['ec'], m['f0']), flush=True)
    eip = run(B_PRESENT, B_LOOP)
    if eip != B_LOOP:
        print('back to phase B loop head stopped at %#x' % eip, flush=True)
        break

json.dump(meta, open(os.path.join(out, 'meta.json'), 'w'), indent=1)
print('wrote', out, len(meta), 'presents', flush=True)
