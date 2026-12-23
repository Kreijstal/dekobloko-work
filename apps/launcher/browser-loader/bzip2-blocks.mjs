// Shared by the Node cache reader and the browser JS5 client. The callers
// handle member headers and pass the block size from their own container.
const BLOCK_MAGIC = [0x31, 0x41, 0x59, 0x26, 0x53, 0x59]; // pi
const EOS_MAGIC = [0x17, 0x72, 0x45, 0x38, 0x50, 0x90]; // sqrt(pi)

// bzip2 block CRCs use the NON-reflected MSB-first CRC-32 (same polynomial
// 0x04C11DB7, but refin=false/refout=false). It is NOT numerically equal to
// zlib.crc32 -- e.g. check("123456789") = 0xfc891918 here vs 0xcbf43926 for
// zlib -- so the two flavours must never be mixed up.
const BZIP2_CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n << 24;
    for (let k = 0; k < 8; k++) {
      c = c & 0x80000000 ? ((c << 1) ^ 0x04c11db7) | 0 : (c << 1) | 0;
    }
    table[n] = c | 0;
  }
  return table;
})();

/** CRC-32/BZIP2: poly 0x04C11DB7, init 0xFFFFFFFF, no reflection,
 * final xor 0xFFFFFFFF. Used for per-block integrity checks. */
export function crc32_bzip2(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) {
    c = ((c << 8) ^ BZIP2_CRC_TABLE[((c >>> 24) ^ buf[i]) & 0xff]) | 0;
  }
  return (~c) >>> 0;
}

export class BitReader {
  constructor(buf) {
    this.buf = buf;
    this.bitPos = 0; // absolute bit position
  }
  get bitsLeft() {
    return this.buf.length * 8 - this.bitPos;
  }
  readBits(n) {
    if (this.bitsLeft < n) throw new Error("bzip2: truncated stream");
    let v = 0;
    for (let i = 0; i < n; i++) {
      const byte = this.buf[this.bitPos >> 3];
      v = v * 2 + ((byte >> (7 - (this.bitPos & 7))) & 1);
      this.bitPos++;
    }
    return v;
  }
  peekBits(n) {
    const save = this.bitPos;
    try {
      return this.readBits(n);
    } finally {
      this.bitPos = save;
    }
  }
  alignToByte() {
    this.bitPos = (this.bitPos + 7) & ~7;
  }
}

function makeHuffmanTable(lengths, alphaSize) {
  let minLen = 32;
  let maxLen = 0;
  for (let i = 0; i < alphaSize; i++) {
    if (lengths[i] > maxLen) maxLen = lengths[i];
    if (lengths[i] < minLen) minLen = lengths[i];
  }
  const perm = new Int32Array(alphaSize);
  let pp = 0;
  for (let l = minLen; l <= maxLen; l++) {
    for (let j = 0; j < alphaSize; j++) if (lengths[j] === l) perm[pp++] = j;
  }
  // base[c] counts codes of length < c before offset adjustment (as in bzlib).
  const base = new Int32Array(25);
  for (let i = 0; i < alphaSize; i++) base[lengths[i] + 1]++;
  for (let i = 1; i < 25; i++) base[i] += base[i - 1];
  const limit = new Int32Array(25);
  let vec = 0;
  for (let l = minLen; l <= maxLen; l++) {
    vec += base[l + 1] - base[l];
    limit[l] = vec - 1;
    vec *= 2;
  }
  for (let l = minLen + 1; l <= maxLen; l++) {
    // base[l] still holds its original cumulative count (#codes shorter than
    // l) at this point -- slots are overwritten in ascending order. The decode
    // offset is first_code(l) minus that count, so perm[zvec - base[l]]
    // addresses symbols in (length, symbol-index) order.
    base[l] = (limit[l - 1] + 1) * 2 - base[l];
  }
  return { minLen, maxLen, limit, base, perm };
}

function decodeSymbol(br, table) {
  let zn = table.minLen;
  let zvec = br.readBits(zn);
  while (zn <= 20 && zvec > table.limit[zn]) {
    zn++;
    zvec = zvec * 2 + br.readBits(1);
  }
  if (zn > 20 || zvec - table.base[zn] < 0 || zvec - table.base[zn] >= table.perm.length) {
    throw new Error("bzip2: corrupt Huffman stream");
  }
  return table.perm[zvec - table.base[zn]];
}

function readMagic(br) {
  const out = new Array(6);
  for (let i = 0; i < 6; i++) out[i] = br.readBits(8);
  return out;
}

function isMagic(got, want) {
  for (let i = 0; i < 6; i++) if (got[i] !== want[i]) return false;
  return true;
}

export function readBzip2Blocks(br, blockMax, accept, limit = Infinity) {
  for (;;) {
    const magic = readMagic(br);
    if (isMagic(magic, EOS_MAGIC)) return;
    if (!isMagic(magic, BLOCK_MAGIC)) throw new Error("bzip2: bad block magic");
    const plain = decodeBlock(br, blockMax, limit);
    accept(plain);
    limit -= plain.length;
  }
}

