#!/usr/bin/env python3
"""lzdec.py - model of the archive block decoder at 0x401762 (range coder + LZ77 window).

usage: python3 lzdec.py SRC OUT          decode one raw block (SRC = the block including its
                                         4-byte length header) to OUT
       python3 lzdec.py --check DIR       decode every block of ad2.dat and compare with
                                         probe.py's dumps (DIR = probe blk??.bin)

Transcribed from the disassembly, not from a guess of the algorithm:
  * 0x401762  block driver   : length = u32le(src), bit pos 4, low 0, high 0x20000, value 0,
                               17 bits in, StartModel, then the literal/match loop
  * 0x401329  GetBit         : MSB-first from src
  * 0x40136a  StartModel     : 314 symbols (bytes 0..255 + match lengths 3..60)
  * 0x401528  DecodeChar     : range = ((value-low+1)*total-1)/(high-low), binary search on
                               the cumulative array, then low/high update and normalization
  * 0x4013f2  update         : adaptive frequency model (walk the equal-frequency run,
                               swap symbols to keep the array sorted, rescale at 0x7fff)
  * 0x40164b  DecodePos      : the static 4096-entry distance model (freq 10000/i)
  * output loop 0x401800..   : literal if sym < 0x100, else length sym-0xfd from the
                               4096-byte ring at 0x87b0db
"""
import os
import struct
import sys

NCHAR = 314           # 256 literals + 58 match lengths
N = 4096              # window / position model
MAX_CUM = 0x7fff


class Model:
    """the 314-symbol adaptive model: F = freq, C = cumulative (C[0] = total), Z = link"""

    def __init__(self):
        self.F = [0] + [1] * NCHAR
        self.C = [NCHAR - i for i in range(NCHAR)] + [0]
        # 0x869b48: Z[j] = j-1 at start (probe dump), a link in the frequency order
        self.Z = [max(j - 1, 0) for j in range(NCHAR + 2)]

    def update(self, i):
        F, C, Z = self.F, self.C, self.Z
        if C[0] >= MAX_CUM:                      # 0x4013f9 .. rescale
            s = 0
            for j in range(NCHAR, 0, -1):
                f = (F[j] + 1) >> 1
                C[j] = s
                s += f
                F[j] = f
            C[0] = s
        j = i
        while j > 1 and F[j] == F[j - 1]:        # 0x401435: walk the equal-frequency run
            j -= 1
        if j >= i:
            F[j] += 1
            k = j - 1
            while k >= 0:
                C[k] += 1
                k -= 1
            return
        # 0x40146c: swap symbol i with j so the arrays stay sorted by frequency
        a = Z[i]                       # 0x40146c: swap the two symbols in the order
        b = Z[j]
        Z[j] = a
        Z[i] = b
        F[j] += 1
        k = j - 1
        while k >= 0:
            C[k] += 1
            k -= 1


