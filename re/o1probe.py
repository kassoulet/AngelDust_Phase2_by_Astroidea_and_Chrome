#!/usr/bin/env python3
"""o1probe.py - dump every stage of the order-1 (and order-2) frame loop, plus the tables.

usage: python3 o1probe.py OUTDIR [NFIRST] [NLAST]

The order-1 loop is 0x404efe..0x4050b0:

    404f78  [0x41a0c2] = trunc(sin(t/10)*350 + 650)
    404f9a  [0x41a0c0] = trunc(750 - |sin(t/20)*300|)
    404fdb  0x41a0e0([0x8764f4] + 0x1f400)      scroll copy + rotozoomed band (scratch)
    404ff7  0x4027e6(sin(t)*3000)               flat row table 0x5177b8
    405012  0x41b4a0(base + 0xfa00, scratch)    polar warp -> tunnel buffer
    40501a  0x401180(0x7c2a28, dither)          noise pass, page 10
    405047  0x418abf(tunnel, dither, base, level)
    405054  present base

For the first nfirst..nlast order-1 presents the probe dumps, after each stage, the buffer the
next stage reads, plus the globals that drove it - the ground truth a JS port is diffed against
(web/tools/test-scene1.mjs).  It also dumps the generated tables once: 0x5178b8 (the 320x200x3
polar map), 0x5177b8 (256 bytes), 0x5466b8 (256x256 dwords), 0x842928 / 0x863a28 (1024 dwords
each), 0x843a28 (65536 words), and archive block 4 (the source of the word table).

Output: static tables once, then per present <n>/ with stage buffers and state.json.
"""
import json
import os
import struct
import sys

os.environ.setdefault('EMULOG', '0')
import emu as E                                       # noqa: E402
from unicorn import UcError, UC_HOOK_CODE              # noqa: E402
from unicorn.x86_const import UC_X86_REG_EIP, UC_X86_REG_EAX, UC_X86_REG_ESP  # noqa: E402

PRESENT = 0x409d3f
out = sys.argv[1]
first = int(sys.argv[2]) if len(sys.argv) > 2 else 2151
last = int(sys.argv[3]) if len(sys.argv) > 3 else 2160
os.makedirs(out, exist_ok=True)

E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.mem_write(E.STACK - 0x100, b'\0\0\0\0')
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)


def mem(a, n):
    return bytes(E.mu.mem_read(a, n))


def u32(a):
    return struct.unpack('<I', mem(a, 4))[0]


def u16(a):
    return struct.unpack('<H', mem(a, 2))[0]


def f32(a):
    return struct.unpack('<f', mem(a, 4))[0]


presents = [0]
stage = {'n': 0}          # the present being traced
dirs = {}


def pdir(n):
    d = dirs.get(n)
    if d is None:
        d = dirs[n] = os.path.join(out, 'p%05d' % n)
        os.makedirs(d, exist_ok=True)
    return d


def save(n, name, data):
    open(os.path.join(pdir(n), name), 'wb').write(data)


statics = []


def dump_statics():
    if statics:
        return
    statics.append(1)
    print('pointers: ec=%08x e4=%08x f0=%08x f4=%08x e8=%08x d8=%08x dc=%08x e0=%08x'
          % (u32(0x8764ec), u32(0x8764e4), u32(0x8764f0), u32(0x8764f4),
             u32(0x8764e8), u32(0x8764d8), u32(0x8764dc), u32(0x8764e0)), flush=True)
    s = os.path.join(out, 'static')
    os.makedirs(s, exist_ok=True)
    for name, addr, n in (('polar_map.bin', 0x5178b8, 3 * 64000),
                          ('rowtable.bin', 0x5177b8, 256),
                          ('warptab.bin', 0x5466b8, 0x40000),
                          ('tab842928.bin', 0x842928, 0x1000),
                          ('tab863a28.bin', 0x863a28, 0x1000),
                          ('tab843a28.bin', 0x843a28, 0x20000)):
        open(os.path.join(s, name), 'wb').write(mem(addr, n))
    # the archive block the word table is built from
    open(os.path.join(s, 'block4.bin'), 'wb').write(mem(0x843a28, 0x10000))


def state(n):
    return {
        'n': n,
        'ms': E.CLK['ms'],
        'order_row': E.music_pos(),
        'level': u32(0x876514),
        't': f32(0x8764b0),
        'scrollv': f32(0x86510c),
        'used': u32(0x87646c),
        'mode': mem(0x87c119, 1)[0],
        'c0': u16(0x41a0c0),
        'c2': u16(0x41a0c2),
        'scan': (u32(0x41a078) & 0xffffffff, u32(0x41a07c), u16(0x41a080), u16(0x41a084)),
        'ptr': {'ec': u32(0x8764ec), 'e4': u32(0x8764e4), 'f0': u32(0x8764f0),
                'f4': u32(0x8764f4)},
    }


def on_code(uc, addr, size, ud):
    eip = uc.reg_read(UC_X86_REG_EIP)
    n = presents[0]
    if eip == PRESENT:
        if 0 <= n <= last:
            if n >= first:
                save(n, 'present.bin', mem(uc.reg_read(UC_X86_REG_EAX), 64000))
                json.dump(state(n), open(os.path.join(pdir(n), 'state.json'), 'w'), indent=1)
                print('present %d ms %d order %d row %d level %d' % (
                    n, E.CLK['ms'], E.music_pos()[0], E.music_pos()[1],
                    u32(0x876514)), flush=True)
        presents[0] += 1
        return
    if not (first <= n <= last):
        return
    if eip == 0x404fdb:
        dump_statics()
        f4 = u32(0x8764f4)
        save(n, 'scratch_in.bin', mem(f4 + 0x1f400, 64000))
    elif eip == 0x404fe0:
        save(n, 'scratch.bin', mem(u32(0x8764f4) + 0x1f400, 64000))
    elif eip == 0x404ffc:
        save(n, 'rowtab.bin', mem(0x5177b8, 256))
    elif eip == 0x405017:
        save(n, 'tunnel.bin', mem(u32(0x8764f0) + 0xfa00, 64000))
    elif eip == 0x40502a:
        save(n, 'dither.bin', mem(u32(0x8764e4), 64000))


for a in (PRESENT, 0x404fdb, 0x404fe0, 0x404ffc, 0x405017, 0x40502a):
    E.mu.hook_add(UC_HOOK_CODE, on_code, begin=a, end=a)
for _ in range(400):
    try:
        E.mu.emu_start(E.R(UC_X86_REG_EIP), 0, count=50_000_000)
    except UcError as ex:
        print('ERR', ex, flush=True)
        break
    if presents[0] > last or E.R(UC_X86_REG_EIP) == 0:
        break
json.dump({'first': first, 'last': last, 'presents': presents[0]},
          open(os.path.join(out, 'probe.json'), 'w'), indent=1)
print('presents %d, dumps %d' % (presents[0], len(dirs)))