function decodeBlock(br, blockMax, limit) {
  const storedCrc = br.readBits(32) >>> 0;
  const randomized = br.readBits(1);
  if (randomized) throw new Error("bzip2: randomized blocks not supported (never produced in practice)");
  const origPtr = br.readBits(24);

  // Symbol map: 16 granularity flags, then a 16-bit bitmap per used group.
  const seqToUnseq = [];
  const usedGroups = br.readBits(16);
  for (let g = 0; g < 16; g++) {
    if (!((usedGroups >> (15 - g)) & 1)) continue;
    const bitmap = br.readBits(16);
    for (let b = 0; b < 16; b++) {
      if ((bitmap >> (15 - b)) & 1) seqToUnseq.push(g * 16 + b);
    }
  }
  const nInUse = seqToUnseq.length;
  if (nInUse === 0) throw new Error("bzip2: empty symbol map");
  const alphaSize = nInUse + 2;
  const EOB = alphaSize - 1;

  // Huffman table count and MTF-coded selector list. Both are stored as
  // direct values (bzlib validates 2..6 and >= 1; there is no +/-1 bias).
  const nGroups = br.readBits(3);
  const nSelectors = br.readBits(15);
  if (nGroups < 2 || nGroups > 6) throw new Error("bzip2: bad group count " + nGroups);
  if (nSelectors < 1) throw new Error("bzip2: bad selector count");
  const selectorMtf = new Int32Array(nSelectors);
  for (let j = 0; j < nSelectors; j++) {
    let k = 0;
    while (br.readBits(1)) {
      k++;
      if (k >= nGroups) throw new Error("bzip2: selector out of range");
    }
    selectorMtf[j] = k;
  }
  const pos = new Int32Array(nGroups);
  for (let i = 0; i < nGroups; i++) pos[i] = i;
  const selectors = new Int32Array(nSelectors);
  for (let j = 0; j < nSelectors; j++) {
    const v = selectorMtf[j];
    const tmp = pos[v];
    for (let k = v; k > 0; k--) pos[k] = pos[k - 1];
    pos[0] = tmp;
    selectors[j] = tmp;
  }

  // The Huffman tables themselves.
  const tables = [];
  for (let t = 0; t < nGroups; t++) {
    const lengths = new Int32Array(alphaSize);
    let curr = br.readBits(5);
    for (let s = 0; s < alphaSize; s++) {
      for (;;) {
        if (curr < 1 || curr > 20) throw new Error("bzip2: bad code length");
        if (!br.readBits(1)) break;
        curr += br.readBits(1) ? -1 : 1;
      }
      lengths[s] = curr;
    }
    tables.push(makeHuffmanTable(lengths, alphaSize));
  }

  // MTF/RLE2 symbol decoding into the BWT string.
  const bwt = new Uint8Array(blockMax);
  let nblock = 0;
  const unzftab = new Int32Array(256);
  const mtf = Uint8Array.from(seqToUnseq); // move-to-front buffer, nInUse entries
  let groupPos = 0;
  let gSel = -1;
  let table = null;
  let runLen = 0;
  let runBit = 0;
  const nextSym = () => {
    if (groupPos === 0) {
      gSel++;
      if (gSel >= nSelectors) throw new Error("bzip2: ran out of selectors");
      table = tables[selectors[gSel]];
      groupPos = 50;
    }
    groupPos--;
    return decodeSymbol(br, table);
  };
  const emit = (byte, count) => {
    for (let i = 0; i < count; i++) {
      if (nblock >= blockMax) throw new Error("bzip2: block overflow");
      bwt[nblock++] = byte;
      unzftab[byte]++;
    }
  };
  for (;;) {
    const sym = nextSym();
    if (sym === 0 || sym === 1) {
      // RUNA / RUNB accumulate a run length of the current front byte.
      runLen += (sym + 1) << runBit;
      runBit++;
      continue;
    }
    if (runLen > 0) {
      emit(mtf[0], runLen);
      runLen = 0;
      runBit = 0;
    }
    if (sym === EOB) break;
    const nn = sym - 1;
    if (nn >= nInUse || nn < 1) throw new Error("bzip2: bad MTF index");
    const ch = mtf[nn];
    for (let i = nn; i > 0; i--) mtf[i] = mtf[i - 1];
    mtf[0] = ch;
    emit(ch, 1);
  }
  if (runLen > 0) emit(mtf[0], runLen); // defensive; encoder never ends on a run

  if (origPtr >= nblock) throw new Error("bzip2: origPtr out of range");

  // Inverse BWT via LF mapping.
  const cftab = new Int32Array(257);
  for (let i = 0; i < nblock; i++) cftab[bwt[i] + 1]++;
  for (let i = 1; i <= 256; i++) cftab[i] += cftab[i - 1];
  const tt = new Int32Array(nblock);
  for (let i = 0; i < nblock; i++) tt[cftab[bwt[i]]++] = i;
  const decoded = new Uint8Array(nblock);
  let p = tt[origPtr];
  for (let i = 0; i < nblock; i++) {
    decoded[i] = bwt[p];
    p = tt[p];
  }

  // Final RLE1 pass: four equal bytes are followed by a repeat-count byte.
  // Size the result before expansion, avoiding a subarray per literal.
  let length = 0;
  let run = 0;
  for (let i = 0; i < nblock; i++) {
    run = decoded[i] === decoded[i - 1] ? run + 1 : 1;
    length++;
    if (run === 4) {
      if (++i === nblock) throw new Error("bzip2: truncated RLE run");
      length += decoded[i];
      run = 0;
    }
  }
  if (length > limit) throw new Error("bzip2: output overflow");
  const plain = new Uint8Array(length);
  let cursor = 0;
  run = 0;
  for (let i = 0; i < nblock; i++) {
    const value = decoded[i];
    plain[cursor++] = value;
    run = value === decoded[i - 1] ? run + 1 : 1;
    if (run === 4) {
      const extra = decoded[++i];
      plain.fill(value, cursor, cursor + extra);
      cursor += extra;
      run = 0;
    }
  }
  const got = crc32_bzip2(plain);
  if (got !== storedCrc) {
    throw new Error(
      "bzip2: block CRC mismatch (stored 0x" +
        storedCrc.toString(16).padStart(8, "0") +
        " computed 0x" +
        got.toString(16).padStart(8, "0") +
        ")"
    );
  }
  return plain;
}
