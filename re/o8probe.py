#!/usr/bin/env python3
"""o8probe.py - order 8, the demo's ending, from its own setup 0x407ff9.

usage: python3 o8probe.py OUTDIR [MAXPASS]

Order 8 is one piece of code from 0x407ff9 to the `ret` at 0x4087f9.  It has four loops:

    rows    0x40803e .. 0x40858a   present 0x40856e   frame [0x8764f4]
            the music is still in the order the order starts at, so every pass runs the row
            dispatcher 0x4083ed (jump table 0x404813 / 0x40482b): on some rows it clears 0x300
            bytes of the palette [0x8764dc] and every pass steps the two palettes towards each
            other five times (0x417e60); once the music has moved on and row > 0x22 the pass
            draws the lens picture (crossfade 0x418abf + zoom 0x419a75) instead.
            ends when cur + 2 == pages
    end-a   0x40858b .. 0x408653   present 0x40863b
            setup copies 0x7d2a28 over [0x8650d0] and the fade table 0x6549f8 over [0x8650e0],
            then every pass clears [0x8764f4], draws 0x4032c8, zooms 0x733328 and 0x703f28
            onto it.  ends when cur + 2 == pages
    end-b   0x408654 .. 0x40871f   present 0x408704
            the same picture with the bar fade 0x418759 driven by the row (row*4, 0xff on row
            0).  ends when cur + 1 == pages
    end-c   0x408720 .. 0x4087fc   present 0x4087e2
            a 36-row fade of the same picture, the two zooms moved by t (0x4156c4 / 0x41571c),
            and a fade of row*8.  exits with `ret`

Like re/o7seq.py this starts at the demo's load state (0x404dac), seeds the rotozoom scratch
exactly as the order-7 probes do, and jumps to 0x407ff9 with EAX = the music order order 7
leaves (26).  The tracker position comes from libopenmpt at the virtual clock, and the demo's
own 16 ms timer advances [0x8764b0].

Per loop pass it writes a record to meta.json, taken just after the loop head's
`call 0x4010b3`:

    n, phase, row, pages, cur, t (float32 bits), ms, glow, flag 0x87c11f, the row history
    0x876524, the palette pointers [0x8764d8] / [0x8764dc], the fade table pointers
    [0x8650d0] / [0x8650e0], the frame pointers [0x8764ec] / [0x8764f4], presents

and OUTDIR/p<pass>-<k>.bin for every SAMPLE-th present, plus every present of the last four
passes of each phase, plus OUTDIR/n<pass>/pal.bin (the two palettes) and p<pass>-<k>.pal.bin.

env: SAMPLE=<n> (default 10), MAXPASS=<n>.
"""
import json
import os
import struct
import sys

os.environ.setdefault('EMULOG', '0')
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import emu as E
import itclock
from unicorn import UcError, UC_HOOK_CODE
from unicorn.x86_const import (UC_X86_REG_EAX, UC_X86_REG_EIP, UC_X86_REG_ESP,
                               UC_X86_REG_FPCW)

FRAME = 0xfa00
SETUP = 0x407ff9
ORDER_END = 0x4087f9                       # the ending's `ret`
LOAD_END = 0x404dac
START_ORDER = 26                           # the order order 7's dispatch exit leaves

# the instruction after each loop head's `call 0x4010b3`, so the record has this pass's row and
# music order (the heads themselves are the call sites: 0x40803e, 0x4085de, 0x40866a, 0x408743)
PASS_HEADS = {
    0x408043: 'rows',
    0x4085e3: 'end-a',
    0x40866f: 'end-b',
    0x408748: 'end-c',
}
PRESENTS = {
    0x40856e: 'rows',
    0x40863b: 'end-a',
    0x408704: 'end-b',
    0x4087e2: 'end-c',
}
SETUPS = {
    0x40858b: 'end-a',
    0x408654: 'end-b',
    0x408720: 'end-c',
}

out = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/tmp/claude/ad2/o8probe')
maxpass = int(sys.argv[2]) if len(sys.argv) > 2 else int(os.environ.get('MAXPASS', '0'))
sample = int(os.environ.get('SAMPLE', '10'))
os.makedirs(out, exist_ok=True)


def f32(u):
    return struct.unpack('<f', struct.pack('<I', u))[0]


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
        print('FAULT from %#x to %#x: %s at eip %#x' % (addr, until, ex,
                                                        E.R(UC_X86_REG_EIP)), flush=True)
    return E.R(UC_X86_REG_EIP)


