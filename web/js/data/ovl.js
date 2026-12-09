// Overlay archive of ad2.dat: the range-coded block decoder at VA 0x401762.
//
// ad2.dat ends with its own directory:
//   [0, 171660)             the PMODE/W DOS build of the demo (not used by the Win32 port)
//   [171660, 774853)        the packed blocks, contiguous
//   [774853, 775141)        36 x {u32le offset, u32le size}, offsets relative to 171660
//   [775141, 775149)        footer {u32le 603489, u32le 296}
// The demo reads the footer, walks the table, and calls 0x401762 once per block with the
// block in memory and the destination buffer in EDX.  Each block starts with a u32le
// *unpacked* length (00 00 02 00 -> 131072 for block 0).
//
// The coder is a classic range coder (low/high/value at VA 0x415fa0/0x415fa4/0x415fa8)
// driving an LZ77 token loop with an adaptive 314-symbol model (256 literals + match
// lengths 3..60) and a static 4096-entry distance model.
//
// Everything below is transcribed from the original's instructions, not from a description
// of the format; the addresses in the comments are the ones to check against.

const NCHAR = 314;                  // 0x40136a StartModel: bytes 0..255, then lengths 3..60
const NWIN = 4096;                  // 12-bit ring buffer, `and $0xfff`
const MAX_CUM = 0x7fff;             // rescale threshold, 0x4013f9
const FILL_END = 0xfc4;             // 0x4017ea writes 0x20 at ring +1 .. +0xfc4 (`inc; store; cmp; jl`)
const START_POS = 0xfc4;            // 0x4017f9: `mov $0xfc4,%edx`
const CONTEXT = 16;                 // the original's bit reader runs past a block's end

// The demo's own call order (re/probe.py blocks -> sequence.json): 38 calls for 36 blocks.
// Entry 18 is decoded twice in a row and entry 17 once more at the very end, presumably to
// re-create buffers it overwrote.
export const DEMO_CALL_ORDER = [
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17,
  18, 18,
  19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35,
  17,
];

// ---------------------------------------------------------------------------------------
// bit reader, 0x401329: MSB-first from the block, byte position in 0x87645c, the current
// byte in 0x876454 and the mask (starts 0x80, halved after every bit) in 0x415f9c.

class BitReader {
  constructor(src) {
    this.src = src;
    this.pos = 4;                   // the 4-byte header is not part of the bit stream
    this.byte = 0;
    this.mask = 0;
  }

  bit() {
    if (this.mask === 0) {
      this.byte = this.pos < this.src.length ? this.src[this.pos] : 0;   // the original reads flat memory
      this.pos++;
      this.mask = 0x80;
    }
    const b = (this.byte & this.mask) ? 1 : 0;
    this.mask >>= 1;
    return b;
  }
}

// ---------------------------------------------------------------------------------------
// adaptive symbol model: F = frequency (0x869170), C = cumulative (0x86965c), Z = symbol
// link (0x869b48).  C[0] is the total, C[j] the cumulative frequency below symbol j.

class SymbolModel {
  constructor() {
    this.F = new Int32Array(NCHAR + 2);
    this.C = new Int32Array(NCHAR + 2);
    this.Z = new Int32Array(NCHAR + 2);
    // 0x40136a: freq 1 for every symbol, cum[j] = 314 - j, and the link list Z[j] = j - 1
    for (let j = 1; j <= NCHAR; j++) {
      this.F[j] = 1;
      this.C[j] = NCHAR - j;
      this.Z[j] = j - 1;
    }
    this.C[0] = NCHAR;
  }

  // 0x4013f2: add one to symbol i, keep the arrays sorted by frequency by swapping the
  // symbols inside an equal-frequency run, halving the counters when the total would pass
  // 0x7fff.
  update(i) {
    const { F, C, Z } = this;
    if (C[0] >= MAX_CUM) {
      let total = 0;
      for (let j = NCHAR; j >= 1; j--) {
        const f = (F[j] + 1) >> 1;
        C[j] = total;
        total += f;
        F[j] = f;
      }
      C[0] = total;
    }
    let j = i;
    while (j > 1 && F[j] === F[j - 1]) j--;
    if (j >= i) {                              // the run starts at i: only bump the counters
      F[j]++;
      for (let k = j - 1; k >= 0; k--) C[k]++;
      return;
    }
    const a = Z[i];                            // 0x40146c: swap the two symbols in the order
    Z[i] = Z[j];
    Z[j] = a;
    F[j]++;
    for (let k = j - 1; k >= 0; k--) C[k]++;
  }
}

// ---------------------------------------------------------------------------------------
// static distance model, built by the tail of 0x40136a: A[j] = 10000/(200+j) tapered, with
// A[0] as the total (28568).  The search at 0x4014cb returns the index into A.

function makeDistanceModel() {
  const A = new Int32Array(NWIN + 2);
  let total = 0;
  for (let j = 1; j <= NWIN; j++) total += Math.floor(10000 / (200 + j));
  A[0] = total;
  for (let j = 1; j <= NWIN; j++) A[j] = A[j - 1] - Math.floor(10000 / (200 + j));
  return A;
}

const DIST = makeDistanceModel();

// ---------------------------------------------------------------------------------------
// one call to 0x401762: EAX = block (header included), returns the unpacked bytes.

