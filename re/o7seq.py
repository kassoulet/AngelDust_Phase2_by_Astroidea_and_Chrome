#!/usr/bin/env python3
"""o7seq.py - order 7 played as one sequence: all three phases in one continuous run.

usage: python3 o7seq.py OUTDIR [MAXPASS]

Order 7 is not three separate pieces in the demo.  `0x406c57` sets it up and its code runs
straight through

    phase A  0x406d23..0x4072c0   present 0x40727a   frame [0x8764f0]
    phase B  0x4072c6..0x407533   present 0x40751c   frame [0x8764f0] + 0xfa00
    phase C  0x407539..0x407ff1   present 0x407fdc   frame [0x8764f4]

until order 8's setup 0x407ff9.  The three loops hand over by comparing the music order
[0x876550] with the counter [0x8764cc]:

    phase A  after its present:  eax = cur + 2;  if eax != pages loop;  else cur = pages
    phase B  the same check, then 0x407539 stores eax = pages into cur
    loop 1   after its present:  eax = cur + 1;  if eax != pages loop;  else cur = pages
    loop 2   the same
    loop 3   the same (it presents 0, 1 or 2 frames per pass)
    dispatch after its present:  eax = cur + 2;  if eax != pages loop;  else order 8

The unit of the sequence is therefore a *pass* of a loop, not a presented frame: loop 3's row
0x30 pass presents nothing but still advances the terrain, the tunnel ramp and the scroll.

This probe starts at the demo's load state (the archive decode and the load-time generators,
`0x404dac`), seeds the rotozoom scratch exactly as `re/o7probe2.py` does, jumps to `0x406c57`
with EAX = the page order 6 leaves (17), and then lets the demo run without scripting anything.
The tracker position comes from libopenmpt playing AD2.IT at the virtual clock
(re/itclock.py); the virtual clock starts at music order 17's first row (154,919 ms), because
order 6's own rung of `re/o6run.py` ends with pages = 17 and the setup stores cur = 17.  The
demo's own 16 ms timer (`0x401150`, timeSetEvent(16) at `0x404d1e`) advances [0x8764b0].

Per loop pass it writes a record to meta.json, taken just after the loop head's `call 0x4010b3`
(so the row/pages are this pass's):

    n, phase, row, pages, cur, t (float32 bits), ms (the virtual clock), glow,
    ax78, ax7c (the rotozoom's two scan knobs), c0, c2, ec, f0, g104,
    c11a, c11b, c11c, c11f, c120, c123,
    presents: [{site, frame, glow, ...}]   the frames this pass presented, in order

and OUTDIR/p<pass>-<k>.bin for a sample of presents (`SAMPLE`, default 25 presents) plus every
present of the first and last four passes of each phase (so both joins are dumped in full).

The buffers the port models are dumped once at the start: `seed.bin` (the seeded scratch),
`page7.bin` (0x68b810), the archive blocks phase A/B read, the phase-C pages and the ramp -
the same files `re/o7probe2.py` / `re/o7probe3.py` ship.

env: SAMPLE=<n> (default 25), MAXPASS=<n> (stop after n passes).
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
SETUP = 0x406c57
ORDER_END = 0x407ff9
LOAD_END = 0x404dac

# the loop heads, each `call 0x4010b3`; the hook is at the instruction after it, so the tracker
# has published this pass's row and music order
PASS_HEADS = {
    0x406d28: 'A',          # phase A loop 0x406d23
    0x4072fc: 'B',          # phase B loop 0x4072f7
    0x4075d2: 'loop1',      # 0x4075cd
    0x40772d: 'loop2',      # 0x407728
    0x40786a: 'loop3',      # 0x407865
    0x407a41: 'dispatch',   # 0x407a3c
}
# every present call of the three phases (the loop body addresses are the return sites)
PRESENTS = {
    0x40727a: 'A',
    0x40751c: 'B',
    0x407707: 'loop1',
    0x407844: 'loop2',
    0x407992: 'loop3',
    0x4079c1: 'loop3',
    0x4079d4: 'loop3',
    0x407b22: 'dispatch',
    0x407fdc: 'dispatch',
}
# the phase boundary setups, recorded so the test can see the hand-off values
SETUPS = {0x4072c6: 'B', 0x407539: 'C'}

START_ORDER = 17

out = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/tmp/claude/ad2/o7seq')
maxpass = int(sys.argv[2]) if len(sys.argv) > 2 else int(os.environ.get('MAXPASS', '0'))
sample = int(os.environ.get('SAMPLE', '25'))
os.makedirs(out, exist_ok=True)


def f32(u):
    return struct.unpack('<f', struct.pack('<I', u))[0]


def f32bits(x):
    return struct.unpack('<I', struct.pack('<f', x))[0]


def dump(name, addr, n):
    path = os.path.join(out, name)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, 'wb').write(bytes(E.mu.mem_read(addr, n)))


def run(addr, until, count=400_000_000):
    try:
        E.mu.emu_start(addr, until, count=count)
    except UcError as ex:
        print('FAULT from %#x to %#x: %s at eip %#x' % (addr, until, ex,
                                                        E.R(UC_X86_REG_EIP)), flush=True)
    return E.R(UC_X86_REG_EIP)


# ---- the virtual clock starts where the music reaches order 17 ------------------------
song = itclock.song(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'AD2.IT'))
first = next((t, o, r) for t, o, r in song.tl if o == START_ORDER)
E.CLK['ms'] = int(first[0] * 1000) + 2      # just inside the order, so the row is 0
print('music order %d starts at %d ms (row %d); position %s'
      % (START_ORDER, E.CLK['ms'], first[2], song.at(E.CLK['ms'])), flush=True)

E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.mem_write(E.STACK - 0x100, b'\0\0\0\0')
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)
E.mu.reg_write(UC_X86_REG_FPCW, 0x027F)

# ---- load to 0x404dac, exactly as re/o7probe2.py / re/o7probe3.py ---------------------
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


def seed_scratch():
    base = E.rd(0x8764f4) + 0x1f400
    n = 0x2940 + FRAME
    E.mu.mem_write(base - 0x2940, bytes((i * 73 + 5) & 0xff for i in range(n)))
    print('seed: f4 %#x scratch %#x' % (E.rd(0x8764f4), base), flush=True)
    dump('seed.bin', base - 0x2940, n)


seed_scratch()

# the archive blocks and pages the three phases read (same dumps the other probes ship)
dump('page7.bin', 0x68b810, FRAME)
dump('scriptA.bin', 0x6842e0, 28012)
dump('scriptB.bin', 0x6e9a10, 14458)
dump('addA.bin', 0x69b210, FRAME)
dump('addB.bin', 0x743328, FRAME)
dump('plateA.bin', 0x6ed4a8, 0x2580)
dump('plateB.bin', 0x6f1fa8, 0x2580)
dump('c_page17.bin', 0x6d9a10, FRAME)
dump('c_picA.bin', 0x752d28, FRAME)
dump('c_picB.bin', 0x723928, FRAME)
dump('c_picC.bin', 0x713f28, FRAME)
dump('c_picD.bin', 0x6f4528, FRAME)
dump('c_zoom.bin', 0x812a28, FRAME)
dump('c_plate.bin', 0x6efa28, 0x2580)
dump('band_map.bin', 0x5866b8, 8000)
dump('band_sine.bin', 0x843927, 0x101)
dump('terrain_field.bin', 0x48c338, 0x10000)
dump('terrain_shade.bin', 0x47c338, 0x10000)
dump('ramp.bin', 0x42585b, 256)

# ---- the demo's own 16 ms timer (0x404d1e: timeSetEvent(16, 1, 0x401150, 0, 1)) ------
# the load runs through 0x404d1e, so it is already registered; adding another one would advance
# t twice per period (measured: t 94.8 instead of 47.4 after 400 passes)
if any(t[2] == E.TIMER_T_ADD for t in E.TIMERS):
    print('the load already registered the demo 16 ms timer:', E.TIMERS, flush=True)
else:
    E.TIMERS.append((1, 16, E.TIMER_T_ADD, E.CLK['ms'] + 16))
    E.TIMERS.sort(key=lambda t: t[3])
    print('registered the demo 16 ms timer', flush=True)

passes = []
frames = []
bufs = {}                        # file name -> the present's bytes, taken at present time
walk = {'pass': None, 'ring': [], 'lastphase': None, 'idx': 0, 'presents': 0}
limit = maxpass if maxpass > 0 else 10 ** 9


def save_meta():
    tmp = os.path.join(out, 'meta.json.tmp')
    json.dump(passes, open(tmp, 'w'))
    os.replace(tmp, os.path.join(out, 'meta.json'))


def dump_present(name):
    path = os.path.join(out, name)
    open(path, 'wb').write(bufs[name])
    frames.append(name)


def flush_ring():
    """write the frames the ring kept for the passes of the phase that just ended"""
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
        'ax78': E.rd(0x41a078), 'ax7c': E.rd(0x41a07c),
        'c0': E.rd(0x41a0c0) & 0xffff, 'c2': E.rd(0x41a0c2) & 0xffff,
        'ec': E.rd(0x8650ec), 'f0': E.rd(0x8650f0), 'g104': E.rd(0x865104),
        'c11a': E.mu.mem_read(0x87c11a, 1)[0], 'c11b': E.mu.mem_read(0x87c11b, 1)[0],
        'c11c': E.mu.mem_read(0x87c11c, 1)[0], 'c11f': E.mu.mem_read(0x87c11f, 1)[0],
        'c120': E.mu.mem_read(0x87c120, 1)[0], 'c123': E.mu.mem_read(0x87c123, 1)[0],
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
    m['presents'].append({
        'site': addr, 'frame': frame, 'file': name,
        't': E.rd(0x8764b0), 'glow': E.rd(0x876514),
    })
    # the frame buffers are reused every pass, so the bytes have to be taken here, not at the
    # end of the run (the phase ring keeps the last four passes' bytes for the joins)
    bufs[name] = bytes(E.mu.mem_read(frame, FRAME))
    if walk['presents'] % sample == 0:
        dump_present(name)
    walk['presents'] += 1


def on_setup(uc, addr, size, ud):
    name = SETUPS[addr]
    print('setup %s before pass %d: cur %d pages %d eax %#x'
          % (name, walk['idx'], E.rd(0x8764cc), E.rd(0x876550), E.R(UC_X86_REG_EAX)),
          flush=True)
    if name == 'B':
        dump('setupB_f4.bin', E.rd(0x8764f4) + 0x1f400, FRAME)
        dump('setupB_frame.bin', E.rd(0x8764f0), FRAME)
    else:
        dump('setupC_f4.bin', E.rd(0x8764f4), 0x3a980)
        dump('setupC_ec.bin', E.rd(0x8764ec), FRAME)


for addr in PASS_HEADS:
    E.mu.hook_add(UC_HOOK_CODE, on_pass, begin=addr, end=addr)
for addr in PRESENTS:
    E.mu.hook_add(UC_HOOK_CODE, on_present, begin=addr, end=addr)
for addr in SETUPS:
    E.mu.hook_add(UC_HOOK_CODE, on_setup, begin=addr, end=addr)


def on_end(uc, addr, size, ud):
    save_meta()
    print('order 7 ended after %d passes at %d ms' % (walk['idx'], E.CLK['ms']), flush=True)
    uc.emu_stop()


E.mu.hook_add(UC_HOOK_CODE, on_end, begin=ORDER_END, end=ORDER_END)

# ---- run the order -------------------------------------------------------------------
E.W(UC_X86_REG_EAX, START_ORDER)
eip = run(SETUP, ORDER_END, 4_000_000_000)
ch = 0
while eip != ORDER_END and walk['idx'] < limit and walk['presents'] and ch < 4000:
    ch += 1
    eip = run(eip, ORDER_END, 400_000_000)
    if ch % 20 == 0:
        print('  chunk %d: eip %#x, %d passes, %d presents, clock %d ms'
              % (ch, eip, walk['idx'], walk['presents'], E.CLK['ms']), flush=True)
        save_meta()
# ---- the joins in full: every present of the last four passes of each phase -----------
flush_ring()
save_meta()

# ---- the sequence the player replays -------------------------------------------------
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
