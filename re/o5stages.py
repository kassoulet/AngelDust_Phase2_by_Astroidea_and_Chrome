#!/usr/bin/env python3
"""o5stages.py - dump order 5's stage buffers from the demo's own timeline.

usage: python3 o5stages.py OUTDIR [NPRESENTS]

The order-5 loop is 0x406536..0x4068ed; it starts after order 4 at about present 10,700 of the
timeline, which is roughly 20 minutes of harness time.  This probe runs that timeline once and
writes, for the first NPRESENTS presents of the loop (default 3), the buffers every stage leaves
behind:

  0x40686e  after the six blits      k/blit.bin     [0x8764ec] 64,000 bytes
  0x406888  after 0x4252d0 warp      k/warp.bin     [0x8764e4] 64,000 bytes
  0x406895  after 0x4040e8 morph     k/morph.bin    [0x8764e4] 64,000 bytes
  0x4068a8  after 0x42580d shade     k/shade.bin    [0x8764e4] 64,000 bytes
  0x4068b3  after 0x4257be plate     k/plate.bin    [0x8764e4] 64,000 bytes
  0x409d3f  at the present call     k/frame.bin    [0x8764e4] 64,000 bytes

and, once (present 0 only),

  map.bin       the buffer [0x8764e8] points at, 128,000 bytes, the warp's displacement field
  platesrc.bin  [0x876564] 20,000 bytes, the plate 0x4257be adds
  zoompage.bin  the buffer [0x8764f4] points at, 64,000 bytes, the page the setup copies
  field.bin     [0x42ad60] 0x1a5e0 bytes, the metaball's float grid after 0x4040e8
  inside.bin    [0x445340] 0x6978 bytes, its inside flags after 0x4040e8
  meta.json     per present: row, glow, t, pages, cur, win, [0x87c124], [0x865074],
                [0x865080], [0x8650ac], the projection integers 0x8650d8/0x8650a4/0x8650dc,
                [0x86509c], and the plate scroll [0x4257ba]

and, at the first loop entry 0x406536 (right after the setup copy),

  setup_blitsrc.bin   0x7f2a28 65,536 bytes, the six blits' source (0x419a75 reads past 64,000)
  setup_zoompage.bin  the buffer [0x8764f4] points at, 64,000 bytes, just before the loop
"""
import json
import os
import sys

os.environ.setdefault('EMULOG', '0')
sys.path.insert(0, '/mnt/data/SynologyDrive/code/current/demoports/dilemma_angeldust2/re')
import emu as E
from unicorn import UcError
from unicorn import UC_HOOK_CODE
from unicorn.x86_const import UC_X86_REG_EIP, UC_X86_REG_ESP

FRAME = 0xfa00
MAP = 0x1f400
PRESENT = 0x409d3f
RET5 = 0x4068c0
BLITSRC = 0x7f2a28                       # 0x4064e3 copies the zoom page here; the six blits read it
BLITSRC_LEN = 0x10000                    # 0x419a75 samples past the 64,000-byte copy
CHUNK = 50_000_000
MAXCH = int(os.environ.get('MAXCH', '2000'))

out = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/tmp/claude/ad2/o5stages')
npres = int(sys.argv[2]) if len(sys.argv) > 2 else 3
os.makedirs(out, exist_ok=True)

E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.mem_write(E.STACK - 0x100, b'\0\0\0\0')
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)

# every base below is a global that holds a pointer (0x4043be allocates the four buffers); the
# stage hooks dump the buffer it points at, not the pointer itself.
STAGES = [
    (0x40686e, 'blit', 0x8764ec, FRAME),
    (0x406888, 'warp', 0x8764e4, FRAME),
    (0x406895, 'morph', 0x8764e4, FRAME),
    (0x4068a8, 'shade', 0x8764e4, FRAME),
    (0x4068b3, 'plate', 0x8764e4, FRAME),
]

meta = []
k = [0]                                   # index of the order-5 present being drawn
setup = [False]                           # the setup buffers are dumped once, at the first pass


def rd(a):
    return int.from_bytes(bytes(E.mu.mem_read(a, 4)), 'little')


