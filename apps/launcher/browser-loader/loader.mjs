import {patchCacheWrites} from './cache-writes.mjs';
import {patchVorbisTransform, installVorbisTransform} from './vorbis-transform.mjs';
import {installBrowserBzip2, patchBrowserBzip2} from './browser-bzip2.mjs';
import {patchAudioLoading, patchAudioOutput, patchAudioTick, patchVorbisWindows} from './audio-loading.mjs';
import {installSpriteRows} from './sprite-rows.mjs';
import {patchProjectileHandlers, prepareBattle} from './battle-warmup.mjs';
import {installArcanistsPlanner} from './catalog-profiles-generated.mjs';
import {localSimulations, patchLocalSimulation} from './local-computer.mjs';
import {selectGamePreparationProfile} from './preparation-profile.mjs';
import {createBrowserGameServer, LOBBY_GAMES, LOGIN_MODULUS} from './browser-game-server.mjs';
import {patchRaster, patchKickaboutComputerMatch, patchLoginEncryption, patchSocketWriter, selectGameSources, patchGameCompatibility, patchGeobloxSource} from './game-source-patches.mjs';
import {installBrowserInflater} from './browser-inflater.mjs';
import {installBrowserImageDecoder} from './browser-image-decoder.mjs';
import {installBrowserRuntimeMemory} from './browser-runtime-memory.mjs';
import {installInterpreterOverrides} from './browser-interpreter-overrides.mjs';
import {configureApplet} from './applet-config.mjs';
import {patchEscapeCustomLevel} from './escape-levels.mjs';

// Bump when shared source transforms change emitted class files.
export const sourcePatchAbi = 'catalog-account-server-v15-canvas-cursor';
const gamePatchSuffix = new Map([['armiesofgielinor', '-campaign-v3'], ['dungeonassault', '-sprite-cache-v1-name-prompt-v1'],
  ['bachelorfridge', '-sprite-cache-v1'], ['voidhunters', '-sprite-padding-v2'], ['steelsentinels', '-template-v1-invites-v1'],
  ['vertigo2', '-spectator-v1'], ['wizardrun', '-raster-v2'], ['arcanistsmulti', '-battle-checksums-v1-cycle-v1-raster-v8-projectiles-v2-audio-v2-bzip2-v1-cache-v1'], ['kickabout', '-pitch-pointer-v1'],
  ['orbdefence', '-wave-labels-v1'], ['shatteredplans', '-isaac-v1'], ['zombiedawnmulti', '-lobby-login-v1']]);
export {selectGameSources, configureApplet};
export {resolveOnlineGame} from './online-game-endpoint.mjs';
export function patchSource(source, sourcePath, loginModulus = LOGIN_MODULUS) {
  if (sourcePath.startsWith('games/arcanistsmulti/')) source = patchCacheWrites(source, sourcePath.slice('games/arcanistsmulti/'.length));
  if (sourcePath === 'games/arcanistsmulti/AudioOutput.java') source = patchAudioOutput(source);
  if (sourcePath === 'games/arcanistsmulti/IntrusiveNodeHashTable.java') source = patchAudioTick(source);
  if (sourcePath === 'games/arcanistsmulti/Bzip2Decoder.java') source = patchBrowserBzip2(source);
  if (sourcePath === 'games/arcanistsmulti/ArcanistsMulti.java') source = patchAudioLoading(source);
  if (sourcePath === 'games/arcanistsmulti/VorbisSample.java') source = patchVorbisTransform(patchVorbisWindows(source));
  if (sourcePath === 'games/arcanistsmulti/SpellProjectile.java') source = patchProjectileHandlers(source);
  source = patchRaster(source, sourcePath);
  source = patchEscapeCustomLevel(source, sourcePath);
  source = patchGeobloxSource(source, sourcePath, loginModulus);
  return patchGameCompatibility(patchSocketWriter(patchLoginEncryption(source, loginModulus)), sourcePath);
}

