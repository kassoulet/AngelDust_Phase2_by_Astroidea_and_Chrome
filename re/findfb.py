#!/usr/bin/env python3
"""findfb.py - where does the running demo actually write its frame, and how is it presented?

usage: python3 findfb.py [NINSTR]

Runs ad2.exe under emu.py until the presented-frame counter passes 40 (past the archive, in
the frame loop), then for NINSTR instructions records every memory write: a histogram of
target pages first, then the writing EIPs on the busiest page.  Also counts writes into each
DirectDraw surface the harness created, prints the demo's import call sites (E.CALLERS), and
writes the busiest 64000-byte window to ~/tmp/claude/ad2/fb.bin + fb.png (index image, 320x200) so
the buffer can be looked at.
"""
import collections
import os
import sys

os.environ.setdefault('EMULOG', '0')
import emu as E                                       # noqa: E402
from unicorn import UcError, UC_HOOK_MEM_WRITE        # noqa: E402
from unicorn.x86_const import UC_X86_REG_EIP, UC_X86_REG_ESP  # noqa: E402

NINSTR = int(sys.argv[1]) if len(sys.argv) > 1 else 20_000_000
FB = 64000

PAGES = collections.Counter()
WRITERS = collections.Counter()
SURF = collections.Counter()
state = {'on': False, 'count': 0, 'phase': 'pages', 'top': None}


def mem_writer(uc, access, address, size, value, ud):
    if not state['on']:
        return
    state['count'] += 1
    page = address >> 12
    if state['phase'] == 'pages':
        PAGES[page] += 1
    elif page == state['top']:
        WRITERS[E.R(UC_X86_REG_EIP)] += 1


E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.mem_write(E.STACK - 0x100, b'\0\0\0\0')
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)
E.mu.hook_add(UC_HOOK_MEM_WRITE, mem_writer)

DIS = {}
if os.path.exists(os.path.expanduser('~/tmp/claude/ad2/code.dis')):
    for line in open(os.path.expanduser('~/tmp/claude/ad2/code.dis')):
        parts = line.split(':\t')
        if len(parts) == 2 and parts[0].strip():
            DIS[int(parts[0].strip(), 16)] = line.rstrip()


def run(n):
    try:
        E.mu.emu_start(E.R(UC_X86_REG_EIP), 0, count=n)
    except UcError as ex:
        print('ERR', ex, flush=True)
        return False
    return True


for step in range(400):
    if not run(100_000_000):
        break
    print('chunk %d: ms %.0f frames %d writes %d' % (step, E.CLK['ms'], len(E.FB['frames']), state['count']), flush=True)
    if not state['on'] and len(E.FB['frames']) > 40:
        state['on'] = True
        print('  sampling writes from here', flush=True)
    if state['on'] and state['count'] > NINSTR:
        break

# phase 2: writers of the busiest page
if PAGES:
    state['top'] = PAGES.most_common(1)[0][0]
    state['phase'] = 'writers'
    state['count'] = 0
    run(6_000_000)

print('\nwrites seen: %d' % state['count'])
print('%8s %10s  %s' % ('page', 'writes', 'contents'))
for page, n in PAGES.most_common(16):
    base = page << 12
    try:
        b = bytes(E.mu.mem_read(base, 0x1000))
    except UcError:
        continue
    print('%08x %10d  %3d distinct, %4d nonzero, head %s'
          % (base, n, len(set(b)), sum(1 for x in b if x), b[:16].hex()))

if state['top'] is not None:
    print('\ntop writers into page %08x (%d):' % (state['top'] << 12, sum(WRITERS.values())))
    for eip, n in WRITERS.most_common(16):
        print('  %08x %8d  %s' % (eip, n, DIS.get(eip, '').strip()))

# a plausible 320x200 index frame: the busiest window that is not a surface buffer
if PAGES:
    base = min(p << 12 for p, _ in PAGES.most_common(6))
    buf = bytes(E.mu.mem_read(base, FB))
    open(os.path.expanduser('~/tmp/claude/ad2/fb.bin'), 'wb').write(buf)
    hist = collections.Counter(buf)
    print('\ncandidate frame %08x: %d distinct, top %s'
          % (base, len(hist), hist.most_common(4)))
    try:
        from PIL import Image
        im = Image.frombytes('P', (320, 200), buf)
        im.convert('RGB').save(os.path.expanduser('~/tmp/claude/ad2/fb.png'))
        print('wrote ~/tmp/claude/ad2/fb.png')
    except Exception as ex:                            # noqa: BLE001
        print('png failed', ex)

for o, d in E.S.items():
    if not d.get('w'):
        continue
    n = d['pitch'] * d['h']
    b = bytes(E.mu.mem_read(d['buf'], n))
    print('surface %08x %dx%dx%d buf %08x: %d distinct, %d nonzero'
          % (o, d['w'], d['h'], d['bpp'], d['buf'], len(set(b)), sum(1 for x in b if x)))

print('\nimport call sites (count, site):')
for (name, site), n in E.CALLERS.most_common(24):
    print('  %-22s %8d  %s' % (name, n, DIS.get(site, '').strip()))

print('\nimports called at all:')
for name, n in E.COUNT.most_common(60):
    if name != '?':
        print('  %-24s %d' % (name, n))

print('\nCOM methods (tag, index, calls):')
for (tag, idx), n in E.COMHITS.most_common(30):
    print('  %-5s %2d %8d' % (tag, idx, n))

print('\ncode around the frame-buffer writers:')
b = bytes(E.mu.mem_read(0x424000, 0x80))
for i in range(0, len(b), 16):
    print('  %08x  %s' % (0x424000 + i, b[i:i + 16].hex()))

