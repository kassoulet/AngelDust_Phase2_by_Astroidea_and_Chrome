#!/usr/bin/env python3
"""o7run.py - run the demo's own timeline up to order 7 and dump its presents.

usage: python3 o7run.py OUTDIR [NPRESENTS]

Order 7's setup is 0x406c57 (the fall-through of order 6's exit check at 0x406c51); its loop
runs 0x407a3c..0x407fe1 and the present call is at 0x407fdc (argument [0x8764f4]) with the
present returning to 0x407fe1.  The loop ends at 0x407ff9 (the setup of order 8) when
[0x8764cc] + 2 reaches [0x876550].  Note that 0x407cb5 is not a setup: it is inside this order's
loop, part of the chain of jumps the delayed strip and band calls return to.

The setup:
  0x406c57  [0x415f88] = 0x10, cur = eax (order 6's last counter), t = 0,
            [0x8764bc] = [0x8764f0], [0x86510c] = 0, [0x8764ac] = float32 0.1,
            [0x8764b8] = [0x8764f4] + 0x1f400
  0x406c9f  call 0x4046eb
  0x406cc6  copy 0x68b810 (64,000 bytes) to [0x8764ec], clear [0x8764f0],
            call 0x425a34(0x6842e0), 0x425aa5(0x6e9a10)
  0x406cf7  [0x87c11b] = 1, [0x87c123] = 0, [0x87c122] = 0, [0x865110] = 0x7d2a28,
            [0x87c120] = 0, [0x865114] = [0x8764f0]

For every present it writes OUTDIR/pNNNNN/frame.bin (EAX, 64,000 bytes) and a record to
meta.json: n, row ([0x87654c]), pages ([0x876550]), cur ([0x8764cc]), glow ([0x876514]),
t (the float32 at 0x8764b0), the flags 0x87c120/0x87c122/0x87c123/0x87c11b, the scroll dword
at 0x86510c and the band source [0x865110].  Only the first NPRESENTS frames are written.

At the setup it also writes:

  setup_source.bin   0x68b810, 64,000 bytes (the image the setup copies into [0x8764ec])
  setup_frame.bin    [0x8764ec] after the copy
  setup_zero.bin     [0x8764f0] after the clear
  setup_f4.bin       [0x8764f4], 64,000 bytes (the present's argument)
  setup_e4.bin       [0x8764e4], 64,000 bytes
  setup_page.bin     [0x8764f4], 128,000 bytes (the page [0x8764b8] points past)
  setup_mem.bin      the 16 dwords at 0x415f80 before the setup's stores, for the patch targets

meta.json is rewritten every 20 presents, so a long run keeps what it has.  The run stops at
order 8's setup 0x407ff9 or after MAXCH chunks.
"""
import json
import os
import sys

os.environ.setdefault('EMULOG', '0')
sys.path.insert(0, '/mnt/data/SynologyDrive/code/current/demoports/dilemma_angeldust2/re')
import emu as E
from unicorn import UcError
from unicorn import UC_HOOK_CODE
from unicorn.x86_const import UC_X86_REG_EAX, UC_X86_REG_EIP, UC_X86_REG_ESP

FRAME = 0xfa00
SETUP = 0x406c57                            # order 7's first instruction
FIRST_DONE = 0x406cf7                       # after the setup's copies and calls
PRESENT = 0x407fdc                          # the call, right after `mov eax,[0x8764f4]`
ORDER_END = 0x407ff9                        # order 8's setup
CHUNK = 50_000_000
MAXCH = int(os.environ.get('MAXCH', '2000'))

out = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/tmp/claude/ad2/o7run')
npres = int(sys.argv[2]) if len(sys.argv) > 2 else 60
os.makedirs(out, exist_ok=True)

E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.mem_write(E.STACK - 0x100, b'\0\0\0\0')
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)

meta = []
done = [False]
K = [0]                                     # order-7 present index
ALL = [0]                                   # every present of the run, for progress
SAVED = [False]


