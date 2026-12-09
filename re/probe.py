#!/usr/bin/env python3
"""probe.py - record the original archive decoder (0x401762) so the port can be checked.

usage: python3 probe.py init   OUT.json    [NINSTR]      model arrays after StartModel()
       python3 probe.py syms   OUT.jsonl   NSYM [NINSTR] symbol-by-symbol state
       python3 probe.py blocks OUTDIR      [NBLK] [NINSTR]
                                                        one file per 0x401762 call

Records (JSONL, compact):
  {"ev":"init","F":[..],"C":[..],"Z":[..],"P":[..],"PC":[..],"low":..,"high":..,"val":..,
   "pos":..,"size":..,"src":..,"dst":..}
  {"ev":"sym","n":N,"sym":S,"low":..,"high":..,"val":..,"pos":..}
  {"ev":"lit","n":N,"b":B}
  {"ev":"match","n":N,"len":L,"dist":D}

Nothing is reimplemented here: the demo's own code runs, the harness only reads its state
and, in blocks mode, copies out the destination buffer.
"""
import json
import os
import struct
import sys

mode = sys.argv[1]
out = sys.argv[2]
arg = int(sys.argv[3]) if len(sys.argv) > 3 else 0
budget = int(sys.argv[4]) if len(sys.argv) > 4 else 4_000_000_000

os.environ['EMULOG'] = '0'
import emu as E                                       # noqa: E402
from unicorn import UcError, UC_HOOK_CODE             # noqa: E402
from unicorn.x86_const import (UC_X86_REG_EAX, UC_X86_REG_EDX, UC_X86_REG_EBP,  # noqa: E402
                               UC_X86_REG_EBX, UC_X86_REG_ECX, UC_X86_REG_ESI, UC_X86_REG_EDI,
                               UC_X86_REG_ESP, UC_X86_REG_EIP)

D = 0x401762            # block decoder entry: EAX = block, EDX = destination
AFTER_INIT = 0x4017e8   # just after StartModel() returns
SYM = 0x401555          # right after DecodeChar() -> EAX = symbol
LIT = 0x401822          # `mov %al,(%ebx)` : a literal byte
MATCH = 0x40184e        # match copy loop head: -4(%ebp) = length, EDI = distance
RET = 0x40180d          # ret of the block decoder

if mode == 'blocks':
    os.makedirs(out, exist_ok=True)
    ev = None
else:
    ev = open(out, 'w')
n = [0]
dst = [0]
srcof = [0]
seq = []
done = [False]
blocks = [0]


def emit(rec):
    if ev is not None:
        ev.write(json.dumps(rec) + '\n')


def dump_init():
    emit({'ev': 'init',
          'F': [E.rd(0x869170 + 4 * i) for i in range(320)],
          'C': [E.rd(0x86965c + 4 * i) for i in range(320)],
          'Z': [E.rd(0x869b48 + 4 * i) for i in range(320)],
          'P': [E.rd(0x86e438 + 4 * i) for i in range(64)],
          'PC': [E.rd(0x86e434 + 4 * i) for i in range(64)],
          'low': E.rd(0x415fa0), 'high': E.rd(0x415fa4), 'val': E.rd(0x415fa8),
          'pos': E.rd(0x87645c), 'size': E.rd(0x415f98),
          'src': E.rd(0x872440), 'dst': dst[0]})


