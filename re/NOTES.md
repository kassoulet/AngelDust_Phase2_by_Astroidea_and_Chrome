# angeldust2 - the heaven's gate - re/NOTES.md

One "Session N" entry per working session: findings, negative results, commands, numbers.

## Session 1 (2026-12-07)

Goal: start the readable-JS rework (CLAUDE.md) of `dilemma_angeldust2/` - the Windows port
of *angeldust2 - the heaven's gate* (chrometroidea, Jumper'97) by nap/dilemma.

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

- 0x401762 `movzbl 0x3(%eax),%edx` ... builds a 32-bit big-endian value from the first four
  bytes into 0x415f98, sets the bit position 0x87645c = 4, window 0x415fa4 = 0x20000,
  out position 0x415fa0 = 0, stores the block base at 0x872440;
- 0x401501 / 0x40136a initialise the tree; 0x401329 is the bit reader (bit buffer
  0x876454, count 0x415f9c, byte position 0x87645c, base 0x872440 passed in EAX);
- the main loop 0x401800.. decodes a symbol, `< 0x100` = literal, else a match
  (`sub $0xfd,%esi`, ring buffer `0x87b0db` masked with 0xfff);
- 0x401458..0x40146a is the adaptive tree update (linked lists at 0x869b48/0x6649f8).

Still undecoded: how the 4-byte header maps to output size (block 0's header reads 512 as
BE32 while the harness had already written 24,576 bytes of output), and the tree
parameters - i.e. whether this is `-lh5-` or a variant.

**Negative/time-wasting result:** a first run looked hung (100 % CPU, `eip` parked at
0x401458-0x4014c0). It is not hung: the decoder is simply slow under Unicorn (~150 M
instructions for ~24 KB of output), and the hot loop is the tree update. A block hook
counter (9.4 M hits at 0x401458) plus reading 0x87645c as a pointer instead of a byte
position caused the false alarm - print 0x872440 (base) and 0x415fa0 (output position)
when diagnosing, not 0x87645c.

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
