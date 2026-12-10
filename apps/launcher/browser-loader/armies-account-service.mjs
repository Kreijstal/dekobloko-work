import {deityStarterMasks, deityStarterUnits, unitDefinitions} from './armies-unit-data.mjs';
import {deityFavourSpells} from './armies-spell-data.mjs';

const PROFILE_VERSION = 9;
const DEFAULT_COAT = [0, 0, 255, 0, 255, 0, 0, 0, 255, 0, 0, 0];
const EMPTY_SPELL_SLOTS = Array(10).fill(255);
const SAVE_CHUNK_SIZE = 4096; // The original client allocates a 5000-byte packet buffer.
const EMPTY_UNLOCK_MASKS = [0, 0, 0, 0, 0, 0, 0];

function validMission(campaign, mission) {
  return campaign < 3 && mission < 64;
}

function profilePacket(data) {
  // Version, 135 spell quantities, five equipped spell IDs, rune credit,
  // seven unlock masks, rune debit, and progression credit.
  const prefix = new Uint8Array(172);
  prefix[0] = PROFILE_VERSION;
  prefix.set(data.spellQuantities ?? [], 1);
  prefix.set(data.equippedSpells ?? EMPTY_SPELL_SLOTS, 136);
  const view = new DataView(prefix.buffer);
  view.setUint32(146, data.runeCredit ?? 0);
  for (const [group, mask] of (data.unlockMasks ?? EMPTY_UNLOCK_MASKS).entries()) view.setUint16(150 + 2 * group, mask);
  view.setUint32(164, data.runeDebit ?? 0);
  const progress = [];
  let mask = 0;
  for (const [campaign, missions] of (data.campaignResults ?? []).entries()) {
    const results = Object.entries(missions ?? {});
    if (!results.length) continue;
    mask |= 1 << campaign;
    for (const [mission, {turns, damage}] of results) {
      progress.push(Number(mission), turns >>> 8, turns & 255, damage >>> 8, damage & 255);
    }
    progress.push(255);
  }
  return [...prefix, 0, mask, ...progress];
}

function spendRunes(data, cost) {
  const spent = data.runeDebit ?? 0;
  if ((data.runeCredit ?? 0) - spent < cost) return false;
  data.runeDebit = spent + cost;
  return true;
}

function purchaseUnit(data, code) {
  const unit = unitDefinitions[code];
  if (!unit || unit.god < 0 || !unit.playable) return false;
  const masks = data.unlockMasks ?? EMPTY_UNLOCK_MASKS.slice();
  const group = unit.god + 1;
  if (masks[group] & unit.unlockBit) return false;
  const first = masks[group] === 0;
  if (first && code !== deityStarterUnits[unit.god]) return false;
  if (!spendRunes(data, first ? 50 : unit.runePrice)) return false;
  masks[group] |= first ? deityStarterMasks[unit.god] : unit.unlockBit;
  data.unlockMasks = masks;
  return true;
}

function purchaseSpell(data, id) {
  const spell = deityFavourSpells.get(id);
  if (!spell) return false;
  const quantities = data.spellQuantities ?? Array(135).fill(0);
  if (quantities[id] >= 250 || !spendRunes(data, spell.runePrice)) return false;
  quantities[id]++;
  data.spellQuantities = quantities;
  return true;
}

function readSaveHeaderLength(bytes) {
  if (bytes.length < 13 || !validMission(bytes[0], bytes[1])) return 0;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerLength = 12 + 4 * bytes[6];
  if (headerLength >= bytes.length || headerLength >= 255 || view.getUint16(4) > 1) return 0;
  const snapshotLength = view.getUint32(headerLength - 4);
  return snapshotLength === bytes.length - headerLength ? headerLength : 0;
}

