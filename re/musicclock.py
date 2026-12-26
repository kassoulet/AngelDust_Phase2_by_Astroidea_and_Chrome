#!/usr/bin/env python3
"""musicclock.py - does the player's music position agree with the demo's tracker rows?

usage: python3 musicclock.py [AD2.IT]

The player maps a part's local time to a module position: `web/data/music.json` offset + local
time.  `web/data/` carries, for every present, its time and the music order and row the demo read
for it (from one run of re/fullrate.py).  For each present this script takes the row libopenmpt
reports at the player's module time and compares it with the recorded one.  The demo's clock is in
whole milliseconds, so a row that starts between two of them can be read one present late: for
the presents that differ, the script prints how long after the row's start they are.
"""
import bisect
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import itclock                                                     # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.join(ROOT, 'web', 'data')
PARTS = {'order0': ['order0'], 'order1': ['order1', 'inter2'], 'order2': ['order2', 'inter4'],
         'loops': ['inter5', 'inter6'], 'order3': ['order3'], 'order4': ['order4'],
         'order5': ['order5'], 'order6': ['order6']}


def read_json(name):
    with open(os.path.join(WEB, name)) as f:
        return json.load(f)


def main():
    song = itclock.song(sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'AD2.IT'))
    starts = [t * 1000.0 for t, _order, _row in song.tl]
    offsets = read_json('music.json')['offset']
    scenes = read_json('scenes.json')
    presents = {part: [(scenes[k]['start_ms'] + ms, row) for k in keys
                       for ms, row in zip(scenes[k]['ms'], scenes[k]['row'])]
                for part, keys in PARTS.items()}
    for part in ('order7', 'order8'):
        presents[part] = [(m['ms'], m['row']) for m in read_json(part + '/timeline.json')]
    total = bad = 0
    worst = 0.0
    for part, rows in presents.items():
        first, n = rows[0][0], 0
        for ms, row in rows:
            at = offsets[part] + ms - first
            i = bisect.bisect_right(starts, at) - 1
            if song.tl[i][2] != row:
                n += 1
                late = at - starts[i] if song.tl[i - 1][2] == row else float('inf')
                worst = max(worst, late)
        print('%-7s %5d records, %3d on another row' % (part, len(rows), n))
        total += len(rows)
        bad += n
    print('%d of %d differ, at most %.2f ms after the row starts' % (bad, total, worst))
    return 0 if worst <= 1.1 else 1


if __name__ == '__main__':
    sys.exit(main())
