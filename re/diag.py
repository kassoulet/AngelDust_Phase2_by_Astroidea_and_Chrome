#!/usr/bin/env python3
"""diag.py - find which step of the model produces the first differing byte of a call.

usage: python3 diag.py REFDIR [N]   (default: every call that differs)
Prints, for the first difference: the output offset, the operation (literal / match) that
produced it, the ring read index and the ring contents around it, model vs reference.
"""
import json
import os
import struct
import sys

import lzdec

ref = sys.argv[1]
only = int(sys.argv[2]) if len(sys.argv) > 2 else None
dat = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'ad2.dat')


def run_traced(dec, size):
    """same as Decoder.run() but records (op, ring index, ring value) per output byte"""
    ops = []
    ring = lzdec.Decoder.ring
    for _ in range(17):                      # 0x4017de: 17 bits prime the range coder
        dec.value = dec.value * 2 + dec.bit()
    for i in range(1, 0xfc4):
        ring[i] = 0x20
    out = bytearray(size)
    edx = 0xfc4
    o = 0
    while o < size:
        s = dec.decode_char()
        if s < 0x100:
            edx += 1
            out[o] = s
            ops.append(('lit', edx, s))
            o += 1
            ring[edx] = s
            edx &= 0xfff
        else:
            d = dec.decode_pos()
            ln = s - 0xfd
            edi = (edx - d - 1) & 0xfff
            for _ in range(ln):
                b = ring[1 + (edi & 0xfff)]
                edx += 1
                edi += 1
                if o < size:
                    out[o] = b
                    ops.append(('match', 1 + ((edi - 1) & 0xfff), b))
                o += 1
                ring[edx] = b
                edx &= 0xfff
    return bytes(out), ops


lzdec.Decoder.reset_ring()
for blk, name in lzdec.calls_of(dat, os.path.join(ref, 'sequence.json')):
    p = os.path.join(ref, name)
    if not os.path.exists(p):
        continue
    want = open(p, 'rb').read()
    size = struct.unpack_from('<I', blk, 0)[0]
    got, ops = run_traced(lzdec.Decoder(blk), size)
    if got == want:
        continue
    idx = next(j for j in range(len(want)) if got[j] != want[j])
    if only is not None and idx != only:
        pass
    print('== %s first diff %d: model %02x ref %02x' % (name, idx, got[idx], want[idx]))
    for j in range(max(0, idx - 4), min(len(want), idx + 6)):
        op, ri, rv = ops[j]
        print('   out[%5d] %02x/%02x  %-5s ring[%04x]=%02x' % (
            j, got[j], want[j], op, ri, rv))
    # the ring window the match would read from, model vs what the reference implies
    op, ri, rv = ops[idx]
    print('   ring around read: %s' % bytes(lzdec.Decoder.ring[ri - 8:ri + 8]).hex())
