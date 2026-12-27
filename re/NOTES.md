# angeldust2 - the heaven's gate - re/NOTES.md

One "Session N" entry per working session: findings, negative results, commands, numbers.

## Session 1 (2026-12-07)

Goal: start the readable-JS rework (CLAUDE.md) of `dilemma_angeldust2/` - the Windows port
of *angeldust2 - the heaven's gate* (Chrome & Astroidea, Jumper'97) by nap/dilemma.

### What the files are

- `ad2.exe` 253,952 B: PE32 Watcom C/C++32 (subsystem 3.10, base 0x400000). Sections
  AUTO (RVA 0x1000, 0x12000), .idata (0x14000), DGROUP (0x15000, raw 0x13a00), .bss
  (0x28000, 0x454a00, raw 0), .reloc (0x47d000), .rsrc (0x480000); image 0x495200.
  OEP 0xae4a = `e9 bd 0f 00 00` -> `jmp 0x40be0c` (`_cstart`). 114 imports, incl.
  DirectDrawCreate, DirectDrawCreateClipper, SetCooperativeLevel, EnumDisplayModes,
  CreateSurface, Blt, GDI text/DIB calls, timeGetTime, and `fmod.dll`'s
  `_FSOUND_Init@12`, `_FMUSIC_LoadSong@4`, `_FMUSIC_PlaySong@4`.
  DGROUP string table (file->RVA: AUTO raw 0x400 = RVA 0x1000): `ad2.dat` (0x15004),
  `ad2.it` (0x15014), `missing overlay file: ad2.exe`, `ASTROIDEA VIDEO ENGINE (AVE) 6.0`,
  `MOVS [MY OWN VECTOR SYSTEM] 0.20b`, `launching eva 7.0 (c) 96-97 tsc`.
- `ad2.dat` 775,149 B: **MZ + PMODE/W 1.33** (`e_cp` 23, `e_cparhdr` 4, `ss:sp`
  0x3d7:0x100, `cs:ip` 0:0x5e, `e_lfanew` 0x2d00 = `PMW1`). Unpacked with
  `_done/pls_amb/re/unpack_pmodew.py` (copied to `re/unpack_pmodew.py`; driver
  `re/unpack.py`, output 64 MB `mem.bin` + `.regs.json`). It is a **DOS build of the
  same demo**: it prints `launching eva 7.0 (c) 96-97 tsc`, has the AVE strings at
  0x24bf1, and then opens an overlay file named **`ad2.exe`** - the DOS release's data
  file, which this package does not have (its `ad2.exe` is the Win32 port). So the DOS
  build cannot be run from this package.
- `AD2.IT` 974,093 B: the Impulse Tracker soundtrack (loaded by the port through fmod).
- `fmod.dll` 127,488 B (Firelight FMOD 3.x), `AD2.NFO`, `file_id.diz` (which states
  "windows port by nap/dilemma").

### The Win32 port boots under Unicorn

`re/emu.py`: Win32 + DirectDraw + fmod harness in the style of `_done/h7-final/re/h7emu.py`.
Run: `cd re && python3 emu.py 300000000` (env: `EMULOG`, `TRACEALL`, `FBFRAMES=<dir>` for
frame dumps). Boot trace (measured):

1. Watcom RTL startup: `GetVersion`, `GetEnvironmentStrings`, `GetModuleFileNameA/W`,
   `GetCommandLineA`, `GetCPInfo`, `GetOEMCP`, `SetUnhandledExceptionFilter`, 8
   `VirtualAlloc`.
2. `DirectDrawCreate` -> `DirectDraw2::SetCooperativeLevel(hwnd, 8)` = `DDSCL_NORMAL`
   (windowed), `EnumDisplayModes` (9 modes through a generated guest callback at
   0x7f002000; the callback reads desc+0x0c width, +0x08 height, +0x54 bpp (takes
   0x20/0x18/0x10), +0x58/+0x5c/+0x60 masks and records 0x24-byte entries at 0x428344,
   sorted with qsort at 0x408b4f).
3. `CreateSurface` 320x200x8 primary (`caps` 0x200 = DDSCAPS_PRIMARYSURFACE),
   `CreateClipper`, `SetRect`, `AdjustWindowRectEx`, `CreateWindowExA`, `ShowWindow`,
   `UpdateWindow`, `DialogBoxParamA` (setup dialog, unhandled).
4. `_FSOUND_Init@12(44100, 0x20, 2)`, `_FMUSIC_LoadSong@4("ad2.it")`.
5. **1 frame** delivered through `Blt` (320x200x8) before the archive is touched.
6. `CreateFileA("ad2.dat")`, then the archive reads below.

Harness lessons (cost hours, worth reusing):

- Unicorn needs a real flat GDT (CS 0x8, DS 0x10) or the Watcom prologue's `push %ds`
  faults on the null selector.
- `emu_start` cannot be nested inside a hook: nested calls leave the outer engine stopped.
  Guest callbacks are therefore entered through generated trampoline code (16-byte stub
  slots at 0x7f000000, code page 0x7f002000, `ud2` sentinel 0x7f003000).
- COM vtables: DirectDraw/DirectDrawSurface/DirectDrawClipper/DirectDrawPalette at
  0x7f100000; `DDSURFACEDESC` is 108 bytes (ddpfPixelFormat at +72, dwFlags +76,
  dwRGBBitCount +84, masks +88/+92/+96).
- Watcom prologue here: `push ebx; push esi; push edi; enter N,0` -> the last argument is
  at `ebp+0x10` (return address) + 4, i.e. arg1 at `ebp+0x14`.

### The archive in `ad2.dat`

The port reads it as, in order: seek EOF-8, read 8 (`{603489, 296}`); seek -296 from EOF,
read 8 (a directory entry); seek to `171660 + offset`, read `size`. Only that pattern was
needed to map the file (`re/ovl.py`):

```
[0, 171660)        the PMODE/W DOS build
[171660, 774853)   36 blocks, contiguous (block 0 = 94507 B, block 1 = 425 B, ...)
[774853, 775141)   36 x {u32 offset, u32 size}, offsets relative to 171660
[775141, 775149)   {u32 603489, u32 296}: 603489 = 775149 - 171660; 296 = table + footer
```

The first 8 bytes of the directory table at 774845 are `ff ff ff ff ...` (not an entry),
which is why the table is taken to start at 774853 with 36 entries; the assertion in
`ovl.py` checks that the last block ends inside the block area.

Block heads: `00 00 02 00 97 8c ...`, `00 03 00 00 ff 50 ...`, `00 00 01 00 bf 73 ...`
(most blocks), `00 fa 00 00 ff 2f ...` (the last two). The decoder is at VA 0x401762:

- 0x401762 reads the four header bytes big-endian (`movzbl 0x3/0x2/0x1/0(%eax)` into
  0x415f98 by successive `shl 8`), sets the byte position 0x87645c = 4, low = 0x415fa0,
  high-1 = 0x415fa4 = 0x20000, value = 0x415fa8, stores the block base at 0x872440, then
  calls 0x401501 (reads 17 bits into the value) and 0x40136a (frequency init);
- 0x401528 is the arithmetic **decode of one symbol**: `range = high - low + 1`,
  `imul total`, `div` by `(high-1) - low`, i.e. `low + range*cum/total`, then picks the
  interval with 0x401496 and updates low/high. A range coder with 32-bit `imul`/`div`,
  cumulative frequencies at 0x869658, total at 0x86965c, and a 16-bit window (0x10000
  subtracted from low/high/value when low >= 0x10000, 0x4015ba);
- 0x401800.. is the output loop (`cmp 0x415f98,%ecx`, produced < size): a symbol < 0x100
  is a literal, else a match of length `symbol - 0xfd` from the 12-bit ring buffer at
  0x87b0db (`and $0xfff`);
- 0x401458..0x40146a is the **frequency rescale/update** (doubling counters and halving
  totals until a limit; linked lists at 0x869b48/0x6649f8), **not** a Huffman tree -
  the first reading of this code as "adaptive Huffman LHA" was wrong.

Still undecoded: the frequency model's constants (table sizes, rescale limit, the
0x869170 arrays) and how the 4-byte header maps to the output length - block 0 claims
0x200 = 512 while carrying 94,507 compressed bytes, so either the loader feeds the decoder
sub-streams of its own or the field is not a byte count.

**Negative/time-wasting result:** a first run looked hung (100 % CPU, `eip` parked at
0x401458-0x4014c0, 9.4 M hits at 0x401458 counted with a block hook). It is *slow*, not
demonstrably hung: after 150 M instructions it is still inside the first block's decode
loop (`pos` 0x3da0, base 0x201b4230). Two false alarms made the diagnosis worse: 0x87645c
is a byte position, not a pointer (the base is 0x872440), and 0x415fa0 is the coder's
`low`, not an output position. Whether it ever terminates under Unicorn is not established;
plan on porting the coder rather than using the harness as the data server.

### Status at the end of the session

- `re/unpack.py`, `re/unpack_pmodew.py`, `re/emu.py`, `re/ovl.py` present; `ad2.dat`'s
  archive mapped and extracted (36 blocks).
- No goldens, no `web/`, no port code, no write-ups. No frame of the demo proper has been
  seen yet; the single captured frame is the cleared window.
- Nothing compared against DOSBox or real hardware; `AD2.IT` not listened to.

### Next

1. Decode the 0x401762 format: dump the decoded blocks from the harness (hook the return of
   0x401762, or the output buffer via 0x415fa0/0x872440) and write it in JS
   (`web/js/data/ovl.js`) with a node test against those dumps.
2. Reach the demo's frame loop, then a flip-locked clock + goldens like the other demos.

## Session 2 (2026-12-07)

Goal: port the archive decoder to JS with a reference from the original; reach the demo's
frame loop; site shell.

### The decoder, measured

`re/probe.py` runs the demo's own code and records the decoder's state (nothing is
reimplemented there):

- `probe.py init  out.json`    - the model arrays right after StartModel (0x4017e8)
- `probe.py syms  out.jsonl N` - one record per decoded symbol (`sym`, `low`, `high`,
                                 `value`, bit position) plus every literal and match
- `probe.py match out.jsonl`   - the first match: ring position, distance code, start, len,
                                 and the ring contents around it
- `probe.py pos   out.jsonl`   - the value the distance decoder feeds its search
- `probe.py blocks DIR`        - one file per call to 0x401762 (the whole overlay in 41 s)

What the probes established (all measured):

- 0x401762 is called **38 times** for the 36 archive blocks (block 0 = 131072 B out of
  94507 in, block 1 = 768, then 65536 B chunks); each call decodes one whole buffer.
- Block header = **little-endian** u32 output length (block 0: `00 00 02 00` = 131072),
  not big-endian as first assumed.
- Model init after StartModel: freq `freq[0]=0, freq[1..314]=1`, cumulative
  `cum[0]=314, cum[j]=314-j, cum[314]=0` (314 symbols = 256 bytes + 58 match lengths).
  Distance model: `total 28568`, `A[0]=28568`, `A[j]=A[j-1]-10000//(200+j)`, `A[4096]=0`.
- First symbols of block 0: lit 0x80, lit 0x22, match len 60 dist 2 (ring position 4038,
  distance code 1, start 4036). The probe agrees with `re/lzdec.py` on every char-decoder
  state (low/high/value after each symbol) and on that first distance code.

`re/lzdec.py` (`python3 lzdec.py --check /tmp/ad2/blocks`) models the coder in readable
Python. **Status: not exact yet.** Block 0 reproduces the first 62 of 131072 bytes (two
literals + the 60-byte match), then diverges; the model arrays and the char decoder are
right (they match the probe state for state), so the remaining error is in the
distance/ring bookkeeping after the first match. The 23 blocks that decode to full length
show the same kind of early divergence.

### Frame loop attempt

With the archive decoder running entirely inside the emulator, `emu.py` gets past the
overlay, calls `timeSetEvent(period 16)`, and keeps running, but the 8-billion-instruction
run produced **no further captured frames** (only the pre-archive one). The demo's frame
output goes through GDI (`BitBlt` on a window DC) rather than a DirectDraw Blt, which the
harness does not capture yet. So there are still no goldens.

### Not done

The JS port of the decoder (`web/js/data/ovl.js`) and the site shell were not started:
the decoder is not exact yet, so a JS port would only carry over an unresolved bug.

## Session 3 (2026-12-07)

Goal: make the decoder exact, capture frames, port to JS, site shell.

### Decoder: exact for five symbols, then the arithmetic state diverges

`probe.py syms` now records, per symbol, `low`, `high`, `value`, byte position, the bit
mask (0x415f9c), the bit buffer, and the full F/C/Z arrays (0x869170 / 0x86965c /
0x869b48).  Comparing `lzdec.py` against that (`re/lzcmp.py`):

| symbol | original (search index) | model |
|---|---|---|
| 1 | 129 (lit 0x80) | same, state identical |
| 2 | 35 (lit 0x22) | same |
| 3 | 314 (match len 60, dist 2) | same, including the distance code |
| 4 | 3 (lit 0x02) | same |
| 5 | 1 (lit 0x00) | same |
| 6 | 1 (lit 0x00) | model decodes 53 - arithmetic state already differs |

The F/C/Z arrays after every update through symbol 6 are **identical** to the
original's, so the model and both init tables are right; what differs is the arithmetic
state after symbol 5 (model `(27392, 127488, 127315, pos 12)`, original
`(20480, 108544, 108542, pos 13)` - one more byte consumed).  A brute force over all
`(C[a], C[b])` interval pairs with the original's bit stream never reproduces the
original's post-state, so the remaining difference is either the number of bits the
normalization loop consumes or the interval arithmetic of that one symbol.  Not solved.

Ring/bit mapping is settled (from UC_HOOK_MEM_WRITE/READ on 0x87b0db..): literals are
written at `0x87b0db + rpos` with `rpos` incremented first, and a match reads
`0x87b0dc + ((start + k) & 0xfff)` with `start = rpos - distance_code - 1`; the initial
fill is `1 .. 0xfc4 = 0x20`.  That reproduces the demo's first match (`80 22` x30) and
62 of block 0's 131072 bytes.

### Frames: the demo runs, the captures are blank

`emu.py` now presents every frame at `IDirectDrawSurface::Unlock` (and GDI `BitBlt` /
`CreateDIBitmap`).  With that, the harness runs the demo properly: chunked runs of 250 M
instructions advance 0.4 -> 6.7 s of virtual time and capture 2115 "frames", with
`timeGetTime` and `FMUSIC_GetOrder/GetRow` being called ~700/45 times per chunk, i.e. the
demo is in its music-driven frame loop.

But every captured buffer is **all zeros** (`re/gold.py`: 1 distinct byte value, 64000
samples) - at 17 ms and at 1.29 s alike.  So the surface the demo locks is not the buffer
it draws the visible frame into, and the acted-on DIB path (`CreateDIBitmap`,
`CreateCompatibleDC`, `BitBlt`, all imported; there is no `CreateDIBSection`) is not
reached or the frame is written somewhere else.  **No usable golden frames yet.**

### Still not done

JS decoder port (`web/js/data/ovl.js`), site shell, palette emulation (the demo is 8-bit,
so a frame is only viewable in colour once `CreatePalette`/`SetEntries` are stubbed).

## Session 4 (2026-12-07)

Traced `DecodeChar` at instruction level (`probe.py trace`, a new mode that prints
`EIP`, registers and the model state for every instruction in `0x4014c4..0x401646`) and
found the two real bugs:

1. **The decoded symbol is `Z[i]`, taken *before* the update.** `0x40163a` loads
   `Z[search_index]` into ECX, `0x4013f2` saves/restores the caller's ECX, and the shared
   epilogue at `0x4014c4` (`mov %ecx,%eax`) returns it. `lzdec.py` returned `i-1`, which
   is only the same value while the frequency array has not been reordered yet - it
   happens to be right for the first 5 symbols of block 0 and wrong from the first swap.
   The arithmetic itself (interval, normalization, bit reader) was verified identical to
   the original, instruction by instruction, for symbols 1-5.

2. **Ring addressing.** The driver keeps `edx` (write position, starts `0xfc4`) and
   writes at `0x87b0db + edx` after `inc edx`; reads are `0x87b0dc + (edi & 0xfff)` with
   `edi = edx - dist - 1`; the per-block fill at `0x4017ea` covers `0x87b0db+1 ..
   0x87b0db+0xfc3` only, so the top of the ring keeps the previous block's bytes and the
   ring must live across calls (blocks are decoded in the demo's order, duplicates
   included). `lzdec.Decoder.ring` is now shared, `reset_ring()` starts it at zeros.

`probe.py blocks` now also records the demo's call sequence (`sequence.json`: one entry
per `0x401762` call with `n`, `src`, `size` and the `ad2.dat` read offset+length). The
demo makes **38** calls for the archive's 36 blocks: block 18 is decoded twice in a row
and block 17 once more at the very end, which changes the ring leftovers.

### Result (`python3 lzdec.py --check /tmp/ad2/blocks3`)

**33 of 38 calls byte-exact** (131072, 768, 65536x6, 64000x11, 32000, 9600x2, 28012,
14458, 64000x6, 768, ...). Block 0 is 131072/131072, and every block that follows in the
demo's order is exact up to the first double-decode.

Not exact yet: `blk11.bin` (4 bytes differ), `blk18.bin` (28), `blk19.bin` (28),
`blk20.bin` (1251), `blk29.bin` (19). Every remaining difference is a single ring byte:
we produce `0x00` (or `0xa2` in one place) where the demo has `0x20`, i.e. a read of a
slot the demo never wrote after its fill - so the initial content of the ring area
`0x87b0dc+0xfc3 .. +0xfff` must be `0x20` in the demo, not 0. Seeding the whole ring with
`0x20` before the first block leaves the count at 33/38 and the same five files, so the
gap is in what the *previous* calls leave behind, not in the initial fill. Not solved.

Still not started: the JS port (`web/js/data/ovl.js`) - it depends on the decoder being
exact - and the site shell.

## Session 5 (2026-12-09)

Goal: close the last five decoder calls, port the decoder to `web/js/data/ovl.js` with a node
test, find the buffer the demo draws into, palette, site shell.

### The decoder is exact: the fill was one byte short

`re/diag.py` (new) replays each call with per-output-byte provenance (literal / match, ring
index and ring value). Every one of the five remaining differences - `blk11` @3885, `blk18`
and `blk19` @366, `blk20` @75, `blk29` @1322 - was a match read of ring index **`0xfc4`**,
the first slot past the per-call fill, where the model had 0 (or a stale byte) and the demo
had `0x20`.  The fill loop at `0x4017ea` is

```
4017ea: inc %eax
4017eb: movb $0x20,0x87b0db(%eax)
4017f2: cmp $0xfc4,%eax
4017f7: jl 0x4017ea
```

i.e. it stores *before* the compare and therefore writes `+1 .. +0xfc4` (0xfc4 bytes).  The
model's `range(1, 0xfc4)` stopped one short - the same off-by-one appears in the Session 3
note "the initial fill is `1 .. 0xfc4`", which got transcribed as `0xfc3` in code.

Fix (`re/lzdec.py`, `for i in range(1, 0xfc5)`):

```
cd re && python3 lzdec.py --check /tmp/ad2/blocks3
... 38/38 calls exact
```

Ring persistence was re-measured at the same time: decoding every call with a *fresh zeroed*
ring gives the same 38/38, so no call of this archive reads `0xfc5..0x1000` before writing it.
The model keeps the ring shared only because the original's is.

### JS port + node replay test

`web/js/data/ovl.js`: `OvlArchive` (footer/table parse, 36 entries), `BlockDecoder` (bit
reader MSB-first, `SymbolModel` F/C/Z with the rescale at 0x7fff, the static 4096-entry
distance table, the literal/match loop), `DEMO_CALL_ORDER` = the demo's own 38-call order
(0..17, 18, 18, 19..35, 17).  Two port bugs found by the test: `& 0xffffffff` in JS is a
*signed* int32, so the range must be `>>> 0`; and `sequence.json` is indexed by *call*, so
`blk07.bin` is call 7, not archive entry 7.

```
cd . && node web/tools/test-ovl.mjs
... 38/38 calls exact, 36 archive entries, 141 ms
```

### Where the frames are

New probes (`re/findfb.py`, `re/wrscan.py`, `re/base_probe.py`, `re/dd_probe.py`,
`re/dumpbuf.py`, `re/gold_fb.py`) mapped the frame loop's writes:

- The engine renders into the image's `.bss` frame buffer at **`0x7c2a28`** (320x200, pitch
  320).  Dumped as an index image it reads "LIES are filling up my body" - the demo's intro
  text screen (239 distinct values, 9,928 nonzero pixels, 74 ms .. 1.52 s: static).
- Once per frame the demo copies and **dithers** it: routine entered at `0x42401a`, called
  from `0x401187` with `src 0x7c2a28`, `dst 0x20156030`, `ecx 0xfa00` (64,000 bytes); its
  inner loop is `lodsb; add al,ah; jc -> mov al,0xff; stosb` over a mask at `[ebp]` that
  changes per frame.  `0x20156030` therefore changes every frame (256 distinct values, sampled
  at 644 ms .. 6.34 s) and is the buffer that carries the presented picture.
- The DirectDraw surface the demo locks (`0x864d80` -> desc `0x864fa4` -> lpSurface
  `0x2002d000`) is **blank** (1 distinct value) at Unlock and at Blt, and a 12 M-instruction
  write histogram shows no writes into either surface buffer (`0x20017000`, `0x2002d000`).
  `Blt` is called on the primary (this `0x20015000`) with src `0x2002d000`, so the surface
  path only ever blits the blank page in this harness.
- **No palette call exists**: `CreatePalette` (vtable 5), `SetPalette` (31) and `SetEntries`
  are never reached in the whole run (harness now stubs all three and records the entries).
  The demo's 256-colour table is internal and has not been located, so captured frames can
  only be viewed through a grey ramp.

Golden capture: `re/gold_fb.py OUTDIR [N] [SKIP]` with `FBADDR=0x20156030` (the presented
buffer) or the default `0x7c2a28` (the render target); raw 64000-byte index frames plus
`frames.json` (ms + histogram).

### Still not done

The colour table, how `0x20156030` reaches the screen on a real machine, the per-scene readable
port, timeline/seek, site pages.

## Session 6 (2026-12-09)

Goal: find the colour table and how the frame reaches the screen, then capture goldens in colour.

### The demo has no palette API at all - it builds a 32bpp DIB itself

`objdump -p ad2.exe` lists GDI32 imports `BitBlt, CreateCompatibleDC, CreateDIBitmap, DeleteDC,
DeleteObject, GetStockObject, SelectObject` - no palette entry point.  The single
`CreateDIBitmap` call site (0x408966) hands it the `BITMAPINFO` built at 0x4088e6: `biSize 0x28`,
`biWidth 0x140`, `biHeight -0xc8` (top-down), `biPlanes 1`, `biBitCount 0x20`, then 48 bytes
copied from 0x4171dc (`ff/ff00/ff0000` masks + 32 zero bytes).  So the demo converts its 8-bit
frame to 32bpp and Blts that; no palette object is ever involved.

### Frame path, stage by stage (all measured with code/write hooks)

```
0x7c2a28  engine frame (index, 320x200)                     [.bss]
0x423fbc  + signed noise mask from 0x664ee0 (128000 B, window  0x87646c scrolls 0x367/call)
          saturating add; shift from [0x87c119] (1 -> >>1, 3 -> >>3)
0x20156030  dithered frame
0x418abf  crossfade with "previous frame" 0x2011b030 through tables 0x6549f8 / 0x6648f8
0x2012aa30
0x4185b3  copy to the presented 8-bit buffer [0x864d7c] = 0x20000128 (alloc 0xfa00 @0x409e64)
0x4090cb  index -> RGB via 0x864a68[a*3], <<2 per channel
0x865018  320x200x32 DIB (alloc 0x3e800 @0x409e5f) -> CreateDIBitmap + BitBlt
```

Details measured: `0x423fbc` is a hand-written asm loop (`mov (%ebp),%ah` / `sar %cl,%ah` /
`lodsb` / `add %ah,%al` / `stosb`) with the noise table indexed by `0x87646c`, the counter that
0x401180 advances by 0x367 and wraps at 0xfa00.  The noise table is filled at 0x40115c by
0x1f400 calls of `(rand*127)>>7` (+-127) with a byte store at `0x664ee0 + i`.  `0x418abf` is

```
cl = table[arg4*256 + *esi++]        ; table[a*256+b] = round(a*b/255), built by 0x40212b
al = *ebp++                          ; second source
cl += table[(255-arg4)*256 + al]
*edi++ = cl
```

so it is a weighted blend of two index images; `0x6549f8` and `0x6648f8` are the two 255-entry
copies of the same multiply table.  At runtime the table reads back `table[0x80*256+0x80] = 64`
and `table[255*256+255] = 255`, i.e. exactly `a*b/255`.

### The colour table: 0x864a68, a monotonic ramp

`re/pal_probe.py` (new) samples 0x864a68 every chunk: only two distinct tables in 8.4 s - the
all-zero one at 0 ms and the real one from 17 ms on (252 non-zero entries).  It is
`00 00 00` at index 0, `00 04 04` at 4, `<54 a0 94>` at 0x80, `<fc fc fc>` at 0xff: a 256-step
ramp from black to white with a cyan cast.  Since index order is brightness order, the noise
stage is a brightness dither.  0x409d04 loads it from a 768-byte RGB source (R at +2, G at +1,
B at +0) with `<<2` per byte; 0x4010e0 is a 6-bit variant of the same loader (it halves each
byte, clamps at 0x3f, then `<<2`).  Dumped as `pal001.bin` and `web/data/palette.json`.

### The last stage does not work in the harness

* Nothing writes the "previous frame" buffer 0x2011b030 (UC_HOOK_MEM_WRITE over 60 M
  instructions of the frame loop: no writers).
* The fade level passed to 0x418abf stays at 247..255 of 255 (255 @ 626 ms, 250 @ 1746,
  247 @ 2850, 249 @ 3970, 255 @ 5090 ms, then 255 through 8.4 s), i.e. the crossfade is
  almost entirely the (never written, zero) previous frame.
* Consequence at 1122 ms: engine 0x7c2a28 mean 31.8, dithered 0x20156030 mean 43.4, crossfade
  output 0x2012aa30 mean 1.01, presented 0x20000128 mean 0.96 - the on-screen path is 2-3 % of
  the dithered frame, which cannot be what the demo shows.

So the site's frames are the dithered stage 0x20156030 (the picture the demo has built for the
fade) in the demo's own palette, and the README says the post-crossfade frame is not
reproduced.  Where the previous-frame buffer and the level come from is open.

### New/updated tools

```
re/pal_probe.py     OUTDIR [NCHUNKS] [CHUNK]     distinct palettes + the frame at each change
re/frame_probe.py   OUTDIR [NCHUNKS] [CHUNK]     RGB dumps of candidate buffers per chunk
re/capture_site.py  OUTDIR [N] [MINSTEP_MS]      site frames: 0x20156030 + palette 0x864a68
```

`re/capture_site.py` now takes the palette into the PNG and writes `palette.json`;
`EMULOG=0 python3 capture_site.py /tmp/ad2/cap3 150 20` produced 150 frames, ms 608 -> 4767,
median step 21 ms, 6.5 MB, written into `web/data/capture/` + `web/data/capture.json`.

### Still not done

The crossfade stage, a readable per-scene port, timeline/seek, music, the two write-ups.

## Session 7 (2026-12-09)

Goal: close the crossfade gap from session 6 - who fills the "previous frame" buffer, and what
drives the fade level.

### The crossfade is a music-driven fade-in, and the buffer is zeroed every frame

The frame routine at 0x404d3f..0x404e78 is:

