import test from 'node:test';
import assert from 'node:assert/strict';
import {configureApplet, createGameLauncher, sourcePatchAbi} from '../apps/launcher/browser-loader/loader.mjs';
import {introPreparationPolicy} from '../apps/intro/manifest.mjs';
import {patchGameCompatibility, patchLoginEncryption, patchSocketWriter} from '../apps/launcher/browser-loader/game-source-patches.mjs';

for (const order of ['sourceOffset + index', 'index + sourceOffset']) {
  for (const condition of ['index < length', 'length > index', 'index >= length', 'length <= index']) {
    test(`readable socket writer reaches the endpoint: ${order}, ${condition}`, () => {
      const source = `final class BufferedSocket implements Runnable {
    private OutputStream output;
    final void write(byte[] source, byte guard, int sourceOffset, int length) throws IOException {
        for (int index = 0; ${condition}; index++) {
            this.buffer[this.writePosition] = source[${order}];
        }
    }
    public void run() {}
}`;
      const patched = patchSocketWriter(source);
      assert.ok(patched.includes('this.output.write(source, sourceOffset, length);'));
      assert.ok(!patched.includes('for (int index'));
      assert.equal(patchSocketWriter(patched), patched);
      assert.ok(patched.endsWith('    public void run() {}\n}'));
    });
  }
}

for (const [exponent, modulus] of [['param2','param1'],['exponent','modulus'],['e$1','n_2']]) {
  test(`local RSA selection survives parameter naming: ${exponent}, ${modulus}`, () => {
    const source = `class Buffer {
      void encrypt(final java.math.BigInteger ${modulus}, BigInteger ${exponent}) {
        BigInteger value = new BigInteger(payload);
        byte[] bytes = value.modPow(${exponent}, ${modulus}).toByteArray();
      }
      void verify() { byte[] signature = value.modPow(this.exponent, this.modulus).toByteArray(); }
    }`;
    const patched = patchLoginEncryption(source, '123456789');
    assert.ok(patched.includes(`value.modPow(${exponent}, new java.math.BigInteger("123456789"))`));
    assert.ok(patched.includes('value.modPow(this.exponent, this.modulus)'));
    assert.equal(patchLoginEncryption(patched, '123456789'), patched);
  });
}
test('RSA selection ignores comments, literals, retained verification keys and non-buffer methods', () => {
  const source = `class Verify {
    // void encrypt(BigInteger param1, BigInteger param2) { new BigInteger(bytes).modPow(param2, param1).toByteArray(); }
    String text = "value.modPow(param2, param1)";
    void verify(BigInteger exponent, BigInteger modulus) { value.modPow(exponent, modulus); }
    void retained(BigInteger exponent, BigInteger modulus) {
      byte[] data = new BigInteger(bytes).modPow(this.exponent, this.modulus).toByteArray();
    }
  }`;
  assert.equal(patchLoginEncryption(source, '123'), source);
  assert.throws(() => patchLoginEncryption(source, '123";'), /Invalid browser login modulus/);
});
test('Dungeon Assault selects the browser sprite cache fallback during class initialization', () => {
  const file = 'games/dungeonassault/BufferedRandomAccessFile.java';
  const source = `        try {
          var2 = Class.forName("java.lang.ref.SoftReference");
          field_h = var2.getConstructor(new Class[]{Object.class});
        } catch (ClassNotFoundException classNotFoundException) {
          field_h = null;
        } catch (NoSuchMethodException noSuchMethodException) {
          field_h = null;
        }
        field_g = new FieldValidationState();`;
  const patched = patchGameCompatibility(source, file);
  assert.equal(patched, '        field_h = null;\n        field_g = new FieldValidationState();');
  assert.equal(patchGameCompatibility(patched, file), patched);
});

