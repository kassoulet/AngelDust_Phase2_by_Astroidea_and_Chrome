# angeldust2 - the heaven's gate (Chrome & Astroidea, Jumper'97) - reverse engineering + web port

<!-- screenshots -->
<p align="center">
<a href="https://kassoulet.github.io/AngelDust_Phase2_by_Astroidea_and_Chrome/"><img src="figures/screenshots/1.webp" width="24%" alt="Screenshot 1 of the web port"></a>
<a href="https://kassoulet.github.io/AngelDust_Phase2_by_Astroidea_and_Chrome/"><img src="figures/screenshots/2.webp" width="24%" alt="Screenshot 2 of the web port"></a>
<a href="https://kassoulet.github.io/AngelDust_Phase2_by_Astroidea_and_Chrome/"><img src="figures/screenshots/3.webp" width="24%" alt="Screenshot 3 of the web port"></a>
<a href="https://kassoulet.github.io/AngelDust_Phase2_by_Astroidea_and_Chrome/"><img src="figures/screenshots/4.webp" width="24%" alt="Screenshot 4 of the web port"></a>
</p>

Pictures of the web port. [Play it in the browser](https://kassoulet.github.io/AngelDust_Phase2_by_Astroidea_and_Chrome/).
<!-- /screenshots -->

Write-ups: [asm](WRITEUP-asm.md) and [effects](WRITEUP-effects.md), also on the site under
`web/writeups/`.

Live site: <https://kassoulet.github.io/AngelDust_Phase2_by_Astroidea_and_Chrome/>. GitHub Pages
builds it from `web/` with `.github/workflows/pages.yml` on every push to `main`.

> **Complete: all nine orders are ported and the site ships only the readable JS port.** The
> Windows port of the demo runs under a Unicorn harness, its packed archive is mapped and the
> archive decoder is ported to readable JS (`web/js/data/ovl.js`) and byte-exact against the
> original on all 38 calls. The blocks are the demo's own pictures: 320x200 pages, 256x256
> textures and two 6-bit palettes. The demo's 256-entry colour table is recovered (it builds a
> 32bpp DIB and never calls a palette API), the whole frame path is mapped, and **every music
> order (0 to 8, the ending) is a readable JS port** (`web/js/scenes/`, one module per order,
> shared effects in `web/js/effects/`), each checked byte for byte against frames the demo
> itself presented. The demo's main function is one loop per tracker order: the ported orders
> 1, 2 and the two 3D-mesh loops 5-6 cover the loops between order 0 and the mosaic order
> exactly as the original runs them. All 17,593 presents of the player equal, pixels and
> palette, one continuous run of the demo at the shown frame rate (70 a second, the VGA rate; 30
> and 57 in orders 4 to 6, the program's own limit; `re/fullrate.py`). The site player runs only the JS port and the `all orders` mode runs the
> whole demo on one timeline (271.1 s) with pause and seek; the captured-frames mode and its
> PNGs were removed at cut-over. The music plays through libopenmpt (see
> [Music](#music-the-module-through-libopenmpt)). Everything below marked *measured* was run.
> Write-ups: [WRITEUP-asm.md](WRITEUP-asm.md) and [WRITEUP-effects.md](WRITEUP-effects.md),
> published as `web/writeups/` with `tools/mkwriteups.sh`.

The demo is *angeldust phase II - the heaven's gate* by **Chrome & Astroidea** (tsc, atx, enok,
mrz; the NFO signs the pair *chrometroidea*), released at **Jumper 1997** (Debrecen, Hungary). This directory is the **Windows port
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
match lengths `symbol - 0xfd` and a 12-bit ring buffer at 0x87b0db. The decoder is ported as
readable JS in `web/js/data/ovl.js` and reproduces all 38 of the demo's calls byte for byte
(see "What is exact / what is not").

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
| 15, 16 | 64,000 x2 | order 4's two crossfade sources |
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
  (the original plays the music as fmod + `AD2.IT`; the site player uses libopenmpt on the
  same module, see [Music](#music-the-module-through-libopenmpt));
- then `CreateFileA("ad2.dat")`, the 8-byte footer read, one directory entry, and the first
  block (94,507 B) into the decoder.

Unicorn quirks found this session (documented for the next demo that needs Win32): a real
flat GDT must be installed or the Watcom prologue's `push %ds` faults on a null selector;
`emu_start` **cannot** be nested inside a hook, so guest callbacks (the DirectDraw mode
enumeration callback, dialog procedures) are entered through generated trampoline code
(`0x7f002000`, sentinel `ud2` at `0x7f003000`); `h7-final/re/h7emu.py` was the model.

## Motion and speed: what goes per drawn frame

Read from the code of `ad2.exe` (this Windows port) and of the DOS build inside `ad2.dat`
(session 47). Nothing here was timed on a real PC.

**What limits the DOS build.** All 24 present calls go through `0x258ae` with mode 7, which
sets BIOS mode 13h and waits for the vertical retrace (`0x26227`, port `0x3da`) before each
copy: at most one frame per screen refresh. That mode's rate is fixed by the VGA itself: a
25.175 MHz dot clock over 800 x 449 clocks per frame, **70.086 Hz**, 14.268 ms (the standard
mode's timing, not measured here). It has no other limit in orders 4 to 6. Its timer adds the
same steps to `t` at 60.1 Hz (every 16.6 ms; the Windows port every 16 ms).

**What limits the Windows port.** Not the screen: it draws in a window (`BitBlt`, no flip, no
wait for the vertical refresh). Every present ends in `0x409095`, which spins on `timeGetTime`
until `last + P` ms, with `P = [0x415f88]`: 16 ms from the start, 64 ms from order 4's setup
(`0x4060a4`), 32 ms from order 6's (`0x4068fe`), 16 ms again from order 7's (`0x406c57`).
`last` is the time read when the routine was *entered*, before the wait, so on a fast PC every
second present does not wait at all: two presents pass per `P + r` ms, where `r` is the time to
compute and draw one (for `r` below `P`; a slower PC gets `1000 / r` a second). The ceiling, for
`r` = 0, is 125, 31.25 (orders 4, 5) and 62.5 (order 6) presents a second.

**What the player shows** (since session 48; one rate, no option):

- **Orders 0 to 3, loops 5-6, orders 7 and 8: one present per refresh, 70.086 a second**, the
  native rate of the original's video mode. Until session 47 it was 105.3, the emulator's rate.
- **Orders 4 and 5: 29.85 a second (one per 33.5 ms), order 6: 57.14 (one per 17.5 ms).** The
  64 and 32 ms limits are the program's own, so 70 is out of reach there in this port. The rate
  is the one recorded before: `2000/(P + r)` with `r` = 3 ms, the emulator's clock cost, a
  little under the ceiling. The program shows its presents in pairs, a few ms apart; here they
  are evenly spaced. **Doubtful:** the DOS build has no such limit in these orders, so there they
  can run at up to 70 a second, with the motions below up to 2.3 times faster: its three loops
  have the same constants per frame in the code (compared for the loops, not for the counters
  inside the star, band and tunnel routines). We follow the Windows port, which is the program that is ported.

Order starts and ends, `t` (the 16 ms timer) and everything tied to the tracker row keep their
times: the presents are not a thinned-out old table but a new run of the demo's own code at this
rate (`re/fullrate.py`, below), and the loops end on the tracker position as before.

| part | moves per drawn frame | time for one cycle now | at 105/s (before) |
|---|---|---|---|
| order 0 | the clock `t` itself (+0.2; the timer step is 0 here): shimmer of the fade level | 0.90 s | 0.60 s |
| order 1 (tunnel) | texture offsets of the rotozoom band, -8 and +4 of 256 | 0.46 and 0.91 s | 0.30 and 0.61 s |
| order 2 (blur/zoom) | the page is blurred once more in place: it dissolves | black after 255 presents, 3.62 s | 2.41 s |
| loops 5-6 (meshes) | background scroll +2 of 256; the second mesh's turn (+0x80 of 0x4000) | 1.83 s each | 1.22 s |
| order 3 (mosaic) | only the grain | | |
| order 4 (starfield) | the zoom of the star layers (10 frames); band scroll +3/-2 of 256; flashes -25 and -50 | 0.34 s; 2.9 s; 0.27 and 0.13 s | same |
| order 5 (zooms) | text plate 1 pixel; flashes -25; from row 0x38 `t` -0.2, against the timer's +0.01 per 16 ms | 29.8 pixels/s; 0.27 s | same |
| order 6 (tunnel screen) | tunnel depth ramp (255 steps); left strip 1 line; band scroll 2 of 256; flashes -25 | 4.5 s; 57 lines/s; 2.2 s; 0.14 s | same |
| order 7 A (lens) | rotozoom texture as in order 1; band scroll 2 of 256; flashes -25 and -50 | 0.46 and 0.91 s; 1.8 s; 0.11 and 0.06 s | 0.30 and 0.61 s; 1.2 s; 0.08 and 0.04 s |
| order 7 B (terrain) | camera path (its speed follows `t`, its steps are per frame); the zoom's recoil -2 from 200 | recoil 1.43 s | 0.95 s |
| order 7 C, loops 1-3 | camera path as in B; tunnel depth ramp | ramp 3.6 s | 2.4 s |
| order 7 C, dispatch | rotozoom texture as in order 1 | 0.46 and 0.91 s | 0.30 and 0.61 s |
| order 8, rows | the white palette flash fades in at most 13 frames | 0.19 s | 0.12 s |
| order 8, endings | nothing | | |

In orders 0 to 4 the grain (the noise window, +0x367 bytes) also changes once per frame.
**Does a slower rate cut anything short?** No motion that has an end loses it. Order 2's page is
black after 255 presents, now 3.62 s into its first loop of 7.5 s; the flashes and the ending's
palette fade (at most 13 presents, 0.19 s) end before the next tracker row that restarts them.
What repeats or runs on gets less far in the same time, two thirds of what it did at 105/s:

- order 0 ends with `t` = 280.6 instead of 421.2, and `t` runs on into the tunnel, so the tunnel
  starts at another phase of its path;
- the second mesh makes 8.2 turns instead of 12.3;
- the flight in order 7's three tunnel loops covers 587, 950 and 986 cells of the landscape
  (which repeats every 256) instead of 880, 1,427 and 1,482, so it passes other ground.

## The recording at the shown rate (session 48)

`re/fullrate.py OUTDIR` runs the whole demo once under the harness, from boot to the `ret` after
order 8's last loop, with nothing seeded: the limiter `0x409095` is replaced by one clock read
that moves the virtual clock by one frame (14.268, 33.5 or 17.5 ms, chosen by the demo's own
`[0x415f88]`). It keeps the inputs and the MD5 of the 64,000 pixels and of the display palette of
**every** present. `web/tools/mkrate.mjs` writes the player's tables from it, and
`node web/tools/test-fullrate.mjs` draws every present with the player's own code:

| part | presents | starts at | pictures that differ | palettes that differ |
|---|---|---|---|---|
| order 0 | 1,403 | 0 s | 0 | 0 |
| order 1 (loops 1-2) | 2,364 | 20.018 s | 0 | 0 |
| order 2 (loops 3-4) | 788 | 53.748 s | 0 | 0 |
| loops 5-6 | 2,101 | 64.991 s | 0 | 0 |
| order 3 | 1,051 | 94.969 s | 0 | 0 |
| order 4 | 448 | 109.964 s | 0 | 0 |
| order 5 | 448 | 124.972 s | 0 | 0 |
| order 6 | 855 | 139.980 s | 0 | 0 |
| order 7 | 4,720 | 154.943 s | 0 | 0 |
| order 8 | 3,415 | 222.403 s | 0 | 0 |
| all | **17,593** | to 271.114 s | **0** | **0** |

The parts start at most 24 ms later than before (each starts at the first present after the music
reaches its order), and the timeline now is the run's own clock, so in "all orders" the module
plays through without a seek. `re/musicclock.py`: at 69 of 17,601 records the module is already
on the next row, by at most 0.95 ms (the demo's clock counts whole milliseconds).

Comparing every present, in the real sequence, showed **errors in the versions before**. The older
tests compared samples, or started an order from the load state; all of these are fixed:

- order 0: its fade level was not clamped at 0, and its last present, already on the next order's
  row 0, was black instead of bright;
- order 7 started from a made-up state (a filler pattern in the rotozoom's page, the scan and
  scroll counters at their load values, an empty sine table). It now starts from what the earlier
  orders leave (`web/data/order7/carry.json`, `scratch.bin`, computed by the port's own scenes);
- **order 7's landscape was drawn at the wrong angle**: the angle `[0x865100]` is set by nobody in
  order 7; it is a left-over of order 5's metaball routine (26.77 radians, the squared x distance
  of its last grid cell from its last ball);
- order 7's rotozoom reads a column table whose first byte order 4 overwrites (its sine table is
  written one byte too far);
- the pictures of order 7's last loop were shown with the main palette; the demo gives them two
  others, one of them fading (589 presents of this run).

## Real-time cost (measured, sessions 47 and 48)

`node web/tools/perf.mjs` in muted headless Firefox on the development machine, 3 s of play per
scene, 60 Hz refresh, load average about 5 from other jobs (one run, session 48). **Every scene
reaches 60 pictures a second** (59.7 to 60.0). Mean time per picture on the page's thread: 0.6 to
4.2 ms, 95 % of the pictures under 7.8 ms (order 5 the slowest). Slower machines, other browsers and
real screens were not measured.

**New presents on the screen** (session 49, `node web/tools/fftest.mjs --clock`, 21 places in all
scenes, 3 s each, load about 3): **60.0 a second at 60 refreshes, 57.0 in order 6, 30.0 in orders 4
and 5** (their own limits), 58.0 in order 7's loop 3, whose passes do not all present. Before: 52.7
to 54.3, 50.5 to 52 and 30, because Firefox moves the audio clock in steps of 10.7 or 21.3 ms and a
refresh is 16.7 ms. In order 7's last two loops and in order 8 the demo itself presents some pictures
twice, so 32 to 56 different ones a second reach the screen there. On a
simulated 144 Hz screen (`--hz=144`): 70, 57 and 30, and 67 in loop 3.

First jump on a fresh page to the end of each part (one run each, 80 ms of it the slider's delay):
order 1 1,310 ms, order 6 1,015, order 7 709, loops 5-6 329, order 2 266, the others 90 to 117
(up to 21.5 s before session 47).

A seek still replays its part from the start, but the presents nobody sees now run a scene's
`skip()`, which updates the state and draws nothing (order 6 has none: its frame is never
cleared). The crossfade reads two 256-entry rows, the band's carry is integer arithmetic, and
the slices of a long seek no longer wait for the browser's 4 ms timer minimum. No pixel
changed by that. `node web/tools/test-skip.mjs` compares seeks with playing from the start: 0 of
1,807 forward hops, 120 first jumps and 24 seeks after a cancelled one differ (session 48).

### Motion that could be drawn more finely (assessed, not built)

Orders 4 to 6 show 29.85 and 57.14 pictures a second. Only what depends on `t` alone could be
drawn in between: order 5's six zooms and metaballs, the wave in order 4's band, order 6's ring
position. The star layers, plates, bands and flashes in the same pictures count drawn frames in
whole steps, so each would need a separate clock. No such picture exists in the original, so none
could be checked.

## What is exact / what is not

- **Exact, the whole player**: every one of its 17,593 presents, pixels and palette, against one
  uninterrupted run of the demo's own code at the same frame rate (`node
  web/tools/test-fullrate.mjs`, table above). That run is one valid run under a virtual clock,
  not a recording of a real PC.
- The entries below are the history of how each part was ported. Their numbers of presents and
  passes come from **earlier recordings at the emulator's 105 presents a second**; the scene code
  is the same, the player's tables are not. `test-fullrun.mjs` still checks the tunnel, blur/zoom
  and mesh loops against that rate, with the inputs of that run.

- **Exact:** the unpacked `ad2.dat` DOS image (`re/unpack.py`) and its strings; the
  `ad2.dat` archive layout above (cross-checked against the port's own file calls); the
  boot sequence listed above up to the first archive block.
- **Exact:** `re/lzdec.py` decodes **all 38 of the demo's archive calls byte-exactly**
  (131072, 768 x2, 65536 x8, 64000 x19, 32000 x2, 9600 x3, 28012, 19318, 14458 bytes),
  measured with `cd re && python3 lzdec.py --check ~/tmp/claude/ad2/blocks3` against dumps taken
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
  3.4 s (`START=350 SKIP=1 python3 frame_oracle.py ~/tmp/claude/ad2/frames-seq 120`, then
  `FRAMEDIR=~/tmp/claude/ad2/frames-seq node web/tools/test-scene0.mjs`) is stepped by the scene's own
  state and prints `stateful run: 120/120 frames exact`.  The level uses the `0x40a698`
  truncation helper,
  not rounding (verified: level 251 at t 6.6, where `10*sin(t/2)` is -1.58).
- **Exact, order 0's state**: it is a function of the present number: `t = ts[k]` (float32 sum of
  0.2, *k* times), `window = advance^k(0)`, row from the recorded table. In the older recordings
  present *k* came at *k*\*9.5 ms (`web/tools/test-scene0.mjs`: 50/50 and 120/120 frames exact,
  measured 2026-12-09); the player shows it at *k*\*14.268 ms (all 1,403 exact, session 48).
- **Exact, order 1's frame chain** (`0x404efe`..`0x4050b0`, `re/NOTES.md` sessions 9-10): per
  frame it slides a window of page 7 through a 240,000-byte scratch allocation (`0x41a0e0`),
  draws a rotozoomed band of texture 6 into it (`0x41a1ba`: 320 columns x 5 scanlines per texel
  row, 16.16 steps from the tables at `0x842928`/`0x863a28`, column map at `0x843a28`),
  rebuilds the 256-byte row-offset table at `0x5177b8` (`0x4027e6`), warps the scratch through
  the polar tables (`0x41b4a0`: per pixel `u = uv[3i]`,
  `v = uv[3i+1] + rowtab[uv[3i+1]]`, `dst[i] = src[W[((v&0xff)<<8) | u]]`), and crossfades that
  tunnel frame with the dithered LIES page at `level = 4*row + trunc(30*sin(t))`.  (The earlier
  port froze `t` at 421.2073 because the pre-session-22 harness dumps had no running timer;
  the demo's 16 ms timer moves it - see the session-42 bullet below.)  The port
  (`web/js/scenes/order01.js`, `web/js/effects/polar.js`) builds the polar map, the warp table,
  the sine tables, the row table and the 65,536-word column table in JS from archive entries 4,
  5, 6 and 7 - no dumped tables - and every one of them is byte-identical to the original's:
  ```
  cd web && PROBE=~/tmp/claude/ad2/o1probe FRAMEDIR=~/tmp/claude/ad2/frames-o1seq node tools/test-scene1.mjs
    ok   polar map 0x5178b8 (192000 bytes) - first diff -1
    ok   warp table 0x5466b8 (65536 dwords) - first diff -1
    ok   sin/cos tables 0x863a28 / 0x842928 - first diff -1 / -1
    ok   row table 0x5177b8 - trunc(-84.45061492919922) = -84
    ok   c0 / c2 from the frozen frame time - 509 / 314
    ok   0x41a0e0 scratch frame (copy + band) - first diff -1
    ok   0x41b4a0 warp -> tunnel - first diff -1
    ok   0x418abf crossfade -> presented - first diff -1
    ok   noise pass on page 10 - first diff -1
    486/488 consecutive order-1 presents (486 ms, first misses: 2105, 2106)
  ```
  (measured 2026-12-10).  The port renders every stage of a dumped present (2155) byte-exactly
  and, replayed over the 488 consecutive presents 2105-2592, matches 486 of them - including
  all 45 sampled frames at 2150, 2160, ... 2590.  The two misses are the first two presents: that probe
  entered loop 1 with leftover bytes in the 240,000-byte scratch block, where the scratch is
  zero when the demo reaches loop 1 from its own start (session 42's continuous run replays
  that first present exact).  From present 2107 on, 486/486 are exact.  **Caveat (session 25):**
  the rotozoom band's column loop was given the carry that `0x41a39a`'s pointer add leaves
  (see order 7 below), which changes the band's first 33 rows on every call; the 486/488
  above was measured before that fix and re-checked in session 26 (`re/o1probe.py` run again,
  9/9 stage checks exact, and the pre-fix and post-fix modules both reproduce the dumped
  scratch exactly), so order 1's numbers stand.  Order 7, which drives the same band, is
  exact with the fix.  The band itself was also
  checked row by row: `re/rowprobe3.py` records 30,400 registers (all 95 drawn rows x 320
  columns) and the port reproduces every one, and `re/rowdump.py`'s after-row frames are 0
  bytes different from the port's.
- **Exact, the tunnel passage is two loops (orders 1 + 2, session 42)**: the demo's main
  function is a chain of one loop per tracker order (`0x40488f`..`0x4087fc`, 24 present call
  sites).  A continuous run from the demo's own start (`re/fullrun.py`) records every present
  and dumps its frame; it shows the present after order 1's loop is **loop 2**
  (`0x4050cf`..`0x405287`, module order 2, 1,446 presents, 39,996..53,731 ms on the harness
  clock): the same tunnel code (rotozoom knobs, scratch and scroll carried over) with dithered
  page 11 (`0x7b2a28`) and level `0xff - 4*row + trunc(30*sin(2*t))` clamped to [0, 255].  The
  order-1 port had frozen `t` (the 16 ms timer sets `[0x8764ac]` = 0.1 at loop 1's entry, so
  `t` moves from 421.207 at 20,008 ms to 546.104 by 39,994 ms) and stopped at loop 1.
  `Order1Scene.render(row, window, t, variant)` now takes the measured `t` per present and
  draws both loops: **the level matches the run on all 3,550 presents and 150 of 150 dumped
  frames are byte for byte** (loop 1 2,104 + loop 2 1,446 presents, the seam 4209/4210
  included); the old first-present scratch misses are gone (the scratch allocation is zero at
  loop 1's entry from the demo's own start).  `FULLRUN=~/tmp/claude/ad2/fullrun node
  web/tools/test-fullrun.mjs` prints `ok   tunnel tables cover the run - 2104 + 1446 presents,
  run has 3550`, `ok   tunnel: level matches the run on every present - 3550 presents, 0
  differ`, `ok   tunnel: dumped frames byte for byte (loop 1 2104 + loop 2 1446) - 150/150
  exact`.  The player's `order 1` mode runs both loops (0:33.7), one scene across the seam.
- **Exact, order 2's chain** (loop `0x4052b2`, sessions 10-11): per present `0x41872a` clears
  the frame (`rep stosd`), `0x41a454` blurs the page at `0x7b2a28` in place, `0x401180` dithers
  it into the frame, and `0x419a75` adds archive entry 14 zoomed **on every frame** - with
  `0xfac80000` only once the order has passed a row 0 (`[0x87650c] == 1 && row == 0`), otherwise
  with `(200 - 24*row) << 16` (the jump at `0x407bc6`).  The port is
  `web/js/scenes/order02.js` + `web/js/effects/zoom.js`; `cd web && node tools/test-order2.mjs`
  reads the frames `re/o2probe.py` dumped (presents 5656-5674, the start of that loop) and prints
  ```
  blur (0x41a454): 19/19 frames exact
  archive entry 14 (65536 bytes) vs the dumped 0x812a28 prefix: 0 bytes differ
  window at the first dumped present: 0x6ce0
  dither + zoom (0x401180 + 0x419a75): 19/19 frames exact
  ```
  (measured 2026-12-10).  So the whole frame is accounted for: the blurred page, the noise table
  at its advancing window and the zoom of entry 14 - nothing else writes it.  Two things made
  this look like a mystery source earlier: the blit's source is 256 bytes per row and it walks
  256 rows, i.e. all 65,536 bytes of entry 14 (the probe dumped 64,000, so the last rows read
  past the dump), and a quick sign-extended noise reconstruction in a probe script silently
  wrapped negative bytes (a `Uint8Array.map`), which made every window look wrong.  The
  dither's window is not a free parameter: `0x404d48` zeroes `[0x87646c]` when an order starts
  and `0x401187` adds `0x367` per pass, wrapping to 0 at `0xfa00`; the test takes the value
  `re/o2probe.py` dumped at the first present and walks the chain from there.  The sprite
  routines `0x41a4b6` / `0x41a487` are exact too, called directly in the harness
  (`re/spriteProbe.py`): 0/4000 and 0/64000 bytes differ.  **Session 42:** the present after
  loop 3 is **loop 4** (`0x4053ad`..`0x40550f`, module order 4, 395 presents, 61,236..64,979 ms):
  clear, blur the same page, dither, then the zoom gated by the page flag (`zoomForRow4`: row 0
  flag 0 `0xfac80000`, row 0 flag 1 `0x0ac80000`, row > 0 flag 1 `((row << 6) - 0x538) << 16`,
  row > 0 flag 0 none - its level is computed and never read).  The player's `order 2` mode had
  been given order 0's page (entry 10) and a window chain starting at 0; the real page is entry
  11 (`data/order2/page.bin`) and the window at the tunnel's exit is 27,872 (`0x6ce0`, the value
  `re/o2probe.py` had dumped).  With `Order2Scene.frame(row, started, window, variant)`
  (`variant` 3 = loop 3, 4 = loop 4) the two loops are **55 of 55 dumped frames byte for byte**
  over 789 + 395 presents (seam 6444/6445 included), and the mode is the whole passage (1,184
  presents, 0:11.2); the same test prints `ok   blur/zoom tables cover the run - 789 + 395
  presents, run has 1184` and `ok   blur/zoom: dumped frames byte for byte (loop 3 + loop 4) -
  55/55 exact`.  Both passages are also checked in the browser: `web/tools/fftest.mjs` replays
  them in node (`web/tools/o12frame.mjs`) and the canvas is identical at four seeks per mode.
- **Exact, the two mesh loops 5-6** (loop 5 `0x405577`..`0x405938`, module orders 5-6,
  presents 6,840-8,417, 64,981..79,970 ms; loop 6 `0x40599c`..`0x405ce0`, module orders 7-8,
  presents 8,418-9,995, 79,972..94,961 ms; session 43): a flat-shaded **3D mesh** over the
  warped page. Per present the shell clears the frame, warps the page with loop 3's map
  (`0x4198cc` / `0x41b4a0` with the scroll byte `0x419958` += 2), runs the shared mesh engine
  (`0x41b623` loop 5, `0x41f11b` loop 6: three 16.16 rotation stages from the 1000-entry sin
  table `0x4ac238`, perspective projection with K = 0x03200000 plus loop 6's 0x423eda,
  backface culling, Hoare quicksort of the kept faces by rotated z-sum, face normals,
  midpoint-edge scanline fill with the shaded warped page), then crossfades a page over the
  frame at level `[0x876514]` (reset to 200 on ten trigger rows, -25 per present) and another
  at 0x80 on the strip's flag rows. Loop 5 also adds two zoom blits of archive entry 4 at
  `(trunc(20*sin t)+100/225, trunc(20*cos t)+125)` zoom `0x640000`; its pages are entry 2
  (warp source), 8 (fade) and 12 (flag). Loop 6 warps entry 3 and crossfades entries 9 and
  13, adds the 1000-entry time table (`0x4028c3`: `trunc(sin(i/10)*4*65536)`) to every
  coordinate six times per vertex (index `0x41f1dc` advancing mod 1000), advances its stage-2
  counter 0x80 per present, and projects with the previous present's `trunc(sin t * 550 *
  65536)`. Ports: `web/js/scenes/loop05.js`, `loop06.js` + `web/js/effects/mesh.js` (models
  `web/data/order5/mesh.bin`, `order6/mesh.bin` from `re/mkmesh5data.py`/`mkmesh6data.py`,
  pages `order5/{page8,flag}.bin`, `order6/{page3,page9,flag}.bin`), driven by the
  tables `scenes.inter5`/`scenes.inter6`. `FULLRUN=~/tmp/claude/ad2/fullrun
  node web/tools/test-fullrun.mjs` replays both loops from loop 5's first present: the level
  matches the run on all 3,156 presents and **134 of 134 dumped frames are byte for byte**
  (67 + 67, seam included); the five page assets equal archive entries 3, 8, 9, 12, 13 and
  the two meshes equal their DGROUP tables. The player's `loops 5-6` mode runs them on their
  measured clock (0:30.0) and the all-orders timeline is now the whole demo, 271.1 s. Two
  engine details only a full loop exposed: the sin table is built with the literal constant
  `651.8986` (not `4096/(2*pi)`), and the warp's first argument is the last pushed one.
- **Not exact, the rest**: the DirectDraw surface the demo locks (`0x864d80` -> buffer
  `0x2002d000`) is **blank** at Lock, Unlock and Blt, and a 12 M instruction write histogram
  shows no writes into either surface buffer, so the surface path is not the one that gets the
  picture. The Win32 port's frame timing on a real machine is not measured: the code gives its
  limiter, and the shown rates are explained in "Motion and speed".
  Nothing has been compared against DOSBox or a real PC. `AD2.IT` is played through
  libopenmpt in the player, but not compared with fmod's mix (fmod is not run). Orders 0-8
  are ported and exact against the harness, the main loop chain included: loops 5 and 6
  (module orders 5-8, 64,981..94,961 ms, the two 3D-mesh loops) replay the level on all 3,156
  presents and 134/134 dumped frames byte for byte, so the all-orders timeline is the demo's
  whole 271.1 s. The sprite/mosaic order (`0x405e8b`) is complete: its warp copy `0x41996c` (a
  640x400 word map at `0x5885f8`, archive entry 0 as the second table at `0x6055f8`, and the two
  scroll bytes from the loop's sine/cosine block), the mode-3 dither of the warped page into the
  frame, the 13 gated 80x50 sprite adds, the end-of-order brightness add (`0x418781`) and the
  9,600-byte text plate at `0x6efa28` added at frame offset `0x6a88` reproduce **1,578 of 1,578
  dumped presents byte for byte** (`cd web && PROBE=~/tmp/claude/ad2/o3probe6 node
  tools/test-order3.mjs`, tracker rows 0-63, the whole order). Its source page is archive entry 2, so the order
  needs no per-frame input beyond the row and the noise window. Its map builder `0x40219a` is
  ported too (`buildWarpMap()` in `web/js/scenes/order03.js`): the map is a formula over the
  pixel coordinates - `atan` of `1.6*(320.01-x)/(200.01-y)`, a radius from
  `sqrt(1.6*(200-y)^2 + (320-x)^2)`, three integer truncations - and reproduces
  `web/data/order3/warp1.bin` with 0 of 256,000 words different (`node
  web/tools/test-order3.mjs`). The angle is rounded to float32 before use (`fstp dword
  [ebp-8]`), which one entry in 256,000 needs. The player has an all-orders mode: orders 0-3
  run in the demo's order on one timeline, and a seek maps the time into the right order and
  present. The order after order 3 is ported at routine level: its loop, row keys, sine table
  (`0x402439`), starfield (`0x4240e7`) and band (`0x4251f0`) are in
  `web/js/scenes/order04.js`, and **its whole frame is byte-exact on eight presents** with the
  two counters set directly: the probe starts inside the order's loop at the clear and stops
  before the present call, so `cd web && PROBE=~/tmp/claude/ad2/o4probe node tools/test-order4.mjs`
  covers the starfield (22 of 22 calls), the band (8 of 8), the two crossfades (2 of 2), the
  fade table, the noise table and the assembled chain (8/8). The two crossfade sources are
  archive entries 15 and 16, now shipped as `web/data/order4/source15.bin` and `source16.bin`.
  `re/o4run.py` is the run of the demo's own timeline that gave it a per-present table: it
  watches the present call, records the row, both counters, the noise window and the time of
  every order-4 present and dumps their frames, and `web/tools/mkscenes.mjs` turns that into
  `scenes.order4`, so order 4 is in the player and 40 of its 40 dumped presents match byte for
  byte. Its fade table also settled a detail that matters to every order: the demo's
  runtime leaves the x87 in double precision (control word `0x027f`), so `(a/255)*b` is rounded
  to 53 bits before `fistp`; the reset default gives 12 entries one higher, and the band map
  `0x402304` builds differs in 16 bytes the same way. The order after that one (loop `0x406536`) is a
  zoom-blit scene; its stage of six `0x419a75` blits is ported (`web/js/scenes/order05.js`) and
  byte-exact on 16 cases run through the demo's own code (`re/o5probe.py`,
  `web/tools/test-order5.mjs`: 96/96 arguments, 16/16 frames). Its four later stages - the
  `0x4252d0` warp, the `0x4040e8` metaball, the `0x42580d` shade and the `0x4257be` plate - are
  ported and exact on direct calls (the metaball: 411 meshes, 2,442 line calls, 9,768/9,768
  arguments and 5/5 frames), and the whole chain composes from the clear and the six blits on
  **5 presents of the demo's own timeline** (`python3 re/o5stages.py ~/tmp/claude/ad2/o5stages 4`,
  `O5STAGES=~/tmp/claude/ad2/o5stages node web/tools/test-order5.mjs`): every stage buffer equals the
  demo's dump - the six blits (all 64,000 bytes), the warp, the metaball, the shade, the plate
  and the presented frame (whole frames once the 640-byte heap tail the warp's last row reads
  is shipped). The blits start from the full 65,536-byte archive entry 4
  (`data/order5/blit.bin`, written by `re/mkorder5data.py`), which is their source at 0x7f2a28 -
  `0x419a75` samples past the 64,000 bytes the setup copies. The probe's dump of that buffer
  (`setup_blitsrc.bin` in the same run) confirms the shipped source: the 65,536 bytes equal it
  and archive entry 4, and their first 64,000 bytes are the zoom page. Order 5 is now the
  **whole order**: `re/o5run.py` runs the demo's own timeline to order 5 and records every
  present (row, `t`, the plate's patched scroll, the metaball mode byte, the harness clock),
  **448 presents over 15.0 s**, and the port replays **50/50 dumped frames byte for byte**
  (`O5RUN=~/tmp/claude/ad2/o5run2 node web/tools/test-order5run.mjs`). The mode's seek goes by the recorded
  millisecond table. The warp's last row reads 640 bytes past the 128,000-byte
  map; they are shipped as `data/order5/map_tail.bin` (the run's `maptail.bin`), which makes
  the last row exact too. The warp map and the plate are shipped as `data/order5/map.bin` and
  `plate.bin`.
  The next order starts at its setup `0x4068f3` (`web/js/scenes/order06.js`: the setup
  globals, the ten row keys, the 0.02 t step and the cleared rows). Its three drawing
  routines are ported and exact on direct calls of the demo's own code (`re/o6probe.py`,
  `web/tools/test-order6.mjs`): the strip copy `0x425776` (4/4 frames), the left-hand band
  `0x4250f8` (4/4 frames and scroll words) and the tunnel screen `0x425350` with its helpers
  `0x425464` / `0x425414` / `0x425442` / `0x42571d` (4/4 frames, tables, ramp and source
  buffer). Its three `0x41873d` adds are ported and exact too: the saturated add takes archive
  entry 20 from `0x6aac10 + 0x2580` and entry 21 from `0x6ba610 + 0xa280` (or from its start
  when the glow is 0), gated by the page counter and the glow; four direct calls and the
  loop's own three-call block on four glow/page combinations match (16 checks). The whole
  order is dumped from the demo's own timeline (`re/o6run.py`, 856 presents, plus the tunnel
  page and the band's sine table) and the port replays **856 of 856 presents byte for byte**
  (`PROBE=~/tmp/claude/ad2/o6probe node web/tools/test-order6.mjs`). Order 6 is in the player and in
  the all-orders timeline. Browser checks use
  headless Chrome through `web/tools/cdp.mjs` (`node web/tools/test-player.mjs`, updated for the
  JS-port-only page); **that script has not been run here** (this machine has no Chrome). The
  checks are run in headless Firefox over WebDriver BiDi
  (`node web/tools/fftest.mjs`, which serves `web/` itself): **73 of 73 checks pass** (session 46), including the
  default all-orders JS port (its order-8 frames drawn with their own display palette, 0 bytes
  differing from the node replay at passes 1564 and 4646), orders 1, 2, loops 5-6, orders 5, 7 and 8, the music and the
  mute/volume controls, and a check that the page ships no captured-frames mode. The canvas is
  compared with the port itself replayed in node from the shipped data
  (`web/tools/o7frame.mjs`, the same asset list as the player): at present 1775, 3543 and 5319
  the 256,000 RGBA bytes are **identical**, so the browser is drawing exactly the port's frame
  for that measured millisecond. Order 7's presents are not evenly spaced (a loop pass presents 0, 1 or 2 frames), so
  the seek bar no longer maps a time to `round(ms / 9.5)`: `order7Port().kAt(ms)` takes the last
  present whose measured millisecond is at or before the time, and the test confirms that seeks
  to 25 %, 50 % and 75 % of the timeline show exactly the phase, row and pass
  `web/data/order7/timeline.json` records for those milliseconds (passes 1776, 3544, 5320 of
  7,103), that the frame is a pure function of the time, that play advances and pause freezes it,
  that the end-of-timeline label is order 7's own 1:07.5 (it used to show the 20.7 s capture
  length in every port mode), and (at the time of that run) that the all-orders timeline ended
  in order 7; it now runs on to order 8. The same mapping was added
  for the orders that ship a per-present `ms` table (the player now has one **Part** list instead
  of a button per order). (Times of the older versions; now see "Real-time cost".) Replaying the order is not
  free - 0.3 to 1.1 ms per pass, so a seek from the first pass to 50 % costs about 3.5 s - so a
  backward or long forward seek now runs in ~8 ms slices: the page keeps painting and responding
  (20 ms timers fired within 32 ms over a second of polling while a seek ran) and the label reads
  `seeking...` until the target present is drawn; the slider is debounced by 80 ms in the order-7
  and all-orders modes so a drag starts one replay, not one per pixel. Since session 46 every
  replayed part slices its seeks, not only orders 7 and 8: a full replay costs 1.5 ms/present for
  the tunnel passage (5.4 s to its end, node), 1.4 for loops 5-6 (4.3 s) and 1.3 for blur/zoom
  (1.5 s), and the first entry into a part counts as a long jump too; measured in Firefox, a seek
  from the end of all-orders back into the tunnel kept 20 ms timers within 30 ms. The player's
  real-time cost per scene is in "Real-time cost" above.
  The order after order 6 (setup `0x406c57`) has **three phases**, each with its own present
  call (`0x40727a` into `[0x8764f0]`, `0x40751c` into that buffer + 0xfa00, `0x407fdc` into
  `[0x8764f4]`); the earlier "order 7 starts at `0x407cb5`" was wrong, that address is a
  jump-chain landing pad inside the order's loop. Its first phase runs order 1's rotozoom page
  (`0x41a0e0`, already ported) and then warps it through a **lens**: `0x4046eb(angle)` builds
  320 int32 offsets `table[i] = trunc(sin(i/12 - angle/14) * 10 / (angle/100))`, and `0x42595c`
  reads `(table[row] + row) * 320 + table[col] + col` as a *word* index into the page for rows
  10..0xbd and columns 10..0x135 step 2, then draws `0x4259c3`'s four 0xc8 border lines. The
  three primitives of that stage are ported in `web/js/scenes/order07.js` and measured against
  the demo's own code (`python3 re/o7probe.py ~/tmp/claude/ad2/o7probe`, then
  `PROBE=~/tmp/claude/ad2/o7probe node web/tools/test-order7.mjs`, 11 checks, all exact): the lens
  table (4 angles - at angle 0 the division by `angle/100` makes every entry the x87 integer
  indefinite, and the warp then draws nothing), the warp with its border (4/4 frames; the last
  word it may read is at index 0xfa00, two bytes past a 64,000-byte page), the subtract fade
  `0x418759` (4/4 levels; 300 clamps to 255), and the sprite machinery: the 32x32 additive
  blit `0x425f4e` (9 direct positions covering every clip branch) and the two script walkers
  `0x425a45`/`0x425ab6` (2 synthetic runs, frames and pointers). `web/data/order7/sprite.bin`
  is the 1,024-byte sheet at `0x425b39` (program data, copied by `mkscenes.mjs`).
- **Order 7's data and phases A/B** (session 24). The six archive entries the order reads are
  shipped and each is byte-identical to the demo's own decoder output (`web/tools/test-order7.mjs`
  checks them against `re/o7probe2.py`'s dumps): `order7/scriptA.bin` (call 23, entry 22,
  28,012 B at `0x6842e0`), `scriptB.bin` (call 24, `0x6e9a10`, 14,458 B), `addA.bin` (call 25,
  entry 24, 64,000 B at `0x69b210`), `addB.bin` (call 26, `0x743328`, 64,000 B), `plateA.bin`
  (call 27, entry 26, 9,600 B at `0x6ed4a8`), `plateB.bin` (call 28, `0x6f1fa8`, 9,600 B); plus
  `order7/terrain.bin`, the shade and height maps at `0x47c338`/`0x48c338` (`re/mkorder7data.py`).
  Two things about them are worth stating: `[0x87c11e]` is 1 in the demo (only `0x40489a`/
  `0x4048af` write it, gated on `[0x415f80]`, which is stored as 0), so the live sprite branch
  is the ring at `0x407d10` and the two *script* files are shipped but never exercised; and the
  phase-A/B dumps start from the load state (scratch seeded with `(i*73+5)&0xff`, `ax78/ax7c` =
  110/120, the load-time band tables), not from what a real order 7 inherits from order 6.
  Phase A (`renderA`, loop `0x406d23`, present `0x40727a`) is **15 of 15 presents byte for
  byte** and phase B (`renderB`, loop `0x4072c6`, present `0x40751c`, the terrain's
  `0x402fca`/`0x402dd4` walk and its `0x402bc9` column runs, the zoom blit, the plate, the two
  fades) is **12 of 12**, both finished in session 25 by three measured bugs, none of them in
  the code the port already had:

  1. `0x402bc9`'s span loop walks the *bound* down (`dec ebx`, `0x402d8b`) while `edi` stays at
     the column's y; the port incremented a row counter as well, so every run painted half its
     rows and the terrain tops came out 1-3 rows low (20,724..22,732 of 64,000 bytes per
     present).
  2. The warp `0x41b4a0` reads `src[tab[v]]` with no bounds check, and the table's largest
     entry is 68,824 - 4,824 bytes past the 64,000-byte terrain frame, i.e. into the `yTop`
     array, which the demo has at exactly frame + `0xfa00` (`0x4abd38`). The port's buffer
     ended at the frame, so the pixels whose displacement overran read 0 instead of the
     demo's yTop byte (one pixel in each of two presents). `yTop` is now a view into the same
     buffer, and the 3,544 bytes past it are zero in the demo (`re/o7probe2.py` dumps them as
     `b*/tail.bin`: 7,936 of 7,936 zero on every present).
  3. The rotozoom band's column loop opens with `adc ecx,ebp`, and its carry is the one left
     by `0x41a39a`'s `add edi,[0x41a0dc]`: there `edi = 0x10900 - d0`, negative for the band's
     first 33 rows, so adding the scratch pointer overflows 32 bits and the first `adc` adds
     one. The band trace at `0x41a3af` (400 columns of phase A's present 8) shows the demo's
     `ecx` one above a carry-free chain from column 1 on; with the carry the scratch and the
     frame match. That is order 1's band code too, so order 1's band rows move with this fix;
     its dumps are not in the repo (`re/o1probe.py` needs 2,100 presents of emulator time) and
     it is not re-measured here.

  A note from session 24 was an arithmetic slip in the write-up, not a difference:
  `cos(0.7853981852531433) * 1,114,112 = 787,796.13`, so trunc gives the demo's 787,796.
  The rings are a fixed diamond, not a rotating one: the angle at `0x402eba` is `[ebp+0x18] +- 0x415fb4` and
  `[ebp+0x18]` is a constant 0 (measured on three presents, it never follows `t`), so the
  terrain slides with `f0` and does not turn - the port had `t +- pi/4` there, and correcting it
  cut each present's differing bytes by about a third. The measured
  cause of the `off` agreement is a bug in the original that the port has to keep: `0x402dd4`
  keeps its first argument in `edi`, and `0x402f62`'s page copy goes through `0x418718`'s `rep
  movs`, which leaves `edi = 0x4abd38`, so the terrain is drawn around that leftover address
  rather than around `ec`.
- **Order 7's phase C** (session 27): the order's own setup (`0x407539`), its three
  music-order tunnel loops (`0x4075cd`, `0x407728`, `0x407865`) and the row dispatch loop whose
  present is `0x407fdc`, ported in `web/js/scenes/order07c.js`. `re/o7probe3.py` drives the
  demo's own phase-C setup and then 30 loop heads and dispatch presents, dumping the presented
  buffer for each; the port replays them from the dumped entry state and is **29 of 29 presents
  byte for byte** (`PROBE=~/tmp/claude/ad2/o7probe3 node web/tools/test-order7c.mjs`). What the phase
  turned out to be, none of it in the code the port already had:

  1. The tunnel screen `0x425350` is called with `[0x8764ec]` itself here, not `+ 0x14` as in
     order 6, so its border columns are 0x20/0x11f and every pixel of its output moves. The
     routine now takes the frame offset as an argument (default = order 6's 0x14).
  2. The dispatch (`0x407a3c`) is `eax = row - 4; if (eax > 0x3b) default; ecx = 0x21; edi =
     0x40476f; repnz scasb; jmp [ecx*4 + 0x40478f]`. The 32 value bytes are scanned forward and
     the scan leaves `ecx = 32 - index`, so the **33**-pointer table is read from its end (the
     first value maps to the last pointer); a row that is not in the table falls through with
     `ecx = 0` onto `pointers[0] = 0x4083a0`, the same default the range check jumps to. Both
     tables sit in the EXE's AUTO section and `web/tools/test-order7c.mjs` rebuilds the whole
     64-row map from them (32 rows have a body of their own: 9 band, 2 scratch, 4+2+2+2 picture
     variants, 8 mosaic, 5 morph, 4 `0x713f28`, 3 `0x6f4528`).
  3. The row table `0x4027e6` **ignores the `sin(t)*3000` argument** the rot bodies push (that
     sine variant is `0x402811`, another order's call): it fills all 256 entries with
     `trunc([0x86510c])`, the scroll global. The rot bodies build it *before* presenting and
     recompute `[0x86510c] = sin(t/10)*50 + cos(t/3)*40 + sin(t/7)*30` *after* (summed in the
     x87, stored as one float32 - the port had the three terms rounded separately, which
     differs in the last bits), so the table they use is one body old (measured: the values
     -22.5566, -25.2004, -74.9178, -32.0122, -14.6648 in the presents' own dumps).
  4. The picture body's crossfade is `0x418abf(dst, a, b, level)` and its `a` is the picture it
     has just copied in, so `out = trunc(a*level/255) + trunc(b*(255-level)/255)` weights
     `0x752d28` by `level = trunc(sin(t)*55 + 200)` and `0x723928` by the complement. The port
     had the two the other way round; every picture present of rows 0x0c..0x3e moved with it.
  5. The three loops: fill the terrain frame with `(0x40-row)*0x04040404` (loop 2: `row`, or
     `0x01010101` when that is zero), advance the terrain (`0x402fca`, skipped in loop 3 above
     row 0x20), copy it over the tunnel page (`0x418718`; byte for byte the same bytes, so the
     port points the tunnel at the terrain frame instead of copying 64,000 bytes a present),
     run the tunnel screen and set `[0x86510c] = (cos(t/4)/5 + sin(t/10))*60`. Loop 1 fades by
     `(8 - row) << 5` while `pages == cur` and `row < 8`; loop 3 presents twice above row 0x30
     (the tunnel frame when `fprem(t, 0.1) > 0.05`, the cleared `[0x8764e8]` below it - the
     10 Hz black strobe at the 0.02 step) and nothing at all at row 0x30.
  6. The mosaic body is order 3's warp `0x41996c` with order 3's parameter block, into
     `[0x8764e4]`, plus the 9,600-byte plate `0x6efa28` at `+0x6a88`; `0x5885f8`/`0x6055f8` are
     word tables and reading them as bytes was the port's bug. The four palette bodies
     (`0x407ea4`, `0x407ed3`, `0x40819f`, `0x4083a0`) differ only in palette bookkeeping
     (`0x8764d8`/`0x8764dc` walked by `0x417e60`, expanded by `0x409d04`) and draw the same
     frame; the port keeps the `[0x87c11f]` flag and does not model the palette walks, which no
     frame byte depends on.

  The entry state (camera `ec`/`f0`/`g104`, the rotozoom's scan knobs 110/120, the metaball's
  0/20, the tunnel ramp, the bytes of `[0x8764f4]` outside the setup's copy) is what phases A/B
  and orders 0-6 leave; the probe starts from the *load*, so the port's dumps carry that state
  rather than a real order 7's.

- **Order 7 as one sequence** (session 27): the three phases and the fall-throughs between them
  are one order (`web/js/scenes/order07order.js`). The demo joins them itself: phase A's loop
  ends when `pages == cur + 2` and stores `cur = pages`, phase B's loop does the same and falls
  into the phase-C setup (`0x407539` stores `cur = pages`), the three music-order loops end when
  `pages == cur + 1`, and the dispatch loop when `pages == cur + 2`, which is order 8's setup
  `0x407ff9`. The join is state, not just control flow: phase C's bodies read the rotozoom's two
  scan knobs, the terrain camera (`ec`/`f0`/`g104`) and the metaball phases that phases A/B
  leave, not the load state `re/o7probe3.py` starts from. `re/o7seq.py` runs the demo's own
  order 7 from `0x406c57` to `0x407ff9` in one continuous run (load to `0x404dac`, the seeded
  scratch, EAX = 17, the virtual clock started at AD2.IT order 17's first row, the load's own 16
  ms timer, the tracker from libopenmpt). The sequence's unit is a loop *pass*, not a present:
  loop 3's row 0x30 pass presents nothing but still advances the terrain, the tunnel ramp and
  the scroll. The port replays all **7,103 passes / 7,089 presents**: every pass starts in the
  probe's phase and with its `cur`, every pass presents the probe's number of frames, and **307
  of 307 sampled frames are byte for byte** (every 25th present, plus every present of the last
  four passes of each phase, so both joins and row 0x30 are covered; the presents in between are
  not compared) (`O7SEQ=~/tmp/claude/ad2/o7seq node web/tools/test-order7order.mjs`). The passes split
  1,579 A / 1,579 B / 789 loop 1 / 789 loop 2 / 789 loop 3 / 1,578 dispatch over 67.5 s of the
  demo's clock. The A -> B fall-through is also checked on `re/o7probe2.py`'s scripted presents:
  **27 of 27** byte for byte, with `cur` = 2 after the last phase-A present. Order 7 is in the
  player and in the all-orders timeline from `web/data/order7/timeline.json` (one record per
  pass: `phase`, `row`, `pages`, `cur`, `t`, `ms`, `presents`); live playback costs ~1.1 ms a
  pass, and a backward seek replays from the first pass (0.8 s for the whole order, node).
  Two mistakes were in the probe, not the port: the 16 ms timer is already registered by the
  load (registering it again doubled `t`), and the phase ring has to copy frame bytes at present
  time because the frame buffers are reused every pass. The run starts from the load state
  (seeded scratch, `ax78`/`ax7c` 110/120, the load-time band sine table), not from the state a
  real order 6 leaves; playing the joined port after order 6 does not carry order 6's buffers
  into order 7.

- **Order 8, the ending: the row/credits phase** (session 28): order 8 is one piece of code
  from its setup `0x407ff9` to the `ret` at `0x4087f9`, and it has four loops:

  | loop | address | present | ends when |
  |---|---|---|---|
  | rows | `0x40803e`..`0x40858a` | `0x40856e` | `cur + 2 == pages` |
  | end-a | `0x40858b`..`0x408653` | `0x40863b` | `cur + 2 == pages` |
  | end-b | `0x408654`..`0x40871f` | `0x408704` | `cur + 1 == pages` |
  | end-c | `0x408720`..`0x4087fc` | `0x4087e2` | the row reaches 0x24 (a fixed 36-row fade) |

  `re/o8probe.py` measures the whole order in one run from the load state (the seeded scratch,
  the music at order 26's first row, the load's own 16 ms timer) and `web/js/scenes/order08.js`
  ports the **rows loop**: all **1,579 passes** replay with the probe's flag `0x87c11f` and row
  history `0x876524` (1,579/1,579), and the **162 sampled frames and 162 sampled palettes are
  byte for byte** (`O8=~/tmp/claude/ad2/o8probe node web/tools/test-order8.mjs`).  The pass picks its
  body from the row: the value table at `0x404813` (rows 63,62,61,60,56,54,48,46,44,40,38,32,
  31,30,29,28,24,22,16,14,12,8,6,0) and its jump table `0x40482b` route rows 28-31 and 60-63 to
  the body that flashes the palette `[0x8764dc]` white (`0x418706`, 768 bytes of 0x3f) and every
  listed row - but not an unlisted one - walks that palette one byte per entry towards
  `[0x8764d8]` five times (`0x417e60`); the present shows `0x409d04`'s expansion of it (each byte
  `<< 2`, stored B,G,R) over the crossfaded picture (`0x752d28` over `0x723928`, level
  `trunc(55*sin(t)+200)`) with the lens inset `0x812a28` at (0x96,0x32).  Once the music has
  moved on and the row passed 0x22 the pass takes the text path `0x408061` instead: it displays
  the *other* palette, draws the two credit pages (`0x733328` at (0xa0,0x6e) and `0x703f28` at
  (0xa0,0x64) once row > 0x26) into a cleared page and crossfades it over the picture at
  `0xff - 8*(row - 0x22)`.  One original quirk showed up and is reproduced: the blit samples
  its source with a 256-byte row stride, so at extent 59 (row 39) its last two rows read past
  the page's 64,000 bytes; the port ships the 1,536 bytes that follow each page in flat memory
  (`0x743328` after the first, `0x713928` after the second) and the port became exact - before
  that, 2 frames of the 162 differed by 63 bytes each (`web/data/order8/*_tail.bin`).  The three
  ending loops are ported too (`web/js/scenes/ending08.js`), so the whole order 8 is readable JS.
  They call `0x4032c8`, which fills a 26x41 grid of 12-byte vertices with a three-angle
  rotation matrix (`0x403061`, `0x403152`) and a projection, and `0x426024`, which draws that
  grid as textured additive segments through the two 64 KB tables the end-a setup copies over
  `[0x8650d0]` / `[0x8650e0]` - a new subsystem, not a variation of the scenes above.  Both
  match the demo's own code exactly on `re/o8gen.py`'s 7 direct cases: the renderer `0x426024`
  7/7 frames (the 8-scanline interpolation and its two-table lookup, `web/tools/test-o8gen.mjs`),
  the matrix 7/7 with every entry within 1e-15 (worst 0.00e+00) and **all 1,066 vertices x
  {x, y, level}** 7/7.  Three measured details make that exact: `0x403061` is `Rx(-a1)·Rz(-a2)·
  Ry(-a3)` in that operation order (recovered symbolically from the x87 stack), the projection
  truncates (`0x40a698` sets round-toward-zero, CW second byte `0x1f`, not nearest), and the
  y centre `[0x47bd80]` is *chained* - the projection's tail leaves `t*2600` there and the next
  call centres on it, which is what the generator had wrong, not a matrix entry.  Replayed on
  the probe's own timeline (`re/o8probe3.py`, one continuous run to the order's `ret`) the
  ending loops' **2,368 of 2,368 vertex arrays and 367 of 367 sampled frames are byte for
  byte**, next to the rows loop's 162/162 (`O8=~/tmp/claude/ad2/o8probe3 node
  web/tools/test-order8.mjs`).  Two bugs were found there: end-b's setup (`0x40865e`) raises the
  `0x87c11f` flag, so its first row-0 pass fades by `0*4` and not `0xff`; and end-c's second
  page moves with `fsubrs 0x41571c`, i.e. `trunc(160 - t*5)`, a reverse subtract the port had
  as `t*5 - 160` (a 508-byte sliver per frame until fixed).  Order 8 is in the player and in the
  all-orders timeline: `web/data/order8/timeline.json` holds one record per pass (`phase`, `row`,
  `pages`, `cur`, `t`, `ms`, `presents`), **5,131 passes / 5,131 presents over 222.383-271.118 s**
  of the demo's clock, and each pass shows exactly one frame.  `web/tools/fftest.mjs` checks the
  mode in headless Firefox (start, a seek to 50 %, replay determinism).

- **Exact: the order 7 -> order 8 hand-off** (session 41).  Order 8's rows loop starts from the
  two palettes `[0x8764d8]` / `[0x8764dc]` and the page flag `[0x87c11f]` that order 7's
  dispatch loop leaves, and no other code in the image touches them.  Order 7's dispatch bodies
  walk `[0x8764dc]` (all zero at load) one step per call towards `[0x8764d8]` (archive entry
  30, a 1..63 ramp), five steps on the picture bodies `0x407ea4` / `0x407ed3` / `0x40819f`,
  and fill it with 0x3f when the flag is set; the flag is raised by the other bodies
  (`0x4083a0` default, band, scratch, mosaic, picC, picD, morph).  `web/js/scenes/order07c.js`
  models that walk (`order7PaletteAfter`; its `dispatch()` applies the same operations per
  body).  `re/o8join.py` runs the demo's own dispatch loop from load state (207,399 ms on the
  virtual clock) and lets it fall into order 8 (`0x407ff9`): `[0x8764dc]` matches the model
  before all **1,576** passes it took (0 bytes differ) and the flag before every pass; the
  entry state at `0x407ff9` is the model's (`[0x8764dc]` converged to `[0x8764d8]`, flag 1,
  row history 0), and the first 60 rows passes match the port started from that state
  (`cd web && O8JOIN=~/tmp/claude/ad2/o8join node tools/test-o8join.mjs`: state before every pass,
  frames, expanded display palette and raw palette all byte for byte; the shipped 1,578-pass
  order-7 timeline gives the same entry state).  The carry matters for colours: started from
  the load state (as `re/o8probe.py` did) the rows loop shows a different display palette on
  **12 of the 1,579 rows passes** (the first 12, all row 0, where the white fill walks down to
  the ramp); the frames are identical either way.  The probe also showed that a row not in the
  table takes `0x4087fd`, which expands `[0x8764d8]` (not `[0x8764dc]`) - the port now does
  the same.  The player's order 8 mode and the all-orders timeline start the rows loop and the
  ending from `order7PaletteAfter` of the shipped order-7 timeline, and `web/tools/o8frame.mjs`
  does the same for its node replay.

- **The player draws each frame with the demo's own palette** (session 35). The demo's present
  expands whatever palette `[0x8764d8]`/`[0x8764dc]` hold (`0x409d04`) and the orders keep
  different tables there; the player used one fixed LUT (order 0's colour table) for every mode,
  so order 8's frames - its rows 28-31/60-63 white flash, its palette walk, and the ending,
  which expands `[0x8764d8]` in end-a's setup - were shown in the wrong colours. `drawPort` now
  builds the LUT from a frame's own `palette` when the port supplies one (`web/js/scenes/order08.js`
  and `ending08.js` do; the ending's constructor expands `pal_d8.bin` like `0x409d04`).  Measured:
  the canvas is **identical** to the same pass replayed in node from `web/data`
  (`web/tools/o8frame.mjs`, 256,000 RGBA bytes) at end-a pass 2,566 and at rows pass 350
  (row 28, the white palette), and order 0's archive-derived palette equals
  `web/data/order0/palette.bin` (0 of 768 bytes differ), so the other modes' colours do not move.

- **The 16 ms timer** (`0x401150`) adds `[0x8764ac]` to `[0x8764b0]` as a float32: 0.05 per
  tick in order 3, 0.01 in order 4, 0.02 in order 6. The harness did not run it until session
  22, so the dumps before that carry a frozen `t`. Order 3's warp scroll follows it, so the
  port reads `t` per present (`scenes.order3.t`) and stays exact on all 1,578 presents (the
  whole order);
  `Order3Scene.render(row, glow, t)` recomputes `warpParams(t)`.

## The later orders: what the routines draw

Read from the disassembly and, where stated, measured in the harness.

- **`0x419a75(x, y, src, dst, zoom)`** - an **additive saturating zoom blit**; the five
  arguments are stashed into the routine's own data area (it is a DOS-era subroutine that
  writes its parameters into its code, `0x419a1c`..`0x419a6f`).  The half-extent of the square
  it draws is `scale = ((0x03200000 - zoom) << 16) / 0x03200000`, `extent = scale >> 28`
  (the `sar %cl` takes its count from the byte `0x2c` at `0x419a2c`, i.e. from the *inside* of
  the preceding instruction, so it is 12 after masking), and the sample step is
  `floor(0x800000 / extent)` walked with a 16.16 accumulator over a 256-byte row stride;
  `dst[i] = min(255, dst[i] + src[...])`.  Order 2 draws entry 14 (`0x812a28`) with it at
  (160, 100) on the tracker's row 0 (`0x405314`, zoom `0xfac80000`) and every frame of the next
  order with `((row << 6) - 0x538) << 16` (`0x405464`), i.e. a picture that zooms in.  Order 2
  also clears its buffer with `0x41872a` (`rep stosd`, `len >> 2` dwords) and blurs the page
  with `0x41a454` (`p[i] = (p[i-1] + p[i+1] + p[i-320] + p[i+320]) >> 2`, in place, forward)
  and adds an 80x50 sprite from `0x41a500` (`0x41a487`, saturating add) that `0x41a4b6` fills
  from byte 0 of every fourth byte of a 320-wide image.  All four are ported in
  `web/js/effects/zoom.js`.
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

## Music (the module through libopenmpt)

`AD2.IT` (974,093 B, Impulse Tracker) is the demo's soundtrack. The original Windows port
plays it with Firelight FMOD (`fmod.dll`, `_FMUSIC_LoadSong@4("ad2.it")`); the web player ships
the same module (`web/assets/ad2.it`) and plays it with **libopenmpt**, through the chiptune3
AudioWorklet in `web/vendor/` (`chiptune3.js`, `chiptune3.worklet.js`,
`libopenmpt.worklet.js`, MIT - the files `acme_303` ships, with the jump described below added). fmod is not run and its mix
is not reproduced.

- **Measured, the module**: libopenmpt reports 279.851 s and 32 orders; rendering the whole
  module through libopenmpt at 48 kHz gives a peak of 0.8334, so the player's gain is 1.0
  (`web/data/music.json`, written by `re/mkmusicmap.py`).
- **The clock**: audio starts on the first Play press (browsers only allow it from a gesture);
  pause pauses the module and seek sets its position. The picture clock runs at a fixed rate
  independent of the render speed: the `AudioContext` clock while the module is playing, the
  page's monotonic clock otherwise. The pictures follow it without its steps (`SmoothClock` in
  `web/js/clock.js`: the time of the refreshes, pulled towards the audio clock): 2.6 ms from the audio clock on
  average over all scenes, 9.2 ms at worst, 0.0 ms at the start and at the end of 40 s of play,
  20.1 ms at worst when the sound stops for 1.5 s, never backwards while playing. The player does not move the picture to follow the
  module; it puts the module where the picture is, at a jump, after a pause and when the sound starts
  late or again, and again if it is ever more than 30 ms away.
- **The music fits the picture to 2 ms** (session 50). Measured on the samples the player's worklet
  really puts out, found again in an uninterrupted rendering of the module, against the picture clock
  at every refresh (`node web/tools/fftest.mjs --music`, headless Firefox, 60 Hz; one run before, two now):

  | music minus picture | before | now |
  |---|---|---|
  | played from 0:00 | +133 ms | -0.4, -0.1 ms |
  | after 16 jumps | -7 to +248 ms | -1.6 to +0.4 ms |
  | after a pause | +35 ms | -0.3, -0.8 ms |

  libopenmpt sets a position to the first row that starts at or after the asked time (0 to 299 ms
  late in 35 jumps), and the picture went on while the message was on its way. The worklet now starts from an
  earlier row, renders up to the asked time unheard, and adds the time that has passed on the audio
  clock (`setPosAt` in `web/vendor/chiptune3.worklet.js`, our change, marked there; in
  `web/vendor/chiptune3.js` one line). `node web/tools/test-musicseek.mjs` runs that worklet in node: 35 jumps at 48 and at 44.1 kHz,
  at most 0.75 ms from the asked time (0.11 on average). The work of a jump is up to 8 ms, once.
  Notes that began before the jump and still ring are partly missing after it, with libopenmpt's own
  jump as well: likeness (correlation) 0.41 to 1.00, lowest between 174 and 198 s. Starting 5 to 20 s
  earlier brings them back, but is 30 to 140 ms of work in the sound's thread; not done.
  The timeline holds libopenmpt's times at 48 kHz. A tick is a whole number of samples, so at 44.1 kHz the same
  row comes up to 43 ms later (rendered at both rates, 1,988 rows). The player used the computer's own rate until
  2026-12-27, so there the music fell behind by that much towards the end; it now always asks for 48 kHz.
  Not tried on such a computer.
  The way from the worklet to the
  loudspeaker is not in these numbers: the sound is later than the picture by that unmeasured delay.
- **Each mode starts at its own section**: the demo switches scene when the tracker reaches a
  given music order (`[0x876550]`), measured at each scene's first present. libopenmpt's start
  time for that order is the mode's offset:

  | mode | module order | offset (ms) |
  |---|---|---|
  | order 0 | 0 | 0 |
  | order 1 | 1 | 20,018.2 |
  | order 2 | 3 | 53,748.1 |
  | loops 5-6 | 5 | 64,991.4 |
  | order 3 | 9 | 94,968.7 |
  | order 4 | 11 | 109,964.5 |
  | order 5 | 13 | 124,972.5 |
  | order 6 | 15 | 139,980.5 |
  | order 7 | 17 | 154,943.0 |
  | order 8 | 26 | 222,402.7 |

  Each offset is the time of the part's first present in the recorded run (`re/fullrate.py`),
  rounded up to 0.1 ms. The all-orders sequence takes each part's offset **plus the local time inside that
  part**; since session 48 the parts start at the run's own times, so the module plays through
  without a jump.
- **Level**: a mute button and a volume slider (`M`) scale the module's gain; the measured
  peak is 0.8334 at unity, so the default is full scale and does not clip.
- **Checked, the position**: `re/musicclock.py` asks libopenmpt for the row at the player's
  module time for every record of every part and compares it with the row the demo read:
  **69 of 17,601 differ**, all of them on the next row already, by at most 0.95 ms (session 48;
  the demo's clock counts whole milliseconds).
- **Not exact / not checked**: fmod's mixer, its row timing and its playback quirks are not
  reproduced or compared; the positions are libopenmpt's. The audio was not heard in this
  environment (no speakers): `web/tools/fftest.mjs` checks that the module loads, its
  duration, each mode's offset, the all-orders target uses the part's offset plus its local
  time, the mute and volume controls and that the position advances while playing.

## State

- The port is complete: all nine music orders (0-8) and the two 3D-mesh loops 5-6 are
  readable JS, the whole-demo chain has no gap (session 42's continuous run, `re/fullrun.py`, and session 48's, `re/fullrate.py`),
  and the site player runs only the JS port on one 271.1 s timeline with pause and seek.
  Session 42's run mapped the loops (one per tracker order): loop 1 + loop 2 are the ported
  "order 1" (orders 1-2), loop 3 + loop 4 the ported "order 2" (orders 3-4), **loop 5**
  (`0x405577`..`0x405938`, module orders 5-6, from 64,981 ms) and **loop 6** (`0x40599c`..
  `0x405ce0`, module orders 7-8, from 79,972 ms) are the ported `loops 5-6` mode (session 43),
  and loop 7 = ported "order 3" starts at 94,963 ms. The all-orders timeline is the demo's
  whole 271.1 s.
- The probe dumps live under `~/tmp/claude/ad2` and are not in the repo; after a wipe the order tests
  need their dump regenerated (`re/o1probe.py`, `re/o2probe.py`, `re/o3probe.py`,
  `re/o4run.py`, `re/o5stages.py`, `re/o6run.py`, `re/o7seq.py`, `re/o8probe.py`,
  `re/o8join.py`; minutes to ~30 min each). Without them those tests report a missing dump
  or skip (for example `web/tools/test-order7order.mjs` and `web/tools/test-o8join.mjs`).
  Orders 2-6's tests passed in session 26 with their dumps present: order 2 40/40 blur and
  40/40 dither+zoom, order 3 1,578/1,578 on each stage, order 4 every check, order 5 448
  presents / 50/50 dumped frames and the 5-present chain, order 6 856/856; loops 5-6 passed
  in session 43 (`FULLRUN=~/tmp/claude/ad2/fullrun node web/tools/test-fullrun.mjs`, 134/134 dumped
  frames).
- What is not reproduced: the demo's timing on a real machine and fmod's mix (the module is
  played through libopenmpt); nothing has been compared against DOSBox or a real PC.
- Write-ups: [WRITEUP-asm.md](WRITEUP-asm.md) and [WRITEUP-effects.md](WRITEUP-effects.md),
  generated to `web/writeups/` with `tools/mkwriteups.sh`. There is no order after 8: it is
  the demo's last scene, and after its `ret` at `0x4087fc` the program shuts down (`0x409d67`)
  and exits (`0x40a415`).

Long-form log: `re/NOTES.md`.
