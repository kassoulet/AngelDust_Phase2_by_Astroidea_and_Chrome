#!/usr/bin/env python3
"""frame_oracle.py - dump every frame the demo presents, with the state that made it.

usage: python3 frame_oracle.py OUTDIR [NFRAMES]
       SKIP=<n> dumps every n-th present, START=<n> skips the first n presents

The demo's frame routine (0x404d3f) ends with `call 0x409d3f` = present, with the finished
8-bit frame (base+0xfa00, what the crossfade wrote this frame) in EAX.  Hooking that call
gives, per frame:

  ms      the harness clock
  order   module order (0x876550), row (0x87654c)   -- from libopenmpt at that clock
  level   the crossfade level (0x876514)
  t       the frame time 0x8764b0 (float, += 0.2 per frame)
  used    the noise window offset this frame used (0x87646c before 0x401180 adds 0x367)
  mode    the dither amplitude [0x87c119] (1 = half)
  page    md5 of 0x7c2a28, the 320x200 buffer the noise pass reads
  frame   md5 of the presented buffer (the call's first argument)

and writes each presented frame to OUTDIR/f0000.bin etc. plus OUTDIR/frames.json.
"""
import hashlib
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
want = int(sys.argv[2]) if len(sys.argv) > 2 else 60
skip = int(os.environ.get('SKIP', '1'))
start = int(os.environ.get('START', '0'))
os.makedirs(out, exist_ok=True)

E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.mem_write(E.STACK - 0x100, b'\0\0\0\0')
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)

meta = []
seen = [0]
noise = {'used': 0, 'mode': 0}


def on_noise(uc, addr, size, ud):
    if uc.reg_read(UC_X86_REG_EIP) != 0x423fbc:
        return
    noise['used'] = E.rd(0x87646c)
    noise['mode'] = uc.mem_read(0x87c119, 1)[0]


def on_present(uc, addr, size, ud):
    if len(meta) >= want:
        return
    eip = uc.reg_read(UC_X86_REG_EIP)
    if eip != PRESENT:
        return
    seen[0] += 1
    if seen[0] <= start or (seen[0] - 1 - start) % skip:
        return
    src = uc.reg_read(UC_X86_REG_EAX)                # Watcom passes the buffer in EAX
    frame = bytes(uc.mem_read(src, 64000))
    page = bytes(uc.mem_read(0x7c2a28, 64000))
    order, row = E.music_pos()
    rec = {
        'ms': E.CLK['ms'],
        'order': order,
        'row': row,
        'level': E.rd(0x876514),
        't': struct.unpack('<f', uc.mem_read(0x8764b0, 4))[0],
        'scroll': E.rd(0x87646c),
        'used': noise['used'],
        'mode': noise['mode'],
        'page': hashlib.md5(page).hexdigest()[:8],
        'frame': hashlib.md5(frame).hexdigest()[:8],
    }
    name = 'f%04d.bin' % len(meta)
    open(os.path.join(out, name), 'wb').write(frame)
    rec['file'] = name
    meta.append(rec)
    print('%-9s ms %-6s order %-2d row %-2d level %-4d t %-8.2f used 0x%05x mode %d -> %s'
          % (name, rec['ms'], order, row, rec['level'], rec['t'], rec['used'], rec['mode'],
             rec['frame']), flush=True)


E.mu.hook_add(UC_HOOK_CODE, on_present, begin=PRESENT, end=PRESENT)
E.mu.hook_add(UC_HOOK_CODE, on_noise, begin=0x423fbc, end=0x423fbc)
for _ in range(200):
    try:
        E.mu.emu_start(E.R(UC_X86_REG_EIP), 0, count=50_000_000)
    except UcError as ex:
        print('ERR', ex, flush=True)
        break
    if len(meta) >= want or E.R(UC_X86_REG_EIP) == 0:
        break
json.dump(meta, open(os.path.join(out, 'frames.json'), 'w'), indent=1)
print('%d frames' % len(meta))
