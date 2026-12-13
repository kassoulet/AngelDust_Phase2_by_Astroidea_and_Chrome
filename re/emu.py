#!/usr/bin/env python3
"""emu.py - run ad2.exe (Watcom Win32 PE, DirectDraw + fmod) under Unicorn with stubbed Win32.

usage: python3 emu.py [NINSTR]
env:   EMULOG=0 (quiet), TIME_STEP=<ms per timeGetTime call>, TRACEALL=1, FBFRAMES=<dir>

ad2.exe is the Windows build of nap/dilemma's angeldust2 port: a Watcom C/C++32 PE that
creates a DirectDraw surface, loads ad2.it through fmod and runs the same engine as the
DOS build (which ships as ad2.dat).  Everything outside the PE is faked:
  * kernel32 file I/O reads the real files next to the exe (every open is logged)
  * the clock is virtual: timeGetTime advances TIME_STEP ms per call, timeSetEvent
    callbacks fire from the main thread when the clock passes them
  * DirectDraw: surfaces are fake memory; Blt/Flip of a surface is a captured frame
  * fmod: FMUSIC_* return a fake song; its order/row come from libopenmpt playing AD2.IT
    at the virtual clock (re/itclock.py), or from ORDER/ROW with ITCLOCK=0
Unknown APIs are logged and return 0, so the trace shows what the demo wants next.

Unicorn detail: a real flat GDT must be installed, otherwise `push %ds` (which the Watcom
startup uses around the init-rtn table) faults with a null selector.
"""
import sys, os, struct, collections
from unicorn import *
from unicorn.x86_const import *

HERE = os.path.dirname(os.path.abspath(__file__))
DEMO = os.path.join(HERE, '..')
EXE = os.path.join(DEMO, 'ad2.exe')
BASE = 0x400000
STUB = 0x7f000000          # one 16-byte slot per imported function
COMB = 0x7f100000          # fake COM vtable methods
RA = 0x7f003000            # return trampoline for guest calls from the harness
STUBCODE = 0x7f002000      # generated guest trampolines (no nesting: Unicorn cannot emu_start in a hook)
STACK = 0x01000000
HEAP = 0x20000000
HEAPSZ = 0x4000000

QUIET = os.environ.get('EMULOG') == '0'
LOG = not QUIET
FBDIR = os.environ.get('FBFRAMES')

d = open(EXE, 'rb').read()
e = struct.unpack_from('<I', d, 0x3c)[0]
optsz = struct.unpack_from('<H', d, e + 20)[0]
opt = e + 24
OEP = struct.unpack_from('<I', d, opt + 16)[0]
IMGBASE = struct.unpack_from('<I', d, opt + 28)[0]
assert IMGBASE == BASE, hex(IMGBASE)
nsec = struct.unpack_from('<H', d, e + 6)[0]
secs = []
s = e + 24 + optsz
for i in range(nsec):
    name, vs, va, rs, ra = struct.unpack_from('<8sIIII', d, s + i * 40)
    secs.append((name.rstrip(b'\0').decode(), va, vs, ra, rs))
IMGSZ = max(va + max(vs, rs) for _, va, vs, ra, rs in secs)


def r2o(rva):
    for _, va, vs, ra, rs in secs:
        if va <= rva < va + max(vs, rs):
            return ra + (rva - va)
    raise KeyError(hex(rva))


# ---------------- imports
imports = []
dd = opt + 96
p = r2o(struct.unpack_from('<I', d, dd + 8)[0])
while True:
    oft, ts, fc, nm, ft = struct.unpack_from('<IIIII', d, p)
    if nm == 0:
        break
    q = r2o(nm)
    dllname = d[q:d.index(b'\0', q)].decode()
    t = r2o(oft or ft)
    k = 0
    while True:
        v = struct.unpack_from('<I', d, t + k * 4)[0]
        if not v:
            break
        if v & 0x80000000:
            name = 'ord%d' % (v & 0xffff)
        else:
            nn = r2o(v) + 2
            name = d[nn:d.index(b'\0', nn)].decode()
        imports.append((name, dllname, ft + k * 4))
        k += 1
    p += 20
BYNAME = {i: imports[i][0] for i in range(len(imports))}
STUB2IDX = {STUB + i * 16: i for i in range(len(imports))}

# ---------------- CPU + memory
mu = Uc(UC_ARCH_X86, UC_MODE_32)
mu.mem_map(0, 0x10000)


def _desc(base, lim, access, flags):
    b = bytearray(8)
    b[0], b[1] = lim & 0xff, (lim >> 8) & 0xff
    b[2], b[3], b[4] = base & 0xff, (base >> 8) & 0xff, (base >> 16) & 0xff
    b[5] = access
    b[6] = ((lim >> 16) & 0x0f) | (flags & 0xf0)
    b[7] = (base >> 24) & 0xff
    return bytes(b)


