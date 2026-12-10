#!/usr/bin/env python3
"""rowdump.py - dump the rotozoom scratch frame after chosen rows of 0x41a1ba.

usage: python3 rowdump.py OUTDIR
At present PRESENT_TARGET (default 2155) the routine at 0x41a0e0 slides the page into the
scratch frame and then draws rows 125..219 of the band.  Hooked at the row epilogue (0x41a3f2)
the value of 0x41a0d0 tells which row just finished; dump the 64,000-byte frame at the entry
(after the copy, before any band row) and after the rows listed in ROWS (comma separated d0
values, where d0 = 0x13240 - 320*r).
"""
import os, sys
os.environ.setdefault('EMULOG', '0')
sys.path.insert(0, '/mnt/data/SynologyDrive/code/current/demoports/dilemma_angeldust2/re')
import emu as E
from unicorn import UcError, UC_HOOK_CODE
from unicorn.x86_const import UC_X86_REG_EIP, UC_X86_REG_ESP

TARGET = int(os.environ.get('PRESENT_TARGET', '2155'))
ROWS = [int(x) for x in os.environ.get('ROWS', '38400,38080,37120,0').split(',')]
out = sys.argv[1]
os.makedirs(out, exist_ok=True)
E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.mem_write(E.STACK - 0x100, b'\0\0\0\0')
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)
seen = [0]
state = {'dest': 0, 'done': set(), 'entry': False}


def rd(a):
    return int.from_bytes(E.mu.mem_read(a, 4), 'little')


def hook(uc, addr, size, ud):
    eip = uc.reg_read(UC_X86_REG_EIP)
    if eip == 0x409d3f:
        seen[0] += 1
        return
    if seen[0] != TARGET:
        return
    if eip == 0x41a0e0:
        state['dest'] = int.from_bytes(uc.mem_read(uc.reg_read(UC_X86_REG_ESP) + 4, 4), 'little')
        return
    if eip == 0x41a1ba and not state['entry']:
        state['entry'] = True
        base = state['dest']
        open(os.path.join(out, 'entry.bin'), 'wb').write(bytes(uc.mem_read(base, 64000)))
        print('entry dest', hex(base), flush=True)
        return
    if eip == 0x41a3f2:
        d0 = rd(0x41a0d0)
        if d0 in ROWS and d0 not in state['done']:
            state['done'].add(d0)
            open(os.path.join(out, 'after_d0_%d.bin' % d0), 'wb').write(
                bytes(uc.mem_read(state['dest'], 64000)))
            print('dumped after row with d0', d0, flush=True)
        return


E.mu.hook_add(UC_HOOK_CODE, hook, begin=0x409d3f, end=0x409d3f)
E.mu.hook_add(UC_HOOK_CODE, hook, begin=0x41a0e0, end=0x41a0e0)
E.mu.hook_add(UC_HOOK_CODE, hook, begin=0x41a1ba, end=0x41a1ba)
E.mu.hook_add(UC_HOOK_CODE, hook, begin=0x41a3f2, end=0x41a3f2)
for _ in range(4000):
    try:
        E.mu.emu_start(E.R(UC_X86_REG_EIP), 0, count=50_000_000)
    except UcError as ex:
        print('ERR', ex); break
    if seen[0] > TARGET or E.R(UC_X86_REG_EIP) == 0:
        break
print('presents', seen[0])
