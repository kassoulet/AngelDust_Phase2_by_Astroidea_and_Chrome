#!/usr/bin/env python3
"""mkmusicmap.py - where each ported scene begins in AD2.IT, for the player's music.

usage: python3 mkmusicmap.py [OUT]

The demo starts a scene when the tracker reaches a given music order: `0x4010b3` reads
`_FMUSIC_GetOrder` into `[0x876550]` every frame and the order loops compare it with their
target (`x + 1` / `x + 2`).  The harness probes record that same value, so each scene's first
present names the module order it starts on:

    scene     module order   measured at
    order 0   0              the start (the load begins AD2.IT at its first row)
    order 1   1              20,000 ms on the harness clock (present 2105)
    order 2   3              pages = 3  at present 5656  (re/o2probe.py)
    order 3   9              pages = 9  at present 9996  (re/o3probe6/meta.json)
    order 4   11             pages = 11 at present 0 of re/o4run.py
    order 5   13             pages = 13 at present 0 of re/o5stages.py
    order 6   15             pages = 15 at present 0 of re/o6run.py
    order 7   17             pages = 17 at the first pass of re/o7seq.py
    order 8   26             pages = 26 at the first pass of re/o8probe.py

`re/itclock.py` walks the module (libopenmpt) and gives the position of the first row of each
order, the fallback offset.  Orders whose table carries `start_ms` use the harness clock of
the scene's first presented frame instead (recorded by `re/clockrun.py` for orders 1-6, by
`re/o7seq.py`/`re/o8probe.py` for 7 and 8): the scene starts partway into the module order, so
that measured time is the offset the player adds to the scene's own clock.
The peak is measured by rendering the whole module through libopenmpt; the player's gain is
`min(1, 0.9 / peak)`, so the mix never clips.

This is libopenmpt's position, not fmod's: the original player is not run.
"""
import ctypes
import json
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import itclock                                                     # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCENE_ORDER = [                                                    # port mode -> module order
    ('order0', 0), ('order1', 1), ('order2', 3), ('loops', 5), ('order3', 9),
    ('order4', 11), ('order5', 13), ('order6', 15), ('order7', 17), ('order8', 26),
]


def peak_of(path):
    L = itclock.song(path).lib
    L.openmpt_module_read_float_stereo.restype = ctypes.c_size_t
    L.openmpt_module_read_float_stereo.argtypes = [
        ctypes.c_void_p, ctypes.c_int32, ctypes.c_size_t,
        ctypes.POINTER(ctypes.c_float), ctypes.POINTER(ctypes.c_float)]
    c = itclock.song(path)
    L.openmpt_module_set_position_seconds(c.mod, 0.0)          # the walk leaves it at the end
    n = 2048
    left, right = (ctypes.c_float * n)(), (ctypes.c_float * n)()
    peak = 0.0
    while True:
        got = L.openmpt_module_read_float_stereo(c.mod, 48000, n, left, right)
        if not got:
            break
        for i in range(got):
            peak = max(peak, abs(left[i]), abs(right[i]))
    L.openmpt_module_set_position_seconds(c.mod, 0.0)
    return peak


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'web/data/music.json')
    path = os.path.join(ROOT, 'AD2.IT')
    clock = itclock.song(path)
    start = {}
    for t, order, _row in clock.tl:
        start.setdefault(order, t)
    # A scene starts on the first tracker row its table recorded, which can be row 1 or later
    # (the harness's first present is rarely the order's row 0, and row 1 may begin only a few
    # ms after the order does).  Anchor on that row's start: the player's local 0 then maps to
    # the row the demo was showing, and re/musicclock.py checks the rest of the table.
    scenes = {}
    scenes_path = os.path.join(ROOT, 'web/data/scenes.json')
    if os.path.exists(scenes_path):
        with open(scenes_path) as f:
            scenes = json.load(f)
    offsets = {}
    for scene, order in SCENE_ORDER:
        if order not in start:
            raise SystemExit('module order %d never plays' % order)
        t0 = start[order]
        # the 'loops' mode is the pair inter5 + inter6; its first present is inter5's
        tbl = scenes.get(scene) or (scenes.get('inter5') if scene == 'loops' else None)
        if (tbl or {}).get('start_ms'):
            # a run that recorded the harness clock: the first present's own module time is
            # exact (the order start can be a fraction of a row earlier)
            t0 = tbl['start_ms'] / 1000.0
        rows = (tbl or {}).get('row')
        if rows and not (tbl or {}).get('start_ms'):
            for t, o, r in clock.tl:
                if o == order and r == rows[0]:
                    t0 = t
                    break
        # round the millisecond *up*: truncating put the player a fraction of a millisecond
        # before the row and the tracker reported the previous row (re/musicclock.py)
        offsets[scene] = math.ceil(t0 * 10000.0) / 10.0
    # orders 7 and 8 have a continuous measured run: their first present's virtual clock is
    # the exact module time the scene starts on (the order start is 2 ms earlier)
    for scene, path in (('order7', 'order7/timeline.json'), ('order8', 'order8/timeline.json')):
        p = os.path.join(ROOT, 'web/data', path)
        if os.path.exists(p):
            with open(p) as f:
                tl = json.load(f)
            if tl:
                offsets[scene] = math.ceil(tl[0]['ms'] * 10.0) / 10.0
    peak = peak_of(path)
    doc = {
        'module': 'assets/ad2.it',
        'duration': round(clock.duration, 3),
        'peak': round(peak, 4),
        'gain': round(min(1.0, 0.9 / peak), 4),
        'offset': offsets,
        'note': 'module time (ms) at the first row of the order each scene starts on; '
                'libopenmpt, not fmod (re/mkmusicmap.py)',
    }
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, 'w') as f:
        json.dump(doc, f, indent=1)
        f.write('\n')
    print('%s: duration %.3f s, peak %.4f, gain %.4f' % (out, clock.duration, peak, doc['gain']))
    for scene, order in SCENE_ORDER:
        print('  %-7s module order %-2d at %9.1f ms' % (scene, order, offsets[scene]))


if __name__ == '__main__':
    main()
