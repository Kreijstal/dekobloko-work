export {createLocalRatings} from './ratings.mjs';
export {default as MatchRecovery} from '../../apps/server-js/src/match-recovery.js';
export {createComputerTable, computerSeats, hasComputerTable} from './computer.mjs';
export {default as lobbySocial} from '../../apps/server-js/src/lobby-social.js';
import {createArcanistsProfiles} from '../../apps/server-js/src/arcanists-profile.mjs';
import {createFridgeProfiles} from '../../apps/server-js/src/bachelor-fridge-profile.mjs';
import {createKickaboutProfile} from '../../apps/server-js/src/kickabout-profile.mjs';
import {createDungeonAssaultService} from '../../apps/server-js/src/dungeon-assault-service.mjs';
import {createCatalogHighscores} from '../../apps/server-js/src/catalog-highscores.mjs';
import {createZombieDawnProfile, createZombieDawnMultiplayerProfile} from '../../apps/server-js/src/zombie-dawn-profile.mjs';

// DropTargetWidget and TextAndBitHelpers list the rewards in mission order.
// The third training mission also opens the first Sentinel in the designer.
const steelParts = [
  [53, 29], [56, 24], [54, 18, 55], [59, 21], [60], [58], [23], [1, 30], [2, 37], [3, 26, 17],
  [], [61], [31], [20], [64], [66, 32], [67, 22, 25], [68, 19], [70], [71, 33],
  [], [73], [74], [34], [78, 27], [77, 83], [76, 28], [81], [82, 36], [],
];
const steelPresets = [
  [], [], [17], [0], [5], [16], [10], [21], [], [26],
  [1], [6], [22], [33], [], [11], [18], [], [28], [27, 32, 29],
  [7], [2], [], [], [12], [], [], [19], [], [30],
];

// LoginEncryptionHelpers.computeLoadoutFlags uses the exact three starter
// designs for Basic and FullscreenFocusCanvas.computeDesignPoints for Standard.
// The final eight bytes index a separate table. Empty slots are sent as 255.
const basicDesigns = [
  [0, 37, 96, 29, 1, 17, 3, 26, 26, 26, 2, 30, 0, 21, 10, 26, 255, 255, 255, 255],
  [55, 53, 18, 24, 24, 24, 54, 29, 56, 29, 29, 97, 17, 255, 255, 255, 255, 255, 255, 255],
  [57, 98, 21, 23, 23, 60, 58, 21, 23, 23, 59, 0, 5, 16, 10, 255, 255, 255, 255],
];
const partPoints = [
  500, 200, 400, 300, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 25,
  25, 75, 75, 75, 100, 25, 25, 25, 25, 75, 75, 100, 100, 150, 100, 200, 200, 250,
  200, 100, 200, 0, 0, 0, 0, 500, 750, 750, 750, 750, 1000, 1000, 1000, 200, 1337, 300,
  400, 750, 400, 400, 250, 200, 400, 200, 750, 200, 500, 750, 500, 400, 500, 1000, 500, 500,
  1000, 600, 500, 2000, 600, 600, 500, 2000, 800, 800, 600, 600, 2000, 800, 800, 1000, 3000, 1000,
  1000, 800, 5000, 2000, 0, 1000, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0,
];
const modulePoints = [
  100, 200, 350, 600, 1000, 100, 200, 350, 600, 1000, 50, 100, 250, 400, 750, 500, 250, 250,
  250, 1000, 2000, 100, 500, 1000, 1000, 500, 100, 100, 200, 400, 1000, 1000, 500, 500, -5000,
];
function steelLoadoutFlags(design) {
  const basic = basicDesigns.some(preset => preset.length === design.length &&
    preset.every((id, i) => id === design[i]));
  const parts = design.subarray(0, -8), modules = design.subarray(-8);
  const points = parts.reduce((sum, id) => sum + (partPoints[id] ?? 0), 0)
    + modules.reduce((sum, id) => sum + (modulePoints[id] ?? 0), 0);
  const standard = modules.includes(34) || points <= 6100;
  return (basic ? 1 : 0) | (standard ? 2 : 0) | 4;
}

