import {loadArmiesMaps} from './armies-maps.mjs';
import {clientBattleLengths, createArmiesBattle, serverBattleLengths} from './armies-battle.mjs';
import {createGameLobby} from './game-lobby.mjs';
import {openTurnGameRatings} from './turn-game-ratings.mjs';

const BUNDLED_MAP_CAPACITIES = [2, 4, 6];

export function createArmiesLobby(context, profiles, assetDirectory) {
  let maps;
  return createGameLobby(context, profiles, {
    gameName: 'Armies of Gielinor',
    capacities: [2, 4, 6, 8],
    optionCounts: [7, 4, 4, 4, 2, 5],
    ratings: openTurnGameRatings(context.storage, context.accountNameForId),
    acceptsRatedTable: (capacity, [, size]) => capacity <= BUNDLED_MAP_CAPACITIES[size],
    keepMatchOnHostLeave: true,
    clientMatchLengths: clientBattleLengths,
    serverMatchLengths: serverBattleLengths,
    setupMessage: 'Choose a map for this player count and an even number of players for teams.',
    unavailableMessage: 'Battle maps are unavailable on this server.',
    startMatch(settings) {
      maps ??= loadArmiesMaps(assetDirectory);
      return createArmiesBattle({...settings, maps, loadoutFor: profiles.loadoutFor,
        awardRunes: profiles.awardRunes, consumeSpell: profiles.consumeSpell});
    },
  });
}
