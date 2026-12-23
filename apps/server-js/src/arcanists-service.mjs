import path from 'node:path';
import {ARCANISTS_RATING, openTurnGameRatings} from './turn-game-ratings.mjs';
import {createArcanistsProfiles} from './arcanists-profile.mjs';
import {canSimulateArcanists, createArcanistsMatch} from './arcanists-match.mjs';
import {createGameLobby} from './game-lobby.mjs';

export function createArcanistsService(context, assetDirectory) {
  const profiles = createArcanistsProfiles(context);
  const engine = {
    assetDirectory,
    gamepack: path.resolve(process.env.ARCANISTS_GAMEPACK || path.join(import.meta.dirname, '../../../.work/gamepacks/arcanistsmulti.jar')),
    toolsDirectory: path.resolve(process.env.JAVA_TOOLS_DIR || path.join(import.meta.dirname, '../../../../java-tools')),
  };
  const ratings = canSimulateArcanists(engine) ? openTurnGameRatings(context.storage, context.accountNameForId, ARCANISTS_RATING) : undefined;
  return createGameLobby(context, profiles, {
    gameName: 'Arcanists',
    capacities: [2, 3, 4, 5, 6],
    optionCounts: [7, 10, 2],
    startOpcode: 57,
    keepMatchOnHostLeave: true, arcanistsRooms: true,
    ratings,
    acceptsRatedTable: (capacity, options) => !options[2] || capacity === 4 || capacity === 6,
    clientMatchLengths: {57: 0, 58: 13, 59: 0, 60: 0, 61: 0, 63: 1, 67: 4},
    serverMatchLengths: {57: -2, 58: -2, 59: 0, 60: 1, 61: 0, 62: 2, 63: 16, 64: 0,
      65: 1, 66: 4, 67: 2, 68: 1, 69: 1, 70: 1, 71: 1},
    startMatch: room => createArcanistsMatch(room, profiles, ratings, engine),
    setupMessage: 'The battle needs the Arcanists gamepack, game cache and simulation runtime.',
  });
}
