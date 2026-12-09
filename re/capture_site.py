#!/usr/bin/env python3
"""capture_site.py - golden frame sequence for the site player.

usage: python3 capture_site.py OUTDIR [NFRAMES] [SKIPF]

Samples the buffer the demo presents (`FBADDR`, default 0x20156030) once every SKIPF captured
presentations, starting after the archive has loaded, and writes each one as an indexed PNG
(320x200, grey ramp - the demo's colour table is not recovered yet) plus frames.json with the
virtual time of each frame.  The player in web/ reads these files.
"""
import json
import os
import sys

os.environ.setdefault('EMULOG', '0')
import emu as E                                       # noqa: E402
from unicorn import UcError                           # noqa: E402
from unicorn.x86_const import UC_X86_REG_EIP, UC_X86_REG_ESP  # noqa: E402
from PIL import Image                                 # noqa: E402

out = sys.argv[1]
want = int(sys.argv[2]) if len(sys.argv) > 2 else 100
skipf = int(sys.argv[3]) if len(sys.argv) > 3 else 3
FBADDR = int(os.environ.get('FBADDR', '0x20156030'), 0)
START = int(os.environ.get('START', '600'))
os.makedirs(out, exist_ok=True)

ramp = []
for i in range(256):
    ramp += [i, i, i]

E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.mem_write(E.STACK - 0x100, b'\0\0\0\0')
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)

meta = []
seen = START
while len(meta) < want:
    try:
        E.mu.emu_start(E.R(UC_X86_REG_EIP), 0, count=20_000_000)
    except UcError as ex:
        print('ERR', ex, flush=True)
        break
    while len(meta) < want and seen + skipf < len(E.FB['frames']):
        seen += skipf
        ms = E.FB['frames'][seen][0]
        buf = bytes(E.mu.mem_read(FBADDR, 64000))
        name = 'f%04d.png' % len(meta)
        im = Image.frombytes('P', (320, 200), buf)
        im.putpalette(ramp)
        im.save(os.path.join(out, name), optimize=True)
        meta.append({'file': name, 'ms': ms})
        if len(meta) % 20 == 0:
            print('%d frames, ms %.0f' % (len(meta), ms), flush=True)
    if E.R(UC_X86_REG_EIP) == 0:
        break
json.dump({'width': 320, 'height': 200, 'fps': 25, 'palette': 'grey ramp',
           'source': 're/capture_site.py, FBADDR=0x%08x' % FBADDR, 'frames': meta},
          open(os.path.join(out, '..', 'capture.json'), 'w'), indent=1)
print('captured', len(meta), 'frames to', out, 'from', hex(FBADDR))
