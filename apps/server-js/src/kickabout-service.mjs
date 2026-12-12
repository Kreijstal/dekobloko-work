import {createKickaboutMatch} from './kickabout-match.mjs';
import {createGameLobby} from './game-lobby.mjs';
import {loadClub} from './kickabout-club.mjs';
import {createKickaboutProfile} from './kickabout-profile.mjs';
import {openTurnGameRatings} from './turn-game-ratings.mjs';

export function createKickaboutService(context) {
  const profile = createKickaboutProfile(context);
  const ratings = openTurnGameRatings(context.storage, context.accountNameForId);
  const lobby = createGameLobby(context, profile, {
    ratings,
    ratedCriteria: [
      player => ratings.get(player).rating,
      player => profile.getClub(player).league ?? 0,
      player => {
        const squad = loadClub(player.accountName, profile.getClub(player)).squad.filter(Boolean);
        return squad.reduce((sum, p) => sum + p.power + p.speed + p.tackle, 0) / (3 * squad.length);
      },
    ],
    acceptsRatedTable: (capacity, [, league, exhibition, tournament]) =>
      capacity === 2 && !league && !exhibition && !tournament,
    gameName: 'Kickabout',
    capacities: [2, 4, 6, 8, 16],
    optionCounts: [3, 2, 2, 2],
    // MusicPatchNode's incompatible choices for minileagues and tournaments.
    acceptsRoom: (capacity, [, league, , tournament]) =>
      (!league || capacity === 2) && (tournament ? capacity >= 4 : capacity <= 8),
    startOpcode: 50, keepMatchOnHostLeave: true,
    startMatch: room => createKickaboutMatch({...room, getRating: ratings.get}, profile.getClub),
    serverMatchLengths: {64: -2, 65: -2, 66: 0, 68: -1, 69: -2, 74: -1},
    clientMatchLengths: {50: 0, 53: -2, 54: -1, 57: 4, 63: 0, 68: 1, 70: 1, 71: 3, 72: 1, 73: 1,
      74: 2, 75: 1, 76: 8, 80: 0, 85: 0, 86: 1, 88: 1, 89: -2, 90: 0, 91: 0},
    setupMessage: 'Select a friendly match without a minileague or tournament.',
  });
  return {...lobby, onLogin: profile.onLogin};
}
