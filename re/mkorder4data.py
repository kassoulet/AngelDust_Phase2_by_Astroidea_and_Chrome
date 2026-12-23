#!/usr/bin/env python3
"""mkorder4data.py - write order 4's constant assets into web/data/order4/.

usage: python3 mkorder4data.py [PROBE] [OUTDIR]

The order draws a starfield from four 256-word tables that are initialised data in ad2.exe
(VA 0x4248f5, 0x424af5, 0x424cf5, 0x424ef5) and samples them with the zoom page
(web/data/order2/zoom.bin).  The band routine 0x4251f0 samples archive entry 2
(web/data/order3/source.bin) through a 50x80 word map that 0x402304 builds at 0x5866b8; the map
is runtime BSS, so re/o4probe.py dumps it.

Writes OUTDIR/star.bin (2048 bytes, the four tables in address order) and OUTDIR/bandmap.bin
(8000 bytes, the 4,000-word map from the probe).
"""
import os
import sys

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
probe = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/tmp/claude/ad2/o4probe')
out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(ROOT, 'web/data/order4')
DGROUP = 0x13a00                              # file offset of VA 0x415000

d = open(os.path.join(ROOT, 'ad2.exe'), 'rb').read()


def image(va, n):
    off = DGROUP + (va - 0x415000)
    b = d[off:off + n]
    assert len(b) == n, (hex(va), len(b))
    return b


os.makedirs(out, exist_ok=True)
star = b''.join(image(va, 512) for va in (0x4248f5, 0x424af5, 0x424cf5, 0x424ef5))
open(os.path.join(out, 'star.bin'), 'wb').write(star)
print('star.bin: 2048 bytes from 0x4248f5, 0x424af5, 0x424cf5, 0x424ef5')

bp = os.path.join(probe, 'bandmap.bin')
if os.path.exists(bp):
    m = open(bp, 'rb').read()
    assert len(m) == 8000, len(m)
    open(os.path.join(out, 'bandmap.bin'), 'wb').write(m)
    print('bandmap.bin: 8000 bytes from', bp)
else:
    print('bandmap.bin: missing; run python3 re/o4probe.py', probe)
