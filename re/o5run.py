#!/usr/bin/env python3
"""o5run.py - run the demo's own timeline up to order 5 and dump its presents.

usage: python3 o5run.py OUTDIR

Order 5's loop is 0x406536..0x4068ed (setup 0x4064xx, the six zoom blits 0x40686e, the warp
0x4252d0, the metaball 0x4040e8, the shade 0x42580d, the plate 0x4257be) and its present is the
shared present routine at 0x409d3f.  The loop ends when the music order advances: order 6's setup
0x4068f3 is the first instruction after it.

The demo reaches this order after about 10,700 presents, so the run takes about 20 minutes of
harness time.  For every order-5 present it records to OUTDIR/meta.json

  n, row ([0x87654c]), t (the float32 bits at 0x8764b0), scroll ([0x4257ba], the plate's
  self-patched scroll), c124 ([0x87c124]), pages ([0x876550]), cur ([0x8764cc]), win
  ([0x87646c]), ms (the harness clock)

and writes OUTDIR/pNNNNN.bin for every SAMPLEth present (SAMPLE=10 by default) plus the last
five presents of the order, from the frame buffer [0x8764e4] (64,000 bytes).  At present 0 it
also writes OUTDIR/maptail.bin: the 640 bytes that follow the 128,000-byte warp field
([0x8764e8]), which the warp's last row reads past the field (the port used to assume zero).

meta.json is rewritten every 20 presents so a long run keeps what it has.  The run stops at
0x4068f3 (order 6's setup) or after MAXCH chunks.
"""
import json
import os
import sys

os.environ.setdefault('EMULOG', '0')
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import emu as E
from unicorn import UcError
from unicorn import UC_HOOK_CODE
from unicorn.x86_const import UC_X86_REG_EAX, UC_X86_REG_EIP, UC_X86_REG_ESP

FRAME = 0xfa00
PRESENT = 0x409d3f                          # the shared present routine every order calls
ORDER5_LOOP = 0x406536                      # order 5's first instruction
ORDER_END = 0x4068f3                        # order 6's setup, right after order 5's exit
SAMPLE = int(os.environ.get('SAMPLE', '10'))
CHUNK = 50_000_000
MAXCH = int(os.environ.get('MAXCH', '4000'))

out = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/tmp/claude/ad2/o5run')
os.makedirs(out, exist_ok=True)

E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.mem_write(E.STACK - 0x100, b'\0\0\0\0')
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)

meta = []
done = [False]
in5 = [False]
ALL = [0]
K = [0]
TAIL = []                                   # the last five frames, written at the end


def rd(a):
    return int.from_bytes(bytes(E.mu.mem_read(a, 4)), 'little')


def ptr(a):
    return rd(a)


def save_meta():
    tmp = os.path.join(out, 'meta.json.tmp')
    json.dump(meta, open(tmp, 'w'))
    os.replace(tmp, os.path.join(out, 'meta.json'))


def on_present(uc, addr, size, ud):
    if not in5[0] or done[0]:
        return
    ALL[0] += 1
    n = K[0]
    frame = bytes(uc.mem_read(ptr(0x8764e4), FRAME))
    rec = {'n': n, 'row': rd(0x87654c), 't': rd(0x8764b0), 'scroll': rd(0x4257ba),
           'c124': uc.mem_read(0x87c124, 1)[0], 'pages': rd(0x876550),
           'cur': rd(0x8764cc), 'win': rd(0x87646c), 'ms': E.CLK['ms'],
           'file': None}
    if n == 0:
        mp = ptr(0x8764e8)
        open(os.path.join(out, 'maptail.bin'), 'wb').write(
            bytes(uc.mem_read(mp + 0x1f400, 0x280)))
        print('warp map at %#x, tail dumped' % mp, flush=True)
    if n % SAMPLE == 0:
        rec['file'] = 'p%05d.bin' % n
        open(os.path.join(out, rec['file']), 'wb').write(frame)
    TAIL.append((n, frame))
    if len(TAIL) > 5:
        TAIL.pop(0)
    meta.append(rec)
    K[0] += 1
    if n % 20 == 0:
        save_meta()
        print('order-5 present %d: row %d t %d scroll %d' % (n, rec['row'], rec['t'], rec['scroll']),
              flush=True)


def on_loop(uc, addr, size, ud):
    in5[0] = True


def on_end(uc, addr, size, ud):
    done[0] = True
    for n, frame in TAIL:
        name = 'p%05d.bin' % n
        open(os.path.join(out, name), 'wb').write(frame)
        for rec in meta:
            if rec['n'] == n:
                rec['file'] = name
    save_meta()
    print('order 5 ended after %d presents' % K[0], flush=True)
    uc.emu_stop()


E.mu.hook_add(UC_HOOK_CODE, on_loop, begin=ORDER5_LOOP, end=ORDER5_LOOP + 4)
E.mu.hook_add(UC_HOOK_CODE, on_present, begin=PRESENT, end=PRESENT)
E.mu.hook_add(UC_HOOK_CODE, on_end, begin=ORDER_END, end=ORDER_END)

for ch in range(MAXCH):
    if done[0]:
        break
    try:
        E.mu.emu_start(E.R(UC_X86_REG_EIP), 0, count=CHUNK)
    except UcError as ex:
        print('stopped at %d order-5 presents: %s' % (K[0], ex), flush=True)
        break
    if ch % 20 == 0:
        print('chunk %d: %d order-5 presents, t %.1f ms' % (ch, K[0], E.CLK['ms']), flush=True)
        save_meta()
    if E.R(UC_X86_REG_EIP) == 0:
        break
save_meta()
print('done, %d order-5 presents, %d presents total' % (K[0], ALL[0]), flush=True)
