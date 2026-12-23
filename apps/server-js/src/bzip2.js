"use strict";
// Dependency-free BZIP2 decompressor.
//
// Node's zlib covers gzip/deflate but not bzip2, and this port must have zero
// npm dependencies -- so cache.py's `import bz2` is served by this module.
// It implements the full bzip2 container: multi-member streams, multiple
// blocks per member, up to 6 Huffman tables with MTF-selected groups, RUNA/RUNB
// run symbols, inverse BWT and the final RLE1 pass. Every block is verified
// against its stored CRC32, same as libbz2.
//
// Deliberate gap: blocks with the "randomised" flag set are rejected. No
// released bzip2 compressor ever emits that flag (it was disabled before
// 0.9.0), Python's bz2 cannot produce one for golden vectors, and the 512-entry
// randomisation table is not derivable from anything shipped locally. If a
// cache ever contains such a block this throws a clear error rather than
// returning garbage.

const {BitReader, readBzip2Blocks, crc32_bzip2} = require("../../launcher/browser-loader/bzip2-blocks.mjs");

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    table[n] = c | 0;
  }
  return table;
})();

/** Standard reflected IEEE CRC32 -- the zlib.crc32 flavour used by js5.py. */
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = (c >>> 8) ^ CRC_TABLE[(c ^ buf[i]) & 0xff];
  return (c ^ -1) >>> 0;
}

/** Decompress a complete .bz2 member stream (possibly several concatenated). */
function bzip2_decompress(input) {
  if (!(input instanceof Buffer)) input = Buffer.from(input);
  const br = new BitReader(input);
  const members = [];
  let sawMember = false;
  for (;;) {
    // Member header "BZh" + level digit, byte aligned at member start.
    if (br.bitsLeft < 32) break; // under 4 bytes left: no room for another member
    const BZH = charCode("B") * 0x10000 + charCode("Z") * 0x100 + charCode("h");
    if (br.peekBits(24) !== BZH) {
      if (!sawMember) throw new Error("bzip2: bad magic");
      break; // trailing non-member bytes: stop like GzipFile would
    }
    sawMember = true;
    br.readBits(24);
    const level = br.readBits(8); // ASCII digit consumed as raw byte value
    const digit = String.fromCharCode(level);
    if (!/^[1-9]$/.test(digit)) throw new Error("bzip2: bad level " + JSON.stringify(digit));
    const blockSize100k = Number(digit);

    const blockMax = blockSize100k * 100000;

    readBzip2Blocks(br, blockMax, block => members.push(block));

    br.alignToByte();
    // Multi-member streams: libbz2 leaves a variable amount of slack after
    // the terminator (it pads the final Huffman bits, not to a member
    // boundary), so -- exactly like CPython's _bz2 module -- rescan forward
    // for the next byte-aligned "BZh" header instead of assuming one sits at
    // the current position.
    const next = input.indexOf("BZh", br.bitPos >>> 3);
    if (next < 0 || next * 8 + 32 > input.length * 8) {
      if (!sawMember) throw new Error("bzip2: bad magic");
      break;
    }
    br.bitPos = next * 8;
  }
  // A member with zero blocks (bz2.compress(b"")) legitimately yields b"",
  // matching Python's bz2.decompress; only absent members are an error.
  return Buffer.concat(members);
}

function charCode(c) {
  return c.charCodeAt(0);
}

/** cache.py / js5.py pattern: bz2.decompress(b"BZh1" + body). */
function bzip2_decompress_bzh1(body) {
  return bzip2_decompress(Buffer.concat([Buffer.from("BZh1", "ascii"), body]));
}

module.exports = { bzip2_decompress, bzip2_decompress_bzh1, crc32, crc32_bzip2 };
