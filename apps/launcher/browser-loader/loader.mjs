import {localSimulations, patchLocalSimulation} from './local-computer.mjs';
import {selectGamePreparationProfile} from './preparation-profile.mjs';
import {createBrowserGameServer, LOBBY_GAMES, LOGIN_MODULUS} from './browser-game-server.mjs';
import {patchKickaboutComputerMatch, patchLoginEncryption, patchSocketWriter, selectGameSources, patchGameCompatibility, patchGeobloxSource} from './game-source-patches.mjs';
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
  ['vertigo2', '-spectator-v1'], ['arcanistsmulti', '-battle-checksums-v1-cycle-v1'], ['kickabout', '-pitch-pointer-v1'],
  ['orbdefence', '-wave-labels-v1'], ['shatteredplans', '-isaac-v1'], ['zombiedawnmulti', '-lobby-login-v1']]);
export {selectGameSources, configureApplet};
export {resolveOnlineGame} from './online-game-endpoint.mjs';
export function patchSource(source, sourcePath, loginModulus = LOGIN_MODULUS) {
  source = patchEscapeCustomLevel(source, sourcePath);
  source = patchGeobloxSource(source, sourcePath, loginModulus);
  return patchGameCompatibility(patchSocketWriter(patchLoginEncryption(source, loginModulus)), sourcePath);
}

// Practice engines don't have a multiplayer podium. Keep both actions in
// the browser's top layer so they're available in fullscreen and by keyboard.
function showLocalResult(result, rematch, leave) {
  const dialog = document.createElement('dialog');
  const title = document.createElement('strong');
  title.textContent = ['You won', 'You lost', 'Draw', 'Match over'][result - 240];
  dialog.setAttribute('aria-label', title.textContent);
  dialog.style.cssText = 'background:#112338;color:white;border:1px solid #6c94b8;border-radius:12px;padding:20px;text-align:center;font:18px system-ui;box-shadow:0 12px 40px #0008';
  const actions = document.createElement('div');
  actions.style.cssText = 'display:flex;flex-wrap:wrap;justify-content:center;gap:10px;margin-top:16px';
  for (const [label, action] of [['Return to lobby', leave], ['Offer rematch', rematch]]) {
    const button = document.createElement('button');
    button.textContent = label;
    button.style.cssText = 'cursor:pointer;color:white;border:1px solid #84aecf;border-radius:6px;padding:10px 16px;font:600 15px system-ui';
    button.style.background = action === rematch ? '#1169a5' : '#263e55';
    button.onclick = action;
    actions.append(button);
  }
  dialog.append(title, actions);
  dialog.oncancel = leave;
  (document.fullscreenElement || document.body).append(dialog);
  dialog.showModal();
  return () => {
    dialog.close();
    dialog.remove();
  };
}

// Each launch owns its endpoint and reset hook. Hosts supply storage, assets,
// filesystem and presentation; this module owns game protocol and policy.
export function createGameLauncher({game, storage, fetchAsset, diagnostics = {}, online}) {
  const localKickabout = !online && game.internalName === "kickabout";
  const simulate = !online && localSimulations.has(game.internalName);
  const localChess = !online && game.internalName === 'chess';
  const aiPatch = simulate || localChess ? '-local-ai-v10' : '';
  const gamePatchAbi = sourcePatchAbi + aiPatch + (gamePatchSuffix.get(game.internalName) ?? '')
    + (LOBBY_GAMES.has(game.internalName) ? '-contact-prompt-v2' : '');
  const patchAbi = online ? `${gamePatchAbi}-rsa-${online.loginModulus}` : gamePatchAbi;
  const server = createBrowserGameServer({game, storage, fetchAsset, diagnostics, connectRemote: online?.connect,
    showLocalResult: simulate && typeof document !== 'undefined' ? showLocalResult : undefined});
  let detach = null;
  const configured = new WeakSet();
  return {
    server,
    sourcePatchAbi: patchAbi,
    patchSource: (source, sourcePath) => patchSource(
      localKickabout ? patchKickaboutComputerMatch(source, sourcePath)
        : simulate || localChess ? patchLocalSimulation(source, '/' + sourcePath, game.internalName) : source, sourcePath, online?.loginModulus),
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
      const install = () => {
        const jvm = controller.jvm;
        if (configured.has(jvm)) return;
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
      detach = () => {if (controller.reset === wrapped) controller.reset = reset;};
      install();
    },
    dispose() {detach?.(); detach = null;},
  };
}