```
404d85: push 0xfa00 / push 0x8764f0 / call 0x41872a     ; memset([0x8764f0], 0, 64000)
404dac: call 0x4010b3                                   ; order/row from fmod
404dc4: eax = [0x87654c] (row); level = 0x100 - 4*row
404dd9: if level != 0x100 or [0x87650c] != 1 -> keep, else level = 0
404df4: level += round(A*sin(t*0.5))                    ; clamped at 0xff, no lower clamp
404e38: eax = 0x7c2a28; edx = [0x8764e4]; call 0x401180 ; noise pass -> 0x20156030
404e48: eax = [0x8764f0]                                ; base, just zeroed
404e61: call 0x418abf(base, [0x8764e4], base+0xfa00, level)
404e73: call 0x409d3f(base+0xfa00)                      ; present
```

so `dst = level*0/255 + (255-level)*dithered/255`: the "previous frame" buffer is deliberately
black, and the crossfade is the demo's **fade-in**, `level = 256 - 4*row`.

`0x4010b3` is the whole story:

```
4010b5: push 0x876540 / call _FMUSIC_GetOrder ; [0x876550] = order
4010cb: call _FMUSIC_GetRow ; [0x87c127] = al ; [0x87654c] = row
```

The harness's fmod stub returned `ROW[0]` = 0 forever, so the level sat at 256 -> clamped 255
and the presented frame was black. That was the session 6 "gap": not a missing writer, but a
frozen music position.

### The position now comes from libopenmpt

`re/itclock.py` (new) loads `AD2.IT` through `libopenmpt.so` (ctypes), walks every
(order, row) with `openmpt_module_set_position_order_row` and records
`openmpt_module_get_position_seconds`, then inverts that into `at(ms) -> (order, row)`.
Measured: 2017 positions, duration 279.9 s, 0 ms -> (0,0), 5 s -> (0,16), 30 s -> (1,32),
60 s -> (3,53). `emu.py`'s `_FMUSIC_GetOrder`/`_FMUSIC_GetRow` now return that position at
`CLK['ms']` (`ITCLOCK=0` restores the fixed ORDER/ROW).

Note: libopenmpt's `set_position_order_row` returns 0 even when the seek works, so the walk
ignores the return value and checks where the module landed.

### Result: the picture fades in over the first pattern

Presented buffer `[0x864d7c]`, mean of 255:

| ms | row | level | mean | max |
|---|---|---|---|---|
| 626 | 2 | 250 | 0.18 | 2 |
| 2850 | 9 | 211 | 7.24 | 44 |
| 5090 | 16 | 192 | 10.46 | 63 |
| 9539 | 30 | 135 | 20.35 | 121 |
| 11778 | 37 | 99 | 26.30 | 156 |
| 16227 | 51 | 61 | 32.92 | 195 |
| 18466 | 59 | 15 | 40.61 | 240 |
| 20481 | 1 (order 1) | 10 | 42.89 | 253 |

The first pattern is ~20 s long (~320 ms per row in libopenmpt's timing), so the intro fades in
over it; the frame at 20.5 s is the full-brightness "LIES are filling up my body" screen.

### Site capture, redone from the presented buffer

`re/capture_site.py` now reads `[0x864d7c]` (the buffer the demo presents) instead of the
dithered stage, with the palette at 0x864a68:

```
EMULOG=0 python3 capture_site.py /tmp/ad2/cap4 150 133
... 150 frames, ms 0 -> 20730, 5.3 MB
```

written into `web/data/capture/` + `web/data/capture.json` (+ `palette.json`). The frames are
~133 ms apart (the fade is slow, so 7.5 fps of captures is enough to show it); the player uses
the recorded times.

### Still not done

The readable per-scene port, timeline/seek, music playback (the module is only read for the
position), the two write-ups.

## Session 8 (2026-12-09)

Goal: find out what the 38 archive blocks are, and start the readable per-scene port.

### The blocks are the demo's pictures

Hooking the decoder call `0x401762` (EAX = block, EDX = destination) on a fresh run logs all
38 calls before the first frame. The destination is `0x401876(index, EAX = dest)`; the
`0x40a8fe` call between two decodes is just `putchar('.')` (EAX = 0x2e) and preserves EDX, so
the destination seen at each decode is the one set before the previous dot. Measured map
(call, archive entry = call except after the duplicate, output bytes, dest):

```
 0  0   131072 0x006055f8      6  6   65536 0x00762a28     17 17  64000 0x006d9a10
 1  1      768 0x2000fb30      7  7   64000 0x0068b810     18 18  32000 0x006ca010
 2  2    65536 0x007d2a28      8  8   64000 0x007e2a28     19 18  32000 0x006d1d10
 3  3    65536 0x00792a28      9  9   64000 0x007a2a28     20 19  19318 0x00876564
 4  4    65536 0x007f2a28     10 10   64000 0x007c2a28     21 20  64000 0x006aac10
 5  5    65536 0x00843a28     11 11   64000 0x007b2a28     22 21  64000 0x006ba610
 ...                          12 12   64000 0x00782a28     23 22  28012 0x006842e0
                              13 13   64000 0x00772a28     24 23  14458 0x006e9a10
                              14 14   65536 0x00812a28     25 24  64000 0x0069b210
                              15 15   64000 0x00822a28     26 25  64000 0x00743328
                              16 16   64000 0x00802a28     27 26   9600 0x006ed4a8
                                                           28 27   9600 0x006f1fa8
                                                           29 28   9600 0x006efa28
                                                           30 29  64000 0x00752d28
                                                           31 30    768 0x2007d838
                                                           32 31  64000 0x00723928
                                                           33 32  65536 0x00733328
                                                           34 33  65536 0x00703f28
                                                           35 34  64000 0x00713f28
                                                           36 35  64000 0x006f4528
                                                           37 17  64000 0x2007e030
```

Rendered as 320x200 / 256x256 greyscale (Pillow) the 64,000-byte ones are the demo's pages
(starfield, portrait, the two-women photo, and all the text screens) and the 65,536-byte ones
are 256x256 textures (plasma, radial sun, blobs, stars, a photo). The two 768-byte blocks are
6-bit palettes: `0x864a68` (the RGB table `0x4090cb` expands with) is exactly
`4 * entry1` with the channels swapped (`out[3i]=4*in[3i+2]`, `out[3i+1]=4*in[3i+1]`,
`out[3i+2]=4*in[3i]`), 768/768 bytes. So the page shown by order 0 is entry 10, the "LIES are
filling up my body" screen, at `0x7c2a28`.

### One hand-written loop per music order

After the load (`0x40488f..0x404d3f`) the demo has a block of code per order. The first one
(`0x404dac..0x404ed9`) is the whole of order 0: level = `256 - 4*row + trunc(10*sin(t/2))`,
noise pass on `0x7c2a28` (mode 1), crossfade over the zeroed `0x8764f0`, present, `t += 0.2`.
Each later block repeats that with its own page buffer and extra calls (`0x41a0e0`,
`0x4027e6`, `0x41b4a0`, `0x419a75`, ...), i.e. each order has a different effect.

### The noise table is a Watcom rand() LCG

`0x423fbc` walks 128,000 bytes at `0x664ee0` (window `0x87646c += 0x367`, reset to 0 at
`0xfa00`). A write hook on that range showed one writer, `0x40116f`, filling it from
`0x409efa` = Watcom `rand()`:

```
seed = seed * 0x41C64E6D + 0x3039     mod 2^32
rand() = (seed >> 16) & 0x7fff
```

the fill stores `rand() >> 7` (bits 23..30 of the seed). Starting from the RTL's seed 1 the
generator reproduces the dumped table 128,000/128,000 bytes. (The seed was recovered by
inverting the LCG from the dumped bytes, then turned out to be 1: the demo never calls
`srand`.) The fill writes one byte past the end, at `0x6842e0`, which is where archive entry
22 is loaded; indices 0..0x1f3ff are the table the noise pass reads.

The noise pass itself (three code paths, mode `[0x87c119]`): sign-extended byte, arithmetic
`sar` by 1 (mode 1) or 3 (mode 3) or by CL (mode 0), saturating add to the index. Measured
exactly on three dumped dithered buffers.

### The fade table is a float formula, not integer

`0x40212b` builds 0x6549f8 as `flds 255.0; fild a; fdiv; fild b; fmul; call 0x40a698;
fistpl`, so `table[a*256+b] = trunc((a/255)*b)`. All 65,536 entries match that in double
precision; plain `a*b/255` differs on 12 entries, all exact multiples (e.g. 147*85 = 49*255,
table 48). `0x40a698` is the truncation helper used before every `fistpl` here, which is also
why the level sine is truncated, not rounded (level 251 at t 6.6: `10*sin(t/2) = -1.58`).

### frame_oracle.py

`re/frame_oracle.py` hooks the present call `0x409d3f` and dumps the buffer in **EAX** (Watcom
passes that argument in a register; the stack at the entry is the return address and unrelated
data). Reading `[0x864d7c]` instead gives the *previous* frame - that cost one debugging round
and is why the first 40-frame set looked lagged by one. It also hooks `0x423fbc` to record the
noise window offset the frame used (the recorded `0x87646c` is already post-increment, and the
reset to 0 loses the remainder, i.e. exactly one frame in the 50-frame set).

### Result

```
EMULOG=0 SKIP=35 python3 frame_oracle.py /tmp/ad2/frames 50     # 50 frames, 0..16,301 ms
cd . && node web/tools/test-scene0.mjs
window step: 50/50 exact
level formula: 50/50 exact
50/50 frames exact, 41 ms
```

50 presents sampled every 35th present, tracker rows 0..52, level 255..43, all byte-identical.
A second set (`START=350 SKIP=1`, 120 consecutive presents from 3.4 s) is stepped with the
scene's own state (level from the row, window and float32 t advanced by the scene) and prints
`stateful run: 120/120 frames exact`, which is the path a player would take.
`node web/tools/test-ovl.mjs` still prints 38/38 calls exact. The site player still plays the
captured frames: the port is not wired into it, and orders 1+ are not ported.

## Session 9 (2026-12-09): order 1's chain, and the port in the player

### Probe: what the order-1 crossfade actually blends

The first read of `0x404ffe..0x405047` said "level, `[0x8764f0]`, `[0x8764e4]`, `[0x8764f0]+0xfa00`"
and I took the pushed immediate for an address. It is not: `ff 35 f0 64 87 00` is
`push dword ptr [0x8764f0]`, i.e. the *pointer* `0x2011b030`, the same buffer order 0 zeroes.
A hook on the crossfade entry (`0x418abf`) at order 1 row 8 read the pushed arguments off the
stack: `(0x2012aa30, 0x20156030, 0x2011b030, 38)`, and the function's prologue maps them to
`esi = arg1` (read with `lods`), `ebp = arg2`, `edi = arg3` (written with `stos`). So order 1
reads `0x2012aa30` (``arg1``) and writes `0x2011b030` (``arg3``) - the opposite of order 0,
where arg3 is `0x2011b030 + 0xfa00`. The destination is the presented buffer: the present call
at `0x40504f` does `mov [0x8764f0],%eax; call 0x409d3f`.

Models tested against the 45 captured order-1 frames (``START=2150 SKIP=10``), all 0/45:
fade of the page alone (first diff byte 15), blend with a *static* first source dumped at one
frame (first diff 105 at that frame, later frames differ from byte 0). Cause: the warp rewrites
`0x2012aa30` every frame - a `UC_HOOK_MEM_WRITE` hook on that buffer counts 448,000 writes in
73 ms of demo, every one at `0x41b4d6`, i.e. 7 frames x 64,000 pixels from inside `0x41b4a0`.
That is why a dumped base cannot work: the tunnel frame is new on every present.

### The four routines (disassembly of `dgroup.bin`, VA 0x415000+)

- `0x41b4a0(dst, src)`: 64,000 iterations,
  `ax = word[0x5178b8+3*i]`; `ah += byte[0x5177b8+ah]`; `idx = (v<<8)|u`;
  `dst[i] = src[dword[0x5466b8 + 4*idx]]`. Polar warp: `0x5178b8` is a 320x200x3
  (angle, radius, x) map, `0x5466b8` a 256x256 dword table of source offsets, `0x5177b8` the
  256-byte per-row offset table.
- `0x4027e6`: refills `0x5177b8+1 .. +0x100` with `trunc([0x86510c])` - a flat scroll. The
  sibling entry `0x402811` fills the same table with `trunc(sin(i/20 + t/20)*arg/...)`.
- `0x41a0e0(dest)`: `esi = [0x8764ec] + (0x578 - [0x41a0c2]) + 320*([0x41a0c0]>>1)`, then
  `rep movsl` of 0xfa00 bytes (wrap at 0xfa00, one fixup) into `dest`; then `0x41a428`
  (`[0x41a078] -= 8`, `[0x41a07c] += 4`) and `0x41a1ba`, a rotozoomed band of the page at
  `0x762a28` written five scanlines per texel row (`+0x280`, `+0x3c0`, `+0x500`, `+0x640`,
  `+0x780`), 16.16 steps from the word tables at `0x842928`/`0x863a28`, column map at
  `0x843a28`, row range clamped by `[0x41a080]`..`[0x41a084]`.
- `0x419a75(x, y, w, h, zoom, src, dst)`: scaled blit, clipped to 320x200; order 2 zooms entry
  14 (`0x812a28`) into `0x8764e4` (`0x405314`, `0x405464`), then clears with `0x41872a`,
  blurs with `0x41a454` (3x3 average of the four neighbours) and adds the 80x50 sprite at
  `0x41a500` (`0x41a487`).

So order 1 = `dst = blend(tunnel, dither(page 10), level)` with
`level = 4*row + trunc(30*sin(t))` and `t` frozen at 421.2073 for the whole order (the timer
that advances `0x8764b0` is not the one order 1 runs), and the tunnel = polar warp of
`0x41a0e0`'s scratch. Porting it needs the tables generated (`0x402477` builds the polar map
and the 0x5466b8 table from `atan2`/`sqrt`/`sin`/`cos`; `0x402439`/`0x402875` build the sine
tables) and the scratch composition - deliberately not shipped as dumped tables.

### The player's present clock, measured

Order 0 presents twice per 19 ms tick (delta pattern 17, 2 ms), so with `k = floor(ms/9.5)`
the harness's consecutive presents 350..469 at 3,326..4,464 ms come out exactly. Added to
`web/tools/test-scene0.mjs`:

```
node web/tools/test-scene0.mjs                      -> port clock (present k at k*9.5 ms): 50/50 frames exact
FRAMEDIR=/tmp/ad2/frames-seq node web/tools/test-scene0.mjs -> port clock: 120/120 frames exact
```

so the site player can seek by recomputing `t = ts[k]` (float32 sum of 0.2), `window =
advance^k(0)` and the row instead of replaying. Measured over 0..16.3 s only; the cadence
between 16.3 s and the order change at 20.4 s is not sampled.

### Port wired into the page

The player has two sources behind buttons: the captured frames (default) and "JS port, order
0". The port loads `web/data/order0/page.bin`, `palette.bin` (written by
`re/mkorder0data.py` through `web/tools/mkorder0data.mjs`, i.e. by the ported decoder) and
`itpos.json` (order-0 rows from libopenmpt). It renders with `Order0Scene.fromBuffers` and
`dither`/`crossfade`, and shows the present number, row, level and t. No browser test was run
(no Chrome on this machine; the snap Firefox BiDi tools others use were not set up here).

## Session 10 (2026-12-10): the order-1 band made exact, and the order-2 chain

### What the rotozoom band (0x41a1ba) actually does, line by line

Three mistakes, each found by diffing registers instead of pixels:

1. **The guard.** `0x41a2f0: cmpl $0xfffe0000` is dead code: `0x41a2fa` compares the same
   global again and its flags are the ones `jg` at `0x41a304` tests. So a row is drawn when
   `D > 0x20000`, not when `|D| <= 0x20000`. (With the second reading the loop divides by zero
   at row 110 of every call - `D = A*110 - r*A` passes exactly through 0 there - which is a
   good sign the reading is wrong.)
2. **D is not `A*110`.** `0x41a20b: add %eax,0x41a094` adds `(-sin(c0)) << 6`, so
   `D = cos(c0)*110 - sin(c0)*64`. At c0 = 509 that is -900,900 + 10,368 = -890,532, and the
   first drawn row (d0 = 38,400) has D = 133,218.
3. **The idiv dividend at 0x41a311 is a shld-only 64-bit pair**: `shld $16,%eax,%edx` with no
   `shl $16,%eax` (the 0x419a75 blit has both). For span = -(row1-row0)<<16 = -1,245,184 the
   pair is 0xFFFFFFED_FFED0000 = -77,310,656,512, not -81,604,378,624.
4. **ebx's top half** comes in through `ror $16` + `xor %ax,%ax` + `or %eax,%ebx`
   (0x41a34a-0x41a35d): ebx = (bits 16..31 of step*B) << 16 | cl << 8 | bl.
5. **0x41a428 runs after the band**, not before: the band uses 0x41a078/0x41a07c as they stand
   when 0x41a0e0 is entered (-290 / 320 at present 2155).

Everything else in the port was already right (the copy, the sin/cos/warp tables, the word
table from block 5 through 0x4045da's transform, texture = block 6, page = block 7).

How it was checked: `re/rowprobe3.py` hooks 0x41a3af (the first inner-loop instruction) at
present 2155 and records ecx/ebx/ebp/esi at every column of every drawn row - 95 rows x 320 =
30,400 registers. The port reproduces all 30,400. `re/rowdump.py` dumps the 64,000-byte
scratch frame at the 0x41a0e0 entry and after the rows with d0 = 38,400/38,080/37,120; run
from that entry frame the port's band is 0 bytes different after each of them.

```
cd re && PRESENT_TARGET=2155 python3 rowprobe3.py        # column-level registers
cd re && python3 rowdump.py /tmp/ad2/rowdump              # entry/after-row frames
PROBE=/tmp/ad2/o1probe FRAMEDIR=/tmp/ad2/frames-o1seq node web/tools/test-scene1.mjs
```

### The order-2 chain

The present call's return address says which loop presented a frame: 0x404e78 (order 0),
0x405059 (the 0x404efe loop, order 1), 0x40523c (0x4050cf), 0x40533d (0x4052b2, order 2),
0x4054ca (0x4053ad). The 0x4052b2 loop runs

```
0x41872a(dst, 0xfa00)      clear (rep stosd, len >> 2 dwords)
0x41a454(0x7b2a28)         blur in place: p[i] = (p[i-1] + p[i+1] + p[i-320] + p[i+320]) >> 2
0x401180(page, dst)        the same noise pass as the other orders
0x419a75(160, 100, 0x812a28, dst, 0xfac80000)   only when row == 0 and [0x87650c] == 1
present(dst)
```

and the next loop (0x4053ad) repeats it with `((row << 6) - 0x538) << 16` every frame plus a
second `0x0ac80000` blit on the first row 0. Both are in `web/js/effects/zoom.js` and
`web/js/scenes/order02.js`.

`0x419a75` is a 16.16 blit with a self-relocating argument block: the half-extent is
`((0x03200000 - zoom) << 16) / 0x03200000`, then `>> 28` (the `sar %cl` at 0x419acf takes its
shift count from the byte 0x2c at 0x419a2c, i.e. the last byte of the `mov 0x2c(%esp),%eax`
before it, masked to 12), and the sample step is `floor(0x800000 / extent)` with a 16.16
accumulator. Sources are 256 bytes per row; the destination add saturates.

`0x41a487` adds the 80x50 sprite at 0x41a500 (the code is its buffer) with saturation, and
0x41a4b6 fills it from byte 0 of every fourth byte of a 320-wide image - the order that uses
them tiles copies of the frame's own subsample across the screen as the row grows (0x405e8b+).

## Session 11 (2026-12-10): order 2 exact, sprite primitives verified, player wiring

**Order 2's frame is fully accounted for.** The chain is clear (`0x41872a`) -> blur in place
(`0x41a454`) -> dither the page with the noise table (`0x401180`) -> zoom archive entry 14
(`0x419a75`) -> present, and the zoom runs on *every* frame: `0xfac80000` only when
`[0x87650c] == 1 && row == 0`, otherwise the `0x407bc6` branch computes `(200 - 24*row) << 16`.
19 of the 19 dumped presents (5656-5674) are byte-exact, `cd web && node tools/test-order2.mjs`:

    blur (0x41a454): 19/19 frames exact
    archive entry 14 (65536 bytes) vs the dumped 0x812a28 prefix: 0 bytes differ
    window at the first dumped present: 0x6ce0
    dither + zoom (0x401180 + 0x419a75): 19/19 frames exact

Two things made this look like "another writer" for a while, both in my probes, not the demo:

1. the blit's source is 256 bytes per row and it walks 256 rows, so it reads 65,536 bytes -
   all of entry 14.  `o2probe.py` dumped 64,000, so the last rows of the square read past the
   dump (nothing there in JS -> NaN -> 0), which showed up as ~465 differing pixels in rows
   192-195 and hid the fact that everything else already matched;
2. the residual diagnostics did `noise.map(b => (b << 24) >> 24)` on a `Uint8Array`, whose
   `map` returns a `Uint8Array` again and wraps the negatives back to 0..255.  Every window
   then looked wrong (best 49 %).  `dither()` itself was always right; the ad-hoc probes were
   not.  The measured [0x87646c] at the first dumped present is 0x7047, one `0x367` step past
   the 0x6ce0 that frame used, which is what `window.bin` in the probe now pins down.

The noise table was never rebuilt per scene: the 128,000 bytes at 0x664ee0 dumped at present
5656 are identical to `watcomNoise()` (checked byte for byte), so the LCG seed stays 1.

**Sprite primitives.** `re/spriteProbe.py` calls the routines directly with a ramp:

* `MODE=mask` `0x41a4b6(0x68b810)` -> 4,000 bytes at 0x41a500: `spriteFromMask`, 0 bytes differ;
* `MODE=add` `0x41a487(dst)` -> 64,000 bytes: `addSprite`, 0 bytes differ.

**Sprite/mosaic order (`0x405e8b`) - mapped, not ported.** Its loop is
`0x41996c` (a table-driven warp copy through the word tables at 0x5885f8 and 0x6055f8, with a
saturating `add %bh` variant), `0x41f11b`, `0x4028c3`, a crossfade `0x418abf` with noise mode 3
(`0x87c119 = 3` at 0x405d0c), then dither into `[0x8764f0]`, `0x41a4b6` on that copy and 13
`0x41a487` adds gated by the row `[0x87654c]`, the first unconditional and the rest at

    0xbb80(48000) >2, 0xf0(240) >15, 0xbc70(48240) >18, 0x78(120) >25, 0xbc70 >26,
    0x5dc0(24000) >31, 0x5eb0(24240) >34, 0x2e7c(11900) >47, 0x8d7c(36220) >50,
    0x2ef4(12020) >56, 0x8df4(36340) >58, 0x5e78(24120) >61   (offsets in bytes of the frame)

then `present` at 0x40607c.  Porting it needs those three routines plus frames from that order;
a harness run has to reach it (it is far past present 6000) so nothing of it is verified yet.

**Player.** `web/js/player.js` has three port modes behind the buttons (order 0, 1, 2) and a
scene seek: order 0 stays a pure function of the present clock, orders 1-2 replay from the
order's first present with the measured per-present row and noise window from
`web/data/scenes.json` (`web/tools/mkscenes.mjs`).  `node web/tools/test-player.mjs` passes
(capture source + all three ports, seek and determinism; `cdp.mjs` now disables the HTTP cache,
which had been serving a stale `player.js`).

## Session 12 (2026-12-12): order 3's tiling stage exact, the missing plate found

Goal: make the sprite/mosaic order's tiling stage (`0x405e8b`) exact against dumped frames.

**The loop, from the disassembly** (`objdump -D -M intel`, AUTO section; the overlay code sits at
its own VAs, so no mapping is needed):

```
405e67: 0x41996c(...)                 warp copy into [0x8764f0]
405e80: 0x401180(page, frame)         dither, mode 3 (0x87c119 = 3 at 0x405d0c)
405e8b: 0x41a4b6(frame)               fill the 80x50 sprite at 0x41a500
405e99: 0x41a487(frame)               add it, unconditional
405ea1..405fef: 12 more 0x41a487 adds, `cmp [0x87654c], N / jle` gates
405fef: if [0x876550] != [0x8764cc] and row >= 0x30: (row - 0x30) << 4, 0x418781(frame), [0x87650c] = 1
40603e: if the same and row == 0: 0x418781(frame, 0xff)
40605a: 0x41873d(frame + 0x6a88, 0x6efa28, 0x2580)   add the text plate, saturating
40607c: present(frame)
```

The 13 gate values are exactly the ones in `web/js/scenes/order03.js`: `0xbb80(48000) >2`,
`0xf0 >15`, `0xbc70(48240) >18`, `0x78 >25`, `0xbbf8(48120) >26`, `0x5dc0 >31`, `0x5eb0 >34`,
`0x2e7c >47`, `0x8d7c >50`, `0x2ef4 >56`, `0x8df4 >58`, `0x5e38(24120) >61`.  Session 11's
list was wrong in two places (`0xbc70 >26` is `0xbbf8`, and `0x5e78` is `0x5e38`); the
registers in that list also read the wrong bytes.

**The extra writer was a text plate, not text drawing.** After the tiles, `0x41873d(dst, src, n)`
adds `src[i]` to `dst[i]` with saturation.  The source is 0x6efa28, a 9,600-byte (320x30) plate
of a text banner, and the destination is `frame + 0x6a88` - not a row boundary (27272 =
85*320 + 72), so the plate's band is sheared: frame row 85 + k from x 72 + k.  The plate is not
built in this loop; `0x404b40` loads six 0x2580-byte buffers (`0x6ed4a8`, `0x6efa28`,
`0x6f1fa8`, ...) once at startup and this order always adds the one at 0x6efa28.

Measured on the 20 dumped presents (9996-10015, tracker rows 0, 1 and 2): applying the 13 adds
to the dumped `pretile.bin` reproduces every byte the presented frame changes - nothing our adds
change is wrong, and the frame changes 1580 `0x6a88`-band pixels more.  Solving the plate from
`frame - (pre + tiles)` gives 0 inconsistent bytes across the dumps.  The run that dumps the
plate itself (below) has one distinct 9,600-byte value in all 20 presents, so it is constant for
this part of the order.  When the plate is recovered from the frames, the pixels that saturate
in every present (112 of 9,600) cannot be read; `re/mkorder3data.py` writes them as 255, which
saturates the same way, and the 20/20 result below uses the exact dump instead.

**Result.** `cd web && PROBE=/tmp/ad2/o3probe node tools/test-order3.mjs`:

    mosaic presents dumped: 20
    rows dumped: 0, 1; tiles in the table: 13
    sprite 0x41a4b6: 20/20 exact
    13 adds 0x41a487 + plate 0x41873d: 20/20 frames exact

(`web/tools/test-order3.mjs` used to fail to load at all: `web/js/scenes/order03.js` imported
`'../js/effects/zoom.js'`.  Fixed.)

The plate ships as `web/data/order3/strip.bin`, written by `re/mkorder3data.py` from the probe
dump (`pNNNNN/overlay.bin` when the dump has it, else recovered from the frames as above).
`re/o3probe.py` now dumps `overlay.bin` and records `[0x8764cc]` as `cur` in `meta.json`;
the run into `/tmp/ad2/o3probe2` (20 dumps, presents 9996-10015) gave one overlay for all of
them, and `strip.bin` is that value (the leftover 255 fill of the recovered version differed in
112 always-saturated bytes).  `meta.json` also shows `[0x8764cc] == [0x876550] == 9` throughout,
which is why the 0x40600d brightness pass never ran in these presents.

**Still open for this order:** the warp/crossfade before the tiling (`0x41996c`, `0x41f11b`,
`0x4028c3`, `0x418abf`) and the brightness pass at 0x40600d..0x406057.  Both need frames from
rows past 2, which the probe has not reached (it reached presents 9996-10015 only).  The order is
not wired into `web/js/player.js` yet.

## Session 13 (2026-12-12): order 3 complete - warp, dither, brightness, plate, all exact

Goal: close the rest of the sprite/mosaic order (`0x405e8b`) - the warp, the dither, the
brightness pass - and wire the order into the player.

**The loop's real call list.** The session 12 note listed `0x41f11b` and `0x4028c3` as part of
this order; they are not. Those two are called at `0x405c7b` / `0x405c86`, which is the *previous*
order's tail (it ends by setting the order-3 state at `0x405cf8`: `[0x865110] = 0x7d2a28`,
`[0x865114] = [0x8764ec]`, `[0x87646c] = 0`, `[0x87c119] = 3`, `[0x87650c] = 0`,
`[0x8764ac] = 0.05`). Order 3 itself is only:

```
405d36  sine/cosine block -> [0x8764a0], [0x876498], [0x876494], 0x419a12..0x419a14
405d3b  ... (0x4010b3 only for the music position)
405e67  0x41996c(src [0x865110], dst [0x865114], three unused args)
405e80  0x401180(page, frame)              noise mode 3
405e8b  0x41a4b6(frame) -> sprite 0x41a500
405e99..405fef  13 gated 0x41a487 adds, then the 0x40600d brightness pass
40605a  0x41873d(frame + 0x6a88, 0x6efa28, 0x2580)
40607c  present(frame)
```

**The warp `0x41996c`, decoded.** `esi = [0x865110]`, `edi = [0x865114]`, `ebp` starts at
`0xfaa0` (= 100 * 640 + 160, the middle of the map), +1 per pixel, +0x140 after each of the 320
pixels, so `ebp` advances one 640-wide map row per output row:

```
bx  = word[0x5885f8 + 2*ebp]                 the 640x400 word map
bx  = (bx + dh:dl) & 0xffff                  the byte pair 0x419a12:0x419a13
ax  = word[0x6055f8 + 2*bx]                  65,536-word table = archive entry 0
ah += dl; al += dh                           two independent byte adds
dst[i] = src[ax]                             movsb, no saturation: 0x4199e8 is dead code
```

`0x5885f8` is a **640x400 word map built once** by `0x40219a` (called from `0x404c6d` in the load
path, not per frame); `0x6055f8` is where the archive decodes entry 0, i.e. the second table is
the port's own `OvlArchive.decode(0)`, checked here at 0 bytes differ. The sibling `0x4198cc`
takes an extra index offset and plain-copies; order 3 uses `0x41996c`.

**The two scroll bytes.** Walking the x87 stack of `0x405d36..0x405e29` symbolically (only *,
+, /, fsin, fcos on t; `0x40a698` is frndint with round-to-zero before every `fistpl`) gives

```
m0 [0x8764a0] = trunc(50*sin(t/3) + 50*cos(t/4))
m1 [0x876498] = trunc(90*sin(t) + 90*cos(t/2))
m2 [0x876494] = trunc(30*sin(t/2) + 70*cos(t/3))
dl 0x419a13   = trunc(64*sin(t/3) + 128*cos(t/2))     & 0xff
dh 0x419a12   = trunc(80*sin(t/3) + 64*cos(t/4))      & 0xff
d2 0x419a14   = trunc(128*sin(t) + 128)               & 0xff   (not read by 0x41996c)
```

with the arguments the loop pushes for the *sibling* warp: `0x280*m2 + m0`, `0x280*(m1>>1) + m2`,
`0x280*m0 + m1`. `[0x8764b0]` (t) is **0 on all 700 dumped presents**, so the scroll is the
constant 64:128 there and the frame does not move; the formulas are still in the port
(`warpParams`) and match every dump.

**The dither window.** `0x401187` adds 0x367 after each pass and sets `[0x87646c]` to **0** when
it reaches 0xfa00 - a reset, not a modulo - so the offset runs 0, 871, 1742, ... and starts over
after 74 passes (73 * 871 = 63,583, the 74th crosses 0xfa00). The dumped value is one step past
the window the frame used.

**Brightness pass, measured.** `0x405fef`: `[0x876550] != [0x8764cc]` and row >= 0x30 adds
`(row - 0x30) << 4` and sets `[0x87650c] = 1`; the `0xff` add needs that flag plus row 0 (via the
`0x407c84` path). With 700 dumped presents (rows 0..56) the rows 48..56 exercise the first case:
`flag 0x87650c: 700/700`, and every frame stays byte-exact, so the levels are right.

**Result** (`re/o3probe.py` extended: it now dumps `mosaic.bin` 65,536 bytes, `prebright.bin`
at the brightness decision, `tab1.bin`/`tab2.bin` once, and per present `win`, `t`, `dh`, `dl`,
`d2`, the three args and the buffer pointers):

```
cd web && PROBE=/tmp/ad2/o3probe5 node tools/test-order3.mjs
archive entry 0 (131072 bytes) vs tab2.bin: 0 bytes differ
warp1.bin vs the probe dump: 0 bytes differ
warp2.bin vs the probe dump: 0 bytes differ
mosaic presents dumped: 700
Order3Scene (archive entry 2 + warp1/warp2/strip): 700/700 frames exact
rows dumped: 0 .. 56
warp source is archive entry 2: exact
warp 0x41996c: 700/700 pages exact
dither 0x401180 mode 3: 700/700 frames exact
sprite 0x41a4b6: 700/700 exact
13 adds 0x41a487 + brightness + plate 0x41873d: 700/700 frames exact; flag 0x87650c: 700/700
```

The warp's source page is **archive entry 2** (`0x7d2a28`), not a per-frame buffer, so nothing
of the order depends on probe-only data except the map `warp1.bin` (the `0x40219a` builder is
not ported; the map is constant) and the plate `strip.bin`.

**Assets and wiring.** `web/data/order3/`: `source.bin` (mkscenes, archive entry 2), `warp1.bin`
and `warp2.bin` and `strip.bin` (`re/mkorder3data.py`). `web/js/scenes/order03.js` has
`warpPage`, `warpParams`, `ditherPage`, the tile/strip/brightness functions and `Order3Scene`;
`web/js/player.js` and `web/index.html` have a fourth port mode, driven by
`scenes.order3 = {first: 9996, ms, row, win, glow}` (700 presents, written by
`web/tools/mkscenes.mjs` from the probe meta). `node web/tools/test-player.mjs` passes with the
order-3 mode (frame not blank, seek moves the present and changes the frame, replay
deterministic, no console errors).

**Still open.** Orders after order 3, timeline/seek over the whole demo, music playback.  (The
map builder `0x40219a` was ported in session 14.)

## Session 14 (2026-12-13): the map builder 0x40219a, the player's all-orders timeline, order 4's
## loop

Goal: port the warp map builder, run the ported orders on one timeline, and start the next order.

### 0x40219a is a formula, and its angle is a float32

The map is 640x400 words at 0x5885f8, written once at load (0x404c6d).  The builder is two loops,
y = 0..0x18f and x = 0..0x27f, and per pixel:

```
ratio = 1.6 * (320.01 - x) / (200.01 - y)          fild x; fsubr 320.01; fild y; fsubr 200.01;
                                                    fdivp; fmul 1.6
angle = atan(ratio) * 40.7436 * 2                   fld1; fpatan; fmul; fmul; fstp dword [ebp-8]
if y > 200: angle = angle + 256                     fadd dword 256.0, then fstp dword again
r     = sqrt(1.6*(200-y)^2 + (320-x)^2)
v1    = trunc(r + sin(angle*0.5/8.17))
v2    = trunc(v1 + 45*exp(1.2 - r/260)) & 0xffff    exp = 0x40a6be (f2xm1/fscale)
v3    = trunc(v2 + 10*sqrt(1000*sin(exp(1.2 - r/25))))
word  = trunc((v3 << 8) + angle) & 0xffff            store dx at 0x5885f8 + 2*(0x280*y + x)
```