GDT = bytes(8) + _desc(0, 0xfffff, 0x9a, 0xc0) + _desc(0, 0xfffff, 0x92, 0xc0)
mu.mem_write(0x8000, GDT)
mu.reg_write(UC_X86_REG_GDTR, (0, 0x8000, len(GDT) - 1, 0))
mu.reg_write(UC_X86_REG_CS, 0x8)
for _r in (UC_X86_REG_DS, UC_X86_REG_ES, UC_X86_REG_SS, UC_X86_REG_FS, UC_X86_REG_GS):
    mu.reg_write(_r, 0x10)
mu.mem_map(BASE, (IMGSZ + 0xfff) & ~0xfff)
for name_, va, vs, ra, rs in secs:
    if rs:
        mu.mem_write(BASE + va, d[ra:ra + rs])
mu.mem_map(STACK - 0x1000, 0x400000)
mu.mem_map(HEAP, HEAPSZ)
mu.mem_map(STUB, 0x1000)
mu.mem_map(COMB, 0x2000)
mu.mem_map(STUBCODE, 0x4000)
mu.mem_write(RA, b'\x0f\x0b' + b'\x90' * 14)   # ud2: the harness call's return sentinel
for i in range(len(imports)):
    mu.mem_write(STUB + i * 16, b'\xcc' + b'\x90' * 15)
    mu.mem_write(BASE + imports[i][2], struct.pack('<I', STUB + i * 16))


def R(r):
    return mu.reg_read(r)


def W(r, v):
    mu.reg_write(r, v & 0xffffffff)


def rd(a, n=4):
    b = bytes(mu.mem_read(a, n))
    return struct.unpack('<I', b)[0] if n == 4 else b


def wr(a, v, n=4):
    mu.mem_write(a, struct.pack('<I' if n == 4 else '<H', v & ((1 << (8 * n)) - 1)))


def cstr(a):
    b = b''
    while len(b) < 300:
        c = bytes(mu.mem_read(a, 1))
        if c == b'\0':
            break
        b += c
        a += 1
    return b.decode('latin1')


heap = [HEAP]


def alloc(n, zero=True):
    a = heap[0]
    heap[0] += (n + 0xfff) & ~0xfff
    assert heap[0] < HEAP + HEAPSZ, 'heap full'
    if zero:
        mu.mem_write(a, b'\0' * ((n + 0xfff) & ~0xfff))
    return a


def ret(nargs, v=0):
    sp = R(UC_X86_REG_ESP)
    ra = rd(sp)
    W(UC_X86_REG_EAX, v)
    W(UC_X86_REG_EIP, ra)
    W(UC_X86_REG_ESP, sp + 4 + nargs * 4)


LOGAFTER = os.environ.get('LOGAFTER') == '1'


def log(*a):
    if LOG:
        print(*a, flush=True)


# ---------------- clock / timers
CLK = {'ms': 0, 'step': float(os.environ.get('TIME_STEP', '1'))}
TIMERS = []
TID = [1]
FB = {'w': 320, 'h': 200, 'bpp': 8, 'frames': []}
LASTLOCK = [0]                 # last surface the demo locked (its framebuffer)
FILES = {}
LASTREAD = {}
NEXTFH = [0x100]
COM = {}                   # object address -> tag ('dd' | 'surf' | 'clip')
S = {}                     # surface object address -> info dict
ORDER, ROW = [0], [0]

# The port animates with the tracker position: 0x4010b3 asks _FMUSIC_GetOrder/GetRow once per
# frame, the presentation fade is `level = 256 - 4*row` (0x404dc4) and the order drives scene
# changes.  There is no fmod here, so by default the position comes from libopenmpt playing
# AD2.IT at the harness clock (re/itclock.py); ITCLOCK=0 falls back to the fixed ORDER/ROW.
MUSIC = None
_MUSIC_AT = {}


def music_pos():
    global MUSIC
    if MUSIC is None:
        MUSIC = False
        if os.environ.get('ITCLOCK', '1') != '0':
            try:
                import itclock
                MUSIC = itclock.song(os.path.join(DEMO, 'AD2.IT'))
                print('itclock: position from libopenmpt, %d (order,row) positions, %.0f s'
                      % (len(MUSIC.tl), MUSIC.duration))
            except Exception as ex:                      # no libopenmpt: fixed position
                print('itclock unavailable:', ex)
    if MUSIC:
        ms = int(CLK['ms'])
        p = _MUSIC_AT.get(ms)
        if p is None:
            p = _MUSIC_AT[ms] = MUSIC.at(ms)
        return p
    return ORDER[0], ROW[0]