def rd(a):
    return int.from_bytes(bytes(E.mu.mem_read(a, 4)), 'little')


def ptr(a):
    return rd(a)


def save_meta():
    tmp = os.path.join(out, 'meta.json.tmp')
    json.dump(meta, open(tmp, 'w'))
    os.replace(tmp, os.path.join(out, 'meta.json'))


def wr(name, data):
    open(os.path.join(out, name), 'wb').write(bytes(data))


def on_setup(uc, addr, size, ud):
    if SAVED[0]:
        return
    SAVED[0] = True
    wr('setup_source.bin', uc.mem_read(0x68b810, FRAME))
    wr('setup_mem.bin', uc.mem_read(0x415f80, 0x40))


def on_first_done(uc, addr, size, ud):
    wr('setup_frame.bin', uc.mem_read(ptr(0x8764ec), FRAME))
    wr('setup_zero.bin', uc.mem_read(ptr(0x8764f0), FRAME))
    wr('setup_f4.bin', uc.mem_read(ptr(0x8764f4), FRAME))
    wr('setup_e4.bin', uc.mem_read(ptr(0x8764e4), FRAME))
    wr('setup_page.bin', uc.mem_read(ptr(0x8764f4), 2 * FRAME))


def on_present(uc, addr, size, ud):
    if done[0]:
        return
    ALL[0] += 1
    n = K[0]
    frame = uc.reg_read(UC_X86_REG_EAX)
    meta.append({'n': n, 'row': rd(0x87654c), 'pages': rd(0x876550), 'cur': rd(0x8764cc),
                 'glow': rd(0x876514), 't': rd(0x8764b0),
                 'c120': uc.mem_read(0x87c120, 1)[0], 'c122': uc.mem_read(0x87c122, 1)[0],
                 'c123': uc.mem_read(0x87c123, 1)[0], 'c11b': uc.mem_read(0x87c11b, 1)[0],
                 'g10c': rd(0x86510c), 'src': rd(0x865110)})
    if n < npres:
        d = os.path.join(out, 'p%05d' % n)
        os.makedirs(d, exist_ok=True)
        wr('p%05d/frame.bin' % n, uc.mem_read(frame, FRAME))
        print('order-7 present %d: row %d pages %d cur %d glow %d t %d'
              % (n, rd(0x87654c), rd(0x876550), rd(0x8764cc), rd(0x876514), rd(0x8764b0)),
              flush=True)
    else:
        print('present %d' % n, flush=True)
    K[0] += 1
    if n % 20 == 0:
        save_meta()


def on_end(uc, addr, size, ud):
    done[0] = True
    save_meta()
    print('order 7 ended after %d presents' % K[0], flush=True)
    uc.emu_stop()


E.mu.hook_add(UC_HOOK_CODE, on_setup, begin=SETUP, end=SETUP)
E.mu.hook_add(UC_HOOK_CODE, on_first_done, begin=FIRST_DONE, end=FIRST_DONE)
E.mu.hook_add(UC_HOOK_CODE, on_present, begin=PRESENT, end=PRESENT)
E.mu.hook_add(UC_HOOK_CODE, on_end, begin=ORDER_END, end=ORDER_END)

for ch in range(MAXCH):
    if done[0]:
        break
    try:
        E.mu.emu_start(E.R(UC_X86_REG_EIP), 0, count=CHUNK)
    except UcError as ex:
        print('stopped at %d order-7 presents: %s' % (K[0], ex), flush=True)
        break
    if ch % 20 == 0:
        print('chunk %d: %d presents so far, t %.1f ms' % (ch, ALL[0], E.CLK['ms']), flush=True)
        save_meta()
    if E.R(UC_X86_REG_EIP) == 0:
        break
save_meta()
print('done, %d order-7 presents, %d presents total' % (K[0], ALL[0]), flush=True)
