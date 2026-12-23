#!/usr/bin/env python3
"""clockrun.py - one pass of the demo's own timeline, recording every present's clock.

usage: python3 clockrun.py OUTDIR

The order probes (re/o2probe.py, re/o3probe.py, re/o4run.py, re/o6run.py) recorded the tracker
row, the noise window and the demo's own timer, but not the harness clock, so their scene
tables had to fake the timeline with `present * 9.5 ms`.  This run records, for **every**
present from the demo's start to the end of order 6,

  n (global present index), ret (the present call's return address), row ([0x87654c]),
  pages ([0x876550]), cur ([0x8764cc]), win ([0x87646c]), t (float32 bits at 0x8764b0) and
  ms (the harness clock, E.CLK['ms'])

to OUTDIR/meta.json (rewritten every 100 presents).  The scene tables then take the clock
from here by present index / return address; mkscenes.mjs's CLOCKRUN input does that.

The run stops after N6 order-6 presents (default 856, the whole order), when the demo exits,
or after MAXCH chunks.
"""
import json
import os
import sys

os.environ.setdefault('EMULOG', '0')
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import emu as E
from unicorn import UcError
from unicorn import UC_HOOK_CODE
from unicorn.x86_const import UC_X86_REG_EIP, UC_X86_REG_ESP

PRESENT = 0x409d3f
RET6 = 0x406c3f
CHUNK = 50_000_000
MAXCH = int(os.environ.get('MAXCH', '2000'))
N6 = int(os.environ.get('N6', '856'))

out = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/tmp/claude/ad2/clockrun')
os.makedirs(out, exist_ok=True)

E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.mem_write(E.STACK - 0x100, b'\0\0\0\0')
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)

meta = []
seen6 = [0]
done = [False]


def rd(a):
    return int.from_bytes(bytes(E.mu.mem_read(a, 4)), 'little')


def save_meta():
    tmp = os.path.join(out, 'meta.json.tmp')
    json.dump(meta, open(tmp, 'w'))
    os.replace(tmp, os.path.join(out, 'meta.json'))


def on_present(uc, addr, size, ud):
    if done[0] or uc.reg_read(UC_X86_REG_EIP) != PRESENT:
        return
    esp = uc.reg_read(UC_X86_REG_ESP)
    ret = int.from_bytes(uc.mem_read(esp, 4), 'little')
    meta.append({'n': len(meta), 'ret': hex(ret), 'row': rd(0x87654c),
                 'pages': rd(0x876550), 'cur': rd(0x8764cc), 'win': rd(0x87646c),
                 't': rd(0x8764b0), 'ms': E.CLK['ms']})
    if ret == RET6:
        seen6[0] += 1
        if seen6[0] >= N6:
            done[0] = True
            save_meta()
            print('order 6 reached %d presents at %.1f ms' % (seen6[0], E.CLK['ms']),
                  flush=True)
            uc.emu_stop()
    if len(meta) % 100 == 0:
        save_meta()
        print('present %d: %.1f ms, order 6 %d' % (len(meta), E.CLK['ms'], seen6[0]),
              flush=True)


E.mu.hook_add(UC_HOOK_CODE, on_present, begin=PRESENT, end=PRESENT)
for ch in range(MAXCH):
    if done[0]:
        break
    try:
        E.mu.emu_start(E.R(UC_X86_REG_EIP), 0, count=CHUNK)
    except UcError as ex:
        print('stopped at present %d: %s' % (len(meta), ex), flush=True)
        break
    if ch % 20 == 0:
        print('chunk %d: %d presents, %.1f ms, order 6 %d'
              % (ch, len(meta), E.CLK['ms'], seen6[0]), flush=True)
        save_meta()
    if E.R(UC_X86_REG_EIP) == 0:
        break
save_meta()
print('done, %d presents, %.1f ms, order 6 %d' % (len(meta), E.CLK['ms'], seen6[0]),
      flush=True)
