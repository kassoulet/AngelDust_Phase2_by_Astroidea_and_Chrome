#!/usr/bin/env python3
"""o4run.py - run the demo's own timeline up to the order-4 loop and dump its presents.

usage: python3 o4run.py OUTDIR [N4] [N5]

The order-4 loop is 0x406123..0x4064dd and its present call (0x4064c6) returns to 0x4064cb; the
order-5 loop is 0x406536..0x4068ed and its present (0x4068b6) returns to 0x4068c0.  The demo
reaches order 4 after about 10,700 presents, roughly an hour of harness time.

For every present of those two loops it appends a record to OUTDIR/meta.json:

  n, ret, row ([0x87654c]), pages ([0x876550]), cur ([0x8764cc]),
  glow ([0x876514]), fade ([0x8764fc]), win ([0x87646c]), t (the float32 at 0x8764b0)

and, for the first N4 order-4 presents and the first N5 order-5 presents,

  OUTDIR/pNNNNN/frame.bin   the present's frame (the argument in EAX, 64,000 bytes)

meta.json is rewritten every 100 presents, so a long run keeps what it has.  The run stops when
both quotas are full, when the demo exits, or after MAXCH chunks.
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
PRESENT = 0x409d3f
RET4 = 0x4064cb
RET5 = 0x4068c0
CHUNK = 50_000_000
MAXCH = int(os.environ.get('MAXCH', '2000'))

out = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/tmp/claude/ad2/o4run')
n4 = int(sys.argv[2]) if len(sys.argv) > 2 else 40
n5 = int(sys.argv[3]) if len(sys.argv) > 3 else 20
os.makedirs(out, exist_ok=True)

E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.mem_write(E.STACK - 0x100, b'\0\0\0\0')
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)

meta = []
dumped = {'4': 0, '5': 0}
seen = {'4': 0, '5': 0}
ALL = [0]                                       # every present of the run, for progress


def rd(a):
    return int.from_bytes(bytes(E.mu.mem_read(a, 4)), 'little')


def save_meta():
    tmp = os.path.join(out, 'meta.json.tmp')
    json.dump(meta, open(tmp, 'w'))
    os.replace(tmp, os.path.join(out, 'meta.json'))


def on_present(uc, addr, size, ud):
    if uc.reg_read(UC_X86_REG_EIP) != PRESENT:
        return
    esp = uc.reg_read(UC_X86_REG_ESP)
    ret = int.from_bytes(uc.mem_read(esp, 4), 'little')
    ALL[0] += 1
    which = '4' if ret == RET4 else '5' if ret == RET5 else None
    if which is None:
        return
    n = len(meta)
    meta.append({'n': n, 'ret': hex(ret), 'loop': which,
                 'row': rd(0x87654c), 'pages': rd(0x876550), 'cur': rd(0x8764cc),
                 'glow': rd(0x876514), 'fade': rd(0x8764fc), 'win': rd(0x87646c),
                 't': int.from_bytes(bytes(E.mu.mem_read(0x8764b0, 4)), 'little')})
    seen[which] += 1
    quota = n4 if which == '4' else n5
    if dumped[which] < quota:
        d = os.path.join(out, 'p%05d' % n)
        os.makedirs(d, exist_ok=True)
        frame = uc.reg_read(UC_X86_REG_EAX)
        open(os.path.join(d, 'frame.bin'), 'wb').write(bytes(uc.mem_read(frame, FRAME)))
        dumped[which] += 1
        print('dumped order %s present %d, row %d' % (which, n, rd(0x87654c)), flush=True)
    if n % 100 == 0:
        save_meta()
        print('present', n, 'loop', which, 'row', rd(0x87654c), 'dumped',
              dumped['4'], dumped['5'], flush=True)


E.mu.hook_add(UC_HOOK_CODE, on_present, begin=PRESENT, end=PRESENT)
for ch in range(MAXCH):
    if dumped['4'] >= n4 and dumped['5'] >= n5:
        break
    try:
        E.mu.emu_start(E.R(UC_X86_REG_EIP), 0, count=CHUNK)
    except UcError as ex:
        print('stopped at present', len(meta), ex, flush=True)
        break
    # the demo spends most of the run inside the archive decoder, where a chunk is over in a
    # second and no present happens, so only every 20th chunk reports
    if ch % 20 == 0 or seen['4'] or seen['5']:
        print('chunk %d: %d presents so far, order 4 %d, order 5 %d, t %.1f ms'
              % (ch, ALL[0], seen['4'], seen['5'], E.CLK['ms']), flush=True)
        save_meta()
    if E.R(UC_X86_REG_EIP) == 0:
        break
save_meta()
print('presents', len(meta), 'order 4', seen['4'], 'order 5', seen['5'],
      'dumped', dumped['4'], dumped['5'], flush=True)