CALLS = [0]
THREADS = []
COUNT = collections.Counter()
CALLERS = collections.Counter()        # (import name, return address) -> calls
COMHITS = collections.Counter()        # (tag, method index) -> calls
PALETTE = []                           # latest IDirectDrawPalette::SetEntries data (RGBA bytes)

# IDirectDraw / IDirectDrawSurface vtable entry parameter counts (this excluded)
DDN = [2, 0, 0, 0, 3, 4, 3, 2, 4, 4, 0, 2, 1, 2, 1, 1, 1, 1, 1, 0, 2, 3, 2, 3]
SFN = [2, 0, 0, 1, 1, 5, 3, 5, 2, 2, 3, 2, 2, 1, 1, 1, 2, 1, 1, 2, 1, 1, 1, 2, 0, 4,
       1, 0, 1, 2, 2, 1, 1, 7, 1, 2, 1, 1, 1]
PALN = [2, 0, 0, 1, 3, 2, 4, 0]        # IDirectDrawPalette: ..., GetCaps, GetEntries, Initialize, SetEntries


def newsurf(tag, nmeth):
    o = alloc(16)
    vt = alloc(nmeth * 4)
    wr(o, vt)
    for i in range(nmeth):
        wr(vt + i * 4, COMB + i * 16)
    COM[o] = tag
    return o


def fill_desc(desc, d):
    if not d:
        return
    sz = rd(desc)
    wr(desc + 4, 0x180f)                     # CAPS|HEIGHT|WIDTH|PITCH|LPSURFACE|PIXELFORMAT
    wr(desc + 8, d['h'])
    wr(desc + 12, d['w'])
    wr(desc + 16, d['pitch'])
    wr(desc + 36, d['buf'])
    off = 72                                 # ddpfPixelFormat (same offset in DESC and DESC2)
    if d['bpp'] == 8:
        wr(desc + off + 4, 0x20)             # dwFlags = DDPF_PALETTEINDEXED8
        wr(desc + off + 12, 8)               # dwRGBBitCount
    else:
        wr(desc + off + 4, 0x40)             # dwFlags = DDPF_RGB
        wr(desc + off + 12, d['bpp'])        # dwRGBBitCount
        if d['bpp'] in (15, 16):
            shift = 3 if d['bpp'] == 15 else 0
            masks = (0x7c00 >> shift, 0x03e0 >> shift, 0x001f >> shift)
        else:
            masks = (0xff0000, 0xff00, 0xff)
        wr(desc + off + 16, masks[0])        # dwRBitMask
        wr(desc + off + 20, masks[1])        # dwGBitMask
        wr(desc + off + 24, masks[2])        # dwBBitMask


def build_enum_stub(arr, n, ctx, cb, retaddr):
    """guest trampoline: for each of n DDSURFACEDESCs at arr call cb(desc, ctx), stop on 0,
    then jump to retaddr (the COM call's return address; the caller's stack is untouched)."""
    c = bytearray(b'\x53\x56\x57')                     # push ebx/esi/edi
    c += b'\xbe' + struct.pack('<I', arr)              # mov esi, arr
    c += b'\xbf' + struct.pack('<I', n)                # mov edi, n
    c += b'\xbb' + struct.pack('<I', ctx)              # mov ebx, ctx
    loop = len(c)
    c += b'\x53\x56'                                  # push ebx; push esi
    cs = len(c)
    c += b'\xe8\0\0\0\0'                             # call cb
    c += b'\x85\xc0'                                  # test eax,eax
    jz = len(c)
    c += b'\x74\x00'                                  # jz done
    c += b'\x81\xc6' + struct.pack('<I', 124)          # add esi, 124
    c += b'\x4f'                                      # dec edi
    jnz = len(c)
    c += b'\x75\x00'                                  # jnz loop
    done = len(c)
    c += b'\x5f\x5e\x5b'                              # pop edi/esi/ebx
    jp = len(c)
    c += b'\xe9\0\0\0\0'                            # jmp retaddr
    be = STUBCODE
    struct.pack_into('<i', c, cs + 1, cb - (be + cs + 5))
    c[jz + 1] = (done - (be + jz + 2)) & 0xff
    c[jnz + 1] = (loop - (be + jnz + 2)) & 0xff
    struct.pack_into('<i', c, jp + 1, retaddr - (be + jp + 5))
    mu.mem_write(STUBCODE, bytes(c))


def got_frame(d, how):
    if not d or not d.get('w'):
        return
    n = d['pitch'] * d['h']
    b = bytes(mu.mem_read(d['buf'], n))
    FB['frames'].append((CLK['ms'], d['w'], d['h'], d['bpp'], b))
    if FBDIR and len(FB['frames']) <= 4000:
        open('%s/f%05d.raw' % (FBDIR, len(FB['frames'])), 'wb').write(b)
    if not QUIET:
        log('  frame %d %dx%dx%d via %s' % (len(FB['frames']), d['w'], d['h'], d['bpp'], how))