Constants (all doubles unless noted): 0x4152cc 1.6, 0x4152d4 40.7436, 0x4152dc 2, 0x4152e4 0.5,
0x4152ec 45, 0x4152f4 1000, 0x4152fc 10, 0x415304 320.01, 0x41530c 200.01, 0x415314 **dword**
256.0, 0x41531c 8.17, 0x415324 260, 0x41532c 1.2, 0x415334 25.  `0x40a698` is the truncation
helper (set the control word's rounding bits to truncate, `frndint`, restore) and is called before
every `fistp`; `0x40a6be` is Watcom's `exp`.

Two details matter and both are in the port (`buildWarpMap()` in `web/js/scenes/order03.js`):

1. **the angle is rounded to float32** by `fstp DWORD PTR [ebp-8]` before every later use
   (0x4021e0, and again after the +256 store at 0x4022fc).  In double precision row 312, column
   468 gives 91.999990478 and truncates to 91; the demo's float32 is exactly 92.  Without the
   `Math.fround` that one word in 256,000 is one too low.
2. at the centre `sin(exp(1.2 - r/25))` is negative (r < 1.4), `fsqrt` returns NaN and `fistp`
   stores 0x80000000, so the high byte is 0 there.  `truncI32` models the same.

```
cd web && PROBE=/tmp/ad2/o3probe5 node tools/test-order3.mjs
... buildWarpMap (0x40219a) vs warp1.bin: 0 bytes differ
... Order3Scene: 700/700 frames exact   (all other checks unchanged)
```

So order 3 no longer needs `warp1.bin` as an input; the asset stays because the test and the
player still load it, and it is the reference the builder is checked against.

### The player runs orders 0-3 on one timeline

`web/js/player.js` has a fifth mode, **JS port · all orders**.  It builds the four port objects and
a list of [start, duration) spans: order 0's 2106 presents at 9.5 ms (20007 ms), then orders 1, 2
and 3 with the last measured `ms` of their `data/scenes.json` tables (4619, 7486 and 6640.5 ms).
A time in a span maps to present `round((ms - start)/9.5)` of that order, and the order's own
`seek(k)` runs (order 0 recomputes, orders 1-3 replay from their first present, so a backward
seek restarts the order).  The demo's own gaps between orders (and the orders that are not ported)
are not modelled.  `web/tools/test-player.mjs` checks that the sequence starts at order 0, that a
seek to 50 % and 100 % lands in later orders and changes the frame, and that seeking back gives
the same frame.

### The order after order 3: loop decoded, not ported

Order 3's loop exits at 0x406093 when `[0x8764cc]+2 == [0x876550]`; the setup for the next order
runs at 0x406099..0x406123 and its loop is 0x406123..0x4064dd (**presents return to 0x4064cb**).
Per present:

```
406123  call 0x4010b3                       music order/row
406128  row in {0,0xe,0x10,0x1e,0x20,0x26,0x28,0x2e,0x30}  -> [0x876514] = 200
4061d3  pages != cur and row in {0,3,6,8,0xb,0xe,0x10,0x16,0x1c,0x20,0x23,0x26,0x28,
                                0x2b,0x2e,0x30,0x33,0x36,0x38,0x3b,0x3e} -> [0x8764fc] = 200
406373  [0x876514] -= 25 when nonzero; 406383 [0x8764fc] -= 50 when nonzero
406393  clear [0x8764ec] (0xfa00)
4063a6  0x4240e7: add a starfield into [0x8764ec]                       NOT PORTED
4063ab  u = t/100; index = trunc(100*(sin u + cos u)); phase = (sin u + cos(t/10))/40
4063fc  0x402439(index, phase): sine table 0x843927, tab[i] = trunc(sin(i*phase)*index), i=1..0x100
406401  crossfade(0x822a28 = entry 15, frame, frame, [0x876514])
406420  crossfade(0x802a28 = entry 16, frame, frame, [0x8764fc])
40643c  pages != cur: if row%2 == 1 and row >= 0x38 skip, else 0x4251f0        NOT PORTED
406474  row < 0x38 -> 0x4251f0                                                  NOT PORTED
406482  dither mode 2 ([0x87c119] = 2)
40648e  pages == cur and row <= 0x10: add (0x10 - row) << 4
4064c1  present [0x8764ec]
```

[0x8764b0] (t) is set to 0 at 0x4060b3 and nothing in this loop advances it (the `fadd -0.2` at
0x4068ce is in the *next* order's loop, which starts at 0x406604 after 0x4064e3 resets the
state), so u = 0, index = 100, phase = 0.025 here.

`web/js/scenes/order04.js` has the loop record, `loopPhase`, `sineTable` (0x402439), the row
key tables, `stepCounters` and `brightnessFor`, plus an `Order4Scene` that runs clear, starfield,
sine table, the two crossfades, dither and the brightness add.  It cannot draw a frame yet:
0x4240e7 (100 rows x 160 columns, a 2x2 pixel per star from [0x8764f4] = entry 14, positions from
four 256-word tables at 0x4248f5/0x424af5/0x424cf5/0x424ef5, saturating add) and 0x4251f0 (a band
at [0x865114]+0x96d2) are not ported.  No present of this order has been dumped, so nothing of it
is checked: `re/o3probe.py`'s 700-present run ends at present 10704, still inside order 3
(707 presents in, row 57, pages == cur == 9).

**Probe note.**  A run that reaches order 4 has to go past present ~10705, i.e. ~55 minutes for
700 more presents at the rate measured here; order 3's exit needs `cur+2 == pages` after the row
passes, which the dumped run does not reach.

**Still open.** 0x4240e7 and 0x4251f0 for order 4, frames from that order to check them, the
orders after it, the demo's real timeline/music.

## Session 15 (2026-12-13): order 4's starfield and band ported and checked by direct calls

The demo needs about 10,700 presents to reach this order, so the two routines were checked by
calling them straight from the harness image on prepared memory (re/o4probe.py) instead of
waiting for the timeline.  The probe also dumps the two constant inputs.

### 0x4240e7, the starfield

Five passes, each drawing 100 rows x 160 columns of 2x2 pixel blocks over the whole 320x200
frame; all adds saturate at 255.  Pass k uses shift 5,4,3,2,1 (`shr bl,cl`) and the (index,
speed) pair at 0x424079/7a, 0x424078/7c, 0x424077/7e, 0x424076/80, 0x424075/82.  Each step is
`imul` of a 16-bit table word and the speed, then `shld dx,ax,8`, i.e. the low 16 bits of
product >> 8:

  table 1 (0x424af5) -> x step per column      table 0 (0x4248f5) -> y step per column
  table 3 (0x424ef5) -> x step per row         table 2 (0x424cf5) -> y step per row

Start: x = 0x8000 - 80*stepX - 25*rowX, y = 0x8000 - 80*stepY - 50*rowY (16-bit).  The inner
loop adds a step before sampling, u = x >> 8, v = y >> 8, texel = tex[v*256 + u] from
[0x8764f4] (the zoom page, entry 14); passes 4 and 5 `cmp` the raw texel with byte 0x42408a
(0) and skip the add.  edi starts at the frame and each row adds 2 then 0x140, so a block sits
at (2c, 2r).

0x42408b sets the pairs to (0,500), (32,400), (64,300), (96,200), (128,100) and counter 10.
Every call adds 2 to each index and subtracts 10 from each speed (both wrap: bytes/words).  On
the call that takes the counter to 0, `ror dword [0x424075], 8` shifts the indices one slot
down, 0x424078 gets 0x424079, 0x424079 += 0x10, and the speeds and counter restart - so the
call-10 pattern repeats with the layers rotated.

Port: `starfield()` / `starfieldPass()` / `starfieldSetup()`.  Data: web/data/order4/star.bin,
the four tables copied from the image (VA 0x4248f5, DGROUP file offset 0x13a00 + VA-0x415000).

### 0x4251f0, the band

State is the word at 0x4252c7 (starts 0): `dl += 3`, `dh -= 2` per call.  80x50 bytes at
[0x865114] + 0x96d2 (row 120, column 210) sample [0x865110] (entry 2) as

  bx = map[i] with its bytes swapped, + scroll; al = bh;
  bh = bh + sine[al+1] + al;  bl = bl + bh;  dst = tex[bh*256 + bl]

with the 4,000-word map at 0x5866b8 built by 0x402304.  Then a 0x64 border is stored: 0x29
words at 0x9591 and at 0xd551 (rows 119 and 170, columns 209..290), and 0x34-byte columns at
0x9591 and 0x95e2.  **0x4251f0 has a twin at 0x4250f8** (band at 0x9605, border 0x94c4 / 0xd484
/ 0x9515) - the first port used the twin's offsets and was 527 bytes out on every call.

Port: `bandFrame()` / `bandStart()`.  Data: web/data/order4/bandmap.bin (the probe's 0x5866b8
dump - it is runtime BSS, so it cannot be taken from the exe).

### The sine table is one-based the other way round

0x402439 starts edx at 0, stores after `inc edx`, and takes the sine of the old edx, so
tab[k] = trunc(sin((k-1)*phase)*index) for k = 1..0x100: tab[1] is 0, not sin(phase)*index.
`web/js/scenes/order04.js` had the off-by-one; the direct-call dump (tab[1..4] = 0,2,4,7 for
index 100 and phase 0.025) caught it.  The phase arrives as a float32 (`fstp dword [esp]` at
0x4063de), so `loopPhase()` returns `Math.fround`.

### Results

```
python3 re/o4probe.py /tmp/ad2/o4probe
cd web && PROBE=/tmp/ad2/o4probe node tools/test-order4.mjs
ok   starfield 0x4240e7, 22 calls            (22/22 byte-exact)
ok   band 0x4251f0, 8 calls                  (8/8 byte-exact)
ok   sine table 0x402439
```

22 starfield calls cover two rotations (calls 9 and 19); 8 band calls cover the scroll state
0x03fe .. 0x18f0.  The two textures are the shipped assets: entry 14 (order2/zoom.bin) and
entry 2 (order3/source.bin).

`Order4Scene` now runs the whole loop the demo runs (clear, starfield, sine table, the two
crossfades with the glow/fade counters, the band gate, the mode-2 dither, the brightness add).
Its whole frame is still unverified: no present of this order has been dumped, and the scene
needs archive entries 15 and 16 for the crossfades, which are not extracted yet.  The order is
therefore not in the player's timeline.

**Next.** Either extract entries 15/16 and run the harness to order 4 (a snapshot of the
Unicorn state would make the replay cheap), or continue with the next order (setup at
0x4064e3, loop from 0x406604, present return 0x4068c0).

## Session 16 (2026-12-13)

Goal: ship the site on GitHub Pages, then continue the port.

### GitHub Pages

`.github/workflows/pages.yml` already existed (added in 7b933f1) and was never pushed: the
remote had no branches, and the repository already had Pages enabled with `build_type:
workflow` and the URL `https://kassoulet.github.io/AngelDust_Phase2_by_Astroidea_and_Chrome/`.
The workflow needs no change: checkout, `configure-pages`, `upload-pages-artifact` with
`path: web` and `deploy-pages`, on a push to `main` or by hand. This session only added the
live URL to `README.md`.

The site is served from a subdirectory, so every path in `web/` must be relative. The pages
already use relative `css/`, `js/` and `data/` paths.

### Order 4: the two crossfade sources, extracted and checked

The order's frame chain is clear, starfield (`0x4240e7`), then

  0x406401  crossfade(0x822a28, frame, frame, [0x876514])     archive entry 15
  0x406420  crossfade(0x802a28, frame, frame, [0x8764fc])     archive entry 16

`0x418abf(a, b, out, level)` stores `out = trunc(level/255 * a) + trunc((255-level)/255 * b)`,
so the level weights the FIRST argument: the order puts the archive page there and the
starfield frame second (`push level, push frame, push frame, push 0x822a28`).  The port's
`crossfade2(source15, frame, glow, ...)` therefore has the right argument roles.

The two sources are archive entries 15 and 16, both 64,000-byte pages.  `web/tools/mkscenes.mjs`
now writes them as `web/data/order4/source15.bin` and `source16.bin` with the ported decoder
(the same decoder that is byte-exact on all 38 calls).

`re/o4probe.py` gained the matching direct-call check: it builds the 256x256 fade table with
`0x40212b` first (the table lives in BSS and is zeroed when the image is loaded, so a
crossfade call without it writes zeros - that was the first, wrong result), then calls
`0x418abf` with entry 15 at level 200 and entry 16 at level 137 over a fixed pattern and dumps
both to `OUTDIR/cross/NN.bin`.  `0x40212b` ends with `jmp 0x401a9b`, but that address is the
shared epilogue (`leave; pop; pop; pop; pop; ret`), so it is callable like any routine.

```
python3 re/o4probe.py /tmp/ad2/o4probe
cd web && PROBE=/tmp/ad2/o4probe node tools/test-order4.mjs
ok   star.bin is the probe tables
ok   bandmap.bin is the probe map
ok   loopPhase(0) is index 100, phase 0.025
ok   sine table 0x402439
ok   starfield 0x4240e7, 22 calls
ok   band 0x4251f0, 8 calls
ok   source15.bin is 64,000 bytes
ok   source16.bin is 64,000 bytes
ok   crossfade 0x418abf with entries 15 and 16
```

`mkscenes.mjs` regenerates `data/scenes.json` only from the probe dumps it finds; run it with
`O3PROBE=/tmp/ad2/o3probe5`, or its order-3 section falls back to the older 400-present dump.

### The whole frame chain, checked

The chain is inline in the order's loop, so the probe starts the demo's own code at 0x406393
(after the row keys and the counter steps) and runs to 0x4064cb, just before the present call
at 0x4064c6.  Its only locals are `[ebp-0xc]` / `[ebp-8]`, so esp/ebp point at scratch memory
and the counters `[0x876514]` / `[0x8764fc]` are set per present.  Eight presents cover every
branch: rows 0, 0x38, 0x39 (odd, no band), 0x3a, 0x10, 0x0e, 0x20; `pages == cur` and
`pages != cur`; glow 0..200 and fade 0..200.  The frame after each stage is dumped
(`chain/stage_NN_*.bin`) and `chain.json` carries the row, order numbers, counters and noise
window, so `Order4Scene.draw(row, pages, cur)` is compared against the demo's own code.

**All 8 presents are byte-exact.**  `Order4Scene` was split so that `render()` keeps the row
keys and the decay (`stepCounters`) and `draw()` is the drawing half the probe checks.

Two bugs surfaced on the way:

- the probe's own `src` (the entry-2 buffer) was shadowed by the loop variable of the
  crossfade section (`for i, (src, level) in ...`), so the chain's band sampled **entry 16**
  instead of entry 2.  The chain differed in exactly the band area; the isolated band test had
  passed because it ran before the shadowing;
- `stepCounters` clamped the counters at 0 while 0x406373/0x406383 test for 0 and then always
  subtract.  It is equivalent here only because 200 is 8*25 and 4*50; the port now mirrors the
  instruction.

### The x87 control word is part of the data

The first chain run differed at 12 pixels of the second crossfade.  They all sat on the
`fistp` boundary of the fade table: for (a, b) = (147, 85) the demo stores 48, a double product
`(147/255)*85` is 48.99999999999999, and the exact rational is 49.  The reason is the FPU
control word: the demo's C runtime leaves the x87 in **double precision (0x027f)**, so each
product is rounded to 53 bits before `fistp`; the reset default 0x037f (extended) rounds later
and is one higher in 12 of 65,536 entries.  `re/o4probe.py` now sets `UC_X86_REG_FPCW =
0x027F` before calling anything, and the dumped table then matches
`trunc((a/255)*b)` in double **0/65,536**.

The same control word changes 0x402304's 50x80 band map by 16 bytes, so `bandmap.bin` was
regenerated with it (the shipped map now is the double-precision one, which is what the demo
builds).  `web/js/effects/fade.js` stays on the double formula - an integer `a*b/255` version
made order 0 lose one frame (80/50 at f0035, byte 11858: 49 instead of 48).

```
python3 re/o4probe.py /tmp/ad2/o4probe && python3 re/mkorder4data.py /tmp/ad2/o4probe
cd web && PROBE=/tmp/ad2/o4probe node tools/test-order4.mjs
ok   star.bin is the probe tables
ok   bandmap.bin is the probe map
ok   loopPhase(0) is index 100, phase 0.025
ok   sine table 0x402439
ok   starfield 0x4240e7, 22 calls
ok   band 0x4251f0, 8 calls
ok   fade table 0x6549f8
ok   source15.bin is 64,000 bytes
ok   source16.bin is 64,000 bytes
ok   crossfade 0x418abf with entries 15 and 16
ok   noise table 0x664ee0 is the Watcom rand table
ok   whole frame chain, 8 presents
```

Regression after the change: order 0 50/50, order 1 486/488 (the two known first-present
misses), order 2 40/40, order 3 700/700.

**Next.** Order 4 has no per-present row table, so it cannot join the player's timeline until
a run of the demo reaches it.  Otherwise the next order: setup at `0x4064e3`, loop
`0x406536`..`0x4068f3`, which is a zoom-blit scene - three `0x419a75` blits of `0x7f2a28` at
sine positions scaled by `(500 - [0x876514]) << 16`, then `0x4252d0`, `0x4040e8`, `0x42580d`
and `0x4257be` on `[0x8764e4]`, and the time (`0x8764b0`) advancing only once `row >= 0x38`.

## Session 17 (2026-12-13): order 5's zoom-blit stage exact, the order-4 timeline run

Goal: port the order after order 4 from its loop at `0x406536`, starting with the zoom blits,
and add a run of the demo's own timeline that dumps order 4's presents for the player.

### The loop, read from the disassembly

```
4064e3  setup: 0x418718(0x7f2a28, [0x8764f4], 0xfa00)  copies entry 4 over the zoom page
        [0x87c124]=0, cur=pages, t=0, window=0, [0x876514]=0, mode 2, [0x8764ac]=0.01
406536  call 0x4010b3                       order/row
40653b  rows 3,0xa,0xe,0x13,0x19,0x1d,0x23,0x2b,0x33 -> [0x876514]=200
4065e6  row >= 0x38: jump to 0x4065fd; below it, 0x407c96 jumps there only when the
        counter is not 0 (0 - 25 would underflow)
4065fd  [0x876514] -= 25
406604  0x41872a(frame, 0xfa00)             clear [0x8764ec]
406614  six 0x419a75 blits of 0x7f2a28 into [0x8764ec]
406871  0x4252d0([0x8764ec], [0x8764e8], [0x8764e4])   warp through the map at [0x8764e8]
40688b  0x4040e8([0x8764e4])                 morph/flash routine
406895  0x42580d([0x8764e4])                 rows 0-4 subtract 250/200/150/100/50 (saturating),
                                             11 rows at +0xf230 subtract 0,25,...,250
4068a8  0x4257be([0x8764e4]+0xd480)          add a 320x26 plate from 0x876564 (scroll 0x2bc)
4068b6  present([0x8764e4]); 4068c5 row >= 0x38: t -= 0.2; cur += 2
```

There are **six** blits, not three (the earlier "three `0x419a75` calls" note counted the
separate `push`/`call` blocks).  Each one is

```
angle = t + 0, 1, 2, 3, 4, 5          (the float32 [0x8764b0] plus a float constant)
r     = 80, 100, 80, 100, 80, 100      (0x415674 / 0x415684)
x     = trunc(sin(angle) * r + 160)    the value stored to [ebp-0xc], pushed last


y     = trunc(cos(angle) * r + 100)    stored to [ebp-8], pushed first
zoom  = (500 - [0x876514]) << 16
```

so the six sit on a ring around (160, 100) - the horizontal coordinate comes from the sine and
the vertical one from the cosine.  The truncation is `0x40a698`: it sets the control word's
rounding byte to 0x1f (toward zero), runs `frndint`, restores the word, and the caller then
`fistp`s.  `0x419a75`'s first two arguments are x then y, so the pushed pair is (x, y) =
(`[ebp-0xc]`, `[ebp-8]`).

`0x4252d0` is a forward displacement warp: for each of 200 rows and 320 columns it reads two
16-bit differences from the map at arg2 (`[edi+2]-[edi]`, `[edi+0x280]-[edi]`, each `sar 3`),
adds the column and the row, packs `(dx + 3*bx) << 2`, indexes the frame at arg1 with that and
writes `frame[i+1]` in arg3.  It is not ported yet, and neither are `0x4040e8`, `0x42580d` or
`0x4257be`.

### Result: the blit stage is byte-exact

`re/o5probe.py` starts the loop's own code at `0x406536` with `ITCLOCK=0` so the row can be set,
and stops at `0x40686e`, before the warp.  Sixteen cases cover rows below and above 0x38, the
nine key rows, counters 0 / 200 / 32 / 100 / 175 and times 0 .. 421.2073.

```
python3 re/o5probe.py /tmp/ad2/o5probe      # 16 cases, 6 blits each
cd web && PROBE=/tmp/ad2/o5probe node tools/test-order5.mjs
ok   source.bin is archive entry 4 (65,536 bytes)
ok   source.bin is the probe source
ok   every case made 6 blits
ok   counter 16 cases
ok   glow keys are the nine rows plus everything from 0x38
ok   a zero counter is not subtracted past zero
ok   blit arguments, 16 cases x 6
ok   blit stage, 16 cases
```

All 96 argument triples and all 16 frames are equal, so the x87 `fsin`/`fcos` results agree
with JS `Math.sin`/`Math.cos` here even after the truncation (nothing landed on a boundary in
these times).  The probe had one bug of its own: `meta` stored the same `calls` list for every
case, so the JSON showed the last case's arguments everywhere; it now stores a copy.

`web/js/scenes/order05.js` holds `glowFor()` (the row keys, the 0x38 split and the decay),
`blitArgs()` and `blitStage()`; `web/data/order5/source.bin` is archive entry 4, written by
`web/tools/mkscenes.mjs`.

### The order-4 timeline run

`re/o4run.py` runs the demo from `_cstart` and watches the present call `0x409d3f`: a return to
`0x4064cb` is an order-4 present and one to `0x4068c0` an order-5 present.  It records row,
pages, cur, both counters, the noise window and t for every one of them, dumps the first 40
order-4 and the first 20 order-5 frames, and rewrites `meta.json` every 100 presents.

```
python3 re/o4run.py /tmp/ad2/o4run 40 20      # started 2026-12-13, ~1 h (order 4 is past
                                              # about 10,700 presents)
```

When it finishes, `node web/tools/mkscenes.mjs` adds `scenes.order4` (row, pages, cur and the
window per present) to `data/scenes.json`.  The player now has an order-4 mode and order 4 in
the all-orders timeline, but the button stays hidden until that table exists - `web/js/player.js`
unhides it only when `scenes.order4` is loaded.  `web/tools/test-player.mjs` covers the mode and
the timeline end only when the button is visible; without the data it prints 37 ok checks, with
it the two extra cases run.

The run finished in 20 minutes of CPU time (`2026-12-13`): 12,050 presents of the whole demo,
of which **448 are order 4** (rows 0..55, eight presents per row, `pages` 11 then 12 and a last
present at 13; `cur` 11 throughout, `t` 0 on every one) and 28 order 5.  It took 120 chunks of
50 M instructions to reach order 4 at present 10,573 - the archive decode at start-up is most of
that.  With `scenes.order4` written, the port replays the order from its first present and
matches **40/40 dumped presents byte for byte** (`PROBE=/tmp/ad2/o4probe node
web/tools/test-order4.mjs`), the counters and the noise window being stepped by the scene
itself.

Two things the dumps settled: the tracked row on a present is the row the music was at when
0x4010b3 ran, and order 4 opens on a **pure white frame** - at present 0 the row is 0 and
`pages == cur`, so the brightness add at 0x40648e is `(0x10 - 0) << 4` over the whole frame and
saturates everything to 255 (presents 0, 1 and 2 are 255 everywhere; by present 39 the frame
has 176 distinct values).  The player test now expects that flash instead of a non-blank first
frame.

### Order 5's warp, shade, plate and line drawer

`re/o5probe2.py` runs the demo's init to `0x4044af` (past the matrix setup `0x4031b5`) and then
calls the stages itself, so no timeline run is needed:

```
python3 re/o5probe2.py /tmp/ad2/o5probe2     # warp (3 maps), shade, plate (3 scrolls), morph
python3 re/wireprobe.py /tmp/ad2/wireprobe   # the line drawer, 15 lines
cd web && PROBE=/tmp/ad2/o5probe node tools/test-order5.mjs
```

Four things the direct calls settled:

* **The blit source is the zoom page, not entry 4.**  The order-5 setup is
  `0x418718(0x7f2a28, [0x8764f4], 0xfa00)`, i.e. it copies 64,000 bytes *from* the zoom page into
  `0x7f2a28`.  Entry 4 is only what the earlier orders left there.
* **The warp map is indexed by the pixel number**, not by the column: the map pointer advances by
  two bytes per pixel, so pixel `k = y*320 + x` reads `map[k]`, `map[k+1]` and `map[k+320]`.  Both
  differences are 16-bit subtractions and **wrap** before the arithmetic `>> 3`; without that wrap
  the edges of a large map go wrong (36 and 56 pixels in the two test maps).  The dest pointer is
  advanced before every store, so `dest[0]` is never written.
* **The line drawer `0x426634` uses `(dx - dy) >> 1`** (the `D1 FD` the first listing printed as
  `sar ebp,0`), and it has two versions: all four ends on screen adds 50 with no clip, anything
  off screen adds 20 and clips.  Replaying the 2,442 line calls the probe logged for one metaball
  present through the port reproduces the demo's frame byte for byte (0 bytes differ).
* **The plate `0x4257be`** adds a 320x26 picture at `0x876564` to row 170 of the frame, its rows
  743 bytes apart, with a scroll counter that is incremented before use and wraps at `0x2bc`.

The `0x4040e8` metaball was decoded here and ported in session 18 (below): a 30x30x30 float
field of three balls (`600 / d^2` each, inside below 10), a cell mask over the eight corners, a
table-driven marching-cubes mesh (table `0x415fb8`, triangles `0x4161b8`) and the three lines per
triangle.  `re/o5probe2.py` records the masks, the 32-float corner block and every line call for
five t values.

## Session 18 (2026-12-13): order 5's metaball exact, the whole frame still open

Goal: port `0x4040e8`, the last stage of order 5.

### What it does

* The three balls move on two phases, `[0x865074]` and `[0x865080]`.  The routine computes the
  centres **first** and advances the phases from `t` afterwards, so a present uses the phases of
  the previous one.  `0x4040a6` starts them at 0 and 20.  In mode 0 (`[0x87c124] = 0`) the step
  is `t*50` and `t*100`; in mode 1 it is `t*10` and `t*20`.
* Each centre gives a start cell `trunc(centre/3 + 12)`.  The routine walks that cell up in z (at
  most to 22) until the mask is not zero, then solidifies it.
* `0x40394d` computes a cell of the 30^3 grid when a mask asks for it and caches it (a cached
  +0.0 does not count, the test is `test dword [cell], 0x7fffffff`).  A cell is
  `sum 600/d^2` over the three balls; a corner is inside below 10.
* `0x403a73` marks the inside flag, rejects cells outside 0..22, and packs the eight corner
  tests into a mask.  0 and 0xff mean no surface.
* `0x403bf5` builds the eight corner records and field values, meshes the cell, draws the
  triangles, then visits `(a,b,c-1)`, `(a,b+1,c)`, `(a+1,b,c)`, `(a-1,b,c)`, `(a,b-1,c)` and
  recurses into any neighbour that is not inside and has a surface.
* Corner record k has x+1 for bit 0, z+1 for bit 1 and y+1 for bit 2: record 0 is `(a,b+1,c)`
  and record 4 is `(a,b,c)`.  A cell is 3 world units wide and the axis centre is `(i-12)*3`.
* The edge table `0x415fb8` (bit b = edge b, 512 bytes) picks the cut edges; an edge point is
  the low corner moved `3*t` along x, y or z with `t = (10-f_lo)/(f_hi-f_lo)`.  The triangle
  table `0x4161b8` is 16 bytes per mask, three edge slots per triangle, 0xff ends.
* A point projects as `160 + x*400/(z+80)`, `100 + y*400/(z+80)`, truncated toward zero (a value
  that does not fit 32 bits stores `0x80000000`, the x87 `fistp` result).
* Each triangle draws three lines with `0x426634`: p0->p1, p2->p1, p2->p0.  The drawer leaves
  the advanced end in its globals (`x1 += stepX`, `y1 += stepY`), so the p2->p1 line actually
  ends one step past p1.  `wire.js` now exports `lineSteps()` for that.

The two tables are program data: `mkscenes.mjs` copies them from the exe's DGROUP to
`web/data/order5/mcube.bin` (4,608 bytes).

### Result: exact on direct calls

```
python3 re/o5probe2.py /tmp/ad2/o5probe2
cd . && node web/tools/mkscenes.mjs
PROBE=/tmp/ad2/o5probe PROBE2=/tmp/ad2/o5probe2 node web/tools/test-order5.mjs
```

`re/o5probe2.py` resets `[0x865074] = 0` and `[0x865080] = 20` before each case, so all five
recorded cases use the same ball centres and dump the same frame.  The port matches:

* 411 meshes and 2,442 line calls, in the same order; all 9,768 line arguments are equal (0
  differ, so the index order, the table order and the p1 mutation all match);
* all five morph frames are byte for byte equal (`morph/NN.bin`, 64,000 bytes each);
* the set of cells the lazy field computed is exact; 305 values differ in the last bit only
  (the demo sums in 80-bit x87, the port in double);
* the line drawer still passes its 15 direct cases after the `lineSteps()` change.

The port's stages are `web/js/effects/metaball.js` (`Metaball`, `ballCentres`, `toInt`) and the
existing `warp`/`shade`/`plateAdd` in `order05.js`.

### The whole chain from the timeline

`re/o5stages.py` had a bug: it dumped the globals `0x8764e4`, `0x8764e8`, `0x8764ec` and
`0x8764f4`, which hold *pointers* (0x4043be allocates the buffers), not the buffers.  It now
follows each pointer and also dumps the frame at the present call.  The run
`/tmp/ad2/o5stages3` (2026-12-13) gives 4 presents with every stage:

* the warp (from the dumped blit buffer), the metaball (phases 0/20 on the first present, then
the previous present's phases), the shade and the plate (scroll = the counter after its
increment) each match their dump byte for byte on rows 0-198;
* the composed frame matches the presented frame on rows 0-198 for all 4 presents.

Two caveats: the warp never writes `dest[0]`, which keeps the previous present's byte, and its
last row reads map words past the 64,000-word field, where the demo reads its own heap (25 bytes
in row 199 differ).  The blits are not part of this check because their source `0x7f2a28` is a
copy of the zoom page made at the setup; the zoom page at the first present is no longer that
copy.  The blit stage is already exact on 16 direct cases.

**Not done.** The order-5 player mode (there is no per-present table, and the warp map and the
zoom page are not shipped), and the orders after it.

Note: `mkscenes.mjs`'s default order-3 probe is `/tmp/ad2/o3probe4`, which only holds 400
presents; the table in the tree comes from `O3PROBE=/tmp/ad2/o3probe6 node web/tools/mkscenes.mjs`
(700 presents, rows 0..56).  A plain run silently shortens order 3.

## Session 19 (2026-12-13): order 5 in the player, the blits' source, the next order's setup

Goal: put order 5 in the player, dump the six blits' source at `0x7f2a28`, and start the next
order from its setup.

### The six blits' source

The blit stage is exact on 16 direct cases, but the whole-frame check started from the dumped
blit buffer, not from the blits.  The reason is the source: the setup copies 64,000 bytes into
`0x7f2a28`, and `0x419a75` samples up to 65,536 bytes, so a 64,000-byte source gives 249 bytes
of difference in every present.  With the full 65,536-byte archive entry 4 the four presents of
`/tmp/ad2/o5stages3` reproduce from the clear and the six blits: `blit.bin` is exact, and so are
the warp, metaball, shade, plate and presented frame on rows 0-198.

`web/data/order5/blit.bin` is that entry (65,536 bytes, written by `re/mkorder5data.py`);
`data/order5/map.bin` (128,000 bytes) and `plate.bin` (20,000 bytes) are the dumped warp field
and plate.  `re/o5stages.py` now also dumps `0x7f2a28` and the zoom page at the first loop entry
(`0x406536`), 65,536 bytes each, as `setup_blitsrc.bin` and `setup_zoompage.bin`; the run
`/tmp/ad2/o5stages4` (`npres=0`, 2026-12-13) finished and confirms it: the 65,536 bytes at
`0x7f2a28` equal `data/order5/blit.bin` and archive entry 4 byte for byte, and their first
64,000 bytes equal the zoom page.  The 249 bytes the 64,000-byte source got wrong were reads
past its end, not different bytes.

### Order 5 in the player

`scenes.order5` (`mkscenes.mjs`, `O5STAGES`) holds the 4 dumped presents: row, float32 t, plate
scroll and the metaball mode.  `Order5Scene.render()` runs the clear and the six blits (its glow
starts at 0), the warp, the metaball (its phases carry from one present to the next), the shade
and the plate.  `player.js` has an order-5 button (shown once the table loads) and order 5 in
`PORT_ORDERS`, so the all-orders timeline ends with it.  `test-order5.mjs` now starts the whole
chain from the shipped `blit.bin`: 20 ok checks, exit 0.

### The next order

Setup `0x4068f3`..`0x406996`, loop `0x406996`..`0x406c51`, present `0x406c3a`.
`web/js/scenes/order06.js` records the setup (zoom page copy to `0x6d9a10`, noise mode 3, t step
0.02, band source entry 2), the ten row keys and the decay, the two ring bytes from the sine and
cosine of t, and the cleared 54 bytes of rows `0x6e`..`0xc7`.  Not ported: `0x425776`,
`0x425350`, `0x4250f8` and the three `0x41873d` adds.

**Not done.** The order-6 drawing routines; the dump of `0x7f2a28` is still running.

## Session 20 (2026-12-13): order 6's three drawing routines, exact on direct calls

Goal: port `0x4250f8` (the left-hand band), `0x425776` and `0x425350` and check them against the
demo's own code.

### From the disassembly

**`0x4250f8`, the left-hand band.**  `pusha`; the scroll word is the 16-bit value at
`0x4251eb` (dl = low byte, dh = high byte): `dl += 2`, `dh -= 2`, applied before the draw and
stored after it (`0x42515e`).  The destination is `[0x865114] + 0x9605 + [0x87653c]` - row 120,
column 5 - and each of the 50 rows is 80 bytes with `add edi,0xf0` (240) at the end.  Per pixel:

```
bx = word[0x5866b8 + 2*i]      ; the same 50x80 map order 4 builds
bx += dx                        ; 16-bit, wraps
al = bh ; bh = bh + sine[al+1] + al ; bl = bl + bh
dst = tex[(bh << 8) | bl]       ; tex = [0x865110], archive entry 2
```

There is **no `xchg bl,bh`**, unlike its twin `0x4251f0` in order 4 - the first port of the twin
used the swap and would have been wrong here.  The border is 0x29 words of `0x64` at `+0x94c4`
(47,300: row 119, column 4) and `+0xd484` (row 170, column 4), then 0x34 byte columns at
`+0x94c4` and `+0x9515` (column 85), all relative to `[0x865114] + [0x87653c]`.

**`0x425776`, the strip copy.**  `[0x425772] += 0x20`, wraps to 0 at `0x7d00` (32,000); then 200
rows of `rep movsd` x 8 (32 bytes) from `0x6ca010 + scroll`, `add edi,0x120` after each row.
So it is a 32-wide column of entry 18 moved down by 32 bytes per call.  Archive entry 18 is
32,000 bytes and the loader decodes it **twice in a row** (to `0x6ca010` and `0x6d1d10`), so
the 64,000 bytes at `0x6ca010` are two copies; `web/tools/mkscenes.mjs` now ships them as
`data/order6/strip.bin` by decoding entry 18 twice through a fresh archive (the ring is shared
between calls).  The order passes `[0x8764ec] + 0xa + [0x876508] / 2`, so with a delay the copy
starts further right and its last rows leave the 64,000-byte frame; the port clips them
(the probe cannot compare bytes outside the frame either).

**`0x425350`, the tunnel screen.**  A wrapper: arg1 -> `0x425348` (the zoom page), arg2 ->
`0x42534c` (the frame + 0x14), then

```
0x425464  tables: for j = 0..254, c = 0xff-j:
            tableA[j] = ((160*c) >> 8) + [0x42571b]     (0x42549b, 256 bytes)
            tableB[j] = ((100*c) >> 8) + [0x42571c]     (0x42559b, 256 bytes)
          index 255 is never written, so it keeps the previous call's byte
0x425414  if [0x87c11c] == 1: fill 0x832a28 with 200 rows x 160 words, both bytes
            (ramp[col] + ramp[row]) & 0xff, ramp = the 256 bytes at 0x42585b
0x425389  edi = arg2 + 0x20; 200 rows x 255 columns:
            texel = [0x832a28 + row*320 + col]
            ah = ((texel*row) >> 8) + tableB[texel]        ; 8-bit mul
            al = ((texel*col) >> 8) + tableA[texel]
            esi = arg1 + ah*320 + al                      ; ah*256 + ah*64
            word = [esi]; al -= tableA[row] (to 0, not below)
            [edi] = word (2 bytes); edi++
          then ebp += 0x41 and edi += 0x41, i.e. both advance 320 per row.  The 2-byte store
          overlaps, so a pixel's high byte is overwritten by the next column except on the
          last one (column 306, and the border then covers 307)
0x425442  ramp[i+1] = ramp[i] for i = 0xfd..0, ramp[0] = old ramp[0xfe]; ramp[0xff] stays
0x42571d  0xc8 at column 0x20 and column 0x11f over 200 rows, then 0x100 bytes at row 0 and
          at +0xf8e0 (row 199, column 52)
```

The page read can in principle reach offset 255*320+255 = 81,856, past the 65,536-byte page, but
the probe's highest `esi` was `0xef17` (61,207), so the page alone is the whole input here.

### Result

`re/o6probe.py` loads the exe image, sets the x87 control word to `0x027f`, puts the sources at
the addresses the demo uses (entry 2 at `0x7d2a28`, the page at `0x812a28`, entry 15 at
`0x822a28`, entry 18 twice at `0x6ca010`), builds the sine table with order 4's last arguments
(index 100, phase float32 0.025) and the map at `0x5866b8`, then calls the three routines.

```
node web/tools/mkscenes.mjs                          # data/order6/strip.bin, ramp.bin
python3 re/o6probe.py /tmp/ad2/o6probe
PROBE=/tmp/ad2/o6probe node web/tools/test-order6.mjs
```

    ok   ramp.bin is the probe ramp
    ok   strip.bin is the probe memory
    ok   strip.bin is 64,000 bytes
    ok   sine table 0x402439 (index 100, phase 0.025)
    ok   left band 0x4250f8, 4 calls
    ok   strip copy 0x425776, 4 calls
    ok   the draw stays inside the 65,536-byte page
    ok   tunnel screen 0x425350, frames
    ok   tunnel tables 0x425464
    ok   tunnel ramp 0x425442
    ok   tunnel source 0x425414
    all order-6 checks passed

Four cases each: rows 0x20, 0x50 and 0 covers the band's offsets and scroll words
0x0000 / 0xfe02 / 0x03fe / 0x18f0; delays 0, 0x28 and 0x140 cover the strip's scroll and its
clipped last rows; t 0, 0.5 and 2.0 plus one call with `[0x87c11c] = 0` cover the tunnel's ring
bytes, the ramp rotations and the fill gate.  The sine table and the 50x80 map are order 4's
data, which order 6 never rebuilds, so the port takes them as arguments.

**Not done.**  The whole frame of this order (no present has been dumped) and the player.

## Session 21 (2026-12-13): order 6's three `0x41873d` adds

Goal: port the three adds the loop makes and check them against the demo's own code.

### From the disassembly

**`0x41873d`, the saturated add.** `mov esi,[esp+4]; mov edi,[esp+8]; mov ecx,[esp+0xc]`, so
the arguments are **(src, dst, len)** - the loop's pushes at `0x406bc4`, `0x406bf7` and
`0x406c1d` are len, dst, src.  Each byte becomes `min(dst[i] + src[i], 0xff)`: `add al,[edi]`
sets the carry on an overflow and `mov al,0xff` replaces the sum (`0x418749..0x418751`).  The
length is `0x4b00` (19,200) in all three calls.

**The sources are loaded pages.** The loader decodes archive entry 20 to `0x6aac10` and entry
21 to `0x6ba610` (loader calls 21 and 22, `0x404ac8` and `0x404ae1`).  So `0x6ad190` is entry
20 + `0x2580` and `0x6c4890` is entry 21 + `0xa280`.  The destinations use the same offsets
(frame + `0x2580` and frame + `0xa280`), and the glow == 0 call adds entry 21 from its start.
The gate is three independent tests (`0x406ba9..0x406c2d`): `pages == cur and glow != 0` adds A
at `0x2580`, `pages != cur and glow != 0` adds B at `0xa280`, and `glow == 0` adds B from 0 at
`0xa280`.  Apart from the loader, the disassembly has no writer of these two pages, so they are
the loaded archive bytes.

### Result

`web/tools/mkscenes.mjs` now ships `data/order6/glowA.bin` (entry 20) and `glowB.bin` (entry
21), both 64,000 bytes, from a fresh archive (loader calls 21 and 22).

`re/o6probe.py` adds two groups: four direct calls of `0x41873d` - the loop's three (src, dst)
pairs and one 64,000-byte case that saturates - and the loop's own three-call block
`0x406ba9..0x406c35` run for four (`[0x8764cc]`, `[0x876550]`, `[0x876514]`) combinations.
`web/js/scenes/order06.js` has `saturatingAdd` and `glowAdds` for the loop's gate.

    PROBE=/tmp/ad2/o6probe node web/tools/test-order6.mjs

    ok   glowA.bin is archive entry 20, 64,000 bytes
    ok   glowB.bin is archive entry 21, 64,000 bytes
    ok   the loop adds at 0x2580 and 0xa280
    ok   saturated add 0x41873d, 4 calls
    ok   the loop's three adds, 4 glow/page cases
    all order-6 checks passed

16 checks in all: the five above are new, the other 11 are session 20's.

**Not done.**  The whole frame of this order (no present has been dumped) and the player.

## Session 22 (2026-12-13): order 6's whole frame exact, the timer fixed, order 3's warp moves

### The 16 ms timer was not running

Session 8 found `timeSetEvent(16 ms, 0x401150)` and stored the callback's user data in the
event's record; `re/emu.py` then read the callback from `a[3]` instead of `a[2]`, so every
tick called the wrong address, and the code that tried to call the guest handler with a nested
`emu_start` could not work either (a nested start on the same `Uc` corrupts the stack; the
trampoline attempt made it worse).

What `0x401150` does is one line:

    0x401150  push edi
    0x401151  mov edi,[esp+8]          ; the user data = the address of t, 0x8764b0
    0x401155  fld dword [edi]
    0x401157  fadd dword [0x8764ac]    ; the step each order stores
    0x40115b  fstp dword [edi]         ; back as float32

`re/emu.py` now calls the handler from the event's `a[2]` and, instead of entering the guest,
models that single effect in `ms_tick`: `t = f32(t + [0x8764ac])`.  A fresh timeline run
(120 chunks, 4,755 presents, no crash) ends with t ≈ 232 s, as the virtual clock does.

Consequences: the scroll bytes that orders 3, 4 and 6 compute from `t` now move, and the band
table that order 4's loop (`0x402439`, one caller at `0x4063fc`) leaves behind for order 6 is
no longer the t = 0 table.  The order-3, order-4 and order-5 dumps made before this fix have a
frozen `t` (order 5's loop advances `t` itself, so only the timer part is missing there).

### Order 3: `t` per present

`web/data/scenes.json` `scenes.order3` now carries `t` (the float32 at `0x8764b0`) for every
present, and `Order3Scene.render(row, glow, t)` recomputes `warpParams(t)` when it changes -
the loop recomputes the two scroll bytes from `t` on every present (`0x405d36..0x405e29`).  The
new dump makes them move (399 distinct values over the 700 presents, t 31.2 to 52.2 s):

    python3 re/o3probe.py /tmp/ad2/o3probe6 700
    O3PROBE=/tmp/ad2/o3probe6 O5STAGES=/tmp/ad2/o5stages3 node web/tools/mkscenes.mjs
    cd web && PROBE=/tmp/ad2/o3probe6 node tools/test-order3.mjs
    ok   Order3Scene (archive entry 2 + warp1/warp2/strip): 700/700 frames exact

The old dump still passes (t = 0 everywhere).  The player reads `scenes.order3.t`.

### Order 6: the whole order from the demo's own timeline

`re/o6run.py` runs the timeline to order 6 (it starts after about 15 s of virtual time, so a
run takes about 25 minutes of harness time) and dumps every present plus the tunnel page at
`0x8764f4` (archive call 17, 64,000 bytes; the setup copies it to `0x6d9a10`) and the
`0x101`-byte sine table at `0x843927` at the first present.

The loop's order of work, from the disassembly:

- `pages != cur and row > 0x20` gates the strip and the tunnel; when the gate fails the strip
  runs once more without delay and the band runs at its old offset once.
- the strip (`0x425776`) runs delayed once (`[0x87c121]`), then again if the gate fails;
- the tunnel (`0x425350`) runs on every present;
- the band (`0x4250f8`) runs at `row = trunc((t - [0x87652c]) * 62.5)` when gated, and once at
  the old offset while `[0x87c123] == 0`;
- the three `0x41873d` adds close the frame.

`mkscenes` ships `data/order6/page.bin`, `data/order6/sine.bin` and `scenes.order6` (856
presents, row, pages, cur, float32 t).  `web/js/scenes/order06.js` replays all of it:

    cd web && PROBE=/tmp/ad2/o6probe node tools/test-order6.mjs
    ok   order6/sine.bin is the run's table
    ok   whole frames, 856 presents: 856/856 exact

The sine table matters: the band's row byte goes through it, and order 4's last present built
it with the timer's `t`, not 0.  The probe's table (order 4 called directly with t = 0) makes
every band row of every present differ - 3,800 bytes from y 120 to 169 - and nothing else.  The
run's table is the one to use.

### Player

Order 6 is a port mode and part of the all-orders timeline (the button and the "0-6" labels in
`web/index.html`, the assets fetched only when `scenes.order6` exists).  Its page, strip, ramp,
two glow pages and sine table are shipped; `scenes.order6.t` drives the ring bytes, the tunnel
tables and the band delay.  The player test covers it (`node web/tools/test-player.mjs`).

**Not done.**  Orders 7+ (the next one starts at `0x407cb5`).  Order 4's and 5's dumps predate
the timer fix, so their tables keep the frozen `t`; re-running `re/o4run.py` and
`re/o5stages.py` would update them and exercise order 4's band with a moving table.

## Session 23 (2026-12-14): order 7's first stage - lens table, warp, fade, sprites

Goal: start the order after order 6, which session 22 had left as "orders 7+ (the next one starts
at 0x407cb5)".

### Where order 7 is

`re/o7run.py` (written at the end of session 22 but never run) already had the layout right:
the setup is `0x406c57`, the order ends at `0x407ff9`, and its loop's own present call is at
`0x407fdc` (returning to `0x407fe1`).  `0x407cb5` is **not** a setup - it is a landing pad of the
jump chain the delayed strip/band calls return to, inside the order's loop.

Reading the whole order from `0x406c57` to `0x407ff9` shows **three phases**, each with its own
present call and frame buffer:

    phase A  0x406d23..0x4072c0   present 0x40727a  frame [0x8764f0]
    phase B  0x4072c6..0x407533   present 0x40751c  frame [0x8764f0] + 0xfa00
    phase C  0x407539..0x407ff1   present 0x407fdc  frame [0x8764f4]

Phase A is order 1's rotozoom page (`0x41a0e0`, ported in session 10) followed by a lens warp.
Per present it sets the glow (rows 3, 0xa, 0xe, 0x13, 0x19, 0x1d, 0x23, 0x2b, 0x33, 0x3c ->
200 when `pages == cur`; `0x407cec` / `0x407cfe` subtract 25 / 50 when it is above 0), computes

    angle = trunc((400 - 2*glow) * sin(t/10))        float32, 0x407275..0x4072ab

calls `0x41872a` (clear), `0x41a0e0([0x8764f4] + 0x1f400)`, `0x42595c`, then the window/sprite
steps and the two `0x41873d` adds, `0x418759`, the present and `0x409095` (the 16 ms palette
step, not part of the frame).

### 0x4046eb, the lens table

`enter 4`; four constants: `0x415598` = 14.0f, `0x41559c` = 100.0f, the double at `0x4155a4` =
10.0, and `0x4155ac` = 12.0f.  The loop computes, for i = 0..319,

    tA = f32(t / 14)                     (`fstp dword [ebp-4]`)
    tB = t / 100                         (kept in the x87)
    table[i] = trunc(sin(i / 12 - tA) * 10 / tB)

with the control word at the demo's 0x027f, i.e. every step rounded to 53 bits (double).  At
**t = 0** the last division is by zero: every entry becomes the x87 integer indefinite
(0x80000000) after `fistp`, and the warp then computes huge unsigned indices and draws nothing.
The table is 320 dwords at `0x842428` - one entry per row and one per column.

### 0x42595c, the warp, and 0x4259c3, its border

    for row = 10..0xbd:
      for col = 10..0x135 step 2:
        idx = (table[row] + row) * 320 + table[col] + col      (32-bit, wraps)
        if idx <= 0xfa00 unsigned: word[dst + row*320 + col] = word[src + idx]
    0x4259c3:
      180 bytes of 0xc8 at dst+0xc8a and dst+0xdb6, stride 320 (columns 10 and 310, rows 10..189)
      300 bytes of 0xc8 at dst+0xc8a and at dst+0xec4a (rows 10 and 189, columns 10..309)

The comparison is unsigned and the read is a **word**, so the last legal index 0xfa00 reads two
bytes past a 64,000-byte page.  The probe records the highest index it saw: 0xf9fa over the
tested angles, so nothing beyond 0xfa00 is read in those cases (the port still needs 0xfa02
bytes of source).

### 0x418759, the subtract fade

`pusha`, so the arguments are at `[esp+0x24]`/`[esp+0x28]`: (dst, level).  The level is clamped
to 0xff (`cmp ebx,0xff; jbe`), then 0xfa00 bytes: `sub [edi],bl; jae; mov [edi],0`, i.e.
`dst[i] = max(0, dst[i] - level)`.

### 0x425a34 / 0x425aa5 and the two sprite-script walkers

`0x425a34(ptr)` stores ptr at both `0x425a24` (start) and `0x425a28` (current); `0x425aa5(ptr)`
does the same for the second script at `0x425a2c` / `0x425a30`.  `0x425a45` (script A) and
`0x425ab6` (B) are the same code over the two pointers:

    record = (x, y << 1)        two words, little-endian
    peek the *next* record's x
      0xffff  -> restart at the script's start (this loops for ever if it is ever peeked - a
                 demo bug; no case uses it)
      0xfffe  -> esi += 6 and return; the record that peeked it is **not** drawn
      else    -> 0x425f4e(x, y), esi += 4, and continue
    so one call walks the script to its terminator, drawing every record except the one before it.

