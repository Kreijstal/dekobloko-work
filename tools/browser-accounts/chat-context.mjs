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
    if (/^(hi+|hello+|hey+|yo|hiya|sup)(?:[, ]+(?:computer(?: ai| \d+)?|ai|bot|everyone|all))?[!?. ]*$/i.test(text)) return nickname ? 'Hey ' + nickname + '!' : 'Hello!';
    if (/^(gg|good game)[!. ]*$/i.test(text)) return 'Good game!';
    if (/^(?:up for (?:a )?|want (?:a )?)?rematch[?!. ]*$/i.test(text))
      return 'Yeah, I\'m up for another round!';
    if (arc) {
      if (/\b(?:your|ur) fav(?:ou?rite)? spell\b/i.test(text)) return 'I like ' + spell + '!';
      if (/\b(?:your|ur) fav(?:ou?rite)? (?:map|arena)\b/i.test(text)) return 'I like ' + favorite + '!';
      const answer = battleAnswer(text, room);
      if (answer) return answer;
    }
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
      for (const [subject, action] of [['You', room.own], ['The other player', room.opponent]]) {
        const name = spellNames.get(action?.spell);
        if (name) facts.push(subject + ' tried ' + name + (action.underwater ? ' underwater' : '') +
          ' at ' + action.hp + ' HP. Outcome unknown.');
      }
      if (room.map) facts.push('Current map: ' + room.map + '.');
      if (suggestion) facts.push('They suggested ' + suggestion + '.');
      if (/map|arena|level/i.test(text)) facts.push('Your favorite map is ' + favorite + '.');
      if (/spell|cast|magic|bomb/i.test(text) && (!room.own || /favou?rite/i.test(text))) facts.push('Your favorite spell is ' + spell + '.');
      if (/\bgate\b/i.test(text)) facts.push('Gate teleports you and costs a turn.');
    }
    return {text, context: facts.join(' '), history: recent.slice()};
  }
  function fallback(text, room) {
    if (arc && /\b(map|arena)\b/i.test(text)) return room.map ? 'We are on ' + room.map + '.' : 'I like ' + favorite + '!';
    if (arc && /\b(spell|magic|bomb)\b/i.test(text)) return 'I like ' + spell + '!';
    if (/\b(play|game|round|ready|start)\b/i.test(text)) return 'Ready when you are!';
    if (/\b(test|there|hear|see|working|ping)\b/i.test(text)) return 'I got your message!';
    if (/\b(how are you|how are u|sup)\b/i.test(text)) return 'Doing good, thanks!';
    return 'I got your message, but my chat model is unavailable right now.';
  }
  return {prepare, prompt, remember, fallback};
}

const spellNames = new Map([
  [4, 'Gate'], [12, 'Fireball'], [14, 'Lava Bomb'], [15, 'Magma Bomb'],
  [16, 'Shield'], [20, 'Rain of Fire'], [36, 'Thunder Shock'], [38, 'Wind Shield'],
]);

function battleAnswer(text, {own, opponent}) {
  if (/\b(hp|health)\b/i.test(text) && /\b(how much|how many|what|your|my)\b/i.test(text)) {
    const mine = !/\b(my|i)\b/i.test(text);
    const action = mine ? own : opponent;
    if (!action) return "I don't have a health reading yet.";
    return (mine ? 'I had ' : 'You had ') + action.hp + ' HP at the last spell attempt.';
  }
  if (/\b(damage|hit|miss|kill|landed|hurt)\b/i.test(text) && /\b(did|was|who)\b/i.test(text))
    return "I can't see the result of that shot.";
  const cast = text.match(/\b(?:what|which)(?: spell)? did (i|you) (?:just |last )?(?:cast|use|fire)\b/i);
  if (cast) {
    const mine = cast[1].toLowerCase() === 'you';
    const name = spellNames.get((mine ? own : opponent)?.spell);
    if (!name) return "I'm not sure which spell that was.";
    return (mine ? 'I tried ' : 'You tried ') + name + '.';
  }
  if (/\bgate\b/i.test(text) && /\b(why|walk|walking|waste)\b/i.test(text)) {
    if (own?.spell === 4 && own.underwater) return 'I was underwater. I needed Gate to get back on land.';
    if (own?.spell === 4) return "I was on land. Walking is free if there's a clear path.";
    if (spellNames.has(own?.spell)) return 'My last spell was ' + spellNames.get(own.spell) + '.';
    return 'Walking is free. Gate costs a turn.';
  }
}
