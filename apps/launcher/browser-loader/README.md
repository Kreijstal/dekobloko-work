# Browser game loader

This is the shared FunOrb application layer. `java-tools` supplies a generic
applet-capable JVM; game identifiers, parameters, JS5/login, source patches and
older-runtime compatibility belong here.

The cloner imports `manifest.json` and the listed ES modules from its browser Git
checkout. Modules must be listed before modules that import them, with relative
static imports. The local development endpoint serves these same sources.
Publish this directory before deploying a cloner that requires it.

`loader.mjs` exports source selection/patching, `sourcePatchAbi`, and
`createGameLauncher({game, storage, fetchAsset, diagnostics})`. Its `configure`
method connects the host filesystem and game endpoint to the current JVM and to
new JVMs created by controller reset. Call `dispose` to remove the reset hook;
it does not erase browser profiles. The host still invokes the generic
`debug.run(mainClass, options)` API and handles UI, cloning and compilation.

Hosts can select the JavaScript online gateway by passing the result of
`resolveOnlineGame({game, serverUrl})` as `online` to `createGameLauncher`.
The resulting launcher supplies `patchSource` and `sourcePatchAbi` for the
server's login key and connects JVM sockets over binary WebSockets. The
[server commands](../../server-js/README.md) describe the gateway and cache.

## Built-in servers

Local play keeps game and player records in this browser. In all 17 lobby
games, enable **Add AI player** to simulate a two-player match with default
settings. Where available, **Play Rated Game** updates local Elo, starting
at 1000 for Arcanists and 1500 elsewhere, and the win, draw and loss counts
for this game and player.
Computer AI also has a rating. The lobby and rankings read this browser's
records. Unrated games and gateway ratings stay separate. Void Hunters
uses New Game for practice. Each game's normal tutorial requirements still
apply. Matches between people require a configured gateway and never use
this control.

Dungeon Assault raids happen asynchronously. In local play, Computer AI's
dungeon appears automatically in the raid directory after the tutorial.
Local raid rewards and penalties apply. The computer dungeon is temporary.

Arcanists AI matches default to Random across all nine maps. Pick a specific
map before starting a rated or unrated game to use that theme. Every match
gets a fresh 32-bit seed, even on the same map. The original client
generates the terrain and starting positions. Each computer player gets a
wizard with a fresh outfit from the character creator's palettes and parts.
The local player keeps their selected outfit and spells. Tutorial maps and
creatures stay fixed.

The browser reuses the JavaScript server's board definitions and score
validation for 29 games. It imports best results from older personal histories
when the player first accesses each board. New level results are stored by
pack. Existing saves with one shared progress value keep that value as a
minimum. Zombie Dawn and Escape Vector use their own campaign records.

The generated module includes account handlers for Arcanists, Bachelor Fridge,
Dungeon Assault, Kickabout, and both Zombie Dawn games. Edit their sources in
`apps/server-js/src` or the browser entry in `tools/browser-accounts`.
Rebuild from the repository root with Node 22 and the sibling cloner checkout.
Set `FUNORB_PUBLIC_DIR` to the host's public directory if it is elsewhere.
The build reads the Bachelor Fridge catalog, local maps, levels, and system
names from the game cache. Install the server dependencies for chess.js.

```sh
npm --prefix apps/server-js ci
npm --prefix tools/browser-accounts ci
npm --prefix tools/browser-accounts run build
npm --prefix tools/browser-accounts run check
node --test scripts/test-built-in-servers.mjs scripts/test-browser-loader.mjs
```

Commit the generated module with the source change. Browsers import it directly
from the repository. ABI v15 refreshes cached Java classes for the canvas
cursor change and enables Bachelor Fridge's fallback sprite cache.

Escape Vector's account services are embedded here in
`escape-account-service.mjs`, selected automatically. They persist separate
campaign progress, achievement bits, saved game bytes and board-specific best
scores in browser storage. Score tables can include profiles on the same
browser origin; they are not global online leaderboards. Reconnect IDs remain
stable across page reloads. No TCP service or persistent backend process is
needed on Sites. Passwords are not stored or authenticated by local profiles.

Armies of Gielinor uses `armies-account-service.mjs` for campaign results,
quicksaves, equipped spells and coats of arms. It uses browser storage in local
play and the gateway's account storage in online play.

## Original Escape Vector mission

`?game=escapevector&level=switchback-salvage` selects **Switchback Salvage**,
an original cargo-retrieval cave. Choose Start Game, Retrieval–Normal, then
level 1. Descend the switchbacks, land on the cargo to attach it, and tow it
back above the surface. The upper chambers provide braking/turning space.
This uses existing public theme artwork and the ordinary game physics; it
does not recover or unlock the encrypted member campaigns.

The readable level definition and deterministic version-11 encoder live in
`escape-levels.mjs`. The launch parameter selects one custom mission without
changing normal campaigns. Custom missions do not submit original campaign
progress, scores or achievements. The source patch ABI must be bumped whenever
the encoded map or generated Java changes, so cached classes cannot retain an
earlier map. No binary map or generated Java is committed here.

From the Deko root:

```sh
node scripts/build-escape-level.mjs switchback-salvage /tmp/switchback-salvage.bin
node --test scripts/test-escape-level.mjs
node scripts/test-escape-level-browser.mjs
```

