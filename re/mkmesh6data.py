#!/usr/bin/env python3
"""mkmesh6data.py - copy loop 6's static mesh (ad2.exe's DGROUP) into web/data/order6/.

usage: python3 re/mkmesh6data.py

Loop 6 (0x41f11b) transforms the mesh at 0x41fcba: a 32-bit vertex count (468), then
`count` triples of 32-bit ints (x, y, z), then the face list at 0x4212ae: a 32-bit count
(932) and `count` vertex-index triples.  Static DGROUP data like loop 5's (re/mkmesh5data.py).

Writes web/data/order6/mesh.bin:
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


nv = struct.unpack('<i', image(0x41fcba, 4))[0]
assert nv == 468, nv
verts = image(0x41fcbe, nv * 12)
nf = struct.unpack('<i', image(0x4212ae, 4))[0]
assert nf == 932, nf
faces = image(0x4212b2, nf * 12)
out = os.path.join(ROOT, 'web/data/order6/mesh.bin')
os.makedirs(os.path.dirname(out), exist_ok=True)
open(out, 'wb').write(struct.pack('<I', nv) + verts + struct.pack('<I', nf) + faces)
print('order6/mesh.bin: %d vertices, %d faces, %d bytes' % (
    nv, nf, len(verts) + len(faces) + 8))
