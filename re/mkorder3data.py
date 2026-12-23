#!/usr/bin/env python3
"""mkorder3data.py - write the sprite/mosaic order's assets into web/data/order3/.

usage: python3 mkorder3data.py PROBE OUTDIR

PROBE is an o3probe.py dump directory (~/tmp/claude/ad2/o3probe).  The order adds a 9600-byte text
plate (0x6efa28, 32 bytes short of 0x6efa48) to the frame at 0x6a88 with 0x41873d, so the port
needs that plate.  o3probe.py dumps it as pNNNNN/overlay.bin; if the dump predates that, this
falls back to recovering it from the presented frames (frame - pre - tiles, saturating), which
leaves the pixels that always saturated unknown (written as 255, which saturates the same way).

Writes OUTDIR/strip.bin (9600 bytes) and, when the probe has them, the warp's two tables:
OUTDIR/warp1.bin (512,000 bytes: the 640x400 word map at 0x5885f8, built by 0x40219a) and
OUTDIR/warp2.bin (131,072 bytes: the 65,536-word table at 0x6055f8, archive entry 0).
"""
import glob
import json
import os
import sys

S, N = 0x6a88, 0x2580
# [row threshold, frame offset]; the first add is unconditional.  Same table as order03.js.
GATED = [(2, 0xbb80), (0xf, 0xf0), (0x12, 0xbc70), (0x19, 0x78), (0x1a, 0xbbf8), (0x1f, 0x5dc0),
         (0x22, 0x5eb0), (0x2f, 0x2e7c), (0x32, 0x8d7c), (0x38, 0x2ef4), (0x3a, 0x8df4),
         (0x3d, 0x5e38)]

probe = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/tmp/claude/ad2/o3probe')
out = sys.argv[2] if len(sys.argv) > 2 else 'web/data/order3'


def add_sprite(buf, sprite, off):
    for r in range(50):
        for c in range(80):
            i = off + r * 320 + c
            v = buf[i] + sprite[r * 80 + c]
            buf[i] = 255 if v > 255 else v


def from_dump():
    dirs = sorted(glob.glob(os.path.join(probe, 'p*')))
    exact = [d for d in dirs if os.path.exists(os.path.join(d, 'overlay.bin'))]
    if exact:
        plate = bytearray(open(os.path.join(exact[0], 'overlay.bin'), 'rb').read())
        assert len(plate) == N, len(plate)
        return plate, 'overlay.bin of ' + os.path.basename(exact[0])

    rows = {}
    mp = os.path.join(probe, 'meta.json')
    if os.path.exists(mp):
        for m in json.load(open(mp)):
            rows['p%05d' % m['n']] = m['row']
    plate = bytearray(N)
    known = [False] * N
    for d in dirs:
        fp = os.path.join(d, 'frame.bin')
        if not os.path.exists(fp):
            continue
        pre = bytearray(open(os.path.join(d, 'pretile.bin'), 'rb').read())
        frame = open(fp, 'rb').read()
        sprite = open(os.path.join(d, 'sprite.bin'), 'rb').read()
        row = rows.get(os.path.basename(d), 0xff)
        add_sprite(pre, sprite, 0)
        for th, off in GATED:
            if row > th:
                add_sprite(pre, sprite, off)
        for i in range(N):
            a, b = pre[S + i], frame[S + i]
            if b == 255:                                # saturated: only a lower bound
                continue
            v = b - a
            assert v >= 0, (d, i)
            if known[i]:
                assert plate[i] == v, ('frames disagree', d, i, plate[i], v)
            plate[i] = v
            known[i] = True
    for i in range(N):
        if not known[i]:
            plate[i] = 255                              # always saturated: any big value works
    return plate, 'recovered from %d frame dumps (%d of %d bytes known)' % (
        len(dirs), sum(known), N)


def warp_tables():
    for name, size in (('warp1.bin', 512000), ('warp2.bin', 131072)):
        src = os.path.join(probe, 'tab%d.bin' % (1 if name == 'warp1.bin' else 2))
        if not os.path.exists(src):
            print('%s: not in %s (the probe predates the table dump)' % (name, probe))
            continue
        b = open(src, 'rb').read()
        assert len(b) == size, (src, len(b))
        open(os.path.join(out, name), 'wb').write(b)
        print('%s: %d bytes, from %s' % (os.path.join(out, name), len(b), src))


def main():
    plate, how = from_dump()
    os.makedirs(out, exist_ok=True)
    path = os.path.join(out, 'strip.bin')
    open(path, 'wb').write(plate)
    print('%s: %d bytes, %d nonzero, from %s' % (path, len(plate),
                                                sum(1 for b in plate if b), how))
    warp_tables()


if __name__ == '__main__':
    main()