The output path must not exist. Tests check route clearance and compare every
terrain pixel and the full stream layout against both the original gamepack and
the patched readable client. These checks alone do not establish winnability:
landing, pickup and loaded return also require a successful physics playthrough.
The browser check requires the cloner's local development server. It drives
rotation and thrust, reads state through reflection, and requires the game's
own `isMissionComplete` result with the cargo attached, cheats off, and fuel
and shield remaining. Crashes, lost cargo and unsuccessful runs fail the check.
Its temporary browser profile is removed afterwards; it saves no screenshots.

Verified 2026-10-30: the input-only browser pilot completed the current map in
4,797 game ticks, landed to collect the cargo and exited with it attached.
`isMissionComplete` returned true; 4,300 of 6,500 fuel and all 300 shield remained,
with no ship destruction, easy mode or time-hack mode. Map SHA-256:
`c2d5aa643f16505ec158b977f4dc2472a2dda09c50cf0245a8f546b1a414ae37`.
Earlier trials exposed a narrow landing and a pickup obstructing the loaded
return. The current map supplies a landing shelf and keeps that tow route clear.
This proves a winning route; it does not measure how easy new players find it.

Run `node --test scripts/test-escape-account-service.mjs` for service tests and
92 checks using the original client bytecode's packet writers and decoders.
The native case needs a local original JAR and JDK; it is explicitly skipped
when the JAR is absent. The TCP bridge in that test is only a native test adapter.

`applet-config.mjs` is also used directly by `serve-game-library.js`, whose game
sockets continue to use its server transport. The browser endpoint is an
alternative transport for static deployment, not an additional JVM feature.

Compatibility modules implement application-side workarounds for older cloned
JVM bundles. General Java API fixes should go upstream to java-tools, never as
Jagex-specific hooks.

The shared `browser-runtime.json` requests a 256 MiB linear heap and permits
startup expansion up to 384 MiB when java-tools has a usable Chromium estimate.
The planning budget is 512 MiB with 96 MiB of headroom for unmeasured/runtime
growth. Small reported devices and browsers without an estimate keep 256 MiB.
This policy was enabled at the user's request; approximate counters and focused
checks do not establish an application-wide memory limit or game FPS. Java-tools
selects capacity before views exist and falls back to 256 MiB if an expanded
reservation is refused. The cloner reports the estimate and decision. No game
profile or feature flag is needed, and live buffers are never grown.

Bump a game's patch identity when its source transforms change emitted classes.
Use `sourcePatchAbi` for shared transforms. Module loading follows the updated
Git checkout, so host-only changes do not invalidate compiled Java classes.
Native recovery and asset metadata are maintained by the
Deko's [cache tools](../../../scripts/README-cache-assets.md).

Login RSA adaptation selects the byte-buffer serialization method by typed
BigInteger parameters and its encode/decode operations, independent of renamed
argument spellings. Retained JS5 verification keys are untouched. ABI v12
invalidates classes compiled before this fix; users only need to reload once
the updated Deko source is available, while local account records remain intact.

AOG's readable export omits the successful connection branch in
`EffectPresentation.a(boolean, int)`. The browser adapter restores that branch
from the original `tb.a(ZI)Z` bytecode, including packet resets, connection state,
the preamble and socket-failure handling. Socket writer selection now derives
the byte array, offset and length from typed parameters and the copy loop,
so readable names reach the embedded account endpoint. ABI v14 rebuilds older
cached classes. `test-armies-browser-login.mjs` executes the restored method in
native Java for pending, fresh, reconnect and failed connections.
The local endpoint also recognizes AOG's zero-length profile/coat requests and
returns its version-9 profile, fixed-size coat and empty quicksave metadata with
the game's own packet lengths. Coat, equipped-spell edits and CRC-checked user
preferences persist by profile; preferences also complete the menu loading gate.

Validation:

```sh
node --test scripts/test-browser-loader.mjs
node --test scripts/test-armies-browser-login.mjs
# From the sibling cloner:
npm run test:games
npm run test:browser-natives
```

### Local AI chat

Active computer players answer text in the lobby, room, match and private chat.
One eligible bot replies per message. Address a specific bot by name to select it.
The lobby, each room and private conversations have separate histories.
New local profiles allow replies. Saved chat preferences still apply.
Free text starts one dedicated worker per local server on demand. Greetings
and "gg" have instant replies. Quick Chat and blocked messages skip inference.
The worker fetches LiteRT.js 2.6.0 from jsDelivr and the
[KLM 1.6-Chat tokenizer](https://huggingface.co/MinimaLabs/KLM-1.6-Chat)
and [111 MB int8 model](https://huggingface.co/litert-community/KLM-1.6-Chat)
from Hugging Face. The model and tokenizer are pinned by revision and SHA-256
and cached in Cache Storage when available. Clearing site data removes them.
Inference uses CPU WebAssembly, with no PM text sent to an inference service.
Each bot remembers two recent exchanges, a requested nickname and a suggested
arena in memory for one lobby visit. Removing the bot or leaving clears the
conversation. Prompts include the game, room status and, in Arcanists, the
actual match arena and the last wizard spell attempt for each participant.
The snapshot includes health and water status at the time of the attempt.
It cannot establish hits or damage. Nickname recall, rematch invitations and some rule
questions use local replies. Responses are
plain chat text and cannot trigger actions. The worker exits after two idle
minutes. A local reply takes over after 12 seconds or if the worker fails.
Late answers are discarded. After a worker failure the next eligible message
can retry loading once 30 seconds have passed.

The worker uses the pinned container's exact FlatBuffer layout. When upgrading,
verify the tensor and weight offsets, tokenizer IDs, prompt and hashes before
rebuilding with `node tools/browser-accounts/build.mjs`.
