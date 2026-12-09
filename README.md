# angeldust2 - the heaven's gate (Chrometroidea, Jumper'97) - reverse engineering + web port

> **Work in progress: the first scene is ported.** The Windows port of the demo runs under a
> Unicorn harness, its packed archive is mapped and the archive decoder is ported to readable
> JS (`web/js/data/ovl.js`) and byte-exact against the original on all 38 calls. The blocks
> turn out to be the demo's own pictures: 320x200 pages, 256x256 textures and two 6-bit
> palettes. The demo's 256-entry colour table is recovered (it builds a 32bpp DIB and never
> calls a palette API), the whole frame path is mapped, and **order 0 is a readable JS port**
> (`web/js/scenes/order00.js`): its frames are byte-identical to the original's on 50 frames
> sampled across the whole order (0-16.3 s) and on 120 consecutive presents, and the site
> player now switches between the captured frames and that port. Order 1 is not ported yet,
> but its whole per-frame chain is mapped (tunnel warp + page crossfade, below); the rest of
> the orders, the timeline/seek and the music are still to do.
> Everything below marked *measured* was run; everything else is a plan.

The demo is *angeldust phase II - the heaven's gate* by **chrometroidea** (tsc, atx, enok,
mrz), released at **Jumper 1997** (Debrecen, Hungary). This directory is the **Windows port
by nap/dilemma** (`ad2.exe` + `fmod.dll`), not the DOS original: it plays the same 320x200
8-bit demo, windowed, and loads the music as an Impulse Tracker module through fmod.

Originals (untracked, untouched): `ad2.exe` (253,952 B, Watcom C/C++32 PE32), `ad2.dat`
(775,149 B, see below), `AD2.IT` (974,093 B, the soundtrack), `fmod.dll`, `AD2.NFO`,
`file_id.diz`.

## What the two shipped binaries are (measured)

| | |
|---|---|
| `ad2.exe` | PE32, Watcom C/C++32, base 0x400000, OEP 0x40ae4a -> `jmp 0x40be0c` (`_cstart`); 6 sections (AUTO, .idata, DGROUP, .bss 0x454a00, .reloc, .rsrc), image 0x495200; 114 imports from KERNEL32/USER32/GDI32/WINMM/DDRAW/`fmod.dll`. The demo's DGROUP string table carries its own copy of `"ad2.dat"`, `"ad2.it"`, `"missing overlay file: ad2.exe"`, `"ASTROIDEA VIDEO ENGINE (AVE) 6.0"`, `"MOVS [MY OWN VECTOR SYSTEM] 0.20b"` and the text of the demo's scroller. |
| `ad2.dat` | a complete **PMODE/W 1.33 DOS build** of the same demo (MZ stub, `ss:sp` 0x3d7:0x100, `cs:ip` 0:0x5e, `PMW1` overlay at 0x2d00; unpacked by `re/unpack.py`, the image prints `launching eva 7.0 (c) 96-97 tsc` and then asks for an overlay file named **`ad2.exe`** - i.e. this DOS build cannot run from this package, its data file is not the `ad2.exe` shipped here), **followed by the packed data archive the Windows build uses**. |

`ad2.dat` layout (measured, `python3 re/ovl.py list`, and by logging the port's own
`CreateFileA`/`SetFilePointer`/`ReadFile` calls):

```
[0, 171660)        PMODE/W DOS build of the demo
[171660, 774853)   36 packed blocks, contiguous
[774853, 775141)   36 x {u32 offset, u32 size}, offsets relative to 171660
[775141, 775149)   footer {u32 603489, u32 296}   (603489 = 775149 - 171660, the distance
                                                   from the block data to EOF; 296 = this
                                                   table + footer)
```

Block 0 is 94,507 B compressed and starts with a **little-endian** u32 output length
(`00 00 02 00` = 131072 for block 0, 65536 / 64000 / 32000 / 9600 for the rest). The
blocks are decoded in an order that is *not* the table order: the demo makes 38 decoder
calls for the 36 blocks, decoding block 18 twice in a row and block 17 again at the end
(`re/probe.py blocks` records the sequence).

