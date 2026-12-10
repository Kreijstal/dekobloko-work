import packets from './packets.js';

const {PacketBuilder} = packets;
export const clientMatchLengths = {58: 0, 59: -2, 60: -2, 61: 5, 62: 1, 63: 0, 64: 0, 65: 0, 66: -2};
export const serverMatchLengths = {58: -2, 60: 0, 61: 1, 62: 1, 63: 1, 64: 1, 65: 1, 66: 15,
  67: -2, 68: -1, 69: 1, 70: -2, 71: 4, 72: 0, 73: 3};
export const TURN_TICKS = [15000, 9000, 6000, 4500, 3000, 2250, 1500];

export function readOrders(bytes, systemCount, seat, playerCount) {
  const orders = [];
  for (let cursor = 0; cursor < bytes.length;) {
    const tag = bytes[cursor++];
    if (tag >= 251) {
      const size = tag === 254 ? 3 : 2;
      if (cursor + size > bytes.length || bytes[cursor] !== seat) return null;
      const receiver = bytes[cursor + 1];
      if (tag === 255) {
        if (receiver >= playerCount || receiver === seat) return null;
        orders.push({kind: 'pact', receiver});
      } else {
        const source = size === 3 ? bytes[cursor + 2] : null;
        if (receiver !== 255 && (receiver >= systemCount || (source !== null && source >= systemCount))) return null;
        orders.push({kind: 'project', type: tag - 251, seat, target: receiver === 255 ? null : receiver, source});
      }
      cursor += size;
      continue;
    }
    const build = tag >= 192;
    const count = build ? tag - 191 : tag + 1;
    const length = build ? 3 : 4;
    if (cursor + count * length > bytes.length) return null;
    for (let i = 0; i < count; i++, cursor += length) {
      const source = build ? null : bytes[cursor];
      const target = bytes[cursor + (build ? 0 : 1)];
      const quantity = bytes.readUInt16BE(cursor + length - 2);
      if (target >= systemCount || (source !== null && (source >= systemCount || source === target))) return null;
      orders.push({kind: build ? 'build' : 'move', source, target, quantity});
    }
  }
  return orders;
}

export function writeOrders(orders) {
  const packet = new PacketBuilder();
  for (const {kind, type, seat, target, source} of orders) {
    if (kind !== 'project') continue;
    packet.u8(251 + type).u8(seat).u8(target);
    if (source !== null) packet.u8(source);
  }
  for (const [kind, capacity, base] of [['build', 59, 191], ['move', 192, -1]]) {
    const group = orders.filter(order => order.kind === kind);
    for (let offset = 0; offset < group.length; offset += capacity) {
      const batch = group.slice(offset, offset + capacity);
      packet.u8(base + batch.length);
      for (const {target, source, quantity} of batch) {
        if (kind === 'move') packet.u8(source);
        packet.u8(target).u16(quantity);
      }
    }
  }
  return packet.finish();
}

export function orderChecksum(orders) {
  let checksum = 406213746;
  for (const {kind, target, source, type, quantity} of orders) {
    if (kind === 'project') checksum += (17 * target + type) * (source === null ? 5 : source + 7);
    if (kind === 'build') checksum += target * (quantity ^ 11) << 11;
    if (kind === 'move') checksum += (source + 1) * (target + 1 + 65536 + quantity * (target + 1));
  }
  return checksum | 0;
}

function writeTerritory(packet, territory) {
  const {owner, capital, systems} = territory;
  packet.u8(owner).u8(capital).u8(systems.length);
  for (const id of systems) if (id !== capital) packet.u8(id);
}

export function openingPacket(state, seat, rated, submitted) {
  const {map, players, clock, rules, pacts, year, links, gameType} = state;
  const packet = new PacketBuilder().u8(clock).u8(0).u8(rules).u8(gameType).u8(rated ? 0 : 1)
    .u8(seat).u8(players.length);
  for (const {name} of players) packet.jagex_string(name);
  if (seat >= 0) packet.u8(submitted ? 1 : 0);
  packet.u32(map.seed).u16(map.width).u16(map.height).u16(map.systems.length);
  for (const {id, neighbors, resources, garrison, net, type, score} of map.systems) {
    const later = neighbors.filter(neighbor => neighbor > id);
    packet.u8(later.length).raw(later)
      .u8(Math.abs(resources[0]) | (Math.abs(resources[1]) << 4))
      .u8(Math.abs(resources[2]) | (Math.abs(resources[3]) << 4))
      .u16(garrison | (net ? 0x8000 : 0)).u8(type | (score << 6));
  }
  for (const system of map.systems) packet.u8(system.lastOwner);
  const territories = players.flatMap(player => player.territories);
  packet.u8(territories.length);
  for (const territory of territories) writeTerritory(packet, territory);
  const combined = players.map(player => player.combined).filter(territory => territory.systems.length);
  packet.u8(combined.length);
  for (const territory of combined) writeTerritory(packet, territory);
  for (const [from, times] of pacts.entries()) {
    for (let to = from + 1; to < times.length; to++) packet.u8(times[to] || 127);
  }
  if (seat >= 0) packet.u8(players[seat].offers);
  for (const player of players) packet.raw(player.research);
  packet.u8(links.length);
  for (const link of links) packet.u8(link.a).u8(link.b).u8(link.turns);
  if (gameType === 2) {
    packet.u32(state.pointsTarget);
    for (const player of players) packet.u32(player.points);
  } else if (gameType === 1 || gameType === 3) {
    for (const player of players) packet.u8(player.points);
  }
  return packet.raw(year).finish();
}

export function turnPacket(state, allianceMask, seed, checksum, ticks) {
  return new PacketBuilder().u8(state.turn & 255).u16(allianceMask).u32(seed).u32(checksum)
    .raw(state.year).u16(ticks).finish();
}
