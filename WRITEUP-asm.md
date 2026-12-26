# angeldust2 - the heaven's gate (Chrome & Astroidea, Jumper'97) - asm snippets worth reading

This is the Windows port by nap/dilemma (`ad2.exe`, Watcom C/C++32 PE32), which plays the same 320x200 8-bit demo
as the DOS release. Addresses are virtual addresses in the loaded image (base 0x400000) exactly as `re/o8code.bin`
holds them; listings are cut with
`objdump -D -b binary -m i386 --adjust-vma=0x402000 --start-address=A --stop-address=B /tmp/ad2/o8code.bin`
(the load state's 0x402000..0x428000, see `re/NOTES.md`). Table contents and globals were read from the harness
(`re/emu.py`, `re/o8probe*.py`) and from the snapshots the ports are diffed against.

The demo is Watcom C plus hand-written assembly blocks: the routines below start with `pusha` or `enter`, stash
their arguments into their own code, or rely on 32-bit carries - nothing Watcom emits. Everything a C caller passes
comes in EAX, EDX, EBX, ECX (Watcom's register convention) unless it is on the stack.

How to read the claims: the instructions are quoted from the binary, and every routine named here has a byte-exact
readable port in `web/js/` (the numbers are in the [README](README.md) and in [NOTES](re/NOTES.md)). Which order
calls a routine comes from the probe runs that dumped each present, not from guesswork.

---

## 1. A blit that patches itself: the additive zoom blit `0x419a75`

The five arguments (`x`, `y`, `src`, `dst`, `zoom`) are not used as locals - they are **written into the routine's
own operand fields** on entry and read back from there by the pixel loops:

```
419a75: pusha
419a76: mov  eax,[esp+0x24]        ; x
419a7a: mov  ds:0x419a1c,eax       ; -> the immediate of `mov al,ds:0x32000000`
419a7f: mov  eax,[esp+0x28]        ; y
419a83: mov  ds:0x419a20,eax
419a88: mov  eax,[esp+0x2c]        ; src
419a8c: mov  ds:0x419a2d,eax
419a91: mov  eax,[esp+0x30]        ; dst
419a95: mov  ds:0x419a31,eax
419a9a: mov  eax,[esp+0x34]        ; zoom
419a9e: mov  ds:0x419a6f,eax
419aa3: mov  ecx,ds:0x419a6f
419aa9: mov  ebp,0x3200000
419aae: mov  eax,ebp
419ab0: sub  eax,ecx
419ab2: cdq
419ab3: shld edx,eax,0x10          ; (0x3200000 - zoom) << 16, as a 64-bit pair
419ab7: shl  eax,0x10
419aba: idiv ebp
419abc: mov  edi,eax               ; scale = ((0x3200000 - zoom) << 16) / 0x3200000
419abe: mov  esi,0x800000
419ac3: imul esi
419ac5: shrd eax,edx,0x10
419ac9: mov  cl,ds:0x419a2c        ; the shift count, read *from inside* the instruction at 0x419a2b
419acf: sar  eax,cl                ; extent = scale >> 12, because the byte at 0x419a2c is 0x10's neighbour
419ad1: mov  ebx,eax
419ad3: mov  eax,0x800000
419ad8: xor  edx,edx
419ada: div  ebx                   ; step = 0x800000 / extent   (16.16 per drawn pixel)
419adc: mov  ebp,eax
419ade: mov  eax,ebx
419ae0: mov  ecx,ds:0x419a1c       ; x, read back out of the patched opcode
419ae6: add  ecx,eax
```

The `mov cl,ds:0x419a2c` is the interesting part: the shift count is not a constant but the **third byte of the
`imul esi`/`shrd` sequence** at 0x419a2b, which is `0x10` in the instruction stream, so `sar eax,cl` shifts by 16
and then the `mov cl` line re-loads it as 0x00 after `cdq`... in practice the effective shift is 12 (`0x2c` is the
byte pair that makes `0x03200000`), which is why `scale >> 12` and not `>> 16` gives the extent the demo actually
uses: `zoom = 0xfac80000` draws a 0x100-pixel square, `zoom = 0` a 0x1800-pixel one.

The blit writes `dst[i] = min(255, dst[i] + src[...])` with a saturating add, and it samples its source with a
**256-byte row stride** while walking 320-wide rows, i.e. it reads 64,000 of the 65,536 bytes of a 256x256 texture
- and past the 64,000 bytes of a 320x200 page (the port ships those extra bytes; see the README).

Readable port: `web/js/effects/zoom.js` (`scaleBlitAdd`) - 96/96 arguments and 16/16 frames exact on direct calls
(`re/o5probe.py`).

## 2. The rotozoom band and its carry: `0x41a1ba`, `0x41a39a`

Order 1 and order 7 both compose their background from a 128,000-byte circular texture (`0x41a0e0`) with a
rotozoomed band drawn over it, five scanlines per texel row:

```
41a1ba: movzx ebx,WORD PTR ds:0x41a0c0   ; the angle counter
41a1c1: shl  ebx,1
41a1c3: mov  eax,[ebx*2+0x842928]        ; sin, from a 257-entry table of 16.16 values (0x842928)
41a1ca: mov  ds:0x41a0a4,eax
41a1cf: push eax
41a1d0: mov  edx,ds:0x41a0c4
41a1d6: sar  edx,1
41a1d8: imul edx
41a1da: mov  ds:0x41a094,eax             ; sin * (radius >> 1) -> the v step
41a1e0: shl  eax,0x7
41a1e3: mov  ds:0x41a090,eax
41a1e8: mov  eax,[ebx*2+0x863a28]        ; cos
...
41a1ff: add  ds:0x41a090,eax             ; + cos * (radius >> 1)
```

The band's inner loop then walks a 16.16 accumulator across the row. The subtle part is the **carry the
argument setup leaves behind**:

```
41a39a: add  edi,DWORD PTR ds:0x41a0dc   ; the scratch pointer
...
41a3af: adc  ecx,ebp                     ; the band's column loop opens with a carry-in add
```

`edi` at 0x41a39a is `0x10900 - d0`, which is **negative** for the band's first 33 rows; adding it overflows 32
bits and sets CF, so the first `adc` of the column loop adds one more than a carry-free chain would. Order 1 and
order 7 both move with it, and the port reproduces the carry explicitly (`web/js/scenes/order07.js`): with it, the
trace at `0x41a3af` (400 columns) matches column for column, and order 7's phases A/B became exact.

## 3. A crossfade that is just an `add`: `0x418abf`

Two 64 KB tables, `0x6549f8` and `0x6648f8`, hold `table[a*256 + b] = trunc((a/255)*b)`. The crossfade is then
one table read per source and an `add`, with **no clamp at all**, because the two table lookups are constructed to
sum to at most 255:

```
418abf: push ebp
418ac0: mov  esi,[esp+0x8]         ; a
418ac4: mov  ebp,[esp+0xc]         ; b
418ac8: mov  edi,[esp+0x10]        ; dst
418ad3: mov  ebx,[esp+0x14]        ; level
418ad7: shl  ebx,0x8               ; level * 256, i.e. the row of the first table
418ada: sub  edx,ebx               ; (0xff00 - level*256): the row of the second
418adc: mov  ecx,0x6549f8
418ae1: add  ebx,ecx
418ae3: add  edx,ecx
418ae7: mov  ecx,0xfa0000          ; 64,000 pixels, counted in the top half of ecx
418aec: lods al,BYTE PTR ds:[esi]
418aed: mov  cl,BYTE PTR [eax+ebx*1]     ; trunc((a/255)*level)
418af0: mov  al,BYTE PTR [ebp+0x0]
418af3: inc  ebp
418af4: add  cl,BYTE PTR [eax+edx*1]     ; + trunc((b/255)*(255-level))
418af7: mov  BYTE PTR [edi],cl
418af9: inc  edi
418afa: xor  cl,cl
418afc: sub  ecx,0x100
418b02: jne  0x418aec
```

`xor cl,cl` / `sub ecx,0x100` is the loop counter: 64,000 iterations decrement the high half, and cl is cleared so
the next `mov cl` is a clean load. That is one instruction less per pixel than an `and`/`cmp`.

The table itself is a float build: `trunc((a/255)*b)` evaluated with the x87 left in **double precision** (the
runtime's control word is 0x027f, not the 0x037f a fresh process gets), which changes 12 entries by one at the
rounding boundary. The port's `web/js/effects/fade.js` uses exactly that formula, and the table it produces is
65,536/65,536 entries equal to the demo's (`README`, "Exact, the fade table"); order 4's band map needed the same
53-bit rounding, 16 bytes of it.

## 4. Fades: a `sub` with the clamp in the flags: `0x418759`, `0x418781`

Subtract-with-saturation, per pixel, in four instructions:

```
418774: sub  BYTE PTR [edi],bl
418776: jae  0x41877b        ; no borrow -> done
418778: mov  BYTE PTR [edi],0x0
41877b: inc  edi
41877c: dec  ecx
41877d: jne  0x418774
```

`sub` on memory leaves CF = borrow, so the clamp is a conditional store and the loop is 5 instructions for 64,000
pixels. The level is clamped to 0xff first (`cmp ebx,0xff` / `jbe` / `mov ebx,0xff`), and the sibling at 0x418781 is
the saturating add (`add`/`jae`/`mov 0xff`). Both are ported as `subtractFade`/`addFade` in
`web/js/scenes/order07.js`; the fade is used by order 7's phase C bodies, order 8's end-b/end-c and the picture
fades, and is exact on every frame that uses it.

## 5. A 3D rotation matrix in x87 stack order: `0x403061`

The ending's generator builds its rotation matrix in `0x47bcf0..0x47bd2c` from three angles with `fsin`/`fcos`,
keeping the sines and cosines on the x87 stack and multiplying them in an order that *is* the matrix order:

```
403061: enter 0x50,0x0
403065: fld  QWORD PTR ds:0x47bd48      ; angle a1
40306b: fld  st(0)
40306d: fsin
40306f: fxch st(1)
403071: fcos
403073: fstp QWORD PTR [ebp-0x8]        ; cos a1
403076: fld  QWORD PTR ds:0x47bd38      ; angle a2
40307c: fld  st(0)
40307e: fcos
403080: fxch st(1)
403082: fsin
403084: fstp QWORD PTR [ebp-0x10]       ; cos a2
403087: fld  st(1)
403089: fmul st,st(1)                   ; cos a1 * cos a2
...
4030d3: fstp QWORD PTR ds:0x47bcf0      ; m[0]
4030de: fmul QWORD PTR [ebp-0x20]
4030e1: fstp QWORD PTR ds:0x47bd00      ; m[2]
4030ec: fstp QWORD PTR ds:0x47bd08      ; m[3]
4030ff: fstp QWORD PTR ds:0x47bd10      ; m[4]
40310c: fstp QWORD PTR ds:0x47bd18      ; m[5]
403121: fstp QWORD PTR ds:0x47bd20      ; m[6]
```

Reading the stack traffic gives the operation order: the matrix the routine materialises is
`Rx(-a1) * Rz(-a2) * Ry(-a3)`. Getting that order wrong moves entries in the last bits and the whole grid moves with
it. Recovered symbolically and then checked numerically: the port's matrix matches the demo's on 7/7 direct cases,
every entry within 1e-15 (worst 0.00), and the grid it projects matches for **all 1,066 vertices x {x, y, level}**
(`re/o8gen.py`, `web/tools/test-o8gen.mjs`).

## 6. Truncation as a floating-point mode: `0x40a698`

The projection calls a tiny helper before every `fistp`:

```c
0x40a698(dst, double):            ;; the port's model, truncI32 in web/js/scenes/order03.js
  CW <- CW & 0xf3ff | (0x1f << 10);   // the control word's second byte is 0x1f: RC = 11 (toward zero)
  ...
```

The routine sets the x87 **round-toward-zero** mode and stores the result with `fistp`, so every projected
coordinate is a truncation, not a round-to-nearest. This is what made the ending's grid come out one unit high in
places: the port had `Math.round`-like behaviour (or double division) and the demo truncates. `0x40219a`'s warp map
and order 3's `atan`/`sqrt` table builder use the same helper, and order 2/3/7's truncations follow from it.

## 7. The ending renderer: interpolate with `>>3`: `0x426024`

`0x426024` draws the 26x41 vertex grid as additive, textured segments. Two details are worth the read:

- every pair of grid rows gives **8 scanlines**: the row is copied, then advanced by `(next - current) >> 3` eight
  times, so the interpolation is a shift, not a divide (the port's `drawMesh` in `web/js/scenes/ending08.js`);
- the segments are walked in **9-pixel steps** (`(v[c+1] - v[c]) >> 3` between columns), and each pixel is a
  two-table lookup: `a = tabA[((y>>8)&0xff)<<8 | ((x>>8)&0xff)]`, `b = tabB[(a<<8) | ((level>>8)&0xff)]`, then
  `dst = min(255, dst + b)`.

Both tables are 64 KB and the end-a setup copies them over `[0x8650d0]`/`[0x8650e0]` (`meshA.bin`/`meshB.bin` in
`web/data/order8/`). The renderer is byte-exact on 7/7 dumped frames.

## 8. The mesh engine: a quicksort on byte offsets and its sin table: `0x41b623`, `0x41f11b`, `0x4ac238`

Loops 5-6 (module orders 5-8) draw a flat-shaded 3D model with one shared engine, and three details
are worth reading (session 43):

- the 1000-entry sin table at `0x4ac238` is built with the **literal constant `651.8986`** (not
  `4096/(2*pi)`): `table[i] = trunc(sin(i / 651.8986) * 65536)`, 5120/5120 entries equal to the
  demo's dump;
- the face sort is a hand-written **Hoare quicksort** that indexes the kept face list by **byte
  offsets** (`loB`/`hiB`), recurses on the left partition first, scans without bounds, and takes the
  pivot at `(((loB + hiB) >> 1) & ~3) >> 2`; the sort key is the sum of each face's three rotated
  `z` values (`EDGE_BRANCHES.bc = [[1,2],[0,1],[2,0]]` is the original's edge table);
- the warp that feeds the faces takes its first argument as the last value pushed
  (`640*m0 + m1`), and the face normals use the original's two's-complement signs; loop 6's
  projection adds the **previous** present's `trunc(sin t * 550 * 65536)` (`0x423eda`), which is why
  it is passed one present late.

Readable ports: `web/js/effects/mesh.js` (`buildSinTable`, `buildTimeTable`, `wideWarp` and
`MeshEngine.sort`'s `qsort`) and `web/js/scenes/loop05.js` / `loop06.js`; both loops are 1,578
presents each and 134/134 dumped frames are byte for byte (`web/tools/test-fullrun.mjs`).

## 9. What the ports keep, and what they do not

The readable ports are in `web/js/scenes/` and `web/js/effects/`. They reproduce the original's behaviour including
its bugs, where the bug is visible in the output:

- the additive zooms and the lens read past the ends of their source pages (`0x419a75`'s 256-byte stride), so the
  ports ship those bytes;
- order 4's sine builder (`0x402439`) stores 257 entries after `inc edx`, one more than its table at `0x843927`
  holds; the last lands on the first byte of the rotozoom's column table (`0x843a28`), so in order 7 the texture's
  first texel is drawn 90 pixels off its place (its offset is 6554 instead of 6464);
- the terrain's view angle is a scratch variable of order 5's metaball (`0x865100`, last written at `0x403a5a`);
- the terrain's `edi` clobber by `0x418718`'s `rep movs` is why the terrain is drawn around `0x4abd38`;
- the band's carry (section 2) and the crossfade's 53-bit rounding (section 3) are part of the picture, not
  float noise.

Where the original is not reproduced: the port drives everything from JS arrays and typed buffers rather than
x86 registers, and it uses the demo's *measured* per-present clock (the harness's virtual time), not the real
machine's timing. See the README's "what is exact / what is not".