The decoder is at VA 0x401762 and is an **adaptive arithmetic coder driving an LZ77 match
coder**, not a Huffman coder: low/high/value live at 0x415fa0 / 0x415fa4 / 0x415fa8 (the
range is recomputed at 0x401528 with a 32-bit `imul`/`div` against the cumulative
frequencies at 0x869658 and the total at 0x86965c), the initial 17-bit value at 0x401501,
the symbol-from-value walk at 0x401496, the frequency init/rescale at 0x40136a / 0x401458,
the bit reader (base 0x872440, byte position 0x87645c, bit buffer 0x876454) at 0x401329,
match lengths `symbol - 0xfd` and a 12-bit ring buffer at 0x87b0db. Exact constants of the
frequency model are **not yet decoded**.

## What the blocks are (measured)

The demo decodes all 36 entries into fixed buffers before the first frame (`0x401876(index,
EAX = destination)`, logged with a hook on the decoder at `0x401762`). The 38 calls of
`DEMO_CALL_ORDER` decode 36 distinct entries: entry 18 twice in a row (calls 18 and 19, into
`0x6ca010` and `0x6d1d10`) and entry 17 again at the end (call 37, into `0x2007e030`).

| entries | bytes | what they are |
|---|---|---|
| 7-13, 15-17, 20, 21, 24, 25, 29, 31, 34, 35 | 64,000 | **320x200 pages**: starfield, portrait, the two-women photo, and the text pages ("LIES are filling up my body", "it's a DUTY...", "LOVE is flatulence", "is this the gate of heaven ALREADY?", "[önuralom]", "[nincsenek álmaim]", "I don't care if you happy birthday", "YOU but idiot", "I tried ALL them", "adult", "2", "CHROME ASTROIDEA", "and", Japanese text) |
| 2-6, 14, 32, 33 | 65,536 | **256x256 textures** (plasma, radial, blobs, stars, a photo) |
| 1, 30 | 768 | **6-bit palettes**; entry 1 is the one used at the start (0x864a68 = 4 x the BGR-swapped bytes) |
| 18 (32,000), 19 (19,318), 22 (28,012), 23 (14,458), 26-28 (9,600 x3) | - | not full pages; not identified yet |
| 0 | 131,072 | the only entry decoded first (0x6055f8); its content is not a plain page |

Order 0 reads the page at `0x7c2a28`, which is archive entry 10 (the "LIES" page), and the
palette at `0x864a68`, built from entry 1.  The demo then runs **one hand-written loop per
music order** (`0x404d3f` onward): each loop renders frames, with its own page buffer,
dither amplitude (`0x87c119`) and fade formula, until the tracker order advances.

## Harness: the Windows port under Unicorn (`re/emu.py`)

`cd re && python3 emu.py 300000000` boots `ad2.exe` from `_cstart` and reaches the point
where it starts loading its archive (measured, `EMULOG=1`):

- 8 `VirtualAlloc`, `GetVersion`, `GetEnvironmentStrings`, `GetModuleFileNameA/W`, the
  Watcom RTL startup (argv, `_fmode`, locale), `SetUnhandledExceptionFilter`;
- `DirectDrawCreate` -> `SetCooperativeLevel(8)` (= `DDSCL_NORMAL`, so a **windowed**
  320x200 player), 9 display modes enumerated through a generated guest callback,
  `CreateSurface` 320x200x8 primary (`caps` 0x200), `CreateClipper`, `SetRect`,
  `AdjustWindowRectEx`, `CreateWindowExA`, `ShowWindow`, `UpdateWindow`;
- `DialogBoxParamA` (an unhandled dialog, the setup dialog), **1 frame** captured through
  `Blt` (320x200x8) before the archive is touched;
- `_FSOUND_Init@12(44100, 0x20, 2)` and `_FMUSIC_LoadSong@4("ad2.it")` from `fmod.dll`
  (so music playback is the original fmod + `AD2.IT`, to be replaced with libopenmpt in
  the port);
- then `CreateFileA("ad2.dat")`, the 8-byte footer read, one directory entry, and the first
  block (94,507 B) into the decoder.

Unicorn quirks found this session (documented for the next demo that needs Win32): a real
flat GDT must be installed or the Watcom prologue's `push %ds` faults on a null selector;
`emu_start` **cannot** be nested inside a hook, so guest callbacks (the DirectDraw mode
enumeration callback, dialog procedures) are entered through generated trampoline code
(`0x7f002000`, sentinel `ud2` at `0x7f003000`); `h7-final/re/h7emu.py` was the model.

