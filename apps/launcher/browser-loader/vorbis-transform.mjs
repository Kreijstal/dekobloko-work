// Use the decoder's own twiddle factors and permutation. The Java body stays
// available for runtimes that cannot expose the packet as typed arrays.
export function patchVorbisTransform(source) {
  const begin = source.indexOf('          int var17_intLifetime3Lifetime1 = var4 >> 1;');
  const end = source.indexOf('          float[] left = browserWindow(var10, false);', begin);
  if (begin < 0 || end < 0 || source.includes('BrowserVorbis') ||
      !source.slice(begin, end).includes('int[] var24 = var44;')) return source;
  return source.slice(0, begin) + `          if (!BrowserVorbis.inverse(field_D, var4, var3 ? field_o : field_p,
              var3 ? field_r : field_v, var3 ? field_E : field_N, var3 ? field_y : field_H)) {
` + source.slice(begin, end).replace(/^ +/gm, '  $&') + '          }\n' + source.slice(end) + `
final class BrowserVorbis {
    static native boolean inverse(float[] samples, int size, float[] a, float[] b, float[] c, int[] reverse);
}
`;
}

const f = Math.fround;
function disjoint(x, table) {
  return x.buffer !== table.buffer || x.byteOffset >= table.byteOffset + table.byteLength ||
    table.byteOffset >= x.byteOffset + x.byteLength;
}

// Inverse modified discrete cosine transform. Keep the client's order of
// operations. Stores to x round to float32, intermediate operations need f().
function inverse(_jvm, _self, [x, n, a, b, c, reverse]) {
  const half = n >> 1, quarter = n >> 2, eighth = n >> 3;
  if (n < 64 || n > 8192 || (n & (n - 1)) !== 0 ||
      !(x instanceof Float32Array) || x.length < n ||
      !(a instanceof Float32Array) || a.length < half ||
      !(b instanceof Float32Array) || b.length < half ||
      !(c instanceof Float32Array) || c.length < quarter ||
      !(reverse instanceof Int32Array) || reverse.length < eighth ||
      !disjoint(x, a) || !disjoint(x, b) || !disjoint(x, c) || !disjoint(x, reverse)) return false;
  for (let i = 1; i < eighth - 1; i++) if (reverse[i] < 0 || reverse[i] >= eighth) return false;

  for (let i = 0; i < half; i++) {
    x[i] *= 0.5;
    x[n - 1 - i] = -x[i];
  }
  for (let i = 0; i < quarter; i++) {
    const j = 4 * i, k = n - j - 1;
    const r = f(x[j] - x[k]), s = f(x[j + 2] - x[k - 2]);
    x[k] = f(r * a[2 * i]) - f(s * a[2 * i + 1]);
    x[k - 2] = f(r * a[2 * i + 1]) + f(s * a[2 * i]);
  }
  for (let i = 0; i < eighth; i++) {
    const j = 4 * i, k = half + j;
    const r = f(x[k + 3] - x[j + 3]), s = f(x[k + 1] - x[j + 1]);
    x[k + 3] += x[j + 3];
    x[k + 1] += x[j + 1];
    const cos = a[half - j - 4], sin = a[half - j - 3];
    x[j + 3] = f(r * cos) - f(s * sin);
    x[j + 1] = f(s * cos) + f(r * sin);
  }
  // Butterfly passes, followed by the bit-reversed permutation of odd lanes.
  for (let width = quarter, stride = 8; width >= 4; width >>= 1, stride <<= 1) {
    for (let top = n; top > 0; top -= 2 * width) {
      for (let j = top - 1, i = 0; j > top - width; j -= 4, i += stride) {
        const k = j - width, r = f(x[j] - x[k]), s = f(x[j - 2] - x[k - 2]);
        x[j] += x[k];
        x[j - 2] += x[k - 2];
        x[k] = f(r * a[i]) - f(s * a[i + 1]);
        x[k - 2] = f(s * a[i]) + f(r * a[i + 1]);
      }
    }
  }
  for (let i = 1; i < eighth - 1; i++) {
    if (i >= reverse[i]) continue;
    for (let j = 1; j < 8; j += 2) {
      const lo = 8 * i + j, hi = 8 * reverse[i] + j, tmp = x[lo];
      x[lo] = x[hi];
      x[hi] = tmp;
    }
  }
  for (let i = 0; i < half; i++) x[i] = x[2 * i + 1];
  for (let i = 0; i < eighth; i++) {
    x[n - 1 - 2 * i] = x[4 * i];
    x[n - 2 - 2 * i] = x[4 * i + 1];
    x[n - quarter - 1 - 2 * i] = x[4 * i + 2];
    x[n - quarter - 2 - 2 * i] = x[4 * i + 3];
  }
  for (let i = 0; i < quarter; i += 2) {
    const j = half + i, k = n - 2 - i;
    const u = x[j], v = x[j + 1], w = x[k], z = x[k + 1];
    const r = f(u - w), s = f(v + z);
    const t = f(f(c[i + 1] * r) + f(c[i] * s));
    const q = f(f(c[i + 1] * s) - f(c[i] * r));
    x[j] = f(f(u + w) + t) * 0.5;
    x[k] = f(f(u + w) - t) * 0.5;
    x[j + 1] = f(f(v - z) + q) * 0.5;
    x[k + 1] = f(f(-v + z) + q) * 0.5;
  }
  for (let i = 0; i < quarter; i++) {
    const j = 2 * i, u = x[half + j], v = x[half + j + 1];
    x[i] = f(u * b[j]) + f(v * b[j + 1]);
    x[half - 1 - i] = f(u * b[j + 1]) - f(v * b[j]);
  }
  for (let i = 0; i < quarter; i++) x[n - quarter + i] = -x[i];
  x.copyWithin(0, quarter, half);
  for (let i = 0; i < quarter; i++) {
    x[quarter + i] = -x[quarter - 1 - i];
    x[half + i] = x[n - 1 - i];
  }
  return true;
}

export function installVorbisTransform(jvm) {
  jvm.jre.BrowserVorbis = {methods: {'inverse([FI[F[F[F[I)Z': inverse}};
}