function recordResult(data, payload) {
  const [campaign, mission] = payload;
  if (!validMission(campaign, mission) || payload[8] > 1) return false;
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const score = view.getUint16(2);
  if (score === 0 || score > 2000) return false;
  const turns = view.getUint16(4);
  const damage = view.getUint16(6);
  data.campaignResults ??= [];
  const results = data.campaignResults[campaign] ??= {};
  const previous = results[mission];
  if (turns === 65535 && damage === 65535) {
    if (score !== 1 || !previous) return false;
    delete results[mission];
    return true;
  }
  if (score !== 1 && score <= (previous?.score ?? 0)) return false;
  results[mission] = {score, turns, damage};
  return true;
}

export function createArmiesAccountService({storage, send}) {
  const clientLengths = {69: 0, 70: 2, 71: 12, 75: 0, 76: 10, 79: 25, 80: -2, 81: 0};
  const serverLengths = {75: 12, 80: -2, 81: -1, 82: -2};
  function sendQuicksave(player, saved) {
    const bytes = saved ? Uint8Array.from(atob(saved), char => char.charCodeAt(0)) : new Uint8Array();
    const headerLength = readSaveHeaderLength(bytes);
    if (!headerLength) {
      send(player, 81, [0]);
      return;
    }
    send(player, 81, [1, ...bytes.subarray(0, headerLength)]);
    for (let offset = headerLength; offset < bytes.length; offset += SAVE_CHUNK_SIZE) {
      send(player, 82, bytes.subarray(offset, offset + SAVE_CHUNK_SIZE));
    }
  }

  function profile(player) {
    const key = `funorb.account.armiesofgielinor.${(player.accountName || 'Browser Player').toLowerCase()}`;
    const data = JSON.parse(storage.getItem(key) ?? 'null') ?? {};
    return {data, persist: () => storage.setItem(key, JSON.stringify(data))};
  }

  function loadoutFor(player) {
    const {data} = profile(player);
    return {coat: data.coat ?? DEFAULT_COAT, spells: data.equippedSpells ?? EMPTY_SPELL_SLOTS,
      spellQuantities: data.spellQuantities ?? [],
      unlockMasks: data.unlockMasks ?? EMPTY_UNLOCK_MASKS};
  }

  function consumeSpell(player, id) {
    const {data, persist} = profile(player);
    if (!(data.spellQuantities?.[id] > 0)) return false;
    data.spellQuantities[id]--;
    persist();
    send(player, 80, profilePacket(data));
    return true;
  }

  function awardRunes(player, amount, notify = true) {
    if (!amount) return;
    const {data, persist} = profile(player);
    data.runeCredit = Math.min(0x7fffffff, (data.runeCredit ?? 0) + amount);
    persist();
    if (notify) send(player, 80, profilePacket(data));
  }

  function handle(player, opcode, payload) {
    if (clientLengths[opcode] === undefined) return false;
    const {data, persist} = profile(player);
    switch (opcode) {
      case 69:
        send(player, 75, data.coat ?? DEFAULT_COAT);
        break;
      case 70: {
        const code = (payload[0] << 8) | payload[1];
        if (code >= 2000 ? purchaseSpell(data, code - 2000) : purchaseUnit(data, code)) persist();
        send(player, 80, profilePacket(data));
        break;
      }
      case 71:
        data.coat = Array.from(payload);
        persist();
        break;
      case 75:
        send(player, 80, profilePacket(data));
        sendQuicksave(player, data.quicksave);
        break;
      case 76:
        data.equippedSpells = Array.from(payload);
        persist();
        break;
      case 79:
        if (recordResult(data, payload)) persist();
        break;
      case 80:
        if (readSaveHeaderLength(payload)) {
          data.quicksave = btoa(String.fromCharCode(...payload));
          persist();
        }
        break;
      case 81:
        if (data.quicksave) {
          delete data.quicksave;
          persist();
        }
        break;
    }
    return true;
  }

  return {handle, clientLengths, serverLengths, loadoutFor, awardRunes, consumeSpell};
}
