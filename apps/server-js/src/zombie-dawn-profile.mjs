import {accountRecordCrc} from '../../launcher/browser-loader/escape-account-service.mjs';
import {matchPowerModifier, MATCH_POWERS, STARTER_POWERS} from './zombie-dawn-powers.mjs';
import {applyResearchAward, researchAvailable, researchMasks, supportsModifier} from './zombie-dawn-research.mjs';

function checksumMatches(packet) {
  return accountRecordCrc(packet.subarray(0, -4)) === packet.readUInt32BE(packet.length - 4);
}

const MULTIPLAYER_PROFILE_LENGTH = 75;
const RESEARCH_COUNT_OFFSET = 28;
const AVAILABLE_MASK_OFFSET = 20;
const STARTER_TRAITS = [58, 59, 53];
const MATCH_TRAITS = [...STARTER_TRAITS, 44, 45, 46, 47, 48, 49, 50, 51, 52, 54, 55, 56, 57, 60, 61];

function starterMultiplayerProfile() {
  const profile = Buffer.alloc(MULTIPLAYER_PROFILE_LENGTH);
  // Version 5, default controls, five power and modifier pairs, three traits.
  profile.set([5, 0, ...STARTER_POWERS.flatMap(power => [power, 255]), ...STARTER_TRAITS]);
  return profile;
}

function validMultiplayerProfile(profile) {
  if (profile.length !== MULTIPLAYER_PROFILE_LENGTH || profile[0] !== 5) return false;
  const count = profile[RESEARCH_COUNT_OFFSET];
  const researchEnd = RESEARCH_COUNT_OFFSET + 1 + 3 * count;
  if (researchEnd + 8 > profile.length) return false;
  for (let offset = RESEARCH_COUNT_OFFSET + 1; offset < researchEnd; offset += 3) {
    if (profile[offset] >= 63) return false;
  }
  return true;
}

function sanitizeLoadout(profile, available) {
  const traits = new Set();
  for (let offset = 12; offset < 15; offset++) {
    const trait = profile[offset];
    if (trait < 44 || !researchAvailable(trait, available) || traits.has(trait)) profile[offset] = 255;
    else traits.add(trait);
  }
  const slots = 3 + Number(traits.has(44)) + Number(traits.has(48));
  const powers = new Set();
  for (let slot = 0; slot < 5; slot++) {
    const offset = 2 + slot * 2;
    const power = profile[offset], modifier = profile[offset + 1];
    if (slot >= slots || power >= 19 || !researchAvailable(power, available) || powers.has(power)) {
      profile[offset] = profile[offset + 1] = 255;
    } else {
      powers.add(power);
      if (!researchAvailable(modifier, available) || !supportsModifier(power, modifier)) profile[offset + 1] = 255;
    }
  }
}

function encodeMultiplayerProfile(account, preferences = Buffer.from(account.preferences ?? [])) {
  const progress = account.zombieResearch ?? [];
  const {available, completed} = researchMasks(progress);
  const profile = starterMultiplayerProfile();
  if (validMultiplayerProfile(preferences)) preferences.copy(profile, 0, 0, AVAILABLE_MASK_OFFSET);
  sanitizeLoadout(profile, available);
  profile.writeBigUInt64BE(available, AVAILABLE_MASK_OFFSET);

  // The 75-byte record holds twelve partial entries. The prerequisite tree
  // permits at most eleven because progress requires completed ancestors.
  const partial = Object.keys(progress).map(Number).filter(id =>
    progress[id] && researchAvailable(id, available) && !(completed & (1n << BigInt(id))));
  let offset = RESEARCH_COUNT_OFFSET + 1;
  for (const id of partial) {
    profile[offset] = id;
    profile.writeUInt16BE(progress[id], offset + 1);
    offset += 3;
  }
  profile[RESEARCH_COUNT_OFFSET] = partial.length;
  profile.writeBigUInt64BE(completed, offset);
  return profile;
}

