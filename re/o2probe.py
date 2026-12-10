#!/usr/bin/env python3
"""o2probe.py - dump frames of the order-2 loop (0x4052b2: clear + blur + dither + row-0 zoom).

usage: python3 o2probe.py OUTDIR [DUMPN]

The loop's present call is at 0x405338, so the caller's return address is 0x40533d (the other
loops return to 0x404e78, 0x405059, 0x40523c, 0x4054ca, ...).  For the first DUMPN presents of
that loop it writes

  OUTDIR/pNNNNN/dst.bin   the presented frame, [0x8764e4] (64,000 bytes)
  OUTDIR/pNNNNN/pre.bin   the page 0x7b2a28 as it was just before 0x41a454 blurred it
  OUTDIR/pNNNNN/post.bin  the same page at the present (after the blur)
  OUTDIR/pNNNNN/zoom.bin  archive entry 14's buffer, 0x812a28, on the frames that blit it

plus meta.json with {n, ret, row, flag, level, t} per present of the whole run.
"""
import json, os, sys
os.environ.setdefault('EMULOG', '0')
sys.path.insert(0, '/mnt/data/SynologyDrive/code/current/demoports/dilemma_angeldust2/re')
import emu as E
from unicorn import UcError, UC_HOOK_CODE
from unicorn.x86_const import UC_X86_REG_EIP, UC_X86_REG_EAX, UC_X86_REG_ESP

PRESENT = 0x409d3f
BLUR = 0x41a454
LOOP2_RET = 0x40533d
out = sys.argv[1]
dumpn = int(sys.argv[2]) if len(sys.argv) > 2 else 40
os.makedirs(out, exist_ok=True)

E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.mem_write(E.STACK - 0x100, b'\0\0\0\0')
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)

meta = []
pending = {'pre': None}
dumped = [0]


def rd(a):
    return int.from_bytes(E.mu.mem_read(a, 4), 'little')


def on_blur(uc, addr, size, ud):
    if uc.reg_read(UC_X86_REG_EIP) != BLUR:
        return
    pending['pre'] = bytes(uc.mem_read(0x7b2a28, 64000))


def on_present(uc, addr, size, ud):
    if uc.reg_read(UC_X86_REG_EIP) != PRESENT:
        return
    esp = uc.reg_read(UC_X86_REG_ESP)
    ret = int.from_bytes(uc.mem_read(esp, 4), 'little')
    dst = uc.reg_read(UC_X86_REG_EAX)
    n = len(meta)
    meta.append({'n': n, 'ret': hex(ret), 'dst': hex(dst), 'row': rd(0x87654c),
                 'flag': rd(0x87650c), 'level': rd(0x876514), 'pages': rd(0x876550),
                 't': rd(0x8764b0)})
    if n % 50 == 0:
        print(n, hex(ret), 'row', rd(0x87654c), 'flag', rd(0x87650c), flush=True)
    if ret == LOOP2_RET and dumped[0] < dumpn:
        d = os.path.join(out, 'p%05d' % n)
        os.makedirs(d, exist_ok=True)
        if dumped[0] == 0:
            # the 128,000-byte noise table this scene built, and the window it is at
            open(os.path.join(out, 'noise.bin'), 'wb').write(bytes(uc.mem_read(0x664ee0, 128000)))
            open(os.path.join(out, 'window.bin'), 'wb').write(bytes(uc.mem_read(0x87646c, 4)))
        if pending['pre'] is not None:
            open(os.path.join(d, 'pre.bin'), 'wb').write(pending['pre'])
        open(os.path.join(d, 'post.bin'), 'wb').write(bytes(uc.mem_read(0x7b2a28, 64000)))
        open(os.path.join(d, 'dst.bin'), 'wb').write(bytes(uc.mem_read(dst, 64000)))
        open(os.path.join(d, 'zoom.bin'), 'wb').write(bytes(uc.mem_read(0x812a28, 64000)))
        dumped[0] += 1


E.mu.hook_add(UC_HOOK_CODE, on_present, begin=PRESENT, end=PRESENT)
E.mu.hook_add(UC_HOOK_CODE, on_blur, begin=BLUR, end=BLUR)
for _ in range(6000):
    try:
        E.mu.emu_start(E.R(UC_X86_REG_EIP), 0, count=50_000_000)
    except UcError as ex:
        print('ERR', ex, flush=True)
        break
    if dumped[0] >= dumpn or E.R(UC_X86_REG_EIP) == 0:
        break
json.dump(meta, open(os.path.join(out, 'meta.json'), 'w'))
print('presents', len(meta), 'dumped', dumped[0], flush=True)
