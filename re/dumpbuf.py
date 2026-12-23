#!/usr/bin/env python3
"""dumpbuf.py - dump the demo's candidate 320x200 frame buffers as PNG (grayscale ramp).

usage: python3 dumpbuf.py [NFRAMES]

The demo draws with its own engine and never calls a DirectDraw palette API (no
CreatePalette / SetPalette / SetEntries in the harness's call log), so an index frame can only
be looked at through a ramp.  What this answers is *which* buffer holds the frame.
"""
import collections
import os
import sys

os.environ.setdefault('EMULOG', '0')
import emu as E                                       # noqa: E402
from unicorn import UcError                           # noqa: E402
from unicorn.x86_const import UC_X86_REG_EIP, UC_X86_REG_ESP  # noqa: E402
from PIL import Image                                 # noqa: E402

WANT = int(sys.argv[1]) if len(sys.argv) > 1 else 250
CANDS = [0x7c2a28, 0x20156030, 0x2006f000, 0x20070000, 0x7c2a00, 0x7c0000]

E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.mem_write(E.STACK - 0x100, b'\0\0\0\0')
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)
for _ in range(400):
    try:
        E.mu.emu_start(E.R(UC_X86_REG_EIP), 0, count=50_000_000)
    except UcError as ex:
        print('ERR', ex, flush=True)
        break
    if len(E.FB['frames']) >= WANT:
        break
print('frames %d ms %.0f' % (len(E.FB['frames']), E.CLK['ms']))

ramp = []
for i in range(256):
    ramp += [i, i, i]
for base in CANDS:
    try:
        b = bytes(E.mu.mem_read(base, 64000))
    except UcError:
        print('%08x unreadable' % base)
        continue
    hist = collections.Counter(b)
    print('%08x: %3d distinct, %5d nonzero, top %s' % (base, len(hist), sum(1 for x in b if x), hist.most_common(3)))
    im = Image.frombytes('P', (320, 200), b)
    im.putpalette(ramp)
    im.convert('RGB').save(os.path.expanduser('~/tmp/claude/ad2/buf%08x.png') % base)
