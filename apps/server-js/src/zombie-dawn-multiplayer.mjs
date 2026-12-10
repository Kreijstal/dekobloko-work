import {randomInt} from 'node:crypto';
import {createGameLobby} from './game-lobby.mjs';
import {openTurnGameRatings} from './turn-game-ratings.mjs';
import {loadZombieDawnMaps} from './zombie-dawn-maps.mjs';
import {createZombieDawnMatch, zombieClientMatchLengths, zombieServerMatchLengths} from './zombie-dawn-match.mjs';
import {createZombieDawnMultiplayerProfile} from './zombie-dawn-profile.mjs';

export function createZombieDawnMultiplayer(context, assetDirectory) {
  const ratings = openTurnGameRatings(context.storage, context.accountNameForId);
  const profile = createZombieDawnMultiplayerProfile(context);
  let maps;
  return createGameLobby(context, profile, {
    gameName: 'Zombie Dawn Multiplayer',
    capacities: [2, 4],
    optionCounts: [5],
    startOpcode: 57,
    keepMatchOnHostLeave: true,
    clientMatchLengths: zombieClientMatchLengths,
    serverMatchLengths: zombieServerMatchLengths,
    ratings,
    setupMessage: 'The room needs its selected number of players.',
    startMatch(setup) {
      if (setup.members.length !== setup.capacity) return null;
      maps ??= loadZombieDawnMaps(assetDirectory);
      const [theme] = setup.options;
      const candidates = maps.filter(map => map.seats === setup.capacity && (theme === 4 || theme === map.theme));
      if (!candidates.length) return null;
      return createZombieDawnMatch({...setup, getRating: ratings.get, getLoadout: profile.matchLoadout,
        awardResearch: profile.awardResearch,
        map: candidates[randomInt(candidates.length)]});
    },
  });
}