test('Shattered Plans keeps its ISAAC Random subclass on the browser turn sequence', () => {
  const file = 'games/shatteredplans/IsaacBackedRandom.java';
  const source = `final class IsaacBackedRandom extends java.util.Random {
    protected final int next(int param0) {
        return this.field_f.nextInt(13) >> -param0 + 32;
    }
}`;
  const patched = patchGameCompatibility(source, file);
  assert.match(patched, /public final int nextInt\(\) \{\s*return this\.next\(32\);/);
  assert.equal(patchGameCompatibility(patched, file), patched);
  assert.equal(patchGameCompatibility(source, 'games/other/IsaacBackedRandom.java'), source);
});
test('Zombie Dawn Multiplayer writes the original handshake when the lobby socket connects', () => {
  const file = 'games/zombiedawnmulti/LobbyScreenHelpers.java';
  const source = `        if (AudioServiceHelpers.field_g.field_f != 1) {
        }
        IntroScreen.field_l = IndexedSpriteState.field_i;
        AudioServiceHelpers.field_g = null;`;
  const patched = patchGameCompatibility(source, file);
  assert.match(patched, /SpriteHotspot\.field_h = new BufferedSocket/);
  assert.match(patched, /IntroScreen\.field_l = DialSelectorWidget\.field_cb;/);
  assert.match(patched, /writeHandshakeHeader[\s\S]*flushPackets\(-1, false\)/);
  assert.equal(patchGameCompatibility(patched, file), patched);
  assert.equal(patchGameCompatibility(source, 'games/other/LobbyScreenHelpers.java'), source);
});
const vm = () => ({handleException() {}, jre: Object.fromEntries([
  'java/net/InetAddress','java/net/Socket','java/net/SocketInputStream','java/net/SocketOutputStream',
  'java/util/zip/Inflater','java/awt/Toolkit','java/lang/Runtime',
].map(name => [name, {methods: {}, staticMethods: {}}]))});
const game = {gamecrc: -1254821409, internalName: 'geoblox', server: 'https://example.test/', prepareBeforeMain: false};
test('catalog hosts share parameters without JVM knowledge of FunOrb', () => {
  const controller = {options: {}};
  configureApplet(controller, game, {simpleMode: false, instanceId: 123});
  assert.equal(controller.options.appletParameters.gamecrc, '-1254821409');
  assert.equal(controller.options.appletParameters.simplemode, 'false');
  assert.equal(controller.options.appletParameters.instanceid, '123');
  assert.equal(controller.options.appletCodeBase, game.server);
});
for (const asynchronous of [false, true]) test(`launcher reconnects filesystem and endpoint after ${asynchronous ? 'async' : 'sync'} reset`, async () => {
  const reset = function (value) {this.jvm = vm(); return asynchronous ? Promise.resolve(value) : value;};
  const controller = {options: {}, jvm: vm(), reset};
  const fileSystem = {};
  const launcher = createGameLauncher({game, storage: {}});
  launcher.configure(controller, {fileSystem, decoder: {inflate() {}, inflateRaw() {}}});
  assert.equal(controller.options.prepareBeforeMain, false);
  assert.equal(controller.jvm.fs, fileSystem);
  assert.equal(await controller.reset(17), 17);
  assert.equal(controller.jvm.fs, fileSystem);
  assert.equal(typeof controller.jvm.jre['java/net/Socket'].methods['close()V'], 'function');
  launcher.dispose();
  assert.equal(controller.reset, reset);
});

for (const asynchronous of [false, true]) test(`shared preparation reaches the applet VM after ${asynchronous ? 'async' : 'sync'} reset`, async () => {
  const calls = [];
  const makeVm = () => Object.assign(vm(), {precompileInitializedClasses(options) {calls.push(options); return options;}});
  const reset = function () {this.jvm = makeVm(); return asynchronous ? Promise.resolve() : undefined;};
  const controller = {options: {}, jvm: makeVm(), reset};
  const launcher = createGameLauncher({game: {...game, prepareBeforeMain: true}, storage: {}});
  launcher.configure(controller, {sourceIdentity: 'b168d7edeb104599156b5f908df62dfdc9f3b250',
    runtimeManifest: {jvmOptions: {prepareWasmPreparedUpgradesOnly: true}},
    decoder: {inflate() {}, inflateRaw() {}}});
  assert.equal(sourcePatchAbi, 'catalog-account-server-v15-canvas-cursor');
  const intro = introPreparationPolicy('d1e394b07ecc5cabd0f5a4aa0801bfa3345db13811a5104e0fa85f0720740b98');
  for (let generation = 0; generation < 2; generation++) {
    const ownPolicy = {maxMethods: 12, priorityMethods: ['Render.draw()V']};
    const prepared = controller.jvm.precompileInitializedClasses({preparationPolicy: ownPolicy, wasm: true});
    assert.deepEqual(prepared.preparationPolicy.wasmCalleeMethods, intro.wasmCalleeMethods);
    assert.deepEqual(prepared.preparationPolicy.priorityMethods, [...intro.priorityMethods, 'Render.draw()V']);
    assert.equal(prepared.preparationPolicy.maxMethods, 12);
    assert.equal(prepared.preparationPolicy.entryMethods, undefined);
    assert.equal(prepared.wasmPreparedUpgradesOnly, true);
    assert.equal(prepared.wasm, true);
    assert.deepEqual(ownPolicy.priorityMethods, ['Render.draw()V']);
    if (generation === 0) await controller.reset();
  }
  assert.equal(calls.length, 2, 'one preparation call per VM, without wrapper duplication');
  launcher.dispose();
});

test('archive key requests get a zero key for plain groups and no reply for encrypted ones', async () => {
  const {createBrowserGameServer} = await import('../apps/launcher/browser-loader/browser-game-server.mjs');
  const plain = Uint8Array.of(1, 0, 0, 0, 6, 0, 0, 0, 9, 0x31, 0x41, 0x59, 0x26, 0x53, 0x59);
  const cipher = Uint8Array.of(2, 0, 0, 0, 6, 0, 0, 0, 9, 0xa1, 0x80, 0x19, 0xac, 0xac, 0xf5);
  const fetched = [];
  const server = createBrowserGameServer({game: {internalName: 'crazycrystals', assetRoot: '/a'}, storage: {getItem() {}, setItem() {}},
    fetchAsset: async url => { fetched.push(url); return new Response(url.endsWith('/5-0.bin') ? plain : cipher); }});
  for (const [archive, expected] of [[5, [1, ...Array(16).fill(0)]], [13, []]]) {
    const state = server.createSocket(); state.outboundIsaac = {next: () => 0};
    server.handleAccountPacket(state, 2, Uint8Array.of(archive, 0, 0));
    await state.requestChain;
    assert.deepEqual([...Buffer.concat(state.chunks.map(c => Buffer.from(c)))], expected);
  }
  assert.deepEqual(fetched, ['/a/5-0.bin', '/a/13-0.bin']);
});

test('encrypted-members games consume the unanswered opcode-2 key request as three bytes', async () => {
  const {createBrowserGameServer, ENCRYPTED_MEMBER_DATA} = await import('../apps/launcher/browser-loader/browser-game-server.mjs');
  assert.deepEqual([...ENCRYPTED_MEMBER_DATA].sort(), ['escapevector', 'holdtheline', 'torquing']);
  const data = new Map();
  const server = createBrowserGameServer({game: {internalName: 'torquing'}, storage: {getItem: k => data.get(k), setItem: (k, v) => data.set(k, v)}});
  const state = server.createSocket(); state.outboundIsaac = {next: () => 0};
  const seed = [1, 2, 3, 4]; state.inboundIsaac = new server.Isaac(seed); const client = new server.Isaac(seed);
  // Key request for archive 13 group 0, then a keepalive (opcode 0); the
  // request's fetch is never answered here, so only the keepalive replies.
  state.outgoing.push((2 + client.next()) & 255, 13, 0, 0, (0 + client.next()) & 255);
  server.processAccountPackets(state);
  assert.equal(state.outgoing.length, 0);
  assert.deepEqual([...Buffer.concat(state.chunks.map(c => Buffer.from(c)))], [0]);
});

test('int-array replies lead with kind 0 and echo the request id', async () => {
  const {createBrowserGameServer} = await import('../apps/launcher/browser-loader/browser-game-server.mjs');
  const data = new Map();
  const server = createBrowserGameServer({game: {internalName: 'brickabrac'}, storage: {getItem: k => data.get(k), setItem: (k, v) => data.set(k, v)}});
  for (const requestId of [0, 1, 7]) {
    const state = server.createSocket(); state.outboundIsaac = {next: () => 0};
    server.handleAccountPacket(state, 5, Uint8Array.of(2, 0, requestId));
    assert.deepEqual([...Buffer.concat(state.chunks.map(c => Buffer.from(c)))], [4, 6, 0, requestId, 0, 0, 0, 0]);
  }
});

async function localMultiplayer(internalName = 'zombiedawnmulti') {
  const {createBrowserGameServer} = await import('../apps/launcher/browser-loader/browser-game-server.mjs');
  const data = new Map();
  const storage = {getItem: key => data.get(key), setItem: (key, value) => data.set(key, value)};
  const server = createBrowserGameServer({game: {internalName}, storage});
  const state = server.createSocket();
  state.accountName = 'Test';
  state.playerId = 257n;
  state.outboundIsaac = state.inboundIsaac = {next: () => 0};
  function request(...bytes) {
    state.outgoing.push(...bytes);
    server.processAccountPackets(state);
    assert.equal(state.outgoing.length, 0);
    return server.takeSocketChunks(state).map(chunk => Buffer.from(chunk));
  }
  return {request, data};
}

test('Zombie Dawn Multiplayer supplies a complete first profile and preserves valid settings', async () => {
  const {accountRecordCrc} = await import('../apps/launcher/browser-loader/escape-account-service.mjs');
  const {request, data} = await localMultiplayer();
  const [starter] = request(6, 1, 0);
  // Same v5 profile and CRC as the online server for a new player.
  assert.deepEqual(starter, Buffer.from('0551004b050000ff03ff08ffffffffff3a3b3500000000002c2000000000010b' +
    '00'.repeat(47) + 'aa89bdef', 'hex'));
  const key = 'funorb.account.zombiedawnmulti.test';
  const corrupt = [...starter.subarray(4, -4)];
  corrupt[28] = 13;
  data.set(key, JSON.stringify({preferences: corrupt}));
  assert.deepEqual(request(6, 1, 0), [starter]);
  const invalid = Buffer.from([1, 75, ...corrupt, 0, 0, 0, 0]);
  invalid.writeUInt32BE(accountRecordCrc(invalid.subarray(0, -4)), invalid.length - 4);
  assert.deepEqual(request(6, invalid.length, ...invalid), [], 'invalid partial research count');
  const write = Buffer.from(starter.subarray(2));
  write[0] = 1;
  write[3] = 4;
  assert.deepEqual(request(6, write.length, ...write), [], 'invalid CRC');
  write.writeUInt32BE(accountRecordCrc(write.subarray(0, -4)), write.length - 4);
  assert.deepEqual(request(6, write.length, ...write), [Buffer.from([5, 5, 1, ...write.subarray(-4)])]);
  assert.deepEqual(request(6, 1, 0)[0].subarray(4, -4), write.subarray(2, -4));
  const single = await localMultiplayer('zombiedawn');
  assert.equal(single.request(6, 1, 0)[0][3], 0);
  assert.deepEqual(single.request(9), []);
});

test('Zombie Dawn Multiplayer can enter and leave a local lobby without a gateway', async () => {
  const {request} = await localMultiplayer();
  const id = [0, 0, 0, 0, 0, 0, 1, 1];
  const name = [...Buffer.from('Test')];
  const entry = [
    [14], [10, 9, 23, ...id], [10, 4, 22, 5, 220, 0],
    [10, 29, 5, ...id, ...name, 0, 0, ...name, 0, 0, 0, 0, 0, 5, 220, 0, 0, 0],
    [13, 18, 4, ...Buffer.from('zombiedawnmulti'), 0, 0], [13, 1, 2],
  ].map(bytes => Buffer.from(bytes));
  assert.deepEqual(request(9), entry);
  assert.deepEqual(request(7, 0, 10), [Buffer.from([6, 0, 2, 0, 0])]);
  assert.deepEqual(request(10), [Buffer.of(15)]);
  assert.deepEqual(request(9), entry);
  assert.deepEqual(request(11, 1, 0), [Buffer.of(10, 1, 2)]);
  assert.deepEqual(request(11, 1, 1), [Buffer.of(10, 1, 0)]);
  const hosted = request(11, 4, 4, 2, 132, 4);
  assert.deepEqual(hosted.map(b => b[2]), [6, 4, 18, 8, 20]);
  assert.deepEqual(request(10), [Buffer.of(15)]);
});

test('browser cursor handling skips only the transparent desktop cursor', () => {
  const line = 'component.setCursor(component.getToolkit().createCustomCursor((java.awt.Image) ((Object) new java.awt.image.BufferedImage(1, 1, 2)), new java.awt.Point(0, 0), (String) null));';
  const file = 'games/dungeonassault/AwtCursorController.java';
  assert.equal(patchGameCompatibility(line, file), 'component.setCursor((java.awt.Cursor) null);');
  const custom = line.replace('1, 1, 2', '16, 16, 2');
  assert.equal(patchGameCompatibility(custom, file), custom);
});

test('name prompts validate a snapshot of the typed name in the browser VM', () => {
  for (const [file, field, method] of [
    ['dekobloko/PlayerNamePrompt', 'stringBuilderState0002', 'canAppendDisplayNameCharacter'],
    ['chess/ContactNamePrompt', 'field_Jb', 'canAppendNameCharacter'],
    ['armiesofgielinor/AccountNamePrompt', 'nameBuffer', 'canAppendAccountNameCharacter'],
    ['pixelate/AccountNamePrompt', 'field_Eb', 'canAppendNameChar'],
  ]) {
    const path = 'games/' + file + '.java';
    const cast = `(CharSequence) ((Object) this.${field})`;
    const line = `private StringBuilder ${field}; if (Validator.${method}(c, ${cast}, false))`;
    const patched = patchGameCompatibility(line, path);
    assert.equal(patched, line.replace(cast, `this.${field}.toString()`));
    assert.equal(patchGameCompatibility(patched, path), patched);
    const unrelated = line.replace('StringBuilder', 'String');
    assert.equal(patchGameCompatibility(unrelated, path), unrelated);
  }
});

test('Steel Sentinels advances the invitation list cursor when the room fills', () => {
  const launcher = createGameLauncher({game: {internalName: 'steelsentinels'}});
  const path = 'games/steelsentinels/LoginHandshakeHelpers.java';
  const next = '(SceneWidget) (param1.field_M.next((byte) -34))';
  const source = `while (var4 != null) { var5 = ${next};\n    var5 = var5; }`;
  const fixed = `while (var4 != null) { var4 = ${next}; }`;
  assert.match(launcher.sourcePatchAbi, /invites-v1/);
  assert.equal(launcher.patchSource(source, path), fixed);
  assert.equal(launcher.patchSource(fixed, path), fixed);
  assert.equal(launcher.patchSource(source, 'games/other/LoginHandshakeHelpers.java'), source);
});

test('Steel Sentinels restores the missing template name once before Mission 1 copies it', () => {
  const game = {internalName: 'steelsentinels'};
  const path = 'games/steelsentinels/BattleTerrain.java';
  const source = 'PartInstruction[] array$2 = new PartInstruction[2];\n    stackIn_85_0 = null;';
  const fixed = source.replace('stackIn_85_0', 'array$2[0] = new PartInstruction(NodeHashTable.field_i[-17 + var2[var3]]);\n    stackIn_85_0');
  for (const online of [undefined, {connect() {}, loginModulus: '12345'}]) {
    const launcher = createGameLauncher({game, online});
    assert.match(launcher.sourcePatchAbi, /template-v1/);
    assert.equal(launcher.patchSource(source, path), fixed);
    assert.equal(launcher.patchSource(fixed, path), fixed);
    assert.equal(launcher.patchSource(source, 'games/other/BattleTerrain.java'), source);
  }
});

test('Vertigo 2 keeps the spectator flag with either exported variable declaration', () => {
  const launcher = createGameLauncher({game: {internalName: 'vertigo2'}});
  for (const prefix of ['', 'GameplayScreen ']) {
    const opening = prefix + 'var12 = new GameplayScreen(true, var11, var10, var9 != 0, mode, first, level, length);';
    const patched = launcher.patchSource(opening, 'games/vertigo2/Vertigo2.java');
    assert.ok(patched.startsWith(prefix + 'var12 = new GameplayScreen(false, var11, 0,'));
    assert.ok(patched.endsWith('var12.watchingAi = var10 == -2;'));
  }
});

test('Kickabout uses absolute pitch coordinates in local and online matches', () => {
  const game = {internalName: 'kickabout'};
  const file = 'games/kickabout/AvailabilityCheckRequest.java';
  const source = `final static void updateCapturedPointer(boolean param0, byte param1) {
    if (param0) {
      RankingsScreen.captureMouse(false);
      PlatformTaskState.field_c.requestMouseMove((byte) 68, 240, 320, canvas);
    }
  }
  AvailabilityCheckRequest(String param0) {}`;
  for (const online of [undefined, {connect() {}, loginModulus: '12345'}]) {
    const launcher = createGameLauncher({game, online});
    const patched = launcher.patchSource(source, file);
    assert.match(launcher.sourcePatchAbi, /pitch-pointer/);
    assert.doesNotMatch(patched, /captureMouse|requestMouseMove/);
    assert.ok(patched.includes('ArrayWidgetContainer.field_x = BytePlusOneCommand.field_A;'));
    assert.ok(patched.includes('TutorialCaptionSupport.field_j = ArchiveManager.field_m;'));
    assert.ok(patched.includes('AccountNameCheckState.field_c = RasterGammaSupport.field_a;'));
    assert.ok(patched.endsWith('AvailabilityCheckRequest(String param0) {}'));
    assert.equal(launcher.patchSource(patched, file), patched);
    assert.equal(launcher.patchSource(source, 'games/other/AvailabilityCheckRequest.java'), source);
  }
});

test('Kickabout computer match opening and timed play are isolated to the local client', () => {
  const game = {internalName: 'kickabout'};
  const local = createGameLauncher({game});
  const online = createGameLauncher({game, online: {connect() {}, loginModulus: '12345'}});
  const source = 'final boolean handlePacket(int opcode, CipherPacketBuffer body, int guard) { return false; }';
  assert.match(local.sourcePatchAbi, /local-ai/);
  assert.match(local.patchSource(source, 'Kickabout.java'), /opcode == 64 .*field_b <= 2/);
  assert.match(local.patchSource(source, 'Kickabout.java'), /field_b == 0 .+body.readUnsignedByte/);
  assert.match(local.patchSource(source, 'Kickabout.java'), /startComputerMatch\(10, false, watching\)/);
  assert.match(local.patchSource('CommonGame matchState;', 'MatchScreen.java'), /if \(this.watchingAi\) this.updateComputerTeam\(0\)/);
  assert.equal(online.patchSource(source, 'Kickabout.java'), source);
  assert.equal(local.patchSource(source, 'Other.java'), source);
  const clock = 'CommonGame matchState; this.matchState.processEventQueue((byte) -87); this.matchState.tick(4);';
  assert.match(local.patchSource(clock, 'MatchScreen.java'), /if \(this.localAiMatch\) this.updateComputerTeam\(\);/);
  const buttons = 'var3_int = this.field_c[param0].kind;';
  assert.match(local.patchSource(buttons, 'GameOverView.java'), /var3_int == 11 && .*localAiMatch/);
  assert.equal(online.patchSource(buttons, 'GameOverView.java'), buttons);
  assert.match(local.patchSource(clock, 'MatchScreen.java'), /localAiMatch .*phaseTime == 0/);
  assert.match(local.patchSource(clock, 'MatchScreen.java'), /writeIsaacByte.*242 : 240/);
  assert.equal(online.patchSource(clock, 'MatchScreen.java'), clock);
});

test('Local applet simulations leave the online packet handlers intact', () => {
  const openings = {
    arcanistsmulti: ['ArcanistsMulti', 'if (LoginMessageTable.field_g == 57 ||', 'computerMatch = true'],
    bachelorfridge: ['BachelorFridge', 'if (IncomingGamePacketState.field_a == 14) {', 'initializeBattleInterface'],
    pixelate: ['Pixelate', 'var15.readState((byte) 20, MusicCrossfadeStream.field_o);', 'startNextRound'],
    steelsentinels: ['SteelSentinels', 'if (ArrayWidgetContainer.field_N == 57 ||', 'new GameplayController'],
    tombracer: ['TombRacer', 'final boolean handleGamePacket(int param0, BitPacketBuffer param1, byte param2) {', 'startSinglePlayerMatch'],
    vertigo2: ['Vertigo2', 'new GameplayScreen(true, var11, var10,', 'new GameplayScreen(false'],
    voidhunters: ['VoidHunters', 'private final void handleServerPacket(int param0, int param1) {', 'startOfflineGame'],
  };
  for (const [internalName, [file, original, expected]] of Object.entries(openings)) {
    const game = {internalName};
    const local = createGameLauncher({game});
    const online = createGameLauncher({game, online: {connect() {}, loginModulus: '12345'}});
    const path = `games/${internalName}/${file}.java`;
    assert.ok(local.patchSource(original, path).includes(expected), internalName);
    assert.equal(online.patchSource(original, path), original);
    assert.match(local.sourcePatchAbi, /local-ai/);
    assert.doesNotMatch(online.sourcePatchAbi, /local-ai/);
  }
});

test('Arcanists advances the selection cursor before skipping an opponent', () => {
  const game = {internalName: 'arcanistsmulti'};
  for (const online of [undefined, {connect() {}, loginModulus: '12345'}]) {
    const launcher = createGameLauncher({game, online});
    assert.match(launcher.sourcePatchAbi, /cycle-v1/);
    for (const [slot, op] of [[13, '!='], [12, '==']]) {
      const source = `var10 = (BattleUnit) (stackIn_${slot}_0);\n  if (var10 ${op} var8) {`;
      const file = 'games/arcanistsmulti/BattleScreen.java';
      const fixed = launcher.patchSource(source, file);
      assert.equal(fixed, source.replace('if (', 'var6 = var10;\n  if ('));
      assert.equal(launcher.patchSource(fixed, file), fixed);
    }
  }
});

test('Arcanists retains the next terrain sprite and advances exactly once per checksum', () => {
  const game = {internalName: 'arcanistsmulti'};
  const launcher = createGameLauncher({game, online: {connect() {}, loginModulus: '12345'}});
  const file = 'games/arcanistsmulti/Battle.java';
  const scan = (id, stride) => `scanLoop${id}: while (true) {
    this.round = this.round + 1;
    this.currentPlayer = (this.currentPlayer + ${stride}) % this.playerCount;
    if (this.getUnitByOwner(this.currentPlayer, true) == null) continue scanLoop${id};
    break;
  }`;
  const advance = `final void advanceToNextPlayer(int obfuscationGuard) {
    regionExit1: {
      if (!this.teamMode) { ${scan(2, 1)} }
      else { ${scan(3, 2)} break regionExit1; }
      ${scan(4, 1)}
    }
  }`;
  assert.match(launcher.sourcePatchAbi, /battle-checksums/);
  const patched = launcher.patchSource(advance, file);
  assert.ok(patched.includes(scan(2, 1)));
  assert.ok(patched.includes(scan(3, 2)));
  assert.ok(!patched.includes('scanLoop4'));
  assert.equal(launcher.patchSource(patched, file), patched);
  assert.equal(launcher.patchSource(advance, 'games/other/Battle.java'), advance);
  for (const prefix of ['', 'IndexedSprite ']) {
    const sprite = `${prefix}var20 = SocketConnector.field_j[var4_int];
    var8 = var8 + var20.field_h / 2;`;
    assert.equal(launcher.patchSource(sprite, file), `var5 = SocketConnector.field_j[var4_int];
    var8 = var8 + var5.field_h / 2;`);
  }
});

test('Arcanists AI passes the server seed to BattleScreen and keeps its native terrain and spawns', () => {
  const game = {internalName: 'arcanistsmulti'};
  const local = createGameLauncher({game});
  const online = createGameLauncher({game, online: {connect() {}, loginModulus: '12345'}});
  const opening = `class ArcanistsMulti extends GameApplet {
    if (LoginMessageTable.field_g == 57 ||
    SpriteState.field_z = new BattleScreen(false, 0, 3, false, var4_ref_String__, 0, var5_array, var6, var7, 0, 0, false, 0, var8);
    ScreenSwitchHelpers.switchScreen(LoadingTask.field_d, true, 14, -1);`;
  const patched = local.patchSource(opening, 'ArcanistsMulti.java');
  assert.match(local.sourcePatchAbi, /local-ai-v16/);
  assert.match(patched, /if \(computerMatch\) prepareComputerPlayers\(var5_array, var6\);\s+SpriteState.field_z = new BattleScreen/);
  assert.ok(patched.includes('int seat = spectating ? 0 : 1; seat < localPlayers.length'));
  assert.ok(patched.includes('computerTheme = UiContainer.field_z.readUnsignedByte((byte) 100);'));
  assert.ok(patched.includes('new BattleScreen(false, computerMatch ? computerClock : 0, computerMatch ? computerTheme : 3, false'));
  assert.ok(patched.includes('computerSeed = UiContainer.field_z.readInt(-10674);'));
  assert.ok(patched.includes('var7, computerMatch ? computerSeed : 0, 0, false'));
  assert.ok(patched.includes('ArchiveIndex.updatePlayerCaptions((byte) 121);'));
  assert.ok(patched.includes('if (!screen.field_V.isTurnActive(4)) screen.field_V.beginTurn(winner, (byte) 63, screen.field_J);'));
  assert.ok(patched.includes('ViewControllerHelpers.field_a = !spectating;'));
  assert.ok(patched.includes('StatefulTextPainter.field_w = spectating;'));
  assert.ok(patched.includes('OverlayHelpers.field_b = SpriteState.field_z;'));
  assert.ok(patched.includes('SpriteState.field_z = null;'));
  assert.equal(online.patchSource(opening, 'ArcanistsMulti.java'), opening);
  const tutorial = `WhirlpoolHasher.field_k = 0;
    GradientBarButton.field_O.setSeed(3, true);
    GradientBarButton.field_O.setSeed(39, true);
    GradientBarButton.field_O.generateTerrain(649860712, true);
    GradientBarButton.field_O.clearUnits((byte) -96);
    GradientBarButton.field_O.clearFirstPlayerSlots((byte) 19);
    GradientBarButton.field_O.setSpellSlot(0, 0, -1, 59, 0);
    GradientBarButton.field_O.addUnit((byte) -116, new BattleUnit(0, 707, 365, 0, battle, 0));
    GradientBarButton.field_O.setPlayerCount(4, (byte) -105);`;
  const reset = local.patchSource(tutorial, 'BattleResetHelpers.java');
  assert.ok(reset.includes('boolean computer = GradientBarButton.field_O.playerNames == ArcanistsMulti.localPlayers;'));
  assert.match(reset, /if \(!computer\) \{ .*setSeed.*39, true.*generateTerrain.*?; \}/s);
  assert.ok(reset.includes('if (!computer) GradientBarButton.field_O.clearUnits'));
  assert.match(reset, /if \(!computer\) \{ GradientBarButton.field_O.clearFirstPlayerSlots[^}]*addUnit[^}]*setPlayerCount[^}]*\} else if \(ArcanistsMulti.spectating\)/);
  assert.equal(online.patchSource(tutorial, 'BattleResetHelpers.java'), tutorial);
  const spawn = 'BattleUnit(int unitType, int x, int y, int unitId, Battle battle, int ownerPlayer) {';
  assert.equal(local.patchSource(spawn, 'BattleUnit.java'), spawn);
  assert.equal(online.patchSource(spawn, 'BattleUnit.java'), spawn);
  const water = 'WhirlpoolHasher.resetTutorialUnit(var6, true);';
  assert.match(local.patchSource(water, 'BattleScreen.java'),
    /playerNames != ArcanistsMulti.localPlayers\) WhirlpoolHasher.resetTutorialUnit/);
  assert.equal(online.patchSource(water, 'BattleScreen.java'), water);
  const music = 'if (DelegatingCanvas.field_c[GradientBarButton.field_O.getArenaTheme(-31497) + 1] != null) {';
  assert.ok(local.patchSource(music, 'BattleResetHelpers.java').includes('if (computer) ArcanistsMulti.pendingArenaTrack ='));
  assert.equal(online.patchSource(music, 'BattleResetHelpers.java'), music);
  const load = 'this.loadResources(obfuscationGuard + 15522);';
  assert.match(local.patchSource(load, 'ArcanistsMulti.java'),
    /DelegatingCanvas.field_c\[pendingArenaTrack\] != null[\s\S]*playMusic\(DelegatingCanvas.field_c\[pendingArenaTrack\], 3\);\s+pendingArenaTrack = 0;/);
  assert.equal(online.patchSource(load, 'ArcanistsMulti.java'), load);
  for (const prefix of ['', 'BattleUnit ']) {
    const target = prefix + 'var4 = GradientBarButton.field_O.getUnitByOwner(0, true);';
    const ai = local.patchSource(target, 'ClientIOException.java');
    assert.ok(ai.includes('var2 = game.getUnitByOwner(current, true);'));
    assert.ok(ai.includes('other != null && i != current'));
  }
  const advance = 'final void advanceToNextPlayer(int obfuscationGuard) {';
  assert.match(local.patchSource(advance, 'Battle.java'), /i < this.playerCount; i\+\+/);
});

