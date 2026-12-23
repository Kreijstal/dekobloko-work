# JavaScript game servers

`src/main.js` runs the Deko Bloko multiplayer server. `src/catalog-server.mjs`
runs a native TCP endpoint for one game from the FunOrb browser catalog.
`online/server.mjs` serves the catalog over WebSockets using the same JS5 and
account protocol handlers. These catalog endpoints route each game's cache and
store profiles and credentials per game. Escape Vector includes campaign
progress, achievements, saved data and shared highscore tables. Deko Bloko uses
its authoritative lobby and match engine on both transports.

In multiplayer games, creating or joining a room removes a player from the
available list until they leave the room. They stay connected for chat and
friends. When all players accept a rematch, Arcanists opens a new room
with the returning players and settings. Other games generally reuse the room. The host can edit the options and
press **Start Game**. The next match is unrated, even after a rated game.

Chess supports tables, invitations, server-controlled moves and clocks, spectator replay,
draws and resignation. TetraLink uses the same table service with four-in-a-row
rules, per-turn clocks and rematches. Virogrid adds three grid sizes, clone and
jump moves, captures, automatic scoring and spectator snapshots. Rated matches
pair the first queued opponents with overlapping clock, spectator and game
options.
Ratings start at 1500 and use Elo with K = 32. Both ratings and match outcomes
persist together when a match ends. The Rankings menus show games played and
win, loss and draw percentages. Earlier rating records keep their rating and
lobby game count. The Rankings menus use outcomes recorded since this change.
TetraLink and Virogrid rematches are unrated.

Brick-a-Brac supports rated matchmaking and unrated rooms for two to five
players on both transports. Rated matches use shared player-count, spectator
and level-count preferences. Elo uses the final placement against each opponent
and divides K = 32 across those opponents. Each match records one win or loss
per player, and the Rankings screen reads those results.
It reads the 45 multiplayer levels from the signed cache and simulates each
board from its seed and control batches. The simulation drives collisions,
brick clears, progression and power-ups. The server checks board checksums,
broadcasts progress and schedules collected powers 60 simulation ticks ahead
of each recipient's acknowledged inputs. Matches account for cleared levels,
overtaken boards and forfeits. Spectators replay controls and scheduled events.
Players who stay after the match can vote to return to the room for a rematch.

Armies of Gielinor persists campaign mission results, equipped spells, coats of
arms and the active campaign quicksave. The same profile loads over native TCP
and WebSockets. The server stores results reported by the campaign client and
restores saves through the original chunked snapshot protocol. Its multiplayer
lobby shares player lists, unrated rooms, rated matchmaking, room options, roster
previews and text chat between TCP and WebSocket players. Open rooms admit players directly. Hosts
manage admission requests and invitations for restricted rooms. The battle
server initializes free-for-all and team matches from the game's 51 bundled
small, medium and large maps. It synchronizes the opening board and validates
movement, melee and ranged attacks for neutral and deity troops. Combat uses unit
matchups, line of sight, terrain cover and retaliation. Capturing units take
structures by holding their tiles across turns. Owned structures heal allied
occupants and generate mana, with reduced income while occupied by an enemy.
Neutral troops summon at vacant allied portals and spend mana to progress
through the neutral favour tiers. Deity troops require a profile unlock and
enough deity favour. They summon at allied portals and matching shrines.
Players with at least three unlocked gods, including an additional god, choose
their three gods before the first turn. Other profiles receive the default
selection with unlocked gods first. Match results account for defeat,
resignation, the map's mana target and collected mana at the turn limit.
The server awards 50 runes to winners and
25 to other players once each player has completed three turns. Players spend
50 runes on a deity's starter troops and use the game's listed prices for
additional units. Players can buy, equip and cast the six deity favour spells.
A cast consumes one owned spell and respects turn delays, equipped slots and
the room's rune cap. Rune balances and inventories persist across sessions.
Spectators can join after play begins and receive the current board, turn clock
and results. Players can vote for an unrated rematch while spectators stay
connected. Rated free-for-all and team games use the bundled maps, with up to six
players. Ratings and placements persist and appear in the Rankings menu.
Dwarf cannons can deploy as stationary ranged units. Jade Vines spread into
adjacent tiles and consume mana each turn. The Sea Slug, Sphinx, other spells
and procedural maps are pending.

