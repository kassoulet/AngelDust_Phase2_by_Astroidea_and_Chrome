#!/usr/bin/env python3
"""fullrun.py - one continuous pass of the whole demo, every present recorded.

usage: python3 fullrun.py OUTDIR

The scene probes each stopped at one order, and orders 7 and 8 had their own runs with their
own virtual clocks; the demo itself is one function (`0x40488f`..`0x4087fc`) whose loops fall
into each other until the order-8 ending returns.  This run boots the demo once and lets it
run to its own exit, recording for **every** present (`0x409d3f`):

  n      global present index
  ret    the present call's return address (which loop presented: 0x404e78 loop 0, 0x405059
         loop 1, 0x40523c loop 2, 0x40533d loop 3, 0x4054ca loop 4, 0x405938 loop 5,
         0x405ce0 loop 6, 0x406081 order 3, 0x4064cb order 4, 0x4068c0 order 5, 0x406c3f
         order 6, then order 7's and order 8's present sites)
  row, pages, cur   [0x87654c], [0x876550], [0x8764cc]
  win    [0x87646c] at the present (the noise window *after* the pass's dither)
  used   the noise window the last 0x423fbc pass read (before the pass advanced it)
  t      float32 bits at [0x8764b0]
  level  [0x876514]
  flag   [0x87650c]
  ms     the harness clock (E.CLK['ms'])

Every 25th present (and the first 4 of every new present-site block) the presented buffer
(EAX at the call) is dumped to OUTDIR/pNNNNN.bin.  meta.json is rewritten every 200 presents,
so a partial run can already be inspected while it continues.

The run ends when the demo calls ExitProcess (emu_stop) or runs out of chunks.
"""
import hashlib
import json
import os
import struct
import sys

os.environ.setdefault('EMULOG', '0')
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import emu as E                                       # noqa: E402
from unicorn import UcError, UC_HOOK_CODE              # noqa: E402
from unicorn.x86_const import UC_X86_REG_EIP, UC_X86_REG_EAX, UC_X86_REG_ESP  # noqa: E402

PRESENT = 0x409d3f
NOISE = 0x423fbc
CHUNK = 50_000_000
MAXCH = int(os.environ.get('MAXCH', '4000'))
SAMPLE = int(os.environ.get('SAMPLE', '25'))
DUMP = os.environ.get('DUMP', '1') != '0'

out = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/tmp/claude/ad2/fullrun')
os.makedirs(out, exist_ok=True)

E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.mem_write(E.STACK - 0x100, b'\0\0\0\0')
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)

meta = []
noise = {'used': 0}
block = {'ret': None, 'k': 0}
last_ms = [0.0]


def f32(a):
    return struct.unpack('<f', bytes(E.mu.mem_read(a, 4)))[0]


def save_meta():
    tmp = os.path.join(out, 'meta.json.tmp')
    with open(tmp, 'w') as f:
        json.dump(meta, f)
    os.replace(tmp, os.path.join(out, 'meta.json'))


def on_noise(uc, addr, size, ud):
    if uc.reg_read(UC_X86_REG_EIP) != NOISE:
        return
    noise['used'] = E.rd(0x87646c)


def on_present(uc, addr, size, ud):
    if uc.reg_read(UC_X86_REG_EIP) != PRESENT:
        return
    n = len(meta)
    esp = uc.reg_read(UC_X86_REG_ESP)
    ret = int.from_bytes(uc.mem_read(esp, 4), 'little')
    if ret != block['ret']:
        block['ret'] = ret
        block['k'] = 0
    k = block['k']
    block['k'] += 1
    src = uc.reg_read(UC_X86_REG_EAX)
    rec = {
        'n': n, 'ret': hex(ret), 'row': E.rd(0x87654c), 'pages': E.rd(0x876550),
        'cur': E.rd(0x8764cc), 'win': E.rd(0x87646c), 'used': noise['used'],
        't': f32(0x8764b0), 'level': E.rd(0x876514), 'flag': E.rd(0x87650c),
        'ms': round(E.CLK['ms'], 2),
    }
    if DUMP and (n % SAMPLE == 0 or k < 4):
        try:
            frame = bytes(uc.mem_read(src, 64000))
        except Exception as ex:                        # an unmapped presented pointer
            rec['dump'] = 'error ' + str(ex)
        else:
            name = 'p%05d.bin' % n
            with open(os.path.join(out, name), 'wb') as f:
                f.write(frame)
            rec['file'] = name
            rec['md5'] = hashlib.md5(frame).hexdigest()[:8]
    meta.append(rec)
    last_ms[0] = E.CLK['ms']
    if n % 100 == 0:
        print('present %d  ms %.0f  ret %s  order %d row %d' % (
            n, E.CLK['ms'], hex(ret), rec['pages'], rec['row']), flush=True)
    if n % 200 == 0:
        save_meta()


E.mu.hook_add(UC_HOOK_CODE, on_present, begin=PRESENT, end=PRESENT)
E.mu.hook_add(UC_HOOK_CODE, on_noise, begin=NOISE, end=NOISE)
stopped = 'out of chunks'
for ch in range(MAXCH):
    try:
        E.mu.emu_start(E.R(UC_X86_REG_EIP), 0, count=CHUNK)
    except UcError as ex:
        stopped = 'uc error: %s' % ex
        print('stopped at present %d: %s' % (len(meta), ex), flush=True)
        break
    if E.R(UC_X86_REG_EIP) == 0 or len(meta) >= 40000:
        stopped = 'exit'
        break
    if ch % 20 == 0:
        print('chunk %d: %d presents, %.1f ms, ret %s' % (
            ch, len(meta), E.CLK['ms'], hex(block['ret'] or 0)), flush=True)
        save_meta()
save_meta()
json.dump({'presents': len(meta), 'stopped': stopped, 'ms': last_ms[0]},
          open(os.path.join(out, 'done.json'), 'w'))
print('done: %d presents, %.1f ms, stopped %s' % (len(meta), last_ms[0], stopped),
      flush=True)
