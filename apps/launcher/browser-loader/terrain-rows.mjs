export function patchTerrain(source) {
  return source.replace(/private final void (drawThemeBackground|copyMaskRegion|stampShapeWithMask|stampSpriteMask)\([^]*?\n    \}/g,
    (method, name) => {
      if (method.includes('BrowserSpriteRows.') || method.includes('Thread.currentThread()')) return method;
      if (name === 'stampShapeWithMask') {
        return method.replace('IntrusiveDeque.blitMaskedBytes(shape.field_m, var9, var7, 111, var6_int, var11, var8, target.field_m, var10, true);',
          `if (var9 >= 64 && var8 >= 32 && BrowserSpriteRows.stamp(target.field_m, shape.field_m, var7, var6_int, var9, var8, var11, var10)) return;
            $&`);
      }
      if (name === 'stampSpriteMask') {
        if (!method.includes('IntrusiveDeque.blitMaskedBytes(var17, var10, var8, 115, var7_int, var12, var9, target.field_m, var11, param3);')) return method;
        // Convert only the clipped portion, with no full-size scratch array.
        return method.replace('byte[] var17 = new byte[sprite.field_A.length];',
          `if (!var15 && var10 >= 64 && var9 >= 32 && MusicPatchPcmStream.field_p != null &&
                this.arenaTheme >= 0 && this.arenaTheme < MusicPatchPcmStream.field_p.length &&
                MusicPatchPcmStream.field_p[this.arenaTheme] != null &&
                BrowserSpriteRows.stampRgb(target.field_m, sprite.field_A,
                    MusicPatchPcmStream.field_p[this.arenaTheme].browserColourBuckets(),
                    var8, var7_int, var10, var9, var12, var11, param3)) return;
            $&`);
      }
      return patchTerrainRows(method, name);
    });
}

// The closed-world VM checks its time slice on Thread.currentThread().
// Each call processes up to the next checkpoint, or returns zero to use
// the original loop for that row.
function patchTerrainRows(method, name) {
  if (name === 'copyMaskRegion') {
    method = method.replace('int var18 = var12;', 'if ((var17 & 63) == 0) Thread.currentThread();\n              $&');
    if (!method.includes('int var15 = stackIn_15_0;') ||
        !method.includes('var16[3] = shape.field_l[NameValidator.bitAnd(255, (int) shape.field_m[1 + var19])];')) return method;
    return method.replace('int var15 = stackIn_15_0;', `$&
          byte[] browserBuckets = null;
          if (!var25 && x == 0 && y == 0 && shape.field_h >= 256 &&
              shape.field_h == 2 * var10 && shape.field_c == 2 * var11 &&
              mask != null && mask.field_l == shape.field_l && MusicPatchPcmStream.field_p != null &&
              this.arenaTheme >= 0 && this.arenaTheme < MusicPatchPcmStream.field_p.length &&
              MusicPatchPcmStream.field_p[this.arenaTheme] != null) {
            browserBuckets = MusicPatchPcmStream.field_p[this.arenaTheme].browserColourBuckets();
          }`)
      .replace('int var18 = var12;', `if (browserBuckets != null) {
                int rows = BrowserSpriteRows.mask(mask.field_m, shape.field_m, shape.field_l, browserBuckets, var10, var11, var17 >> 1);
                if (rows > 0) {
                  var17 += rows * 2;
                  continue scanLoop1;
                }
              }
              $&`);
  }
  const known = method.includes('int var3 = 18048;') && method.includes('int var2Lifetime1 = 16384;');
  for (const [pass, row, line] of [
    [0, 'var6', 'int var7 = stackIn_49_0;'],
    [1, 'var6', 'int var7Lifetime2 = stackIn_72_0;'],
    [2, 'var7Lifetime1', 'int var8Lifetime1 = 0;'],
  ]) {
    method = method.replace(line, `if ((${row} & 31) == 0) Thread.currentThread();
                $&`);
    if (!known) continue;
    method = method.replace(line, `if (this.terrainSprite != null && MatchingFieldValidator.field_y != null) {
                  int rows = BrowserSpriteRows.theme(this.terrainSprite.field_m, MatchingFieldValidator.field_y.field_m,
                      DropdownList.field_I[this.arenaTheme].field_m, this.arenaWidth, this.arenaHeight, var4, ${pass}, ${row});
                  if (rows > 0) {${pass === 2 ? '' : '\n                    var5 += rows * this.arenaWidth;'}
                    ${row} += rows;
                    continue;
                  }
                }
                $&`);
  }
  return method;
}

