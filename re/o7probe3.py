#!/usr/bin/env python3
"""o7probe3.py - order 7's phase C (0x407539..0x407ff1) from its own setup.

usage: python3 o7probe3.py OUTDIR [NPRESENTS]

Phase C is the order's last stage: its setup (0x407539) copies archive call 17 over
[0x8764f4], clears [0x8764ec] and [0x8764e8], then runs three music-order loops that all
present [0x8764ec] (the tunnel screen 0x425350 over the terrain frame 0x49c338), and finally
the per-row dispatch loop 0x407a3c..0x407fe1 (present 0x407fdc), which picks one of a dozen
bodies from the row with the jump table at 0x40476f / 0x40478f.

Like o7probe2 this runs the demo's init only to the load-time state (0x404dac) and then jumps
into the phase C setup with the order counter in EAX; from there every loop body is the demo's
own code.  The tracker row and the music order (the two values 0x4010b3 publishes) are set per
loop head, the frame time [0x8764b0] per present, and the frame's 16 ms timer step is the
demo's own [0x8764ac] (0.02 in phase C, 0.1 in the dispatch loop).

The music-order loops end when `cur + 1 == pages`, so a script entry with pages = cur + 1 stops
that loop and falls through into the next one, exactly as the demo does.

Per present it writes

  OUTDIR/nNN/frame.bin    the presented buffer (the present call's EAX argument), 64,000 bytes
  OUTDIR/nNN/terrain.bin  0x49c338 at the present (the terrain frame the tunnel reads)
  OUTDIR/nNN/ec.bin       [0x8764ec] at the present
  OUTDIR/nNN/f4.bin       [0x8764f4] at the present
  OUTDIR/nNN/scratch.bin  [0x8764f4] + 0x1f400 (the rotozoom page)
  OUTDIR/nNN/f0.bin       [0x8764f0] at the present
  OUTDIR/meta.json        per present: which present site, row, pages, cur, t, glow, the flags
                          0x87c11f / 0x87c119 / 0x87c11a..1c, ring bytes 0x41a0c0/c2 and
                          0x42571b/1c, the scroll 0x86510c, the fill dword 0x876528, the level
                          0x876514, the 3D globals 0x876494 / 0x876498 / 0x8764a0, the warp
                          scroll bytes 0x419a12..14, and the three 0x419960..68 arguments

and once, at the phase C setup:

  c_832a28.bin  0x832a28, 64,000 bytes - the tunnel's source page (order 6 leaves it; the port
                ships it and checks it against order 6's own tunnel module)
  c_f4_page.bin 0x6d9a10, 64,000 bytes - the page the setup copies over [0x8764f4]
  c_812a28.bin  0x812a28, 65,536 bytes - the page 0x407ed3 blits at (0x96, 0x32)
  c_752d28.bin  0x752d28, 64,000 bytes - the picture 0x407ed3 and 0x4083a0 copy over [0x8764f4]
  c_723928.bin  0x723928, 64,000 bytes - the page 0x407ed3 / 0x4083a0 crossfade into it
  c_713f28.bin  0x713f28, 64,000 bytes - the picture the row 0x33 body presents
  c_6f4528.bin  0x6f4528, 64,000 bytes - the picture the row 0x3d body presents
  c_6efa28.bin  0x6efa28, 9,600 bytes  - the plate 0x4081c9 adds at [0x8764e4] + 0x6a88
  c_pal3.bin    0x8764d8..0x8764e0: the palette pointers 0x417e60 walks (0x300 bytes each)
  c_state.json  the globals the setup's stores leave behind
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
from unicorn.x86_const import (UC_X86_REG_EAX, UC_X86_REG_EIP, UC_X86_REG_ESP,
                               UC_X86_REG_FPCW)

FRAME = 0xfa00
SETUP_C = 0x407539                          # phase C's setup, EAX = the order counter
LOAD_END = 0x404dac                         # after the archive decode (see o7probe2)
END = 0x407ff9                              # order 8's setup, the order's exit

# the four loops' heads and their present call sites
HEAD1, PRESENT1 = 0x4075cd, 0x407707        # first music order, frame [0x8764ec]
HEAD2, PRESENT2 = 0x407728, 0x407844        # second, same frame
HEAD3 = 0x407865                            # third: 0x40798d (extra), 0x4079bc (extra), 0x4079d4
PRESENT3A, PRESENT3B, PRESENT3 = 0x40798d, 0x4079bc, 0x4079d4
HEADD, PRESENTD1, PRESENTD = 0x407a3c, 0x407b22, 0x407fdc

SITES = {
    PRESENT1: 'loop1', PRESENT2: 'loop2', PRESENT3A: 'loop3-ec', PRESENT3B: 'loop3-e8',
    PRESENT3: 'loop3', PRESENTD1: 'dispatch-a', PRESENTD: 'dispatch',
}

out = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/tmp/claude/ad2/o7probe3')
os.makedirs(out, exist_ok=True)


def f32bits(x):
    return struct.unpack('<I', struct.pack('<f', x))[0]


def dump(name, addr, n):
    path = os.path.join(out, name)
    d = os.path.dirname(path)
    if d:
        os.makedirs(d, exist_ok=True)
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
print('init done; buffers f0 %#x ec %#x f4 %#x e4 %#x e8 %#x'
      % (E.rd(0x8764f0), E.rd(0x8764ec), E.rd(0x8764f4), E.rd(0x8764e4), E.rd(0x8764e8)),
      flush=True)

# ---- the pages the phase's bodies read ------------------------------------------------
dump('c_832a28.bin', 0x832a28, FRAME)
dump('c_f4_page.bin', 0x6d9a10, FRAME)
dump('c_812a28.bin', 0x812a28, 0x10000)
dump('c_752d28.bin', 0x752d28, FRAME)
dump('c_723928.bin', 0x723928, FRAME)
dump('c_713f28.bin', 0x713f28, FRAME)
dump('c_6f4528.bin', 0x6f4528, FRAME)
dump('c_6efa28.bin', 0x6efa28, 0x2580)
dump('c_pal3.bin', 0x8764d8, 0xc00)
dump('c_ramp.bin', 0x42585b, 256)           # the tunnel's rotating ramp (0x425442)
dump('c_f4.bin', E.rd(0x8764f4), 0x3a980)   # [0x8764f4] as phase B left it, 240,000 bytes

# ---- the script: one entry per loop head, pages = cur + 1 ends that loop --------------
# (loop, row, t).  `pages` is derived: cur for every entry but the last of a loop.
SCRIPT = [
    # the first music-order loop: rows 0/3/7 hit the pages == cur fade (row < 8), 0x20 and
    # 0x3f do not; the fill dword is (0x40 - row) * 0x04040404
    ('loop1', 0x00, 0.0),
    ('loop1', 0x03, 2.0),
    ('loop1', 0x07, 5.0),
    ('loop1', 0x20, 9.0),
    ('loop1', 0x3f, 12.0),          # pages = cur + 1: falls through to loop 2
    # the second music-order loop: the fill dword is row * 0x04040404, row 0 fixes it to
    # 0x01010101, and there is no fade branch
    ('loop2', 0x00, 13.0),
    ('loop2', 0x10, 16.0),
    ('loop2', 0x28, 20.0),
    ('loop2', 0x38, 24.0),          # exit
    # the third loop: row > 0x30 presents twice per pass (0x8764ec when t mod 0.1 > 0.05,
    # [0x8764e8] when it is < 0.05), row < 0x30 once, row 0x30 not at all, and the terrain
    # 0x402fca runs only below row 0x20
    ('loop3', 0x31, 30.08),         # extra present of ec
    ('loop3', 0x31, 30.03),         # extra present of e8
    ('loop3', 0x2f, 31.0),
    ('loop3', 0x30, 32.0),          # nothing presented
    ('loop3', 0x10, 33.0),
    ('loop3', 0x00, 34.0),          # exit
    # the dispatch loop: one row per body
    ('dispatch', 0x3f, 40.0),       # 0x407e00: present [0x8764f4] + 0x1f400
    ('dispatch', 0x3d, 41.0),       # 0x408352: present 0x6f4528
    ('dispatch', 0x3b, 42.0),       # 0x4081c9: the 0x41996c warp + plate
    ('dispatch', 0x37, 43.0),       # 0x40836d: 0x4040e8 morph
    ('dispatch', 0x33, 44.0),       # 0x408337: present 0x713f28
    ('dispatch', 0x2d, 45.0),       # 0x407a65: rotozoom -> 0x41b4a0 -> present f0 + 0xfa00
    ('dispatch', 0x29, 46.0),       # 0x407ed3: picture + crossfade + 0x419a75 -> present f4
    ('dispatch', 0x28, 47.0),       # 0x40819f: the same with the 0x3f3f3f3f clear first
    ('dispatch', 0x13, 48.0),       # 0x4081c9 again
    ('dispatch', 0x0d, 49.0),       # 0x40819f again
    ('dispatch', 0x0c, 50.0),       # 0x407ea4
    ('dispatch', 0x09, 51.0),       # 0x407e00
    ('dispatch', 0x05, 52.0),       # 0x407a65
    ('dispatch', 0x3e, 53.0),       # the default body 0x4083a0
    ('dispatch', 0x00, 54.0),       # exit (pages = cur + 1)
]

npres = int(sys.argv[2]) if len(sys.argv) > 2 else len(SCRIPT)
script = SCRIPT[:npres]

# the loop head of each entry, and the present sites it can reach
state = {'i': 0}
meta = []


def rec(site):
    return {
        'n': len(meta), 'site': site,
        'row': E.rd(0x87654c), 'pages': E.rd(0x876550), 'cur': E.rd(0x8764cc),
        't': E.rd(0x8764b0), 'glow': E.rd(0x876514), 'dither': E.mu.mem_read(0x87c119, 1)[0],
        'c11a': E.mu.mem_read(0x87c11a, 1)[0], 'c11b': E.mu.mem_read(0x87c11b, 1)[0],
        'c11c': E.mu.mem_read(0x87c11c, 1)[0], 'c11f': E.mu.mem_read(0x87c11f, 1)[0],
        'c124': E.mu.mem_read(0x87c124, 1)[0], 'step': E.rd(0x8764ac),
        'c0': E.rd(0x41a0c0) & 0xffff, 'c2': E.rd(0x41a0c2) & 0xffff,
        'r1b': E.mu.mem_read(0x42571b, 1)[0], 'r1c': E.mu.mem_read(0x42571c, 1)[0],
        'scroll': E.rd(0x86510c), 'fill': E.rd(0x876528),
        'g94': E.rd(0x876494), 'g98': E.rd(0x876498), 'ga0': E.rd(0x8764a0),
        'w12': E.mu.mem_read(0x419a12, 1)[0], 'w13': E.mu.mem_read(0x419a13, 1)[0],
        'w14': E.mu.mem_read(0x419a14, 1)[0],
        'arg0': E.rd(0x419960), 'arg1': E.rd(0x419964), 'arg2': E.rd(0x419968),
        'ax78': E.rd(0x41a078), 'ax7c': E.rd(0x41a07c),
        'ec': E.rd(0x8650ec), 'f0v': E.rd(0x8650f0), 'f8': E.rd(0x8650f8),
        'g104': E.rd(0x865104),
    }


def on_head(uc, addr, size, ud):
    if state['i'] >= len(script):
        return
    loop, row, t = script[state['i']]
    heads = {HEAD1: 'loop1', HEAD2: 'loop2', HEAD3: 'loop3', HEADD: 'dispatch'}
    if heads[addr] != loop:
        print('script entry %d is %s but the demo is at %s (%#x)'
              % (state['i'], loop, heads[addr], addr), flush=True)
        return
    last = state['i'] + 1 >= len(script) or script[state['i'] + 1][0] != loop
    cur = E.rd(0x8764cc)
    # the three music-order loops end when `cur + 1 == pages` (one `inc eax`), the dispatch loop
    # when `cur + 2 == pages` (two: 0x407feb / 0x407fec)
    end = cur + (2 if loop == 'dispatch' else 1)
    E.ROW[0] = row
    E.ORDER[0] = end if last else cur
    E.wr(0x8764b0, f32bits(t))
    state['i'] += 1
    print('head %s: row %#x pages %d cur %d t %.2f' % (loop, row, cur + 1 if last else cur, cur, t),
          flush=True)


def on_setup(uc, addr, size, ud):
    json.dump({
        'f0': E.rd(0x8764f0), 'ec': E.rd(0x8764ec), 'f4': E.rd(0x8764f4),
        'e0': E.rd(0x8764e0), 'e4': E.rd(0x8764e4), 'e8': E.rd(0x8764e8),
        'd8': E.rd(0x8764d8), 'dc': E.rd(0x8764dc), 'cur': E.rd(0x8764cc),
        'ac': E.rd(0x8764ac), 'level': E.rd(0x876514), 'win': E.rd(0x87646c),
        'rand': [E.rd(0x876520 + 4 * k) for k in range(8)],
        'c119': E.mu.mem_read(0x87c119, 1)[0],
        'c11f': E.mu.mem_read(0x87c11f, 1)[0],
        'c120': E.mu.mem_read(0x87c120, 1)[0],
        'g74': E.rd(0x865074), 'g80': E.rd(0x865080),
        'ecv': E.rd(0x8650ec), 'f0v': E.rd(0x8650f0), 'f8v': E.rd(0x8650f8),
        'g104': E.rd(0x865104), 'g100': E.rd(0x865100),
        'ax78': E.rd(0x41a078), 'ax7c': E.rd(0x41a07c),
        'row0': E.rd(0x41a080) & 0xffff, 'row1': E.rd(0x41a084) & 0xffff,
        'sincos': [E.rd(0x41a0c0) & 0xffff, E.rd(0x41a0c2) & 0xffff],
        'ramp': bytes(E.mu.mem_read(0x42585b, 16)).hex(),
    }, open(os.path.join(out, 'c_state.json'), 'w'), indent=1)
    print('setup: c11f %d g74 %d g80 %d ec %d f0 %d ax78 %d ax7c %d'
          % (E.mu.mem_read(0x87c11f, 1)[0], E.rd(0x865074), E.rd(0x865080),
             E.rd(0x8650ec), E.rd(0x8650f0), E.rd(0x41a078), E.rd(0x41a07c)), flush=True)


PRESENT_ARGS = {PRESENT1: 0x8764ec, PRESENT2: 0x8764ec, PRESENT3A: 0x8764ec,
                PRESENT3B: 0x8764e8, PRESENT3: 0x8764ec}


def on_present(uc, addr, size, ud):
    site = SITES[addr]
    # the script is spent: this is the dispatch loop's last present, so make the loop's own
    # check (`cur + 2 == pages`) fire and let it fall out to 0x407ff9
    if state['i'] >= len(script) and site == 'dispatch':
        pages = E.rd(0x876550)
        E.wr(0x8764cc, (pages - 2) & 0xffffffff)
    m = rec(site)
    meta.append(m)
    n = m['n']
    # the two extra presents of the third loop are hooked on their `mov eax,[...]`, so the
    # buffer has to be read from the pointer rather than from the register
    frame = E.rd(PRESENT_ARGS[addr]) if addr in PRESENT_ARGS else E.R(UC_X86_REG_EAX)
    dump('n%03d/frame.bin' % n, frame, FRAME)
    dump('n%03d/terrain.bin' % n, 0x49c338, FRAME)
    dump('n%03d/ec.bin' % n, E.rd(0x8764ec), FRAME)
    dump('n%03d/f4.bin' % n, E.rd(0x8764f4), FRAME)
    dump('n%03d/scratch.bin' % n, E.rd(0x8764f4) + 0x1f400, FRAME)
    dump('n%03d/f0.bin' % n, E.rd(0x8764f0), FRAME)
    json.dump(meta, open(os.path.join(out, 'meta.json.tmp'), 'w'))
    os.replace(os.path.join(out, 'meta.json.tmp'), os.path.join(out, 'meta.json'))
    print('present %d (%s): row %#x pages %d cur %d t %.3f frame %#x'
          % (n, site, m['row'], m['pages'], m['cur'], struct.unpack('<f', struct.pack(
              '<I', m['t']))[0], frame), flush=True)


for a in (HEAD1, HEAD2, HEAD3, HEADD):
    E.mu.hook_add(UC_HOOK_CODE, on_head, begin=a, end=a)
E.mu.hook_add(UC_HOOK_CODE, on_setup, begin=SETUP_C, end=SETUP_C)
for a in SITES:
    E.mu.hook_add(UC_HOOK_CODE, on_present, begin=a, end=a)

# the dispatch loop presents the pictures the bodies swap in, so the presented buffer is the
# call's EAX (a global above) - record which pointer each present used
E.W(UC_X86_REG_EAX, 0)
eip = run(SETUP_C, END, 4_000_000_000)
json.dump(meta, open(os.path.join(out, 'meta.json'), 'w'))
print('done: %d presents, eip %#x, script used %d of %d'
      % (len(meta), eip, state['i'], len(script)), flush=True)
