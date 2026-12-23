#!/usr/bin/env python3
"""probe_fb.py - dump the demo's real pixel buffers once the frame loop is running.

usage: python3 probe_fb.py [NFRAMES]

Runs until NFRAMES (default 300) frames have been presented, then scans the harness heap for
320x200 windows of 8-bit data that look like pictures (many distinct byte values) and writes
each to ~/tmp/claude/ad2/fb<addr>.png + .bin.  Also reports the DirectDraw surfaces the harness gave
out (they stay blank: the demo draws into its own buffers) and the palette it set, if any.
"""
import collections
import os
import sys

os.environ.setdefault('EMULOG', '0')
import emu as E                                       # noqa: E402
from unicorn import UcError                           # noqa: E402
from unicorn.x86_const import UC_X86_REG_EIP, UC_X86_REG_ESP  # noqa: E402
from PIL import Image                                 # noqa: E402

WANT = int(sys.argv[1]) if len(sys.argv) > 1 else 300

E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.mem_write(E.STACK - 0x100, b'\0\0\0\0')
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)

for step in range(400):
    try:
        E.mu.emu_start(E.R(UC_X86_REG_EIP), 0, count=100_000_000)
    except UcError as ex:
        print('ERR', ex, flush=True)
        break
    if len(E.FB['frames']) >= WANT:
        break
print('stopped at ms %.0f, frames %d' % (E.CLK['ms'], len(E.FB['frames'])))

# surfaces the harness created (the DirectDraw path)
for o, d in E.S.items():
    if not d.get('w'):
        continue
    n = d['pitch'] * d['h']
    b = bytes(E.mu.mem_read(d['buf'], n))
    hist = collections.Counter(b)
    print('surface %08x %dx%dx%d buf %08x: %d distinct, %d nonzero, top %s'
          % (o, d['w'], d['h'], d['bpp'], d['buf'], len(hist), sum(1 for x in b if x),
             hist.most_common(3)))
print('locked-surface pointer 0x864d78 = %08x, pitch globals %d/%d'
      % (E.rd(0x864d78), E.rd(0x864d70), E.rd(0x864d6c)))

# auto-detect picture buffers: 0x1000-aligned windows with many distinct values
found = []
for base in range(E.HEAP, E.HEAP + E.HEAPSZ - 64000, 0x1000):
    try:
        b = bytes(E.mu.mem_read(base, 64000))
    except UcError:
        break
    distinct = len(set(b))
    if distinct >= 100:
        found.append((base, b, distinct))
print('%d candidate frame windows' % len(found))
for base, b, distinct in found[:6]:
    hist = collections.Counter(b)
    print('  %08x: %d distinct, %d nonzero, top %s' % (base, distinct, sum(1 for x in b if x), hist.most_common(3)))
    open(os.path.expanduser('~/tmp/claude/ad2/fb%08x.bin') % base, 'wb').write(b)
    im = Image.frombytes('P', (320, 200), b)
    pal = list(E.PALETTE) if len(E.PALETTE) >= 768 else None
    if pal:
        rgb = []
        for i in range(256):
            rgb += pal[4 * i:4 * i + 3]
        im.putpalette(rgb)
    im.convert('RGB').save(os.path.expanduser('~/tmp/claude/ad2/fb%08x.png') % base)
    print('    wrote ~/tmp/claude/ad2/fb%08x.png (palette %s)' % (base, 'demo' if pal else 'none'))
if len(E.PALETTE) >= 768:
    print('palette entry 0..3:', bytes(E.PALETTE[:16]).hex())
else:
    print('no palette captured (SetEntries never called or count < 256)')