export function createZombieDawnMultiplayerProfile({storage, send}) {
  const accountKey = player => `funorb.account.zombiedawnmulti.${player.accountName.toLowerCase()}`;
  const readAccount = key => JSON.parse(storage.getItem(key)) ?? {};

  function handle(player, opcode, bytes) {
    if (opcode !== 6) return false;
    const packet = Buffer.from(bytes);
    const key = accountKey(player);
    const account = readAccount(key);
    if (packet.length === 1 && packet[0] === 0) {
      const profile = encodeMultiplayerProfile(account);
      const reply = Buffer.alloc(2 + profile.length + 4);
      reply[1] = profile.length;
      profile.copy(reply, 2);
      reply.writeUInt32BE(accountRecordCrc(reply.subarray(0, -4)), reply.length - 4);
      send(player, 5, reply);
    } else if (packet[0] === 1 && packet.length === MULTIPLAYER_PROFILE_LENGTH + 6 &&
      packet[1] === MULTIPLAYER_PROFILE_LENGTH && checksumMatches(packet)) {
      const profile = packet.subarray(2, -4);
      if (validMultiplayerProfile(profile)) {
        account.preferences = [...encodeMultiplayerProfile(account, profile)];
        storage.setItem(key, JSON.stringify(account));
        send(player, 5, Buffer.concat([Buffer.of(1), packet.subarray(-4)]));
      }
    }
    return true;
  }

  return {
    handle,
    matchLoadout(player) {
      const profile = encodeMultiplayerProfile(readAccount(accountKey(player)));
      const research = Array.from(profile.subarray(2, 15)).filter(id => id !== 255);
      const powers = Array.from({length: 5}, (_, slot) => {
        const power = profile[2 + slot * 2];
        return MATCH_POWERS.includes(power) ? power : 255;
      });
      const modifiers = powers.map((power, slot) => matchPowerModifier(power, profile[3 + slot * 2]));
      const traits = Array.from(profile.subarray(12, 15), trait => MATCH_TRAITS.includes(trait) ? trait : 255);
      return {powers, modifiers, traits, research};
    },
    awardResearch(player, research, points) {
      if (!points || !research.length) return 0;
      const key = accountKey(player);
      const account = readAccount(key);
      account.zombieResearch ??= [];
      applyResearchAward(account.zombieResearch, research, points);
      storage.setItem(key, JSON.stringify(account));
      return points;
    },
  };
}

// Zombie Dawn queries one unlocked-level counter per campaign. Its original
// GooPuddleCell decoder uses a separate completion acknowledgment for writes.
export function createZombieDawnProfile({storage, send}) {
  return function handle(player, opcode, bytes) {
    if (opcode !== 4 && opcode !== 5) return false;
    const key = `funorb.account.zombiedawn.${player.accountName.toLowerCase()}`;
    const data = JSON.parse(storage.getItem(key)) ?? {};
    const save = () => storage.setItem(key, JSON.stringify(data));
    const packet = Buffer.from(bytes);

    if (opcode === 4) {
      if (packet.length === 1 && packet[0] === 2) {
        const words = new Uint32Array(8);
        for (const id of data.achievements ?? []) {
          if (Number.isInteger(id) && id >= 0 && id < 256) words[id >>> 5] |= 1 << (id & 31);
        }
        const reply = Buffer.alloc(2 + words.length * 4);
        reply[1] = words.length;
        for (const [index, word] of words.entries()) reply.writeUInt32BE(word, 2 + index * 4);
        send(player, 3, reply);
      } else if (packet.length === 23 && packet[0] === 1 && checksumMatches(packet)) {
        data.achievements ??= [];
        if (!data.achievements.includes(packet[1])) {
          data.achievements.push(packet[1]);
          save();
        }
        send(player, 3, [1]);
      }
      return true;
    }

    const progress = data.campaignProgress ?? [0, 0];
    if (packet.length === 3 && packet[0] === 2 && packet[1] === 0 && packet[2] < 2) {
      const campaign = packet[2];
      send(player, 4, [0, campaign, progress[campaign] ?? 0, 0, 0, 0]);
    } else if (packet[0] === 1 && packet[1] < 2) {
      const campaign = packet[1];
      const width = packet[2] < 128 ? 1 : 2;
      if (packet.length !== 22 + width || !checksumMatches(packet)) return true;
      const level = width === 1 ? packet[2] - 64 : packet.readUInt16BE(2) - 49152;
      if (level < 0 || level >= 28) return true;
      if (level + 1 > (progress[campaign] ?? 0)) {
        progress[campaign] = level + 1;
        data.campaignProgress = progress;
        save();
      }
      send(player, 4, packet.subarray(0, 2 + width));
    }
    return true;
  };
}
