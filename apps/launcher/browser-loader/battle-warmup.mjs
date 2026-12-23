// First-use compilation of these large methods can block the renderer for
// seconds. Resolve names in this build, since export numbers change per applet.
const battleMethods = [
  'SpellProjectile.browserBody_detonate(IIIIZ)V',
  'SpellProjectile.browserBody_updateMotion(IBIIZ)V',
  'SpellProjectile.browserBody_draw(IIII)V',
  'SpellProjectile.applyAreaEffect(IIII)V',
  'SpellProjectile.updateMotion(IBII)V',
  'BattleUnit.draw(III)V',
  'SpellProjectile.draw(III)V',
  'Battle.executeNextAction(ILCameraFollowTarget;)V',
  'Battle.canCastSpell(ILBattleUnit;Z)Z',
  'TextHotspotWidget.drawSpellInfoPanel(IZ)V',
  'BattleScreen.drawPlayerPanels(ZB)V',
  'BattleUnit.buildSprites(IZ)V',
  'BattleScreen.drawTargetingOverlay(III)V',
  'BattleResetHelpers.resetBattleState(I)V',
  'Battle.<init>(ZZIIZ[Ljava/lang/String;II[[I[[I[II[Z)V',
  'BattleScreen.drawPlayerSummary(IIII)I',
  'BattleScreen.drawBattleViewport(ZIIZIII)V',
  'BattleScreen.initializeBattleView(IZ)V',
  'BattleUnit.processTurnStart(I)V',
  'GameDetailsRenderer.drawGameDetails(ZILLobbyGameEntry;I)V',
  'BattleUnit.castTypeSpell(I)V',
  'BattleScreen.drawSpellbookPanel(I)V',
  'DelegatingCanvas.updateBattleTurn(IZ)V',
  'BattleUnit.updateBehaviour(I)V',
  'BattleScreen.updateCamera(ZZ)V',
  'BattleUnit.updateMovement(B)V',
  // These compile together during arena setup and the first turn.
  'BattleScreen.<init>(ZIIZ[Ljava/lang/String;I[[I[[I[IIIZI[Z)V',
  'Battle.generateTerrain(IZ)V',
  'Battle.rasterizeTerrainProfile([IB)V',
  'Battle.placeTerrainDecorations([ILIsaacRandom;B)V',
  'Battle.renderTerrainSprite(Z)V',
  'BattleUnit.initializeAppearance(B)V',
  'SpellProjectile.initializeSprite(I)V',
  'DropdownList.spriteHitsTerrain(IIZLSprite;LIndexedSprite;LBattle;I)Z',
  'BattleScreen.drawScene(IBII)V',
  'BattleScreen.handleKeyboardShortcuts(I)V',
  'BattleScreen.handleBattleInput(I)V',
  'Battle.updateCurrentTurn(B)V',
  'Battle.finishTurn(II)V',
  'AudioShutdownHelpers.drawSideBar(ZI)V',
  'MenuScreen.drawTitleScreen(I)V',
];

// Chromium shares the module's compiled code across worker isolates. Only
// a scratch instance sees the probes. No live heap, objects or host calls.
function warmWorker() {
  self.onmessage = async ({data: {module, pages, names}}) => {
    try {
      const imports = {
        c: {mem: new WebAssembly.Memory({initial: pages, maximum: pages})},
        t: {jx: new WebAssembly.Tag({parameters: ['anyref']}), cap: new WebAssembly.Tag({parameters: []})},
        f: {}, s: {},
      };
      const stop = () => { throw new Error('warmup'); };
      for (const {module: group, name} of WebAssembly.Module.imports(module)) {
        if (group === 's') imports.s[name] = null;
        if (group === 'f') imports.f[name] = stop;
      }
      const instance = await WebAssembly.instantiate(module, imports);
      for (const name of names) {
        // Entering an export forces lazy compilation before it traps on
        // a null receiver or the first stubbed import.
        const fn = instance.exports[name];
        try { fn(...Array(fn.length).fill(null)); } catch {}
      }
    } catch {
      // Older runtimes can have a different memory or import layout.
    } finally { self.postMessage(null); }
  };
}

