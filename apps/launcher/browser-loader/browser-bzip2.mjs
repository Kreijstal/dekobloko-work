import {BitReader, readBzip2Blocks} from './bzip2-blocks.mjs';

// JS5 strips the BZh1 header. The cache group may also carry a two-byte
// version suffix, so expose only the compressed region to the bit reader.
export function patchBrowserBzip2(source) {
  const declaration = 'final static int decompress(byte[] param0, int param1, byte[] param2, int param3, int param4) {';
  if (!source.includes(declaration) || source.includes('BrowserBzip2')) return source;
  return source.replace(declaration, declaration + `
        if (BrowserBzip2.unpack(param0, param1, param2, param3, param4)) return param1;`) + `
final class BrowserBzip2 {
    static native boolean unpack(byte[] dst, int length, byte[] src, int size, int offset);
}
`;
}

function unpack(_jvm, _self, [dst, length, src, size, offset]) {
  if (!(dst instanceof Int8Array) || length !== dst.length || !(src instanceof Int8Array) ||
      offset < 0 || size < 10 || offset + size > src.length) return false;
  try {
    const br = new BitReader(new Uint8Array(src.buffer, src.byteOffset + offset, size));
    const blocks = [];
    let total = 0;
    readBzip2Blocks(br, 100000, block => {
      blocks.push(block);
      total += block.length;
    }, length);
    // Keep the Java fallback's inputs intact until every block passes CRC.
    if (total !== length || br.bitsLeft < 32) return false;
    let pos = 0;
    for (const block of blocks) {
      dst.set(block, pos);
      pos += block.length;
    }
    return true;
  } catch {
    return false;
  }
}

export function installBrowserBzip2(jvm) {
  jvm.jre.BrowserBzip2 = {methods: {'unpack([BI[BII)Z': unpack}};
}
