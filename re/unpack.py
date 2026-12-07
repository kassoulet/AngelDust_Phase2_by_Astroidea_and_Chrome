#!/usr/bin/env python3
"""unpack.py - run ad2.dat's own PMODE/W 1.33 loader under Unicorn and dump RAM.
usage: python3 unpack.py OUT.bin [SECS]   (64 MB raw dump; needs unicorn, ~seconds)

ad2.dat = MZ stub (LZ first stage, entry 0x5e, ss 0x3d7) + PMW1 overlay at 0x2d00.
unpack_pmodew.py (copied from _done/pls_amb/re) emulates the real-mode stub + the
PMODE/W 16/32-bit loader: DOS int 21h file I/O on ad2.dat itself, int 15h XMS,
int 2fh; software INTs are dispatched through the guest IDT once the CPU is in
protected mode. It stops on the first int 10h/int 16h (the demo's AVE mode menu
question), which is after the program entry and before any rendering.
"""
import sys, os, json
HERE = os.path.dirname(os.path.abspath(__file__))
EXE = os.path.join(HERE, '..', 'ad2.dat')
OUT = sys.argv[1]
SECS = float(sys.argv[2]) if len(sys.argv) > 2 else 20.0
sys.argv = ['x', '0', EXE, '0x2d00', '0x3d7', OUT]
sys.path.insert(0, HERE)
import unpack_pmodew as U                      # noqa: E402  (sets up mu, hooks)
from unicorn import *                          # noqa: E402,F403
from unicorn.x86_const import *                # noqa: E402,F403
G, R = U.G, U.R
N = {'EAX': UC_X86_REG_EAX, 'EBX': UC_X86_REG_EBX, 'ECX': UC_X86_REG_ECX, 'EDX': UC_X86_REG_EDX,
     'ESI': UC_X86_REG_ESI, 'EDI': UC_X86_REG_EDI, 'EBP': UC_X86_REG_EBP, 'ESP': UC_X86_REG_ESP,
     'CS': UC_X86_REG_CS, 'DS': UC_X86_REG_DS, 'ES': UC_X86_REG_ES, 'SS': UC_X86_REG_SS,
     'EIP': UC_X86_REG_EIP, 'CR0': UC_X86_REG_CR0}
try:
    U.mu.emu_start(U.SEG * 16 + 0x5e, 0, timeout=int(SECS * 1e6))
except UcError as e:
    print('err', e)
regs = {k: G(v) for k, v in N.items()}
print('stopped', {k: hex(v) for k, v in regs.items()})
try:
    gdtr = G(UC_X86_REG_GDTR)
    print('gdtr', [hex(x) for x in gdtr])
except UcError:
    pass
open(OUT, 'wb').write(bytes(U.mu.mem_read(0, 0x4000000)))
print('wrote', OUT)
json.dump({k: hex(v) for k, v in regs.items()}, open(OUT + '.regs.json', 'w'), indent=1)