TIMER_T_ADD = 0x401150      # the demo's 16 ms timer: `t += [0x8764ac]` (0x401150 -> 0x402187)


def ms_tick(ms):
    """advance the virtual clock and run the timers that are now due.

    Unicorn cannot start a nested emulation inside an API hook (see STUBCODE), so the demo's
    timer callback is modelled here instead of executed.  0x401150 does one thing: it loads the
    float32 at 0x8764ac, adds it to the float32 at 0x8764b0 and stores the result back.  On
    Windows this runs on its own thread with its own x87 context; doing it here leaves the main
    thread's registers, stack and x87 state alone.
    """
    CLK['ms'] += ms
    while TIMERS and TIMERS[0][3] <= CLK['ms']:
        tid, per, cb, nxt = TIMERS.pop(0)
        TIMERS.append((tid, per, cb, nxt + per))
        TIMERS.sort(key=lambda t: t[3])
        if cb == TIMER_T_ADD:
            step = struct.unpack('<f', bytes(mu.mem_read(0x8764ac, 4)))[0]
            t = struct.unpack('<f', bytes(mu.mem_read(0x8764b0, 4)))[0]
            mu.mem_write(0x8764b0, struct.pack('<f', t + step))
        elif cb:
            log('timer callback %x not modelled' % cb)


MODES = [(320, 200, 8), (320, 200, 15), (320, 200, 16), (320, 200, 24), (320, 200, 32),
         (640, 480, 15), (640, 480, 16), (640, 480, 24), (640, 480, 32)]


def call_guest_args(cb, args, count=50_000_000):
    """call a guest stdcall callback with n 4-byte args; returns EAX."""
    sp = R(UC_X86_REG_ESP)
    for v in reversed(args):
        sp -= 4
        mu.mem_write(sp, struct.pack('<I', v & 0xffffffff))
    sp -= 4
    mu.mem_write(sp, struct.pack('<I', RA))
    W(UC_X86_REG_ESP, sp)
    CALLS[0] += 1
    try:
        mu.emu_start(cb, 0, count=count)
    except UcError:
        pass          # ud2 at RA: the callback returned
    CALLS[0] -= 1
    W(UC_X86_REG_ESP, sp + 4 + 4 * len(args))
    return R(UC_X86_REG_EAX)


def call_guest(cb, tid, when):
    if not cb:
        return
    call_guest_args(cb, [tid, 0])


