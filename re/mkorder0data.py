#!/usr/bin/env python3
"""mkorder0data.py - regenerate what the browser-side order 0 port loads.

Two kinds of data, both regenenerated from the repo's own tools:

  web/data/order0/page.bin      archive call 10, 64,000 bytes (written by
  web/data/order0/palette.bin   archive call 1 expanded to 0..255, 768 bytes
                                web/tools/mkorder0data.mjs, i.e. by the ported decoder)
  web/data/order0/itpos.json    the tracker row against time for music order 0, from
                                libopenmpt through re/itclock.py

usage: python3 re/mkorder0data.py        (from the demo directory)
"""
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)

from itclock import song  # noqa: E402


def main():
    subprocess.run(['node', os.path.join(ROOT, 'web/tools/mkorder0data.mjs')], check=True)
    clock = song(os.path.join(ROOT, 'AD2.IT'))
    rows = [[round(t * 1000.0, 1), row] for (t, order, row) in clock.tl if order == 0]
    out = os.path.join(ROOT, 'web/data/order0/itpos.json')
    with open(out, 'w') as f:
        json.dump({'rows': rows}, f, separators=(',', ':'))
    print('%s: %d rows of order 0, %.1f s' % (out, len(rows), rows[-1][0] / 1000.0))


if __name__ == '__main__':
    main()
