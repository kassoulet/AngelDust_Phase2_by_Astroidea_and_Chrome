#!/usr/bin/env python3
"""mkorder5data.py - copy order 5's dumped buffers into web/data/order5/.

usage: python3 re/mkorder5data.py [DUMPDIR]

DUMPDIR is a run of re/o5stages.py (default ~/tmp/claude/ad2/o5stages4).  It writes

  web/data/order5/map.bin    128,000 bytes, the warp's displacement field [0x8764e8]
  web/data/order5/plate.bin   20,000 bytes, the plate 0x4257be adds from 0x876564
  web/data/order5/blit.bin    65,536 bytes, the six blits' source at 0x7f2a28 (0x419a75 samples
                              past the 64,000-byte copy)

The blits' source is the setup's copy (0x418718(0x7f2a28, [0x8764f4], 0xfa00)); a run that
predates the setup dump falls back to archive entry 4, which the setup copies.
"""
import os
import sys

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
src = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/tmp/claude/ad2/o5stages4')
dst = os.path.join(ROOT, 'web/data/order5')
os.makedirs(dst, exist_ok=True)


def cp(name, out, size):
    p = os.path.join(src, name)
    if not os.path.exists(p):
        return False
    data = open(p, 'rb').read()
    if len(data) != size:
        sys.exit('%s is %d bytes, expected %d' % (p, len(data), size))
    open(os.path.join(dst, out), 'wb').write(data)
    print('order5/%s %d bytes (from %s)' % (out, len(data), p))
    return True


if not cp('map.bin', 'map.bin', 0x1f400):
    sys.exit('missing map.bin in ' + src)
if not cp('platesrc.bin', 'plate.bin', 20000):
    sys.exit('missing platesrc.bin in ' + src)
if not cp('setup_blitsrc.bin', 'blit.bin', 0x10000) and not cp('blitsrc.bin', 'blit.bin', 0x10000):
    data = open(os.path.join(dst, 'source.bin'), 'rb').read()[:0x10000]
    open(os.path.join(dst, 'blit.bin'), 'wb').write(data)
    print('order5/blit.bin %d bytes (archive entry 4, the setup copies it)' % len(data))