# ---------------- API dispatch
def api(uc, addr, size, _):
    if CALLS[0] and addr == STUB:
        pass
    idx = STUB2IDX.get(STUB + ((addr - STUB) // 16) * 16)
    name = BYNAME.get(idx, '?')
    sp = R(UC_X86_REG_ESP)
    a = [rd(sp + 4 + 4 * i) for i in range(10)]
    COUNT[name] += 1
    CALLERS[(name, rd(sp))] += 1
    if os.environ.get('TRACEALL') == '1':
        log('%-24s %s' % (name, ' '.join(hex(x) for x in a[:6])))
    if name == 'CreateFileA':
        path = cstr(a[0])
        log('CreateFileA', repr(path), 'disp', a[4])
        fp = os.path.join(DEMO, path.replace('\\', '/').lower())
        if not os.path.exists(fp):
            fp = os.path.join(DEMO, path.replace('\\', '/'))
        if os.path.exists(fp):
            f = open(fp, 'rb')
            h = NEXTFH[0]
            NEXTFH[0] += 4
            FILES[h] = [f, path]
            log('   -> handle', hex(h), 'size', os.path.getsize(fp))
            ret(7, h)
        else:
            log('   -> INVALID_HANDLE')
            ret(7, 0xffffffff)
        return
    if name == 'ReadFile':
        h, buf, n, pr, ov = a[:5]
        f = FILES.get(h)
        if not f:
            log('ReadFile bad handle', hex(h))
            ret(5, 0)
            return
        b = f[0].read(n)
        mu.mem_write(buf, b)
        wr(pr, len(b))
        if f[1] == 'ad2.dat':
            LASTREAD['ad2.dat'] = (f[0].tell() - len(b), len(b))
        if not QUIET:
            log('ReadFile', repr(f[1]), n, '->', len(b), 'at', f[0].tell())
        ret(5, 1)
        return
    if name == 'SetFilePointer':
        h, lo, phi, meth = a[:4]
        f = FILES.get(h)
        if f:
            hi = rd(phi) if phi else 0
            off = lo | (hi << 32)
            if lo & 0x80000000:
                off = lo - (1 << 32) + (hi << 32)
            f[0].seek(off, [0, 1, 2][meth])
            pos = f[0].tell()
            log('SetFilePointer', repr(f[1]), off, 'meth', meth, '->', pos)
            if phi:
                wr(phi, pos >> 32)
            ret(4, pos & 0xffffffff)
        else:
            log('SetFilePointer bad handle', hex(h))
            ret(4, 0xffffffff)
        return
    if name == 'GetFileSize':
        h, phi = a[:2]
        f = FILES.get(h)
        sz = os.path.getsize(os.path.join(DEMO, f[1])) if f else 0
        if phi:
            wr(phi, sz >> 32)
        ret(2, sz & 0xffffffff)
        return
    if name == 'CloseHandle':
        if a[0] in FILES:
            FILES[a[0]][0].close()
            del FILES[a[0]]
        ret(1, 1)
        return
    if name == 'DeleteFileA':
        ret(1, 1)
        return
    if name == 'ExitThread':
        ret(1, 0)
        return
    if name == 'ExitProcess':
        log('ExitProcess', a[0])
        uc.emu_stop()
        return
    if name == 'timeGetTime':
        ms_tick(CLK['step'])
        ret(0, int(CLK['ms']) & 0xffffffff)
        return
    if name in ('timeBeginPeriod', 'timeEndPeriod'):
        ret(1, 0)
        return
    if name == 'timeSetEvent':
        per, cb = a[0], a[2]            # (uDelay, uResolution, lpTimeProc, dwUser, fuEvent)
        tid = TID[0]
        TID[0] += 1
        TIMERS.append((tid, per, cb, CLK['ms'] + per))
        TIMERS.sort(key=lambda t: t[3])
        log('timeSetEvent period', per, 'cb', hex(cb), '-> id', tid)
        ret(6, tid)
        return
    if name == 'timeKillEvent':
        TIMERS[:] = [t for t in TIMERS if t[0] != a[0]]
        ret(1, 0)
        return
    if name == 'DirectDrawCreate':
        o = newsurf('dd', 24)
        wr(a[1], o)
        log('DirectDrawCreate ->', hex(o))
        ret(3, 0)
        return
    if COMB <= addr < COMB + 0x2000:
        idx = (addr - COMB) // 16
        this = a[0]
        tag = COM.get(this, '?')
        tab = DDN if tag == 'dd' else (PALN if tag == 'pal' else SFN)
        COMHITS[(tag, idx)] += 1
        nargs = tab[idx] if idx < len(tab) else 0
        if not QUIET:
            log('COM', tag, idx, [hex(x) for x in a[1:1 + nargs]])
        if os.environ.get('DDLOG') == '1' and tag in ('surf', 'dd') and idx in (5, 7, 11, 25, 32):
            src = S.get(a[2] if idx != 7 else a[3], {}) if idx in (5, 7) else {}
            extra = ''
            if src.get('w'):
                b = bytes(mu.mem_read(src['buf'], src['pitch'] * src['h']))
                extra = ' src %08x %dx%d %d distinct' % (src['buf'], src['w'], src['h'], len(set(b)))
            ds_ = S.get(this, {})
            if idx == 32 and ds_.get('w'):
                b = bytes(mu.mem_read(ds_['buf'], ds_['pitch'] * ds_['h']))
                extra += ' unlocked %08x %d distinct' % (ds_['buf'], len(set(b)))
            if idx == 25:
                extra += ' desc %08x' % a[2]
            print('  DD %s %d this %08x%s' % (tag, idx, this, extra), flush=True)
        v = 0
        if tag == 'dd':
            if idx == 21:                 # SetDisplayMode(w, h, bpp)
                FB['w'], FB['h'], FB['bpp'] = a[1], a[2], a[3]
                log('  SetDisplayMode', FB['w'], FB['h'], FB['bpp'])
            elif idx == 20:
                log('  SetCooperativeLevel', hex(a[2]))
            elif idx == 6:                # CreateSurface(desc, &out, outer)
                fl = rd(a[1] + 4)
                w = rd(a[1] + 12) or FB['w']
                h = rd(a[1] + 8) or FB['h']
                caps = rd(a[1] + 104)
                bpp = FB['bpp']
                so = newsurf('surf', 40)
                S[so] = {'w': w, 'h': h, 'caps': caps, 'bpp': bpp,
                         'pitch': w * (bpp // 8), 'buf': alloc(w * h * (bpp // 8) + 0x2000)}
                wr(a[2], so)
                log('  CreateSurface flags', hex(fl), 'caps', hex(caps), w, h, bpp, '->', hex(so))
            elif idx == 8:                # EnumDisplayModes(flags, desc, ctx, cb)
                cb, ctx, desc = a[4], a[3], a[2]
                if cb:
                    arr = alloc(124 * len(MODES))
                    for i, (w, h, bpp) in enumerate(MODES):
                        dsc = arr + 124 * i
                        wr(dsc, 124)
                        fill_desc(dsc, {'w': w, 'h': h, 'bpp': bpp, 'pitch': w * (bpp // 8), 'buf': 0})
                        wr(dsc + 4, 0)
                        log('   enum %dx%dx%d' % (w, h, bpp))
                    retaddr = rd(R(UC_X86_REG_ESP))
                    build_enum_stub(arr, len(MODES), ctx, cb, retaddr)
                    W(UC_X86_REG_ESP, R(UC_X86_REG_ESP) + 6 * 4)   # pop ret+4 args+this
                    W(UC_X86_REG_EIP, STUBCODE)
                    return
            elif idx == 4:                # CreateClipper
                co = newsurf('clip', 16)
                wr(a[2], co)
            elif idx == 5:                # CreatePalette(desc, &pal, outer)
                po = newsurf('pal', len(PALN))
                wr(a[2], po)
                log('  CreatePalette', hex(a[1]), '->', hex(po), 'flags', hex(rd(a[1])))
        elif tag == 'pal':
            if idx == 6:                  # SetEntries(flags, start, count, entries)
                flags, start, count, ent = a[1], a[2], a[3], a[4]
                b = bytes(mu.mem_read(ent, 4 * count))
                if start == 0 and count >= 256:
                    PALETTE[:] = list(b[:1024])
                else:
                    if len(PALETTE) < 1024:
                        PALETTE[:] = [0] * 1024
                    PALETTE[4 * start:4 * start + len(b)] = list(b)
                log('  SetEntries flags', hex(flags), 'start', start, 'count', count,
                    'first', b[:8].hex())
        elif tag == 'surf':
            ds = S.get(this, {})
            if idx == 12:                 # GetAttachedSurface(&caps, &out)
                so = newsurf('surf', 40)
                S[so] = dict(ds)
                wr(a[2], so)
                log('  GetAttachedSurface ->', hex(so))
            elif idx == 22:               # GetSurfaceDesc(desc)
                fill_desc(a[1], ds)
            elif idx == 31:               # SetPalette(pal, flags)
                ds['pal'] = a[1]
            elif idx == 25:               # Lock(rect, desc, flags, h) -> surface memory
                fill_desc(a[2], ds)
                LASTLOCK[0] = this
            elif idx == 26:               # Unlock: the demo has finished drawing the frame
                got_frame(ds, 'unlock')
            elif idx in (5, 7):
                # Blt(this, destRect, srcSurface, srcRect, flags, fx) and BltFast(this, x, y,
                # srcSurface, srcRect, flags): the demo draws into the *offscreen* surface it
                # locks (0x864d80) and blits that onto the primary, so the source is the frame.
                src = S.get(a[2]) if idx == 7 else S.get(a[2], ds)
                got_frame(src, 'blt-src')
            elif idx == 11:               # Flip
                got_frame(ds, 'flip')
        ret(nargs + 1, v)
        return
    if name.startswith('_FSOUND') or name.startswith('_FMUSIC'):
        fn = name.split('@')[0]
        if not QUIET:
            log(name, [hex(x) for x in a[:4]])
        if fn == '_FSOUND_Init':
            ret(3, 1)
        elif fn == '_FMUSIC_LoadSong':
            log('  LoadSong', repr(cstr(a[0])))
            ret(1, 0x12345678)
        elif fn in ('_FMUSIC_PlaySong', '_FMUSIC_StopSong', '_FMUSIC_FreeSong'):
            ret(1, 1)
        elif fn == '_FMUSIC_GetOrder':
            ret(1, music_pos()[0])
        elif fn == '_FMUSIC_GetRow':
            ret(1, music_pos()[1])
        elif fn == '_FMUSIC_SetPanSeperation':
            ret(2, 0)
        else:
            log('  fmod unknown', fn)
            ret(1, 0)
        return
    if name == 'GetCommandLineA':
        p_ = alloc(16)
        mu.mem_write(p_, b'ad2.exe\0')
        ret(0, p_)
        return
    if name == 'GetCommandLineW':
        ret(0, 0)
        return
    if name in ('GetModuleFileNameA', 'GetModuleFileNameW'):
        mu.mem_write(a[1], b'ad2.exe\0')
        ret(3, 7)
        return
    if name in ('GetModuleHandleA', 'GetModuleHandleW'):
        ret(1, BASE if a[0] == 0 else 0)
        return
    if name == 'GetProcAddress':
        ret(2, 0)
        return
    if name == 'LoadLibraryA':
        ret(1, 0)
        return
    if name == 'GetVersion':
        ret(0, 0x0a280105)
        return
    if name == 'PeekMessageA':
        ret(5, 0)
        return
    if name == 'CreateWindowExA':
        ret(12, 0x00010001)
        return
    if name == 'RegisterClassA':
        ret(1, 1)
        return
    if name in ('GetMenu', 'GetSubMenu', 'CreatePopupMenu', 'CreateMenu'):
        ret(1 if name != 'GetSubMenu' else 2, 0x00090009)
        return
    if name == 'CreateDIBitmap':
        # CreateDIBitmap(hdc, pbmih, fdwInit, lpbInit, lpbmi, fuUsage): the demo hands the
        # presented frame as the initial bits, so that buffer is the frame
        bmi = a[1]
        if bmi and a[3]:
            w = rd(bmi + 4)
            h = rd(bmi + 8)
            bits = rd(bmi + 14, 2)
            if bits == 8 and 0 < w <= 640 and 0 < h <= 480:
                got_frame({'w': w, 'h': h, 'bpp': 8, 'pitch': w, 'buf': a[3]}, 'dib')
        ret(6, 0x2000 + (COUNT['CreateDIBitmap'] & 0xfff))
        return
    if name == 'BitBlt':
        # the demo is windowed (DDSCL_NORMAL): it writes into the locked surface and then
        # blits it to the window DC with GDI, so the locked surface is the frame
        if LASTLOCK[0] and S.get(LASTLOCK[0], {}).get('w'):
            got_frame(S[LASTLOCK[0]], 'bitblt')
        ret(9, 1)
        return
    if name == 'GetDC':
        ret(1, 0x00020002)
        return
    if name == 'CreateCompatibleDC':
        ret(1, 0x00030003)
        return
    if name in ('CreateDIBitmap', 'CreateDIBSection'):
        ret(6, 0x00040004)
        return
    if name == 'VirtualAlloc':
        p_ = alloc(a[1] if a[1] else 0x1000)
        log('VirtualAlloc', hex(a[1]), '->', hex(p_))
        ret(4, p_)
        return
    if name == 'VirtualFree':
        ret(3, 1)
        return
    if name == 'VirtualQuery':
        mu.mem_write(a[1], struct.pack('<IIIIIII', a[0], a[0], 0x1000, 0x1000, 0x40, 0x04, 0))
        ret(3, 28)
        return
    if name == 'GlobalAlloc':
        ret(2, alloc(a[1]))
        return
    if name == 'GlobalLock':
        ret(1, a[0])
        return
    if name in ('GlobalUnlock', 'GlobalFree'):
        ret(1, 0)
        return
    if name == 'GetCurrentDirectoryA':
        mu.mem_write(a[1], b'.\\\0')
        ret(2, 3)
        return
    if name == 'GetFullPathNameA':
        ret(4, 0)
        return
    if name == 'SetEnvironmentVariableA':
        ret(2, 1)
        return
    if name == 'GetEnvironmentStrings':
        p_ = alloc(4)
        mu.mem_write(p_, b'\0\0')
        ret(0, p_)
        return
    if name == 'TlsAlloc':
        ret(0, 0)
        return
    if name == 'TlsGetValue':
        ret(1, 0)
        return
    if name == 'TlsSetValue':
        ret(2, 1)
        return
    if name in ('InitializeCriticalSection', 'InitializeCriticalSectionAndSpinCount'):
        ret(1 if name == 'InitializeCriticalSection' else 2, 0)
        return
    if name in ('EnterCriticalSection', 'LeaveCriticalSection', 'DeleteCriticalSection'):
        ret(1, 0)
        return
    if name == 'CreateThread':
        THREADS.append(a[2:5])
        log('CreateThread', [hex(x) for x in a[:6]])
        ret(6, 0x00050005)
        return
    if name == 'CreateEventA':
        ret(4, 0x00060006)
        return
    if name in ('WaitForSingleObject', 'SetEvent'):
        ret(2 if name == 'WaitForSingleObject' else 1, 0)
        return
    if name == 'GetLastError':
        ret(0, 0)
        return
    if name == 'GetCurrentThreadId':
        ret(0, 1)
        return
    if name == 'GetCurrentProcessId':
        ret(0, 1)
        return
    if name == 'GetTickCount':
        ret(0, int(CLK['ms']) & 0xffffffff)
        return
    if name == 'GetACP':
        ret(0, 1252)
        return
    if name == 'GetOEMCP':
        ret(0, 437)
        return
    if name == 'GetCPInfo':
        mu.mem_write(a[1], struct.pack('<II', 0, 0) + b'\x3f' * 12)
        ret(2, 1)
        return
    if name == 'MultiByteToWideChar':
        src, n_, dst = a[1], a[2], a[4]
        if dst:
            mu.mem_write(dst, bytes(mu.mem_read(src, n_)).decode('latin1').encode('utf-16le', 'replace'))
        ret(6, n_)
        return
    if name == 'WideCharToMultiByte':
        src, n_, dst = a[1], a[2], a[4]
        if dst:
            mu.mem_write(dst, bytes(mu.mem_read(src, n_ * 2)).decode('utf-16le', 'replace').encode('latin1', 'replace'))
        ret(8, n_)
        return
    if name == 'GetStdHandle':
        ret(1, 0x100)
        return
    if name == 'WriteConsoleA':
        log('WriteConsoleA', cstr(a[1]) if a[2] == 1 else repr(bytes(mu.mem_read(a[1], min(a[2], 200)))))
        wr(a[3], a[2])
        ret(5, 1)
        return
    if name == 'ReadConsoleInputA':
        ret(4, 0)
        return
    if name == 'GetFileType':
        ret(1, 1)
        return
    if name == 'GetConsoleMode':
        ret(2, 0)
        return
    if name == 'SetConsoleMode':
        ret(2, 1)
        return
    if name == 'SetStdHandle':
        ret(2, 1)
        return
    if name == 'SetConsoleCtrlHandler':
        ret(2, 1)
        return
    if name == 'SetUnhandledExceptionFilter':
        ret(1, 0)
        return
    if name == 'WriteFile':
        n_ = a[2]
        payload = bytes(mu.mem_read(a[1], min(n_, 200)))
        log('WriteFile', payload)
        wr(a[3], n_)
        ret(5, 1)
        return
    if name == 'MessageBoxA':
        log('MessageBoxA', repr(cstr(a[1])), repr(cstr(a[2])))
        ret(4, 1)
        return
    if name == 'CharUpperBuffA':
        mu.mem_write(a[0], bytes(mu.mem_read(a[0], a[1])).upper())
        ret(2, a[1])
        return
    if name == 'wsprintfA':
        log('wsprintfA', repr(cstr(a[1])))
        mu.mem_write(a[0], cstr(a[1]).encode('latin1'))
        ret(2, len(cstr(a[1])))
        return
    if name in ('BeginPaint', 'EndPaint', 'AdjustWindowRectEx', 'ClientToScreen', 'GetWindowLongA',
                'LoadCursorA', 'LoadIconA', 'ShowCursor', 'ShowWindow', 'UpdateWindow', 'SetRect',
                'SetWindowPos', 'DestroyWindow', 'PostQuitMessage', 'DispatchMessageA',
                'TranslateMessage', 'RegisterWindowMessageA', 'BitBlt', 'SelectObject',
                'DeleteObject', 'DeleteDC', 'ReleaseDC', 'GetStockObject'):
        nargs = {'BeginPaint': 2, 'EndPaint': 2, 'AdjustWindowRectEx': 4, 'ClientToScreen': 2,
                 'GetWindowLongA': 2, 'LoadCursorA': 2, 'LoadIconA': 3, 'ShowCursor': 1,
                 'ShowWindow': 2, 'UpdateWindow': 1, 'SetRect': 5, 'SetWindowPos': 7,
                 'DestroyWindow': 1, 'PostQuitMessage': 1, 'DispatchMessageA': 1,
                 'TranslateMessage': 1, 'RegisterWindowMessageA': 1, 'BitBlt': 9,
                 'SelectObject': 2, 'DeleteObject': 1, 'DeleteDC': 1, 'ReleaseDC': 2,
                 'GetStockObject': 1}.get(name, 0)
        ret(nargs, 1)
        return
    log('UNHANDLED', name, [hex(x) for x in a[:6]])
    ret(0, 0)


mu.hook_add(UC_HOOK_CODE, api, begin=STUB, end=STUB + 0xfff)
mu.hook_add(UC_HOOK_CODE, api, begin=COMB, end=COMB + 0x1fff)   # fake COM methods


def at_intr(uc, n, ud):
    log('INT', hex(n), 'at', hex(R(UC_X86_REG_EIP)))
    uc.emu_stop()


mu.hook_add(UC_HOOK_INTR, at_intr)

if __name__ == '__main__':
    budget = int(sys.argv[1]) if len(sys.argv) > 1 else 20_000_000
    log('imports', len(imports), 'image', hex(IMGSZ), 'oep', hex(BASE + OEP))
    W(UC_X86_REG_ESP, STACK - 0x100)
    mu.mem_write(STACK - 0x100, struct.pack('<I', STUB + imports.index(
        next(i for i in imports if i[0] == 'ExitProcess')) * 16))
    import collections as _c
    RING = _c.deque(maxlen=24)

    def _ring(uc, a, sz, ud):
        RING.append((hex(a), hex(R(UC_X86_REG_ESP))))

    mu.hook_add(UC_HOOK_CODE, _ring, begin=BASE, end=BASE + 0x13500)
    try:
        mu.emu_start(BASE + OEP, 0, count=budget)
    except UcError as ex:
        log('ERR', ex, 'eip', hex(R(UC_X86_REG_EIP)))
    log('ring', list(RING))
    log('stopped eip', hex(R(UC_X86_REG_EIP)), 'ms', CLK['ms'], 'frames', len(FB['frames']))
    log('api counts', dict(COUNT.most_common(40)))
