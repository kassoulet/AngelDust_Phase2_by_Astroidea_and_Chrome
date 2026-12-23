#!/usr/bin/env python3
"""loop5probe.py - loop 5 (the 3D object of module orders 5-6) from the demo's own start, with
the stage buffers dumped for a handful of its presents.

usage: python3 loop5probe.py OUTDIR

Loop 5 is the first unported loop between the ported "order 2" (loop 4) and "order 3" (loop 7):
`0x405577`..`0x405938`, module orders 5-6, 1,578 presents, 64,981..79,970 ms of the harness
clock.  This boots ad2.exe like fullrun.py, runs until the first loop-5 present, then records
one meta record per loop-5 present and dumps stage buffers at a few chosen presents:

  sNNNN/preframe.bin   the frame [0x8764e4] just before the 3D engine (cleared + 0x4198cc's
                       warped page is written to [0x8764f0], not the frame)
  sNNNN/warped.bin     [0x8764f0] after 0x4198cc (the page 0x7d2a28 warped through the two
                       word maps at 0x5885f8 / 0x6055f8)
  sNNNN/engine.bin     [0x8764e4] after 0x41b623 (the 3D object drawn)
  sNNNN/frame.bin      [0x8764e4] after the two zoom blits and the 0x7e2a28 crossfade
  sNNNN/verts.bin      0x4b1238, N*8 bytes (screen x,y per transformed vertex)
  sNNNN/depth.bin      0x5119f8, N*12 bytes (rotated 3D x,y,z per vertex)
  sNNNN/faces.bin      0x4ca878: count, then sorted face vertex triples (12 bytes each)
  sNNNN/normals.bin    0x4c4ab8, F*12 bytes (face normals in sorted order)
  sNNNN/zsum.bin       0x4d0638, F*4 bytes (face z sums used for the sort)
  sNNNN/under.bin      0x4c4ab8 + [0x41eece] (the face 0x41bcfc shades with)
  sNNNN/consts.json    0x41eed2/d6/da, 0x41eede..f2, 0x41bcec, 0x41eece, 0x419958,
                       0x4198c0/c4/c8, 0x8764a0/98/94, 0x876504/00, 0x876514
  tables/sin.bin       0x4ac238, 0x1400 dwords (0x402875)
  tables/t.bin         0x4d31f8, 0x3e8 dwords (0x4028c3(t))
  frames/pNNNNN.bin    the presented buffer of every loop-5 present sampled every 25th
  meta.json            one record per loop-5 present (same fields as fullrun.py)

The run stops when loop 6 presents its first frame.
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
AFTER_WARP = 0x4057fb        # right after the call 0x4198cc
AFTER_ENGINE = 0x40586f      # right after the call 0x41b623
AFTER_ZOOMS = 0x405902       # just before the crossfade call
AFTER_FADE = 0x405921        # right after the crossfade call
CHUNK = 50_000_000
MAXCH = int(os.environ.get('MAXCH', '4000'))
SAMPLE = int(os.environ.get('SAMPLE', '25'))
WANT = [int(x) for x in os.environ.get(
    'WANT', '0,1,2,3,5,10,25,50,100,200,400,600,800,1000,1200,1400,1577').split(',')]

out = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/tmp/claude/ad2/loop5')
os.makedirs(out, exist_ok=True)
os.makedirs(os.path.join(out, 'stages'), exist_ok=True)
os.makedirs(os.path.join(out, 'frames'), exist_ok=True)

E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.mem_write(E.STACK - 0x100, b'\0\0\0\0')
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)

meta = []
noise = {'used': 0}
st = {'in5': False, 'k': -1, 'done': False}


def rd(a, n):
    return bytes(E.mu.mem_read(a, n))


def f32(a):
    return struct.unpack('<f', bytes(E.mu.mem_read(a, 4)))[0]


def u32(a):
    return E.rd(a)


def dump_stage(name, data):
    with open(os.path.join(out, 'stages', name), 'wb') as f:
        f.write(data)


def dump_present(k):
    tag = 's%05d' % k
    d = os.path.join(out, 'stages', tag)
    os.makedirs(d, exist_ok=True)
    nv = u32(0x41c18a)
    nf = u32(0x4ca878)
    files = {
        'verts.bin': rd(0x4b1238, nv * 8),
        'depth.bin': rd(0x5119f8, nv * 12),
        'faces.bin': rd(0x4ca878, 4 + nf * 12),
        'normals.bin': rd(0x4c4ab8, nf * 12),
        'zsum.bin': rd(0x4d0638, nf * 4),
        'under.bin': rd(0x4c4ab8 + u32(0x41eece), 12),
        'cullcount.bin': struct.pack('<i', nf),
        'preframe.bin': rd(0x8764e4, 64000),
        'warped.bin': rd(0x8764f0, 64000),
        'engine.bin': rd(0x8764e4, 64000),
        'frame.bin': rd(0x8764e4, 64000),
    }
    for fn, b in files.items():
        with open(os.path.join(d, fn), 'wb') as f:
            f.write(b)
    cons = {
        'eed2': u32(0x41eed2), 'eed6': u32(0x41eed6), 'eeda': u32(0x41eeda),
        'eede': u32(0x41eede), 'eee2': u32(0x41eee2), 'eee6': u32(0x41eee6),
        'eeea': u32(0x41eeea), 'eeee': u32(0x41eeee), 'eef2': u32(0x41eef2),
        'bcec': u32(0x41bcec), 'eece': u32(0x41eece), '958': rd(0x419958, 1)[0],
        '98c0': u32(0x4198c0), '98c4': u32(0x4198c4), '98c8': u32(0x4198c8),
        'a0': u32(0x8764a0), 'b98': u32(0x876498), 'b94': u32(0x876494),
        '504': u32(0x876504), '500': u32(0x876500), '514': u32(0x876514),
        '4fc': u32(0x8764fc), 'nv': nv, 'nf': nf,
    }
    with open(os.path.join(d, 'consts.json'), 'w') as f:
        json.dump(cons, f, indent=1)


def on_noise(uc, addr, size, ud):
    if uc.reg_read(UC_X86_REG_EIP) != NOISE:
        return
    noise['used'] = E.rd(0x87646c)


def on_present(uc, addr, size, ud):
    if uc.reg_read(UC_X86_REG_EIP) != PRESENT:
        return
    esp = uc.reg_read(UC_X86_REG_ESP)
    ret = int.from_bytes(uc.mem_read(esp, 4), 'little')
    if st['done']:
        return
    if ret == 0x405ce0 and st['in5']:
        st['done'] = True                       # loop 6 started
        return
    if ret == 0x405938:
        if not st['in5']:
            st['in5'] = True
            print('loop 5 starts at ms %.0f, %d presents before it' % (E.CLK['ms'], 6840), flush=True)
            with open(os.path.join(out, 'tables', 'sin.bin') if False else os.path.join(out, 'sin.bin'), 'wb') as f:
                f.write(rd(0x4ac238, 0x1400 * 4))
            with open(os.path.join(out, 't.bin'), 'wb') as f:
                f.write(rd(0x4d31f8, 0x3e8 * 4))
        st['k'] += 1
        k = st['k']
        src = uc.reg_read(UC_X86_REG_EAX)
        rec = {
            'k': k, 'row': E.rd(0x87654c), 'pages': E.rd(0x876550),
            'cur': E.rd(0x8764cc), 'win': E.rd(0x87646c), 'used': noise['used'],
            't': f32(0x8764b0), 'level': E.rd(0x876514), 'flag': E.rd(0x8764fc),
            'ms': round(E.CLK['ms'], 2),
        }
        if k % SAMPLE == 0 or k < 4:
            try:
                frame = bytes(uc.mem_read(src, 64000))
            except Exception as ex:
                rec['dump'] = 'error ' + str(ex)
            else:
                name = 'frames/p%05d.bin' % k
                with open(os.path.join(out, name), 'wb') as f:
                    f.write(frame)
                rec['file'] = name
                rec['md5'] = hashlib.md5(frame).hexdigest()[:8]
        meta.append(rec)
        if k % 100 == 0:
            print('loop5 k %d ms %.0f row %d' % (k, E.CLK['ms'], rec['row']), flush=True)
            with open(os.path.join(out, 'meta.json'), 'w') as f:
                json.dump(meta, f)
        if k == max(WANT):
            pass
        # the staged dumps for present k are taken at the hooks below
        return
    if ret == 0x405ce0 and not st['in5']:
        return


def on_hook(uc, addr, size, ud):
    if uc.reg_read(UC_X86_REG_EIP) != addr:
        return
    k = st['k']
    if not st['in5'] or k not in WANT:
        return
    tag = 's%05d' % k
    os.makedirs(os.path.join(out, 'stages', tag), exist_ok=True)
    if addr == AFTER_WARP:
        dump_stage(tag + '/warp_before_engine.bin', rd(0x8764e4, 64000))
        dump_stage(tag + '/warped.bin', rd(0x8764f0, 64000))
    elif addr == AFTER_ENGINE:
        dump_stage(tag + '/preframe.bin', rd(0x8764e4, 64000))
        dump_stage(tag + '/engine.bin', rd(0x8764e4, 64000))
        nv = u32(0x41c18a)
        nf = u32(0x4ca878)
        dump_stage(tag + '/verts.bin', rd(0x4b1238, nv * 8))
        dump_stage(tag + '/depth.bin', rd(0x5119f8, nv * 12))
        dump_stage(tag + '/faces.bin', rd(0x4ca878, 4 + nf * 12))
        dump_stage(tag + '/normals.bin', rd(0x4c4ab8, nf * 12))
        dump_stage(tag + '/zsum.bin', rd(0x4d0638, nf * 4))
        dump_stage(tag + '/under.bin', rd(0x4c4ab8 + u32(0x41eece), 12))
        cons = {
            'eed2': u32(0x41eed2), 'eed6': u32(0x41eed6), 'eeda': u32(0x41eeda),
            'eede': u32(0x41eede), 'eee2': u32(0x41eee2), 'eee6': u32(0x41eee6),
            'eeea': u32(0x41eeea), 'eeee': u32(0x41eeee), 'eef2': u32(0x41eef2),
            'bcec': u32(0x41bcec), 'eece': u32(0x41eece), '958': rd(0x419958, 1)[0],
            '98c0': u32(0x4198c0), '98c4': u32(0x4198c4), '98c8': u32(0x4198c8),
            'a0': u32(0x8764a0), 'b98': u32(0x876498), 'b94': u32(0x876494),
            '504': u32(0x876504), '500': u32(0x876500), '514': u32(0x876514),
            '4fc': u32(0x8764fc), 'nv': nv, 'nf': nf,
        }
        with open(os.path.join(out, 'stages', tag, 'consts.json'), 'w') as f:
            json.dump(cons, f, indent=1)
    elif addr == AFTER_ZOOMS:
        dump_stage(tag + '/zooms.bin', rd(0x8764e4, 64000))
    elif addr == AFTER_FADE:
        dump_stage(tag + '/frame.bin', rd(0x8764e4, 64000))


E.mu.hook_add(UC_HOOK_CODE, on_present, begin=PRESENT, end=PRESENT)
E.mu.hook_add(UC_HOOK_CODE, on_noise, begin=NOISE, end=NOISE)
for a in (AFTER_WARP, AFTER_ENGINE, AFTER_ZOOMS, AFTER_FADE):
    E.mu.hook_add(UC_HOOK_CODE, on_hook, begin=a, end=a)

stopped = 'out of chunks'
for ch in range(MAXCH):
    try:
        E.mu.emu_start(E.R(UC_X86_REG_EIP), 0, count=CHUNK)
    except UcError as ex:
        stopped = 'uc error: %s' % ex
        print('stopped at k %d: %s' % (st['k'], ex), flush=True)
        break
    if E.R(UC_X86_REG_EIP) == 0 or st['done']:
        stopped = 'done'
        break
    if ch % 20 == 0:
        print('chunk %d: k %d, %.1f ms' % (ch, st['k'], E.CLK['ms']), flush=True)
        if st['in5']:
            with open(os.path.join(out, 'meta.json'), 'w') as f:
                json.dump(meta, f)
with open(os.path.join(out, 'meta.json'), 'w') as f:
    json.dump(meta, f)
json.dump({'presents': len(meta), 'stopped': stopped}, open(os.path.join(out, 'done.json'), 'w'))
print('done: %d loop-5 presents, stopped %s' % (len(meta), stopped), flush=True)
