#!/usr/bin/env python3
"""ovl.py - list/extract the block archive that nap's Windows port reads out of ad2.dat.

usage: python3 ovl.py list
       python3 ovl.py dump OUTDIR

ad2.dat (775,149 B) = a complete PMODE/W 1.33 DOS build of the same demo (MZ stub at 0,
entry 0x5e, ss 0x3d7, PMW1 overlay at 0x2d00 -- its own code loads an overlay file named
"ad2.exe", which this package does not contain) followed by the data archive the Win32
port (ad2.exe) uses:
    [0, 171660)        the DOS program
    [171660, 774845)   37 packed blocks, contiguous
    [774845, 775141)   directory: 37 x {u32 offset, u32 size} (relative to 171660)
    [775141, 775149)   footer: {u32 data_bytes = 603489, u32 dir_bytes = 296}
Verified against the port's own reads (re/emu.py logs every CreateFileA/SetFilePointer/
ReadFile): EOF-8 -> 603489, 296; then for each block {offset, size} it seeks to
171660+offset and reads size bytes. Block 0 starts 00 00 02 00 ... (big-endian 512).
What the blocks decode to is not established yet (the decoder at 0x401762 is an
adaptive-Huffman LZ in the LHA family); see re/NOTES.md.
"""
import os
import struct
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
DAT = os.path.join(HERE, '..', 'ad2.dat')
BASE = 171660


def main():
    d = open(DAT, 'rb').read()
    n = len(d)
    data_bytes, dir_bytes = struct.unpack_from('<II', d, n - 8)
    # footer field 0 = distance from the start of the block data to EOF; field 1 = size of
    # the directory table plus the footer itself. Table = {u32 offset, u32 size} pairs.
    assert n - data_bytes == BASE, (n, data_bytes)
    count = (dir_bytes - 8) // 8
    ents = [struct.unpack_from('<II', d, n - 8 - 8 * count + 8 * i) for i in range(count)]
    assert ents[-1][0] + ents[-1][1] <= data_bytes - dir_bytes, ents[-1]
    print('%d bytes: DOS program + %d blocks at %d, dir at %d, footer %s'
          % (n, len(ents), BASE, n - 8 - 8 * count, (data_bytes, dir_bytes)))
    if len(sys.argv) < 2 or sys.argv[1] == 'list':
        for i, (off, size) in enumerate(ents):
            head = struct.unpack_from('>I', d, BASE + off)[0]
            print('%2d off %7d size %6d  head %s  be32 %d' % (i, off, size, d[BASE + off:BASE + off + 8].hex(), head))
        return
    out = sys.argv[2]
    os.makedirs(out, exist_ok=True)
    for i, (off, size) in enumerate(ents):
        open(os.path.join(out, 'block%02d.bin' % i), 'wb').write(d[BASE + off:BASE + off + size])
    print('wrote %d blocks to %s' % (len(ents), out))


if __name__ == '__main__':
    main()
