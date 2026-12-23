#!/usr/bin/env python3
"""spriteProbe.py - call 0x41a4b6 (build) and 0x41a487 (add) directly in the harness.

usage: python3 spriteProbe.py OUTDIR      (env: SRC, DST, MODE=mask|add)

MODE=mask: 0x41a4b6(SRC) fills the 80x50 sprite at 0x41a500 from byte 0 of every 4th byte of a
           320-wide image at SRC; the probe then dumps 0x41a500..+4000.
MODE=add:  fills 0x41a500 with a ramp, fills DST with a ramp, calls 0x41a487(DST), dumps DST.
"""
import os, sys
os.environ.setdefault('EMULOG', '0')
sys.path.insert(0, '/mnt/data/SynologyDrive/code/current/demoports/dilemma_angeldust2/re')
import emu as E
from unicorn import UcError
from unicorn.x86_const import UC_X86_REG_ESP, UC_X86_REG_EIP

out = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/tmp/claude/ad2/spriteprobe')
os.makedirs(out, exist_ok=True)
SRC = int(os.environ.get('SRC', '0x68b810'), 0)
DST = int(os.environ.get('DST', '0x68c810'), 0)
MODE = os.environ.get('MODE', 'mask')
RET = 0x401000

E.W(UC_X86_REG_ESP, E.STACK - 0x400)
E.mu.mem_write(E.STACK - 0x400, b'\0\0\0\0')
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)

if MODE == 'mask':
    E.mu.mem_write(SRC, bytes((i * 5 + 3) & 0xff for i in range(320 * 200 * 4 + 4096)))
    sp = E.STACK - 0x400
    E.mu.mem_write(sp, RET.to_bytes(4, 'little'))
    E.mu.mem_write(sp + 4, SRC.to_bytes(4, 'little'))
    E.W(UC_X86_REG_ESP, sp)
    E.W(UC_X86_REG_EIP, 0x41a4b6)
    try:
        E.mu.emu_start(0x41a4b6, RET, count=50_000_000)
    except UcError as ex:
        print('ERR', ex)
    open(os.path.join(out, 'sprite.bin'), 'wb').write(bytes(E.mu.mem_read(0x41a500, 4000)))
    print('mask ok')
else:
    E.mu.mem_write(0x41a500, bytes((i * 3 + 7) & 0xff for i in range(4000)))
    E.mu.mem_write(DST, bytes((i * 11 + 1) & 0xff for i in range(64000)))
    open(os.path.join(out, 'in.bin'), 'wb').write(bytes(E.mu.mem_read(DST, 64000)))
    sp = E.STACK - 0x400
    E.mu.mem_write(sp, RET.to_bytes(4, 'little'))
    E.mu.mem_write(sp + 4, DST.to_bytes(4, 'little'))
    E.W(UC_X86_REG_ESP, sp)
    E.W(UC_X86_REG_EIP, 0x41a487)
    try:
        E.mu.emu_start(0x41a487, RET, count=50_000_000)
    except UcError as ex:
        print('ERR', ex)
    open(os.path.join(out, 'out.bin'), 'wb').write(bytes(E.mu.mem_read(DST, 64000)))
    print('add ok')
