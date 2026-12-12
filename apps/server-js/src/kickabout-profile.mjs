import {editClub, kickaboutClub} from './kickabout-club.mjs';

export function createKickaboutProfile(context) {
  const {storage, send} = context;
  const key = player => 'funorb.kickabout.club.' + player.playerId;
  const getClub = player => JSON.parse(storage.getItem(key(player))) ?? {};
  return {
    getClub,
    onLogin(player) {
      send(player, 70, kickaboutClub(player.accountName, getClub(player)));
    },
    clientLengths: {65: 3, 69: 4, 81: -2},
    serverLengths: {70: -2},
    handle(player, opcode, payload) {
      if (opcode === 81) {
        const accountKey = 'funorb.account.kickabout.' + player.accountName.toLowerCase();
        const account = JSON.parse(storage.getItem(accountKey)) ?? {};
        const saved = getClub(player);
        const edited = editClub(player.accountName, saved, payload, account.achievements ?? []);
        if (edited) storage.setItem(key(player), JSON.stringify(edited));
        else send(player, 70, kickaboutClub(player.accountName, saved));
        return true;
      }
      if (opcode !== 65 && opcode !== 69) return false;
      const saved = getClub(player);
      if (opcode === 65) {
        saved.music = payload[0];
        saved.sound = payload[1];
        saved.options = payload[2] & 7;
      } else {
        saved.hints = Buffer.from(payload).readUInt32BE() & 127;
      }
      storage.setItem(key(player), JSON.stringify(saved));
      return true;
    },
  };
}
