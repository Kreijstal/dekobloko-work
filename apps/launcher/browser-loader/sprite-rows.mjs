import {overlaps, terrainMethods} from './terrain-rows.mjs';

// Compiled from tools/browser-raster/sprite-rows.wat with
// wat2wasm tools/browser-raster/sprite-rows.wat -o - | base64 -w0
const binary = 'AGFzbQEAAAABFAJgBn9/f39/fwBgB39/f39/f38AAg8BA2p2bQZtZW1vcnkCAAEDBAMAAQAHFwMDc2t5AAAHaW5kZXhlZAABA3JnYgACCocEA6gBAgN/AXsgAiAEaiEIA0AgASADQQF2QYAUbGohBiACIQcDQCAHQQFxRSAIIAdrQQRPcQRAIAYgB0EBdGr9XQMAIQkgACAJIAn9DQABAgMAAQIDBAUGBwQFBgf9CwQAIABBEGohACAHQQRqIQcFIAAgBiAHQQF2QQJ0aigCADYCACAAQQRqIQAgB0EBaiEHCyAHIAhJDQALIANBAWohAyAFQQFrIgUNAAsLvQEBAn8DQCABIANqIQcDQCAHIAFrQRBPBEAgAf0ABAD9U0UEQCABQRBqIQEgAEHAAGohAAUDQCABLQAAIggEQCAAIAIgCEECdGooAgA2AgALIAFBAWohASAAQQRqIQAgAUEPcQ0ACwsMAQsLIAEgB0cEQANAIAEtAAAiCARAIAAgAiAIQQJ0aigCADYCAAsgAUEBaiEBIABBBGohACABIAdHDQALCyABIAZqIQEgACAFaiEAIARBAWsiBA0ACwubAQMBfwF7AX8DQCABIAJBAnRqIQYDQCAGIAFrQRBPBEAgAf0ABAAhByAAIAD9AAQAIAcgB0EA/RH9N/1S/QsEACABQRBqIQEgAEEQaiEADAELCyABIAZHBEADQCABKAIAIggEQCAAIAg2AgALIAFBBGohASAAQQRqIQAgASAGRw0ACwsgASAFaiEBIAAgBGohACADQQFrIgMNAAsL';

// The clipped Java loops remain the fallback. Avoid crossing into the host
// for icons and small sprites, where setup costs more than the copy.
export function patchSpriteRows(source, file) {
  if (source.includes('BrowserSpriteRows')) return source;
  if (file === 'Sprite.java') {
    const start = 'private final static void copyNonzeroPixels(int[] param0, int[] param1, int param2, int param3, int param4, int param5, int param6, int param7, int param8) {';
    if (!source.includes(start)) return source;
    return source.replace(start, `$&
        if (param5 >= 64 && param6 >= 32 &&
            BrowserSpriteRows.rgb(param0, param1, param3, param4, param5, param6, param7, param8)) return;`) + `
final class BrowserSpriteRows {
    static native boolean stamp(byte[] dst, byte[] src, int from, int to, int width, int height, int srcSkip, int dstSkip);
    static native boolean stampRgb(byte[] dst, int[] src, byte[] buckets, int from, int to, int width, int height, int srcSkip, int dstSkip, boolean overwrite);
    static native int theme(byte[] dst, byte[] mask, byte[] tile, int width, int height, int offset, int pass, int row);
    static native int mask(byte[] dst, byte[] src, int[] palette, byte[] buckets, int width, int height, int row);
    static native boolean sky(int[] dst, int[] src, int x, int y, int width, int height);
    static native boolean rgb(int[] dst, int[] src, int from, int to, int width, int height, int dstSkip, int srcSkip);
    static native boolean indexed(int[] dst, byte[] src, int[] palette, int from, int to, int width, int height, int dstSkip, int srcSkip);
}
`;
  }
  if (file === 'IndexedSprite.java') {
    const start = 'private final static void copyNonzeroPaletteRows(int[] param0, byte[] param1, int[] param2, int param3, int param4, int param5, int param6, int param7, int param8, int param9) {';
    return source.replace(start, `$&
        if (param6 >= 64 && param7 >= 32 &&
            BrowserSpriteRows.indexed(param0, param1, param2, param4, param5, param6, param7, param8, param9)) return;`);
  }
  return source;
}

// No instruction can cross an array boundary. Require forward, disjoint
// rows and leave aliased arrays, short palettes and malformed clips to Java
// so its read/write order and exceptions are unchanged.
function fits(array, start, width, height, skip) {
  return start >= 0 && skip >= 0 && start + width + (height - 1) * (width + skip) <= array.length;
}

function stamp(dst, src, buckets, from, to, w, h, srcSkip, dstSkip, overwrite) {
  const rgb = src instanceof Int32Array;
  if (!(dst instanceof Int8Array) || (!rgb && !(src instanceof Int8Array)) ||
      (rgb && (!(buckets instanceof Int8Array) || buckets.length !== 512 || overlaps(dst, buckets))) ||
      w <= 0 || h <= 0 || !fits(src, from, w, h, srcSkip) || !fits(dst, to, w, h, dstSkip) || overlaps(dst, src)) return false;
  for (let y = 0; y < h; y++, from += srcSkip, to += dstSkip) {
    for (let end = from + w; from < end; from++, to++) {
      const pixel = src[from];
      if (!pixel || (!overwrite && dst[to])) continue;
      const colour = rgb ? buckets[((pixel >> 15) & 448) | ((pixel >> 10) & 56) | ((pixel >> 5) & 7)] : pixel;
      if (colour) dst[to] = colour;
    }
  }
  return true;
}

