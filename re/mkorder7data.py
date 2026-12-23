#!/usr/bin/env python3
"""mkorder7data.py - the load-time data of order 7's phase B, from re/o7probe2.py.

usage: python3 mkorder7data.py PROBEDIR

Phase B draws a height-field landscape: 0x402dd4 interpolates the 256x256 byte height map at
0x48c338 and its shade map at 0x47c338, and the column drawer 0x402bc9 writes into the frame at
0x49c338.  The two maps are built once at load by 0x402f7e -> 0x402931 (a diamond-square plasma
over Watcom's rand(), then three 3x3 passes and a difference shading), which this port does not
reimplement: they are generator output, not code, and they are 128,000 bytes of BSS.

Writes web/data/order7/terrain.bin = the shade map (64,000 bytes) then the height map (64,000).
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, '..')
probe = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/tmp/claude/ad2/o7probe2')
shade = open(os.path.join(probe, 'terrain_shade.bin'), 'rb').read()
field = open(os.path.join(probe, 'terrain_field.bin'), 'rb').read()
assert len(shade) == 0x10000 and len(field) == 0x10000, (len(shade), len(field))
out = os.path.join(ROOT, 'web', 'data', 'order7', 'terrain.bin')
os.makedirs(os.path.dirname(out), exist_ok=True)
open(out, 'wb').write(shade + field)
print('order7/terrain.bin %d bytes (shade then field)' % (len(shade) + len(field)))
