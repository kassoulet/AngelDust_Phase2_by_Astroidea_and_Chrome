#!/usr/bin/env python3
"""gold_fb.py - capture golden frames from the buffer the demo actually renders into.

usage: python3 gold_fb.py OUTDIR [NFRAMES] [SKIP]

The demo paints with its own engine into the image's .bss frame buffer at 0x7c2a28 (320x200,
pitch 320) and then copies/dithers it (the routine entered at 0x42401a, called from 0x401187
with src 0x7c2a28 and dst 0x20156030, count 0xfa00).  The DirectDraw surface it locks
(0x864d80 -> buffer 0x2002d000) is blank at presentation time in this harness, so the .bss
buffer is the frame.

One .raw file per capture (320x200 index bytes) plus frames.json with the virtual time and a
value histogram.  The demo's colour table is the 256 RGB triplets at 0x864a68 (see
re/NOTES.md session 6: the demo expands indices to 32bpp itself and never calls a palette
API), so 0x864a68 converts these index frames to colour.
"""
import collections
import json
import os
import sys

os.environ.setdefault('EMULOG', '0')
import emu as E                                       # noqa: E402
from unicorn import UcError                           # noqa: E402
from unicorn.x86_const import UC_X86_REG_EIP, UC_X86_REG_ESP  # noqa: E402

out = sys.argv[1]
want = int(sys.argv[2]) if len(sys.argv) > 2 else 40
skip = int(sys.argv[3]) if len(sys.argv) > 3 else 1
FBADDR = int(os.environ.get('FBADDR', '0x7c2a28'), 0)
os.makedirs(out, exist_ok=True)

E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.mem_write(E.STACK - 0x100, b'\0\0\0\0')
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)

meta = []
seen = 0
while len(meta) < want:
    try:
        E.mu.emu_start(E.R(UC_X86_REG_EIP), 0, count=20_000_000)
    except UcError as ex:
        print('ERR', ex, flush=True)
        break
    while len(meta) < want and seen + skip < len(E.FB['frames']):
        ms = E.FB['frames'][seen + skip][0]
        seen += skip
        buf = bytes(E.mu.mem_read(FBADDR, 64000))
        hist = collections.Counter(buf)
        name = 'f%05d.raw' % len(meta)
        open(os.path.join(out, name), 'wb').write(buf)
        meta.append({'file': name, 'ms': ms, 'values': len(hist),
                     'top': hist.most_common(3)})
        print('%3d %-10s ms %-7s %3d distinct, top %s'
              % (len(meta), name, ms, len(hist), hist.most_common(3)), flush=True)
    if E.R(UC_X86_REG_EIP) == 0:
        break
json.dump(meta, open(os.path.join(out, 'frames.json'), 'w'), indent=1)
print('captured', len(meta), 'frames from 0x%08x' % FBADDR)
