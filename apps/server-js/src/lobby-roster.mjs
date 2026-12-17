import packets from './packets.js';

// Keep connected players addressable for chat, invitations and room updates.
// Only players outside a room belong on the list of available opponents.
export function createLobbyRoster(send, players, memberships, playerRow) {
  function broadcast(row) {
    for (const peer of players.values()) send(peer, 10, row);
  }
  function available(player) {
    if (players.get(player.playerId) === player && !memberships.has(player)) broadcast(playerRow(player));
  }
  function hide(player, reason = 0) {
    broadcast(packets.build_lobby_player_left(player.playerId, reason));
  }
  function connect(player, resuming = false) {
    for (const peer of players.values()) {
      if (!memberships.has(peer)) send(player, 10, playerRow(peer));
    }
    players.set(player.playerId, player);
    if (!resuming) available(player);
  }
  function disconnect(player) {
    players.delete(player.playerId);
    if (!memberships.has(player)) hide(player);
  }
  return {connect, disconnect, hide, available};
}
