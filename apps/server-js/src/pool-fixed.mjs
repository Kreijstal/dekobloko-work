export const FIXED_ONE = 65536;
const ANGLE_UNIT = 0.0030679615;
const PRODUCT_LIMIT = 2 ** 47;

export function fixedWideProduct(left, right) {
  const product = left * right;
  // The client shifts each factor before multiplying when the 48-bit
  // signed intermediate cannot hold their product at full precision.
  return product < -PRODUCT_LIMIT || product >= PRODUCT_LIMIT
    ? Math.floor(left / 256) * Math.floor(right / 256)
    : Math.floor(product / FIXED_ONE);
}

export const fixedProduct = (left, right) => fixedWideProduct(left, right) | 0;
export const fixedQuotient = (numerator, denominator) => (numerator * FIXED_ONE / denominator) | 0;

export function poolCosine(angle) {
  return Math.trunc(FIXED_ONE * Math.cos((angle & 2047) * ANGLE_UNIT));
}

export function poolSine(angle) {
  return Math.trunc(FIXED_ONE * Math.sin((angle & 2047) * ANGLE_UNIT));
}

export function sqrtScaled256(value) {
  if (value < 2) return value * 256;
  // The client scales into its square-root table by an even number of bits.
  let scaled = value;
  let shift = 0;
  while (scaled < 32768) {
    scaled *= 4;
    shift--;
  }
  while (scaled >= 131072) {
    scaled = Math.floor(scaled / 4);
    shift++;
  }
  const magnitude = Math.max(46341, Math.ceil(256 * Math.sqrt(scaled) - 0.5));
  return shift < 0 ? magnitude >> -shift : magnitude * 2 ** shift;
}

export function normalizePoolOrientation(components) {
  const lengthSquared = components.reduce((sum, component) => sum + fixedProduct(component, component), 0);
  if (lengthSquared >= 65535 && lengthSquared <= 65537) return components;
  if (lengthSquared <= 0) throw new RangeError('Degenerate Pool orientation');
  const magnitude = sqrtScaled256(lengthSquared);
  return components.map(component => fixedQuotient(component, magnitude));
}

// The client’s paired quicksort partitions equal keys by the current index.
export function sortPoolKeys(entries, low = 0, high = entries.length - 1) {
  if (low >= high) return;
  const middle = (low + high) >>> 1;
  const pivot = entries[middle];
  entries[middle] = entries[high];
  let split = low;
  for (let index = low; index < high; index++) {
    if (entries[index].key >= pivot.key + (index & 1)) continue;
    [entries[split], entries[index]] = [entries[index], entries[split]];
    split++;
  }
  entries[high] = entries[split];
  entries[split] = pivot;
  sortPoolKeys(entries, low, split - 1);
  sortPoolKeys(entries, split + 1, high);
}