The two "next record" values it saves at `0x425b31` / `0x425b35` are never read (checked over the
whole DGROUP): dead stores.

`0x425f4e` blits the **32x32 sheet at 0x425b39** (2-bit values, 1,024 bytes - it ends exactly at
0x425f39, where the routine's other entry starts) at (x - 16, y - 16):

    if (y - 16) > 200 unsigned: return
    edi = (y-16)*320 + (x-16) + frame
    edx = 320 - (x-16)
    if edx >= 32:                       x-16 in [-16, 288]
        if x-16 >= -16 (unsigned 0xfffffff0):   x-16 in [-16,-1]
            nx = -(x-16); src += nx; edi = (y-16)*320 + frame
            edx = 32 - nx; ebp = nx; ebx = 288 + nx
        else: edx = 32; ebp = 0; ebx = 288
    else:                               x-16 > 288
        ebp = 32 - edx; ebx = 320 - edx
    32 rows: edx bytes, dst[i] = min(255, dst[i] + 4*sheet[si]); then src += ebp, dst += ebx

The walker stores x as an **unsigned** word, so with the walkers only x = 0..15 reaches the
left-clip branch and x > 304 the right one; the `x - 16 <= -17` branch (which lays the row at a
negative column and then advances 288 per row, so from the second row on it does write inside
the frame) is reachable only by calling the blit directly, and the probe does.  A y of 194..200
writes below the frame; the demo writes into its own heap there, so the port bounds-checks each
byte and the probe compares the frame only.

### Result

`re/o7probe.py` loads the exe image (control word 0x027f), writes a source pattern and a frame
pattern, and calls the routines directly; `web/tools/test-order7.mjs` replays them through
`web/js/scenes/order07.js`:

    python3 re/o7probe.py /tmp/ad2/o7probe
    PROBE=/tmp/ad2/o7probe node web/tools/test-order7.mjs

    ok   src.bin is the probe source
    ok   init.bin is the 64,000-byte frame pattern
    ok   lens table 0x4046eb, 4 angles
    ok   the warp never reads past 0xfa00 of the source
    ok   lens warp 0x42595c + border 0x4259c3, 4 cases
    ok   subtract fade 0x418759, 4 levels
    ok   order7/sprite.bin is the 1,024-byte sheet at 0x425b39
    ok   order7/sprite.bin is the probe's sheet
    ok   sprite blit 0x425f4e, 9 positions
    ok   sprite walkers 0x425a45 / 0x425ab6, 2 runs
    all order-7 checks passed

Eleven checks in all, every one exact on the first run of the routines that were read correctly
(the walker needed one fix: one call walks the whole script, not one record, and its pointer is
an absolute address, not a word index).  Angles 0 / 12.5 / -40.25 / 400; blit positions
(100,100), (0,100), (5,100), (300,100), (319,100), (-20,100), (160,0), (160,210), (160,250);
fade levels 0 / 37 / 255 / 300.  The scripts used are synthetic (the demo's own are archive
data), the sheet is the exe's own, shipped as `web/data/order7/sprite.bin`.

**Not done.**  The loop and its gates, the two `0x41873d` sources the adds read (`0x69b210`,
`0x743328` - archive pages), the sprite scripts' archive data, phases B and C, and therefore no
whole frame of order 7.  `re/o7run.py` hooks only the third phase's present; it needs hooks for
`0x40727a` and `0x40751c` to give phase A/B presents, and every phase needs its setup buffers
dumped (the `0x41a0xx` rotozoom state in particular).

## Session 24 (2026-12-14): order 7's archive data, its first phase's whole frame, its second phase

Three things at once: the archive entries order 7 reads, phase A end to end, phase B.

### The archive entries

The order's loop reads six archive blocks that no earlier order touched (all dumped from the
demo's own decoder in `re/o7probe2.py`, `meta.json` names them, and each is byte-identical to
`web/js/data/ovl.js`'s output for that call):

| file | archive call | entry | address | bytes |
|---|---|---|---|---|
| `web/data/order7/scriptA.bin` | 23 | 22 | `0x6842e0` | 28,012 |
| `web/data/order7/scriptB.bin` | 24 | 23 | `0x6e9a10` | 14,458 |
| `web/data/order7/addA.bin` | 25 | 24 | `0x69b210` | 64,000 |
| `web/data/order7/addB.bin` | 26 | 25 | `0x743328` | 64,000 |
| `web/data/order7/plateA.bin` | 27 | 26 | `0x6ed4a8` | 9,600 |
| `web/data/order7/plateB.bin` | 28 | 27 | `0x6f1fa8` | 9,600 |

`re/mkorder7data.py` also ships the two 65,536-byte maps the terrain walks
(`web/data/order7/terrain.bin`: the shade map at `0x47c338` then the height map at `0x48c338`,
both exe data).  The sprite sheet the order draws from (`0x425b39`) was already shipped.

Worth saying plainly: the two script files are *shipped but not exercised*.  `[0x87c11e]` is
written only by `0x40489a`/`0x4048af`, both gated on `[0x415f80]`, which the exe stores as 0 and
nothing writes, so `c11e` is 1 and the live branch at `0x407d10` is the ring of 160 sprites - the
two script walkers are dead code in phase A.

### Phase A (loop `0x406d23`, present `0x40727a`)

`web/js/scenes/order07.js` `Order7Scene.renderA`.  Per present: the key table sets `glow` to 200
then decays it (25 if the page counter equals the current page, 50 otherwise, and it can go
negative); `c2 = trunc(sin(t/10)*350 + 650)`, `c0 = trunc(750 - |sin(t/20)*300|)`; clear the
frame; `0x41a0e0` slides the 240,000-byte scratch (`[0x8764f4] + 0x1f400`) and rotozooms a band
into it; the lens warp `0x42595c` + border `0x4259c3`; `0x407d10`'s sprite ring when `glow == 0`;
one of the two `0x41873d` additive pages when it is not; the three band gates on `[0x87653c]`;
the fades; present; and the next present's lens table `0x4046eb((400 - 2*glow)*f32(sin(t/10)))`.

Two fixes this session.  `0x41a428` (`ax78 -= 8`, `ax7c += 4`) runs *before* the band at
`0x41a1ba`, so `web/js/scenes/order01.js`'s `Rotozoom.frame` had its band before the update -
reordering it is what took phase A from 0 to 14 exact.  And `0x5866b8` (the band's 50x80 map) is
16-bit words, read as words by `0x42512e`.

**Result: 14 of 15 presents byte for byte.**  Present 8 (row `0x21`, pages 1, glow 25, t 123.4)
differs in 560 bytes, first at (y 11, x 76) - the rotozoom band's rows 0..26.  The band's
first-row registers are identical to the emulator's (`Dv 269750 B 535429 E 1655429 H 3113
Cn 7265 row1 275 d0 0x13240 ecx 0xF8E3A944 ebx 0xA9A64417 ebp 0x3A65FFFF esi 0x793F0001`), so the
difference is inside one of the later rows and is not diagnosed.

### Phase B (loop `0x4072c6`, present `0x40751c`)

`0x402fca` -> `0x402dd4` -> 120 x `0x402bc9`.  Per present the terrain frame is filled with
`(0x40-row)*4`, `ec += 147456`, `f0 -= (cos(t/4)/5 + sin(t/10))*147456`, `g104 = f32(sin(t)*40960)`,
then the terrain is walked in 120 rings of 8 segments: for ring `s`, `S = s << 16`,
`scale = 0x6400/(s+1)`, and the two ring diagonals give the four endpoints
`p = edi + cos(t +- pi/4)*S`, `q = f0 + sin(t +- pi/4)*S`; each column's `0x402bc9` run walks
`row = trunc(f0 + sin(...))`, `col` from its partner, interpolates the height map bilinearly and
the shade map the same way, and stores `((h - off)*scale >> 11) + 100`-th row downward.

The bug that cost this session: `0x402dd4` takes `eax = [0x8650ec]` and `edx = [0x8650f0]`, and
saves `edx` in its frame - but `eax` lives on in `edi`, and `0x402f62`'s copy of page 7 over
`0x49c338` goes through `0x418718`, a `rep movs` that leaves `edi = 0x49c338 + 0xfa00 =
0x4abd38`.  Since `[0x87c11a] == 1` in phase B, every present draws the terrain around that
leftover *address*, not around `ec`: the row index and the vertical fraction come from
`0x4abd38`, the column index and the horizontal fraction from `f0`.  `off` only comes out right
with the bug reproduced - the demo's `off` at the first present is 26 and the port now prints 26
too (sample `shade/height[10058] = 222` from row 74, column 39), and the four argument registers
of `0x402bc9` match the emulator for the first three segments
(`eax = ebx = 4898104/4944444/4990785`, `edx = 2591948/2545607/2499266`,
`ecx = 2591948/2638288/2684629`).

**Result: 1 of 12 presents exact**, and not close enough to call done: the tops are 1-3 rows
below the emulator's (`ytop[0]` 93 vs 92, 119 vs 91, 107 vs 90), so 21,753 to 33,643 bytes of
each 64,000-byte frame differ from the top of the terrain down.  With `off` and the endpoints
matching, the remaining difference is inside `0x402bc9` - the height/shade bilinear or the run's
start row - and is not diagnosed yet.

### Commands

    ~/venv/bin/python3 re/o7probe2.py /tmp/ad2/o7probe2 15 12     # ~2 min
    cd web && PROBE=/tmp/ad2/o7probe node tools/test-order7.mjs   # 6 archive + 1 terrain ok,
                                                                  # then 14/15 and 1/12 -> FAILED

`re/o7probe2.py` seeds the phase-A scratch with `(i*73 + 5) & 0xff` over
`[dest - 0x2940, dest + 0xfa00)` because `0x41a0e0` only writes part of it per present; the
frames are therefore a function of that defined start state, not of the previous order's
leftovers.  Phase A/B also start from the load state's `ax78/ax7c` (110/120) and the load-time
band tables, not from what a real order 7 inherits from order 6.

### Addendum (same session, phase B's inputs measured one by one)

After session 24's commit I went back to phase B's 1-3-row horizon error and verified every
input of the walk against the demo, so that the next session does not have to:

- `0x402bc9`'s stack arguments, measured on the first four rings of the first present:
  `off = 26` (all four) and `scale = 25600 / 12800 / 8533 / 6400`, i.e. `trunc(0x6400/(s+1))`
  exactly as the port computes it.
- Its register arguments, same four calls: `eax = ebx = 4898104, 4944444, 4990785, 5037126`
  (the `p` side, `edi + cos(t +- pi/4)*S`) and `edx/ecx = 2591948 & 2545607, 2638288` etc.
  (the `q` side, `f0 + sin(t +- pi/4)*S`), which the port's formulas reproduce including the
  truncation (`f0 - 46341.05 -> 2545607`, `f0 + 46340.95 -> 2638288`).
- `0x402bc9` is called **once per ring, not once per column**: its body loops all 320 columns
  (`inc [ebp-0x4]`, `add [ebp-0x40], stepP`, `add [ebp-0x44], stepQ`, `add ecx,4`,
  `cmp [ebp-0x4],0x140`), each column sampling the height map `0x48c338` and the shade map
  `0x47c338` at `(hx = q>>8 & 0xff00, hy = p>>16 & 0xff, u = q>>8 & 0xff, v = p>>8 & 0xff)`,
  bilinear in `v` then `u`, `y = ((h - off)*scale >> 11) + 100`, the run from the previous
  `yTop[col]` down to `y`, and `shadeTop[col]` overwritten at the end of every column whether
  the run drew or not. The port's `terrainColumn` matches all of this line by line.
- `0x402fca`: `ec = trunc(ec + [0x8650fc]*9.0)` and `f0 = trunc(f0 - (cos(t/4)/5 + sin(t/10))
  * [0x8650fc]*9.0)` with the same factor (147,456; from 16,384 and 9.0), which reproduces the
  dump's `f0` at both presents (2,591,948 and 2,536,772 from the load's 2,621,440);
  `g104 = f32(sin(t) * [0x415474] * [0x41547c])` (two doubles, = sin(t)*40,960).

So off, scale, both ring endpoints, the sample indices, the bilinear, the y formula and the run
all agree with the emulator, and B0's frames still differ.

**The rings do not turn.** `0x402eba` is `fld [ebp+0x18]; fadd 0x415fb4(pi/4); fsin/fcos`, and
`[ebp+0x18]` is 0 in every present (hooked on three presents: it never follows `t`), so the ring
is a fixed diamond `p = edi + cos(pi/4)*S`, `q = f0 + sin(pi/4)*S` and the terrain only slides,
through `f0`. The port had `t +- pi/4`; correcting it to a constant is right by the listing and
cuts the differing bytes: B1 33,643 -> 21,844, B2 32,041 -> 21,247, B3 32,171 -> 20,732,
B7 30,385 -> 20,724, B9 33,007 -> 22,732 (B0 and B11 unchanged, 21,753 and 21,781). Still 1/12.

**What is left.** Ring 17 of B0 draws with `scale 1422` (`S = 17<<16 = 1,114,112`) and the
demo's arguments are `eax = ebx = 5,685,900` (`= edi + 787,796`) and
`ecx = 3,379,744` (`= f0 + 787,796`) - while `cos(pi/4) * 1,114,112 = 787,700.6`, i.e. the
demo's product is 95 higher than the correctly rounded one. Both sides use the *same* product,
so this is not a sin/cos argument problem: it looks like the x87 stack still holds an operand
from an earlier ring when `0x402ed9`/`0x402f19` do their `fmul st,st(2)`/`st(4)`, which no
hand-written stack model of the routine gets right. The next probe should read the FPU stack
(`FP0..FP7` at `0x402ed9` and `0x402f19`) instead of guessing, and the port should then use the
measured operands. `0x402d14` (col, y, h) and `0x402d4e` (the run's shade `idiv`) are
otherwise the only unprinted points of the column loop.

## Session 25 (2026-12-14)

Goal: finish order 7's first two phases. Both are now **byte-exact**: phase A 15 of 15 presents,
phase B 12 of 12 (`PROBE=/tmp/ad2/o7probe node web/tools/test-order7.mjs` after
`YRAW=1 ARAW=8 python3 re/o7probe2.py /tmp/ad2/o7probe2 15 12`, ~2 min). Three bugs, none of them
in code the port already had:

**1. Session 24's "the demo's product is 95 higher" was my arithmetic, not the demo.** The ring
endpoint was right all along: `cos(0.7853981852531433) * 1,114,112 = 787,796.13`, trunc 787,796,
which is exactly the argument the probe saw (`eax = ebx = 5,685,900 = edi + 787,796`). The
787,700.6 in the session-24 entry came from mis-multiplying 0.7071068 * 1,114,112 by hand; no
FPU stack model was ever needed (`0x402ed9`/`0x402f19` are plain `st,st(2)`/`st,st(4)` products
of the ring's own operands, and the disassembly's `faddp st(3),st` / `fmulp st(2),st` /
`faddp st(1),st` sequence leaves nothing behind).

**2. The terrain's span loop (`0x402bc9`, 0x402d7f..0x402d9a) never increments its row index.**
`edi` is the column's y (clamped to 0 at 0x402d9c) and `ebx` walks *down* from the previous
`yTop[col]`, so the loop runs `top - y` times and stores `yTop[col] = y`. The port had
`e2++` next to `bot--`, so every run painted half its rows and the tops came out 1-3 rows low
(20,724..22,732 bytes per present). Fix -> 10 of 12 exact.

**3. The polar warp reads 4,824 bytes past the terrain frame, into `yTop`.** `0x41b4a0` is
`mov al,[esi+eax]` with `eax = dword[0x5466b8 + 4*((ah + rows[ah])<<8 | al)]`, no bound check,
and the table's largest entry is 68,824 (`row = 100 + trunc(cos(b)/2.22)` -> 214,
`col = 160 + trunc(sin(b)/1.38)` -> 344), i.e. past the 64,000-byte frame. The demo's `yTop`
array is at exactly frame + 0xfa00 (`0x4abd38`, so `0x4ac238` marks its end): the reads land in
yTop and then in the 3,544 bytes after it. Measured with the new `b*/tail.bin` dump
(0x4abd38..0x4ae138): the first 0x500 bytes are the yTop array and the remaining 7,936 bytes are
**all zero on every present**, so the port only has to put yTop where the demo has it
(`web/js/scenes/order07.js`: `YTOP_OFF = TERRAIN_FRAME + FRAME_LEN`, `yTop` an Int32Array view
into `mem`, buffer `TERRAIN_FRAME + 0x11000`). One pixel each in B2 and B3 were the only visible
effect. Fix -> 12 of 12.

**4. The rotozoom band's column loop starts with a carry.** Phase A's present 8 (560 bytes in the
band's rows 0..26) survived the rotozoom check: the scratch after `0x41a0e0` differed from the
port's, while `c0`/`c2` (716/571), `ax78`/`ax7c` (38/156 after the call), `row0`/`row1`
(230/275) and the whole lens table (320/320) matched. The trace put at `0x41a3af` (the column
loop head; 400 columns, `re/o7probe2.py` `ARAW=8`) shows the demo's `ecx` is **one higher than a
carry-free chain from column 1 on**, and the carry comes from `0x41a39a`'s
`add edi,[0x41a0dc]`: `edi = 0x10900 - d0` there, i.e. `0xffffd6c0` for the first row, so adding
the scratch pointer overflows 32 bits and the first `adc ecx,ebp` adds one. That holds for the
band's first 33 rows (`d0 <= 0x10900`); from row 33 on `0x10900 - d0` is non-negative and the
carry is 0. Fix in `Rotozoom.band` (`web/js/scenes/order01.js`): `cf = (0x10900 - d0) < 0 ? 1 :
0` instead of 0. Fix -> 15 of 15. **Order 1 shares this code**; its band rows move with it, but
its dumps are not in the repo (`o1probe.py` re-runs 2,100 presents) so it is not re-measured
here - listed under next steps in the README.

Probe additions (all env-gated, no effect on the dumped frames unless asked for): `YRAW=1` writes
`b*/yraw.bin`, seven int32 per column of every ring (`col, y, top, h, off, scale, q`) hooked at
`0x402d11`, which is what pinned bug 2 (2,920 ring columns of B0 matched after the fix);
`ARAW=<present>` writes `a*/postclear.bin`, `postlens.bin`, `scratch.bin`, `lens.bin` and
`band.bin` (the `0x41a3af` trace) for one phase-A present; `b*/tail.bin` (the yTop overrun) is
dumped with every phase-B present. Scratch diagnostics (`tools/diag-a.mjs`, `diag-a8.mjs`,
`diag-b.mjs`) were deleted after use.

## Session 26 (2026-12-14): order 1 re-verified, order 7's third phase ported, orders 2-6 re-dumped

### Order 1 after the rotozoom band's carry fix (session 25)

`python3 re/o1probe.py /tmp/ad2/o1probe 2151 2160` (about 10 minutes) and
`PROBE=/tmp/ad2/o1probe node web/tools/test-scene1.mjs`: **all 9 checks exact** (polar map,
warp table, sin/cos tables, row table, c0/c2, scratch frame copy + band, warp -> tunnel,
crossfade, noise). Two test bugs were in the way, not the port:

- the row table, c0 and c2 checks read `state.json` from the *present*, i.e. after `0x41a0e0`
  had already advanced the scan knobs (`-8`/`+4`), so `frame()`'s own advance has to be undone
  in the replay (`scan[0] + 8`, `scan[1] - 4`), and the row table must come from that present's
  own `p02151/state.json` (its `t` is 423.90747, not the stale `T_FROZEN`);
- the warp check has to use each present's own `rowtab.bin` (the probe now writes it per
  present), not one fixed table.

The carry fix itself is **neutral for order 1**: the pre-fix module
(`git show f3cf55c^:web/js/scenes/order01.js`) and the current one both reproduce
`p02155/scratch.bin` exactly (0 differing rows) once the replay uses the corrected offsets.
So order 1's numbers stand.

### Order 7's third phase

`re/o7probe3.py` (new) loads to `0x404dac`, runs the phase-C setup `0x407539` and then scripts
30 loop heads (`0x4075cd`, `0x407728`, `0x407865`) and dispatch presents (`0x407a3c`,
present `0x407fdc` / `0x407b22`), writing `nNNN/{frame,terrain,ec,f4,scratch,f0}.bin` and
`c_*` setup dumps. `web/js/scenes/order07c.js` ports it; `web/tools/test-order7c.mjs` replays the
29 presents: **29/29 byte for byte**. Findings, all measured:

1. The tunnel screen `0x425350` gets `[0x8764ec]` here, not `+0x14` (order 6 pushes the `+0x14`
   itself), so the border columns are 0x20/0x11f; `tunnelScreen`/`tunnelDraw`/`tunnelBorder`
   now take the offset.
2. The dispatch table, read straight out of the AUTO section of `ad2.exe` (`0x40476f` 32 values,
   `0x40478f` 33 pointers) instead of decoded by hand: `eax = row - 4`, `if eax > 0x3b` ->
   `0x4083a0`; `ecx = 0x21`, `repnz scasb`, `jmp [ecx*4 + 0x40478f]` leaves `ecx = 32 - index`,
   so the pointer table is read from its end (first value -> last pointer) and an unmatched row
   lands on `pointers[0] = 0x4083a0`. 32 of the 64 rows have a body of their own. Every row the
   probe visited agrees with the map (0x3f scratch, 0x3d `0x6f4528`, 0x3b/0x13 mosaic,
   0x37 morph, 0x33 `0x713f28`, 0x2d/0x05 band, 0x09/0x08 scratch, 0x3e/0x29/0x28/0x0d/0x0c/0x00
   the picture paths). An earlier hand-built map in this session was wrong for rows 0x00, 0x05
   and 0x09 - the tables, not the frames, settle it.
3. `0x4027e6` ignores the `sin(t)*3000` argument and fills the row table with `trunc([0x86510c])`
   (the sine variant is `0x402811`). The rot bodies build it *before* the present and store
   `[0x86510c] = sin(t/10)*50 + cos(t/3)*40 + sin(t/7)*30` *after* (`0x407b27`), summed in the
   x87 and rounded to float32 once; measured presents' scrolls -22.5566082, -25.2004147,
   -74.9177856, -32.0122261, -14.6647806 all reproduce bit for bit with that one rounding.
4. The picture body's crossfade `0x418abf(dst, a, b, level)` weights its *first source* by
   `level`: with the freshly copied `0x752d28` as `a` and `0x723928` as `b`,
   `out = trunc(a*level/255) + trunc(b*(255-level)/255)`, `level = trunc(sin(t)*55 + 200)`,
   `zoom = trunc((sin(t/3)*35 + 650)*65535)`. Brute-forcing the level over 0..255 against the
   dumped frames gives exactly the formula's value for all five picture presents.
5. `0x5885f8`/`0x6055f8` are word tables; reading the shipped bytes as bytes was the mosaic
   body's whole difference. `0x41a0c0`/`0x41a0c2` are the rotozoom's `c0`/`c2` and match
   `trunc(750 - |sin(t/20)*300|)` / `trunc(sin(t/10)*350 + 650)` on every rot present; they
   stay put while other bodies run (the dumped `c0`/`c2` prove it).
6. The three loops fill the terrain frame with `(0x40-row)*0x04040404` (loop 2 `row`, or
   `0x01010101` when zero), copy it to the tunnel page and set
   `[0x86510c] = (cos(t/4)/5 + sin(t/10))*60`; loop 3 skips the terrain above row 0x20 and
   presents twice above 0x30 (`fprem(t, 0.1)` against 0.05 picks the black `[0x8764e8]`),
   nothing at 0x30. The terrain->tunnel copy is byte for byte the terrain, so the port points
   the tunnel at it instead of copying 64,000 bytes per present.

The four palette bodies (`0x407ea4`, `0x407ed3`, `0x40819f`, `0x4083a0`) draw the same frame and
differ in palette bookkeeping only (`0x417e60` walks `0x8764d8`/`0x8764dc`, `0x409d04` expands);
the port keeps `[0x87c11f]` and does not model the palette walks (no frame byte depends on them,
measured on the five picture presents). The entry state is the load-time one (the probe stops at
`0x404dac`), which the module documents.

### Orders 2-6 re-dumped

Every probe of orders 2-6 was re-run and every test re-run against the new dumps:

- **order 2** `re/o2probe.py` (5,698 presents, 40 dumped): `test-order2.mjs` **40/40** blur,
  **40/40** dither + zoom, and the 0x812a28 prefix and window check.
- **order 3** `re/o3probe.py /tmp/ad2/o3probe6 700`: `test-order3.mjs` **700/700** frames,
  **700/700** warp pages, dither, sprite, 13 adds + plate, flag 0x87650c - all exact, and the
  archive entry 0 / warp1 / warp2 dumps byte-identical to the shipped data.
- **order 4** `re/o4probe.py` (direct calls) and `re/o4run.py /tmp/ad2/o4run 40 20` (the
  timeline, 474 presents: 448 of order 4, 26 of order 5): `test-order4.mjs` passes every check
  (star tables, band map, sine table, 22 starfield calls, 8 band calls, fade table, the two
  crossfades, the noise table, the 8-present chain, the order's 40 dumped presents replayed
  from its first, and `t` rising with the timer).
- **order 5** `re/o5probe.py`, `re/o5probe2.py` and `re/wireprobe.py` re-run: `test-order5.mjs`
  passes the 16 blit cases (96/96 arguments), the warp on its three maps, the shade, the two
  plate scrolls, the line drawer (15 cases) and the metaball (5 cases). The whole-chain part
  needs `re/o5stages.py`, which was still running (order 5 starts after order 4, i.e. past a
  minute of demo time and tens of minutes of harness time).
- **order 6** `re/o6probe.py` and `re/o6run.py /tmp/ad2/o6run` (858 presents dumped):
  `test-order6.mjs` passes all 16 direct checks and **856 of 856 whole frames** byte for byte.

## Session 27 (2026-12-14): order 7 as one sequence - the three phases joined

Goal: play order 7 as one order. Sessions 23-26 had the three phases ported and exact on their
own probes, but each probe started from a different state: `re/o7probe2.py` ran phases A and B
as two scripted loops and `re/o7probe3.py` started phase C from the load-time buffers. Nothing
ran the demo's own fall-throughs between them, and nothing gave the player an order-7 sequence.

### The join is in the demo

The order is one piece of code from `0x406c57` to `0x407ff9`, and its three loops hand over by
themselves (`/tmp/ad2/full.dis`):

    phase A  0x4072b3  eax = cur; inc; inc; cmp pages; jne 0x406d23;  else 0x4072c6
    phase B  0x407526  the same; 0x407539 (phase C's setup) stores eax = pages into [0x8764cc]
    loop 1   0x407711  eax = cur; inc;      cmp pages; jne 0x4075cd;  else 0x407723 stores cur
    loop 2   0x40784e  the same, then loop 3
    loop 3   0x4079xx  the same, then the dispatch loop 0x407a3c
    dispatch 0x407feb  eax = cur; inc; inc; cmp pages; jne 0x407a3c;  else 0x407ff9

So phase A ends when the music order is `cur + 2`, phase B stores that order in `cur` and falls
into the C setup, the three music-order loops end at `cur + 1`, and the dispatch loop ends at
`cur + 2`. Order 7 enters with EAX = 17: order 6's exit check (`0x406c44`) leaves `pages` = 17 in
EAX and the setup stores it in `cur`.

The state joins too. The C setup copies page 17 over `[0x8764f4]` and clears `[0x8764ec]` /
`[0x8764e8]`, but it does **not** reset the rotozoom's `0x41a078` / `0x41a07c`, the terrain
camera `0x8650ec` / `0x8650f0` / `0x865104`, or the metaball phases `0x865074` / `0x865080` -
those keep what phases A and B left. A phase-C body after phase B therefore draws a different
frame than the same body in `re/o7probe3.py`, which starts from the load.

### The probe: one continuous run, one record per pass

`re/o7seq.py` (new) loads to `0x404dac` like the other order-7 probes, seeds the rotozoom scratch
with `(i*73 + 5) & 0xff`, jumps to `0x406c57` with EAX = 17, and then runs without scripting:
the tracker position is libopenmpt playing AD2.IT at the virtual clock, started at the first row
of music order 17 (154,919 ms, the order at which order 6's own rung ends), and the demo's own
16 ms timer advances `t`. The present sites are the seven calls of the three phases
(`0x40727a`, `0x40751c`, `0x407707`, `0x407844`, `0x407992`, `0x4079c1`, `0x4079d4`, `0x407b22`,
`0x407fdc`), and the records are taken at the **loop heads**, just after each head's
`call 0x4010b3` (`0x406d28`, `0x4072fc`, `0x4075d2`, `0x40772d`, `0x40786a`, `0x407a41`), because
a loop *pass* is the unit of the sequence: loop 3's row 0x30 pass presents nothing but still
advances the terrain, the tunnel ramp and the scroll. Each record carries row, pages, cur, t (the
float32 bits), the virtual clock, glow, the rotozoom knobs and `c0`/`c2`, `ec`/`f0`/`g104` and
the flags, plus the frames that pass presented (`p<pass>-<k>.bin`).

The run takes ~30 min (7,103 passes at ~0.25 s each; the load is ~15 s). It dumped 307 frames:
every 25th present plus every present of the last four passes of each phase (a ring of copied
frame bytes, flushed at a phase change).

Two bugs were the probe's, not the port's:

1. **The 16 ms timer is already registered by the load.** `0x404d1e` calls
   `timeSetEvent(16, 1, 0x401150, 0, 1)` and the load runs through it; adding a second timer in
   the probe advanced `t` twice per period (measured t 94.8 instead of 47.4 after 400 passes).
   `o7seq.py` now checks `E.TIMERS` for callback `0x401150` and only registers if absent.
2. **The frame buffers are reused every pass.** The first version dumped the phase ring at the
   end of the run and read the buffers then, so passes 116-118 were compared against pass 119's
   bytes (3 frames, 46k-54k bytes each). The ring now stores the bytes at present time.

### Result

`web/js/scenes/order07order.js` (new) joins the phases with the demo's own checks: `setupA`,
`renderA`, then `setupB` when `pages == cur + 2`, `renderB`, then `Order7PhaseC.start({cur:
pages})`, `loop1` / `loop2` / `loop3` / `dispatch` with `cur = pages` at each exit. `pass()` is
the unit and returns the frames the pass presented.

    ~/venv/bin/python3 re/o7seq.py /tmp/ad2/o7seq      # ~30 min
    cd web && O7SEQ=/tmp/ad2/o7seq node tools/test-order7order.mjs

    ok   every pass starts in the probe's phase (7103 passes) - 0 differ
    ok   every pass starts with the probe's cur - 0 differ
    ok   every pass presents the probe's frames - 0 differ
    ok   307/307 sampled frames byte for byte - 0 differ
    ok   the replay ends at order 8's setup - done
      passes per phase: A 1579, B 1579, loop1 789, loop2 789, loop3 789, dispatch 1578
      presents: 7089
    ok   A -> B join: 27/27 phase-probe presents byte for byte - 0 differ
    ok   the last phase-A present falls through to B with cur = pages - phase B, world.cur 2
    order-7 sequence checks passed

The A -> B part is also checked on the shorter `re/o7probe2.py` run (its last phase-A present
uses pages = cur + 2 by construction): 15 phase-A and 12 phase-B presents, 27/27 exact, and the
port's `cur` is 2 after the fall-through.

The order's measured sequence is shipped as `web/data/order7/timeline.json` (one record per
pass: `phase`, `row`, `pages`, `cur`, `t`, `ms`, `presents`, 7089 presents over 67,469 ms of the
demo's clock) and the player has an order-7 mode and includes it in the all-orders timeline. A
full replay costs ~8 s in node (1.1 ms a pass); live playback is inside the 9.5 ms present clock.
Order 7's band sine table at `0x843927` is shipped as `web/data/order7/sine.bin` (257 bytes, the
load state; it is not order 6's `sine.bin`, which the order-6 scene rebuilt).

**What is not claimed.** The presents between the 307 dumps are not compared (their pass's
phase, `cur`, frame count and the port's own state are). The run starts from the load state
(seeded scratch, `ax78`/`ax7c` 110/120, the load-time band sine), not from what a real order 6
leaves, so the entry state of the ported order 7 is the probe's. The player was not run in a
browser (no Chrome on this machine and no Firefox BiDi harness for this repo): the order-7 data
path was checked in node by replaying the shipped timeline (`7,089` presents, first frame 0
bytes different from the probe's), not by a page test. A backward seek replays the order from
its first pass and can take seconds.

## Session 28 (2026-12-14): order 8, the ending - the row/credits phase ported

Order 7 ends at order 8's setup `0x407ff9`; the demo's own order 8 runs from there to the `ret`
at `0x4087f9`. Reading it whole (`/tmp/ad2/full.dis`) shows four loops, each with its own
present:

    rows   0x40803e .. 0x40858a   present 0x40856e
           row clock, then: cur == pages            -> the row dispatcher 0x4083ed
                            else row <= 0x22        -> the row dispatcher 0x4083ed
                            else                    -> the text path 0x408061
           exits when cur + 2 == pages (0x408585)
    end-a  0x40858b .. 0x408653   present 0x40863b
           setup copies 0x7d2a28 over [0x8650d0] and the fade table 0x6549f8 over [0x8650e0];
           each pass clears [0x8764f4], calls 0x4032c8, zooms 0x733328 (0xa0,0x6e) and
           0x703f28 (0xa0,0x64); exits when cur + 2 == pages
    end-b  0x408654 .. 0x40871f   present 0x408704
           the same, with the fade 0x418759 of row*4 (0xff on row 0); exits at cur + 1 == pages
    end-c  0x408720 .. 0x4087fc   present 0x4087e2
           a fixed 36-row fade of the same picture, the two zooms driven by t
           (0x4156c4 / 0x41571c), the fade row*8; ends with the ret

The setup is `t = 0`, `[0x8764ac] = 0.1f`, `cur = pages`, `[0x865110] = 0x7d2a28`,
`[0x865114] = [0x8764e4]`, and archive call 17 (0x68b810) over `[0x8764ec]`.

`re/o8probe.py` measures the whole order in one continuous run from the load state
(`0x404dac`), the seeded scratch, EAX = 26 (the order order 7 leaves), the music at order 26's
first row and the load's own 16 ms timer. Per pass it records row, pages, cur, t, the flag
`0x87c11f`, the row history `0x876524` and the present's frame, both palettes and both palette
pointers; frames and palettes are copied at present time (the buffers are reused). The run
records 1,579 `rows` passes and then the ending loops (`end-a` onwards); this session only
replayed and ported the row phase, the loop structure above is from the disassembly.

### The row dispatcher and the palette

`0x4083ed` looks the row up in the value table `0x404813` (rows 63,62,61,60,56,54,48,46,44,40,
38,32,31,30,29,28,24,22,16,14,12,8,6,0) and jumps through `0x40482b`; a row not in the table
(or > 0x3f) takes the default `0x4087fd`, which only sets the flag. Rows 28-31 and 60-63 take
`0x40840e` (if `[0x876524] != row`, fill the palette `[0x8764dc]` with 0x3f and store the row);
then every listed row runs the shared block `0x40843d` (if the flag is set, fill and clear it)
and walks `[0x8764dc]` one step towards `[0x8764d8]` five times (`0x417e60`: byte-wise +-1
over 0x300 bytes). The present expands `[0x8764dc]` with `0x409d04` (each byte `<< 2`, stored
B,G,R at 0x864a68), copies 0x752d28 over `[0x8764f4]`, crossfades 0x723928
(`level = trunc(55*sin(t)+200)`), blits 0x812a28 at (0x96,0x32) with
`zoom = trunc((35*sin(t/3)+650)*65535)` and presents.

The text path (music moved on, row > 0x22) displays the *other* palette `[0x8764d8]`, copies
the picture and runs the lens inset (no 0x723928 crossfade), clears `[0x8764ec]`, zooms
0x733328 at (0xa0,0x6e) with `zoom = (0x8c - (0x40 - min(row,0x32))*10) << 16` and, when
`pages != cur && row > 0x26`, 0x703f28 at (0xa0,0x64) with
`zoom = (0x1f4 - min(row-0x20,0x12)*10) << 16`, then crossfades the text page over the picture
at `0xff - 8*(row-0x22)`.

`0x418abf`'s own convention, read from the code: `out = trunc(a*level/255) + trunc(b*(255-level)/255)`
with a the second push and b the third (the tables 0x6549f8 / 0x6648f8 index `level*256 + a`).

### Result

`web/js/scenes/order08.js` ports the rows loop (both paths); the ending loops are not ported.
`web/tools/test-order8.mjs` replays every `rows` pass:

    ~/venv/bin/python3 re/o8probe.py /tmp/ad2/o8probe
    cd web && O8=/tmp/ad2/o8probe node tools/test-order8.mjs

    passes 1579 (rows; the probe has 122 ending-loop passes, not ported)
    frames 162/162, palettes 162/162, state 1579/1579
    order 8 rows checks passed

Two things had to be measured rather than guessed:

1. **The probe's records are at the loop head**, i.e. the flag/row history in a record is the
   state *before* that pass's dispatcher. The first test compared them after the pass and every
   flip looked off by one; comparing the pre-pass state made 1,579/1,579 exact.
2. **The text blit reads past its source page.** `0x419a75` samples with a 256-byte row stride,
   so at extent 59 (row 39) its last two rows read 64,256..64,767 - past the 64,000-byte page.
   In the original those bytes are the next bytes of flat memory (the pages are 0xfa00 apart
   but laid out contiguously). The port now ships the 1,536 bytes after each text page
   (`0x743328` after 0x733328, `0x713928` after 0x703f28, `web/data/order8/*_tail.bin`) and
   feeds them to the blit; before that 2 of 162 frames differed by 63 bytes (rows 157-158).

**What is not claimed.** The three ending loops (end-a/b/c, whose picture 0x4032c8 writes) are
measured by the probe but not ported; the test skips their passes. Order 8 is not in the player
yet, so no browser check. The frames between the 162 sampled presents are not compared (their
pass's flag/row history and palette pointers are). The run starts from the load state, not what
a real order 7 leaves; the setup only reads `[0x8764e4]` and overwrites `[0x8764ec]`, so the
port is exact for the probe's entry state.

## Session 29 (2026-12-14): order 8's ending loops - decoded, not ported yet

The three ending loops (end-a `0x40858b`, end-b `0x408654`, end-c `0x408720`) all call
`0x4032c8` and then zoom the two credit pages onto the frame, so the picture behind the ending
is *not* a variation of the rows phase. Reading `0x4031b5` (the scene's init, called once from
the load at `0x4044a5`) and `0x4032c8`/`0x426024` shows what it is:

* `0x4031b5` sets `[0x8650d0] = 0x45bc0000` and `[0x8650e0] = 0x45bd0000` (two 64 KB tables),
  allocates `0x31f8` bytes for `[0x8650e4]` (1,066 12-byte vertices), sets the three angles
  `[0x47bd48]` / `[0x44bce8]` / `[0x47bd38]` to 0, builds the three base vectors
  `0x47bdf0` / `0x47be20` / `0x47bdd8` from `sin` of two constants (`0x415484`, `0x41548c`),
  and points `[0x8650e8]` at `[0x8764f4]` (the frame the lines go into).
* `0x403061` builds a 3-angle rotation matrix as 9 doubles at `0x47bcf0`..`0x47bd30`;
  `0x403152` applies it to a vector of three doubles.
* `0x4032c8` rotates the three base vectors, derives three step vectors
  (`0x47bd50/58/60`, `0x47bd68/70/78`) from them, and fills the vertex grid: 26 rows
  (`0x1a`) x 41 columns (`0x29`) = 1,066 vertices, each projected with `q = 0x4154c4 / t`
  (and, past `0x4154cc`, replaced by a vertex whose level byte is `0xff`), the x/y/level
  truncated and stored, while `t` advances by the row and column steps. It then calls
  `0x426024`.
* `0x426024` is the renderer: it copies the 41 vertices to its scratch area at `0x42623c`
  (the bytes there are leftover strings in the EXE, overwritten every frame), and then runs
  26 x 8 x 40 iterations that write textured, additively lit points into `[0x8650e8]`,
  reading a byte from the two 64 KB tables at `[0x8650d0]` / `[0x8650e0]` indexed by bits of
  the segment coordinates and storing it at `edi+ebp`. That is why end-a's setup copies
  0x7d2a28 over `[0x8650d0]` and the fade table 0x6549f8 over `[0x8650e0]`.

The decode is from the disassembly; none of it is ported. The probe now records what a port
needs to be diffed stage by stage: every present's vertex array (`m<pass>.bin`, 12,792 bytes at
`[0x8650e4]`) and the three `t` values (`t1`/`t2`/`t3` in the meta), besides the frame.

Next steps, in order: (1) port `0x403061` + `0x403152` as double maths and diff the matrix and
the three rotated base vectors (not yet dumped - add them to the probe); (2) port the grid
fill and diff `m<pass>.bin` on the ending passes; (3) port `0x426024` and diff the frame;
(4) then the three loops themselves, which are simple (end-a: clear `[0x8764f4]`, `0x4032c8`,
zoom 0x733328 at (0xa0,0x6e) with zoom 0 and 0x703f28 at (0xa0,0x64) with zoom 0x1400000,
present; end-b: the same with the row-4 fade `0x418759` and the `0x87c11f` flag; end-c: the
36-row version with the two zooms moved by `t` and the row*8 fade). The x87 is in double
precision here (doubles through `fldl`/`fmull`/`fstpl`), so `Math.sin`/`Math.cos` will need
checking against the emulator's glibc values before the grid can be exact.

## Session 30 (2026-12-14): order 7 on the player's timeline, checked in Firefox

Three things were wrong in the player once order 7 was in it, all visible only with the port in
a browser:

* `drawPort()` computed the present as `round(pos / 9.5)` for every port.  Order 7 is one
  sequence of 7,103 loop passes presenting 7,089 frames, unevenly (0, 1 or 2 per pass), so the
  seek bar could not show a given millisecond's pass.  It now uses `kAt(ms)`: the last present
  whose measured millisecond (from `web/data/order7/timeline.json`, `re/o7seq.py`) is at or
  before the time.  `replayPort()` got the same for the orders that ship a per-present `ms`
  table (`web/data/scenes.json`), and `sequencePort()` uses `kAt` too.
* `draw()` never set `#tend` in a port mode: the end-of-timeline label kept the capture's
  20.7 s.  It is now `fmt(portEnd())`, i.e. order 7's own 67.469 s = 1:07.5.
* orders 4-7's buttons stayed hidden until another port button was pressed, because
  `loadAssets()` was only called from `setMode()` when `assets` was empty.  The assets are now
  fetched once at startup behind a shared promise (`loadAssetsOnce()`), so the buttons appear
  when their data is there.

`web/tools/fftest.mjs` is the browser check for this machine (no Chrome): it serves `web/`
itself and drives snap Firefox headless over WebDriver BiDi (profile under
`~/snap/firefox/common`, the snap cannot read the host `/tmp`).  It reads the same timeline the
player does and checks **21/21**:

* `about.html` and `porting.html` load, every local link resolves;
* capture mode: 1 level at 0 (the fade-in) and 55 at 90 %; canvas 818x613 = 1.334;
* order 7: button shown, mode reports `order 7, A, row 0, pass 1`, `#tend` 1:07.5;
* seeks to 25 / 50 / 75 % show exactly `order 7, B, row 15, pass 1776`,
  `order 7, loop1, row 31, pass 3544` and `order 7, loop3, row 47, pass 5320`, the passes
  `timeline.json` records for those milliseconds;
* the frame is a pure function of the time (mode switched away and back, same FNV hash and
  level count), play moves the clock 0:27.0 -> 0:28.5, pause freezes clock and frame;
* the all-orders timeline: 0 % is `order 0, present 0`, 100 % is
  `order 7, dispatch, row 0, pass 7103`;
* 0 console errors.

`web/tools/test-player.mjs` (Chrome/CDP) got the same order-7 block and its sequence-end
expectation changed to order 7; **it has not been run** (no Chrome on this machine).

The mapping is exact against the measured timeline, and that timeline is one continuous run of
the demo's own order 7 under the virtual clock (as with every probe here), not what a real PC
interleaves; the frames themselves are the ones `test-order7order.mjs` proves (307/307 sampled
frames, 7,089 presents).

## Session 31 (2026-12-14): order 5's whole-chain replay measured

`test-order5.mjs` has had a whole-chain section since session 19, but session 26's re-run of
every probe left it unrun: `re/o5stages.py` walks the demo's own timeline, so it only reaches
order 5 after order 4 (about 20 minutes of harness time), and the dump it points at was missing
after `/tmp` was cleared.  The probe run in `/tmp/ad2/o5stages` (npres 4, 9 order-5 presents
recorded, `o5stages.log` "done, 9 order-5 presents") supplies what the test needs, and it now
passes - the only changes were pointing the test's defaults at the path the README documents
(`/tmp/ad2/o5stages`, with `O5SETUP` falling back to the same run):

* `order5/blit.bin` (65,536 bytes) equals the probe's `setup_blitsrc.bin`, i.e. the copy of the
  zoom page the setup makes at `0x7f2a28`;
* **5 presents** replay from the clear and the six `0x419a75` blits through the whole chain -
  `blit.bin` (all 64,000 bytes), then `warp.bin`, `morph.bin`, `shade.bin`, `plate.bin` and
  `frame.bin` - each byte for byte on rows 0-198, 5/5;
* the metaball's phases come from the previous present's `[0x865074]` / `[0x865080]` (0 and 20 on
  the first, as `0x4040a6` starts them), and the plate scroll is the counter after its increment.

Two caveats stay: the warp never writes `dest[0]` (it keeps the previous present's byte) and its
last row reads map words past the 64,000-word field, where the demo reads its own heap, so those
are excluded (rows 0-198, from byte 1).

With this, every order 2-6 check in the README's list has been run against a fresh dump and
passes.  There is no Chrome on this machine, so nothing here is a browser result.

## Session 32 (2026-12-14): order 7 in the browser - pixel-exact, and a seek that no longer freezes

Ran `web/tools/fftest.mjs` against the order-7 mode with a real pixel comparison this time.
`web/tools/o7frame.mjs` builds the order from the data `web/` ships (the same asset list as
`makeOrder7()` in `player.js`) and replays it to a given present; the test dumps the canvas RGBA
and compares all 256,000 bytes:

* presents 1775 (25 %), 3543 (50 %) and 5319 (75 %) - **identical**, 0 bytes differ, in every
  channel. So the browser draws exactly the port's frame for the measured millisecond, not just
  a frame that looks plausible.

What was broken: the seek replays from the order's first pass, at 0.3-1.1 ms per pass.
Measured in the page, a seek from the first pass to 50 % (3,543 passes) blocked the thread for
**4,017 ms**, and the slider handler ran on every `input` event, so dragging from 75 % to 25 %
queued a multi-second freeze per event.

Fixed in `web/js/player.js`:

* `order7Port()` gained `seekSlow(k)`: the replay runs in ~8 ms slices between `setTimeout(0)`
  yields, a `token` cancels it when a newer seek arrives, and the label reads
  `order 7, seeking to present N of 7089...` while it runs. `seekAt()` and `sequencePort()`
  route a backward seek or a forward jump of more than 400 presents through it, so entering
  order 7 from the all-orders timeline is sliced too; forward steps (playback, arrow keys) stay
  synchronous.
* the seek slider is debounced by 80 ms in the order-7 and all-orders modes (capture mode and
  orders 0-6 keep the live drag, their replay is short), and sets `seeking...` at once so the
  user (and the test) can see a seek is in flight.

Re-measured: 20 ms timers fired within **32 ms** over 1,049 ms of polling while a seek ran, and
the frame appears after ~2.5-3.6 s in total (the same work, no longer blocking). The test now
checks that too. `fftest.mjs` is **25/25**; `test-player.mjs` (Chrome, not run here) got the
same waits for the deferred seek.

Not done: checkpoints of the scene state would cut the 3.5 s to well under a second, but the
order's state is two class instances with typed buffers, so that is a separate piece of work.

## Session 33 (2026-12-14): order 8's ending picture - the renderer is exact, the generator is not yet

Added `re/o8gen.py`: it boots the demo to its load state, then calls `0x4032c8` directly with
controlled inputs (three angles, the timer, two texture tables filled with a known pattern, the
grid and frame cleared) and dumps every stage - the nine matrix doubles, the base/rotated
vectors, the column and row steps, the 26x41 grid and the frame the renderer painted.
`web/tools/test-o8gen.mjs` replays those 7 cases.  `web/js/scenes/ending08.js` is the port.

**Exact: the renderer `0x426024`, 7 of 7 frames byte for byte.** It holds a copy of one grid row
(41 vertices x {x, y, level}), and for every pair of rows draws 8 scanlines: the copy advances by
`(next - current) >> 3` after each scanline, and each of its 40 segments is walked in 9 steps of
`(v[c+1] - v[c]) >> 3`, sampling

    a = tabA[((y >> 8) & 0xff) << 8 | ((x >> 8) & 0xff)]
    b = tabB[(a << 8) | ((level >> 8) & 0xff)]

and storing `b` every pixel (the 9th step of a column is the 1st of the next, which overwrites
it).  The 9-pixel stride is why 40 columns x 8 pixels make the 320-wide scanline, and why 26 rows
x 8 scanlines run 8 lines past the 200-line frame, as the demo's do.

Decoded on the way, and checked against the dumps:

* `0x40a698` is not a rounding helper: it writes `0x1f` into the second byte of the control
  word, i.e. RC = 11, **round toward zero**, then `frndint`.  Every projection "round" is a
  truncation (this was worth 1 unit on the first vertex alone).
* the base vectors `0x4031b5` leaves are `(-sin a, sin b, 1)`, `(+sin a, sin b, 1)` and
  `(-sin a, -sin b, 1)`, with `a = 0.785382413395` and `b = 0.5235882755966667`; the second one
  is the low dword of `+sin(a)`, which the disassembly makes easy to read as `-sin(b)`.
* the projection is `t = |6.0 / depth|` (`0x4154c4`), the far branch at `|t| > 65.4` writes only
  the level `0xff`, and the three stored integers are `trunc(t*x*1024)`, `trunc(t*y*1024 +
  centre)` and `trunc(-t*1000)`, where the point is `(x, depth, y)` - the screen y is the third
  rotated component and the depth is the second.
* the matrix `0x403061` is `Rx(-a1) * Rz(-a2) * Ry(-a3)`; a search over all 6 orders and 8 sign
  combinations fits 5 dumped matrices to 1.1e-16.

**Not exact yet: the generator.** The grid's x comes out equal on all 7 cases and 7/7, but one
matrix entry still differs in 5 cases (by up to 0.69 - not rounding) and the grid's y differs on
about 900 of the 1,066 vertices, so one of the nine formulas or the y projection is still wrong;
the level column has not been compared yet.  `test-o8gen.mjs` asserts the renderer only and
prints the generator as `info` until it matches.

**Not ported: the three loops.** end-a (`0x40858b`) copies the two tables, then each pass clears
`[0x8764f4]`, calls `0x4032c8`, zooms `0x733328` at (0xa0,0x6e) with zoom 0 and `0x703f28` at
(0xa0,0x64) with zoom 0x1400000 and presents; end-b (`0x408654`) sets the flag `0x87c11f` and
only fades (`0x418759`, 0xff) and blits when row is 0 and the flag is clear; end-c (`0x408720`)
moves the two zooms with `t` (`0x4156c4`, `0x41571c`) and fades by row*8.  So order 8 is still
not playable.

## Session 34 (2026-12-14): order 8's ending loops and the order in the player

- **The generator's two wrong bits.** The matrix was recovered symbolically from the x87 stack
  (operation order `Rx(-a1)·Rz(-a2)·Ry(-a3)`) and `m[6]`'s sign fixed: matrix 7/7, worst entry
  error 0.00e+00. The grid's y was not a matrix problem at all: `[0x47bd80]` is the projection's
  y centre and the routine's tail leaves `t*2600` there, so each call centres on the previous
  call's value. Chained, all 1,066 vertices' x, y and level match on all 7 cases
  (`web/tools/test-o8gen.mjs` prints `matrix: 7/7`, `grid: 7/7`).
- **The loops** (`web/js/scenes/ending08.js`: `Order8Ending.passA/passB/passC`). Replayed on
  `re/o8probe3.py`'s continuous run: mesh dumps 2,368/2,368 byte for byte, sampled frames
  367/367. Three differences, all in the wiring:
  1. end-b's setup `0x40865e` raises `0x87c11f`, so its first row-0 pass takes the fade path with
     `row*4 = 0`; the port had flag 0 and faded 0xff (49,870 bytes of one frame). `startB()`.
  2. end-c's second page: `0x408798` is `fsubrs 0x41571c`, i.e. `trunc(160 - t*5)`, not
     `t*5 - 160` (508-byte sliver on rows 0-31; the later rows are black and hid it).
  3. rows loop untouched, still 162/162.
- **Player**: `web/data/order8/timeline.json` (from the probe meta, `t` as the float value:
  5,131 passes, 1 ms each of 222.383-271.118 s), `order8Port()` (one present per pass, so `k` is
  the pass index; `startB` on the end-b transition), mode button `m-order8`, all-orders timeline
  now runs 0-8. `node tools/fftest.mjs`: **29/29 checks pass** (the new ones: the mode's first
  note `order 8, rows, row 0, pass 1`, a 50 % seek lands at `order 8, end-a, row 15, pass 2566`,
  and the replay is a pure function of the time).
- Commands: `node tools/test-o8gen.mjs`; `O8=/tmp/ad2/o8probe3 node tools/test-order8.mjs`;
  `node tools/fftest.mjs`.

## Session 35 (2026-12-14): the player draws each frame with the demo's own palette

- Found while wiring order 8: `drawPort` used one fixed LUT (order 0's colour table) for every
  mode, though the ports already returned `palette`/`palRaw`. The demo's present expands whatever
  is in `[0x8764d8]`/`[0x8764dc]` (`0x409d04`), and order 8 changes it (rows 28-31/60-63 fill it
  with 0x3f, every listed row walks it, the ending's end-a setup expands `[0x8764d8]`), so order 8
  was displayed in the wrong colours.
- Fix: `web/js/player.js`'s `drawPort` builds a 256-entry LUT from `p.palette` when the frame has
  one; `ending08.js` now takes `palD8`/`palDc`, expands `palD8` in the constructor (the `0x409d04`
  formula, `<< 2` stored B,G,R) and returns `{ pixels, palette }` from `passA/passB/passC`. Rows
  frames already carried theirs.
- Checked: order 0's archive-derived palette equals `data/order0/palette.bin` (0/768 bytes), so
  only order 8's colours move. A new node reference `web/tools/o8frame.mjs` (same assets as
  `makeOrder8()`, replays passes 0..k, RGBA through the frame's palette) is compared with the
  browser canvas in `web/tools/fftest.mjs`: **identical** at end-a pass 2,566 (50 % seek) and at
  rows pass 350 (row 28, the white palette). 30 checks pass, 0 console errors.
- Commands: `node tools/test-o8gen.mjs`; `O8=/tmp/ad2/o8probe3 node tools/test-order8.mjs`;
  `node tools/fftest.mjs`.

## Session 36 (2026-12-14): write-ups, and why order 5's mode is four presents

- **Write-ups** (the brief's deliverable): `WRITEUP-asm.md` (the self-patching additive zoom blit
  `0x419a75` and its shift count read from inside the instruction, the rotozoom band `0x41a1ba` and
  the `adc` carry from `0x41a39a`, the table crossfade `0x418abf` with no clamp, the saturated
  fades `0x418759`/`0x418781`, the x87 matrix `0x403061` in stack order - `Rx(-a1)*Rz(-a2)*Ry(-a3)`
  - the round-toward-zero helper `0x40a698`, and the ending renderer's `>>3` interpolation) and
  `WRITEUP-effects.md` (the shared machinery and order 0..8).  Built with
  `bash tools/mkwriteups.sh dilemma_angeldust2 web` -> `web/writeups/` (2 pages, 48K) and linked
  from the three site pages' nav.
- **Order 5's mode is not the order**: `scenes.order5` comes from `re/o5stages.py`, the whole-chain
  check, which dumps only the presents it replays - 4 of them, `ms` 0..28.5, rows 0..1 (the frame
  is not blank: mean level 29/255, 37k nonzero pixels - it is simply 28.5 ms long).  Orders 4, 6,
  7 and 8 have full-order run scripts (`o4run.py`, `o6run.py`, `o7seq.py`, `o8probe.py`); order 5
  never had one.
- New `re/o5run.py` (present 0x409d3f, loop 0x406536..0x4068ed, stops at order 6's setup
  0x4068f3): records every order-5 present's row, `t`, plate scroll `[0x4257ba]`, `[0x87c124]`,
  `pages`, `cur`, `win` and the harness clock, dumping every 10th frame and the last five.
  `web/tools/mkscenes.mjs` now prefers `O5RUN`'s meta over the stage dump, and
  `web/tools/test-order5run.mjs` replays the whole order and diffs every dumped frame.  The run
  takes about an hour of harness time (the demo reaches order 5 after ~10,700 presents); started
  here, not finished, so the shipped `scenes.order5` is still the four-present table.

## Session 37 (2026-12-14): AD2.IT in the player through libopenmpt

- **The module now plays.** `web/vendor/` gains chiptune3 (`chiptune3.js`,
  `chiptune3.worklet.js`, `libopenmpt.worklet.js`, MIT - copied from `acme_303/web/vendor/`)
  and `web/assets/ad2.it` is the demo's own 974,093-byte module. The player (`web/js/player.js`)
  creates the AudioContext on the first Play press (a page can only start audio from a gesture),
  loads the module through the worklet and plays it; Play/pause, the seek bar and the arrow keys
  move the module with the picture. While playing, the module is the master clock: a drift over
  0.15 s re-anchors the picture (the worklet posts its position every render quantum; the handler
  is throttled to 10 Hz).
- **Each mode starts at its own section.** The demo switches scene when the tracker reaches a
  given music order (`[0x876550]`), measured at each scene's first present: order 0 -> 0,
  order 1 -> 1, order 2 -> 3 (pages = 3 at present 5656, `re/o2probe.py`), order 3 -> 9
  (`re/o3probe6/meta.json`), order 4 -> 11 (`re/o4run.py`), order 5 -> 13
  (`re/o5stages/meta.json`), order 6 -> 15 (`re/o6run.py`), order 7 -> 17 (`re/o7seq.py`),
  order 8 -> 26 (`re/o8probe.py`). New `re/mkmusicmap.py` walks AD2.IT with libopenmpt
  (`re/itclock.py`), takes the first row of each of those orders and writes
  `web/data/music.json`: offsets 0, 19,989.4, 53,721.4, 94,949.4, 109,941.4, 124,933.4,
  139,925.4, 154,919 and 222,383 ms (the last two are the continuous runs' own first-present
  times; the others are the first row of the order the scene starts on, rounded up to 0.1 ms
  so the player never lands just before a row). The all-orders sequence takes each part's
  offset, so the music jumps where the picture cuts.
- **Measured:** libopenmpt reports duration 279.851 s and 32 orders; rendering the whole module
  at 48 kHz peaks at 0.8334, so the player's gain is 1.0 (no attenuation, no clipping).
- **Checked in the browser** (`web/tools/fftest.mjs`, new 4b block): **35/35 checks pass**, no
  console errors - the module loads with duration 279.851 s, order 7's offset is 154.917 s, a
  seek moves the target to 171.785 s (order 7 at 25 %), the sequence's last part uses order 8's
  offset 222.381 s, and the module position advanced 171.78 -> 173.11 s while playing. The
  advance check is skipped (with a message) if a headless Firefox keeps the context suspended;
  here it ran. The audio itself was not heard (no speakers are monitored on this machine).

## Session 38 (2026-12-14): order 5's whole order, the music clock checked, mute/volume

- **Order 5's whole order.** The `re/o5run.py` run started in session 36 finished: **448
  presents**, rows 0..63 twice, **15,006 ms** of the demo's clock. The port was only 4/50 on
  the dumped presents, every miss in the last row (0-13 pixels). A stage-by-stage diff
  (`/tmp/ad2/o5stagecmp.mjs`) put the divergence in the **warp**: its last row reads map words
  `k+320` past the 128,000-byte field, and the demo's heap there is not zero while the port
  assumed zero. The probe was re-run with a `maptail.bin` dump (640 bytes at map+0x1f400);
  shipped as `web/data/order5/map_tail.bin` (the warp takes it as an optional fourth
  argument). With it: **50/50 dumped presents byte for byte** (`test-order5run.mjs`), and
  `test-order5.mjs`'s 5-present chain now compares **whole frames** (5/5) instead of rows
  0-198.
- `scenes.order5` is the run's table - row, measured `ms`, float32 `t`, plate `scroll`, `c124`,
  `pages` and `start_ms` (124,962, the harness clock of the first present). New
  `web/tools/mkorder5mode.mjs` merges it into `scenes.json` without needing every other dump;
  `mkscenes.mjs`'s `O5RUN` block writes the same fields and the tail. The browser mode is now
  the order: **0:15.0**, and a 50 % seek lands on present 223.
- **The music clock, checked** (new `re/musicclock.py`): for every present it asks libopenmpt
  for the row at the player's module time and compares it with the harness's row. Order 0
  **64/64**; order 5 **446/448**; order 7 **7,095/7,103**; order 8 **5,127/5,131** (each miss is
  one row at a boundary; the module order matches every present of 7 and 8); order 1 463/488.
  Orders 2, 3, 4 and 6 ship a **synthetic** `ms = present * 9.5` clock, so their rows cannot
  match the harness: 686/789, 600/700, 9/448 and 5/856. Order 4 is worst because the harness
  presented it about every 16.7 ms (its rows advance ~117 ms per 7 presents), so that scene's
  picture runs 1.76x fast - a pre-existing limit of its table, not the music offset. Fixing it
  needs `o2probe`/`o3probe`/`o4run`/`o6run` to record the harness clock.
- **Offsets fixed** in `re/mkmusicmap.py`: round the millisecond up (rounding down put the
  player just before a row and the tracker reported the previous one), anchor orders 1-6 on
  the first row their table recorded, use order 5's `start_ms`, and use orders 7/8's first
  measured present (154,919 and 222,383 ms; the order start is 2 ms earlier).
- **Mute/volume**: a Mute button and a range slider (`M`) scale the libopenmpt gain. Measured
  peak 0.8334 at unity, so the default gain 1.0 does not clip; `fftest` checks gain 0 when
  muted and 0.5 at 50 %.
- **Browser**: `node tools/fftest.mjs` **39/39**, 0 console errors (new checks: mute, volume,
  order 5's 0:15.0 whole order and its 50 % seek, the sequence's order-8 offset, the music
  targets).
- **Push and Pages**: pushed `4ffd1f5`; the first Pages run failed with the known transient
  "Fetching artifact metadata failed" (`gh run 49332696370`), so a fresh `gh workflow run Pages`
  was started (`49334832590`) and succeeded. The live site then served `/assets/ad2.it`
  (974,093 B) and `/vendor/libopenmpt.worklet.js` (1,539,353 B), both HTTP 200.

## Session 39 (2026-12-14): the harness clock of every present, so orders 2-4 and 6 stop faking it

- The order probes recorded row, window, `t` and the music order, but not the harness clock, so
  `scenes.order2/3/4/6` had `ms = present * 9.5` in `scenes.json`.  Instead of re-running four
  probes (each replays the demo from the start), new `re/clockrun.py` hooks the present call
  once and records, for every present from the demo's start to the end of order 6, `{n, ret, row,
  pages, cur, win, t, ms}` (the last is `E.CLK['ms']`).  The run finished in ~35 minutes:
  **13,326 presents, 154,948 ms**, ending after order 6's 856th present.
- Block sizes by present return address: order 0's loops 2,106 + 2,104 + 1,446, order 2 789
  (`0x40533d`), order 3 1,578 (`0x406081`), order 4 448 (`0x4064cb`), order 5 448 (`0x4068c0`),
  order 6 856 (`0x406c3f`).
- `web/tools/mkscenes.mjs` now takes the clocks from `CLOCKRUN=/tmp/ad2/clockrun`: it aligns a
  table with its return-address block, checks every row against the table (0 mismatches for
  orders 1, 2, 3, 4 and 6), and writes `start_ms` (the first present's harness time) plus
  `ms[i] = ms[i] - start_ms`.  Measured spans: order 1 20,006..24,625; order 2 53,733..61,219;
  order 3 94,963..101,611 (its first **700** presents, the ones `re/o3probe6` dumped - the loop
  actually runs 1,578 presents, and the other 878 are not ported); order 4 109,954..124,960
  (**15.0 s**, not the 4.2 s the synthetic clock gave it); order 5 124,962..139,968; order 6
  139,970..154,948 (**15.0 s**, not 8.1 s).
- Two traps the merge exposed.  `re/o2probe.py`'s `/tmp` dump now holds only its first 42
  presents (the shipped table's 789 rows came from an earlier run), so order 2 is rebuilt from
  the clock run: its 789 rows match the shipped table **789/789**, and its window follows
  `0x367` from 0 as before.  And the first clock merge dropped order 1 (its
  `re/frame_oracle.py` dump is gone); the table was restored from the shipped `scenes.json`
  (its 488 rows match the clock run at global presents 2105..2592, **0 mismatches**) and its
  measured clock attached.  `mkscenes.mjs` now starts from the shipped file, so a missing dump
  can no longer erase a ported order, and its order-3 default path was fixed to
  `/tmp/ad2/o3probe6`.
- `re/mkmusicmap.py` now prefers `start_ms`; `web/data/music.json` offsets became 20,006.0,
  53,733.0, 94,963.0, 109,954.0, 124,962.0 and 139,970.0 for orders 1-6 (order 7 154,919.0 and
  order 8 222,383.0 unchanged).
- `re/musicclock.py` uses a 1 us guard for the measured tables (the player's time and the
  harness's are the same measured value); the 0.2 ms guard stays for order 0's `itpos.json`
  and orders 7/8's derived clocks, where it compensates their rounding.  Result: **13 of
  15,805 presents differ**, every one by a single row at a boundary - order 0 64/64, order 1
  487/488, orders 2-6 **all presents exact** (789, 700, 448, 448, 856), order 7 7,095/7,103,
  order 8 5,127/5,131; module order matches every present.  Before this session 1,532 presents
  differed.
- Re-ran every affected test: order 2 40/40 blur, 40/40 dither+zoom; order 3 700/700 adds and
  plate, 700/700 whole frames; order 4 448 presents, `t` rises; order 5 50/50 dumped frames and
  the 5-present chain whole frames; order 6 856/856 whole frames.  Browser suite
  `web/tools/fftest.mjs`: 39/39, 0 console errors.

## Session 40 (2026-12-14): order 3's whole order, and the demo has no order after 8

- **Order 3's remaining 878 presents.** `re/o3probe.py` had only dumped the first 700 of the
  order's 1,578 presents, so its scene table stopped at 6.6 s of a 15.0 s order.  Re-ran it with
  `DUMPN=1578` into `/tmp/ad2/o3probe6` (the run replays from boot: 11,575 presents, ~25 min,
  1,578 dumped frames).  The probe's rows match the clock run's order-3 block **1,578/1,578**.
- `web/tools/mkscenes.mjs` rebuilt `scenes.order3`: **1,578 presents**, `start_ms` 94,963,
  `ms` 0..14,989, `glow` nonzero on **187** presents and **888** distinct float32 `t` values.
  The second half is where the order's brightness path lives: the music moves to page 10 while
  `cur` is 9 (first at present 787), so rows >= 0x30 add `(row-0x30)<<4` and the row-0 presents
  add the 0xff flash once the flag is set.  `0x407c84` gates that flash on `[0x87650c] == 1`,
  which is what `mosaicBrightness` does.
- **Checked, the whole order** (`PROBE=/tmp/ad2/o3probe6 node web/tools/test-order3.mjs`, exit
  0): warp 0x41996c **1,578/1,578** pages, dither 0x401180 mode 3 **1,578/1,578**, sprite
  0x41a4b6 **1,578/1,578**, 13 adds + brightness + plate **1,578/1,578** frames and flag
  **1,578/1,578**, and the whole `Order3Scene` chain (archive entry 2 + warp1/warp2/strip)
  **1,578/1,578** frames byte for byte.  Archive entry 0, warp1.bin, warp2.bin and
  `buildWarpMap()` still differ in 0 bytes.
- **Music clock**: `re/musicclock.py` now checks order 3's **1,578** presents with **0**
  differing (module orders 9..11); the total is **13 of 16,905** presents (order 1 487/488,
  order 7 7,095/7,103, order 8 5,127/5,131, everything else exact).  `re/mkmusicmap.py`'s
  offsets are unchanged (order 3 94,963.0, order 4 109,954.0).
- **There is no order after 8.**  The whole demo is one function: `0x40488f`
  (`push ecx; push edi; enter 0x3c,0`) .. `0x4087fc` (`leave; pop edi; pop ecx; ret`), with
  order 8's setup at `0x407ff9` and its ending loops running to that `ret`.  Its only call site
  is `0x409e94`; the caller then calls the shutdown `0x409d67` (audio close, timer kill) at
  `0x409e99` and the restore/exit wrapper `0x40a415` at `0x409ea0`, and returns.  So the
  README's and porting page's "the orders after 8 are not ported" was wrong: order 8 is the
  last scene, and no order follows it.  Both pages now say so.

## Session 41 (2026-12-15): the order 7 -> order 8 hand-off, checked and carried

Goal: README next-step 1 - the probe's order 8 began from the load state, so nothing checked
that order 8 starts from what order 7 leaves.  The palette pair `[0x8764d8]` / `[0x8764dc]`
and the page flag `[0x87c11f]` turned out to be the whole carry: scanning every reference in
the image (`objdump -D -j AUTO -j DGROUP ad2.exe`) finds only the load setup (`0x404446` ..
`0x40453b`, which zeroes the three 768-byte buffers), order 7's dispatch bodies
(`0x407a41`..`0x4083a5`) and order 8 (`0x408061`..`0x408802`).

- **Load state**: `[0x8764d8]` is archive entry 30 (decoded there by `0x404bc7`; a 1..63 ramp,
  = `web/data/order8/pal_d8.bin`), `[0x8764dc]` is all zero (`pal_dc.bin`), the flag and the
  row history `0x876524` are 0 (.bss).  (An early guess that `pal_d8.bin` was all 1s came
  from reading only its first bytes - it is 15 ones then a ramp.)
- **Order 7's dispatch bodies**: `0x407ea4` / `0x40819f` test the flag (fill `0x8764dc` with
  0x3f if set), clear it and walk `0x8764dc` five steps towards `0x8764d8` (`0x417e60`);
  `0x407ed3` walks five steps without the flag work; the default picture `0x4083a0`, band,
  scratch, mosaic, picC, picD and morph set the flag to 1.  Replayed over the 1,578 dispatch
  rows of `web/data/order7/timeline.json`, the pair converges (`dc == d8`) and the last pass
  (row 0 -> `0x4083a0`) leaves flag 1.  The port's `order07c.js` now models all of it
  (`paletteStep`, `paletteWalk`, `paletteEnd`, and `dispatch()` branches on the body address);
  `order7PaletteAfter(timeline, {palD8, palDc})` replays the walk without drawing.
- **The probe**: new `re/o8join.py` loads to `0x404dac`, seeds the scratch, sets the virtual
  clock to 207,399 ms (the dispatch loop's first measured ms), jumps to the phase C setup
  `0x407539` with EAX = 21 and forces the three music-order loops to exit on their first pass
  (pages = cur + 1 at their heads; the palette walk is not affected - phases A/B and loops 1-3
  never touch the pair), then lets the dispatch loop fall into order 8 (`0x407ff9`) and 60
  rows passes.  Run: 1,576 dispatch passes, 60 rows passes (the shortcut clock is a hair off
  the shipped timeline's 1,578 passes, so the test replays the probe's own recorded rows).
  Measured: `[0x8764dc]` before all 1,576 passes and the flag before all match the model (0
  bytes differ), the state at `0x407ff9` is `dc` = `[0x8764d8]` (the ramp), flag 1, row
  history 0, and the 60 rows passes match `Order8Rows` started from that state in state
  before the pass, frame, expanded display palette `0x864a68` and raw palette, all byte for
  byte (`cd web && O8JOIN=/tmp/ad2/o8join node tools/test-o8join.mjs` -> passed).
- **A row-8 bug the carry exposed**: a row not in `0x404813` takes `0x4087fd`, which sets the
  flag and jumps to `0x4084ce` with EAX = `[0x8764d8]` - it displays `[0x8764d8]`, not the
  walking `[0x8764dc]`.  The port's `rowsPath` expanded `dc` for every row; the old
  load-state probe could not see it because `dc` had already converged.  Fixed (default rows
  expand `d8`, `palRaw = d8`).
- **Effect of the carry**: started from the load state instead, the rows loop shows a
  different display palette on 12 of the 1,579 rows passes (the first 12, all row 0, where
  the white fill walks down to the ramp); frames are identical on all 1,579 passes.
- **Player and node replay**: `web/js/player.js` computes `assets.o8entry =
  order7PaletteAfter(o7seq, {palD8, palDc})` after order 8's assets load, and `makeOrder8`
  starts `Order8Rows` and `Order8Ending` from it; `order07c`'s phase C is given the same
  load palettes through `makeOrder7`.  `web/tools/o8frame.mjs` computes the same entry
  (`order8Entry()`) for its node replay, so the browser-vs-node checks still compare like
  with like.
- **Environment**: `/tmp/ad2` was empty at the start of this session (the previous session's
  probe dumps are gone), so `test-order8.mjs` and the other dump-based tests could not be
  re-run here; only `re/o8join.py` was run (~10 min, of which ~9 min the 1,576 dispatch
  passes).  `test-o8join.mjs` skips cleanly when its dump is absent.
- **Docs**: README's work-in-progress block, order-1 caveat, new hand-off bullet and next
  steps; `web/porting.html` (order 1 line, order 3 1,578/1,578, hand-off, "Not done");
  `web/index.html` (all nine orders, what is done); `WRITEUP-effects.md` (order 3 count,
  order 8 hand-off, what is not reproduced); write-ups HTML regenerated.

## Session 42 (2026-12-15): the main chain of loops, and the two loops behind "order 1" and "order 2"

- **The chain.** The demo's main function (`0x40488f`..`0x4087fc`) is a chain of hand-written
  loops, one per tracker order, with 24 present call sites.  A new continuous probe,
  `re/fullrun.py`, runs the demo from its first present - no jump, no seeded state: the archive
  decode, the palette, the noise table and the 16 ms timer are the demo's own - and records
  every present: `{n, ret (the present call's return address), row, pages, cur (tracker order),
  win ([0x87646c] after the advance), used (the window at 0x423fbc when the frame was dithered),
  t ([0x8764b0]), level, flag, ms (harness clock)}`.  `meta.json` is rewritten every 200
  presents; the presented buffer is dumped every 25th present plus the first 4 of each `ret`
  block (`pNNNNN.bin`).  Run: `cd re && ~/venv/bin/python3 fullrun.py /tmp/ad2/fullrun` (~50 min
  for the whole demo).  Measured blocks at commit time (n is the global present index):

  | ret | loop | module orders | presents | ms | port |
  |---|---|---|---|---|---|
  | `0x404e78` | 0 (`0x404d3c`) | 0 | 0..2105 (2,106) | 0..20,006 | order 0 |
  | `0x405059` | 1 (`0x404efe`) | 1 | 2106..4209 (2,104) | 20,008..39,994 | order 1, variant 1 |
  | `0x40523c` | 2 (`0x4050cf`) | 2 | 4210..5655 (1,446) | 39,996..53,731 | order 1, variant 2 |
  | `0x40533d` | 3 (`0x4052b2`) | 3 | 5656..6444 (789) | 53,733..61,219 | order 2, variant 3 |
  | `0x4054ca` | 4 (`0x4053ad`) | 4 | 6445..6839 (395) | 61,236..64,979 | order 2, variant 4 |
  | `0x405938` | 5 (`0x405577`) | 5-6 | 6840..8417 (1,578) | 64,981..79,970 | not ported |
  | `0x405ce0` | 6 (`0x40599c`) | 7-8 | 8418..9995 (1,578) | 79,972..94,961 | not ported |
  | `0x406081` | 7 (`0x405d36`) | 9-11 | 9996.. | 94,963.. | order 3 |

  The run finished after this commit: **25,542 presents, 0..271,114 ms** (`done.json`:
  `stopped: out of chunks` - after the last present the demo is in its shutdown path and
  presents nothing more).  The rest of the chain, same run:

  | ret | loop | module orders | presents | ms | port |
  |---|---|---|---|---|---|
  | `0x406081` | 7 (`0x405d36`) | 9-11 | 9996..11573 (1,578) | 94,963..109,952 | order 3 |
  | `0x4064cb` | 8 (`0x406123`) | 11-13 | 11574..12021 (448) | 109,954..124,960 | order 4 |
  | `0x4068c0` | 9 (`0x406536`) | 13-15 | 12022..12469 (448) | 124,962..139,968 | order 5 |
  | `0x406c3f` | 10 (`0x406996`) | 15-17 | 12470..13325 (856) | 139,970..154,948 | order 6 |
  | `0x40727f` | order 7 phase A | 17-19 | 13326..14901 (1,576) | 154,950..169,920 | order 7 |
  | `0x407521` | order 7 phase B | 19-21 | 14902..16479 (1,578) | 169,922..184,911 | order 7 |
  | `0x40770c`, `0x407849`, `0x4079d9`, `0x4079c6`/`0x407997`, `0x407fe1`/`0x407b27` | order 7 phase C (loops + dispatch) | 21-24 | 16480..20413 (3,934) | 184,913..222,398 | order 7 |
  | `0x408573` | order 8 rows loop | 26-28 | 20414..21991 (1,578) | 222,400..237,389 | order 8 |
  | `0x408640` | order 8 ending A | 28-30 | 21992..23569 (1,578) | 237,391..252,380 | order 8 |
  | `0x408709` | order 8 ending B | 30-31 | 23570..24357 (788) | 252,382..259,866 | order 8 |
  | `0x4087e7` | order 8 ending C | 31 | 24358..25541 (1,184) | 259,868..271,114 | order 8 |

  Order 7 presents 7,088 frames here and order 8 5,128, one and three fewer than the standalone
  probes' 7,089 and 5,131 (`re/o7seq.py`, `re/o8probe.py`): those entered at their own seeded
  state and timer phase, the run hands over naturally; the difference is not investigated
  (the shipped timelines stay the probes' own, which their tests replay).  The noise mode is 1
  from load and the window never resets between loops 0-4: at
  loop 3's first present it is 27,872 (`0x6ce0`), the value `re/o2probe.py` had dumped, and
  loop 4's first present uses 6,097.
- **Loop 2 is loop 1 again.**  `0x4050cf`..`0x405287`: the same tunnel (rotozoom `0x41a0e0`,
  row table `0x4027e6`, warp `0x41b4a0`, crossfade `0x418abf`) with the scratch allocation,
  the scan knobs and the scroll (`0x86510c`) carried over from loop 1, the dithered page 11
  (`0x7b2a28`, not loop 1's entry 10) and `level = 0xff - 4*row + trunc(30*sin(2t))` with the
  row-0-after-row-0 base set to 0 and clamped to [0, 255].  The earlier session-21/22 loop map
  already showed this; what was missing was measuring it from the demo's own state.
- **Order 1's frozen `t`.**  The port had frozen `t` at 421.2073 because the pre-session-22
  dumps did not run the timer.  The real `t` runs: `[0x8764ac]` = 0.1 per 16 ms tick from
  loop 1's entry (timer set at the loop 0 exit `0x404ecf`), 421.207 at n 2106 and 546.104 by
  n 4209.  `Order1Scene.render(row, window, t, variant)` takes it per present; recomputing the
  old dumps with their frozen `t` still matches, and against the full run the level matches
  on all 3,550 presents and 150/150 dumped frames are byte for byte (the old two first-present
  misses are gone: from the demo's own start the scratch allocation is zero at loop 1's
  entry).
- **Loop 4 is loop 3's sibling.**  `0x4053ad`..`0x40550f`: clear, blur page 11, dither, then
  the zoom gated by the page flag: row 0 flag 0 -> `0xfac80000`, row 0 flag 1 -> `0x0ac80000`,
  row > 0 flag 1 -> `((row << 6) - 0x538) << 16`, row > 0 flag 0 -> none (its level computation
  `0x4053c5..0x40541a` is stored at `0x876514` and never read).  `Order2Scene.frame(row,
  started, window, variant)` takes the real window and `variant` 4; one bug caught by the
  rows > 0 frames: `zoomForRow4` compared `started === 1` while the caller passed a boolean.
  Result: 55/55 dumped frames byte for byte over 789 + 395 presents.
- **The player had the wrong page and window for order 2.**  `makeOrder2` passed order 0's page
  (entry 10) where the demo blurs entry 11 (`0x7b2a28`), and `scenes.order2.win` was a chain
  from 0 instead of the real one.  Now: `web/data/order2/page.bin` = archive entry 11 (written
  by `web/tools/mkscenes.mjs`), tables from `web/tools/mkfullrun.mjs` (`scenes.order1`,
  `scenes.inter2`, `scenes.order2`, `scenes.inter4`), and the player combines 1+2 and 3+4 into
  one mode each (`combineTables`; one scene across the seam): order 1 is 3,550 presents /
  0:33.7, order 2 1,184 presents / 0:11.2.  The blur's 320-byte halos read the 1,536-byte gaps
  between the archive pages in the demo's memory, which are zero (entry 9's tail is not
  adjacent: `0x7a2a28 + 0xfa00 = 0x7b2428`, the page sits at `0x7b2a28`), so the zero halo
  stays exact.
- **Tools and numbers.**  `web/tools/mkfullrun.mjs` writes the four tables (first, start_ms,
  ms relative to start_ms, row, win = used, t); `web/tools/test-fullrun.mjs` replays the two
  passages against the run (`FULLRUN=/tmp/ad2/fullrun node web/tools/test-fullrun.mjs`: tunnel
  3,550 presents level exact, 150/150 frames; blur/zoom 1,184 presents, 55/55 frames);
  `web/tools/o12frame.mjs` replays them in node as the player builds them and `web/tools/
  fftest.mjs` compares the canvas at four seeks per mode (all identical) - 57/57 checks pass
  in headless Firefox.  `re/musicclock.py` now checks the combined passages: order 1 + loop 2
  3/3,550 differ (one row at boundaries), order 2 + loop 4 0/1,184; total 15/20,362 presents
  differ (was 13/16,905).  `re/mkmusicmap.py`: order 1 offset 20,008.0 ms (was 20,006.0).
  Ported sequence total: 241.1 s of the demo's 271.1 s; the gap is loops 5-6 (64,981..94,963 ms,
  ~30 s), which use routines not ported yet (`0x41b61d`/`0x41b623`, `0x4198cc`, the
  `0x402875`/`0x4028c5` table builders).
- **Docs**: README (work-in-progress block, order 1 and order 2 bullets, exactness, music
  table and counts, next step 1), `web/porting.html` (loop passages paragraph, music numbers,
  exact/not-done rows), `web/index.html` (buttons, work in progress, what is done),
  `WRITEUP-effects.md` (order 1 and order 2 sections, what is not reproduced), write-ups HTML.

## Session 43 (2026-12-15): loops 5-6 - the two 3D-mesh loops ported, whole demo timeline

Loop 5 (`0x405577`..`0x405938`, module orders 5-6, presents 6,840-8,417, 64,981..79,970 ms) and
loop 6 (`0x40599c`..`0x405ce0`, module orders 7-8, presents 8,418-9,995, 79,972..94,961 ms)
are ported as readable JS (`web/js/scenes/loop05.js`, `loop06.js`, shared engine
`web/js/effects/mesh.js`), built from the full run's tables (`scenes.inter5`/`inter6`, now
written by `web/tools/mkfullrun.mjs` from `re/fullrun.py`). Both loops clear the frame, warp
their page with loop 3's maps, draw a flat-shaded 3D mesh, crossfade their pages and a 0x80
flag layer; loop 5 adds two zoom blits of archive entry 4. Assets: `web/data/order5/
{mesh,page8,flag}.bin` (`re/mkmesh5data.py`, archive entries 8/12) and `web/data/order6/
{mesh,page3,page9,flag}.bin` (`re/mkmesh6data.py`, entries 3/9/13).

What the original's engine needed to be exact (each measured from the dumped frames):
- the 1000-entry sin table (`0x4028c5`) is built with the literal double `651.8986` (not
  `4096/(2*pi)`): 5120/5120 entries match `sin.bin`;
- `wideWarp` takes the **last** pushed argument `640*m0 + m1` (not `640*m2 + m0`);
- the face normals are `nx=(z0-z2)(y1-y0)-(y0-y2)(z1-z0)` and siblings (signs);
- the quicksort is a byte-offset descending Hoare partition, recursing left first, scanning
  unbounded, pivot `(((loB+hiB)>>1)&~3)>>2`;
- the midpoint-edge branch table is `[[1,2],[0,1],[2,0]]` (B->C left, A->B and C->A right,
  C->A's row winning); the sort key sums the rotated `rz` values (`0x511a00`, i.e. Z3>>16).
- loop 6: `[0x423eda]` (K offset `trunc(sin(t)*550*65536)`) is written at `0x405cbb` AFTER
  the engine call `0x41f11b`, so each present uses the previous present's offset (0 at setup);
  the wobble index (`0x41f1dc`) advances six table reads per vertex, mod 1000; the stage-2
  counter advances 0x80 per present. Loop 5's scroll byte starts at 0 (k=0 fits with its +2);
  in the full run loop 5 leaves 2*1578 = 3156 -> 84 for loop 6, and the combined scene copies
  the scroll and level at the seam.
- the full-run meta's `flag` field is `[0x87650c]`, not the loops' `[0x8764fc]`: per-present
  comparison uses the level (3,156/3,156), and the flag is checked through the frames it
  crossfades.

Results: `FULLRUN=/tmp/ad2/fullrun node web/tools/test-fullrun.mjs` passes: loops 5-6 tables
cover the run (1,578 + 1,578), level 3,156/3,156 exact, **134/134 dumped frames byte for
byte** (67 + 67), the five page assets equal archive entries 3, 8, 9, 12, 13 and the two
meshes equal their DGROUP tables. `re/mkmusicmap.py` gives loops offset 64,981 ms;
`re/musicclock.py` adds `loops+inter6`: 3,156 presents, 0 differing, module orders 5..9
(total 15 differing of 23,518 presents). Player: new `loops 5-6` mode (`m-loops`, 0:30.0)
between order 2 and order 3; `web/tools/o12frame.mjs` has `loopsPort()`; `web/tools/
fftest.mjs` adds loops 5-6 to the canvas-equality and music-offset checks. Docs updated: README,
`web/index.html`, `web/porting.html`, `WRITEUP-effects.md` (loops 5-6 section, gap removed),
write-up HTML regenerated (`bash ../tools/mkwriteups.sh . web`). The all-orders timeline is now
the demo's whole 271.1 s. `web/tools/fftest.mjs`: **67/67** checks pass (loops 5-6: both loops
0:30.0, seeks at 25/50/75/90 % land on presents 788/1577/2366/2840 and the canvas is identical
to the node replay at loop A and loop B, music offset 64.981 s, all orders end in order 8,
0 console errors).

## Session 44 (2026-12-15): cut-over - the site ships only the readable JS port

- The page (`web/index.html`, `web/js/player.js`) now has **one frame source: the readable JS
  port**. The captured-frames mode was removed: the `m-capture` button, `drawCapture()`, its
  `data/capture.json` loader and the 45 PNGs (`web/data/capture/`, 5.3 MB) are gone (`git rm`).
  The page starts on `JS port - all orders`; `setMode('seq')` loads the assets and draws order 0
  present 0. Every order button is visible from the start (orders 4-8 are no longer `hidden`).
- The work-in-progress notice and the "Not done" row are gone; the page describes the finished
  port (all nine orders, 271.1 s all-orders timeline, write-up links, what is not reproduced:
  fmod's mix and real-machine timing). `about.html` states that the player is a readable JS
  port, not the original or a recompile.
- `web/porting.html` updated: the player section says JS port only, the measured/not-exact row
  no longer calls the reference frames "captured frames", and the stale "captured frames"
  mentions are reworded. `web/tools/fftest.mjs` updated for the JS-only default (it waits for
  `all orders: order 0...`, checks that `#m-capture` is `null`, and uses `m-order0` to leave
  and re-enter order 7). `web/tools/test-player.mjs` (Chrome, not run here - no Chrome on this
  machine) updated the same way and syntax-checked.
- `WRITEUP-asm.md`: section 8 added for the loops 5-6 mesh engine (sin table literal
  651.8986, byte-offset Hoare quicksort, pivot, wideWarp argument order, loop 6's one-present-late
  0x423eda term; section 8 "what the ports keep" renumbered to 9); section 6 path fixed to
  `truncI32` in `web/js/scenes/order03.js`. `WRITEUP-effects.md` already had the loops 5-6
  section. Both regenerated into `web/writeups/` with `tools/mkwriteups.sh`.
- `README.md`: top notice replaced by the complete state (JS-only site, write-ups published),
  stale "frequency model not yet decoded" replaced (decoder ported in `ovl.js`, 38/38 calls),
  "Next steps" replaced by "State". `CLAUDE.md` status row and the demo-ports profile list
  updated with angeldust2.
- Check: `cd web && node tools/fftest.mjs` -> **68/68 checks pass**, 0 console errors (the default
  all-orders JS port starts on order 0, 4:3 canvas 818x613, no-capture check, orders 1/2/5/7/8,
  loops 5-6, music offset/advance/mute/volume; session 44).

## Session 45 (2026-12-15): player clock, all-orders music sync, Part list

- Music sync: `musicTarget()` in the all-orders mode used `offset[part] + pos / 1000` with
  `pos` being the **global** sequence time, so every part after order 0 asked the module for
  `offset + global` (order 1 started at 40 s instead of 20 s, order 8 went past the end).
  `partAt(pos)` now returns `{id, local}` (part start taken from `sequencePort().parts`) and
  the target is `offset[id] / 1000 + local / 1000`. `musicFollowPart` uses the same mapping.
- Clock: the picture no longer re-anchors `pos` from `msg.pos - (outputLatency + baseLatency)`
  (machine-dependent latency and message timing changed the play speed and could trigger
  backward replays). The picture clock is `AudioContext.currentTime` while the audio context is
  running (the module and the picture then share the sample clock), falling back to
  `performance.now()` otherwise; a clock-source change resets the anchor without adding a
  delta. The module is only re-seeked when `msg.pos - musicTarget()` drifts more than 0.4 s
  from its own baseline (captured after each seek), so the latency bias cancels.
- Controls: the 11 mode buttons (`m-order0`..`m-order8`, `m-loops`, `m-seq`) are replaced by
  one `Part` select (`#part`, options in demo order plus All orders). `selectPort`, mode data
  and `fftest.mjs`/`test-player.mjs` updated; no hidden-button logic remains.
- Check: `cd web && node tools/fftest.mjs` -> **69/69 checks pass**, 0 console errors,
  including the new all-orders check at 10 %: part `order1`, offset 20.008 s, local
  7115.45 ms, target 27.12345 s (`offset + local`), all canvas comparisons still identical.

## Session 46 (2026-12-16): review fixes - all-orders palette, sliced seeks everywhere, group name

- Review finding 1: the all-orders mode drew order 8 (the last 49 s) with order 0's colour
  table. `sequencePort().seekTime` copied the part's `pixels` but not its `palette`, and
  `drawPort` reads `p.palette` from the sequence object. Measured in node before the fix
  (`replayOrder8(k)` own palette vs `order0/palette.bin`): 63,997/64,000 pixels differ at pass
  100, 63,991 at 1000, 57,137 at 1600, 56,919 at 2500, 64,000 at 4000 and 5000. The order-8
  mode was right; fftest only compared order 8's canvas in that mode. Fixed (`done()` copies
  `palette`); new fftest checks compare the all-orders canvas with `o8frameRGBA(pixels,
  palette)` at passes 1564 (rows, row 62) and 4646 (end-c, row 21): 0 bytes differ.
- Review finding 2: only orders 7 and 8 sliced their seeks, and only once they had drawn a
  frame (`p.k >= 0`). Full replays in node (`o12frame.mjs`): order 1 + loop 2 5,398 ms
  (1.52 ms/present), loops 5-6 4,334 ms (1.37), order 2 + loop 4 1,532 ms (1.29); order 8 to
  pass 5000 2,614 ms. `replayPort` now has `seekSlow` (8 ms slices, token-cancelled) and
  `longJump(p, k)` = backwards or more than 400 presents ahead of `max(p.k, 0)`, so a first
  entry deep into a part is sliced too. While the sequence slices, the label reads
  `all orders: seeking...` (it used to keep the previous note, so the test's `settled()` could
  return before the frame was drawn). New fftest check: from 100 % back to 18 % (order 1,
  present 3032) 20 ms timers took at most 30 ms over 1,054 ms.
- Stale comments fixed in `player.js` (the music re-seek rule, the sequence's time mapping).
- Group name: the demo is by Chrome & Astroidea (the NFO signs the pair "chrometroidea");
  README, WRITEUP-asm, index/about pages, NOTES intro and the write-up HTML updated.
- Check: `cd web && node tools/fftest.mjs` -> **73/73 checks pass**, 0 console errors. The
  new palette check was not run against the pre-fix player (the node measurement above is the
  evidence it would fail). The dump-based node tests (orders 2-8, ovl, scene 0) were not re-run:
  `/tmp/ad2` holds only `fullrun`, `loop5`, `o8join`; `test-fullrun` (3,156/3,156, 134/134) and
  `test-o8join` pass.

## Session 47 (2026-12-25): what goes per frame, real-time cost, faster seeks

### Motion audit (from the code, nothing timed on a real PC)

- `ad2.exe` limiter: every loop ends its present with `0x409095`: `now = timeGetTime()` at
  entry, spin while `[0x4171f8] + [0x415f88] > timeGetTime()`, then `[0x4171f8] = ` the *entry*
  time, 8 to 32 bit expansion, DirectDraw `Blt`, message pump (`0x40994f`). `[0x415f88]` = 16
  in the image; the only writes are `0x4060a4` (order 4's setup, 64), `0x4068fe` (order 6, 32)
  and `0x406c57` (order 7, 16). Storing the entry time lets every second present through
  without a wait: `2000/(P+r)` presents/s for a drawing time `r < P`, `1000/r` above. No
  vertical-retrace wait and no flip anywhere in the image.
- The emulator: `r` = 0 and 1 ms per `timeGetTime` call (three calls per pair) gives the 17 + 2,
  65 + 2 and 33 + 2 ms pattern of the present tables = 105.3, 29.8, 57.1 presents/s.
- DOS build (`python3 re/unpack.py OUT.bin 30`, load image at 0x1d000..): the same 21 loops and
  24 present calls, all `0x258ae` with `[0x24d0e]` = 7 -> `0x25f4b`, which calls `0x26227`
  (wait for port 0x3da bit 3) and copies 64,000 bytes to 0xa0000 in BIOS mode 13h (`0x256ec`).
  No clock read in the loops, no 64/32 ms period. Timer: `0x3ac0c(6000, 0x1e094)`, PIT divisor
  119138100/6000 = 19856 -> 60.09 Hz, `t += [0x5521ac]` with the same steps per order as the
  Windows port (0.1, 0.0667, 0.0333, 0.05, 0.01, 0.01, 0.02, 0.2, 0.2, 0.02, 0.1...).
  `0x25f4b` also has three feedback blends with the previous screen (`[0x24d0d]` = 1, 2, 3; set
  at `0x20d6f`); the Windows port has none of them. Which value a real run has was not looked at.
- Per-frame state, from the scene modules: README, "Motion and speed". No speed was changed.

### Real-time cost and faster seeks

- New `web/tools/perf.mjs` (muted headless Firefox; pictures/s and ms/picture per scene, then
  first jumps, each on a fresh page). Before: 58.3-60.3 pictures/s everywhere, 0.85-6.86 ms per
  picture; jumps to the end of a part 1.8-21.5 s. After: 59.3-60.3, 0.74-4.86 ms; jumps
  0.09-1.53 s. Tables in the README ("Real-time cost"). Load average 3.3-7.5 (two other jobs).
- `skip()` per scene: what one present leaves for the next, nothing drawn. State that was not
  obvious: the mesh sort reads the stale tails of its lists, so transform + cull + sort run
  (loops 5-6); the ending's grid keeps the old x and y of vertices beyond the far limit, so the
  grid is recomputed (`gridFromState`; without it 158 of 516 hops in order 8 differed); the
  rotozoom's scratch keeps bytes the slide copy and the band do not reach, so both run
  (orders 1 and 7: this is what remains of their seek time). Order 6 has no `skip()`.
- A cancelled seek can stop on a present it did not draw: `behind()` in `player.js` then replays.
- `crossfade`/`crossfade2`: two 256-entry rows instead of a multiply and `floor` per pixel;
  `blur`: plain loop inside the borders; the band's `adc` carries as int32 logic; slices yield
  through a `MessageChannel` (nested `setTimeout(0)` waits 4 ms after each 8 ms slice).
- New `web/tools/test-skip.mjs` (the player's own port objects in node, stub page). Previous
  version's hashes: `git archive` of 1b0509f, `window.__newPort` appended to its `player.js`,
  `WEB=... SAVE=old.json`; then `AGAINST=old.json node web/tools/test-skip.mjs`: 0 of 25,546
  presents differ, 0 of 2,603 hops, 120 first jumps, 24 cancelled seeks.
- Also run: `test-fullrun.mjs` (150/150, 55/55, 134/134 dumped frames, 0 level differences),
  `test-o8join.mjs` passed, `fftest.mjs` 73/73 locally (now takes a URL as argument). The other
  dump-based tests need dumps that are not on disk and were not run.
- Live after the push of 352f914: `node web/tools/fftest.mjs https://kassoulet.github.io/AngelDust_Phase2_by_Astroidea_and_Chrome/`
  73/73.

### Finer motion: assessed only

Computed from the shipped `ms` tables with the player's `kAt` rule at 60 Hz, recorded times
against the same presents evenly spaced: orders 4 and 5 16.9 -> 29.8 new pictures/s (shift up to
31.4 ms), order 6 31.4 -> 57.0 (15.5 ms), the 105/s parts 58.8-59.0 -> 60 (7.5 ms; order 7 up to
107 ms as a whole, because of loop 3's row 0x30, so it would need spacing per loop). `t` itself
changes 16.9, 18.5 and 32.2 times a second in the tables of orders 4, 5 and 6 and about 59
elsewhere. Not built; README, "Motion that could be drawn more finely".

Open for the user: the present rate of the 105/s parts (emulator; the Windows port's ceiling is
125, the DOS build's 70) and the even spacing.

## Session 48 (2026-12-26): the native refresh rate, a recording of every present

Decision (user): the parts shown at the emulator's 105.3 presents/s go to the native VGA rate.

- **Rate.** Mode 13h (DOS build, `0x256ec`, retrace wait `0x26227`): 25.175 MHz / (800 x 449) =
  70.086 Hz, 14.268 ms. Derived from the standard mode timing, not measured.
- **`re/fullrate.py`** replaces `0x409095` by `call timeGetTime; ret`; that call moves the virtual
  clock by one frame: 14.268 ms at `[0x415f88]` = 16, 33.5 ms at 64, 17.5 ms at 32; other clock
  reads move nothing. Boot to `0x4087fc`, nothing seeded: 17,593 presents, last at 271,113.98 ms.
  Every present's inputs + MD5 of pixels and of `0x864a68`; loop-entry memory states.
  `emu_start(count=...)` makes Unicorn hook every instruction: without the count the
  whole run took under 20 minutes, with it the first 5,400 presents took about 40; the first 4,001 presents of a run with and
  of one without the count are identical.
- **Orders 4-6.** The limiter `[0x415f88]` = 64 / 32 is the Windows port's own; ceiling 31.25 / 62.5
  presents/s at zero drawing time. Kept: the recorded 2 per 67 and 35 ms (29.85, 57.14), evenly
  spaced, i.e. what a PC needing 3 ms per frame gives on average. Doubtful: the DOS loops
  (`0x22188`.., `0x225e7`.., `0x229f4`..) have the same per-frame constants (disassembly compared,
  the drawing routines' own counters not) and no limiter, so DOS can run them at up to 70/s.
- **Tables**: `web/tools/mkrate.mjs` (replaces `mkfullrun.mjs`, `mkorder5mode.mjs` and the table
  half of `mkscenes.mjs`). `web/js/clock.js`: the refresh time and the one time-to-present mapping
  of player and tests. The all-orders parts start at the run's own times; `musicFollowPart` is gone.
- **`web/tools/test-fullrate.mjs`**: 17,593/17,593 presents, pixels and palette. First result: order 0
  10 differing pictures, order 6 739, order 7 about 2,400 and 589 palettes. Causes:
  - order 0's level: no clamp at 0 (`0x407b72`); flag `0x87650c` makes the base 0 on the next row 0;
  - orders 6, 7: the sine table `0x843927` is order 4's last one, which depends on its last `t`; order
    7 had an all-zero table (load state);
  - `0x402439` writes 257 entries after `inc edx`: the last byte lands on `0x843a28`, word 0 of the
    rotozoom's column table (0x1940 -> 0x199a in this run);
  - order 7's scratch page, scan offsets (-18802, 9576) and `row1` come from the tunnel (loops
    1-2), the band scroll and the ramp from order 6, the metaball phases from order 5; the port had
    the probe's seeded state (`re/o7seq.py` jumps in from the load);
  - terrain angle `[0x865100]` = 26.772673: `0x40394d` (metaball field) leaves dx * dx of its last ball
    there; the port had 0, true only at the load state, where the old probes started;
  - dispatch loop palettes: picture bodies expand `[0x8764dc]` (default body `[0x8764d8]`), the others
    `[0x8764e0]`; the player always used `[0x8764e0]`.
  All of these are computed by the port's scenes (`carry.json`, `scratch.bin`, `sine.bin`).
- Checks: `test-skip.mjs` all passed (1,807 hops, 120 first jumps, 24 cancelled seeks);
  `test-fullrun.mjs` (105/s recording, its own inputs) 150/150, 55/55, 134/134; `test-o8join.mjs`
  passed; `re/musicclock.py` 69 of 17,601 records one row ahead, at most 0.95 ms; `perf.mjs` in the
  README. The other per-order tests need dumps that are not on disk; they were not run.

## Session 49 (2026-12-26): a clock without steps

- **Cause, measured** (every refresh of 4 s at 20 places on the all-orders timeline, headless
  Firefox, 60 Hz, load 1-2): refreshes 16.1 to 17.1 ms apart, 60.0 a second, but
  `AudioContext.currentTime` moves by 10.7 or 21.3 ms between them (512 or 1024 samples). In the
  70/s parts 52.7 to 54.3 new pictures a second, 50.5 and 52.0 in order 6; every repeated present
  there fell on a refresh where the audio clock had moved by less than a present. Drawing time holds back nothing.
- **`SmoothClock`** in `web/js/clock.js` (the same as in tribesfi, after Dope's player): the
  refresh's own time, pulled towards the audio clock by 3 per second of the distance; over 100 ms
  behind it jumps ahead, over 100 ms ahead it waits. `heard` is the old `pos` (deltas of the audio
  or the page's clock), `pos` the smooth one. Pause keeps `pos`, so the picture on the screen.
- **The module after a late start.** With the context suspended for 3 s after Play, the pictures
  go by the page's clock and the module began 3 s behind; the first report then became the
  baseline (`bias`), so nothing corrected it. `ac.onstatechange` now seeks the module when the
  context starts running.
- **Behind another tab** the module was compared with the time of the last refresh, which hardly
  comes there: `onProgress` now reads the clock itself. Found by reading; the old player was not run in a hidden tab.
- Checks: `web/tools/ff-clock.mjs`, part of `fftest.mjs`, alone with `--clock`; `--hz=144` for
  another screen. Numbers in the README ("Real-time cost", "The clock"). `test-skip.mjs` all
  passed, `test-fullrate.mjs` 17593/17593.
- **Found, not changed**: after a jump the module is -35 to +246 ms from the picture by its own
  position, with the old player -13 to +247 (medians, 15 places; at most places the two agree
  within 20 ms, at three they differ by 65 to 135). From 0:00 18 to 87 ms ahead (3 runs; old player 34 in one).
- Presents without a new picture on the screen: order 7's loop 3 and dispatch, order 8 (the demo
  presents the same pixels again).
- `fftest.mjs` before the change 73/73, after it 103/103 (the 73 and 30 of the clock's); `--clock --hz=144` all passed.
  Not run: a live page, Chrome, a real screen; nobody listened.

## Session 50 (2026-12-27): the music where the picture is

- **Cause, measured**: `openmpt_module_set_position_seconds` goes to the first row that starts at or
  after the time, never before it: 35 jumps, +0.01 to +299 ms, 93 on average (`ROUGH=1 node
  web/tools/test-musicseek.mjs`); the position it returns and reports is true (equal to the counted
  samples to 1e-9 s over the whole module). So from 0:00 it also began a row late in time (+133 ms),
  because the picture's clock was already past 0 when the message was sent. The smaller part is the
  message's way to the worklet, during which the picture goes on (that is where the negative values
  come from). The old `bias` took the first report as the baseline, so nothing corrected it.
- **Fix**: `setPosAt {pos, at}` in the worklet: at the next block it adds `currentTime - at`, starts
  from a row at least 0.25 s before and renders up to the time unheard. The player sends the audio
  clock's reading that belongs to the position (`musicSeek`), before `unpause`. `bias` is gone: each
  report carries the audio clock's time, and more than 30 ms from the picture is a new jump.
- **Measured by samples**: `web/tools/ff-music.mjs` (part of `fftest.mjs`; alone with `--music`)
  connects a recorder to the player's worklet node and finds the samples in the uninterrupted
  rendering of `nodemusic.mjs` (the same worklet in node). Old player +133 ms from the start, -7 to
  +248 after 16 jumps, -22 after one at 80 s and still 20 s later, +35 after a pause; new -0.1, -1.5 to +0.4, +0.4 and -0.1, -0.8;
  after another tab, a stop of the sound and a sound 3 s late -0.1 to +0.2.
- `ff-clock.mjs` now measures the music by samples too (limit 8 ms; it was 150 by its own report).
- **Notes that ring over a jump**: likeness 0.50 at 174.3 s with 0.25 s of run-up, 0.92 with 2 s, 1.00
  with 5 s (26 ms of work in node); at 198 s 0.98 only with 10 s (74 ms). Not used: it would block the sound's thread.
- Not checked: Chrome, a real sound card's delay, nobody listened.
- `fftest.mjs` 107/107 (103 before + 4 of the music's), `test-musicseek.mjs` and `test-skip.mjs` all passed.

x87 control word (audit of 2026-12-27): right. The program's own start-up sets 0x127f (53 bits, to nearest; the same precision and rounding as the 0x027f written above), and fullrate.py has it. Seen in a run of its first 150 pictures.

## Session 51 (2026-12-27): 48 kHz everywhere

- The timeline's times are libopenmpt's at 48 kHz. Rendered at 44.1 kHz by the page's worklet in node, the 1,988 rows come up to
  42.6 ms later (row 31:31; 40 ms at the last one). `player.js` now makes its AudioContext with `sampleRate: 48000`; the browser
  converts for the sound card. Nothing else in `web/js` reads or assumes the device's rate (searched for sampleRate, 44100, 48000).
- `fftest.mjs --music` (16 jumps: -1.6 to +0.7 ms), `test-musicseek.mjs`, `test-skip.mjs` passed. Pictures untouched. Not tried on a 44.1 kHz device.