def hook(uc, addr, size, ud):
    if addr == D:
        n[0] = 0
        dst[0] = E.R(UC_X86_REG_EDX)
        srcof[0] = E.R(UC_X86_REG_EAX)
        if mode == 'entry':
            src = E.R(UC_X86_REG_EAX)
            E.log('ENTRY src', hex(src), 'dst', hex(dst[0]), 'head', bytes(E.mu.mem_read(src, 24)).hex())
            done[0] = True
            uc.emu_stop()
    elif addr == AFTER_INIT:
        dump_init()
        if mode == 'init':
            done[0] = True
            uc.emu_stop()
    elif addr == SYM and mode == 'syms':
        n[0] += 1
        emit({'ev': 'sym', 'n': n[0], 'sym': E.R(UC_X86_REG_EAX),
              'low': E.rd(0x415fa0), 'high': E.rd(0x415fa4),
              'val': E.rd(0x415fa8), 'pos': E.rd(0x87645c),
              'mask': E.rd(0x415f9c), 'buf': E.rd(0x876454),
              'F': [E.rd(0x869170 + 4 * i) for i in range(316)],
              'C': [E.rd(0x86965c + 4 * i) for i in range(316)],
              'Z': [E.rd(0x869b48 + 4 * i) for i in range(316)]})
        if n[0] >= arg:
            done[0] = True
            uc.emu_stop()
    elif mode == 'trace' and 0x4014c4 <= addr <= 0x401646:
        # instruction-level view of DecodeChar: registers after the instruction, model state
        print('%s eax %08x ebx %08x ecx %08x edx %08x esi %08x edi %08x | low %6d high %6d val %6d mask %3d buf %3d pos %d cum %d' % (
            hex(addr), E.R(UC_X86_REG_EAX), E.R(UC_X86_REG_EBX), E.R(UC_X86_REG_ECX),
            E.R(UC_X86_REG_EDX), E.R(UC_X86_REG_ESI), E.R(UC_X86_REG_EDI),
            E.rd(0x415fa0), E.rd(0x415fa4), E.rd(0x415fa8), E.rd(0x415f9c),
            E.rd(0x876454), E.rd(0x87645c), E.rd(0x6649f8)), flush=True)
        n[0] += 1
        if n[0] > arg:
            done[0] = True
            uc.emu_stop()
    elif addr == LIT and mode == 'syms':
        emit({'ev': 'lit', 'n': n[0], 'b': E.R(UC_X86_REG_EAX) & 0xff})
    elif addr == 0x401673 and mode == 'pos':
        print('POS cum(EAX)', E.rd_cum() if False else E.R(UC_X86_REG_EAX),
              'low', hex(E.rd(0x415fa0)), 'high', hex(E.rd(0x415fa4)),
              'val', hex(E.rd(0x415fa8)), flush=True)
        done[0] = True
        uc.emu_stop()
    elif addr == 0x40184e and mode == 'match':
        print('MATCH rpos', hex(E.R(UC_X86_REG_EDX)), 'pv/EAX', hex(E.R(UC_X86_REG_EAX)),
              'start', hex(E.R(UC_X86_REG_EDI)), 'len', E.rd(E.R(UC_X86_REG_EBP) - 4),
              'ring', bytes(E.mu.mem_read(0x87b0db + 4030, 16)).hex(),
              'low', hex(E.rd(0x415fa0)), 'high', hex(E.rd(0x415fa4)),
              'val', hex(E.rd(0x415fa8)), 'bitpos', E.rd(0x87645c), flush=True)
        done[0] = True
        uc.emu_stop()
    elif addr == MATCH and mode == 'syms':
        emit({'ev': 'match', 'n': n[0], 'len': E.rd(E.R(UC_X86_REG_EBP) - 4),
              'dist': E.R(UC_X86_REG_EDI)})
    elif addr == RET and mode == 'blocks':
        sz = E.rd(0x415f98)
        p = os.path.join(out, 'blk%02d.bin' % blocks[0])
        open(p, 'wb').write(bytes(E.mu.mem_read(dst[0], sz)))
        E.log('block', blocks[0], 'dst', hex(dst[0]), 'size', sz, 'pos', E.rd(0x87645c))
        seq.append({'n': blocks[0], 'src': hex(srcof[0]), 'size': sz,
                    'read': E.LASTREAD.get('ad2.dat')})
        open(os.path.join(out, 'sequence.json'), 'w').write(json.dumps(seq, indent=1))
        blocks[0] += 1
        if arg and blocks[0] >= arg:
            done[0] = True
            uc.emu_stop()


mu = E.mu
E.W(UC_X86_REG_ESP, E.STACK - 0x100)
mu.mem_write(E.STACK - 0x100, struct.pack('<I', E.STUB + E.imports.index(
    next(i for i in E.imports if i[0] == 'ExitProcess')) * 16))
lo = 0x401329 if mode in ('syms', 'init', 'pos', 'match', 'ring', 'trace') else D
mu.hook_add(UC_HOOK_CODE, hook, begin=lo, end=0x4018a0)
if mode == 'ring':
    from unicorn import UC_HOOK_MEM_WRITE, UC_HOOK_MEM_READ
    seen = [0]

    def mem_hook(uc, access, address, size, value, ud):
        if E.R(UC_X86_REG_EIP) == 0x4017eb:
            return
        if seen[0] < 24:
            seen[0] += 1
            print('MEM', 'W' if access == 17 else ('R' if access == 16 else access),
                  hex(address), 'val', hex(value), 'eip', hex(E.R(UC_X86_REG_EIP)),
                  'edx', hex(E.R(UC_X86_REG_EDX)), 'edi', hex(E.R(UC_X86_REG_EDI)),
                  'eax', hex(E.R(UC_X86_REG_EAX)), flush=True)
    mu.hook_add(UC_HOOK_MEM_WRITE | UC_HOOK_MEM_READ, mem_hook,
                begin=0x87b0db, end=0x87b0db + 0xfff)
    E.LOG = False
print('probe: mode', mode, 'budget', budget, flush=True)
E.LOG = mode in ('entry', 'blocks')
try:
    mu.emu_start(E.BASE + E.OEP, 0, count=budget)
except UcError as ex:
    print('ERR', ex, flush=True)
print('probe: stopped eip', hex(mu.reg_read(UC_X86_REG_EIP)), 'done', done[0],
      'syms', n[0], 'blocks', blocks[0], flush=True)
if ev:
    ev.close()