export function installSpriteRows(jvm) {
  const memory = jvm.closedRuntime?.heap?.memory;
  let ops;
  if (memory) {
    try {
      const bytes = Uint8Array.from(atob(binary), ch => ch.charCodeAt(0));
      ops = new WebAssembly.Instance(new WebAssembly.Module(bytes), {jvm: {memory}}).exports;
    } catch {
      // SIMD or synchronous module compilation unavailable.
    }
  }

  function copy(dst, src, palette, from, to, w, h, dstSkip, srcSkip) {
    if (!ops || w <= 0 || h <= 0 || !(dst instanceof Int32Array) ||
        !(src instanceof (palette === null ? Int32Array : Int8Array)) ||
        dst.buffer !== memory.buffer || src.buffer !== memory.buffer ||
        !fits(src, from, w, h, srcSkip) || !fits(dst, to, w, h, dstSkip) || overlaps(dst, src)) return false;
    const target = dst.byteOffset + to * 4;
    if (palette === null) {
      ops.rgb(target, src.byteOffset + from * 4, w, h, dstSkip * 4, srcSkip * 4);
    } else {
      if (!(palette instanceof Int32Array) || palette.length < 256 ||
          palette.buffer !== memory.buffer || overlaps(dst, palette)) return false;
      ops.indexed(target, src.byteOffset + from, palette.byteOffset, w, h, dstSkip * 4, srcSkip);
    }
    return true;
  }
  jvm.jre.BrowserSpriteRows = {methods: {
    ...terrainMethods,
    'stamp([B[BIIIIII)Z': (_jvm, _self, [dst, src, ...region]) => stamp(dst, src, null, ...region, true),
    'stampRgb([B[I[BIIIIIIZ)Z': (_jvm, _self, args) => stamp(...args),
    'sky([I[IIIII)Z': (_jvm, _self, [dst, src, x, y, w, h]) => {
      if (!ops || !(dst instanceof Int32Array) || !(src instanceof Int32Array) ||
          dst.buffer !== memory.buffer || src.buffer !== memory.buffer || overlaps(dst, src) ||
          x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 1280 || y + h > 960 ||
          dst.length < w * h || src.length < 640 * 480) return false;
      ops.sky(dst.byteOffset, src.byteOffset, x, y, w, h);
      return true;
    },
    'rgb([I[IIIIIII)Z': (_jvm, _self, [dst, src, from, to, w, h, dstSkip, srcSkip]) =>
      copy(dst, src, null, from, to, w, h, dstSkip, srcSkip),
    'indexed([I[B[IIIIIII)Z': (_jvm, _self, args) => copy(...args),
  }};
}

// Menu creation composites all 15 backgrounds on one update. Even overlays
// discarded by the applet must run, since drawCursor also edits their source.
// Return to the ordinary loading screen with its raster restored between jobs.
export function patchMenuBackgrounds(source) {
  const declaration = '    private final boolean loadThemeAssets(int param0, boolean param1) {';
  const condition = 'if (null == DiskCacheRequest.field_E) {';
  const copy = '              DiskCacheRequest.field_E = new Sprite[15];';
  const render = '              boolean decompiledNaturalLoopExit0 = false;\n              while (!(decompiledNaturalLoopExit0 = (15 <= var4_int))) {\n                NanoFrameClock.renderThemeBackground(true, var4_int);';
  const advance = '                  var4_int++;\n                  continue;';
  const start = source.indexOf(copy);
  const mid = source.indexOf(render, start);
  const next = source.indexOf(advance, mid);
  const finish = source.indexOf('              if (decompiledNaturalLoopExit0) {', next);
  if (source.includes('browserThemeIndex') || !source.includes(declaration) || !source.includes(condition) ||
      start < 0 || mid < 0 || next < 0 || finish < 0) return source;
  return source.slice(0, start)
    .replace(declaration, '    private int browserThemeIndex;\n\n' + declaration)
    .replace(condition, 'if (null == DiskCacheRequest.field_E || this.browserThemeIndex != 0) {') +
    `              if (this.browserThemeIndex == 0) {
` + source.slice(start, mid).replace(/^ +/gm, '  $&') +
    `              } else {
                var4_int = this.browserThemeIndex;
              }
              long browserDeadline = System.nanoTime() + 6000000L;
` + source.slice(mid, next) +
    `                  var4_int++;
                  if (var4_int < 15 && System.nanoTime() >= browserDeadline) {
                    this.browserThemeIndex = var4_int;
                    IntrusiveDeque.field_b = null;
                    GameSelectionHelpers.field_m.makeRasterTarget(true);
                    Checkbox.resetTimers(2);
                    return false;
                  }
                  continue;` + source.slice(next + advance.length, finish) +
    '              this.browserThemeIndex = 0;\n' + source.slice(finish);
}