export class BlockDecoder {
  constructor(src, ring) {
    this.src = src;                  // Uint8Array starting at the block header
    this.bits = new BitReader(src);
    this.low = 0;                    // 0x415fa0
    this.high = 0x20000;             // 0x415fa4
    this.value = 0;                  // 0x415fa8
    this.model = new SymbolModel();
    this.ring = ring;                // the 12-bit window, shared by the demo's calls
  }

  // 0x4015xx normalization: shift the interval until it straddles 0x10000, pulling one
  // bit in each time.
  normalize() {
    const bits = this.bits;
    for (;;) {
      if (this.low >= 0x10000) {
        this.value -= 0x10000;
        this.low -= 0x10000;
        this.high -= 0x10000;
      } else if (this.low >= 0x8000 && this.high <= 0x18000) {
        this.value -= 0x8000;
        this.low -= 0x8000;
        this.high -= 0x8000;
      } else if (this.high > 0x10000) {
        return;
      }
      this.low *= 2;
      this.high *= 2;
      this.value = this.value * 2 + bits.bit();
    }
  }

  // the shared interval update: `(value-low+1)*total-1` divided by `high-low`, searched
  // against a cumulative array (0x401528 for symbols, 0x4014cb for distances - the same
  // code with a different table and a different limit).
  interval(cum, limit) {
    let range = (((this.value - this.low + 1) * cum[0]) >>> 0);   // 32-bit `imul`, unsigned
    range = (range - 1) >>> 0;
    const span = this.high - this.low;
    const scaled = span ? Math.floor(range / span) : 0;
    let lo = 1;
    let hi = limit;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (scaled < cum[mid]) lo = mid + 1;
      else hi = mid;
    }
    const width = this.high - this.low;
    this.high = this.low + Math.floor((cum[lo - 1] * width) / cum[0]);
    this.low = this.low + Math.floor((cum[lo] * width) / cum[0]);
    this.normalize();
    return lo;
  }

  // 0x401528: returns the *symbol*, which is Z[i] from before the update (0x40163a loads
  // it into ECX, the update restores the caller's ECX, the epilogue at 0x4014c4 returns it).
  decodeSymbol() {
    const m = this.model;
    const i = this.interval(m.C, NCHAR);
    const sym = m.Z[i];
    m.update(i);
    return sym;
  }

  // 0x40164b: returns the distance code (the search index minus one).
  decodeDistance() {
    return this.interval(DIST, NWIN) - 1;
  }

  run() {
    const src = this.src;
    const size = src[0] | (src[1] << 8) | (src[2] << 16) | (src[3] << 24);
    for (let i = 0; i < 17; i++) this.value = this.value * 2 + this.bits.bit();   // 0x401501

    const ring = this.ring;
    for (let i = 1; i <= FILL_END; i++) ring[i] = 0x20;

    const out = new Uint8Array(size);
    let pos = START_POS;             // EDX: ring write position
    let n = 0;                       // ECX: bytes produced
    while (n < size) {
      const sym = this.decodeSymbol();
      if (sym < 0x100) {             // 0x401821: literal
        pos++;
        out[n++] = sym;
        ring[pos] = sym;
        pos &= 0xfff;
        continue;
      }
      // 0x40184e: match, length sym - 0xfd, source ring[pos - distance - 1] walking forward
      const distance = this.decodeDistance();
      const len = sym - 0xfd;
      let read = (pos - distance - 1) & 0xfff;
      for (let k = 0; k < len; k++) {
        const b = ring[1 + (read & 0xfff)];
        pos++;
        read++;
        if (n < size) out[n] = b;     // the original's copy loop has no output bound
        n++;
        ring[pos] = b;
        pos &= 0xfff;
      }
    }
    return out;
  }
}

// ---------------------------------------------------------------------------------------
// the archive itself

export class OvlArchive {
  constructor(bytes) {
    this.bytes = bytes;
    const n = bytes.length;
    const u32 = (at) => (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
    const dataBytes = u32(n - 8);
    this.base = n - dataBytes;        // start of the block area
    const dirBytes = u32(n - 4);
    const count = (dirBytes - 8) / 8;
    if (!(count > 0 && Number.isInteger(count))) throw new Error('ad2.dat: bad footer');
    this.entries = [];
    const table = n - 8 - 8 * count;
    for (let k = 0; k < count; k++) {
      this.entries.push({ offset: u32(table + 8 * k), size: u32(table + 8 * k + 4) });
    }
    this.ring = new Uint8Array(0x1001);   // 0x87b0db: 12-bit window + the wrap byte
  }

  // the block as the demo hands it to 0x401762, plus the 16 bytes the bit reader may run past
  source(k) {
    const e = this.entries[k];
    const at = this.base + e.offset;
    return this.bytes.subarray(at, at + e.size + CONTEXT);
  }

  // one call: returns the unpacked block.  Calls share the ring, like the original's.
  decode(k) {
    return new BlockDecoder(this.source(k), this.ring).run();
  }

  // replay the demo's own 38 calls; returns one array per call, in DEMO_CALL_ORDER
  decodeAll(order = DEMO_CALL_ORDER) {
    return order.map((k) => this.decode(k));
  }
}
