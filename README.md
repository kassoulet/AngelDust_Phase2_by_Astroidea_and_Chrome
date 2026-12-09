# angeldust2 - the heaven's gate (Chrometroidea, Jumper'97) - reverse engineering + web port

> **Work in progress: no effect is ported yet.** The Windows port of the demo runs under a
> Unicorn harness, its packed archive is mapped and the archive decoder is ported to readable
> JS (`web/js/data/ovl.js`) and byte-exact against the original on all 38 calls. Golden frames
> are captured from the buffer the demo draws into, but only as 8-bit indices: the demo's
> colour table is not located yet, so there is no player and no port of the scenes.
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
- **Not done:** the demo draws into the image's `.bss` frame buffer at `0x7c2a28` (320x200,
  pitch 320), whose content the demo then copies and dithers into a heap buffer at
  `0x20156030` (routine entered at `0x42401a`, called from `0x401187` with `src 0x7c2a28`,
  `dst 0x20156030`, count `0xfa00`); that heap buffer changes every frame (`re/gold_fb.py`
  with `FBADDR=0x20156030` samples it, 256 distinct values). The DirectDraw surface the demo
  locks (`0x864d80` -> buffer `0x2002d000`) is **blank** at Lock, Unlock and Blt in this
  harness (1 distinct value), and a 12 M-instruction write histogram of the frame loop shows
  no writes into either surface buffer - so the surface path is not the one that gets the
  picture. There is **no** `CreatePalette`, `SetPalette` or `SetEntries` call anywhere in
  the demo's run (the harness stubs all three; they are never reached), so the demo's colour
  table is internal and not yet located: the captured index frames are non-blank but can only
  be viewed through a ramp. No readable effect port, no timeline, no seek yet. The Win32
  port's frame timing against a real machine is not measured at all. Nothing has been
  compared against DOSBox or a real PC. `AD2.IT` has not been listened to.

## Next steps

1. Find where the demo sets its 256-colour table (no DirectDraw palette call is made) and
   how `0x20156030` reaches the screen, so the index frames can be shown in colour.
2. Decode what the 38 archive blocks are (the 64000-byte ones are 320x200 pages) and start
   the per-scene readable port on top of `web/js/data/ovl.js`.
3. Then the usual: timeline + seek, libopenmpt for `AD2.IT`, the site pages and the two
   write-ups.

Long-form log: `re/NOTES.md`.
