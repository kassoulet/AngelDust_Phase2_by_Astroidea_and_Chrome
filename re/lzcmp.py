#!/usr/bin/env python3
"""lzcmp.py - compare lzdec.py's symbol stream with probe.py's records, symbol by symbol.

usage: python3 lzcmp.py SYMS.jsonl [REF.bin]

SYMS.jsonl comes from `probe.py syms`.  For each symbol the original's (low, high, value,
bit position) before the symbol must equal the model's, and the decoded symbol must match.
With REF.bin the produced bytes are compared too.
"""
import json
import sys

import lzdec


def main():
    syms = [json.loads(l) for l in open(sys.argv[1]) if '"sym"' in l]
    ref = open(sys.argv[2], 'rb').read() if len(sys.argv) > 2 else None
    blk = next(iter(lzdec.blocks_of(lzdec.os.path.join(
        lzdec.os.path.dirname(lzdec.os.path.abspath(__file__)), '..', 'ad2.dat'))))
    d = lzdec.Decoder(blk)
    for _ in range(17):
        d.value = d.value * 2 + d.bit()
    ring = bytearray(0x1000)
    for i in range(1, 0x1000):
        ring[i] = 0x20
    out = bytearray()
    rpos = 0xfc4
    for n, r in enumerate(syms, 1):
        pre = (d.low, d.high, d.value, d.pos)
        want = (r['low'], r['high'], r['val'], r['pos'])
        s = d.decode_char()
        if pre != want:
            print('state mismatch at symbol %d: model %s original %s' % (n, pre, want))
            break
        if s != r['sym'] - 1:
            print('symbol mismatch at %d: model %d original %d' % (n, s, r['sym'] - 1))
            break
        if s < 0x100:
            out.append(s)
            ring[rpos & 0xfff] = s
            rpos += 1
        else:
            pv = d.decode_pos()
            for k in range(s - 0xfd):
                b = ring[((rpos - pv - 1) + k) & 0xfff]
                out.append(b)
                ring[rpos & 0xfff] = b
                rpos += 1
    else:
        n = len(syms)
        print('all %d symbols and their states match' % n)
    if ref is not None:
        m = 0
        while m < min(len(out), len(ref)) and out[m] == ref[m]:
            m += 1
        print('output: %d bytes, %d identical to the original, first diff %s'
              % (len(out), m, None if m == len(out) else m))


if __name__ == '__main__':
    main()
