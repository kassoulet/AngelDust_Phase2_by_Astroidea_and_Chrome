#!/usr/bin/env python3
"""itclock.py - the playback position (order, row) of AD2.IT at a given time.

The Windows port animates with the tracker position: `0x4010b3` calls
`_FMUSIC_GetOrder` / `_FMUSIC_GetRow` once per frame, the presentation fade is
`level = 256 - 4*row` (`0x404dc4`), and `[0x876550]` (the order) drives the scene
changes.  The harness has no fmod, so it needs the position the real player would
report.  This module asks **libopenmpt** (the same library the port will use for
music) for it: it walks every (order, row) of the module, records the position in
seconds, and inverts that into `at(ms) -> (order, row)`.

That is a model of the position, not fmod's own player: the row/order mapping comes
from libopenmpt's IT reader, and the timing is libopenmpt's.  Measured for AD2.IT:
32 orders, 279.851 s long (libopenmpt's own duration).

usage: python3 itclock.py [MODULE] [MS...]        # position at those times
"""
import ctypes
import ctypes.util
import os
import sys


class Clock:
    def __init__(self, path):
        lib = ctypes.util.find_library('openmpt') or 'libopenmpt.so.0'
        self.lib = ctypes.CDLL(lib)
        L = self.lib
        L.openmpt_module_create_from_memory.restype = ctypes.c_void_p
        L.openmpt_module_create_from_memory.argtypes = [
            ctypes.c_void_p, ctypes.c_size_t, ctypes.c_void_p,
            ctypes.c_void_p, ctypes.c_void_p]
        L.openmpt_module_destroy.argtypes = [ctypes.c_void_p]
        for f in ('openmpt_module_get_current_order', 'openmpt_module_get_current_row',
                  'openmpt_module_get_num_orders', 'openmpt_module_set_position_order_row'):
            getattr(L, f).argtypes = [ctypes.c_void_p] if f != 'openmpt_module_set_position_order_row' \
                else [ctypes.c_void_p, ctypes.c_int32, ctypes.c_int32]
        L.openmpt_module_get_position_seconds.restype = ctypes.c_double
        L.openmpt_module_get_position_seconds.argtypes = [ctypes.c_void_p]
        L.openmpt_module_get_duration_seconds.restype = ctypes.c_double
        L.openmpt_module_get_duration_seconds.argtypes = [ctypes.c_void_p]
        L.openmpt_module_set_position_seconds.argtypes = [ctypes.c_void_p, ctypes.c_double]
        self.data = open(path, 'rb').read()
        buf = ctypes.create_string_buffer(self.data, len(self.data))
        self.buf = buf
        self.mod = L.openmpt_module_create_from_memory(buf, len(self.data), None, None, None)
        if not self.mod:
            raise RuntimeError('libopenmpt could not load %s' % path)
        self.duration = L.openmpt_module_get_duration_seconds(self.mod)
        self.name = path

    def walk(self):
        """[(seconds, order, row)] over the whole song, in play order."""
        L = self.lib
        out = []
        order = 0
        while order < L.openmpt_module_get_num_orders(self.mod):
            # how many rows this order has: step until the order advances
            row = 0
            while True:
                # libopenmpt returns 0 here even when the seek works, so ignore it and
                # check where the module actually landed
                L.openmpt_module_set_position_order_row(self.mod, order, row)
                t = L.openmpt_module_get_position_seconds(self.mod)
                o = L.openmpt_module_get_current_order(self.mod)
                r = L.openmpt_module_get_current_row(self.mod)
                if o != order:
                    break
                out.append((t, o, r))
                row += 1
                if row > 1024:
                    break
            order += 1
        out.sort()
        # de-duplicate times (pattern repeats give the same second)
        seen = []
        for e in out:
            if not seen or e[0] > seen[-1][0]:
                seen.append(e)
        self.tl = seen
        return seen

    def at(self, ms):
        tl = self.tl
        lo, hi = 0, len(tl) - 1
        while lo < hi:
            mid = (lo + hi + 1) // 2
            if tl[mid][0] * 1000.0 <= ms:
                lo = mid
            else:
                hi = mid - 1
        return tl[lo][1], tl[lo][2]

    def close(self):
        self.lib.openmpt_module_destroy(self.mod)


SONG = None


def song(path):
    global SONG
    if SONG is None:
        SONG = Clock(path)
        SONG.walk()
    return SONG


if __name__ == '__main__':
    path = sys.argv[1] if len(sys.argv) > 1 else os.path.join(
        os.path.dirname(os.path.abspath(__file__)), '..', 'AD2.IT')
    c = song(path)
    print('%s: %d positions, duration %.1f s' % (path, len(c.tl), c.duration))
    print('first', c.tl[0], 'last', c.tl[-1])
    for ms in [float(x) for x in sys.argv[2:]]:
        print('%9.0f ms -> order %d row %d' % (ms, *c.at(ms)))
    if not sys.argv[2:]:
        for ms in (0, 600, 1000, 2000, 5000, 10000, 30000, 60000):
            print('%9.0f ms -> order %d row %d' % (ms, *c.at(ms)))
