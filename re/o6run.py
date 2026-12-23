#!/usr/bin/env python3
"""o6run.py - run the demo's own timeline up to order 6 and dump its presents.

usage: python3 o6run.py OUTDIR

Order 6's setup is 0x4068f3 and its loop 0x406996..0x406c51; the present call is 0x406c3a and
the present returns to 0x406c3f.  The loop ends at 0x406c57 when the music order ([0x876550])
reaches [0x8764cc] + 2: the setup stores the value order 5 left in EAX, so cur is fixed for the
whole order and the tracker decides the end.

The demo reaches this order after about 10,900 presents, so the run takes about 20 minutes of
harness time.  For every order-6 present it writes

  OUTDIR/pNNNNN/frame.bin   the argument of the present call ([0x8764ec], 64,000 bytes)
  OUTDIR/pNNNNN/page.bin    only at present 0: the page [0x8764f4] the tunnel samples
  OUTDIR/sine.bin           only at present 0: the 0x101-byte table at 0x843927, which the
                            band 0x4250f8 reads and order 4's loop (0x402439) left behind
                            with the timer's t, so the timer fix changes it

and one record per present to OUTDIR/meta.json:

  n, row ([0x87654c]), pages ([0x876550]), cur ([0x8764cc]), glow ([0x876514]),
  t (the float32 at 0x8764b0), win ([0x87646c]), delay ([0x876508])

meta.json is rewritten every 20 presents so a long run keeps what it has.  The run stops at
0x406c57 (the order's exit) or after MAXCH chunks.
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
PRESENT = 0x406c3a                          # the call, right after `mov eax,[0x8764ec]`
ORDER_END = 0x406c57                        # the instruction after the loop's exit check
CHUNK = 50_000_000
MAXCH = int(os.environ.get('MAXCH', '2000'))

out = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/tmp/claude/ad2/o6run')
os.makedirs(out, exist_ok=True)

E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.mem_write(E.STACK - 0x100, b'\0\0\0\0')
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)

meta = []
done = [False]
ALL = [0]                                   # every present of the run, for progress
K = [0]                                     # order-6 present index


def rd(a):
    return int.from_bytes(bytes(E.mu.mem_read(a, 4)), 'little')


def save_meta():
    tmp = os.path.join(out, 'meta.json.tmp')
    json.dump(meta, open(tmp, 'w'))
    os.replace(tmp, os.path.join(out, 'meta.json'))


def on_present(uc, addr, size, ud):
    if done[0]:
        return
    ALL[0] += 1
    n = K[0]
    frame = uc.reg_read(UC_X86_REG_EAX)
    d = os.path.join(out, 'p%05d' % n)
    os.makedirs(d, exist_ok=True)
    open(os.path.join(d, 'frame.bin'), 'wb').write(bytes(uc.mem_read(frame, FRAME)))
    if n == 0:
        page = rd(0x8764f4)
        open(os.path.join(d, 'page.bin'), 'wb').write(bytes(uc.mem_read(page, FRAME)))
        open(os.path.join(out, 'sine.bin'), 'wb').write(bytes(uc.mem_read(0x843927, 0x101)))
    meta.append({'n': n, 'row': rd(0x87654c), 'pages': rd(0x876550), 'cur': rd(0x8764cc),
                 'glow': rd(0x876514), 't': rd(0x8764b0), 'win': rd(0x87646c),
                 'delay': rd(0x876508)})
    K[0] += 1
    if n % 20 == 0:
        save_meta()
        print('order-6 present %d: row %d pages %d cur %d glow %d t %d'
              % (n, rd(0x87654c), rd(0x876550), rd(0x8764cc), rd(0x876514), rd(0x8764b0)),
              flush=True)


def on_end(uc, addr, size, ud):
    done[0] = True
    save_meta()
    print('order 6 ended after %d presents' % K[0], flush=True)
    uc.emu_stop()


E.mu.hook_add(UC_HOOK_CODE, on_present, begin=PRESENT, end=PRESENT)
E.mu.hook_add(UC_HOOK_CODE, on_end, begin=ORDER_END, end=ORDER_END)

for ch in range(MAXCH):
    if done[0]:
        break
    try:
        E.mu.emu_start(E.R(UC_X86_REG_EIP), 0, count=CHUNK)
    except UcError as ex:
        print('stopped at %d order-6 presents: %s' % (K[0], ex), flush=True)
        break
    if ch % 20 == 0:
        print('chunk %d: %d presents so far, t %.1f ms' % (ch, ALL[0], E.CLK['ms']),
              flush=True)
        save_meta()
    if E.R(UC_X86_REG_EIP) == 0:
        break
save_meta()
print('done, %d order-6 presents, %d presents total' % (K[0], ALL[0]), flush=True)
