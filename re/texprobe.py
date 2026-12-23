#!/usr/bin/env python3
"""texprobe.py - dump the band's texture and column table as they are at a given present."""
import os, sys
os.environ.setdefault('EMULOG', '0')
sys.path.insert(0, '/mnt/data/SynologyDrive/code/current/demoports/dilemma_angeldust2/re')
import emu as E
from unicorn import UcError, UC_HOOK_CODE
from unicorn.x86_const import UC_X86_REG_EIP, UC_X86_REG_ESP

TARGET = int(os.environ.get('PRESENT_TARGET', '2155'))
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/tmp/claude/ad2/texprobe')
os.makedirs(OUT, exist_ok=True)
E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.mem_write(E.STACK - 0x100, b'\0\0\0\0')
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)
seen = [0]


def hook(uc, addr, size, ud):
    if uc.reg_read(UC_X86_REG_EIP) != 0x409d3f:
        return
    seen[0] += 1
    if seen[0] != TARGET:
        return
    open(os.path.join(OUT, 'tex762a28.bin'), 'wb').write(bytes(uc.mem_read(0x762a28, 0x10000)))
    open(os.path.join(OUT, 'words843a28.bin'), 'wb').write(bytes(uc.mem_read(0x843a28, 0x20000)))
    open(os.path.join(OUT, 'page7_8764ec.bin'), 'wb').write(
        bytes(uc.mem_read(int.from_bytes(uc.mem_read(0x8764ec, 4), 'little'), 0x10000)))
    print('dumped at present', seen[0], flush=True)


E.mu.hook_add(UC_HOOK_CODE, hook, begin=0x409d3f, end=0x409d3f)
for _ in range(4000):
    try:
        E.mu.emu_start(E.R(UC_X86_REG_EIP), 0, count=50_000_000)
    except UcError as ex:
        print('ERR', ex); break
    if seen[0] >= TARGET or E.R(UC_X86_REG_EIP) == 0:
        break
print('presents', seen[0])
