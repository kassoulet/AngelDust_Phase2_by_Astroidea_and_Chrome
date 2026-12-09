#!/usr/bin/env python3
"""base_probe.py - the exact destination address of the demo's frame blitter.

usage: python3 base_probe.py [NFRAMES]

The demo draws through x86 code that lives in DGROUP (0x424000..): a dithered scanline copier
(`add al,ah; jnc; mov al,0xff; stosb`).  Once the frame loop is running this samples EDI (the
destination) at that code, and at every Unlock prints what the locked surface holds.
"""
import collections
import os
import sys

os.environ.setdefault('EMULOG', '0')
import emu as E                                       # noqa: E402
from unicorn import UcError, UC_HOOK_CODE             # noqa: E402
from unicorn.x86_const import (UC_X86_REG_EIP, UC_X86_REG_ESP, UC_X86_REG_EDI,  # noqa: E402
                               UC_X86_REG_ECX, UC_X86_REG_ESI, UC_X86_REG_EBP)

WANT = int(sys.argv[1]) if len(sys.argv) > 1 else 200
seen = collections.Counter()
samples = []


def hook(uc, addr, size, ud):
    if len(samples) >= 12:
        return
    key = addr
    seen[key] += 1
    samples.append((hex(addr), hex(E.R(UC_X86_REG_EDI)), hex(E.R(UC_X86_REG_ESI)),
                    hex(E.R(UC_X86_REG_ECX)), hex(E.R(UC_X86_REG_EBP))))


print('imports:', ' '.join(sorted({n for n, _d, _f in E.imports})))
E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.mem_write(E.STACK - 0x100, b'\0\0\0\0')
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)

for step in range(400):
    if len(E.FB['frames']) >= WANT:
        break
    try:
        E.mu.emu_start(E.R(UC_X86_REG_EIP), 0, count=50_000_000)
    except UcError as ex:
        print('ERR', ex, flush=True)
        break
    if len(E.FB['frames']) > 20 and not seen:
        E.mu.hook_add(UC_HOOK_CODE, hook, begin=0x424000, end=0x4240c0)

print('frames', len(E.FB['frames']), 'ms', E.CLK['ms'])
print('blitter hits:', dict(seen))
for s in samples:
    print('  eip %s edi %s esi %s ecx %s ebp %s' % s)

for o, d in E.S.items():
    if not d.get('w'):
        continue
    n = d['pitch'] * d['h']
    b = bytes(E.mu.mem_read(d['buf'], n))
    hist = collections.Counter(b)
    print('surface %08x buf %08x: %d distinct, %d nonzero, top %s'
          % (o, d['buf'], len(hist), sum(1 for x in b if x), hist.most_common(3)))
print('0x864d78 =', hex(E.rd(0x864d78)), '0x864d70 =', hex(E.rd(0x864d70)))
print('palette bytes captured:', len(E.PALETTE))