test('Only built-in applet simulations report their final scores to the local ladder', () => {
  const results = {
    arcanistsmulti: ['ArcanistsMulti', 'class ArcanistsMulti extends GameApplet {'],
    bachelorfridge: ['BattleState', 'final void endMatch(boolean param0, int param1) {'],
    pixelate: ['MatchController', 'private final void tickMultiplayer(int param0) {'],
    steelsentinels: ['GameplayController', 'this.field_e = new int[var3];'],
    tombracer: ['MatchScreen', 'this.matchState.declareWinner(param0, (byte) 119);'],
    vertigo2: ['MatchSession', 'final void finishMatch(byte param0, int param1) {'],
  };
  for (const [internalName, [file, source]] of Object.entries(results)) {
    const game = {internalName};
    const path = 'games/' + internalName + '/' + file + '.java';
    const local = createGameLauncher({game});
    const online = createGameLauncher({game, online: {connect() {}, loginModulus: '12345'}});
    assert.match(local.patchSource(source, path), /242 : .*240/, internalName);
    assert.equal(online.patchSource(source, path), source);
  }
});

test('Void Hunters uses the packed sprite stride for the readable loading screen', () => {
  const local = createGameLauncher({game: {internalName: 'voidhunters'}});
  const input = 'var3 = param1.createSprite(param2.paddedWidth, param2.paddedWidth, param2.pixels, 0, (byte) 64, param2.paddedHeight);';
  const patched = local.patchSource(input, 'games/voidhunters/GetBombletSprayPushMultiplier.java');
  assert.match(patched, /createSprite\(param2.width, param2.width, param2.pixels/);
  assert.match(patched, /setPadding\(param2.xOffset, param2.yOffset/);
});

test('Void Hunters clears background sandbox play before entering the local lobby', () => {
  const local = createGameLauncher({game: {internalName: 'voidhunters'}});
  const patched = local.patchSource('if (-4 == AgeValidator.field_f) {', 'games/voidhunters/VoidHunters.java');
  assert.match(patched, /!MatchingFieldValidator.field_g.networked/);
  assert.match(patched, /MatchingFieldValidator.field_g = null/);
  assert.match(patched, /GetMessageFadetime.field_o = false/);
});

test('Arcanists browser planner queues a direct shot or a walk followed by a shot', async () => {
  const {installArcanistsPlanner} = await import('../apps/launcher/browser-loader/catalog-profiles-generated.mjs');
  const jvm = {jre: {}};
  installArcanistsPlanner(jvm);
  const state = new Int32Array(86).fill(-1);
  state.set([0, 4, 2, 960, 480, 0, 12, -1, 0, 0]);
  state.set([0, 0, 0, 250, 0, 32, 250, 341, 1, 1, 0, 250, 0, 32, 550, 341], 70);
  const mask = new Int8Array(480 * 240).fill(1, 480 * 170);
  const actions = new Int32Array(14);
  const plan = () => jvm.jre.LocalArcPlanner.methods['plan([I[B[I)I'](jvm, null, [state, mask, actions]);
  assert.equal(plan(), 1);
  assert.equal(actions[5], 12);
  assert.ok(actions[6] > 0);
  state[8] = 2;
  assert.equal(plan(), 0, 'fireball still on cooldown');
  state[8] = 0;
  state.set([710, 181], 84);
  for (let y = 100; y < 151; y++) mask.fill(1, y * 480, y * 480 + 148);
  for (let y = 90; y < 170; y++) mask.fill(1, y * 480 + 290, (y + 1) * 480);
  assert.equal(plan(), 2);
  assert.equal(actions[5], 158);
  assert.equal(actions[3], 1);
  assert.ok(actions[6] > 0 && actions[6] <= 51);
  assert.equal(actions[12], 12);
});

test('browser raster patches keep the original paths for clipped or overlapping draws', () => {
  const wizard = createGameLauncher({game: {internalName: 'wizardrun'}});
  const file = 'games/wizardrun/Sprite.java';
  const original = 'void copyOpaqueRows(int[] param0, int[] param1, int param2, int param3, int param4, int param5, int param6, int param7) { original(); }';
  const patched = wizard.patchSource(original, file);
  assert.match(patched, /param6 == 0 && param7 == 0 && param0 != param1/);
  assert.match(patched, /System.arraycopy\(param1, param2, param0, param3, browserCopyCount\)/);
  assert.ok(patched.endsWith(' original(); }'));
  assert.equal(wizard.patchSource(patched, file), patched);
  assert.equal(wizard.patchSource(original, 'games/other/Sprite.java'), original);
});

test('Arcanists resets the cached sky on regeneration and preserves later scene layers', () => {
  const launcher = createGameLauncher({game: {internalName: 'arcanistsmulti'}});
  const file = 'games/arcanistsmulti/BattleScreen.java';
  const scene = `final void renderBackgroundImage(int param0) {}
    private final void drawScene(int param0, byte param1, int param2, int param3) {
      SoftwareRasterizer.clear();
      if (960 < EmailLoginCredentials.field_j) {
        SceneTabbedPanel.field_Tb.drawScaled(var5_intLifetime1, 0, 1280, EmailLoginCredentials.field_j);
      } else {
        SceneTabbedPanel.field_Tb.drawScaled(var5_intLifetime1, var6, 1280, 960);
      }
      drawWater();
    }`;
  const result = launcher.patchSource(scene, file);
  assert.match(result, /renderBackgroundImage\(int param0\) \{\s+skyPixels = null;/);
  assert.match(result, /drawBrowserSky\(var5_intLifetime1, var6\);\s+drawWater/);
  assert.equal(launcher.patchSource(result, file), result);
  const unknown = scene.replace('1280', '1290');
  assert.equal(launcher.patchSource(unknown, file), unknown);
});

test('Arcanists warms only known exports and never passes the live heap to a worker', async t => {
  const {prepareBattle} = await import('../apps/launcher/browser-loader/battle-warmup.mjs');
  const workers = [];
  const previous = globalThis.Worker;
  globalThis.Worker = class {
    constructor() { workers.push(this); }
    postMessage(data) { this.message = data; }
    terminate() { this.closed = true; }
  };
  t.after(() => {
    if (previous === undefined) delete globalThis.Worker;
    else globalThis.Worker = previous;
  });
  const jvm = {};
  const dispose = prepareBattle(jvm);
  t.after(dispose);
  const module = new WebAssembly.Module(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0));
  const world = {entries: new Map(), runtime: {heap: {memory: new WebAssembly.Memory({initial: 3})}}};
  jvm.onClosedWorldModule(module, world);
  assert.equal(workers.length, 0);
  world.entries.set('BattleUnit.draw(III)V', {exportName: 'm101'});
  world.entries.set('Other.draw(III)V', {exportName: 'm102'});
  jvm.onClosedWorldModule(module, world);
  assert.deepEqual(workers[0].message, {module, pages: 3, names: ['m101']});
  workers[0].onmessage();
  assert.ok(workers[0].closed);
  jvm.onClosedWorldModule(module, world);
  dispose();
  assert.ok(workers[1].closed);
  assert.equal(jvm.onClosedWorldModule, undefined);
});

test('Arcanists full-map scans poll the scheduler at row boundaries only', () => {
  const {patchSource} = createGameLauncher({game: {internalName: 'arcanistsmulti'}});
  const file = 'games/arcanistsmulti/Battle.java';
  const src = `private final void drawThemeBackground(byte param0) {
        int var7 = stackIn_49_0;
        int var7Lifetime2 = stackIn_72_0;
        int var8Lifetime1 = 0;
    }
    private final void copyMaskRegion(int y, IndexedSprite mask, IndexedSprite shape, int x, int obfuscationGuard) {
        int var18 = var12;
    }
    private final void other() {
        int var18 = var12;
    }`;
  const result = patchSource(src, file);
  assert.equal(result.match(/Thread.currentThread\(\)/g)?.length, 4);
  assert.equal(result.replace(/if \(\(var\w+ & (?:31|63)\) == 0\) Thread.currentThread\(\);\s+/g, ''), src);
  assert.equal(patchSource(result, file), result);
});
