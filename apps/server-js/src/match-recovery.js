'use strict';

// Each game owns its own window. Only a fresh, authenticated connection can
// reclaim a seat. A deliberate leave never creates a reservation.
class MatchRecovery {
  constructor(graceMs = 30000) {
    this.graceMs = graceMs;
    this.pending = new Map();
  }

  hold(player, resume, expire) {
    const id = player.playerId;
    if (id == null || player.is_bot || this.pending.has(id)) return false;
    const entry = {name: player.accountName ?? player.display_name, resume};
    entry.timer = setTimeout(() => {
      if (this.pending.get(id) !== entry) return;
      this.pending.delete(id);
      expire();
    }, this.graceMs);
    entry.timer.unref?.();
    this.pending.set(id, entry);
    return true;
  }

  has(player) {
    const entry = this.pending.get(player.playerId);
    return !!entry && entry.name === (player.accountName ?? player.display_name);
  }

  resume(player) {
    if (!this.has(player)) return false;
    const entry = this.pending.get(player.playerId);
    this.pending.delete(player.playerId);
    clearTimeout(entry.timer);
    return entry.resume(player);
  }
}

module.exports = MatchRecovery;
