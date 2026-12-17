// Memory belongs to one lobby session and one roster entry. Keep preferences
// separate from the actual arena selected by the simulation.
export function createConversation(game, seat) {
  const arc = /arcanists/i.test(game);
  const recent = [];
  let nickname, suggestion;
  const style = ['casual', 'competitive', 'playful'][seat % 3];
  const favorite = ['Grassy Hills', 'Sky Castles', 'Goblin Caves', 'Graveyard', 'Elven Isles'][seat % 5];
  const spell = ['Magma Bomb', 'Fireball', 'Shield'][seat % 3];
  function remember(text, reply) {
    recent.push({text, reply});
    if (recent.length > 2) recent.shift();
  }
  function prepare(text, room, maps) {
    const name = text.match(/\b(?:call me|my name is)\s+([a-z0-9_-]{1,12})(?=[ ,.?!]|$)/i);
    if (name) nickname = name[1];
    const proposed = maps.find(map => text.toLowerCase().includes(map.toLowerCase()));
    if (proposed && /\b(let'?s|pick|choose|play|prefer|try|want)\b/i.test(text)) suggestion = proposed;
    if (name) return proposed && suggestion === proposed ? proposed + ' sounds good, ' + nickname + '!' : 'Got it, ' + nickname + '!';
    if (/\b(my name|my nickname|call me|who am i)\b/i.test(text))
      return nickname ? 'You asked me to call you ' + nickname + '.' : 'What should I call you?';
    if (/^(hi|hello|hey)[!. ]*$/i.test(text)) return nickname ? 'Hey ' + nickname + '!' : 'Hello!';
    if (/^(gg|good game)[!. ]*$/i.test(text)) return 'Good game!';
    if (/^(?:up for (?:a )?|want (?:a )?)?rematch[?!. ]*$/i.test(text))
      return 'Yeah, I\'m up for another round!';
    if (arc && /\bgate\b/i.test(text) && /\bwalk(?:ing)?\b/i.test(text))
      return 'Walking is free. I should save Gate for when I get stuck.';
    if (arc && /\b(map|arena)\b/i.test(text)) {
      if (/\b(i (?:pick|choose|suggest|want)|i say|i ask)\b/i.test(text))
        return suggestion ? 'You suggested ' + suggestion + '.' : 'Which one do you want?';
      if (/\b(we on|playing on|current|are we playing|is this)\b/i.test(text))
        return room.map ? 'The match is on ' + room.map + '.' : 'No match map yet.';
    }
  }
  function prompt(text, room) {
    const facts = ['You are a ' + style + ' ' + (arc ? 'Arcanists' : game) + ' bot.', room.status];
    if (nickname) facts.push('The other player is ' + nickname + '.');
    if (arc) {
      if (room.map) facts.push('Current map: ' + room.map + '.');
      if (suggestion) facts.push('They suggested ' + suggestion + '.');
      if (/map|arena|level/i.test(text)) facts.push('Your favorite map is ' + favorite + '.');
      if (/spell|cast|magic|bomb/i.test(text)) facts.push('Your favorite spell is ' + spell + '.');
      if (/\bgate\b/i.test(text)) facts.push('Gate teleports you and costs a turn.');
    }
    return {text, context: facts.join(' '), history: recent.slice()};
  }
  return {prepare, prompt, remember};
}
