#!/usr/bin/env python3
"""zoomprobe.py - call 0x419a75 directly in the harness with controlled arguments.

usage: python3 zoomprobe.py OUTDIR            (env: ZOOM, SRC, DST, X, Y)

Loads the demo's image, fills SRC with archive entry SRCENTRY (or a ramp if SRCENTRY=-1),
puts the five arguments on a scratch stack and runs the routine until it returns, then writes
OUTDIR/out.bin (64,000 bytes of DST).  This is a unit test for the blit: no frames, no timing.
"""
import os, sys
os.environ.setdefault('EMULOG', '0')
sys.path.insert(0, '/mnt/data/SynologyDrive/code/current/demoports/dilemma_angeldust2/re')
import emu as E
from unicorn import UcError
from unicorn.x86_const import UC_X86_REG_ESP, UC_X86_REG_EIP

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'web'))
out = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/tmp/claude/ad2/zoomprobe')
os.makedirs(out, exist_ok=True)
ZOOM = int(os.environ.get('ZOOM', '0xc80000'), 0)
SRC = int(os.environ.get('SRC', '0x812a28'), 0)
DST = int(os.environ.get('DST', '0x68b810'), 0)
X = int(os.environ.get('X', '160'), 0)
Y = int(os.environ.get('Y', '100'), 0)
ENTRY = int(os.environ.get('SRCENTRY', '14'), 0)
RET = 0x401000

E.W(UC_X86_REG_ESP, E.STACK - 0x400)
E.mu.mem_write(E.STACK - 0x400, b'\0\0\0\0')
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)

# the source texture: archive entry ENTRY decoded by the demo's own decoder is not available
# before it runs, so the probe takes the block from the JS port's dump when given, else a ramp
if ENTRY >= 0:
    d = os.environ.get('SRCBIN')
    if d:
        data = open(d, 'rb').read()
        E.mu.mem_write(SRC, data[:64000].ljust(64000, b'\0'))
    else:
        E.mu.mem_write(SRC, bytes((i * 7) & 0xff for i in range(64000)))
else:
    E.mu.mem_write(SRC, bytes((i * 7) & 0xff for i in range(64000)))
E.mu.mem_write(DST, bytes(64000))

sp = E.STACK - 0x400
for i, v in enumerate([RET, X, Y, SRC, DST, ZOOM]):
    E.mu.mem_write(sp + 4 * i, (v & 0xffffffff).to_bytes(4, 'little'))
E.W(UC_X86_REG_ESP, sp)
E.W(UC_X86_REG_EIP, 0x419a75)
try:
    E.mu.emu_start(0x419a75, RET, count=50_000_000)
except UcError as ex:
    print('ERR', ex)
open(os.path.join(out, 'out.bin'), 'wb').write(bytes(E.mu.mem_read(DST, 64000)))
print('zoom', hex(ZOOM & 0xffffffff), 'x', X, 'y', Y, '-> out.bin')
