#!/usr/bin/env python3
"""gold.py - capture golden frames from ad2.exe under the Unicorn harness.

usage: python3 gold.py OUTDIR [NFRAMES] [SKIP]

The demo is a windowed DirectDraw app (DDSCL_NORMAL): it locks a 320x200x8 surface,
draws into it and unlocks (and/or BitBlts it to the window).  emu.py calls got_frame() on
Unlock/BitBlt/Blt, so every capture is one presented frame.  Frames are written as raw
8-bit 320x200 index bitmaps plus a JSON list with the virtual time of each.

No palette is emulated yet: the indices are the demo's own, so a frame can only be shown
in colour once the DirectDraw palette path (CreatePalette/SetEntries) is stubbed.
"""
import json
import os
import struct
import sys

os.environ['EMULOG'] = '0'
import emu as E                                      # noqa: E402
from unicorn import UcError                          # noqa: E402
from unicorn.x86_const import UC_X86_REG_EIP, UC_X86_REG_ESP  # noqa: E402

out = sys.argv[1]
want = int(sys.argv[2]) if len(sys.argv) > 2 else 40
skip = int(sys.argv[3]) if len(sys.argv) > 3 else 1      # the first frame is pre-archive
os.makedirs(out, exist_ok=True)

E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.mem_write(E.STACK - 0x100, struct.pack('<I', E.STUB + E.imports.index(
    next(i for i in E.imports if i[0] == 'ExitProcess')) * 16))
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)

meta = []
n = 0
for step in range(400):
    try:
        E.mu.emu_start(E.R(UC_X86_REG_EIP), 0, count=40_000_000)
    except UcError as ex:
        print('ERR', ex, flush=True)
        break
    while n + skip < len(E.FB['frames']) and len(meta) < want:
        ms, w, h, bpp, buf = E.FB['frames'][n + skip]
        name = 'f%05d.raw' % len(meta)
        open(os.path.join(out, name), 'wb').write(buf)
        hist = {}
        for b in buf:
            hist[b] = hist.get(b, 0) + 1
        meta.append({'file': name, 'ms': ms, 'w': w, 'h': h, 'bpp': bpp,
                     'values': len(hist), 'top': sorted(hist.items(), key=lambda kv: -kv[1])[:4]})
        print('%3d %-10s ms %-7s %dx%dx%d  %3d distinct, top %s'
              % (len(meta), name, ms, w, h, bpp, len(hist),
                 sorted(hist.items(), key=lambda kv: -kv[1])[:3]), flush=True)
        n += 1
    if len(meta) >= want:
        break
json.dump(meta, open(os.path.join(out, 'frames.json'), 'w'), indent=1)
print('captured', len(meta), 'frames after', n, 'skipped from', len(E.FB['frames']))
