import {patchMenuBackgrounds, patchSpriteRows} from './sprite-rows.mjs';
import {patchColourBuckets, patchTerrain} from './terrain-rows.mjs';

// Select the byte-buffer RSA operation by its typed parameters and serialization
// shape. Parameter spellings change as readable exports improve. JS5 signature
// verification uses retained keys and must keep the original modulus.
export function patchLoginEncryption(source, modulus) {
  if (!/^\d+$/.test(modulus)) throw new Error("Invalid browser login modulus");
  // Preserve offsets while excluding literals/comments from structural matches.
  const code = source.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,
    text => text.replace(/[^\r\n]/g, ' '));
  const methods = /\bvoid\s+[A-Za-z_$][\w$]*\s*\(([^(){};]*)\)\s*(?:throws\s+[\w.$,\s]+)?\{/g;
  const edits = [];
  for (let method; (method = methods.exec(code));) {
    const end = closingBrace(code, methods.lastIndex - 1);
    if (end < 0) return source;
    const parameters = new Set([...method[1].matchAll(/(?:^|,)\s*(?:final\s+)?(?:java\.math\.)?BigInteger\s+([A-Za-z_$][\w$]*)\s*(?=,|$)/g)].map(match => match[1]));
    const bodyStart = methods.lastIndex;
    methods.lastIndex = end + 1;
    if (parameters.size < 2) continue;
    const body = code.slice(bodyStart, end);
    if (!/\bnew\s+(?:java\.math\.)?BigInteger\s*\(/.test(body) || !/\.\s*toByteArray\s*\(\s*\)/.test(body)) continue;
    const calls = /\.\s*modPow\s*\(\s*([A-Za-z_$][\w$]*)\s*,\s*([A-Za-z_$][\w$]*)\s*\)/g;
    for (const call of body.matchAll(calls)) {
      if (call[1] === call[2] || !parameters.has(call[1]) || !parameters.has(call[2])) continue;
      const argumentStart = call.index + call[0].lastIndexOf(call[2]);
      edits.push({start: bodyStart + argumentStart, end: bodyStart + argumentStart + call[2].length});
    }
  }
  for (const {start, end} of edits.reverse()) source = source.slice(0, start) + `new java.math.BigInteger("${modulus}")` + source.slice(end);
  return source;
}

// Buffered socket writers normally hand the buffer to a SignLink thread. The
// browser endpoint can accept it immediately. Select by the writer's byte-copy
// shape, deriving the argument order from that copy (it varies by game).
export function patchSocketWriter(source) {
  if (!/implements Runnable/.test(source)) return source;
  const output = /private (?:java\.io\.)?OutputStream (\w+);/.exec(source)?.[1];
  if (!output) return source;
  const headers = /    (?:final )?void \w+\([^\n]*byte\[\][^\n]*\) throws IOException \{/g;
  let result = "", cursor = 0, match;
  while ((match = headers.exec(source))) {
    const signature = match[0];
    const end = closingBrace(source, headers.lastIndex - 1);
    if (end < 0) return source;
    const body = source.slice(headers.lastIndex, end);
    headers.lastIndex = end + 1;
    const parameters = new Map([...signature.matchAll(/\b(byte\[\]|int|boolean|byte)\s+([A-Za-z_$][\w$]*)\s*(?=[,)])/g)]
      .map(match => [match[2], match[1]]));
    const copy = /this\.\w+\[this\.\w+\] = ([A-Za-z_$][\w$]*)\[([A-Za-z_$][\w$]*) \+ ([A-Za-z_$][\w$]*)\];/.exec(body);
    if (!copy) continue;
    const bytes = copy[1];
    if (parameters.get(bytes) !== 'byte[]') continue;
    const offset = parameters.get(copy[2]) === 'int' ? copy[2] : copy[3];
    const counter = offset === copy[2] ? copy[3] : copy[2];
    if (parameters.get(offset) !== 'int' || parameters.has(counter)) continue;
    // The counter is local; offset and limit are int parameters. This works
    // for readable names as well as the older paramN/varN exports, and for
    // both bounded for-loops and while-loops with an explicit exit.
    const escape = name => name.replace(/[$]/g, '\\$&');
    const limit = [...parameters].find(([name, type]) => type === 'int' && name !== offset && (
      new RegExp(`\\b${escape(counter)}\\s*(?:>=|<)\\s*${escape(name)}\\b`).test(body) ||
      new RegExp(`\\b${escape(name)}\\s*(?:<=|>)\\s*${escape(counter)}\\b`).test(body)
    ))?.[0];
    if (!limit) continue;
    result += source.slice(cursor, match.index) + `${signature}\n        this.${output}.write(${bytes}, ${offset}, ${limit});\n    }`;
    cursor = end + 1;
  }
  return result + source.slice(cursor);
}

function closingBrace(source, start) {
  let depth = 0, quote = null, comment = null;
  for (let i = start; i < source.length; i++) {
    const c = source[i], next = source[i + 1];
    if (comment === "line") { if (c === "\n") comment = null; continue; }
    if (comment === "block") { if (c === "*" && next === "/") {comment = null; i++;} continue; }
    if (quote) { if (c === "\\") i++; else if (c === quote) quote = null; continue; }
    if (c === "/" && next === "/") {comment = "line"; i++; continue;}
    if (c === "/" && next === "*") {comment = "block"; i++; continue;}
    if (c === '"' || c === "'") {quote = c; continue;}
    if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return i;
  }
  return -1;
}

// A game may ship typed native declarations also present as generic fallback
// stubs. Compiling both lets the fallback erase the game's method signatures.
export function selectGameSources(files, gameId) {
  const prefix = `games/${gameId}/`;
  const gameClasses = new Set(files.filter(file => file.startsWith(prefix) && file.endsWith(".java")).map(file => file.slice(prefix.length)));
  return files.filter(file => file.endsWith(".java") && (
    file.startsWith(prefix) ||
    (file.startsWith("stubs/src/") && !gameClasses.has(file.slice("stubs/src/".length)))
  ));
}

function patchArcanistsBattle(source) {
  // nf.a([ILjd;B)V stores the next decoration in slot 5 at offset 1337.
  // Splitting that local leaves the previous sprite in use on the next pass,
  // changing terrain collisions, spawn positions and the very first checksum.
  source = source.replace(/(?:IndexedSprite )?var20 = SocketConnector\.field_j\[var4_int\];(\s+)var8 = var8 \+ var20\.field_h \/ 2;/,
    'var5 = SocketConnector.field_j[var4_int];$1var8 = var8 + var5.field_h / 2;');

  // nf.c(I)V has one free-for-all scan at offsets 115–160. Some exports
  // emit it both inside the non-team branch and again after the branches.
  const start = source.indexOf('final void advanceToNextPlayer(');
  if (start < 0) return source;
  const body = source.slice(start, closingBrace(source, source.indexOf('{', start)));
  const scans = [...body.matchAll(/(scanLoop\d+): while \(true\) \{/g)].map(match => {
    const end = closingBrace(body, match.index + match[0].length - 1) + 1;
    const loop = body.slice(match.index, end).replaceAll(match[1], 'scan').replace(/\s+/g, ' ');
    return {index: match.index, end, loop};
  }).filter(({loop}) => loop.includes('(this.currentPlayer + 1) % this.playerCount'));
  if (scans.length !== 2 || scans[0].loop !== scans[1].loop) return source;
  return source.slice(0, start + scans[1].index).trimEnd() + source.slice(start + scans[1].end);
}

// Void Hunters trims transparent PNG borders before uploading sprites. Its
// software-renderer conversion uses the logical canvas size against the smaller
// cropped buffer. Upload the cropped rectangle and retain its four margins.
export function patchGameCompatibility(source, sourcePath) {
  if (sourcePath === 'games/arcanistsmulti/Battle.java') return patchArcanistsBattle(source);
  if (sourcePath === 'games/arcanistsmulti/BattleScreen.java') {
    // le.q(I)Lml; reads the cursor from slot 6 at offset 81 and stores
    // its successor back at 114. The split local left every rejected unit
    // pointing back to itself when cycling through the player's summons.
    return source.replace(/(var10 = \(BattleUnit\) \(stackIn_\d+_0\);)(\s+)(?=if \(var10 [!=]= var8\))/,
      '$1$2var6 = var10;$2');
  }
  if (sourcePath === 'games/kickabout/AvailabilityCheckRequest.java') {
    // Kickabout's desktop capture loop adds the distance from (320, 240)
    // every tick and warps the OS pointer back there. Browser Robot can only
    // synthesize an event. AWT already supplies absolute canvas coordinates.
    const signature = 'final static void updateCapturedPointer(boolean param0, byte param1) {';
    const start = source.indexOf(signature);
    if (start < 0) return source;
    const body = start + signature.length;
    const end = closingBrace(source, body - 1);
    if (end < 0 || !source.slice(body, end).includes('.requestMouseMove(')) return source;
    return source.slice(0, body) + `
        ClassNameSupport.field_a = param0;
        ArrayWidgetContainer.field_x = BytePlusOneCommand.field_A;
        TutorialCaptionSupport.field_j = ArchiveManager.field_m;
        AccountNameCheckState.field_c = FootballerAgent.field_p;
        RasterGammaSupport.field_a = WidgetContainer.field_A;
        TrinketIcon.field_yb = HighScoreSubmission.field_q;
        TabStrip.field_Eb = ReceivedAuctionItem.field_y;
        // A quick click can start and finish between two pitch updates.
        // Aim at its press location for that tick, then resume live tracking.
        if (param0 && RasterGammaSupport.field_a != 0) {
          ArrayWidgetContainer.field_x = TrinketIcon.field_yb;
          TutorialCaptionSupport.field_j = TabStrip.field_Eb;
          AccountNameCheckState.field_c = RasterGammaSupport.field_a;
        }
        if (param0 && AccountNameCheckState.field_c == 1) {
          if (TutorialCaptionSupport.field_k < 6) TutorialCaptionSupport.field_k += 2;
        } else if (TutorialCaptionSupport.field_k > 0) {
          TutorialCaptionSupport.field_k -= 2;
        }
    ` + source.slice(end);
  }
  // The browser VM lacks StringBuilder's CharSequence metadata. Lobby
  // prompts only read the name when validating the next typed character.
  if (source.includes('canAppend') && source.includes('StringBuilder')) {
    source = source.replace(/(\.canAppend\w*NameChar\w*\([^;\n]*?)\(CharSequence\) \(\(Object\) this\.(\w+)\)/g,
      (match, prefix, field) => source.includes('StringBuilder ' + field + ';') ? prefix + 'this.' + field + '.toString()' : match);
  }
  // The applet canvas has no native transparent cursor. Building the desktop
  // cursor would block the browser VM on java.awt.Point during a screen change.
  if (source.includes('createCustomCursor')) {
    source = source.replace(/(\w+)\.setCursor\(\1\.getToolkit\(\)\.createCustomCursor\(\(java\.awt\.Image\) \(\(Object\) new java\.awt\.image\.BufferedImage\(1, 1, 2\)\), new java\.awt\.Point\(0, 0\), \(String\) null\)\);/g,
      '$1.setCursor((java.awt.Cursor) null);');
  }
  if (sourcePath === 'games/zombiedawnmulti/LobbyScreenHelpers.java') {
    // Restore ee.a(ZZ)Z's socket handshake from the original class, offsets 72–182.
    return source.replace(`        if (AudioServiceHelpers.field_g.field_f != 1) {
        }
        IntroScreen.field_l = IndexedSpriteState.field_i;`, `        if (AudioServiceHelpers.field_g.field_f == 1) {
          try {
            SpriteHotspot.field_h = new BufferedSocket((java.net.Socket) AudioServiceHelpers.field_g.field_d, ViewportController.field_m);
            TextValidationFailure.field_a.position = 0;
            StatusAndMeshHelpers.field_e.position = 0;
            PacketBuffer.field_k = ChatPromptHelpers.field_e = CheckboxPainter.field_d = param0 ? -2 : -1;
            IntroScreen.field_l = DialSelectorWidget.field_cb;
            AlignedIconLabel.writeHandshakeHeader(PlayerProfile.field_q, TextValidationFailure.field_a,
                BitPackedArrayHelpers.field_b, TabbedPane.field_Hb, (byte) -124);
            PowerupProgressCard.flushPackets(-1, false);
          } catch (java.io.IOException failure) {
            IntroScreen.field_l = IndexedSpriteState.field_i;
          }
          if (ZombieDawnMulti.field_E) IntroScreen.field_l = IndexedSpriteState.field_i;
        } else {
          IntroScreen.field_l = IndexedSpriteState.field_i;
        }`);
  }
  if (sourcePath === 'games/bachelorfridge/TextureRectangle.java') {
    // The browser VM can't suspend a static initializer for Class.forName.
    // Use the strong-reference cache path selected by both catch blocks.
    return source.replace(/        try \{\r?\n          var2 = Class\.forName\("java\.lang\.ref\.SoftReference"\);[\s\S]*?catch \(java\.lang\.NoSuchMethodException [^)]+\) \{[^{}]*?field_g = null;\s*return;\s*\}/,
      '        field_g = null;');
  }
  if (sourcePath === 'games/dungeonassault/BufferedRandomAccessFile.java') {
    // Use the client's strong-reference fallback in the browser sprite cache.
    return source.replace(/        try \{\r?\n          var2 = Class\.forName\("java\.lang\.ref\.SoftReference"\);[\s\S]*?catch \(NoSuchMethodException noSuchMethodException\) \{\r?\n          field_h = null;\r?\n        \}/,
      '        field_h = null;');
  }
  if (sourcePath === 'games/steelsentinels/LoginHandshakeHelpers.java') {
    // When the room fills, resetChildLayouts hides the invitation list. The
    // older export stores next() in a different local from the loop test.
    return source.replace(/var5 = (\(SceneWidget\) \(param1\.field_M\.next\(\(byte\) -34\)\));\s*var5 = var5;/,
      'var4 = $1;');
  }
  if (sourcePath === 'games/steelsentinels/BattleTerrain.java') {
    // Older exports dropped the name instruction from the two-entry template.
    // The following branch fills slot 1. ArticulatedPart copies both slots.
    return source.replace(/(PartInstruction\[\] array\$2 = new PartInstruction\[2\];)(\s+)(?=stackIn_85_0 = null;)/,
      '$1$2array$$2[0] = new PartInstruction(NodeHashTable.field_i[-17 + var2[var3]]);$2');
  }
  if (sourcePath === 'games/orbdefence/DefenceGameView.java') {
    // The export dropped these seven stores from nk.a(IZ)V, offsets 2582–2624.
    // The first gameplay frame formats boss labels using this array.
    return source.replace(`        array$0 = new String[13];
        stackIn_140_0 = array$0;`, `        array$0 = new String[13];
        array$0[0] = AccountCreationResultPanel.field_gb;
        array$0[1] = GameSocketAndNoticeTextSupport.field_a;
        array$0[2] = IsaacRandom.field_f;
        array$0[3] = NameSuggestionsPanel.field_A;
        array$0[4] = IsaacRandom.field_g;
        array$0[5] = ClientFontResources.field_f;
        array$0[6] = DefaultWidgetThemeSupport.field_a;
        stackIn_140_0 = array$0;`);
  }
  if (sourcePath === 'games/shatteredplans/IsaacBackedRandom.java') {
    // The browser Random shim implements nextInt directly. Native Random
    // delegates to next(32), so keep this subclass's ISAAC sequence explicit.
    const signature = '    protected final int next(int param0) {';
    if (source.includes('public final int nextInt()')) return source;
    return source.replace(signature, `    public final int nextInt() {
        return this.next(32);
    }

${signature}`);
  }
  if (sourcePath === 'games/armiesofgielinor/EffectPresentation.java') {
    // The readable export lost tb.a(ZI)Z's successful socket branch. Restore
    // the original JAR's offsets 68..156 (SHA-256 97a2342b166f8d22259eda3e84cd04f30861ea8978d676164e913ccb146f1afa).
    // Without it, login opens sockets but never sends the connection header.
    return source.replace(`        if (AccountRegistrationForm.field_J.status != 1) {
        }
        SpectateRoomRequestSupport.connectionState = DirectByteStorage.field_o;`, `        if (AccountRegistrationForm.field_J.status == 1) {
          try {
            MoveAttackRequest.sessionSocket = new BufferedSocket((java.net.Socket) AccountRegistrationForm.field_J.result, ScoreLeaderboardRequest.field_n);
            CipherPacketBuffer incoming = ByteStorage.incomingPacket;
            EmailValidator.outgoingPacket.position = 0;
            SpectateRoomRequestSupport.connectionState = AccountHandshakeStateSupport.field_a;
            incoming.position = 0;
            QuickChatCommandDefinition.thirdPreviousOpcode = PrintCoatConsoleCommand.secondPreviousOpcode = TurnTimerDial.previousOpcode = param0 ? -2 : -1;
            ChatMessageWriteSupport.writeSessionHandshakeRecord(MusicPatch.field_t, false, CampaignRewardPreview.field_d, EmailValidator.outgoingPacket, SpriteDropdownMenu.field_v);
            SessionIoSupport.flushSessionPacketsWithIntGuard(83, -1);
          } catch (java.io.IOException failure) {
            SpectateRoomRequestSupport.connectionState = DirectByteStorage.field_o;
          }
          if (ArmiesOfGielinor.obfuscationControl) SpectateRoomRequestSupport.connectionState = DirectByteStorage.field_o;
        } else {
          SpectateRoomRequestSupport.connectionState = DirectByteStorage.field_o;
        }`);
  }
  if (sourcePath === 'games/armiesofgielinor/MovementPresentation.java') {
    // Older cloned heaps incorrectly allocate primitive rows for a partially
    // dimensioned int[][][]. Explicit reference-array allocations preserve
    // the null leaf rows that the client subsequently fills with int[].
    return source.replace('BestScoreStrategy.unitAnimationVariants = new int[var2][var3][];',
      `BestScoreStrategy.unitAnimationVariants = new int[var2][][];
            for (int browserRow = 0; browserRow < var2; browserRow++) {
                BestScoreStrategy.unitAnimationVariants[browserRow] = new int[var3][];
            }`);
  }
  if (sourcePath === 'games/armiesofgielinor/CampaignMenu.java') {
    // The original stores a boolean with bastore into a boolean array.
    return source.replace('((byte[]) (var3))[var4.entryId] = (byte) (var4.selectable ? 1 : 0);',
      '((boolean[]) (var3))[var4.entryId] = var4.selectable;');
  }
  if (sourcePath === 'games/armiesofgielinor/GameplayController.java') {
    // The results screen's rematch button returns pointer action 24.
    // Use the same command and guard as the in-game rematch menu.
    return source.replace(`            if (param0 == 24) {
              this.requestReturnToLobby((byte) 108);
              return;
            }`, `            if (param0 == 24) {
              this.requestRematch(122);
              return;
            }`);
  }
  // wba.C was renamed in the readable catalog. The pixel buffer excludes
  // transparent borders, so upload its actual stride and restore the offsets.
  if (sourcePath === 'games/voidhunters/GetBombletSprayPushMultiplier.java') {
    return source.replace(
      'var3 = param1.createSprite(param2.paddedWidth, param2.paddedWidth, param2.pixels, 0, (byte) 64, param2.paddedHeight);',
      `var3 = param1.createSprite(param2.width, param2.width, param2.pixels, 0, (byte) 64, param2.height);
          var3.setPadding(param2.xOffset, param2.yOffset,
              param2.paddedWidth - param2.width - param2.xOffset,
              param2.paddedHeight - param2.height - param2.yOffset);`,
    );
  }
  if (sourcePath !== 'games/voidhunters/wba.java') return source;
  return source.replace(
    'var3 = param1.a(param2.field_m, param2.field_m, param2.field_r, 0, (byte) 64, param2.field_n);',
    `var3 = param1.a(param2.field_q, param2.field_q, param2.field_r, 0, (byte) 64, param2.field_p);
            var3.a(param2.field_k, param2.field_l,
                param2.field_m - param2.field_q - param2.field_k,
                param2.field_n - param2.field_p - param2.field_l);`,
  );
}

export function patchGeobloxSource(source, sourcePath, modulus) {
    source = patchSolidPanelTiles(source, sourcePath);
    source = patchGeobloxSubstreamCursor(source, sourcePath);
    if (sourcePath === "games/geoblox/ba.java") {
      source = source.replace(
        /    final void a\(int param0, int param1, int param2, byte\[\] param3\) throws IOException \{[\s\S]*?\n    final int c\(/,
        `    final void a(int param0, int param1, int param2, byte[] param3) throws IOException {
        if (!this.field_f) {
            this.field_a.write(param3, param1, param2);
        }
    }

    final int c(`,
      );
    }
    if (sourcePath === "games/geoblox/ge.java") {
      source = source.replace(
        "gj.field_s = ph.field_i.a(vg.field_a, gh.field_z, false);",
        `gj.field_s = new cb();
                      java.net.Socket embeddedSocket = new java.net.Socket(gh.field_z, vg.field_a);
                      gj.field_s.field_b = embeddedSocket;
                      gj.field_s.field_a = 1;`,
      );
    }
    // The stock modulus is shared by login encryption and JS5 signature
    // verification. Patch only the three login call sites: changing vl.field_l
    // globally would make the original signed cache master index unverifiable.
    if (
      sourcePath === "games/geoblox/uk.java" ||
      sourcePath === "games/geoblox/pf.java"
    ) {
      source = source.replaceAll(
        "el.a(false, fc.field_d, fj.field_q, ld.field_c, vl.field_l);",
        `el.a(false, fc.field_d, fj.field_q, ld.field_c, new java.math.BigInteger("${modulus}"));`,
      );
    }
  return source;
}

// A nine-slice center can be a single opaque pixel. Filling its clipped area
// preserves the tiled result without thousands of virtual sprite calls.
export function patchSolidPanelTiles(source, sourcePath) {
  if (sourcePath !== 'games/geoblox/ma.java' || source.includes('deko-solid-panel-tile')) return source;
  const anchor = '                              vb.b(var16, var18, var17, var19);\n                              var20 = var14;';
  if (source.split(anchor).length !== 2) return source;
  return source.replace(anchor, `                              vb.b(var16, var18, var17, var19);
                              // deko-solid-panel-tile: retain the general path for subclasses and trimmed sprites.
                              if (param5[4].getClass() == dm.class &&
                                  param5[4].field_s == 1 && param5[4].field_o == 1 &&
                                  param5[4].field_r == 1 && param5[4].field_m == 1 &&
                                  param5[4].field_u == 0 && param5[4].field_p == 0 &&
                                  param5[4].field_v != null && param5[4].field_v.length == 1 &&
                                  var12 >= 0 && var14 >= 0 && var13 >= var12 && var15 >= var14) {
                                if (param5[4].field_v[0] != 0) {
                                  vb.a(var12, var14, var13 - var12, var15 - var14, param5[4].field_v[0]);
                                }
                                vb.b(hd.field_I);
                                break L20;
                              }
                              var20 = var14;`);
}

// Keep packet decoding independently compilable before the result class has
// initialized. The wrapper retains the original result-allocation boundary.
// Kept separate from the registered patch set until browser validation.
export function patchGeobloxPcmLoop(source, sourcePath) {
  if (sourcePath !== 'games/geoblox/ua.java' || source.includes('dekoDecodePackets')) return source;
  const signature = '    final gd a(int[] param0) {';
  const start = source.indexOf(signature);
  if (start < 0 || source.indexOf(signature, start + 1) >= 0) return source;
  const end = closingBrace(source, start + signature.length - 1);
  if (end < 0) return source;
  const original = source.slice(start, end + 1);
  const completion = `            this.field_C = null;
            var12 = this.field_E;
            this.field_E = null;
            return new gd(this.field_q, var12, this.field_I, this.field_n, this.field_A);`;
  if (original.split(completion).length !== 2 || original.split('return null;').length !== 3) return source;
  const helper = original.replace(signature, '    final boolean dekoDecodePackets(int[] param0) {')
    .replace('        byte[] var12;\n', '')
    .replace(completion, '            return true;')
    .replaceAll('return null;', 'return false;');
  const wrapper = `${signature}
        if (!this.dekoDecodePackets(param0)) return null;
        this.field_C = null;
        byte[] var12 = this.field_E;
        this.field_E = null;
        return new gd(this.field_q, var12, this.field_I, this.field_n, this.field_A);
    }`;
  return source.slice(0, start) + wrapper + '\n\n' + helper + source.slice(end + 1);
}

// Experimental until constrained browser validation passes. Keep the existing
// decoder/cache and finish every track before advancing the loading stage.
export function patchGeobloxIncrementalMusic(source, sourcePath) {
  if (source.includes('deko-incremental-music')) return source;
  if (sourcePath === 'games/geoblox/Geoblox.java') {
    const call = '            jg.a(wj.field_F, (byte) 80, ah.field_c, fe.field_a, cd.field_m);';
    if (source.split(call).length !== 2) return source;
    return source.replace(call,
      '            // deko-incremental-music\n' +
      '            if (!jg.dekoLoadMusic(wj.field_F, ah.field_c, fe.field_a, cd.field_m)) return false;\n' + call);
  }
  if (sourcePath !== 'games/geoblox/jg.java') return source;
  const start = '              kf.field_c = param3;';
  const end = '              var5_int = 0;';
  const begin = source.indexOf(start), finish = source.indexOf(end, begin);
  if (begin < 0 || finish < 0 || source.indexOf(start, begin + 1) >= 0) return source;
  const original = source.slice(begin, finish);
  const tracks = ['hf.field_d', 'qf.field_bb', 'pi.field_S', 'll.field_d'];
  if (!tracks.every(track => original.includes(`uh.field_y.a(te.field_c, 0, -1, ${track}, sl.field_l);`))) return source;
  const init = original.slice(0, original.indexOf('              uh.field_y.a('));
  const helper = `
    // deko-incremental-music: one bounded decode request per loading update.
    private static int dekoMusicStage;
    static boolean dekoLoadMusic(rh param0, rh param2, rh param3, rh param4) {
        if (dekoMusicStage == 0) {
${init}            dekoMusicStage = 1;
        }
        rf track;
        if (dekoMusicStage == 1) track = hf.field_d;
        else if (dekoMusicStage == 2) track = qf.field_bb;
        else if (dekoMusicStage == 3) track = pi.field_S;
        else if (dekoMusicStage == 4) track = ll.field_d;
        else return true;
        if (uh.field_y.a(te.field_c, 8192, -1, track, sl.field_l)) {
            if (dekoMusicStage == 1) ag.field_j[1] = true;
            dekoMusicStage++;
        }
        return dekoMusicStage == 5;
    }
`;
  const cleanup = '    public static void c(int param0) {';
  if (source.split(cleanup).length !== 2) return source;
  return (source.slice(0, begin) + source.slice(finish))
    .replace(cleanup, cleanup + '\n        dekoMusicStage = 0;')
    .replace(/\n}\s*$/, helper + '\n}\n');
}

// The audio-output scheduler and synth reset hold different monitors. They
// must not borrow the same tf cursor while enumerating the synth's voices.
export function patchGeobloxSubstreamCursor(source, sourcePath) {
  if (sourcePath !== 'games/geoblox/ad.java' || source.includes('deko-substream-cursor')) return source;
  const start = '    final ia c() {';
  const end = '    private final void a(int param0, byte param1, int param2, int[] param3, pc param4, int param5) {';
  const begin = source.indexOf(start), finish = source.indexOf(end, begin);
  if (begin < 0 || finish < 0 || source.indexOf(start, begin + 1) >= 0) return source;
  const original = source.slice(begin, finish);
  if (!original.includes('this.field_l.d(1)') || !original.includes('this.field_l.g(0)')) return source;
  return source.slice(0, begin) + `    // deko-substream-cursor: enumeration does not disturb the synth's iterator.
    private hf dekoSubstreamNext;

    final ia c() {
        synchronized (this.field_k) {
            while (this.dekoSubstreamNext != null && this.dekoSubstreamNext != this.field_l.field_a) {
                pc voice = (pc) this.dekoSubstreamNext;
                this.dekoSubstreamNext = voice.field_b;
                if (voice.field_u != null) return voice.field_u;
            }
            this.dekoSubstreamNext = null;
            return null;
        }
    }

    final ia b() {
        synchronized (this.field_k) {
            this.dekoSubstreamNext = this.field_l.field_a.field_b;
            return this.c();
        }
    }

` + source.slice(finish);
}

// Unregistered until constrained browser validation passes. Clear only the
// active raster prefix: the framebuffer may reserve trailing sentinel cells.
export function patchRasterPrefixFill(source, sourcePath) {
  if (sourcePath !== 'games/geoblox/vb.java' || source.includes('deko-raster-prefix-fill')) return source;
  const anchor = '    final static void c() {';
  if (source.split(anchor).length !== 2) return source;
  return source.replace(anchor, anchor + `
        // deko-raster-prefix-fill: preserve overflow/error paths and the tail.
        int dekoFillCount = field_f * field_b;
        if (field_c != null && dekoFillCount >= 0 && dekoFillCount <= field_c.length) {
            java.util.Arrays.fill(field_c, 0, dekoFillCount, 0);
            return;
        }
`);
}

// Experimental, deliberately unregistered. This renderer has no field writes
// or guest callbacks: its drawing state is stable throughout an invocation.
// Pass that state as parameters so array addressing stays outside pixel loops.
export function patchRotationParameters(source, sourcePath) {
  if (sourcePath !== 'games/geoblox/dm.java' || source.includes('deko-rotation-parameters')) return source;
  const signature = '    void b(int param0, int param1, int param2, int param3, int param4, int param5) {';
  const start = source.indexOf(signature);
  if (start < 0 || source.indexOf(signature, start + 1) >= 0) return source;
  const bodyStart = start + signature.length;
  let end = bodyStart, depth = 1;
  for (; end < source.length && depth; end++) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
  }
  if (depth) return source;
  let body = source.slice(bodyStart, end - 1);
  // Refuse changed algorithms that could mutate the captured state or call
  // back into game code while drawing. Math intrinsics are the only calls in
  // the recognized renderer; field snapshots are not valid for arbitrary code.
  if (/\bvolatile\b/.test(source) ||
      /(?:\b(?:this|vb)\.field_\w+\s*(?:=(?!=)|(?:[-+*/%&|^]|<<|>>>?)=|\+\+|--)|(?:\+\+|--)\s*(?:this|vb)\.field_\w+)/.test(body)) return source;
  const withoutMath = body.replace(/\bMath\.(?:floor|sin|cos)\s*\(/g, '(');
  if ([...withoutMath.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g)]
      .some(([, name]) => name !== 'if' && name !== 'while')) return source;
  const fields = [
    ['this.field_v', 'int[]', 'dekoSource', 9],
    ['vb.field_c', 'int[]', 'dekoTarget', 9],
    ['this.field_r', 'int', 'dekoWidth', 28],
    ['this.field_m', 'int', 'dekoHeight', 19],
    ['this.field_u', 'int', 'dekoOffsetX', 1],
    ['this.field_p', 'int', 'dekoOffsetY', 1],
    ['vb.field_e', 'int', 'dekoClipLeft', 2],
    ['vb.field_k', 'int', 'dekoClipRight', 2],
    ['vb.field_i', 'int', 'dekoClipTop', 2],
    ['vb.field_d', 'int', 'dekoClipBottom', 2],
    ['vb.field_f', 'int', 'dekoStride', 12],
  ];
  for (const [field, , name, count] of fields) {
    if (body.split(field).length !== count + 1) return source;
    body = body.replaceAll(field, name);
  }
  if (/\b(?:this|vb)\./.test(body)) return source;
  const inputs = Array.from({ length: 6 }, (_, i) => `param${i}`);
  const argumentsList = [...fields.map(([field]) => field), ...inputs].join(', ');
  const parameters = [...fields.map(([, type, name]) => `${type} ${name}`),
    ...inputs.map(name => `int ${name}`)].join(', ');
  return source.slice(0, start) + signature + `
        // deko-rotation-parameters: retain the no-op scale before state reads.
        if (param5 == 0) return;
        dekoRotate(${argumentsList});
    }

    private static void dekoRotate(${parameters}) {${body}}
` + source.slice(end);
}

// Experimental, deliberately unregistered. Preserve the original outline
// algorithm, while making its stable array and dimensions helper parameters.
export function patchOutlineParameters(source, sourcePath) {
  if (sourcePath !== 'games/geoblox/dm.java' || source.includes('dekoOutline') ||
      /\bvolatile\b/.test(source)) return source;
  const signature = '    final void g(int param0) {';
  const start = source.indexOf(signature);
  if (start < 0 || source.indexOf(signature, start + 1) >= 0) return source;
  const bodyStart = start + signature.length;
  const end = closingBrace(source, bodyStart - 1);
  if (end < 0) return source;
  let body = source.slice(bodyStart, end);
  const publish = /this\.field_v = var2;\s*return;/g;
  if ([...body.matchAll(publish)].length !== 1) return source;
  body = body.replace(publish, 'return var2;');
  if (/\bthis\.field_\w+\s*(?:=(?!=)|(?:[-+*/%&|^]|<<|>>>?)=|\+\+|--)|(?:\+\+|--)\s*this\.field_\w+/.test(body)) return source;
  if ([...body.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g)]
      .some(([, name]) => name !== 'if' && name !== 'while')) return source;
  for (const [field, replacement, count] of [
    ['this.field_v', 'dekoSource', 5],
    ['this.field_r', 'dekoWidth', 5],
    ['this.field_m', 'dekoHeight', 3],
  ]) {
    if (body.split(field).length !== count + 1) return source;
    body = body.replaceAll(field, replacement);
  }
  if (/\bthis\./.test(body)) return source;
  return source.slice(0, start) + signature + `
        // deko-outline-parameters: publish only after successful completion.
        this.field_v = dekoOutline(this.field_v, this.field_r, this.field_m, param0);
    }

    private static int[] dekoOutline(int[] dekoSource, int dekoWidth, int dekoHeight, int param0) {${body}}
` + source.slice(end + 1);
}

// Experimental, deliberately unregistered. The smooth renderer calls a
// bilinear sampler for each pixel. Snapshot their shared drawing state once
// and pass it through both helpers, retaining the original Java algorithms.
export function patchSmoothRotationParameters(source, sourcePath) {
  if (sourcePath !== 'games/geoblox/dm.java' || /\bvolatile\b/.test(source) ||
      source.includes('dekoSmoothRotate') || source.includes('dekoBilinearSample')) return source;
  const signature = '    final void a(int param0, int param1, int param2, int param3, int param4, int param5) {';
  const sampleSignature = '    private final void c(int param0, int param1, int param2, int param3, int param4) {';
  const read = signature => {
    const start = source.indexOf(signature);
    if (start < 0 || source.indexOf(signature, start + 1) >= 0) return null;
    const end = closingBrace(source, start + signature.length - 1);
    return end < 0 ? null : {start, end, body: source.slice(start + signature.length, end)};
  };
  const renderer = read(signature), sampler = read(sampleSignature);
  if (!renderer || !sampler) return source;
  for (const body of [renderer.body, sampler.body]) {
    if (/(?:\b(?:this|vb)\.field_\w+\s*(?:=(?!=)|(?:[-+*/%&|^]|<<|>>>?)=|\+\+|--)|(?:\+\+|--)\s*(?:this|vb)\.field_\w+)/.test(body)) return source;
  }
  if ((renderer.body.match(/this\.c\(/g) || []).length !== 4) return source;
  const fields = [
    ['this.field_v', 'int[]', 'dekoSource', 0, 4],
    ['vb.field_c', 'int[]', 'dekoTarget', 0, 2],
    ['this.field_r', 'int', 'dekoWidth', 8, 5],
    ['this.field_m', 'int', 'dekoHeight', 8, 1],
    ['this.field_u', 'int', 'dekoOffsetX', 1, 0],
    ['this.field_p', 'int', 'dekoOffsetY', 1, 0],
    ['vb.field_e', 'int', 'dekoClipLeft', 2, 0],
    ['vb.field_k', 'int', 'dekoClipRight', 2, 0],
    ['vb.field_i', 'int', 'dekoClipTop', 2, 0],
    ['vb.field_d', 'int', 'dekoClipBottom', 2, 0],
    ['vb.field_f', 'int', 'dekoStride', 2, 0],
  ];
  if ([renderer.body, sampler.body].some(body =>
    fields.some(([, , name]) => body.includes(name)))) return source;
  for (const [field, , name, rendererCount, samplerCount] of fields) {
    if (renderer.body.split(field).length !== rendererCount + 1 ||
        sampler.body.split(field).length !== samplerCount + 1) return source;
    renderer.body = renderer.body.replaceAll(field, name);
    sampler.body = sampler.body.replaceAll(field, name);
  }
  renderer.body = renderer.body.replaceAll('this.c(',
    'dekoBilinearSample(dekoSource, dekoTarget, dekoWidth, dekoHeight, ');
  for (const body of [renderer.body, sampler.body]) {
    if (/\b(?:this|vb)\./.test(body)) return source;
    const withoutMath = body.replace(/\bMath\.(?:floor|sin|cos)\s*\(/g, '(');
    if ([...withoutMath.matchAll(/\b([A-Za-z_$][\w$]*)\s*\(/g)]
        .some(([, name]) => !['if', 'while', 'dekoBilinearSample'].includes(name))) return source;
  }
  const inputs = count => Array.from({length: count}, (_, i) => `param${i}`);
  const args = (state, count) => [...state.map(([field]) => field), ...inputs(count)].join(', ');
  const params = (state, count) => [...state.map(([, type, name]) => `${type} ${name}`),
    ...inputs(count).map(name => `int ${name}`)].join(', ');
  const replacements = [
    {...renderer, text: signature + `
        // deko-smooth-rotation-parameters: keep zero scale a no-op.
        if (param5 == 0) return;
        dekoSmoothRotate(${args(fields, 6)});
    }

    private static void dekoSmoothRotate(${params(fields, 6)}) {${renderer.body}}
`},
    {...sampler, text: sampleSignature + `
        dekoBilinearSample(${args(fields.slice(0, 4), 5)});
    }

    private static void dekoBilinearSample(${params(fields.slice(0, 4), 5)}) {${sampler.body}}
`},
  ];
  for (const {start, end, text} of replacements.sort((a, b) => b.start - a.start)) {
    source = source.slice(0, start) + text + source.slice(end + 1);
  }
  return source;
}

// The local opening carries an optional clock and a spectator flag. Keep the
// player's own club out of a match between two computer teams.
export function patchKickaboutComputerMatch(source, sourcePath) {
  if (sourcePath.endsWith('Kickabout.java')) {
    return source.replace(/(boolean handlePacket\(int (\w+), CipherPacketBuffer (\w+), int \w+\)\s*\{)/,
      `$1
        if ($2 == 64 && MusicVolumeSupport.field_b <= 2) {
          int clock = MusicVolumeSupport.field_b == 0 ? 0 : $3.readUnsignedByte((byte) -122);
          boolean watching = MusicVolumeSupport.field_b == 2 && $3.readUnsignedByte((byte) -122) != 0;
          MeshObject.finishScreenTransition((byte) 72);
          TextButton.field_B = true;
          AuctionsScreen.startComputerMatch(10, false, watching);
          MusicPatchNode.initializeChatComposerPopup(-76);
          MachineTokenStorageSupport.field_e.localAiMatch = true;
          MachineTokenStorageSupport.field_e.matchState.disableOpponent = false;
          MachineTokenStorageSupport.field_e.watchingAi = watching;
          if (watching) MachineTokenStorageSupport.field_e.matchState.field_S[0] = "Computer AI";
          MachineTokenStorageSupport.field_e.matchState.field_S[1] = watching ? "Computer 2" : "Computer AI";
          MachineTokenStorageSupport.field_e.matchState.timeLimit = SpriteButtonPainter.field_z[clock];
          QuickChatPhraseCache.field_d = false;
          return true;
        }`);
  }
  if (sourcePath.endsWith('AuctionsScreen.java')) {
    return source
      .replace('final static void startComputerMatch(int param0, boolean param1) {', `$&
        startComputerMatch(param0, param1, false);
    }
    final static void startComputerMatch(int param0, boolean param1, boolean watching) {`)
      .replace(/if \(param1\) \{(?=\s+(?:(?:ClubState )?var10 = ClubStateFactory\.createLocalClub|MachineTokenStorageSupport\.field_e\.matchState\.field_b\[0\]\[0\]))/g, 'if (param1 || watching) {')
      .replace('MachineTokenStorageSupport.field_e.matchState.disableLocal = true;', 'MachineTokenStorageSupport.field_e.matchState.disableLocal = param1;')
      .replace('PlayArea.initializeTutorial(MachineTokenStorageSupport.field_e.matchState, 0);', 'if (param1) $&');
  }
  if (sourcePath.endsWith('MenuButton.java')) {
    return source.replace('QuickChatCategoryCache.returnToLobby(param0 + 1);', `if (MachineTokenStorageSupport.field_e != null && MachineTokenStorageSupport.field_e.localAiMatch) {
      MachineTokenStorageSupport.field_e.leaveMatch(false, 18);
    } else {
      QuickChatCategoryCache.returnToLobby(param0 + 1);
    }`);
  }
  if (sourcePath.endsWith('PlayingView.java')) {
    return source.replace('MusicPatch.drawMatchMinimap(16777215);', `MusicPatch.drawMatchMinimap(16777215);
          if (MachineTokenStorageSupport.field_e.localAiMatch) {
            ColorQuantizationBox.drawMatchTimer(this.field_a.phaseTime, 5, false, 345, 160, -51);
          }`);
  }
  if (sourcePath.endsWith('GameOverView.java')) {
    // Use the ordinary rematch control (75, action 3) for a local player.
    return source
      .replace('var3_int = this.field_c[param0].kind;', `var3_int = this.field_c[param0].kind;
          if (var3_int == 11 && MachineTokenStorageSupport.field_e.localAiMatch) return !MachineTokenStorageSupport.field_e.watchingAi;`)
      .replace(/if \(param1 == 11 &&\s+this.field_f &&/, 'if (param1 == 11 && (this.field_f || MachineTokenStorageSupport.field_e.localAiMatch) &&')
      .replace('var5 = IsSixCommand.field_C.paragraphHeight(var4, 380, 16);', `if (MachineTokenStorageSupport.field_e.localAiMatch) {
              var4 = "Local AI match. See the toolbar for your rating.";
            }
            var5 = IsSixCommand.field_C.paragraphHeight(var4, 380, 16);`);
  }
  if (!sourcePath.endsWith('MatchScreen.java')) return source;
  return source
    .replace('CommonGame matchState;', `CommonGame matchState;
    boolean localAiMatch;
    boolean watchingAi;

    // Seat 1 attacks the bottom goal. Use normal movement and action inputs
    // for the active player. The game controls teammates and the goalkeeper.
    private void updateComputerTeam() {
        if (this.watchingAi) this.updateComputerTeam(0);
        this.updateComputerTeam(1);
    }
    private void updateComputerTeam(int seat) {
        CommonGame game = this.matchState;
        if (game.phase != 4 || game.phaseTime <= 0 || game.phaseTime > game.timeLimit ||
            game.phaseTime % 5 != 0 || game.participantStatus[seat].controlledSlot < 1) return;
        FootballerAgent player = game.getControlledFootballer((byte) -119, seat);
        int x = player.pixelX(-100);
        int y = player.pixelY(true);
        boolean attacking = game.participantHasBall(seat, -126);
        int dx = (attacking ? 448 : game.field_V.pixelX(true)) - x;
        int dy = (attacking ? (seat == 1 ? 1344 : 0) : game.field_V.pixelY(879306160)) - y;
        int distance = dx * dx + dy * dy;
        if (!attacking && game.phaseTime % 25 == 0) {
            int best = distance;
            int slot = game.participantStatus[seat].controlledSlot;
            for (int i = 1; i <= 4; i++) {
                FootballerAgent other = game.field_P[seat][i];
                int ox = game.field_V.pixelX(true) - other.pixelX(-100);
                int oy = game.field_V.pixelY(879306160) - other.pixelY(true);
                int d = ox * ox + oy * oy;
                if (d * 4 < best * 3) {
                    slot = i;
                    best = d;
                }
            }
            if (slot != game.participantStatus[seat].controlledSlot) {
                game.enqueueEvent(WelcomeDialog.createKeypressEvent(1, seat, slot + 1), -127);
                return;
            }
        }
        int move = (dx < -12 ? 2 : dx > 12 ? 8 : 0) | (dy < -12 ? 4 : dy > 12 ? 1 : 0);
        game.enqueueEvent(PlayerInputFactory.createKeyheldEvent(false, move, seat), -127);
        if (attacking && distance < 310 * 310) {
            if (player.action == 0) {
                game.enqueueEvent(WelcomeDialog.createKeypressEvent(1, seat, 6), -127);
            } else if (player.action == 1 && player.actionTime < player.chargeKickDuration((byte) -99) / 2) {
                int side = game.field_P[1 - seat][0].pixelX(-100) < 448 ? 42 : -42;
                int scale = Math.max(1, Math.max(Math.abs(dx + side), Math.abs(dy)));
                game.enqueueEvent(InstrumentNoteMask.createMouseEvent(seat, player.actionTime, 85,
                    (byte) (dy * 120 / scale), (byte) ((dx + side) * 120 / scale)), -127);
            }
        } else if (!attacking && distance < 80 * 80 && game.field_V.possessorTeam == 1 - seat) {
            game.enqueueEvent(InstrumentNoteMask.createMouseEvent(seat, 0, 85, (byte) dy, (byte) dx), -127);
        }
    }
`)
    .replace('this.phaseController.update(-117, param1);', 'this.phaseController.update(-117, param1 && !this.watchingAi);')
    .replace('this.matchState.processEventQueue((byte) -87);', `if (this.localAiMatch) this.updateComputerTeam();
        this.matchState.processEventQueue((byte) -87);`)
    // Practice normally runs forever. Keep the four-minute game clock for AI matches.
    .replace('this.matchState.phaseTime = -1;',
      'if (!this.localAiMatch || this.matchState.phase != 4) this.matchState.phaseTime = -1;')
    .replace('this.matchState.tick(4);', `this.matchState.tick(4);
        if (this.localAiMatch && this.matchState.phase == 4 && this.matchState.phaseTime == 0) {
          int homeGoals = this.matchState.field_X.score[0];
          int awayGoals = this.matchState.field_X.score[1];
          this.matchState.winner = homeGoals == awayGoals ? -1 : homeGoals > awayGoals ? 0 : 1;
          FootballerAiOverlaySupport.field_d.writeIsaacByte(this.matchState.winner < 0 ? 242 : 240 + this.matchState.winner, (byte) 112);
          this.matchState.field_g[0].field_l = homeGoals >= awayGoals;
          this.matchState.field_g[1].field_l = awayGoals >= homeGoals;
          this.beginPhase(26415, 5);
          return;
        }`)
    .replace('ServerTextTemplate.setLoadingDestination(0, 115);', `if (this.localAiMatch) {
            FootballerAiOverlaySupport.field_d.writeIsaacByte(9, (byte) 112);
            FriendsListPanel.field_Db = true;
            TextButton.field_B = true;
            DelayedServerPacket.requestScreenTransition(-3, false, -2);
            PitchSurfaceLoader.resetChatComposerLayout(1);
            return;
          }
          ServerTextTemplate.setLoadingDestination(0, 115);`);
}

export function patchRaster(source, path) {
  const [, slug, file] = path.split('/');
  if (!['wizardrun', 'arcanistsmulti'].includes(slug) || source.includes('int browserClearCount')) return source;
  if (file === 'SoftwareRasterizer.java') {
    const [pixels, size] = slug === 'wizardrun' ? ['pixels', 'width * height'] : ['field_l', 'field_e * field_j'];
    return source.replace('final static void clear() {', `$&
        int browserClearCount = ${size};
        if (${pixels} != null && browserClearCount > 0 && browserClearCount <= ${pixels}.length) {
          java.util.Arrays.fill(${pixels}, 0, browserClearCount, 0);
          return;
        }`);
  }
  if (slug === 'wizardrun' && file === 'Sprite.java' && !source.includes('int browserCopyCount')) {
    // Preserve the forward loop for aliased, clipped or strided copies.
    return source.replace(/void copyOpaqueRows\(int\[\] param0, int\[\] param1, int param2, int param3, int param4, int param5, int param6, int param7\) \{/, `$&
        if (param6 == 0 && param7 == 0 && param0 != param1 && param4 > 0 && param5 > 0 &&
            param4 <= Integer.MAX_VALUE / param5) {
          int browserCopyCount = param4 * param5;
          System.arraycopy(param1, param2, param0, param3, browserCopyCount);
          return;
        }`);
  }
  if (slug === 'arcanistsmulti' && file === 'ArcanistsMulti.java') return patchMenuBackgrounds(source);
  if (slug === 'arcanistsmulti' && (file === 'Sprite.java' || file === 'IndexedSprite.java')) {
    return patchSpriteRows(source, file);
  }
  if (slug === 'arcanistsmulti' && file === 'ColourBucketTable.java') return patchColourBuckets(source);
  if (slug === 'arcanistsmulti' && file === 'Battle.java') return patchTerrain(source);
  if (slug !== 'arcanistsmulti' || file !== 'BattleScreen.java') return source;
  // Every wave subtracts a nonnegative displacement from a base of
  // at most 22 + 32 + 8 pixels. Below the clip, keep advancing the wave
  // phase and resetting the clip, but skip the per-column trig and draws.
  source = source.replace(/private final void (drawScene|drawWater)\([^]*?\n    \}/g, (method, name) => {
    if (method.includes('browserWaveWidth')) return method;
    const scene = name === 'drawScene';
    const first = scene ? 'for (int var9 = 0;' : 'for (int var7 = 0;';
    const loops = scene ? /for \(int var9(?:Lifetime[12])? = 0; [^;]+;/g : /for \(int var7(?:Lifetime1)? = 0; [^;]+;/g;
    const headers = method.match(loops);
    if (headers?.length !== (scene ? 3 : 2) ||
        !headers.every(header => header.includes('EmailLoginCredentials.field_f'))) return method;
    const hidden = scene
      ? 'param1 <= -82 && this.field_V.arenaHeight - param3 + (var7Lifetime1 >> 1) >= SoftwareRasterizer.field_k + 64'
      : 'var6 >= SoftwareRasterizer.field_k + 64 && var6 >= EmailLoginCredentials.field_j + 64';
    return method.replace(loops, header => header.replace('EmailLoginCredentials.field_f', 'browserWaveWidth'))
      .replace(first, `int browserWaveWidth = ${hidden} ? 0 : EmailLoginCredentials.field_f;
          $&`);
  });
  // Cache only the cleared, scaled sky. The camera, clip and raster size
  // determine its visible pixels. Water and destructible terrain draw later.
  const start = 'private final void drawScene(int param0, byte param1, int param2, int param3) {';
  const reset = 'final void renderBackgroundImage(int param0) {';
  const clear = 'SoftwareRasterizer.clear();';
  const scale = /if \(960 < EmailLoginCredentials.field_j\) \{\s+SceneTabbedPanel.field_Tb.drawScaled\(var5_intLifetime1, 0, 1280, EmailLoginCredentials.field_j\);\s+\} else \{\s+SceneTabbedPanel.field_Tb.drawScaled\(var5_intLifetime1, var6, 1280, 960\);\s+\}/;
  const index = source.indexOf(start);
  const scene = source.slice(index);
  if (index < 0 || !source.includes(reset) || !scene.includes(clear) || !scale.test(scene)) return source;
  return (source.slice(0, index) + scene.replace(clear, '').replace(scale, `drawBrowserSky(var5_intLifetime1, var6);`))
    .replace(reset, `$&
        skyPixels = null;`)
    .replace(start, `private int[] skyPixels;
    private int skyX, skyY, skyWidth, skyHeight, skyScale;

    private void drawBrowserSky(int x, int y) {
        int w = SoftwareRasterizer.field_e, h = SoftwareRasterizer.field_j;
        int scale = EmailLoginCredentials.field_j;
        boolean full = SoftwareRasterizer.field_i == 0 && SoftwareRasterizer.field_c == 0 &&
            SoftwareRasterizer.field_h == w && SoftwareRasterizer.field_k == h &&
            w > 0 && h > 0 && w <= 1048576 / h;
        Sprite sky = SceneTabbedPanel.field_Tb;
        if (full && scale <= 960 && sky != null && sky.field_x == 0 && sky.field_o == 0 &&
            sky.field_q == 640 && sky.field_n == 640 && sky.field_y == 480 && sky.field_w == 480 &&
            BrowserSpriteRows.sky(SoftwareRasterizer.field_l, sky.field_A, -x, -y, w, h)) return;
        if (full && skyPixels != null && x == skyX && y == skyY &&
            w == skyWidth && h == skyHeight && scale == skyScale) {
          System.arraycopy(skyPixels, 0, SoftwareRasterizer.field_l, 0, w * h);
          return;
        }
        SoftwareRasterizer.clear();
        SceneTabbedPanel.field_Tb.drawScaled(x, scale > 960 ? 0 : y, 1280, scale > 960 ? scale : 960);
        if (full) {
          if (skyPixels == null || skyPixels.length != w * h) skyPixels = new int[w * h];
          System.arraycopy(SoftwareRasterizer.field_l, 0, skyPixels, 0, w * h);
          skyX = x;
          skyY = y;
          skyWidth = w;
          skyHeight = h;
          skyScale = scale;
        }
    }

    $&`);
}