function steelInventory(record) {
  // Two currency counters, four 32-bit part masks and two preset masks.
  const packet = Buffer.alloc(32);
  function unlock(base, id) {
    const offset = base + 4 * (id >>> 5);
    packet.writeUInt32BE((packet.readUInt32BE(offset) | (1 << (id & 31))) >>> 0, offset);
  }
  for (let campaign = 0; campaign < 3; campaign++) {
    for (let i = 0; i < Math.min(10, record[campaign]); i++) {
      const mission = campaign * 10 + i;
      for (const id of steelParts[mission]) unlock(8, id);
      for (const id of steelPresets[mission]) unlock(24, id);
    }
  }
  return packet;
}

export function createLocalProfile(context) {
  switch (context.game.internalName) {
    case 'arcanistsmulti': return createArcanistsProfiles(context);
    case 'bachelorfridge': return createFridgeProfiles(context);
    case 'dungeonassault': return createDungeonAssaultService({...context, includeComputerDungeon: true});
    case 'kickabout': return createKickaboutProfile(context);
    case 'zombiedawnmulti': return createZombieDawnMultiplayerProfile(context);
    case 'steelsentinels': {
      return {
        // After preferences, the client sends 65, 68 and 70 in one write.
        // All three are empty. Treating the next opcode as a length loses sync.
        clientLengths: {57: 0, 59: 0, 60: 0, 61: 0, 63: -1, 64: 18, 65: 0, 66: 2, 68: 0, 69: 36, 70: 0, 71: 19},
        serverLengths: {60: -1, 78: -1},
        handle(player, opcode, payload) {
          if (opcode === 63) {
            if (payload[0] === payload.length - 1 && payload[0] >= 8) {
              player.lobbyOptions = steelLoadoutFlags(payload.subarray(1));
            }
            return true;
          }
          if (opcode === 68) return true;
          if (opcode !== 65 && opcode !== 70 && opcode !== 71) return false;
          const key = 'funorb.steelsentinels.missions.' + player.accountName.toLowerCase();
          let data;
          try { data = JSON.parse(context.storage?.getItem(key) ?? 'null'); } catch { /* Start with a blank record. */ }
          // Three campaign progress counters, followed by twenty best times.
          const record = Buffer.alloc(43);
          for (let i = 3; i < record.length; i += 2) record.writeUInt16BE(1200, i);
          if (Array.isArray(data) && data.length === record.length) record.set(data);
          if (opcode === 65) context.send(player, 60, steelInventory(record));
          else if (opcode === 70) context.send(player, 78, record);
          else if (payload[0] < 30) {
            const mission = payload[0], campaign = Math.floor(mission / 10);
            const first = record[campaign] <= mission % 10;
            if (first) record[campaign] = mission % 10 + 1;
            if (campaign > 0) {
              const time = Buffer.from(payload).readUInt16BE(1);
              const offset = 3 + 2 * (mission - 10);
              if (first || time < record.readUInt16BE(offset)) record.writeUInt16BE(time, offset);
            }
            context.storage?.setItem(key, JSON.stringify([...record]));
            if (first) context.send(player, 60, steelInventory(record));
          }
          return true;
        },
      };
    }
    case 'tombracer': {
      const scores = createCatalogHighscores(context);
      return {
        // Profile, settings and room events can be interleaved with lobby commands.
        clientLengths: {65: 0, 66: 0, 67: 0, 69: 4, 75: 0, 76: 0, 77: 2, 80: 3, 81: 0,
          96: 2, 97: 4, 98: 4, 99: 4},
        serverLengths: {86: -2},
        handle(player, opcode, payload) {
          if (opcode === 75) {
            // The client polls every frame until it has a profile. A version
            // below 16 tells PlayerProfile.decode to keep its starter data.
            context.send(player, 86, [0]);
            return true;
          }
          return scores.handle(player, opcode, payload);
        },
      };
    }
    case 'zombiedawn': {
      const profile = createZombieDawnProfile(context);
      const scores = createCatalogHighscores(context);
      return {handle(player, opcode, payload) {
        return profile(player, opcode, payload) || scores.handle(player, opcode, payload);
      }};
    }
    default: return createCatalogHighscores(context);
  }
}
export {installArcanistsPlanner} from './arcanists-ai.mjs';
export {createLocalPrivateChat} from './private-chat.mjs';
