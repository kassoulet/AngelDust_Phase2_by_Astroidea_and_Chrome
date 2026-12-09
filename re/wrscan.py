#!/usr/bin/env python3
"""wrscan.py - every memory write destination during the demo's frame loop, by 64 KB block.

usage: python3 wrscan.py [NINSTR]

Runs to the frame loop (past 40 presented frames), then for NINSTR instructions counts writes
per 64 KB block and prints each block that is written, with its first bytes and its distinct
value count.  Blocks that only get zeroed stand out from blocks that get pixels.
"""
import collections
import os
import sys

os.environ.setdefault('EMULOG', '0')
import emu as E                                       # noqa: E402
from unicorn import UcError, UC_HOOK_MEM_WRITE        # noqa: E402
from unicorn.x86_const import UC_X86_REG_EIP, UC_X86_REG_ESP  # noqa: E402

NINSTR = int(sys.argv[1]) if len(sys.argv) > 1 else 12_000_000
BLOCKS = collections.Counter()
state = {'on': False, 'n': 0}


def hook(uc, access, address, size, value, ud):
    if state['on']:
        BLOCKS[address >> 16] += 1
        state['n'] += 1


E.W(UC_X86_REG_ESP, E.STACK - 0x100)
E.mu.mem_write(E.STACK - 0x100, b'\0\0\0\0')
E.W(UC_X86_REG_EIP, E.BASE + E.OEP)
E.mu.hook_add(UC_HOOK_MEM_WRITE, hook)

for step in range(400):
    try:
        E.mu.emu_start(E.R(UC_X86_REG_EIP), 0, count=100_000_000)
    except UcError as ex:
        print('ERR', ex, flush=True)
        break
    if not state['on'] and len(E.FB['frames']) > 40:
        state['on'] = True
        print('sampling at ms %.0f, frames %d' % (E.CLK['ms'], len(E.FB['frames'])), flush=True)
    if state['on'] and state['n'] > NINSTR:
        break

print('writes %d, frames %d' % (state['n'], len(E.FB['frames'])))
for blk, n in BLOCKS.most_common():
    base = blk << 16
    try:
        b = bytes(E.mu.mem_read(base, 0x10000))
    except UcError:
        print('%08x %10d  (unreadable)' % (base, n))
        continue
    print('%08x %10d  %3d distinct, %5d nonzero  head %s'
          % (base, n, len(set(b)), sum(1 for x in b if x), b[:12].hex()))
