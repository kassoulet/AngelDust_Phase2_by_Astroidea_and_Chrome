#!/usr/bin/env python3
"""musicclock.py - does the player's music position agree with the harness clock?

usage: python3 musicclock.py [AD2.IT]

The player maps a mode's local time to a module position (`web/data/music.json` offset +
the mode's own clock).  That is a claim about the whole demo, so this checks it against the
tracker rows the harness measured: the port tables in `web/data/` carry, for every present,
the (order, row) libopenmpt reported when the demo was captured.  For each present this script
asks libopenmpt for the position at the player's module time and compares the row with the
table's.

Sources:
  * order 0: `web/data/order0/itpos.json` was itself written from libopenmpt at the harness
    clock (0..20.7 s), so every row must match by construction.
  * orders 1-6: `web/data/scenes.json`, one row per present; local time is the measured
    harness clock of that present (`ms` minus the table's first `ms`), so module time is
    `offset + local` and the comparison uses a 1 us guard: the two times are the same measured
    value, and only a table whose clock was reconstructed needs the 0.2 ms guard below.
  * orders 7-8: `web/data/order7/timeline.json` and `order8/timeline.json`, whose `ms` is the
    virtual clock of the continuous runs (absolute module time already).

A row mismatch means the offset (or the local clock) is off by part of a row; the report
prints the count, the largest row distance and the worst case, so a drift shows up as numbers.
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import itclock                                                     # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.join(ROOT, 'web', 'data')


def read_json(path):
    with open(path) as f:
        return json.load(f)


def module_ms(at, ms):
    """the (order, row) libopenmpt reports at a module time, and the time of that row"""
    tl = at.tl
    lo, hi = 0, len(tl) - 1
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if tl[mid][0] * 1000.0 <= ms:
            lo = mid
        else:
            hi = mid - 1
    t, order, row = tl[lo]
    return order, row, t


def report(name, got, want, extra='', note=''):
    bad = [(g, w) for g, w in zip(got, want) if g != w]
    dist = max((abs(g - w) for g, w in bad), default=0)
    print('%-8s %5d presents, %5d differing, max row distance %d%s'
          % (name, len(want), len(bad), dist, extra))
    if bad:
        print('         first: got row %d, want %d' % bad[0])
    if note:
        print('         ' + note)
    return len(bad)


def synthetic(ms):
    """True when the table's clock is just present * 9.5 ms (not measured)"""
    if not ms:
        return True
    return all(abs(v - i * 9.5) < 0.01 for i, v in enumerate(ms))


def main():
    module = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'AD2.IT')
    at = itclock.song(module)
    music = read_json(os.path.join(WEB, 'music.json'))
    offsets = music['offset']
    scenes = read_json(os.path.join(WEB, 'scenes.json'))
    bad = 0

    # order 0
    itpos = read_json(os.path.join(WEB, 'order0', 'itpos.json'))
    rows = [r for _ms, r in itpos['rows']]
    got = [module_ms(at, ms + 0.2)[1] for ms, _r in itpos['rows']]
    bad += report('order 0', got, rows)

    # orders 1-6.  The tunnel (order1 + inter2) and blur/zoom (order2 + inter4) passages are
    # two music orders each: the player's combined table moves the second loop's measured
    # clock onto the first loop's clock (its start_ms delta), so the same sum is checked here.
    for key, partner in (('order1', 'inter2'), ('order2', 'inter4'),
                         ('loops', 'inter6'),
                         ('order3', None), ('order4', None), ('order5', None), ('order6', None)):
        t = scenes.get(key) or (scenes.get('inter5') if key == 'loops' else None)
        if not t:
            continue
        rows = list(t['row'])
        ms = list(t['ms']) if t.get('ms') else None
        u = scenes.get(partner) if partner else None
        if u:
            off2 = u['start_ms'] - t['start_ms']
            rows += u['row']
            ms = ms + [m + off2 for m in u['ms']]
        off = offsets[key]
        local = ms if ms else [i * 9.5 for i in range(len(rows))]
        got, orders = [], []
        for lm in local:
            o, r, _t = module_ms(at, off + lm + 0.001)
            got.append(r)
            orders.append(o)
        # the module order must stay the one the scene starts on until the demo leaves it
        extra = ' (module orders %d..%d)' % (min(orders), max(orders))
        note = ''
        if synthetic(ms):
            note = ('the scene table has no measured clock: its ms is present * 9.5, so these '
                    'rows are not the harness\'s; the music starts on the right row but the '
                    'synthetic clock drifts from the tracker')
        elif got and rows and got[0] != rows[0]:
            note = 'the music starts on row %d, the table on %d' % (got[0], rows[0])
        bad += report(key + ('+' + partner if u else ''), got, [min(r, 255) for r in rows],
                      extra, note)

    # orders 7 and 8: their timeline's `ms` is the virtual clock of a continuous run whose
    # first present is the offset; the player's local clock is ms - ms[0]
    for key, path in (('order7', 'order7/timeline.json'), ('order8', 'order8/timeline.json')):
        tl = read_json(os.path.join(WEB, path))
        if not tl:
            continue
        off = offsets[key]
        got = [module_ms(at, off + (m['ms'] - tl[0]['ms']) + 0.2)[1] for m in tl]
        want = [m['row'] for m in tl]
        bad += report(key, got, want, note='(the ms is the continuous run\'s virtual clock)')
        order_got = [module_ms(at, off + (m['ms'] - tl[0]['ms']) + 0.2)[0] for m in tl]
        order_want = [m['pages'] for m in tl]
        bad += report(key + ' ord', order_got, order_want)

    print('differing positions: %d' % bad)
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())
