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
            self.buf = self.src[self.pos]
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
        self.m.update(i)
        return i - 1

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
        ring = bytearray(0x1000)
        for i in range(1, 0xfc5):                # 0x4017ea: ring 1..0xfc4 = 0x20
            ring[i] = 0x20
        out = bytearray(size)
        rpos = 0xfc4                             # next write position in the ring
        o = 0
        while o < size:
            s = self.decode_char()
            if s < 0x100:
                out[o] = s
                o += 1
                ring[rpos & 0xfff] = s
                rpos += 1
            else:
                d = self.decode_pos()
                ln = s - 0xfd
                start = (rpos - d - 1) & 0xfff
                for k in range(ln):
                    b = ring[(start + k) & 0xfff]
                    out[o] = b
                    o += 1
                    ring[rpos & 0xfff] = b
                    rpos += 1
        return bytes(out), self.pos


def blocks_of(dat):
    d = open(dat, 'rb').read()
    n = len(d)
    data_bytes, dir_bytes = struct.unpack_from('<II', d, n - 8)
    base = n - data_bytes
    count = (dir_bytes - 8) // 8
    for k in range(count):
        off, size = struct.unpack_from('<II', d, n - 8 - 8 * count + 8 * k)
        yield d[base + off:base + off + size]


def main():
    if sys.argv[1] == '--check':
        ref = sys.argv[2]
        dat = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'ad2.dat')
        for k, blk in enumerate(blocks_of(dat)):
            p = os.path.join(ref, 'blk%02d.bin' % k)
            if not os.path.exists(p):
                print('%2d no reference' % k)
                continue
            want = open(p, 'rb').read()
            try:
                got, used = Decoder(blk).run()
            except Exception as ex:            # noqa: BLE001
                print('%2d %-10s ERROR %s' % (k, len(want), ex))
                continue
            bad = next((j for j in range(min(len(got), len(want))) if got[j] != want[j]), None)
            print('%2d want %-7d got %-7d %s used %d/%d' % (
                k, len(want), len(got), 'OK' if got == want else ('first diff %d' % bad),
                used, len(blk)))
        return
    src = open(sys.argv[1], 'rb').read()
    out, used = Decoder(src).run()
    open(sys.argv[2], 'wb').write(out)
    print('decoded', len(out), 'bytes from', used, 'of', len(src))


if __name__ == '__main__':
    main()
