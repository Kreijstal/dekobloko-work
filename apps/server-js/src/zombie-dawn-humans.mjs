import {createZombieDawnNavigation} from './zombie-dawn-navigation.mjs';

const FIXED = 65536;
const REACTION_TICKS = 21;
const THREAT_RADIUS = 250;
const FEAR_RADIUS = 300, CHARM_KEEP_DISTANCE_SQUARED = 125000;
const CELL_SHIFT = 8;
const IDLE = 0, FLEEING = 1, COWERING = 3;
export const CHARMED_HUMAN = 30;
const FLEE_OFFSETS = [];

for (let index = 0, angle = 0; index < 42; index++, angle += 0.5983986006837702) {
  const radius = 40 << Math.floor(index / 14);
  FLEE_OFFSETS.push([Math.trunc(Math.sin(angle) * radius), Math.trunc(Math.cos(angle) * radius)]);
}

function squaredDistance(x, y, actor) {
  return (x - Math.trunc(actor.x)) ** 2 + (y - Math.trunc(actor.y)) ** 2;
}

function separationScore(x, y, zombies) {
  let score = 0;
  for (const zombie of zombies) {
    const distance = squaredDistance(x, y, zombie);
    if (score === 0 || distance < score) score = distance;
  }
  return score;
}

export function createZombieDawnHumanAI(map, {tileAt, trace} = createZombieDawnNavigation(map)) {
  const {openTiles} = map;
  const claims = new Set();

  function createHuman(actor, id) {
    const armed = [2, 4, 6].includes(actor.flags & 255);
    return {...actor, id, state: IDLE, alarmed: false, thinkIn: 1 + id % REACTION_TICKS,
      targetX: actor.x, targetY: actor.y, velocityX: 0, velocityY: 0, claim: -1,
      speed: armed ? 143360 : 200704, motionSpeed: 0, fleeOptions: armed ? 16 : 42};
  }

  function release(human) {
    if (human.claim !== -1) claims.delete(human.claim);
    human.claim = -1;
  }

  function stop(human) {
    release(human);
    human.state = IDLE;
    human.targetX = Math.trunc(human.x);
    human.targetY = Math.trunc(human.y);
    human.velocityX = human.velocityY = 0;
    delete human.charmer;
    delete human.screechedBy;
    human.thinkIn = REACTION_TICKS;
  }

  function setMotion(human, speed) {
    const dx = human.targetX - Math.trunc(human.x), dy = human.targetY - Math.trunc(human.y);
    const distance = Math.floor(Math.hypot(dx, dy));
    const step = distance ? Math.trunc(speed / distance) : 0;
    human.motionSpeed = speed;
    human.velocityX = step * dx;
    human.velocityY = step * dy;
  }

  function applySpeedEffect(human, haste, until) {
    if (haste) {
      delete human.slowUntil;
      human.hastedUntil = until;
    } else {
      delete human.hastedUntil;
      human.slowUntil = until;
    }
    if (human.state !== FLEEING) return false;
    setMotion(human, haste ? 286720 : 71680);
    return true;
  }

  function clearSpeedEffect(human, expired) {
    const hasted = Boolean(human.hastedUntil);
    if (!hasted && !human.slowUntil) return false;
    delete human.hastedUntil;
    delete human.slowUntil;
    if (human.state !== FLEEING) return false;
    // Native expiry halves the current leg's speed. The next flight starts at normal speed.
    setMotion(human, expired || hasted ? human.motionSpeed >> 1 : human.motionSpeed * 2);
    return true;
  }

  function followCharmer(human) {
    const zombie = human.charmer;
    const x = Math.trunc(human.x), y = Math.trunc(human.y);
    const targetX = Math.trunc((x + Math.trunc(zombie.x)) / 2);
    const targetY = Math.trunc((y + Math.trunc(zombie.y)) / 2);
    if ((targetX - x) ** 2 + (targetY - y) ** 2 < 400) {
      human.targetX = x;
      human.targetY = y;
    } else {
      const cell = tileAt(targetX, targetY);
      if ((!claims.has(cell) || human.claim === cell) && trace(x, y, targetX, targetY, false)) {
        release(human);
        human.targetX = targetX;
        human.targetY = targetY;
        human.claim = cell;
        claims.add(cell);
      }
    }
    setMotion(human, human.slowUntil ? 28672 : human.hastedUntil ? 114688 : 57344);
  }

  function chooseAction(human, {visible, feared, charmed, phantoms}) {
    const x = Math.trunc(human.x), y = Math.trunc(human.y);
    const cellX = x >> CELL_SHIFT, cellY = y >> CELL_SHIFT;
    const radius = human.alarmed ? THREAT_RADIUS * 2 : THREAT_RADIUS;
    const alarmed = [...visible, ...phantoms].some(zombie => squaredDistance(x, y, zombie) < radius ** 2 &&
      (human.alarmed || trace(x, y, Math.trunc(zombie.x), Math.trunc(zombie.y), false, true)));
    const previousState = human.state;
    human.thinkIn = REACTION_TICKS;
    if (!alarmed) {
      human.state = IDLE;
      human.alarmed = false;
      const charmer = charmed.find(zombie => squaredDistance(x, y, zombie) < THREAT_RADIUS ** 2 &&
        trace(x, y, Math.trunc(zombie.x), Math.trunc(zombie.y), false, true));
      if (charmer) {
        human.charmer = charmer;
        human.state = CHARMED_HUMAN;
        followCharmer(human);
        return true;
      }
      return human.state !== previousState;
    }

    const focusOnFear = feared.some(zombie => squaredDistance(x, y, zombie) < FEAR_RADIUS ** 2);
    const threats = focusOnFear ? visible.filter(zombie => feared.includes(zombie)) : visible;
    const nearby = [...threats, ...phantoms].filter(zombie => Math.abs((Math.trunc(zombie.x) >> CELL_SHIFT) - cellX) <= 1 &&
      Math.abs((Math.trunc(zombie.y) >> CELL_SHIFT) - cellY) <= 1);
    // Staying put is the final candidate and wins ties with a move.
    let bestScore = separationScore(x, y, nearby), destination = null;
    for (let index = human.fleeOptions - 1; index >= 0; index--) {
      const [dx, dy] = FLEE_OFFSETS[index];
      const px = x + dx, py = y + dy, cell = tileAt(px, py);
      if (!openTiles[cell] || claims.has(cell)) continue;
      const separation = separationScore(px, py, nearby);
      if (separation <= bestScore || !trace(x, y, px, py, true, false)) continue;
      destination = {px, py, cell};
      bestScore = separation;
    }
    if (!destination) {
      if (!human.alarmed) human.state = COWERING;
      human.alarmed = false;
      return human.state !== previousState;
    }

    release(human);
    const {px, py, cell} = destination;
    human.claim = cell;
    claims.add(cell);
    human.targetX = px;
    human.targetY = py;
    setMotion(human, human.slowUntil ? human.speed >> 1 : human.hastedUntil ? human.speed * 2 : human.speed);
    human.puddlePoll = 1;
    human.inPuddle = false;
    human.state = FLEEING;
    human.alarmed = true;
    return true;
  }

  function step(human, senses, isInPuddle) {
    if (human.state === CHARMED_HUMAN) {
      const x = human.x, y = human.y;
      const {targetX, targetY, motionSpeed} = human;
      human.x += human.velocityX / FIXED;
      human.y += human.velocityY / FIXED;
      const charmer = human.charmer;
      const px = Math.trunc(human.x), py = Math.trunc(human.y);
      if (!senses.charmed.includes(charmer) || squaredDistance(px, py, charmer) > CHARM_KEEP_DISTANCE_SQUARED ||
          !trace(px, py, Math.trunc(charmer.x), Math.trunc(charmer.y), false, true)) {
        stop(human);
        return true;
      }
      followCharmer(human);
      return human.x !== x || human.y !== y || human.targetX !== targetX || human.targetY !== targetY ||
        human.motionSpeed !== motionSpeed;
    }
    if (human.state !== FLEEING) return --human.thinkIn === 0 && chooseAction(human, senses);
    let speedChanged = false;
    if (--human.puddlePoll === 0) {
      human.puddlePoll = REACTION_TICKS;
      const inPuddle = isInPuddle(human);
      if (inPuddle !== human.inPuddle) {
        human.inPuddle = inPuddle;
        // The native simulation uses one quarter of base speed in goo and
        // base speed on exit. A new flight starts at twice base speed.
        setMotion(human, inPuddle ? human.speed >> 3 : human.speed >> 1);
        speedChanged = true;
      }
    }
    human.x += human.velocityX / FIXED;
    human.y += human.velocityY / FIXED;
    const dx = human.targetX - human.x, dy = human.targetY - human.y;
    const passed = (remaining, velocity) => velocity === 0 || remaining * velocity < 0;
    const passedX = passed(dx, human.velocityX), passedY = passed(dy, human.velocityY);
    if (passedX && passedY || Math.abs(dx) < 2 && Math.abs(dy) < 2) {
      human.x = human.targetX;
      human.y = human.targetY;
      human.velocityX = human.velocityY = 0;
      human.state = IDLE;
      chooseAction(human, senses);
      return true;
    }
    if (passedX && human.velocityX !== 0) {
      human.velocityX = 0;
      return true;
    }
    if (passedY && human.velocityY !== 0) {
      human.velocityY = 0;
      return true;
    }
    return speedChanged;
  }

  return {createHuman, release, stop, step, applySpeedEffect, clearSpeedEffect};
}