class PosModel:
    """the static distance model: cum D[j], D[0] = total"""

    def __init__(self):
        # 0x40136a tail: A[j] = 10000/(200+j) + A[j+1], j = 4096..1; the total is A[1]
        A = [0] * (N + 2)
        A[0] = sum(10000 // (200 + j) for j in range(1, N + 1))
        for j in range(1, N + 1):
            A[j] = A[j - 1] - 10000 // (200 + j)
        self.B = A
        self.total = A[0]


class Decoder:
    # The 0x4017ea fill covers 0x87b0db+1 .. 0x87b0db+0xfc4, so the bytes above that keep
    # whatever the previous call left there.  In the demo's 38 archive calls no read ever
    # lands there before it is written (decoding the blocks with a fresh zeroed ring each
    # call gives the same 38/38), so the ring is kept shared only because the original's is.
    ring = None

    @classmethod
    def reset_ring(cls):
        cls.ring = bytearray(0x1001)

    def __init__(self, src):
        self.src = src
        self.pos = 4
        self.mask = 0
        self.buf = 0
        self.low = 0
        self.high = 0x20000
        self.value = 0
        self.m = Model()
        self.p = PosModel()

    def bit(self):
        if self.mask == 0:
            # the original reads from a flat buffer, so the last symbols of a block can pull
            # bytes from past its declared length (block 0 of the archive consumes 2 of them)
            self.buf = self.src[self.pos] if self.pos < len(self.src) else 0
            self.pos += 1
            self.mask = 0x80
        b = 1 if (self.buf & self.mask) else 0
        self.mask >>= 1
        return b

    def norm(self):
        while True:
            if self.low >= 0x10000:
                self.value -= 0x10000
                self.low -= 0x10000
                self.high -= 0x10000
            elif self.low >= 0x8000 and self.high <= 0x18000:
                self.value -= 0x8000
                self.low -= 0x8000
                self.high -= 0x8000
            elif self.high > 0x10000:
                return
            self.low *= 2
            self.high *= 2
            self.value = self.value * 2 + self.bit()

    def decode_char(self):
        C = self.m.C
        total = C[0]
        rng = ((self.value - self.low + 1) * total) & 0xffffffff
        rng = (rng - 1) & 0xffffffff
        div = self.high - self.low
        cum = rng // div if div else 0
        lo, hi = 1, NCHAR                       # 0x401496
        while lo < hi:
            mid = (lo + hi) >> 1
            if cum < C[mid]:
                lo = mid + 1
            else:
                hi = mid
        i = lo
        rng2 = self.high - self.low
        self.high = self.low + (C[i - 1] * rng2) // total
        self.low = self.low + (C[i] * rng2) // total
        self.norm()
        # 0x40163a loads Z[i] into ECX *before* the update, update() saves/restores that
        # ECX (its prologue pushes the caller's), and the shared epilogue at 0x4014c4
        # returns it -> the symbol is the Z[i] from before the reordering, not i-1.
        sym = self.m.Z[i]
        self.m.update(i)
        return sym

    def decode_pos(self):
        D = self.p.B
        total = self.p.total
        rng = ((self.value - self.low + 1) * total) & 0xffffffff
        rng = (rng - 1) & 0xffffffff
        div = self.high - self.low
        cum = rng // div if div else 0
        lo, hi = 1, N                            # 0x4014cb
        while lo < hi:
            mid = (lo + hi) >> 1
            if cum < D[mid]:
                lo = mid + 1
            else:
                hi = mid
        rng2 = self.high - self.low
        self.high = self.low + (D[lo - 1] * rng2) // total
        self.low = self.low + (D[lo] * rng2) // total
        self.norm()
        return lo - 1

    def run(self):
        size = struct.unpack_from('<I', self.src, 0)[0]
        for _ in range(17):
            self.value = self.value * 2 + self.bit()
        # ring[0x87b0db + i] (the fill at 0x4017ea is `inc eax; movb $0x20,base+eax;
        # cmp $0xfc4,%eax; jl` - store BEFORE the compare - so it writes 0x87b0db+1 ..
        # 0x87b0db+0xfc4, 0xfc4 bytes; the reads go to 0x87b0dc + (edi & 0xfff) =
        # 0x87b0db + 1 + (edi & 0xfff), so one array of 0x1001 bytes from 0x87b0db covers
        # both ends, including the wrap write at edx == 0x1000)
        if Decoder.ring is None:
            Decoder.reset_ring()
        ring = Decoder.ring
        for i in range(1, 0xfc5):
            ring[i] = 0x20
        out = bytearray(size)
        edx = 0xfc4                              # 0x4017f9
        o = 0
        while o < size:
            s = self.decode_char()
            if s < 0x100:
                edx += 1                         # 0x401821: inc edx, write at 0x87b0db+edx
                out[o] = s
                o += 1
                ring[edx] = s
                edx &= 0xfff                     # 0x40182b
            else:
                d = self.decode_pos()
                ln = s - 0xfd        # 0x40183a: length = symbol - 0xfd
                edi = (edx - d - 1) & 0xfff      # 0x401838..0x401848
                for _ in range(ln):
                    b = ring[1 + (edi & 0xfff)]  # 0x40185d: 0x87b0dc + (edi & 0xfff)
                    edx += 1
                    edi += 1
                    if o < size:                 # the original's copy loop is unchecked
                        out[o] = b
                    o += 1
                    ring[edx] = b
                    edx &= 0xfff
        return bytes(out), self.pos


CONTEXT = 16      # the original reads a few bytes past a block's end (into the next one)


def calls_of(dat, seqpath=None):
    """yield (compressed slice, name) in the order the demo decoded them.

    With probe.py's sequence.json the order and the duplicates are the demo's own (it
    decodes block 18 twice and block 17 once more at the end), which matters because the
    ring carries leftovers from one call into the next.
    """
    d = open(dat, 'rb').read()
    n = len(d)
    data_bytes, dir_bytes = struct.unpack_from('<II', d, n - 8)
    base = n - data_bytes
    if seqpath and os.path.exists(seqpath):
        import json
        for c in json.load(open(seqpath)):
            off, size = c['read']
            yield d[off:off + size + CONTEXT], 'blk%02d.bin' % c['n']
        return
    for k, blk in enumerate(blocks_of(dat)):
        yield blk, 'blk%02d.bin' % k


def blocks_of(dat):
    """yield each archive block, with 16 bytes of the following block as trailing context"""
    d = open(dat, 'rb').read()
    n = len(d)
    data_bytes, dir_bytes = struct.unpack_from('<II', d, n - 8)
    base = n - data_bytes
    count = (dir_bytes - 8) // 8
    for k in range(count):
        off, size = struct.unpack_from('<II', d, n - 8 - 8 * count + 8 * k)
        yield d[base + off:base + off + size + CONTEXT]


def main():
    if sys.argv[1] == '--check':
        ref = sys.argv[2]
        dat = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'ad2.dat')
        Decoder.reset_ring()
        ok = 0
        total = 0
        for blk, name in calls_of(dat, os.path.join(ref, 'sequence.json')):
            p = os.path.join(ref, name)
            if not os.path.exists(p):
                print('%s no reference' % name)
                continue
            want = open(p, 'rb').read()
            total += 1
            try:
                got, used = Decoder(blk).run()
            except Exception as ex:            # noqa: BLE001
                print('%-11s %-7d ERROR %s' % (name, len(want), ex))
                continue
            bad = next((j for j in range(min(len(got), len(want))) if got[j] != want[j]), None)
            ok += got == want
            print('%-11s want %-7d got %-7d %s used %d/%d' % (
                name, len(want), len(got), 'OK' if got == want else ('first diff %d' % bad),
                used, len(blk) - CONTEXT))
        print('%d/%d calls exact' % (ok, total))
        return
    src = open(sys.argv[1], 'rb').read()
    out, used = Decoder(src).run()
    open(sys.argv[2], 'wb').write(out)
    print('decoded', len(out), 'bytes from', used, 'of', len(src))


if __name__ == '__main__':
    main()