Shattered Plans serves Conquest, Capture and Hold, Points and Derelicts for two
to six human players on native TCP and WebSockets. The server generates seeded
galaxies for the original client's map format and resolves simultaneous fleet
construction, movement, combat, research and projects. It checks submitted
orders and sends the authoritative checksum for each replay. The lobby supports
rated and unrated matches, and spectators joining midgame receive the current state.
Players can resign, agree to a draw or vote for an unrated rematch. Ratings
and outcomes persist across sessions. AI seats are pending.

Dungeon Assault serves the original dungeon profile on both transports. Players
can save tutorial progress, construct and publish dungeons, hire raiders, and
find other dragons in the renown table. A raid uses the defender's saved rooms
and maze. The server validates entry, movement, encounters, and treasure theft.
It resolves the original raider abilities, room alerts, and combat modifiers.
It saves treasure, renown, and results for both players together. Revive and
Offering can update the stable after the result is recorded. The server awards
each bounty once on entry to the hoard, settles treasure and renown from the
theft result, and shows recent raids and defenses in the original profile.
Income posts in elapsed hourly steps when the profile is used. Repeat thefts
against the same defender add 25 percentage points of wake risk each during an
eight-hour window, capped at 100%. Bounties refill by one quarter of their cap
every eight hours. These protection and refill settings, and the defense reward
of the attacker's lost renown, are local server rules where the original server
values are unavailable. The [archived community guide](https://funorb.fandom.com/wiki/Dungeon_Assault)
describes the bounty cap, refill cadence, and raid results.

Zombie Dawn Multiplayer serves two- and four-player rooms on native TCP and
WebSockets. Login returns the original starter profile for a new account and
restores saved controls and laboratory configuration across sessions. The server
reads 24 competitive maps from the signed cache and
supports room admission, rated matchmaking, spectator snapshots, and unrated
rematches. It validates zombie movement, resolves chases and bites,
credits portal entries to the portal's owner, and runs the final scoring phase.
Humans detect approaching zombies and flee along clear routes, sometimes reaching
a portal. Players and spectators receive the resulting movement and scores.
Opposing zombies briefly clash and push each other apart before resuming movement.
Players can equip Haste, Meltdown, Phantom, Disguise, Detonate, Screech, Curse, Hammer, Miasma,
Breach, Haze, Quake, Fireball, Fear, Shackles, Charm, Counter, and Teleport as they
become available in the lab. Meltdown leaves a
persistent puddle that slows fleeing humans. Curse converts a human within
friendly influence. The researched Hostile
modifier lets Meltdown and Detonate target opposing zombies and lets Curse
transfer their ownership. Detonate consumes its source. Its shockwave and
Fireball stun actors along clear paths as they spread. Lethal Detonate and
Deadly Fireball use a smaller shockwave that kills its targets. Lethal Hammer
kills its target directly. These powers award no infection points. Miasma stuns and
temporarily blocks terrain. Breach opens ordinary
walls until its expiry. Shackles slows humans in range, and the Annoying modifier
also slows opposing zombies. Annoying Haste can speed up humans and opposing
zombies, replacing Shackles. Realistic Disguise makes the zombie appear in the
viewer's team colors after its transformation. Phantom creates a stationary decoy
that frightens humans and can draw an opposing cast. Annoying Phantom can target
an opposing zombie, and Realistic Phantom makes its decoy appear solid. Fear makes nearby humans flee from the most
frightening zombies. Charm draws unalarmed humans toward a zombie that temporarily
stops attacking them. Screech paralyzes nearby humans, and Mobile Screech follows
the moving zombie. Imposing lets Fear, Charm, and Screech target opposing zombies.
Teleport charges a zombie until its next movement
order. Spectators receive the live terrain and weather timers.
Counter clears unit effects, removes a Meltdown puddle, Screech aura, or Phantom, or hastens a terrain
effect's expiry. The server validates targets, effect delays and cooldowns. Equipped
traits affect portal points, chases, walking speed, power timing and available power
slots. Prepared and Ready add starting zombies. General enables the client's
selection shortcuts. Resilient gives zombies a 40% chance to resist targeted
powers, Shackles and shockwaves. Sceptic always resists those effects and limits
its player to Counter. Idle zombies wander in short steps. Focused prevents
repeat wandering when the zombie's initial idle timer has run out. Haste can
still make it wander.
The server stores rated placements and awards
research using each player's final score in rated matches. Awards follow the
client's split across equipped lab items and the original research prerequisites
and costs. The server persists progression and validates saved lab equipment.

36 Card Trick, Ace of Skies, Bouncedown, Confined, Crazy Crystals, Dr. Phlogiston
Saves the Earth, Flea Circus, GeoBlox, Hold the Line, Hostile Spawn: Vengeance,
Lexicominos, Miner Disturbance, Monkey Puzzle 2, Orb Defence, Pixelate, Pool,
Sol Knight, Star Cannon, Stellar Shard,
Sumoblitz, Terraphoenix, Tomb Racer, Tor Challenge, Torquing, Track Controller,
Transmogrify, Vertigo 2, Wizard Run and Zombie Dawn share persistent best-score
tables across native and browser clients. Sumoblitz also stores the elapsed
ticks with each score. Pool ranks both time-trial boards by fastest run. Hold the
Line stores the total and four race times for each championship board. Zombie
Dawn tracks Washington and London campaign
progress independently and remembers achievements. Other catalog routes use
the shared account handlers and their existing per-game extensions.

Pool serves rated matchmaking and unrated rooms for Eight-ball with two equal
teams of up to four players, two-player Nine-ball and two- to eight-player
Killer over TCP and WebSockets. The server simulates the table, checks active
players' shot checksums, and applies fouls, turn clocks and results. Eight-ball
tracks group selection, snookers and extra visits. Rated Eight-ball records
the team result for each player, and Killer uses elimination order. Ratings
and results persist and appear in the Rankings menu. Spectators can join
mid-game, and players can resign or agree to an unrated rematch.

Kickabout sends a starter club on login, with the original client's four
starting players generated from the account name. Sound, music, graphics,
autopass, mouse lock and dismissed tips persist. Players can buy and sell
footballers, equip trinkets, spend experience on stats, reorder their squad,
choose starter and achievement kits, set colors, and buy and select pitches.
Shop offers follow the client's league, slot and purchase counter rules.
The server validates the full batch before saving. Unrated rooms support
chat, invites and the client's minileague and tournament size limits.

Friendly Kickabout matches support two to eight participants across TCP and
WebSockets. Players can choose sides, confirm formations, edit their lineups,
play, offer a draw, resign or vote for a rematch. Spectators receive the
current state when they join. Exhibition games currently use each club's
roster. New clubs start in the first league. Club rewards, promotion,
auctions, minileagues and tournaments are still pending.

Rated Kickabout games pair two online players using their own clubs. Both
players must accept the clock and spectator settings. The server honors the
Match by selector for rating, league or average squad stats. The local rule
prefers the closest queued opponent for the selected criterion, with the
oldest compatible search winning ties. A player who selects Don't mind
can match any criterion. Results update the lobby ratings and standings,
including resignations after kickoff. Rematches are unrated. Browser-local
play has no shared queue and requires an online gateway for multiplayer.

The server runs the original football simulation in a JavaScript JVM worker
and sends authoritative updates every three ticks under normal load.
Set `KICKABOUT_GAMEPACK` to override `.work/gamepacks/kickabout.jar` and
`JAVA_TOOLS_DIR` to override the sibling `../java-tools` checkout with its
dependencies and generated JRE index. A JDK is only needed for native tests.
`KICKABOUT_MAX_MATCHES` defaults to two concurrent matches per process.

Void Hunters supports unrated War rooms for up to eight players, Blueprints
for six and Sandbox for four over TCP and WebSockets. The server runs the
gamepack's Carousel simulation in the JavaScript JVM at a target of 50 ticks
per second. It assigns seats, validates timed player actions and ship designs,
sends checksums and handles votes, departures, draws and rematches. Spectators
join from a compressed snapshot and receive outstanding actions. The account
service saves the client's blueprint and tutorial hints. Rated play is pending.

Set `VOID_HUNTERS_GAMEPACK` to override `.work/gamepacks/voidhunters.jar`.
The JavaScript JVM uses the same `JAVA_TOOLS_DIR` as Kickabout. A cold start
can take tens of seconds, and a match can use over 1 GiB. The default limit
is one concurrent simulation per process, configurable with
`VOID_HUNTERS_MAX_MATCHES`.

Arcanists supports unrated rooms, rated matchmaking, invitations and chat
across TCP and WebSockets. Battles use the original gamepack's deterministic
simulation in the JavaScript JVM. The server chooses a seed and starting player,
checks unit ownership, movement and spell requests, enforces turn timers and
sends the client checksum after each turn. Spectators replay the battle from
its seed before receiving live actions. Players can resign, agree to a draw or
vote for an unrated rematch. New Arcanists players start at 1000. The host
seat passes to the next player when the host leaves a waiting room.
The server uses the gamepack's simulation ticks to delay turn completion
until the cast resolves, including timed bombs. Ratings use the shared Elo service with a shared
first place for a winning team. This is a local scoring policy. Rated matches
pass the table's mean Elo (rounded down) and each player's prestige to the
gamepack for wand awards. Resigning players receive no wands. Ratings and
wand awards are saved separately.

Character preferences, earned wands, all 58 purchases and prestige persist
per account. The shop checks prerequisites and unspent wands. Exchanging
153 earned wands clears the balance and purchases, raises prestige up to
level 10 and grants access to the Book of Cogs. Each battle rechecks equipped
spells against purchases, prestige and spell prerequisites. An empty selection
uses the starter spells. The server does not offer temporary sample spells.

Battles need the catalog's original `arcanistsmulti.jar` at
`.work/gamepacks/arcanistsmulti.jar` and a sibling `../java-tools` checkout
with its Node dependencies and generated JRE index. Override these paths with
`ARCANISTS_GAMEPACK` and `JAVA_TOOLS_DIR`. The server verifies the gamepack
SHA-256 before loading it. The JavaScript compiler builds the small gamepack
binding at runtime. Only the optional native replay test needs a JDK.

Each battle runs in an isolated Node worker. The default limit is two workers
per process, configurable with `ARCANISTS_MAX_BATTLES`. The server releases
the worker when the battle ends. Starting a new battle, including a rematch,
can take tens of seconds and use over 1 GiB. If the gamepack or runtime is
absent, players can still enter the lobby and create unrated rooms.

Bachelor Fridge saves each account's food purchases, placements, hatches,
feeding unlocks, equipped moves, freezer slots and tutorial progress. The server
loads food prices and unlocks from JS5 archive 16. Food spoilage runs in the
client. Partly aged food starts fresh on re-entry. Dirt, currency rewards and
achievements are pending.

The arena supports two to four players, three to six creatures per team and
all three game modes. Rated matchmaking uses the shared Elo service. A winner
places first and the other players tie for second. Rematches are unrated.
Players select from their live creatures. Accounts with too few creatures
receive temporary starters for that battle. The server tracks order deadlines,
resolves each turn in the JavaScript JVM, sends checksums and statistics, and
provides a board snapshot to spectators joining mid-match. Arena maps and
creature definitions come from archives 15 and 16 of the catalog cache.
Set `BACHELOR_FRIDGE_GAMEPACK` to override
`.work/gamepacks/bachelorfridge.jar` and `BACHELOR_FRIDGE_MAX_MATCHES` to
change the default of one arena per process. The worker uses `JAVA_TOOLS_DIR`
as described above.

Steel Sentinels supports unrated matches over TCP and WebSockets on War
Zone, Lost World, City, Moon, Star Fleet and the two-player co-op campaign.
The server runs the original simulation in a JavaScript JVM worker, loads
terrain from JS5 archives 5 and 13, assigns seats and schedules commands.
Clients receive the game clock and checksums. Spectators replay the opening
and command history. Players can offer a draw, forfeit or vote for a rematch.
The gamepack's preset designs are supported. Unknown designs use the default
Slave. Custom designs, designer purchases and rated play remain pending.
The client uses one-byte vote masks, so it only displays the first eight
seats' votes in larger rooms.

Set `STEEL_SENTINELS_GAMEPACK` to override
`.work/gamepacks/steelsentinels.jar`. The simulation uses the same
`JAVA_TOOLS_DIR` as Kickabout and runs one match per process by default.
Set `STEEL_SENTINELS_MAX_MATCHES` to change this limit. Co-op can run
below the target of 50 ticks per second on busy hosts.

## Recovering a match

Arcanists and Deko Bloko hold the player's seat for 30 seconds after a
dropped connection. Reconnect with the same account while the match is
running. Spectators can also resume. Resigning, leaving a room or logging out
ends participation immediately. An expired seat follows the ordinary
departure rules. Recovery is in memory and ends when the server restarts.

Type `::resync` in public or room chat to refresh your own view. In
Arcanists the server replays the original seed, moves and turn checksums,
then sends the time left on the current turn. It handles a client's
checksum mismatch report the same way. The turn clock keeps running.
Once a match exceeds the 16,000-event replay limit it can only continue
on its existing connections. Local AI battles run in one Arcanists client.

Deko Bloko checks each player's piece counter and repairs missing or
incorrect acknowledgements with a board snapshot. Full recovery recreates
the scene, restores every live board and requeues incoming shapes. The
browser's local AI table can also resume in the same running tab.

## Running the server

Use the catalog and its signed JS5 assets from the same `blank-github-cloner`
checkout. Create a private login key once from the `dekobloko-work` root.

```sh
node apps/server-js/src/create-login-key.mjs /path/to/state/login-key.json
```

Start a native TCP endpoint on `127.0.0.1:43594`. The native client needs to
encrypt its login with the server key's public modulus and exponent.

```sh
npm --prefix apps/server-js ci
node apps/server-js/src/catalog-server.mjs \
  --catalog ../blank-github-cloner/public/game-catalog.json \
  --assets ../blank-github-cloner/public --game escapevector \
  --rsa-key /path/to/state/login-key.json --state-dir /path/to/native-state
```

The WebSocket gateway listens on loopback. For online use, terminate TLS at an
HTTPS reverse proxy that forwards WebSocket upgrades and keep the state directory
on persistent storage. Set `--origin` to the browser application's origin.

```sh
npm --prefix apps/server-js ci
npm --prefix apps/server-js/online ci
npm --prefix apps/server-js/online start -- \
  --catalog "$PWD/../blank-github-cloner/public/game-catalog.json" \
  --assets "$PWD/../blank-github-cloner/public" \
  --rsa-key /path/to/state/login-key.json --state-dir /path/to/online-state \
  --origin http://localhost:3000 --tcp dekobloko=43594
```

`--tcp GAME=PORT` adds a native listener for that game in the gateway process.
Native and WebSocket connections for the same game share accounts, rooms and
live matches in that process.

The browser loader's `resolveOnlineGame({game, serverUrl})` reads
`GET /games/<slug>/config`. Pass the result as `online` to `createGameLauncher`.
Compile source through that launcher's `patchSource` and cache it by its
`sourcePatchAbi` so the guest uses the server's login key. Guest sockets open
binary WebSockets at `/games/<slug>/socket`.

```sh
node --test apps/server-js/test/test_catalog.mjs
FUNORB_PUBLIC_DIR="$PWD/../blank-github-cloner/public" npm --prefix apps/server-js/online test
```
