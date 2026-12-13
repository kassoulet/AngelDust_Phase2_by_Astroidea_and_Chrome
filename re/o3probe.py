#!/usr/bin/env python3
"""o3probe.py - dump frames of the sprite/mosaic order (its present is at 0x40607c).

usage: python3 o3probe.py OUTDIR [DUMPN]

The order's loop returns to 0x406081 after `call 0x409d3f` at 0x40607c, which is how this probe
tells its presents apart from the earlier orders'.  For the first DUMPN of them it writes

  OUTDIR/pNNNNN/frame.bin   the presented frame, [0x8764f0] (64,000 bytes)
  OUTDIR/pNNNNN/sprite.bin  the 80x50 sprite buffer 0x41a500, as the 13 tiling adds saw it
  OUTDIR/pNNNNN/pretile.bin the frame [0x8764f0] as 0x41a4b6 saw it, i.e. before the tiling
  OUTDIR/pNNNNN/page.bin    the page the order dithers from, [0x865114]
  OUTDIR/pNNNNN/mosaic.bin  [0x865110], the warp's *source* (see 0x41996c)
  OUTDIR/pNNNNN/overlay.bin the 9600-byte text plate at 0x6efa28 (added at 0x40606f)
  OUTDIR/pNNNNN/prebright.bin the frame after the 13 adds, before the brightness pass (0x405fef)

plus OUTDIR/tab1.bin (512,000 B, the 640x400 word map at 0x5885f8) and OUTDIR/tab2.bin
(131,072 B, the 65,536-word table at 0x6055f8), written once at the first dumped present, and
meta.json with {n, ret, row, flag, level, pages, cur, win, t, dh, dl, d2, arg, src, dst} per
present of the whole run:
  win = [0x87646c] noise window, t = the float at 0x8764b0, dh = byte 0x419a12, dl = 0x419a13,
  d2 = 0x419a14 (the warp's scroll bytes), arg = [0x419960, 0x419964, 0x419968] (the three
  arguments 0x405e67 pushes), src/dst = [0x865110] and [0x865114] (the warp's buffers).

The order sits far past present 6000, so the run takes tens of minutes (the harness replays one
instruction at a time); it stops as soon as DUMPN presents of that loop have been dumped.
"""
import json, os, sys
os.environ.setdefault('EMULOG', '0')
sys.path.insert(0, '/mnt/data/SynologyDrive/code/current/demoports/dilemma_angeldust2/re')
import emu as E
from unicorn import UcError, UC_HOOK_CODE
from unicorn.x86_const import UC_X86_REG_EIP, UC_X86_REG_EAX, UC_X86_REG_ESP

PRESENT = 0x409d3f
LOOP3_RET = 0x406081
MAX_PRESENTS = int(os.environ.get('MAXP', '40000'))
out = sys.argv[1]
dumpn = int(sys.argv[2]) if len(sys.argv) > 2 else 20
os.makedirs(out, exist_ok=True)

E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.mem_write(E.STACK - 0x100, b'\0\0\0\0')
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)

meta = []
dumped = [0]
BUILD = 0x41a4b6          # 0x41a4b6(frame) fills the 80x50 sprite from the frame
GLOW = 0x405fef           # the brightness decision, right after the 13 tiling adds
pending = {'pretile': None, 'prebright': None}
tables = [False]


def rd(a):
    return int.from_bytes(E.mu.mem_read(a, 4), 'little')


def rb(a):
    return int.from_bytes(E.mu.mem_read(a, 1), 'little')


def on_build(uc, addr, size, ud):
    if uc.reg_read(UC_X86_REG_EIP) != BUILD:
        return
    esp = uc.reg_read(UC_X86_REG_ESP)
    src = int.from_bytes(uc.mem_read(esp + 4, 4), 'little')
    pending['pretile'] = bytes(uc.mem_read(src, 64000))


def on_glow(uc, addr, size, ud):
    if uc.reg_read(UC_X86_REG_EIP) != GLOW:
        return
    pending['prebright'] = bytes(uc.mem_read(rd(0x8764f0), 64000))


def on_present(uc, addr, size, ud):
    if uc.reg_read(UC_X86_REG_EIP) != PRESENT:
        return
    esp = uc.reg_read(UC_X86_REG_ESP)
    ret = int.from_bytes(uc.mem_read(esp, 4), 'little')
    n = len(meta)
    meta.append({'n': n, 'ret': hex(ret), 'row': rd(0x87654c), 'flag': rd(0x87650c),
                 'level': rd(0x876514), 'pages': rd(0x876550), 'cur': rd(0x8764cc),
                 'win': rd(0x87646c),
                 't': int.from_bytes(E.mu.mem_read(0x8764b0, 4), 'little', signed=False),
                 'dh': rb(0x419a12), 'dl': rb(0x419a13), 'd2': rb(0x419a14),
                 'arg': [rd(0x419960), rd(0x419964), rd(0x419968)],
                 'src': hex(rd(0x865110)), 'dst': hex(rd(0x865114))})
    if n % 200 == 0:
        print(n, hex(ret), 'row', rd(0x87654c), flush=True)
    if ret == LOOP3_RET and dumped[0] < dumpn:
        d = os.path.join(out, 'p%05d' % n)
        os.makedirs(d, exist_ok=True)
        frame = rd(0x8764f0)
        page = rd(0x865114)
        mosaic = rd(0x865110)
        open(os.path.join(d, 'frame.bin'), 'wb').write(bytes(uc.mem_read(frame, 64000)))
        open(os.path.join(d, 'page.bin'), 'wb').write(bytes(uc.mem_read(page, 64000)))
        # 65536: the warp addresses its source with a 16-bit offset
        open(os.path.join(d, 'mosaic.bin'), 'wb').write(bytes(uc.mem_read(mosaic, 65536)))
        open(os.path.join(d, 'sprite.bin'), 'wb').write(bytes(uc.mem_read(0x41a500, 4000)))
        open(os.path.join(d, 'overlay.bin'), 'wb').write(bytes(uc.mem_read(0x6efa28, 0x2580)))
        if pending['pretile'] is not None:
            open(os.path.join(d, 'pretile.bin'), 'wb').write(pending['pretile'])
        if pending['prebright'] is not None:
            open(os.path.join(d, 'prebright.bin'), 'wb').write(pending['prebright'])
            pending['prebright'] = None
        if not tables[0]:
            tables[0] = True
            open(os.path.join(out, 'tab1.bin'), 'wb').write(bytes(uc.mem_read(0x5885f8, 512000)))
            open(os.path.join(out, 'tab2.bin'), 'wb').write(bytes(uc.mem_read(0x6055f8, 131072)))
        dumped[0] += 1
        print('dumped present', n, 'row', rd(0x87654c), flush=True)


E.mu.hook_add(UC_HOOK_CODE, on_present, begin=PRESENT, end=PRESENT)
E.mu.hook_add(UC_HOOK_CODE, on_build, begin=BUILD, end=BUILD)
E.mu.hook_add(UC_HOOK_CODE, on_glow, begin=GLOW, end=GLOW)
for _ in range(MAX_PRESENTS):
    if dumped[0] >= dumpn:
        break
    try:
        E.mu.emu_start(E.R(UC_X86_REG_EIP), 0, count=50_000_000)
    except UcError as ex:
        print('stopped at present', len(meta), ex, flush=True)
        break
    if E.R(UC_X86_REG_EIP) == 0:
        break
json.dump(meta, open(os.path.join(out, 'meta.json'), 'w'))
print('presents', len(meta), 'dumped', dumped[0], flush=True)