def save_meta():
    tmp = os.path.join(out, 'meta.json.tmp')
    json.dump(meta, open(tmp, 'w'))
    os.replace(tmp, os.path.join(out, 'meta.json'))


def ptr(a):
    return int.from_bytes(bytes(E.mu.mem_read(a, 4)), 'little')


def on_stage(uc, addr, size, ud):
    name, base, length = ud
    if k[0] > npres:
        return
    d = os.path.join(out, str(k[0]))
    os.makedirs(d, exist_ok=True)
    buf = int.from_bytes(bytes(uc.mem_read(base, 4)), 'little')
    open(os.path.join(d, name + '.bin'), 'wb').write(bytes(uc.mem_read(buf, length)))
    if name == 'morph' and k[0] < npres:
        open(os.path.join(d, 'field.bin'), 'wb').write(bytes(uc.mem_read(0x42ad60, 0x1a5e0)))
        open(os.path.join(d, 'inside.bin'), 'wb').write(bytes(uc.mem_read(0x445340, 0x6978)))


def on_setup(uc, addr, size, ud):
    if setup[0]:
        return
    setup[0] = True
    open(os.path.join(out, 'setup_blitsrc.bin'), 'wb').write(bytes(uc.mem_read(BLITSRC, BLITSRC_LEN)))
    open(os.path.join(out, 'setup_zoompage.bin'), 'wb').write(bytes(uc.mem_read(ptr(0x8764f4), FRAME)))


def on_present(uc, addr, size, ud):
    esp = uc.reg_read(UC_X86_REG_ESP)
    ret = int.from_bytes(uc.mem_read(esp, 4), 'little')
    if ret != RET5:
        return
    d = os.path.join(out, str(k[0]))
    os.makedirs(d, exist_ok=True)
    meta.append({'k': k[0], 'row': rd(0x87654c), 'pages': rd(0x876550), 'cur': rd(0x8764cc),
                 'glow': rd(0x876514), 't': rd(0x8764b0), 'win': rd(0x87646c),
                 'c124': E.mu.mem_read(0x87c124, 1)[0],
                 'g74': rd(0x865074), 'g80': rd(0x865080), 'ac': rd(0x8650ac),
                 'd8': rd(0x8650d8), 'a4': rd(0x8650a4), 'dc': rd(0x8650dc),
                 'frameptr': rd(0x86509c), 'scroll': rd(0x4257ba)})
    open(os.path.join(d, 'frame.bin'), 'wb').write(bytes(E.mu.mem_read(ptr(0x8764e4), FRAME)))
    if k[0] == 0:
        open(os.path.join(out, 'map.bin'), 'wb').write(bytes(E.mu.mem_read(ptr(0x8764e8), MAP)))
        open(os.path.join(out, 'platesrc.bin'), 'wb').write(bytes(E.mu.mem_read(0x876564, 20000)))
        open(os.path.join(out, 'zoompage.bin'), 'wb').write(bytes(E.mu.mem_read(ptr(0x8764f4), FRAME)))
        save_meta()
    print('order-5 present %d: row %d glow %d t %d, scroll %d'
          % (k[0], rd(0x87654c), rd(0x876514), rd(0x8764b0), rd(0x4257ba)), flush=True)
    k[0] += 1
    if k[0] > npres:
        save_meta()


for addr, name, base, length in STAGES:
    E.mu.hook_add(UC_HOOK_CODE, on_stage, begin=addr, end=addr, user_data=(name, base, length))
E.mu.hook_add(UC_HOOK_CODE, on_present, begin=PRESENT, end=PRESENT)
E.mu.hook_add(UC_HOOK_CODE, on_setup, begin=0x406536, end=0x406536)

for ch in range(MAXCH):
    if k[0] > npres:
        break
    try:
        E.mu.emu_start(E.R(UC_X86_REG_EIP), 0, count=CHUNK)
    except UcError as ex:
        print('stopped with %d presents: %s' % (k[0], ex), flush=True)
        break
    if ch % 20 == 0:
        print('chunk %d: %d order-5 presents, t %.1f ms' % (ch, k[0], E.CLK['ms']), flush=True)
        save_meta()
    if E.R(UC_X86_REG_EIP) == 0:
        break
save_meta()
print('done, %d order-5 presents' % k[0], flush=True)
