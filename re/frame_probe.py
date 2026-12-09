#!/usr/bin/env python3
"""frame_probe.py - dump the buffers the demo converts for the screen, in colour.

usage: python3 frame_probe.py OUTDIR [NCHUNKS] [CHUNK]

The 32bpp DIB the demo hands to GDI is built from the 8-bit buffer at 0x864d7c (allocated
0xfa00 = 64000 B) with the colour table at 0x864a68.  This probe dumps that buffer and the
other 64000-byte candidate (0x20156030, the dither destination) as RGB PNGs after each chunk,
so the two can be compared.
"""
import json
import os
import sys

os.environ.setdefault('EMULOG', '0')
import emu as E                                       # noqa: E402
from unicorn import UcError                           # noqa: E402
from unicorn.x86_const import UC_X86_REG_EIP, UC_X86_REG_ESP  # noqa: E402
from PIL import Image                                 # noqa: E402

PAL = 0x864a68
out = sys.argv[1]
nchunks = int(sys.argv[2]) if len(sys.argv) > 2 else 6
chunk = int(sys.argv[3]) if len(sys.argv) > 3 else 20_000_000
os.makedirs(out, exist_ok=True)

E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.mem_write(E.STACK - 0x100, b'\0\0\0\0')
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)

meta = []
for c in range(nchunks):
    try:
        E.mu.emu_start(E.R(UC_X86_REG_EIP), 0, count=chunk)
    except UcError as ex:
        print('ERR', ex, flush=True)
        break
    pal = bytes(E.mu.mem_read(PAL, 768))
    ramp = []
    for i in range(256):
        ramp += [pal[3 * i], pal[3 * i + 1], pal[3 * i + 2]]
    ms = E.CLK['ms']
    src = E.rd(0x864d7c)
    for tag, addr in (('src', src), ('dither', 0x20156030)):
        buf = bytes(E.mu.mem_read(addr, 64000))
        im = Image.frombytes('P', (320, 200), buf)
        im.putpalette(ramp)
        name = 'c%02d-%s.png' % (c, tag)
        im.convert('RGB').save(os.path.join(out, name))
        meta.append({'file': name, 'ms': ms, 'addr': hex(addr),
                     'distinct': len(set(buf)), 'nonzero': sum(1 for b in buf if b)})
        print('%-18s ms %-8s addr 0x%08x %3d distinct %6d nonzero'
              % (name, ms, addr, len(set(buf)), sum(1 for b in buf if b)), flush=True)
    if E.R(UC_X86_REG_EIP) == 0:
        break
json.dump(meta, open(os.path.join(out, 'frames.json'), 'w'), indent=1)
