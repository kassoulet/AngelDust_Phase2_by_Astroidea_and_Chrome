#!/usr/bin/env python3
"""fullrate.py - the whole demo in one run at the shown frame rate, every present recorded.

usage: python3 fullrate.py OUTDIR            (about 20 minutes; MAXPRES=n stops early)

Like fullrun.py (boot, then the demo's own chain of loops to its end, nothing seeded or
scripted), but with the frame clock of the player instead of the emulator's own:

  * The Windows port ends each present with 0x409095, a spin on timeGetTime until
    last + [0x415f88] ms, then a 32bpp copy to the window.  Here its first bytes are replaced by
    `call timeGetTime; ret`, and that one call moves the virtual clock by the whole frame:
        [0x415f88] = 16   one refresh of VGA mode 13h, 1000 / 70.0863 ms: 25.175 MHz pixel
                          clock / (800 x 449) clocks per frame, the DOS build's limit
                          (retrace wait 0x26227 in ad2.dat)
        [0x415f88] = 64   (orders 4 and 5) 33.5 ms: the two presents per 64 + 3 ms of
        [0x415f88] = 32   (order 6) 17.5 ms        fullrun.py, evenly spaced
  * Everything else is the demo's: the 16 ms timer that moves t, the tracker row (libopenmpt at
    the virtual clock, itclock.py), the loops and what they carry from one to the next.

OUTDIR/presents.json, one record per present:
  ret (the present call's return address), row, pages, cur, used (the noise window of the last
  dither), t (float32 bits), level [0x876514], ms, scroll [0x4257ba], c124, md5 of the 64,000
  presented bytes, pal (md5 of the display palette 0x864a68)
OUTDIR/passes.json, one record per loop pass (taken after its `call 0x4010b3`; order 7 has
passes that present nothing or twice): head, row, pages, cur, t, ms, first (index of its first
present), presents.
OUTDIR/pNNNNN.bin: the picture of every SAMPLE-th (25) present and of the first 4 of a loop.
OUTDIR/state-HEAD.bin: 0x415000..0x895000 and the demo's heap, at each loop's first pass.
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

REFRESH = 1000 * 800 * 449 / 25_175_000                # 14.268 ms
FRAME_MS = {16: REFRESH, 64: 33.5, 32: 17.5}
PRESENT, NOISE, WAIT, PERIOD = 0x409d3f, 0x423fbc, 0x409095, 0x415f88
END = 0x4087fc                          # the ret after order 8's last loop
HEADS = [0x404dac, 0x404efe, 0x4050cf, 0x4052b2, 0x4053ad, 0x405577, 0x40599c, 0x405d36,
         0x406123, 0x406536, 0x406996, 0x406d23, 0x4072f7, 0x4075cd, 0x407728, 0x407865,
         0x407a3c, 0x40803e, 0x4085de, 0x40866a, 0x408743]     # the calls of 0x4010b3
MAXPRES = int(os.environ.get('MAXPRES', '100000'))
SAMPLE = int(os.environ.get('SAMPLE', '25'))

out = sys.argv[1]
os.makedirs(out, exist_ok=True)
E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.mem_write(E.STACK - 0x100, b'\0\0\0\0')
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)
E.mu.mem_write(WAIT, b'\xff\x15' + struct.pack('<I', 0x414294) + b'\xc3')

presents, passes = [], []
noise = {'used': 0}
block = {'ret': None, 'k': 0}
seen = set()


def save():
    for name, data in (('presents', presents), ('passes', passes)):
        tmp = os.path.join(out, name + '.tmp')
        with open(tmp, 'w') as f:
            json.dump(data, f)
        os.replace(tmp, os.path.join(out, name + '.json'))


def on_noise(uc, addr, size, ud):
    noise['used'] = E.rd(0x87646c)


def on_wait(uc, addr, size, ud):
    E.CLK['step'] = FRAME_MS[E.rd(PERIOD)]


def on_waited(uc, addr, size, ud):
    E.CLK['step'] = 0                      # the message pump also reads the clock (0x409955)


def on_pass(uc, addr, size, ud):
    head = addr - 5
    if head not in seen:
        seen.add(head)
        with open(os.path.join(out, 'state-%x.bin' % head), 'wb') as f:
            f.write(bytes(uc.mem_read(0x415000, 0x480000)))
            f.write(bytes(uc.mem_read(E.HEAP, E.heap[0] - E.HEAP)))
        print('loop %#x from present %d, %.1f ms, order %d row %d' % (
            head, len(presents), E.CLK['ms'], E.rd(0x876550), E.rd(0x87654c)), flush=True)
    passes.append({'head': hex(head), 'row': E.rd(0x87654c), 'pages': E.rd(0x876550),
                   'cur': E.rd(0x8764cc), 't': E.rd(0x8764b0), 'ms': E.CLK['ms'],
                   'first': len(presents), 'presents': 0})


def on_present(uc, addr, size, ud):
    n = len(presents)
    ret = E.rd(uc.reg_read(UC_X86_REG_ESP))
    if ret != block['ret']:
        block['ret'], block['k'] = ret, 0
    frame = bytes(uc.mem_read(uc.reg_read(UC_X86_REG_EAX), 64000))
    pal = bytes(uc.mem_read(0x864a68, 768))
    rec = {'ret': hex(ret), 'row': E.rd(0x87654c), 'pages': E.rd(0x876550),
           'cur': E.rd(0x8764cc), 'used': noise['used'], 't': E.rd(0x8764b0),
           'level': E.rd(0x876514), 'ms': E.CLK['ms'], 'scroll': E.rd(0x4257ba),
           'c124': uc.mem_read(0x87c124, 1)[0],
           'md5': hashlib.md5(frame).hexdigest(), 'pal': hashlib.md5(pal).hexdigest()}
    if n % SAMPLE == 0 or block['k'] < 4:
        with open(os.path.join(out, 'p%05d.bin' % n), 'wb') as f:
            f.write(frame + pal)
    block['k'] += 1
    presents.append(rec)
    passes[-1]['presents'] += 1
    if n % 200 == 0:
        print('present %d  %.0f ms  %s  order %d row %d' % (
            n, rec['ms'], rec['ret'], rec['pages'], rec['row']), flush=True)
    if n % 2000 == 0:
        save()
    if n + 1 >= MAXPRES:
        uc.emu_stop()


E.mu.hook_add(UC_HOOK_CODE, on_present, begin=PRESENT, end=PRESENT)
E.mu.hook_add(UC_HOOK_CODE, on_noise, begin=NOISE, end=NOISE)
E.mu.hook_add(UC_HOOK_CODE, on_wait, begin=WAIT, end=WAIT)
E.mu.hook_add(UC_HOOK_CODE, on_waited, begin=WAIT + 6, end=WAIT + 6)
for h in HEADS:
    E.mu.hook_add(UC_HOOK_CODE, on_pass, begin=h + 5, end=h + 5)

# No instruction count here: Unicorn hooks every instruction when one is given.
E.mu.hook_add(UC_HOOK_CODE, lambda uc, addr, size, ud: uc.emu_stop(), begin=END, end=END)
stopped = 'at the end of the last loop'
try:
    E.mu.emu_start(E.R(UC_X86_REG_EIP), 0)
except UcError as ex:
    stopped = 'uc error: %s' % ex
if len(presents) >= MAXPRES:
    stopped = 'at MAXPRES'
save()
json.dump({'presents': len(presents), 'stopped': stopped, 'ms': E.CLK['ms'],
           'refresh_ms': REFRESH, 'frame_ms': FRAME_MS}, open(os.path.join(out, 'done.json'), 'w'))
print('done: %d presents, %.1f ms, %s' % (len(presents), E.CLK['ms'], stopped), flush=True)
