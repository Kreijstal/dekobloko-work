import assert from 'node:assert/strict';
import test from 'node:test';
import {createChessService} from '../src/chess-service.mjs';
import {createTetraLinkService} from '../src/tetralink-service.mjs';
import {createVirogridService} from '../src/virogrid-service.mjs';
import {createZombieDawnMultiplayer} from '../src/zombie-dawn-multiplayer.mjs';

for (const [game, create, options] of [
  ['Chess', createChessService, [0]],
  ['TetraLink', createTetraLinkService, [0]],
  ['Virogrid', createVirogridService, [0, 0]],
  ['Zombie Dawn Multiplayer', createZombieDawnMultiplayer, [0]],
]) {
  test(game + ' keeps ratings consistent and delivers chat once to each participant', () => {
    const [alice, bob, cara] = ['Alice', 'Bob', 'Cara'].map((accountName, i) =>
      ({accountName, playerId: BigInt(i + 1), inbox: []}));
    const lobby = create({
      storage: {getItem: () => JSON.stringify([['2', {rating: 1516, games: 1}]])},
      send: (player, opcode, data) => player.inbox.push(Buffer.of(opcode, ...data)),
    });
    const text = Buffer.of(0, 4, 0xe7, 0xbc); // "test"
    const messages = player => player.inbox.filter(packet => [11, 12].includes(packet[0]));
    for (const player of [alice, bob, cara]) {
      lobby.handle(player, 9);
      const personal = player.inbox.find(p => p[0] === 10 && p[1] === 22);
      const row = alice.inbox.find(p => p[0] === 10 && p[1] === 5 && p.readBigUInt64BE(2) === player.playerId);
      assert.equal(personal.readUInt16BE(2), player === bob ? 1516 : 1500);
      assert.equal(row.readUInt16BE(row.length - 5), personal.readUInt16BE(2));
    }
    lobby.handle(alice, 12, text);
    const echo = Buffer.of(11, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, ...Buffer.from('Alice'), 0, ...text.subarray(1));
    for (const player of [alice, bob, cara]) assert.deepEqual(messages(player), [echo]);

    lobby.handle(alice, 11, Buffer.of(4, 2, 132, ...options));
    lobby.handle(bob, 11, Buffer.of(8, 0, 1));
    const roomRows = alice.inbox.filter(p => p[0] === 10 && p[1] === 18);
    assert.deepEqual(roomRows.map(p => p.readUInt16BE(p.length - 5)), [1500, 1516]);
    lobby.handle(bob, 15, Buffer.of(1, 0, 7));
    const quick = Buffer.of(12, 1, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, ...Buffer.from('Bob'), 0,
      0, 1, ...Buffer.from('Alice'), 0, 0, 7);
    lobby.handle(cara, 15, Buffer.of(1, 0, 7)); // No room membership.
    lobby.handle(alice, 12, Buffer.of(0, 80, 0)); // Truncated compressed text.
    assert.deepEqual(messages(cara), [echo]);
    lobby.handle(cara, 10);
    lobby.handle(cara, 12, text);
    for (const player of [alice, bob]) assert.deepEqual(messages(player), [echo, quick]);
  });
}