# ---- the virtual clock starts where the music reaches order 26 ------------------------
song = itclock.song(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'AD2.IT'))
first = next((t, o, r) for t, o, r in song.tl if o == START_ORDER)
E.CLK['ms'] = int(first[0] * 1000) + 2
print('music order %d starts at %d ms (row %d); position %s'
      % (START_ORDER, E.CLK['ms'], first[2], song.at(E.CLK['ms'])), flush=True)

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
print('init done; buffers f0 %#x ec %#x f4 %#x e4 %#x e8 %#x dc %#x d8 %#x'
      % (E.rd(0x8764f0), E.rd(0x8764ec), E.rd(0x8764f4), E.rd(0x8764e4),
         E.rd(0x8764e8), E.rd(0x8764dc), E.rd(0x8764d8)), flush=True)


def seed_scratch():
    base = E.rd(0x8764f4) + 0x1f400
    n = 0x2940 + FRAME
    E.mu.mem_write(base - 0x2940, bytes((i * 73 + 5) & 0xff for i in range(n)))
    print('seed: f4 %#x scratch %#x' % (E.rd(0x8764f4), base), flush=True)
    dump('seed.bin', base - 0x2940, n)


seed_scratch()

# ---- the pages and tables order 8 reads ----------------------------------------------
dump('o8_page.bin', 0x68b810, FRAME)          # copied over [0x8764ec] by the setup
dump('o8_warp.bin', 0x7d2a28, 0x10000)        # [0x865110], the lens warp's source
dump('o8_fade.bin', 0x6549f8, 0x10000)        # the crossfade table end-a copies
dump('o8_picA.bin', 0x733328, FRAME)          # the two zooms end-a blits
dump('o8_picB.bin', 0x703f28, FRAME)
dump('o8_zoom.bin', 0x812a28, FRAME)          # the lens zoom picture
dump('pal_d8.bin', E.rd(0x8764d8), 0x300)     # the two palettes at the load state
dump('pal_dc.bin', E.rd(0x8764dc), 0x300)
# 0x419a75 samples its source with a 256-byte row stride, so the text pictures' bottom rows
# read past their 64,000 bytes; these are the next bytes of flat memory in the original
dump('o8_textA_tail.bin', 0x743328, 0x600)
dump('o8_textB_tail.bin', 0x713928, 0x600)

# ---- the demo's own 16 ms timer (already registered by the load) ----------------------
if any(t[2] == E.TIMER_T_ADD for t in E.TIMERS):
    print('the load already registered the demo 16 ms timer:', E.TIMERS, flush=True)
else:
    E.TIMERS.append((1, 16, E.TIMER_T_ADD, E.CLK['ms'] + 16))
    E.TIMERS.sort(key=lambda t: t[3])
    print('registered the demo 16 ms timer', flush=True)

passes = []
frames = []
bufs = {}
walk = {'pass': None, 'ring': [], 'lastphase': None, 'idx': 0, 'presents': 0}
limit = maxpass if maxpass > 0 else 10 ** 9


def save_meta():
    tmp = os.path.join(out, 'meta.json.tmp')
    json.dump(passes, open(tmp, 'w'))
    os.replace(tmp, os.path.join(out, 'meta.json'))


def dump_present(name):
    path = os.path.join(out, name)
    open(path, 'wb').write(bufs[name][0])
    pal = os.path.splitext(path)[0] + '.pal'
    open(pal, 'wb').write(bufs[name][1])
    frames.append(name)


def flush_ring():
    for mm in walk['ring']:
        for pr in mm['presents']:
            if pr['file'] not in frames:
                dump_present(pr['file'])
    walk['ring'].clear()


def on_pass(uc, addr, size, ud):
    if walk['idx'] >= limit:
        uc.emu_stop()
        return
    n = walk['idx']
    m = {
        'n': n, 'phase': PASS_HEADS[addr],
        'row': E.rd(0x87654c), 'pages': E.rd(0x876550), 'cur': E.rd(0x8764cc),
        't': E.rd(0x8764b0), 'ms': E.CLK['ms'], 'glow': E.rd(0x876514),
        'c11f': E.mu.mem_read(0x87c11f, 1)[0],
        'rowhist': E.rd(0x876524),
        'pd8': E.rd(0x8764d8), 'pdc': E.rd(0x8764dc),
        'd0': E.rd(0x8650d0), 'e0': E.rd(0x8650e0),
        'ec': E.rd(0x8764ec), 'f4': E.rd(0x8764f4),
        'presents': [],
    }
    if walk['lastphase'] is not None and m['phase'] != walk['lastphase']:
        flush_ring()
    walk['lastphase'] = m['phase']
    passes.append(m)
    walk['pass'] = m
    walk['idx'] += 1
    walk['ring'].append(m)
    if len(walk['ring']) > 4:
        walk['ring'].pop(0)
    if n % 100 == 0:
        save_meta()
        print('pass %d %s: row %d pages %d cur %d t %.2f ms %d'
              % (n, m['phase'], m['row'], m['pages'], m['cur'], f32(m['t']), m['ms']),
              flush=True)


