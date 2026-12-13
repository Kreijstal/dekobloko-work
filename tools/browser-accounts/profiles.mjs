export {createLocalRatings} from './ratings.mjs';
export {createComputerTable, hasComputerTable} from './computer.mjs';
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
