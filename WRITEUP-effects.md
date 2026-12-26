# angeldust2 - the heaven's gate - how each effect works

The demo is a sequence of tracker orders; each order is a hand-written loop that renders one 320x200 8-bit frame
per present. This document walks the effects in order. Addresses are virtual addresses in the loaded image
(`ad2.exe`, base 0x400000) and the counts are the ones the readable ports are checked against (see the
[README](README.md) for the exactness tables and [NOTES](re/NOTES.md) for the sessions that measured them).
Counts of presents below come from recordings at the emulator's 105 presents a second; the player shows 70 (the VGA
rate; 30 and 57 in orders 4 to 6), and all its 17,593 presents equal a run of the demo at that rate.
The asm write-up ([WRITEUP-asm](WRITEUP-asm.md)) covers the routines that carry the clever parts.

## The machinery every order shares

- **The frame buffer.** Each order renders into its own 64,000-byte page and calls a present that copies it into
  the visible buffer `[0x8764f4]` (order 7's phase C uses `[0x8764ec]`, order 8 the same pair) and then expands
  it to 32bpp through the colour table at `0x864a68` (`0x409d04`: each palette byte `<< 2`, stored B,G,R) into the
  DIB the window shows. There is no `SetPalette` anywhere in the binary.
- **The timer.** `0x401150` adds `[0x8764ac]` to the float32 `[0x8764b0]` every 16 ms tick (0.05 per tick in
  order 3, 0.01 in order 4, 0.02 in order 6); effects that animate with `t` read that global.
- **The noise.** 128,000 bytes of Watcom `rand()` (bits 23..30 of a seed that is multiplied by 0x41C64E6D and never
  re-seeded) reduced to `rand() >> 7`; orders 0, 1, 2 and 3 add it to their page as a brightness dither, with a
  window that advances 0x367 bytes per pass and wraps at 0xfa00.
- **The fade tables.** `0x6549f8`/`0x6648f8` are two 256x256 tables of `trunc((a/255)*b)` computed in float
  (double-slash precision: the runtime's x87 control word is 0x027f). Every crossfade in the demo is
  `a*level + b*(255-level)` through them, and every fade-in/out is `0x418759`/`0x418781` on the frame bytes.

## Order 0 - the LIES page (`0x404d3f`)

The demo starts on the page "LIES are filling up my body": `0x423fbc` adds the noise table to the 320x200 page at
`0x7c2a28` with saturation, `0x418abf` crossfades that with a frame buffer that the routine **zeroes every frame**,
at `level = 256 - 4*row + trunc(10*sin(t/2))` clamped to 0..255, and the present shows the result. So the picture
"boils" with the noise and fades in over each pattern of the module. Port: `web/js/scenes/order00.js`, exact on
all 1,403 presents.

## Order 1 - the tunnel (`0x404efe`) and its second loop (`0x4050cf`)

The first real effect: a circular texture (order 1's page 7 is *not* the background) with a **rotozoomed band**
drawn over it every frame (`0x41a0e0`: copy 64,000 bytes of the circular 128,000-byte texture, then `0x41a1ba`
draws the band from texture 6 - 320 columns x 5 scanlines per texel row through the 16.16 tables at
`0x842928`/`0x863a28`), then `0x41b4a0` **warps it polar**: a 320x200x3 map (`0x5178b8`: angle, radius, third byte)
gives `u`/`v`, the row table `0x5177b8` bends `v`, and a 256x256 dword table (`0x5466b8`) turns `(u,v)` into a
source offset. The tunnel frame is then crossfaded with the dithered LIES page at `4*row + trunc(30*sin(t))`.
The frame time `t` (`0x8764b0`) moves: the 16 ms timer adds 0.1 per tick from loop 1's entry. The next loop
(`0x4050cf`..`0x405287`, module order 2) is the **same code again**: it dithers page 11 (`0x7b2a28`, the page
order 2 blurs) and crossfades at `0xff - 4*row + trunc(30*sin(2t))` clamped to [0, 255], with the rotozoom
knobs, the scratch frame and the scroll carried over. Both loops are one readable scene (`variant` 1 and 2):
the level matches the demo's run on all 3,550 presents and 150/150 dumped frames are byte for byte. The band's
first 33 rows move with the carry described in the asm write-up.

## Order 2 - blur and zoom (`0x4052b2`) and its second loop (`0x4053ad`)

A softer one: the page at `0x7b2a28` (archive entry 11) is **blurred in place** (`0x41a454`, the four-neighbour
average `(p[-1]+p[1]+p[-320]+p[320])>>2` walked forward), dithered into the frame (`0x401180`), and a texture
(archive entry 14) is **added zoomed** on top (`0x419a75`, the self-patching blit) at `(160,100)` with
`zoom = 0xfac80000` on a row 0 after the first row and `(200 - 24*row) << 16` otherwise, so the picture zooms in.
The loop after it (`0x4053ad`..`0x40550f`) clears, blurs and dithers the same page (the noise window runs on
from loop 3) and zooms only when the page flag is set: `((row << 6) - 0x538) << 16` on rows > 0 and
`0x0ac80000` on a row 0 after a row 0; its level is computed and never read. Both loops are one scene
(`variant` 3 and 4), 55/55 dumped frames byte for byte over 1,184 presents (789 + 395). The same blit is the
demo's most reused routine.

## Loops 5-6 - the two 3D-mesh loops (`0x405577`, `0x40599c`)

After loop 4 the demo runs two sibling loops that both draw a **flat-shaded 3D object** over the same warped
page loop 3 used: loop 5 (`0x405577`..`0x405938`, module orders 5-6, 1,578 presents, 64,981..79,970 ms) and loop 6
(`0x40599c`..`0x405ce0`, module orders 7-8, 1,578 presents, 79,972..94,961 ms). Each present clears the frame,
warps its page through loop 3's two 320x200 word maps (`wideWarp`, the scroll byte `0x419958` advancing 2 per
present), and calls the **mesh engine** (`0x41b623` in loop 5, `0x41f11b` in loop 6). The engine transforms a static
DGROUP model (loop 5: 361 vertices, 604 faces; loop 6: 468 vertices, 932 faces) with three 16.16 rotation stages
built from a 1000-entry sine table at `0x4ac238` (stage 2 at +1024 entries is the cosine; loop 5 drives stages 1
and 2 with `trunc(8*cos t)*128 + 0x1000` and `trunc(8*sin t)*128 + 0x2000`, loop 6 fixes stage 1 and advances
stage 2 by 0x80 per present), projects with `K = 0x03200000` (800.0 in 16.16, loop 6 adding `0x423eda` = the
previous present's `trunc(sin t * 550 * 65536)`), projects to 320x200, culls back faces by the sign of the
screen-space cross product, sorts the kept faces by the sum of their vertices' rotated `z` with a descending
Hoare quicksort, computes each face's normal from the rotated integer coordinates, and paints the sorted faces
from the far end down: three midpoint edges into two edge-x arrays (with a glint stamp at each edge start), then
the spans between them filled from the fade table's shaded copy of the warped page. Loop 6 also adds a value of
the 1000-entry time table (`0x4028c3`: `trunc(sin(i/10)*4*65536)`) to every coordinate, six table reads per
vertex in the order y, z, y, z, x, x (index `0x41f1dc`, one entry per multiply mod 1000).

On top of the frame, loop 5 adds two **zoom blits** of archive entry 4 (`0x419a75`, scale `0x640000`) at
`(trunc(20*sin t)+100, trunc(20*cos t)+125)` and `(trunc(20*sin t)+225, ...)`, then crossfades page 8 over the
frame at level `[0x876514]` (set to 200 on the strip rows `{3, 0xa, 0xe, 0x13, 0x19, 0x1d, 0x23, 0x2b, 0x33,
0x3b}`, -25 per present while > 0). When `[0x8764cc] != [0x876550]` it also crossfades page 12 at level 0x80 on
rows `{0, 2, 0xe, 0x10, 0x12, 0x2e, 0x30, 0x32, 0x3e}`. Loop 6 warps archive entry 3, crossfades entry 9 at the
same level and entry 13 at 0x80 on its flag rows (`{0, 2, 0xe, 0x10, 0x12}`, `{0x1e, 0x1f}` when
`cur == pages`, `{0x20, 0x22, 0x2e, 0x30, 0x32, 0x3e}`), and resets the level on row 0x3d only when
`cur == pages`.

Port: `web/js/scenes/loop05.js`, `loop06.js` + `web/js/effects/mesh.js`; models `web/data/order5/mesh.bin`,
`order6/mesh.bin`, pages `order5/{page8,flag}.bin`, `order6/{page3,page9,flag}.bin`, gear page entries 2/3/4 and
the two word maps from loop 3. Both loops replay over the full run's tables (`scenes.inter5`, `scenes.inter6`):
the level matches on all 3,156 presents and **134 of 134 dumped frames are byte for byte** (67 + 67, seam
included), `FULLRUN=/tmp/ad2/fullrun node web/tools/test-fullrun.mjs`. The player's `loops 5-6` mode runs them on
their measured clock, and the all-orders timeline is the demo's whole 271.1 s.

## Order 3 - the mosaic (`0x405e8b`)

A wavy, tiled version of a page: `0x41996c` copies through a **640x400 word map** built once by `0x40219a`
(`atan` of `1.6*(320.01-x)/(200.01-y)`, a radius from `sqrt(1.6*(200-y)^2 + (320-x)^2)`, three truncations), the
result is dithered (mode 3), **13 gated 80x50 sprites** are added (`0x41a487` on the 4,000-byte sheet at
`0x41a500`), the order ends with a brightness add (`0x418781`) and a 9,600-byte text plate is added at frame
offset `0x6a88`. Port: `web/js/scenes/order03.js`, 1,578/1,578 presents.

## Order 4 - stars and bands (`0x4062xx`)

A starfield (`0x4240e7`) and a sliding band (`0x4251f0`) over a crossfade between two full pages (archive entries
15 and 16) driven by the loop's own counters and the sine table `0x402439`; the fade table is rebuilt from `t` and
the noise window advances. Port: `web/js/scenes/order04.js` + 40 timeline presents.

## Order 5 - zoom blits, warp, metaball, shade, plate (`0x406536`)

The most layered order: the page is cleared and **six additive zoom blits** (`0x419a75`) of the zoom page are laid
down at the loop's coordinates and zooms; `0x4252d0` warps the result through the 128,000-byte displacement field
at `0x8764e8`; `0x4040e8` runs a **metaball** - a float field on a 40x50 grid whose iso-surface is drawn as
2,442 line segments by `0x426634` into 0x30e8 (12,520) byte cells - then `0x42580d` **shades** the field and
`0x4257be` adds a **scrolling text plate** (20,000 bytes at `0x876564`) whose scroll is patched into the routine's
own operand (`0x4257ba`). Port: `web/js/scenes/order05.js`; the six blits are exact on 96/96 arguments, the
metaball on 411 meshes / 9,768 line arguments, and the whole chain on the presents the harness dumped.

## Order 6 - strip, band, tunnel, adds (`0x4068f3`)

A composition of reusable screens: the **strip** copy `0x425776`, the left-hand **band** `0x4250f8` (scrolled by
the sine table), the **tunnel** screen `0x425350` (the polar warp with a 0x100-byte row-offset table), and three
**saturated adds** (`0x41873d`) of archive entries 20 and 21 gated by the page counter and the glow. Port:
`web/js/scenes/order06.js`, 856/856 presents.

## Order 7 - three phases (`0x406c57`)

- **Phase A** (`0x406d23`): the rotozoom page of order 1, then a **lens**: `0x4046eb(angle)` builds
  `table[i] = trunc(sin(i/12 - angle/14) * 10 / (angle/100))` and `0x42595c` reads
  `(table[row]+row)*320 + table[col]+col` as a *word* index - a magnifying wobble - with four 0xc8 border lines.
  At angle 0 the division makes every entry the x87 integer indefinite and the warp draws nothing.
- **Phase B** (`0x4072c6`): a **terrain** - a height/shade map pair at `0x47c338`/`0x48c338` walked by
  `0x402fca`/`0x402dd4`, drawn as column runs by `0x402bc9` - then a zoom blit, a plate and two fades.
  Nothing in order 7 sets the view angle `[0x865100]`: it is what order 5's metaball left in a scratch
  variable, 26.77 radians, so the landscape's direction is an accident of the order before.
- **Phase C** (`0x407539`): three music-order tunnel loops (`0x4075cd`, `0x407728`, `0x407865`) and a 64-row
  dispatch (`0x407a3c`) whose 32 rows have bodies: band, scratch, four picture variants (crossfades of
  `0x752d28`/`0x723928`), mosaic, morph (`0x713f28`, `0x6f4528`) and the tunnel strobe that presents twice above
  row 0x30 (the 10 Hz black flash).

Ports: `web/js/scenes/order07.js` + `order07c.js` + `order07order.js`; the three phases are one sequence of
4,728 passes / 4,720 presents, all byte for byte. In the dispatch loop the pictures are shown with their own two
palettes, one of them fading.

## Order 8 - the ending (`0x407ff9`)

- **The rows loop** (`0x40803e`): a 26-row table picks the body per tracker row. Rows 28-31 and 60-63 **flash the
  display palette white** (`0x418706` fills it with 0x3f); every other listed row **walks it five steps** towards
  the target palette (`0x417e60`, one byte per entry). The picture is a crossfade of `0x752d28` over `0x723928` at
  `trunc(55*sin(t)+200)` with a lens inset at `(0x96,0x32)`. Once the music has moved on and the row passes 0x22,
  the body switches to the **credit texts**: the other palette is displayed, the two credit pages `0x733328` and
  `0x703f28` are blitted into a cleared page, and that page is crossfaded over the picture at
  `0xff - 8*(row - 0x22)`.
- **The ending loops** (`0x40858b`, `0x408654`, `0x408720`): a 3D **mesh** - a 26x41 grid of vertices built by
  `0x4032c8` from a three-angle rotation matrix (`0x403061`: `Rx(-a1)*Rz(-a2)*Ry(-a3)`) and a truncating
  projection (`t = |6/depth|`), drawn by `0x426024` as additive textured segments through two 64 KB tables the
  end-a setup copies - with the two credit pages in front of it. end-a holds it still, end-b fades it by `row*4`,
  and end-c drops the mesh altogether and **slides the two pages apart**: `x = trunc(t*5 + 160)` and
  `x = trunc(160 - t*5)`, fading by `row*8`.

Port: `web/js/scenes/order08.js` + `ending08.js`; rows 162/162 sampled frames, ending 2,368/2,368 vertex arrays
and 367/367 sampled frames, and the whole order is in the player on its recorded timeline (3,415 presents).
Order 7 hands order 8 its palette pair and page flag: the order-7 dispatch bodies walk
`[0x8764dc]` (zero at load) towards `[0x8764d8]` (archive entry 30, a 1..63 ramp) and fill it
white when the flag is set; by the end of order 7 the pair has converged and the flag is set, so
order 8's first listed-row pass fills the palette white and walks it down over the next 12
passes (`re/o8join.py`, `web/tools/test-o8join.mjs`). A row not in the order-8 table takes
`0x4087fd`, which displays `[0x8764d8]`, not the walking `[0x8764dc]`.

## What the ports do not reproduce

The demo's timing on a real machine, the music's mix (the module is only read for its position; the player plays it
through libopenmpt, not fmod). Nothing has been compared against DOSBox or a real PC. See the README's "what
is exact / what is not".
