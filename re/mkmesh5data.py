#!/usr/bin/env python3
"""mkmesh5data.py - copy loop 5's static mesh (ad2.exe's DGROUP) into web/data/order5/.

usage: python3 re/mkmesh5data.py

Loop 5 (0x41b623) transforms the mesh at 0x41c18a: a 32-bit vertex count, then
`count` triples of 32-bit ints (x, y, z), then the face list at 0x41d27a: a 32-bit
count and `count` vertex-index triples.  The model is initialised data in DGROUP (it is
never written by the demo), so it is read straight from ad2.exe at file offset
0x13a00 + (va - 0x415000).

Writes web/data/order5/mesh.bin:
  u32 nv, nv*3 i32 vertex coords, u32 nf, nf*3 i32 face vertex indices
"""
import os
import struct

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
DGROUP = 0x13a00
d = open(os.path.join(ROOT, 'ad2.exe'), 'rb').read()


def image(va, n):
    off = DGROUP + (va - 0x415000)
    b = d[off:off + n]
    assert len(b) == n, (hex(va), len(b))
    return b


nv = struct.unpack('<i', image(0x41c18a, 4))[0]
assert nv == 361, nv
verts = image(0x41c18e, nv * 12)
nf = struct.unpack('<i', image(0x41d27a, 4))[0]
assert nf == 604, nf
faces = image(0x41d27e, nf * 12)
out = os.path.join(ROOT, 'web/data/order5/mesh.bin')
os.makedirs(os.path.dirname(out), exist_ok=True)
open(out, 'wb').write(struct.pack('<I', nv) + verts + struct.pack('<I', nf) + faces)
print('order5/mesh.bin: %d vertices, %d faces, %d bytes' % (
    nv, nf, len(verts) + len(faces) + 8))