// lookupColour(colour, 510) uses only the top three bits per channel
// after its zero test. Select one nonzero representative per bucket and
// let the client's own lookup resolve ties and palette order.
export function patchColourBuckets(source) {
  if (source.includes('browserColourBuckets') || !source.includes('private int[][] field_d;')) return source;
  return source.replace('final int lookupColour(int param0, int param1) {', `final byte[] browserColourBuckets() {
        if (this.field_d == null || this.field_d.length != 512) return null;
        byte[] buckets = new byte[512];
        for (int i = 0; i < 512; i++) {
          if (this.field_d[i] == null || this.field_d[i].length == 0) return null;
          int colour = ((i & 448) << 15) | ((i & 56) << 10) | ((i & 7) << 5) | 1;
          buckets[i] = (byte)this.lookupColour(colour, 510);
        }
        return buckets;
    }

    $&`);
}

export function overlaps(a, b) {
  return a.buffer === b.buffer && a.byteOffset < b.byteOffset + b.byteLength && b.byteOffset < a.byteOffset + a.byteLength;
}

// Match the three drawThemeBackground passes in order. A border can paint
// into neighbouring rows, so read edges from the original mask throughout.
function theme(dst, mask, tile, width, height, offset, pass, row) {
  if (!(dst instanceof Int8Array) || !(mask instanceof Int8Array) || !(tile instanceof Int8Array) ||
      width <= 0 || row < 0 || row >= height || dst.length !== width * height || mask.length !== dst.length ||
      tile.length < 18048 || overlaps(dst, mask) || overlaps(dst, tile)) return 0;
  const end = Math.min(row + 32, height);
  const last = width * end;
  function border(i, start, stop) {
    for (let j = start; j < stop; j += 128, i += width) {
      if (i >= 0 && i < dst.length && tile[j] && (dst[i] === 0 || dst[i] === -5)) dst[i] = tile[j];
    }
  }
  if (pass === 0) {
    for (let i = width * row; i < last; i++) {
      if (mask[i] !== -5) continue;
      const u = (i % width) & 127;
      if (i >= width && mask[i - width] !== -5) border(i - (5 + offset) * width, 16384 + u, 18048);
      if (i + width < mask.length && mask[i + width] !== -5) border(i - width, 18048 + u, tile.length);
    }
  } else if (pass === 1) {
    // The original checks linear neighbours, including across row ends.
    for (let i = width * row; i < last; i++) {
      if (mask[i] === -5 && (mask[i - 1] === 0 || mask[i + 1] === 0) && (dst[i] === 0 || dst[i] === -5)) {
        const colour = tile[17920 + ((i % width) & 127)];
        if (colour) dst[i] = colour;
      }
    }
  } else if (pass === 2) {
    for (let y = row; y < end; y++) {
      let u = (y & 127) << 7;
      for (let i = y * width, stop = i + width; i < stop; i++, u++) {
        if (dst[i] === -5) dst[i] = tile[u & 16383];
      }
    }
  } else return 0;
  return end - row;
}

function mask(dst, src, palette, buckets, width, height, row) {
  if (!(dst instanceof Int8Array) || !(src instanceof Int8Array) || !(palette instanceof Int32Array) ||
      !(buckets instanceof Int8Array) || width <= 0 || row < 0 || row >= height ||
      dst.length !== width * height || src.length !== dst.length * 4 || palette.length < 256 ||
      buckets.length !== 512 || overlaps(dst, src) || overlaps(dst, palette) || overlaps(dst, buckets)) return 0;
  const end = Math.min(row + 32, height);
  for (let y = row; y < end; y++) {
    let p = y * width * 4;
    for (let i = y * width, stop = i + width; i < stop; i++, p += 2) {
      const background = palette[dst[i] & 255];
      const a = palette[src[p] & 255] || background;
      const b = palette[src[p + 1] & 255] || background;
      const c = palette[src[p + width * 2] & 255] || background;
      // copyMaskRegion samples the top right twice, including on slopes.
      const r = ((a >> 16) + 2 * (b >> 16) + (c >> 16)) >> 2;
      const g = ((a & 0xff00) + 2 * (b & 0xff00) + (c & 0xff00)) >> 10;
      const blue = ((a & 255) + 2 * (b & 255) + (c & 255)) >> 2;
      dst[i] = (r | g | blue) === 0 ? 0 : buckets[((r & 224) << 1) | ((g & 224) >> 2) | (blue >> 5)];
    }
  }
  return end - row;
}

export const terrainMethods = {
  'theme([B[B[BIIIII)I': (_jvm, _self, args) => theme(...args),
  'mask([B[B[I[BIII)I': (_jvm, _self, args) => mask(...args),
};