export function prepareBattle(jvm) {
  let worker, timer;
  function release() {
    clearTimeout(timer);
    worker?.terminate();
    worker = undefined;
  }
  jvm.onClosedWorldModule = (module, world) => {
    release();
    if (typeof Worker !== 'function' || !module) return;
    const names = battleMethods.map(key => world.entries.get(key)?.exportName).filter(Boolean);
    if (!names.length) return;
    const pages = world.runtime.heap.memory.buffer.byteLength / 65536;
    const url = URL.createObjectURL(new Blob(['(' + warmWorker.toString() + ')()'], {type: 'text/javascript'}));
    try {
      const current = worker = new Worker(url);
      timer = setTimeout(release, 60000);
      current.onmessage = current.onerror = () => { if (current === worker) release(); };
      current.postMessage({module, pages, names});
    } catch { release(); }
    finally { URL.revokeObjectURL(url); }
  };
  return () => { release(); delete jvm.onClosedWorldModule; };
}

// A single Java try covering a whole projectile routine otherwise lowers to
// thousands of Wasm handlers, one at each possible throw. Keep the original
// handler around one call. Only constant scratch initializers move with the
// body. The guard and the read of field_G stay ahead of the try.
const projectileBodies = {
  detonate: ['int obfuscationGuard, int targetX, int targetY, int round', 'mi.G'],
  updateMotion: ['int round, byte obfuscationGuard, int targetY, int targetX', 'mi.NA'],
  draw: ['int offsetY, int obfuscationGuard, int offsetX', 'mi.B'],
};

export function patchProjectileHandlers(source) {
  return source.replace(/((?:private )?final void (detonate|updateMotion|draw)\(([^)]*)\) \{)([^]*?)\n    \}/g,
    (method, signature, name, params, content) => {
      const [expected, label] = projectileBodies[name];
      const helper = 'browserBody_' + name;
      if (params !== expected || source.includes(helper)) return method;
      const args = params.split(', ').map(param => param.split(' ')[1]);
      const draw = name === 'draw';
      const flag = draw ? 'int var16' : 'boolean var19';
      const guard = name !== 'detonate' ? '' : `
        if (obfuscationGuard != 6016) {
          return;
        }`;
      const preamble = `
        ${flag} = ${draw ? 'ArcanistsMulti.field_G ? 1 : 0' : '(ArcanistsMulti.field_G)'};${guard}
        try {`;
      // The handler may only read the original arguments and the exception.
      // A new guard, side effect or dependency on a scratch local must opt out.
      const handler = `
        } catch (java.lang.RuntimeException decompiledCaughtParameter0) {
          RuntimeException decompiledCaughtException = decompiledCaughtParameter0;
          ${draw ? 'RuntimeException var4' : 'var5'} = decompiledCaughtException;
          throw CommonUiHelpers.wrapException((Throwable) ${draw ? '((Object) var4)' : '(var5)'}, "${label}(" + ${args.join(" + ',' + ")} + ')');
        }`;
      const start = content.indexOf(preamble);
      if (start < 0 || !content.endsWith(handler)) return method;
      const locals = content.slice(0, start);
      if (!locals.trim().split('\n').every(line => /^\s*\w+(?:\[\])? \w+(?: = (?:null|0|0\.0))?;$/.test(line))) return method;
      const body = content.slice(start + preamble.length, -handler.length);
      // A wrapper must see the same arguments on exceptional exit.
      const arg = '\\b(?:' + args.join('|') + ')\\b';
      if (new RegExp('(?:\\+\\+|--)\\s*' + arg + '|' + arg + '\\s*(?:[+*/%&|^-]?=(?!=)|<<=|>>>=|>>=|\\+\\+|--)').test(body)) return method;
      return `${signature}${draw ? '' : '\n        Object var5;'}${preamble}
          this.${helper}(${args.join(', ')}, ${flag.split(' ')[1]});${handler}
    }

    private final void ${helper}(${params}, ${flag}) {${locals}${body}
    }`;
    });
}
