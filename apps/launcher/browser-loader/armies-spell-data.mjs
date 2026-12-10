// In the client spell table, IDs 37–42 grant one point of favour to gods 0–5.
export const deityFavourSpells = new Map(Array.from({length: 6}, (_, god) =>
  [37 + god, {god, runePrice: 10, completedTurns: 2}]));
