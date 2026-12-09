#!/usr/bin/env python3
"""pal_probe.py - dump the demo's own colour table while it runs.

usage: python3 pal_probe.py OUTDIR [NCHUNKS] [CHUNK]

The Windows port never calls a DirectDraw/GDI palette API.  It converts its 8-bit frame
(0x864d7c, 64000 B) to a 32bpp DIB (0x865018) with a table of 256 RGB triplets at
0x864a68, filled by the routine at 0x409d04 from a 768-byte RGB source (`<<2` per byte).
This probe samples that table after every emulation chunk and writes each distinct one as
`pal%03d.bin` (768 B, RGB) with `pals.json` (virtual ms, frame index, first frame using it),
plus the 8-bit frame at that moment as `pal%03d.png` (RGB through that table).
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
SRC = 0x864d7c
FB = 0x865018

out = sys.argv[1]
nchunks = int(sys.argv[2]) if len(sys.argv) > 2 else 40
chunk = int(sys.argv[3]) if len(sys.argv) > 3 else 20_000_000
os.makedirs(out, exist_ok=True)

E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.mem_write(E.STACK - 0x100, b'\0\0\0\0')
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)

pals = []
index = {}
meta = []
for c in range(nchunks):
    try:
        E.mu.emu_start(E.R(UC_X86_REG_EIP), 0, count=chunk)
    except UcError as ex:
        print('ERR', ex, flush=True)
        break
    pal = bytes(E.mu.mem_read(PAL, 768))
    ms = E.CLK['ms']
    frames = len(E.FB['frames'])
    src = E.rd(SRC)
    if pal not in index:
        index[pal] = len(pals)
        name = 'pal%03d.bin' % len(pals)
        open(os.path.join(out, name), 'wb').write(pal)
        pals.append(pal)
        ramp = []
        for i in range(256):
            ramp += [pal[3 * i], pal[3 * i + 1], pal[3 * i + 2]]
        im = Image.frombytes('P', (320, 200), bytes(E.mu.mem_read(src, 64000)))
        im.putpalette(ramp)
        im.convert('RGB').save(os.path.join(out, 'pal%03d.png' % (len(pals) - 1)))
        meta.append({'file': name, 'png': 'pal%03d.png' % (len(pals) - 1), 'ms': ms,
                     'frame': frames, 'entries': sum(1 for i in range(0, 768, 3)
                                                     if any(pal[i:i + 3]))})
        print('%3d %-10s ms %-8s frame %-5d %3d nonzero entries'
              % (len(pals) - 1, name, ms, frames, meta[-1]['entries']), flush=True)
    if c % 20 == 0:
        print('  chunk %d ms %s frame %d src 0x%08x dst 0x%08x'
              % (c, ms, frames, src, E.rd(FB)), flush=True)
    if E.R(UC_X86_REG_EIP) == 0:
        break
json.dump({'palette_addr': hex(PAL), 'src': hex(SRC), 'dst': hex(FB),
           'distinct': len(pals), 'pals': meta},
          open(os.path.join(out, 'pals.json'), 'w'), indent=1)
print('distinct palettes:', len(pals))
