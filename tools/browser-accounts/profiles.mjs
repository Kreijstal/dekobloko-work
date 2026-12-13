export {createLocalRatings} from './ratings.mjs';
export {createComputerTable, computerSeats, hasComputerTable} from './computer.mjs';
export {default as lobbySocial} from '../../apps/server-js/src/lobby-social.js';
import {createArcanistsProfiles} from '../../apps/server-js/src/arcanists-profile.mjs';
import {createFridgeProfiles} from '../../apps/server-js/src/bachelor-fridge-profile.mjs';
import {createKickaboutProfile} from '../../apps/server-js/src/kickabout-profile.mjs';
import {createDungeonAssaultService} from '../../apps/server-js/src/dungeon-assault-service.mjs';
import {createCatalogHighscores} from '../../apps/server-js/src/catalog-highscores.mjs';
import {createZombieDawnProfile, createZombieDawnMultiplayerProfile} from '../../apps/server-js/src/zombie-dawn-profile.mjs';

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
        serverLengths: {78: -1},
        handle(player, opcode, payload) {
          if (opcode === 63 || opcode === 65 || opcode === 68) return true;
          if (opcode !== 70 && opcode !== 71) return false;
          const key = 'funorb.steelsentinels.missions.' + player.accountName.toLowerCase();
          const data = JSON.parse(context.storage.getItem(key));
          // Three campaign progress counters, followed by twenty best times.
          const record = Buffer.alloc(43);
          for (let i = 3; i < record.length; i += 2) record.writeUInt16BE(1200, i);
          if (Array.isArray(data) && data.length === record.length) record.set(data);
          if (opcode === 70) context.send(player, 78, record);
          else if (payload[0] < 30) {
            const mission = payload[0], campaign = Math.floor(mission / 10);
            const first = record[campaign] <= mission % 10;
            if (first) record[campaign] = mission % 10 + 1;
            if (campaign > 0) {
              const time = Buffer.from(payload).readUInt16BE(1);
              const offset = 3 + 2 * (mission - 10);
              if (first || time < record.readUInt16BE(offset)) record.writeUInt16BE(time, offset);
            }
            context.storage.setItem(key, JSON.stringify([...record]));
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
