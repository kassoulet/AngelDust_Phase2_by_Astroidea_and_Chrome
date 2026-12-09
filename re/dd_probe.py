#!/usr/bin/env python3
"""dd_probe.py - what the demo's frame copy really reads and writes, and what Lock returns.

usage: python3 dd_probe.py

Runs to the frame loop, then:
  * at the first hit of the DGROUP blitter 0x42401a: registers, the return address on the stack,
    the word the dither mask lives in, and whether ESI/EBP are readable at all;
  * at the first Lock (vtable 0x64) and Unlock (0x80): the DDSURFACEDESC the harness filled in;
  * counts writes into the locked surface buffer and prints their EIPs.
"""
import collections
import os

os.environ.setdefault('EMULOG', '0')
import emu as E                                       # noqa: E402
from unicorn import UcError, UC_HOOK_CODE, UC_HOOK_MEM_WRITE  # noqa: E402
from unicorn.x86_const import *                       # noqa: E402,F403

hits = collections.Counter()
surf = []
locked = [None]
done = [False]


def readable(a, n=4):
    try:
        return bytes(E.mu.mem_read(a, n)).hex()
    except UcError:
        return 'UNREADABLE'


def blitter(uc, addr, size, ud):
    sp = E.R(UC_X86_REG_ESP)
    stack = [E.rd(sp + 4 * i) for i in range(6)]
    hits['calls'] += 1
    if hits['calls'] > 24:
        return
    print('copy %2d: dst %08x src %08x n %d  caller %08x  [0x415f70]=%d'
          % (hits['calls'], stack[2], stack[1], E.R(UC_X86_REG_ECX), stack[0], E.rd(0x415f70)))
    for a in (stack[1], stack[2]):
        print('    %08x: %s' % (a, readable(a, 8)))
    if done[0]:
        return
    done[0] = True
    print('  regs edi %s esi %s ecx %s ebp %s'
          % (hex(E.R(UC_X86_REG_EDI)), hex(E.R(UC_X86_REG_ESI)),
             hex(E.R(UC_X86_REG_ECX)), hex(E.R(UC_X86_REG_EBP))))
    print('  stack', ' '.join(hex(x) for x in stack))


def comhook(uc, addr, size, ud):
    idx = (addr - E.COMB) // 16
    if idx in (25, 32) and len(surf) < 6:
        sp = E.R(UC_X86_REG_ESP)
        this = E.rd(sp + 4)
        ds = E.S.get(this, {})
        desc = E.rd(sp + 12) if idx == 25 else 0
        info = ''
        if idx == 25:
            info = 'desc %08x size %d flags %s lpSurface %s pitch %d' % (
                desc, E.rd(desc), hex(E.rd(desc + 4)), hex(E.rd(desc + 36)), E.rd(desc + 16))
            if E.rd(desc + 36):
                locked[0] = E.rd(desc + 36)
        print('COM surf %d this %08x %dx%d buf %08x  %s'
              % (idx, this, ds.get('w', 0), ds.get('h', 0), ds.get('buf', 0), info))
        surf.append(idx)


def surfwrite(uc, access, address, size, value, ud):
    hits[E.R(UC_X86_REG_EIP)] += 1


E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.mem_write(E.STACK - 0x100, b'\0\0\0\0')
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)
E.mu.hook_add(UC_HOOK_CODE, blitter, begin=0x42401a, end=0x42401a)
E.mu.hook_add(UC_HOOK_CODE, comhook, begin=E.COMB, end=E.COMB + 0x1fff)

for step in range(400):
    try:
        E.mu.emu_start(E.R(UC_X86_REG_EIP), 0, count=50_000_000)
    except UcError as ex:
        print('ERR', ex, flush=True)
        break
    if len(E.FB['frames']) > 30:
        break

print('frames', len(E.FB['frames']), 'ms', E.CLK['ms'], 'locked', locked[0] and hex(locked[0]))
if locked[0]:
    for i, o in enumerate(E.S):
        if E.S[o]['buf'] == locked[0]:
            print('locked surface is', hex(o))
    E.mu.hook_add(UC_HOOK_MEM_WRITE, surfwrite, begin=locked[0], end=locked[0] + 63999)
    for _ in range(3):
        try:
            E.mu.emu_start(E.R(UC_X86_REG_EIP), 0, count=20_000_000)
        except UcError as ex:
            print('ERR', ex, flush=True)
            break
    b = bytes(E.mu.mem_read(locked[0], 64000))
    print('locked buffer now: %d distinct, %d nonzero' % (len(set(b)), sum(1 for x in b if x)))
    print('writes into it, by EIP:', {hex(k): v for k, v in hits.most_common(8)})
