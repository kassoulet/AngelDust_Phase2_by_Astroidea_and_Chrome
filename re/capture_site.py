#!/usr/bin/env python3
"""capture_site.py - golden frame sequence for the site player, in colour.

usage: python3 capture_site.py OUTDIR [NFRAMES] [MINSTEP_MS] [START_MS]

The demo's frame path (measured, see re/NOTES.md session 6):

    engine 0x7c2a28  --0x423fbc (+noise mask 0x664ee0, saturating add)-->  0x20156030
                     --0x4185b3 (blend with the previous frame, mode 0x417375)-->  [0x864d7c]
                     --0x4090cb (8-bit -> 32bpp, table 0x864a68)-->  0x865018
                     --CreateDIBitmap + BitBlt-->  window

and its colour table is the 256 RGB triplets at `0x864a68` (filled by 0x409d04 from 768-byte
RGB sources, `<<2` per byte; 0x4010e0 is the 6-bit variant).  The crossfade at 0x418abf blends
the dithered frame with a buffer that is zeroed every frame (0x41872a on [0x8764f0]) at a level
of `256 - 4*row` from the tracker row (0x404dc4), so the picture fades in over each pattern;
with re/itclock.py supplying the position from libopenmpt, this capture takes the buffer the
demo presents, `[0x864d7c]`, in the demo's own palette.

usage: python3 capture_site.py OUTDIR [NFRAMES] [MINSTEP_MS]   (env START, MAXCHUNKS, CHUNK)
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
PTR = 0x864d7c          # global holding the presented 8-bit buffer

out = sys.argv[1]
want = int(sys.argv[2]) if len(sys.argv) > 2 else 150
step = float(sys.argv[3]) if len(sys.argv) > 3 else 133.0
start = float(os.environ.get('START', '0'))
maxchunks = int(os.environ.get('MAXCHUNKS', '2000'))
chunk = int(os.environ.get('CHUNK', '5000000'))
os.makedirs(out, exist_ok=True)

E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.mem_write(E.STACK - 0x100, b'\0\0\0\0')
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)

meta = []
last = None
pal = None
for c in range(maxchunks):
    try:
        E.mu.emu_start(E.R(UC_X86_REG_EIP), 0, count=chunk)
    except UcError as ex:
        print('ERR', ex, flush=True)
        break
    ms = E.CLK['ms']
    if last is not None and ms - last < step:
        continue
    if ms < start:
        last = ms
        continue
    p = bytes(E.mu.mem_read(PAL, 768))
    if pal is None or p != pal:
        pal = p
        ramp = []
        for i in range(256):
            ramp += [pal[3 * i], pal[3 * i + 1], pal[3 * i + 2]]
    addr = E.rd(PTR)
    buf = bytes(E.mu.mem_read(addr, 64000))
    name = 'f%04d.png' % len(meta)
    im = Image.frombytes('P', (320, 200), buf)
    im.putpalette(ramp)
    im.save(os.path.join(out, name), optimize=True)
    meta.append({'file': name, 'ms': ms})
    last = ms
    if len(meta) % 20 == 0 or len(meta) < 3:
        print('%3d %-10s ms %-8s buf 0x%08x palette %s'
              % (len(meta), name, ms, addr, 'same' if len(meta) > 1 else 'first'), flush=True)
    if len(meta) >= want:
        break
    if E.R(UC_X86_REG_EIP) == 0:
        break

json.dump({'width': 320, 'height': 200,
           'palette': 'the demo\'s own 256-entry table (0x864a68), embedded in each PNG',
           'source': 're/capture_site.py: presented buffer [0x864d7c], palette 0x864a68',
           'frames': meta}, open(os.path.join(out, 'capture.json'), 'w'), indent=1)
json.dump({'entries': 256,
           'note': '256 RGB triplets as the demo converts them to 32bpp (each byte is the '
                   '6-bit source value shifted left 2)',
           'rgb': [[pal[3 * i], pal[3 * i + 1], pal[3 * i + 2]] for i in range(256)]},
          open(os.path.join(out, 'palette.json'), 'w'))
print('captured', len(meta), 'frames from', hex(PTR), 'in colour')
