// The count mask is byte-aligned separately from the game options. Steel
// Sentinels offers eleven player counts and needs two bytes for this mask.
export function readRatedFilters(packet, capacityCount, optionCounts, criterionCount = 0) {
  const capacityMask = (1 << capacityCount) - 1;
  const offset = 1 + Math.ceil(capacityCount / 8);
  const optionBits = optionCounts.reduce((sum, count) => sum + count, 0);
  if (packet.length !== offset + 2 + Math.ceil(optionBits / 8)) return null;
  let capacity = 0;
  for (let i = 1; i < offset; i++) capacity |= packet[i] << (8 * (i - 1));
  const criterion = packet[offset], spectators = packet[offset + 1];
  if (capacity > capacityMask || criterion > criterionCount || spectators > 3) return null;
  if (optionBits % 8 && packet.at(-1) >>> (optionBits % 8)) return null;

  // Options share one bit stream, low bit first. For example, Virogrid's
  // first board size follows the seventh clock setting in the same byte.
  let bit = 0;
  const options = optionCounts.map(count => {
    let mask = 0;
    for (let option = 0; option < count; option++, bit++) {
      mask |= ((packet[offset + 2 + (bit >> 3)] >> (bit & 7)) & 1) << option;
    }
    return mask || (1 << count) - 1;
  });
  return {capacity: capacity || capacityMask, criterion, spectators: spectators || 3, options};
}