## What is exact / what is not

- **Exact:** the unpacked `ad2.dat` DOS image (`re/unpack.py`) and its strings; the
  `ad2.dat` archive layout above (cross-checked against the port's own file calls); the
  boot sequence listed above up to the first archive block.
- **Exact:** `re/lzdec.py` decodes **all 38 of the demo's archive calls byte-exactly**
  (131072, 768 x2, 65536 x8, 64000 x19, 32000 x2, 9600 x3, 28012, 19318, 14458 bytes),
  measured with `cd re && python3 lzdec.py --check /tmp/ad2/blocks3` against dumps taken
  from the demo's own decoder (`re/probe.py blocks`). The three bugs that had to be fixed:
  the decoded symbol is `Z[i]` *before* the frequency update (not `i-1`); the 12-bit ring
  is written at `0x87b0db + edx` and read at `0x87b0dc + ((edx - dist - 1) & 0xfff)`; and
  the per-call `0x20` fill at `0x4017ea` is `inc; store; cmp $0xfc4; jl`, i.e. it covers
  `+1 .. +0xfc4` (0xfc4 bytes) - a fill transcribed as `+1 .. +0xfc3` leaves the one slot
  `0xfc4` at zero and is exactly the five calls that used to differ, every one of which
  first differed on a read of `0xfc4`.
- **Exact:** the readable JS port (`web/js/data/ovl.js`) reproduces the same 38 calls byte
  for byte against those dumps: `cd . && node web/tools/test-ovl.mjs` prints
  `38/38 calls exact, 36 archive entries, 141 ms` (measured 2026-12-09). The ring is kept
  across calls because the original's is, but decoding each call with a fresh zeroed ring
  gives the same 38/38 - no call reads above `0xfc4` before writing it.
- **Measured, the whole frame path** (every stage traced, see `re/NOTES.md` session 6):
  `engine 0x7c2a28` (320x200 index, pitch 320) -> **`0x423fbc`** adds the signed noise table at
  `0x664ee0` (128,000 bytes, window scrolls `0x367` bytes per call) to each index, saturating
  at 0/0xff -> `0x20156030` -> **`0x418abf`** crossfades it with a "previous frame" buffer at
  `0x2011b030` through the two 256x256 multiply tables at `0x6549f8`/`0x6648f8`
  (`table[a*256+b] = trunc((a/255)*b)`, built by `0x40212b`; see the exactness list below)
  -> `0x2012aa30` -> **`0x4185b3`**
  copies it into the presented 8-bit buffer `[0x864d7c]` = `0x20000128` (allocated `0xfa00` at
  `0x409e64`) -> **`0x4090cb`** expands 8-bit to 32bpp through the RGB table at **`0x864a68`**
  (`<<2` per channel, written by `0x409d04`; `0x4010e0` is the 6-bit variant) -> `0x865018`,
  the `BITMAPINFO` DIB (`0x4088de`, 320x-200, 32bpp, masks `ff/ff00/ff0000`) that
  `CreateDIBitmap`+`BitBlt` put in the window. That is why the binary has no `CreatePalette`,
  `SetPalette` or `SetEntries` call at all (measured: the harness stubs all three, none is
  reached) - the demo never uses a palette API, it does its own 32bpp conversion.
- **Measured, the colour table**: `0x864a68` is a monotonic 256-step ramp, black to
  `<fc fc fc>`, slightly cyan (`0x80` = `<54 a0 94>`). Because index order is brightness order,
  the noise stage is a brightness dither. Dumped by `re/pal_probe.py`; it is constant over the
  first 8.4 s of the run (2 distinct tables: all-zero at start-up, then this one at 17 ms).
- **Measured, the fade**: the crossfade `0x418abf` blends the dithered frame with
  `[0x8764f0]`, which the frame routine **zeroes every frame** (`0x41872a`, 64000 bytes), at a
  level of `256 - 4*row` plus a small sine term, where `row` is `_FMUSIC_GetRow()` read at
  `0x4010b3` (`level = 256 - 4*[0x87654c]` at `0x404dc4`). So the picture fades in over each
  pattern of `AD2.IT`. Measured on the presented buffer: mean 0.2 at 626 ms, 7.2 at 2850 ms,
  20.4 at 9539 ms, 40.6 at 18466 ms, 42.9 (full, max 253) at 20481 ms - the first pattern is
  ~20 s long at ~320 ms per row.
- **Measured, the clock**: the harness has no fmod, so `re/itclock.py` asks **libopenmpt**
  (the same library the port will use for music) for the position of `AD2.IT` at the harness
  clock: 2017 (order, row) positions over 279.9 s, e.g. 0 ms -> (0,0), 5 s -> (0,16),
  30 s -> (1,32). That is a model of the position, not fmod's own player; fmod is not run.
- **Exact, the noise window**: the 128,000 bytes at `0x664ee0` are Watcom `rand()` (seed
  1, never re-seeded: `seed = seed*0x41C64E6D + 0x3039`, `rand() = (seed>>16)&0x7fff`)
  reduced to `rand() >> 7`, i.e. bits 23..30 of the seed.  The readable generator in
  `web/js/effects/noise.js` reproduces the harness dump 128,000/128,000 bytes (checked with a
  numpy LCG inversion; the same table is what makes the scene test below bit-exact).
- **Exact, the fade table**: the 256x256 table at `0x6549f8`, built by `0x40212b`, is
  `trunc((a / 255) * b)` in floating point - all 65,536 entries match, including the exact
  multiples where integer `a*b/255` would be one higher.  `web/js/effects/fade.js` uses
  exactly that formula.
- **Exact, the first scene**: `web/js/scenes/order00.js` renders order 0 (page entry 10,
  palette entry 1, noise mode 1, `level = 256 - 4*row + trunc(10*sin(t/2))` clamped at 255,
  `t` a float32 advancing 0.2 per frame, noise window += 0x367 reset to 0 at 0xfa00).  Against
  frames dumped from the demo's own present call (`re/frame_oracle.py`) every 35th present for
  50 presents (0-16,301 ms of virtual time, tracker rows 0-52):
  `cd . && node web/tools/test-scene0.mjs` prints `window step: 50/50 exact`, `level formula:
  50/50 exact`, `50/50 frames exact, 41 ms`.  A second set of 120 consecutive presents from
  3.4 s (`START=350 SKIP=1 python3 frame_oracle.py /tmp/ad2/frames-seq 120`, then
  `FRAMEDIR=/tmp/ad2/frames-seq node web/tools/test-scene0.mjs`) is stepped by the scene's own
  state and prints `stateful run: 120/120 frames exact`.  The level uses the `0x40a698`
  truncation helper,
  not rounding (verified: level 251 at t 6.6, where `10*sin(t/2)` is -1.58).
- **Exact, the player's clock**: the original presents twice per 19 ms tick during order 0,
  i.e. one present every 9.5 ms, so present *k* is the one at *k*\*9.5 ms and the whole scene
  state is a function of the time: `t = ts[k]` (float32 sum of 0.2, *k* times),
  `window = advance^k(0)`, row from the module. `web/tools/test-scene0.mjs` now checks that
  mapping itself against both oracle sets and prints `port clock (present k at k*9.5 ms):
  50/50 frames exact` and `120/120 frames exact` (measured 2026-12-09) - the clock the site
  player uses in port mode, measured over 0-16.3 s, not extrapolated past it.
- **Measured, order 1's frame chain** (`0x404efe`..`0x4050b0`, `re/NOTES.md` session 9): per
  frame it copies a scrolled window of a 128,000-byte texture into a scratch buffer
  (`0x41a0e0`), draws a rotozoomed texture band into it (`0x41a1ba`: 0x140 columns x 5 rows
  per texel row, 16.16 steps from the tables at `0x842928`/`0x863a28`, column map at
  `0x843a28`), rebuilds the 256-byte row-offset table at `0x5177b8` (`0x4027e6`), warps the
  scratch through the polar tables (`0x41b4a0`: per pixel `u = uv[3i]`,
  `v = uv[3i+1] + rowtab[uv[3i+1]]`, `dst[i] = src[W[((v&0xff)<<8) | u]]`), and crossfades that
  tunnel frame with the dithered LIES page at `level = 4*row + trunc(30*sin(t))` with `t`
  frozen at 421.2073 (`0x8764b0` stops advancing in this order).  A memory-write hook on the
  crossfade's first source (`0x2012aa30`) sees 448,000 writes, all from `0x41b4d6` inside the
  warp - 7 frames x 64,000 pixels - so the warp *is* what fills it.  **Order 1 is not ported:**
  with the warp missing, both a plain fade of the page and a blend against a static first source
  are 0/45 exact against the 45 captured order-1 frames (first diff at byte 15 and 105), and
  porting it needs the tables (`0x5178b8`, `0x5466b8`) and the scratch composition generated,
  not dumped.
- **Not exact, the rest**: the DirectDraw surface the demo locks (`0x864d80` -> buffer
  `0x2002d000`) is **blank** at Lock, Unlock and Blt, and a 12 M instruction write histogram
  shows no writes into either surface buffer, so the surface path is not the one that gets the
  picture. The Win32 port's frame timing against a real machine is not measured at all.
  Nothing has been compared against DOSBox or a real PC. `AD2.IT` has not been listened to (it
  is only read for the position). Only order 0 is ported: orders 1+ (each with its own page
  and extra drawing calls), the timeline/seek over the demo and the music are still to do. No
  browser test of the page has been run (there is no Chrome on this machine).

## The later orders: what the routines draw

Read from the disassembly and, where stated, measured in the harness.

- **`0x419a75`** - a **scaled blit**. Arguments are x, y, width, height, a fixed-point zoom
  and the source/destination buffers; it clips to 320x200 and steps the source with
  `idiv 0x3200000` / `0x800000` fixed-point arithmetic. Order 2 uses it to draw entry 14 (a
  256x256 texture, `0x812a28`) into `0x8764e4` with a zoom factor (`0x405314`, `0x405464`),
  i.e. a picture that zooms in. Order 2 also clears its buffer with `0x41872a` and blurs it
  with `0x41a454` (a 3x3 average of the four neighbours over 64,000 bytes) and adds an 80x50
  sprite from `0x41a500` (`0x41a487`, saturating add).
- **`0x4027e6`** - fills the **256-byte per-row offset table** at `0x5177b8` with
  `trunc([0x86510c])` for all 256 rows: a flat scroll of the warp's `v` coordinate. The
  sibling entry `0x402811` fills the same table with a sine profile
  (`trunc(sin(i/20 + t/20) * ... )`), so the table can also bend the tunnel row by row.
- **`0x41b4a0(dst, src)`** - the **polar warp** (the tunnel proper), `pusha`-saved, 64000
  iterations:
  `ax = word[0x5178b8 + 3*i]` (u = al, v = ah); `ah += byte[0x5177b8 + ah]`; `idx = (v<<8)|u`;
  `dst[i] = src[dword[0x5466b8 + 4*idx]]`. `0x5178b8` is a 320x200x3 polar map (angle,
  radius, and a third byte) and `0x5466b8` a 256x256 dword table of source pixel offsets,
  both built once at `0x402477` from `atan2`/`sqrt` and `sin`/`cos` (`0x402439` fills a
  257-byte sine table at `0x843927`, `0x402875` a 0x1400-entry table at `0x4ac234`).
- **`0x41a0e0(dest)`** - composes the tunnel's **source image** for the frame: copies
  64,000 bytes of the circular 128,000-byte texture at `[0x8764ec]` starting at
  `0x578 - [0x41a0c2] + 320*([0x41a0c0]>>1)` bytes in, then calls `0x41a428` (band scroll:
  `[0x41a078] -= 8`, `[0x41a07c] += 4`) and `0x41a1ba`, which draws the rotozoomed band from
  the page at `0x762a28` into five scanlines per texel row (`+0x280, +0x3c0, +0x500, +0x640,
  +0x780`), clamped by `[0x41a080]`..`[0x41a084]`. So order 1's background is *not* the page:
  it is a scrolled texture with a rotozooming band, warped through the polar tables, and the
  page is only the other half of the crossfade.

## Next steps

1. Generate order 1's tables in JS (`0x402477`'s polar map and 256x256 offset table, the
   `0x86510c` row table) and port `0x41a0e0`/`0x41a1ba`'s scratch composition, then diff the
  45 captured order-1 frames the same way as order 0.
2. Then the usual: timeline + seek from the libopenmpt position, music playback through
   libopenmpt, the write-ups.

Long-form log: `re/NOTES.md`.