def on_present(uc, addr, size, ud):
    m = walk['pass']
    if m is None:
        return
    k = len(m['presents'])
    frame = E.R(UC_X86_REG_EAX)
    name = 'p%05d-%d.bin' % (m['n'], k)
    d8, dc = E.rd(0x8764d8), E.rd(0x8764dc)
    m['presents'].append({
        'site': addr, 'frame': frame, 'file': name,
        't': E.rd(0x8764b0), 'glow': E.rd(0x876514),
        'c11f': E.mu.mem_read(0x87c11f, 1)[0],
        'rowhist': E.rd(0x876524),
        'pd8': d8, 'pdc': dc,
        # the ending loops' mesh: 0x4032c8 writes up to 41*26 12-byte vertices at
        # [0x8650e4]; 0x426024 draws them into [0x8650e8]
        'mesh': hex(E.rd(0x8650e4)), 'dst': hex(E.rd(0x8650e8)),
        'nrec': E.rd(0x8650c4),
        't1': E.mu.mem_read(0x47bd90, 8).hex(), 't2': E.mu.mem_read(0x47bd98, 8).hex(),
        't3': E.mu.mem_read(0x47bda0, 8).hex(),
    })
    bufs[name] = (bytes(E.mu.mem_read(frame, FRAME)),
                  bytes(E.mu.mem_read(d8, 0x300)) + bytes(E.mu.mem_read(dc, 0x300)))
    # the mesh the pass drew (the ending loops): 12,792 bytes at [0x8650e4]
    meshp = os.path.join(out, 'm%05d.bin' % m['n'])
    open(meshp, 'wb').write(bytes(E.mu.mem_read(E.rd(0x8650e4), 0x31f8)))
    if walk['presents'] % sample == 0:
        dump_present(name)
    walk['presents'] += 1


def on_setup(uc, addr, size, ud):
    name = SETUPS[addr]
    print('setup %s before pass %d: cur %d pages %d eax %#x'
          % (name, walk['idx'], E.rd(0x8764cc), E.rd(0x876550), E.R(UC_X86_REG_EAX)),
          flush=True)
    dump('setup_%s_f4.bin' % name, E.rd(0x8764f4), FRAME)
    dump('setup_%s_d0.bin' % name, E.rd(0x8650d0), 0x10000)
    dump('setup_%s_e0.bin' % name, E.rd(0x8650e0), 0x10000)


for addr in PASS_HEADS:
    E.mu.hook_add(UC_HOOK_CODE, on_pass, begin=addr, end=addr)
for addr in PRESENTS:
    E.mu.hook_add(UC_HOOK_CODE, on_present, begin=addr, end=addr)
for addr in SETUPS:
    E.mu.hook_add(UC_HOOK_CODE, on_setup, begin=addr, end=addr)


def on_end(uc, addr, size, ud):
    save_meta()
    print('order 8 ended after %d passes at %d ms' % (walk['idx'], E.CLK['ms']), flush=True)
    uc.emu_stop()


E.mu.hook_add(UC_HOOK_CODE, on_end, begin=ORDER_END, end=ORDER_END)

E.W(UC_X86_REG_EAX, START_ORDER)
eip = run(SETUP, 0x4087fa, 4_000_000_000)
ch = 0
while eip != 0x4087fa and walk['idx'] < limit and ch < 4000:
    ch += 1
    eip = run(eip, 0x4087fa, 400_000_000)
    if ch % 20 == 0:
        print('  chunk %d: eip %#x, %d passes, %d presents, clock %d ms'
              % (ch, eip, walk['idx'], walk['presents'], E.CLK['ms']), flush=True)
        save_meta()
flush_ring()
save_meta()

seq = []
for m in passes:
    seq.append({'phase': m['phase'], 'row': m['row'], 'pages': m['pages'],
                'cur': m['cur'], 't': f32(m['t']), 'ms': m['ms'],
                'presents': len(m['presents'])})
json.dump(seq, open(os.path.join(out, 'timeline.json'), 'w'))
print('wrote %s: %d passes, %d presents, %d frames'
      % (out, len(passes), walk['presents'], len(frames)), flush=True)
print('passes per phase', {p: sum(1 for m in passes if m['phase'] == p)
                           for p in PASS_HEADS.values()}, flush=True)