// Each launch owns its endpoint and reset hook. Hosts supply storage, assets,
// filesystem and presentation; this module owns game protocol and policy.
export function createGameLauncher({game, storage, fetchAsset, diagnostics = {}, online}) {
  const localKickabout = !online && game.internalName === "kickabout";
  const simulate = !online && localSimulations.has(game.internalName);
  const aiPatch = !simulate ? '' : game.internalName === 'arcanistsmulti' ? '-local-ai-v16' : '-local-ai-v11';
  const gamePatchAbi = sourcePatchAbi + aiPatch + (gamePatchSuffix.get(game.internalName) ?? '')
    + (LOBBY_GAMES.has(game.internalName) ? '-contact-prompt-v2' : '');
  const patchAbi = online ? `${gamePatchAbi}-rsa-${online.loginModulus}` : gamePatchAbi;
  const server = createBrowserGameServer({game, storage, fetchAsset, diagnostics, connectRemote: online?.connect});
  let detach = null;
  const configured = new WeakSet();
  return {
    server,
    sourcePatchAbi: patchAbi,
    patchSource: (source, sourcePath) => patchSource(
      localKickabout ? patchKickaboutComputerMatch(source, sourcePath)
        : simulate ? patchLocalSimulation(source, '/' + sourcePath, game.internalName) : source, sourcePath, online?.loginModulus),
    configure(controller, {fileSystem, codeBase, runtimeManifest, sourceIdentity, decoder = globalThis.pako} = {}) {
      detach?.();
      configureApplet(controller, game, {codeBase, simpleMode: !online});
      controller.options.prepareWasmPreparedUpgradesOnly = runtimeManifest?.jvmOptions?.prepareWasmPreparedUpgradesOnly ?? true;
      for (const option of ['wasmHeap', 'denseInstanceFields', 'prepareBeforeMain']) {
        if (game[option] !== undefined) controller.options[option] = game[option];
      }
      if (game.compileWorker !== undefined) {
        controller.options.jit = {...(controller.options.jit || {}), compileWorker: game.compileWorker};
      }
      let stopWarmup;
      const install = () => {
        const jvm = controller.jvm;
        if (configured.has(jvm)) return;
        stopWarmup?.();
        if (game.internalName === "arcanistsmulti") {
          installSpriteRows(jvm);
          installBrowserBzip2(jvm);
          installVorbisTransform(jvm);
          jvm.awtLowLatency = true;
          jvm.eventLoopYieldMs = Math.min(6, jvm.eventLoopYieldMs ?? 6);
          stopWarmup = prepareBattle(jvm);
        }
        jvm.fs = fileSystem;
        installInterpreterOverrides(jvm, game.interpretMethods);
        const prepare = jvm.precompileInitializedClasses?.bind(jvm);
        if (prepare) jvm.precompileInitializedClasses = (options = {}) => prepare({
          ...options, wasm: game.prepareWasm ?? options.wasm,
          preparationPolicy: selectGamePreparationProfile(game,
            sourceIdentity, patchAbi, options.preparationPolicy),
          wasmPreparedUpgradesOnly: options.wasmPreparedUpgradesOnly ?? controller.options.prepareWasmPreparedUpgradesOnly,
        });
        server.install(jvm);
        if (simulate && game.internalName === 'arcanistsmulti') installArcanistsPlanner(jvm, server.observeWizard);
        installBrowserInflater(jvm, decoder);
        installBrowserImageDecoder(jvm);
        installBrowserRuntimeMemory(jvm);
        configured.add(jvm);
      };
      const reset = controller.reset;
      const wrapped = function (...args) {
        const result = reset.apply(this, args);
        if (result?.then) return result.then(value => {install(); return value;});
        install();
        return result;
      };
      controller.reset = wrapped;
      detach = () => {stopWarmup?.(); if (controller.reset === wrapped) controller.reset = reset;};
      install();
    },
    dispose() {detach?.(); detach = null;},
  };
}
