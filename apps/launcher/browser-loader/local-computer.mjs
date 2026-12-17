// Some applets include a complete local simulation. Only the local launcher
// sends these openings. Online launches retain their original packet readers.
export const localSimulations = new Map([
  ['arcanistsmulti', 57], ['steelsentinels', 57], ['voidhunters', 57], ['bachelorfridge', 57],
  ['pixelate', 57], ['vertigo2', 57], ['tombracer', 64], ['kickabout', 64],
]);

// Indexed by Battle.arenaTheme, which differs from the lobby display order.
export const arcanistsMaps = Object.freeze([
  "Giants' Mountains", 'Elven Isles', 'Goblin Caves', 'Grassy Hills', 'Murky Swamp',
  'Graveyard', 'Sky Castles', "Mos Le'Harmless", 'Arcane Crystals',
]);

// The lobby moves Grassy Hills to the front of the arena list.
export const arcanistsRoomMaps = Object.freeze([3, 0, 1, 2, 4, 5, 6, 7, 8, -1]);

function simulationOpening(slug, name, computer, rated, map, options, count, watch, rotation) {
  const firstName = watch ? computer : name;
  const secondName = watch ? [...'Computer 2'].map(c => c.charCodeAt(0)) : computer;
  let bytes = [];
  if (slug === 'arcanistsmulti') {
    // Resolve Random per match, including Arcane Crystals. Keep all 32 seed bits independent.
    const selected = options ? arcanistsRoomMaps[options[1]] : map;
    const theme = selected === -1 ? rotation.pick('theme', arcanistsMaps.length) : selected;
    bytes = [theme, ...crypto.getRandomValues(new Uint8Array(4)), options?.[0] ?? 0, count, Number(watch)];
  } else if (slug === 'kickabout') {
    if (watch) bytes = [options[0], 1];
    else if (options) bytes = [options[0]];
  } else if (slug === 'bachelorfridge') {
    // BattleState expects actual roster size and a one-based mode.
    bytes = options ? [options[0], options[1], options[2] + 3, options[3] + 1, options[4]] : [3, 0, 2, 1, 3];
    bytes.push(count, Number(watch));
  } else if (slug === 'voidhunters') {
    bytes = [options?.[0] ?? rotation.pick('theme', 3), count, Number(watch)];
  } else if (slug === 'steelsentinels') {
    // The low four bits select terrain. Seeds 0 and 16 are reserved for training.
    const seed = (2 + Math.floor(Math.random() * 0x7fffffd)) * 16 + (options?.[2] ?? rotation.pick('theme', 5));
    bytes = [options?.[0] ?? 1, options?.[1] ?? 2, seed >>> 24, seed >>> 16 & 255, seed >>> 8 & 255,
      seed & 255, count, Number(watch)];
  } else if (slug === 'tombracer') {
    bytes = options ? [options[0] + 3, options[1] + 2] : [0, 1];
    bytes.push(count, Number(watch));
  } else if (slug === 'pixelate') {
    // Rated flag, player count, local seat, names, difficulty, race length, skin and random seed.
    const seed = Math.floor(Math.random() * 0x7fffffff);
    bytes = [Number(rated), 2, watch ? 254 : 0, 0, ...firstName, 0, 0, ...secondName, 0, options?.[0] ?? 0, options?.[1] ?? 0, 0,
      seed >>> 24, seed >>> 16 & 255, seed >>> 8 & 255, seed & 255, 0];
  } else if (slug === 'vertigo2') {
    // Level numbers are one-based in the menu. Co-op has 30 maps, Paint-off has 40.
    const [mode, first, lengthOption] = options ?? [1, 0, 0];
    const total = mode ? 40 : 30;
    const level = options ? Math.max(0, Math.min(first * 5, total) - 1) : rotation.pick('level', total);
    const length = Math.min([1, 5, 10, total][lengthOption], total - level);
    bytes = [mode + 1, level, level, length, 0, 0, 0, 0, Number(rated), watch ? 0 : 2, 2, ...firstName, 0, ...secondName, 0, 0];
  }
  return bytes;
}

// An accepted rematch closes the native results screen. The next opening
// only goes out when the host presses Start Game in the existing room.
export function openLocalSimulation(slug, name, computer, send, rated, map = -1, options, count = 1, watch = false, rotation, returnToRoom) {
  const opening = localSimulations.get(slug);
  if (!opening) return null;
  const offer = slug === 'kickabout' ? 75 : slug === 'tombracer' ? 67 : 61;
  const teardown = opening === 64 ? 66 : 59;
  let finished = false, closed = false, resigned = false, drawOffered = false;
  function start() {
    send(opening, simulationOpening(slug, name, computer, rated, map, options, count, watch, rotation));
  }
  return {
    serverLengths: slug === 'arcanistsmulti' ? {57: -2, 59: 0, 68: 1, 69: 1}
      : {[opening]: -2, [teardown]: 0, 62: 5},
    clientLengths: slug === 'arcanistsmulti' ? {59: 0, 60: 0, 61: 0}
      : slug === 'pixelate' ? {57: 0, 58: 3, 59: 0, 60: 0, 61: 0, 64: 0}
      : slug === 'kickabout' ? {75: 1} : slug === 'tombracer' ? {67: 0} : {61: 0},
    start,
    close() {
      if (!closed) send(teardown, []);
      closed = true;
    },
    handle(opcode, body) {
      if (closed || watch) return false;
      if (opcode >= 240 && opcode <= 243) finished = true;
      else if (slug === 'arcanistsmulti' && (opcode === 59 || opcode === 60)) {
        // The local player occupies seat zero. Let the client resolve the
        // resignation at turn end, including battles with other survivors.
        if (finished || resigned) return true;
        if (opcode === 60) {
          resigned = true;
          send(69, [1]);
        } else {
          drawOffered = !drawOffered;
          send(68, [Number(drawOffered)]);
        }
      } else if (slug === 'pixelate' && opcode === 60 && !finished) {
        finished = true;
        send(62, [1, 0, 0, 0, 1]);
      } else if (opcode === offer && (slug !== 'kickabout' || body[0] === 3)) {
        if (!finished) return true;
        returnToRoom();
      } else return false;
      return true;
    },
  };
}

export function patchLocalSimulation(source, path, slug) {
  // The published catalog dropped these three successful connection branches.
  // Restore the corresponding repaired export only for the older local clients.
  if (slug === 'arcanistsmulti' && path.endsWith('/StatusDialog.java')) {
    return source.replace(`if (CacheEntry.field_o.field_e != 1) {
        }
        ResizableModalPanel.field_eb = IconTextSceneWidget.field_Ib;`, `if (CacheEntry.field_o.field_e != 1) {
          ResizableModalPanel.field_eb = IconTextSceneWidget.field_Ib;
        } else {
          try {
            CredentialKind.field_c = new BufferedSocket((java.net.Socket) (CacheEntry.field_o.field_g), ClientRuntimeException.field_b);
            CipherPacketBuffer var4 = UiContainer.field_z;
            CipherPacketBuffer var5 = var4;
            StatusMessageHelpers.field_e.position = 0;
            ArchiveRequest.field_m = param1 ? -2 : -1;
            Battle.field_W = param1 ? -2 : -1;
            DraggableWidget.field_I = param1 ? -2 : -1;
            var5.position = 0;
            ResizableModalPanel.field_eb = TexturedSpriteHelpers.field_g;
            SpriteState.writeSpriteRequest(StatusMessageHelpers.field_e, RawDataNode.field_r, FlagSumHelpers.field_c, DropTargetWidget.field_P, 74);
            KeepAliveHelpers.sendKeepAlive(-1, (byte) 90);
          } catch (java.io.IOException iOException) {
            ResizableModalPanel.field_eb = IconTextSceneWidget.field_Ib;
          }
        }`);
  }
  if (slug === 'vertigo2' && path.endsWith('/DisplayNameAndLobbySupport.java')) {
    return source.replace(`if (1 != PlayerAvatarRenderer.field_q.status) {
        }
        ProxyAuthenticationRequiredException.field_d = NodeHashTableIterator.field_h;`, `if (1 != PlayerAvatarRenderer.field_q.status) {
          ProxyAuthenticationRequiredException.field_d = NodeHashTableIterator.field_h;
        } else {
          try {
            WeightedObjectCache.field_k = new BufferedSocket((java.net.Socket) (PlayerAvatarRenderer.field_q.result), ArchiveSourceManager.field_g);
            LobbyRoom.field_Wb.position = 0;
            BitPacketBuffer var4 = SoundCache.field_f;
            NodeHashTableIterator.field_d = param1 ? -2 : -1;
            HslAdjustmentTextureFilter.field_G = param1 ? -2 : -1;
            FullscreenAndNameEntrySupport.field_c = param1 ? -2 : -1;
            ProxyAuthenticationRequiredException.field_d = RasterStateSnapshot.field_w;
            var4.position = 0;
            TickMarkSliderStyle.writeServiceProbeHeader(LobbyRoom.field_Wb, LevelSelectionList.field_C, IntrusiveDeque.field_e, 81, FlipTextureFilter.field_B);
            HorizontalGradientTextureFilter.flushGamePacketsAndSendKeepalive(46, -1);
          } catch (java.io.IOException iOException) {
            ProxyAuthenticationRequiredException.field_d = NodeHashTableIterator.field_h;
          }
        }`);
  }
  if (slug === 'voidhunters' && path.endsWith('/OpenGlModel.java')) {
    return source.replace(`if (1 != GetPointDefenceLaserProjectiles.field_o.status) {
        }
        TextureCombineMappings.loginStage = GetMissileLauncherRandomness.field_o;`, `if (1 != GetPointDefenceLaserProjectiles.field_o.status) {
          TextureCombineMappings.loginStage = GetMissileLauncherRandomness.field_o;
        } else {
          try {
            SetShipSpawnInvulnerabilityTime.field_o = new BufferedSocket((java.net.Socket) (GetPointDefenceLaserProjectiles.field_o.result), TextureBezierShape.field_n);
            IsaacPacketBuffer var4 = AccountNameAvailabilityReplies.field_b;
            IsaacPacketBuffer var5 = var4;
            RequestNewestBlackboxRecording.field_p.position = 0;
            var5.position = 0;
            TypedStateArrayReader.field_a = !param0 ? -1 : -2;
            SetMissionResnetResourceTickTime.field_o = !param0 ? -1 : -2;
            SetSalvoRepairTimeMultiplier.field_r = !param0 ? -1 : -2;
            TextureCombineMappings.loginStage = SetBombletSprayReload.field_p;
            SetVariableLabelActionFactory.writeArchiveHandshakeHeader(ChatPermissions.field_b, (byte) -48, GetUseRectFill.field_p, RequestNewestBlackboxRecording.field_p, ProjectileFactory.field_a);
            TileTextureOperation.flushSocketOutput(-1, 114);
          } catch (java.io.IOException iOException) {
            TextureCombineMappings.loginStage = GetMissileLauncherRandomness.field_o;
          }
        }`);
  }
  if (slug === 'pixelate') {
    if (path.endsWith('/Pixelate.java')) {
      return source.replace('var15.readState((byte) 20, MusicCrossfadeStream.field_o);',
        'var15.startNextRound(-102);');
    }
    if (path.endsWith('/MatchController.java')) {
      return source.replace('private final void tickMultiplayer(int param0) {', `private int computerTicks;
    private void playComputerPiece(int seat) {
        PlayerBoard b = this.field_a.boards[seat];
        byte[] goal = this.field_a.puzzle.pictures[this.field_a.puzzle.pictureIndex].indices;
        int best = -100;
        int bx = 1, by = 1;
        for (int y = 1; y < b.paddedHeight - 2; y++) {
          for (int x = 1; x < b.paddedWidth - 2; x++) {
            int score = 0;
            for (int i = 0; i < 4; i++) {
              int px = x + (i & 1);
              int py = y + (i >> 1);
              int target = goal[(py - 1) * (b.paddedWidth - 2) + px - 1] & 255;
              if ((b.cells[py * b.paddedWidth + px] & 4) != 0) score--;
              if (target == (b.pieceTones[i] ? 2 : 1)) score++;
            }
            if (score > best) { best = score; bx = x; by = y; }
          }
        }
        int action = b.pieceColumn < bx ? 3 : b.pieceColumn > bx ? 2 :
          b.pieceRow < by ? 1 : b.pieceRow > by ? 0 : 5;
        this.field_d[seat].applyInput(0, action);
    }

    private final void tickMultiplayer(int param0) {
        if (!this.field_r && !this.field_u) {
          this.computerTicks++;
          if (this.computerTicks % 9 == 0) this.playComputerPiece(1);
          if (this.field_z == -2 && this.computerTicks % 10 == 0) this.playComputerPiece(0);
          if (this.computerTicks >= 3000 || this.field_d[0].field_l || this.field_d[1].field_l) {
            int a = this.field_a.scores[0], b = this.field_a.scores[1];
            ChatMessage.field_f.writeOpcode(a == b ? 242 : a > b ? 240 : 241, 15514);
            this.receiveMatchResult(a, a == b ? -1 : a > b ? 0 : 1, b, false);
          }
        }`);
    }
  }
  if (slug === 'vertigo2') {
    if (path.endsWith('/MatchSession.java')) return source.replace(
      'final void finishMatch(byte param0, int param1) {', `$&
        if (!this.field_a && (this.field_j == 1 || this.field_j == 2) && this.field_l.length == 2) {
          LobbyRoom.field_Wb.writeCipheredByte(param1 < 0 ? 242 : 240 + param1, 119);
        }`);
    if (path.endsWith('/Vertigo2.java')) return source
      .replace('new GameplayScreen(true, var11, var10,', 'new GameplayScreen(false, var11, 0,')
      .replace(/var12 = new GameplayScreen\(false, var11, 0, [^;]+;/, '$& var12.watchingAi = var10 == -2;');
    if (path.endsWith('/GameplayScreen.java')) return source
      .replace(/class GameplayScreen [^{]*\{/, '$&\n    boolean watchingAi;')
      .replace(
      'this.field_D.tickMatch(this.field_L, 20, this.field_F);', `if (this.field_L.length == 2) {
              int tick = this.field_D.field_r.field_n;
              if (this.watchingAi) this.field_L[0] = (4 << ((tick / 97 + 1) & 3)) | (tick % 41 < 5 ? 1 : 0);
              int input = this.watchingAi ? 0 : var4 & 60;
              if (input == 0 || tick % 120 < 12) input = 4 << ((tick / 120) & 3);
              this.field_L[1] = input | (tick % 35 < 5 ? 1 : 0);
            }
            this.field_D.tickMatch(this.field_L, 20, this.field_F);`);
  }
  if (slug === 'tombracer') {
    if (path.endsWith('/StandingsPhase.java')) return source
      .replace('if (this.screen.field_D &&', 'if ((this.screen.field_D || (this.screen.matchState.playerCount > 1 && !TextBlockLayout.watchingAi)) &&')
      .replace('this.screen.endMatch(false, true, 0);', `if (!this.screen.field_D && this.screen.matchState.playerCount > 1) {
            CollisionGridEntryNodeBase.field_k.writeCipheredOpcode(9, -2988);
            return;
          }
          $&`);
    if (path.endsWith('/TombRacer.java')) return source.replace(
      'final boolean handleGamePacket(int param0, BitPacketBuffer param1, byte param2) {', `$&
        if (param0 == 64) {
          RandomMazeBehaviour.field_n = false;
          int rooms = param1.readUnsignedByte(255);
          int wins = param1.readUnsignedByte(255);
          int bots = param1.readUnsignedByte(255);
          boolean watching = param1.readUnsignedByte(255) != 0;
          TextBlockLayout.startSinglePlayerMatch(0, (byte) 101, 0, rooms, wins, bots, watching);
          return true;
        }`);
    if (path.endsWith('/TextBlockLayout.java')) return source
      .replace('final static void startSinglePlayerMatch(int param0, byte param1, int param2) {', `$&
        startSinglePlayerMatch(param0, param1, param2, -1, 1, 0, false);
    }
    static boolean watchingAi;
    final static void startSinglePlayerMatch(int param0, byte param1, int param2, int rooms, int wins, int bots, boolean watching) {
        watchingAi = watching;`)
      .replace('SinglePlayerCourseGenerator var6 = new SinglePlayerCourseGenerator(param0, var5);', `$&
        if (rooms > 0) var6.roomCount = Math.min(rooms, var6.roomCount);`)
      .replace('ModelVertexAttachment.getCourseRoomCount(26499, param0), 0, 1, param2,', 'var6.roomCount, 0, wins, param2,')
      .replace('String[] var4 = new String[1];', `String[] var4 = new String[bots + (watching ? 0 : 1)];
        boolean[] members = new boolean[var4.length];
        members[0] = !watching && ReportAbuseDialog.field_ub > 0;
        if (watching) var3 = "Computer AI";
        for (int i = 1; i < var4.length; i++) var4[i] = i == 1 && !watching ? "Computer AI" : "Computer " + (watching ? i + 1 : i);`)
      .replace('new boolean[]{ReportAbuseDialog.field_ub > 0 ? true : false}', 'members');
    if (path.endsWith('/CharacterSelectPhase.java')) return source
      .replace('this.field_y = true;', '$& if (TextBlockLayout.watchingAi && this.protocol == null) this.chooseLocalCharacter(true, 0);')
      .replace(
      'this.onCharacterChosen(this.screen.localPlayerIndex, 0, param1);', `$&
          for (int seat = 1; seat < this.screen.matchState.playerCount; seat++) {
            this.onCharacterChosen(seat, 0, (param1 + seat) % 4);
          }`);
    if (path.endsWith('/MatchScreen.java')) return source
      .replace('this.matchState.declareWinner(param0, (byte) 119);', `$&
        if (this.protocol == null && this.matchState.playerCount > 1) {
          CollisionGridEntryNodeBase.field_k.writeCipheredOpcode(param0 < 0 ? 242 : param0 == 0 ? 240 : 241, -2988);
        }`)
      .replace('this.inputQueues[param1].push(79, var3);', `if (this.protocol == null && this.matchState.playerCount > 1 && param1 == 0) {
          int tick = this.matchState.getSimulationTick((byte) 115, 0);
          if (TextBlockLayout.watchingAi) var3 = 2 | (tick % 31 < 4 ? 16 : 0);
          for (int seat = 1; seat < this.matchState.playerCount; seat++) {
            int direction = (var3 & 15) == 0 ? 2 : var3 & 15;
            this.inputQueues[seat].push(79, direction | (tick % (29 + seat * 2) < 4 ? 16 : 0));
          }
        }
        $&`);
  }
  if (slug === 'arcanistsmulti') {
    // Let the usual practice transition prepare the arena, spells and sprites.
    if (path.endsWith('/ArcanistsMulti.java')) return source
      .replace(/(?:public final )?class ArcanistsMulti extends GameApplet [{]/, `final class LocalArcPlanner {
        static native int plan(int[] state, byte[] terrain, int[] actions);
        static native void observe(int seat, int spell, int hp, int underwater);
    }
    $&
    private static boolean computerMatch;
    private static int computerTheme;
    private static int computerSeed;
    private static int computerClock;
    static int pendingArenaTrack;
    static String[] localPlayers;
    static boolean spectating;
    static boolean[] tactical;

    static void setStrategy(int[][] spells, int seat, boolean planner) {
        tactical[seat] = planner;
        spells[seat] = planner
            ? new int[]{0, 1, 2, 4, 6, 8, 10, 12, 13, 14, 15, 16, 17, 18, 19, 20}
            : new int[]{0, 4, 6, 45, 8, 36, 37, 38, 39, 40, 41, 42, 43, 44, 46, 47};
    }

    // Match the character creator's Randomize button without changing the
    // player's menu selections or drawing from the arena's seeded generator.
    static void prepareComputerPlayers(int[][] outfits, int[][] spells) {
        tactical = new boolean[localPlayers.length];
        int[][][] palettes = {AlternateUsernameCredentials.field_n, GameApplet.field_z,
                              IsaacCipher.field_d, ViewControllerHelpers.field_b};
        int[] parts = {12, 54, 12, 12, 42, 42};
        for (int seat = spectating ? 0 : 1; seat < localPlayers.length; seat++) {
            int[] outfit = outfits[seat];
            for (int i = 0; i < palettes.length; i++) {
                int index = (int) (Math.random() * palettes[i].length);
                int[] rgb = palettes[i][i == 3 ? index % 5 : index];
                for (int j = 0; j < 3; j++) outfit[3 * i + j] = rgb[j];
            }
            for (int i = 0; i < parts.length; i++) outfit[12 + i] = (int) (Math.random() * parts[i]);
            setStrategy(spells, seat, Math.random() < 0.5);
        }
    }

    private static BattleScreen computerScreen() {
        return spectating ? OverlayHelpers.field_b : SpriteState.field_z;
    }

    static void finishComputerMatch(int winner) {
        BattleScreen screen = computerScreen();
        if (screen.field_ab) return;
        pendingArenaTrack = 0;
        if (!spectating) StatusMessageHelpers.field_e.writeOpcode((byte) -59, winner < 0 ? 242 : winner == 0 ? 240 : 241);
        CachedArchiveProvider.clearBattleReferences(63);
        screen.field_ab = true;
        // isGameOver already recorded the winner and generated the stats.
        if (!screen.field_V.isTurnActive(4)) screen.field_V.beginTurn(winner, (byte) 63, screen.field_J);
    }`)
      // The practice reset only tries the soundtrack once. A quick login can
      // start a match before the loader has decoded the map's instruments.
      .replace('this.loadResources(obfuscationGuard + 15522);', `$&
          if (pendingArenaTrack != 0) {
            if (computerScreen() == null || computerScreen().field_V.playerNames != localPlayers) {
              pendingArenaTrack = 0;
            } else if ((BitHelpers.field_c & 1) != 0 && DelegatingCanvas.field_c[pendingArenaTrack] != null) {
              // Even loading steps decode a track, the following odd step prepares its patches.
              SpellProjectile.playMusic(DelegatingCanvas.field_c[pendingArenaTrack], 3);
              pendingArenaTrack = 0;
            }
          }`)
      .replace('if (LoginMessageTable.field_g == 59) {', `$&
                  BattleScreen local = computerScreen();
                  if (local != null && local.field_V.playerNames == localPlayers) {
                    CachedArchiveProvider.clearBattleReferences(63);
                    local.field_ab = true;
                    pendingArenaTrack = 0;
                  }`)
      .replace('if (LoginMessageTable.field_g == 57 ||', `if (LoginMessageTable.field_g == 57) {
                  ScreenTransitionHelpers.switchToRequestedScreen((byte) 80);
                  PlayerInfoPanel.field_Ob = false;
                  ViewControllerHelpers.field_a = false;
                  computerTheme = UiContainer.field_z.readUnsignedByte((byte) 100);
                  computerSeed = UiContainer.field_z.readInt(-10674);
                  computerClock = UiContainer.field_z.readUnsignedByte((byte) 100);
                  int bots = UiContainer.field_z.readUnsignedByte((byte) 100);
                  spectating = UiContainer.field_z.readUnsignedByte((byte) 100) != 0;
                  localPlayers = new String[bots + (spectating ? 0 : 1)];
                  for (int i = 0; i < bots; i++) localPlayers[i + (spectating ? 0 : 1)] =
                    i == 0 ? "Computer AI" : "Computer " + (i + 1);
                  computerMatch = true;
                  ScreenSwitchHelpers.switchScreen(false, true, -3, MatchingFieldValidator.field_r);
                  continue;
                }
                $&`)
      .replace('new String[]{var3, ImageProducerRasterBuffer.field_n, HighscoreEntry.field_l, TextTableInitializer.field_c};',
        'computerMatch ? localPlayers : $&\n            if (computerMatch && !spectating) localPlayers[0] = var3;')
      .replace('SpriteState.field_z = new BattleScreen(false, 0, 3, false, var4_ref_String__, 0, var5_array, var6, var7, 0, 0,',
        `if (computerMatch) prepareComputerPlayers(var5_array, var6);
              SpriteState.field_z = new BattleScreen(false, computerMatch ? computerClock : 0, computerMatch ? computerTheme : 3, false, var4_ref_String__, computerMatch && spectating ? -2 : 0, var5_array, var6, var7, computerMatch ? computerSeed : 0, 0,`)
      .replace('ScreenSwitchHelpers.switchScreen(LoadingTask.field_d, true, 14, -1);',
        `ScreenSwitchHelpers.switchScreen(LoadingTask.field_d, true, computerMatch ? -1 : 14, -1);
              if (computerMatch) {
                computerMatch = false;
                // Keep the original multiplayer session active while the
                // practice engine runs the battle locally.
                PlayerInfoPanel.field_Ob = true;
                ViewControllerHelpers.field_a = !spectating;
                StatefulTextPainter.field_w = spectating;
                if (spectating) {
                  OverlayHelpers.field_b = SpriteState.field_z;
                  SpriteState.field_z = null;
                } else {
                  ChatLine.updateTurnCaptions(-3);
                  ArchiveIndex.updatePlayerCaptions((byte) 121);
                  ValidationHelpWidget.openDropTargetsTwice((byte) -53);
                }
              }`);
    if (path.endsWith('/DelegatingCanvas.java')) return source.replace(
      /if \(StatefulTextPainter.field_p == 6\) \{\s+if \(null == GradientBarButton.field_O.getUnitByOwner\(0, true\)\) \{/,
      `$&
            if (GradientBarButton.field_O.playerNames == ArcanistsMulti.localPlayers) return;`);
    if (path.endsWith('/BattleScreen.java')) return source
      // Escape must offer Resign to players and Return to Lobby to
      // observers. The tutorial's End Game abandons the entire session.
      .replace(/var3Lifetime1 = 1;\s+if \(this\.field_ab\) \{/,
        'var3Lifetime1 = 1; if (this.field_ab || this.field_V.playerNames == ArcanistsMulti.localPlayers) {')
      .replace(/(final void sendTurnCommand(?:59|60)\([^{}]+\) \{[^{}]+try \{\s+)if \(!this\.field_ab\)/g,
        '$1if (!this.field_ab && this.field_V.playerNames != ArcanistsMulti.localPlayers)')
      .replace('this.field_J = param0.readUnsignedByte((byte) 80);', `$&
            if (!this.field_ab && this.field_V.playerNames == ArcanistsMulti.localPlayers &&
                this.field_V.getCurrentPlayer(false) == this.field_I) this.field_V.setAnimating(true);`)
      // This tutorial helper casts on unit zero on every frame. In a match
      // players choose their own gate and bots act once on their own turn.
      .replace('WhirlpoolHasher.resetTutorialUnit(var6, true);',
        'if (this.field_V.playerNames != ArcanistsMulti.localPlayers) $&')
      .replace('this.field_V.isGameOver(this.field_J, -93)) {', `$&
                if (this.field_V.playerNames == ArcanistsMulti.localPlayers) {
                  ArcanistsMulti.finishComputerMatch(this.field_V.getCurrentPlayer(false));
                  return;
                }`)
      .replace('this.field_V.getCurrentPlayer(false) != 0) {',
        '(this.field_V.getCurrentPlayer(false) != 0 || (this.field_V.playerNames == ArcanistsMulti.localPlayers && ArcanistsMulti.spectating))) {')
      .replace('UiContainer.selectMenuPage((byte) 83, 0);', 'UiContainer.selectMenuPage((byte) 83, param4 == ArcanistsMulti.localPlayers ? 6 : 0);');
    if (path.endsWith('/Battle.java')) return source
      // Observe a wizard's action after movement/selection processing. A
      // spell attempt says nothing about damage or the resulting position.
      .replace('int var15Lifetime1 = ConnectionState.greatestCommonDivisor(var14, var13, false);', `$&
          if (this.playerNames == ArcanistsMulti.localPlayers && var12.unitId == var4) {
            try {
              LocalArcPlanner.observe(var4, var10, var12.health, var12.y > arenaHeight ? 1 : 0);
            } catch (UnsatisfiedLinkError noBrowserHost) {}
          }`)
      // A local multiplayer battle runs on the practice screen (6).
      // Spend and refund the original per-slot charges as in online play.
      .replaceAll('-1 == StatefulTextPainter.field_p',
        '(-1 == StatefulTextPainter.field_p || this.playerNames == ArcanistsMulti.localPlayers)')
      .replace('StatefulTextPainter.field_p == -1) {',
        '(StatefulTextPainter.field_p == -1 || this.playerNames == ArcanistsMulti.localPlayers)) {')
      .replace('StatefulTextPainter.field_p == 7) {',
        '(StatefulTextPainter.field_p == 7 || this.playerNames == ArcanistsMulti.localPlayers)) {')
      .replace(
      'final void advanceToNextPlayer(int obfuscationGuard) {', `
    // Snapshot for tools/browser-accounts/arcanists-ai.mjs. Pass the
    // half-resolution mask directly to avoid interpreting a pixel loop.
    final void playTacticalTurn(BattleUnit wizard) {
        int seat = currentPlayer;
        int count = 0;
        for (IntrusiveNode n = units.first(12623); n != null; n = units.next(0)) count++;
        int[] state = new int[6 + 16 * 4 + count * 8];
        state[0] = seat;
        state[1] = round;
        state[2] = playerCount;
        state[3] = arenaWidth;
        state[4] = arenaHeight;
        state[5] = playerSpellbook[seat] == 0 ? field_X[seat] / 20 : 0;
        int k = 6;
        for (int i = 0; i < 16; i++) {
            int id = spellSlots[seat][i];
            state[k++] = id;
            state[k++] = spellCharges[seat][i];
            state[k++] = spellRecharge[seat][i];
            state[k++] = id < 0 ? 0 : BattleScreen.field_d[id];
        }
        for (IntrusiveNode n = units.first(12623); n != null; n = units.next(0)) {
            BattleUnit u = (BattleUnit)n;
            state[k++] = u.unitId;
            state[k++] = u.ownerPlayer;
            state[k++] = u.unitType;
            state[k++] = u.health;
            state[k++] = u.field_q;
            state[k++] = u.size;
            state[k++] = u.x;
            state[k++] = u.y;
        }
        int[] actions = new int[14];
        int moves = 0;
        try {
            moves = LocalArcPlanner.plan(state, terrainMask.field_m, actions);
        } catch (UnsatisfiedLinkError unavailable) {
            // Standalone Java has no browser host.
            for (int i = 0; i < playerCount; i++) {
                BattleUnit other = getUnitByOwner(i, true);
                if (i != seat && other != null) {
                    actions = new int[]{seat, other.x, other.y, -1000, 0, 12, 45};
                    moves = 1;
                    break;
                }
            }
        }
        for (int i = 0; i < moves * 7; i += 7) {
            int spell = actions[i + 5];
            if (spell != 158 && !canOwnerCast(spell, true, seat)) break;
            queueAction(seat, spell, (byte) 77, actions[i + 6], actions[i + 1], actions[i + 2],
                        actions[i + 4], wizard.unitId, actions[i + 3]);
        }
        setAnimating(true);
    }

    $&
        if (this.playerNames == ArcanistsMulti.localPlayers) {
          this.previousPlayer = this.currentPlayer;
          for (int i = 0; i < this.playerCount; i++) {
            this.round++;
            this.currentPlayer = (this.currentPlayer + 1) % this.playerCount;
            if (this.getUnitByOwner(this.currentPlayer, true) != null) return;
          }
          ArcanistsMulti.finishComputerMatch(-1);
          return;
        }`);
    if (path.endsWith('/ClientIOException.java')) return source
      // The tutorial picks one enemy against the wizard and then resets
      // to the last seat. For a real roster, let every surviving seat act.
      .replace('var4 = GradientBarButton.field_O.getUnitByOwner(0, true);', `$&
          boolean local = GradientBarButton.field_O.playerNames == ArcanistsMulti.localPlayers;
          if (local) {
            Battle game = GradientBarButton.field_O;
            int current = game.getCurrentPlayer(false);
            var2 = game.getUnitByOwner(current, true);
            BattleUnit wizard = (BattleUnit) var2;
            if (wizard != null && wizard.y >= game.arenaHeight + 128 && wizard.getLinkedUnit(24501) == null) {
              // Look outwards from the middle for surviving ground. Reuse
              // the game's landing check and its normal charge/health cost.
              for (int i = 0; i < game.arenaWidth / 32; i++) {
                int x = game.arenaWidth / 2 + ((i & 1) == 0 ? i : -i - 1) * 16;
                if (x < wizard.size || x >= game.arenaWidth - wizard.size) continue;
                int y = 0;
                while (y < game.arenaHeight && game.terrainSprite.field_m[y * game.arenaWidth + x] == 0) y++;
                if (y == game.arenaHeight || !game.canStandAt(x, wizard, -16, y - 4)) continue;
                game.queueAction(current, 4, (byte) 77, 0, x, y - 4, y - 4, wizard.unitId, x);
                break;
              }
              // With no safe destination, end the turn and take water damage.
              game.setAnimating(true);
              return;
            }
            // The tutorial directly queues offensive spells without
            // consulting the book restriction. Open with Wind Shield.
            if (wizard != null && game.field_f) {
              int defence = ArcanistsMulti.tactical[current] ? 2 : 38;
              if (game.canOwnerCast(defence, true, current))
                game.queueAction(current, defence, (byte) 77, 1, wizard.x, wizard.y, wizard.y, wizard.unitId, wizard.x);
              game.setAnimating(true);
              return;
            }
            if (wizard != null && ArcanistsMulti.tactical[current]) {
              game.playTacticalTurn(wizard);
              return;
            }
            var4 = null;
            for (int i = 0, targets = 0; i < game.playerCount; i++) {
              BattleUnit other = game.getUnitByOwner(i, true);
              if (other != null && i != current) {
                targets++;
                if (Math.random() * targets < 1) var4 = other;
              }
            }
            if (var4 == null || var2 == null) return;
          }`)
      .replace('GradientBarButton.field_O.setCurrentPlayer(-4207, 3);', 'if (GradientBarButton.field_O.playerNames != ArcanistsMulti.localPlayers) $&');
    if (path.endsWith('/BattleResetHelpers.java')) return source
      .replace('if (DelegatingCanvas.field_c[GradientBarButton.field_O.getArenaTheme(-31497) + 1] != null) {',
        'if (computer) ArcanistsMulti.pendingArenaTrack = GradientBarButton.field_O.getArenaTheme(-31497) + 1; else $&')
      .replace('WhirlpoolHasher.field_k = 0;', `boolean computer = GradientBarButton.field_O.playerNames == ArcanistsMulti.localPlayers;
          WhirlpoolHasher.field_k = computer ? 5 : 0;`)
      .replace('GradientBarButton.field_O.setSeed(3, true);', 'if (!computer) { $&')
      .replace('GradientBarButton.field_O.generateTerrain(649860712, true);', '$& }')
      .replace('GradientBarButton.field_O.clearUnits((byte) -96);', 'if (!computer) $&')
      // BattleScreen already generated the wizard spawns and spellbooks.
      // Only the tutorial should give seat zero three spells and add monsters.
      .replace(/GradientBarButton\.field_O\.clearFirstPlayerSlots\(\(byte\) 19\);(?=\s+GradientBarButton\.field_O\.setSpellSlot\(0, 0, -1, 59, 0\);)/,
        'if (!computer) { $&')
      .replace('GradientBarButton.field_O.setPlayerCount(4, (byte) -105);',
        '$& } else if (ArcanistsMulti.spectating) ClientIOException.updateAiTargets(-20602);');
  }
  if (slug === 'voidhunters') {
    if (path.endsWith('/MissionState.java')) return source.replace(
      'this.setMissionPhase(6, -7, Particle.field_l * 10);', `$&
          if (WaterNoiseGpuMaterialEffect.computerSeats > 1 && !this.hasNextRound(24416)) {
            RequestNewestBlackboxRecording.field_p.writeIsaacByte(24335, 243);
          }`);
    if (path.endsWith('/VoidHunters.java')) return source
      // The title screen can keep a sandbox running behind the menu. Lobby
      // entry must retire it or the applet treats the roster as in-game chat.
      .replace('if (-4 == AgeValidator.field_f) {', `$&
          if (MatchingFieldValidator.field_g != null && !MatchingFieldValidator.field_g.networked) {
            MatchingFieldValidator.field_g = null;
            GetThrusterSmallForce.field_o = false;
            GetMessageFadetime.field_o = false;
            SetShipTeamAction.field_f = false;
            IntegerRecordWritePackets.field_a = false;
          }`)
      .replace('if (param0 == 14) {', `$&
          if (WaterNoiseGpuMaterialEffect.computerSeats > 1) {
            WaterNoiseGpuMaterialEffect.computerSeats = 0;
            MatchingFieldValidator.field_g = null;
            GetThrusterSmallForce.field_o = false;
            GetMessageFadetime.field_o = false;
          }`)
      .replace('private final void handleServerPacket(int param0, int param1) {', `$&
        if (param0 == 57) {
          ColorKeyScaleTextureOperation.completeMenuTransition(param1 + 991426336);
          GraphicsPresentException.field_a = false;
          WaterNoiseGpuMaterialEffect.startOfflineGame(false, false, true);
          return;
        }`);
    if (path.endsWith('/WaterNoiseGpuMaterialEffect.java')) return source
      .replace('final static void startOfflineGame(boolean param0, boolean param1) {', `$&
        startOfflineGame(param0, param1, false);
    }
    final static void startOfflineGame(boolean param0, boolean param1, boolean computer) {`)
      .replace('final static void startOfflineGame(boolean param0, boolean param1, boolean computer) {',
        'static int computerSeats; static boolean watchingAi;\n    $&')
      .replace(/(int )?var4 = 2;/, `$1var4 = computer ? AccountNameAvailabilityReplies.field_b.readUnsignedByte((byte) -107) : 2;
        computerSeats = 0;
        watchingAi = false;
        if (computer) {
          int bots = AccountNameAvailabilityReplies.field_b.readUnsignedByte((byte) -107);
          watchingAi = AccountNameAvailabilityReplies.field_b.readUnsignedByte((byte) -107) != 0;
          computerSeats = bots + (watchingAi ? 0 : 1);
          var3 = new String[computerSeats];
          var3[0] = var2;
          for (int i = 0; i < bots; i++) var3[i + (watchingAi ? 0 : 1)] =
            i == 0 ? "Computer AI" : "Computer " + (i + 1);
        }`);
    if (path.endsWith('/World.java')) return source.replace(
      /if \(!var12.connected &&\s+SetMissionResnetResourceTickTime.field_p == 1\) \{/,
      `if ((param2.length == WaterNoiseGpuMaterialEffect.computerSeats &&
                  (WaterNoiseGpuMaterialEffect.watchingAi || var11.getOwner((byte) -117) > 0)) ||
                  (!var12.connected && SetMissionResnetResourceTickTime.field_p == 1)) {`);
  }
  if (slug === 'steelsentinels') {
    if (path.endsWith('/SteelSentinels.java')) return source.replace(
      'if (ArrayWidgetContainer.field_N == 57 ||', `if (ArrayWidgetContainer.field_N == 57) {
                QuickChatHelpDialog.switchToRequestedScreen(true);
                WeightedCacheEntry.field_H = false;
                SettingSearchHelpers.field_c = null;
                int speed = LoginConnectionStage.field_d.readUnsignedByte((byte) -110);
                int tier = LoginConnectionStage.field_d.readUnsignedByte((byte) -90);
                int seed = LoginConnectionStage.field_d.readInt(0);
                int bots = LoginConnectionStage.field_d.readUnsignedByte((byte) -90);
                boolean spectator = LoginConnectionStage.field_d.readUnsignedByte((byte) -90) != 0;
                int terrain = seed & 15;
                int mode = terrain == 1 || terrain == 4 ? 1 : terrain == 5 ? 3 : 0;
                BoundedUrlRequest.field_i = new GameplayController(false, seed, speed,
                  spectator ? new String[0] : new String[]{GrowableIntList.field_l}, spectator ? -2 : 0, false,
                  new int[][]{DesignerPageTables.field_b}, mode, tier, false, false, bots);
                IterableNodeHashTable.switchScreen(-1, ArticulatedPart.field_B, -1, 0);
                Sprite.field_k = true;
                continue;
              }
              $&`);
    if (path.endsWith('/GameplayController.java')) return source
      .replace('class GameplayController {', '$&\n    private boolean localAiMatch;')
      .replace('this.field_e = new int[var3];', `$&
          if (this.localAiMatch && this.world.playerCount == 1 && this.world.computerPlayerCount == 1 && this.field_W.length == 2) {
            Sentinel first = this.field_W[0], second = this.field_W[1];
            int outcome = Integer.compare(first.field_vb, second.field_vb);
            if (first.playerId != 0) outcome = -outcome;
            ClockAndCookieHelpers.field_g.writeCipheredOpcode(outcome == 0 ? 242 : outcome > 0 ? 240 : 241, (byte) -117);
          } else if (this.localAiMatch) ClockAndCookieHelpers.field_g.writeCipheredOpcode(243, (byte) -117);`)
      // Training uses this constructor too. Only the local match opening
      // supplies extra players. Preserve the original count for every mission.
      .replace(/GameplayController\((boolean param0, int param1, [^)]+)\) \{/, `$&
        this(param0, param1, param2, param3, param4, param5, param6, param7, param8, param9, param10, 0);
    }
    GameplayController($1, int bots) {
        this.localAiMatch = bots > 0;`)
      .replace('param7, var12_int, param8, param9, param10);',
        'param7, bots > 0 ? -bots : var12_int, param8, param9, param10);');
    if (path.endsWith('/CombatWorld.java')) return source
      // Only a local opening passes a negative count. Preserve mission seed rules.
      .replace('if (this.mapSeed % 8 != 0 &&', 'if (param6 < 0) param6 = -param6; else if (this.mapSeed % 8 != 0 &&')
      .replace('var15 = var14 * 2 / this.playerCount;', 'var15 = var14 * 2 / (this.playerCount + param6);');
  }
  if (slug === 'bachelorfridge') {
    if (path.endsWith('/BachelorFridge.java')) return source.replace(
      'if (IncomingGamePacketState.field_a == 14) {', `if (IncomingGamePacketState.field_a == 57) {
                      StatusEffectInfo.refreshActiveClientScreen(true);
                      AccountConfirmationAndInputState.field_b = false;
                      ReportReasonDialog.initializeBattleInterface(-28716, true);
                      continue;
                    }
                    $&`);
    if (path.endsWith('/ReportReasonDialog.java')) return source
      .replace('final static void initializeBattleInterface(int param0) {', `static boolean watchingAi;
    $&
        initializeBattleInterface(param0, false);
    }
    final static void initializeBattleInterface(int param0, boolean computer) {
        watchingAi = false;`)
      .replace('String[] var6 = new String[]{CreatureRemovalConfirmationDialog.field_l};',
        `$&
        if (computer) {
          var1 = BrickPatternOperator.field_m.readUnsignedByte(16711935);
          var2 = BrickPatternOperator.field_m.readUnsignedByte(16711935);
          var3 = BrickPatternOperator.field_m.readUnsignedByte(16711935);
          var4 = BrickPatternOperator.field_m.readUnsignedByte(16711935);
          var5 = BrickPatternOperator.field_m.readUnsignedByte(16711935);
          int bots = BrickPatternOperator.field_m.readUnsignedByte(16711935);
          watchingAi = BrickPatternOperator.field_m.readUnsignedByte(16711935) != 0;
          String name = var6[0];
          var6 = new String[bots + (watchingAi ? 0 : 1)];
          var6[0] = name;
          for (int i = 0; i < bots; i++) var6[i + (watchingAi ? 0 : 1)] =
            i == 0 ? "Computer AI" : "Computer " + (i + 1);
        }`);
    if (path.endsWith('/CreatureSelectPanel.java')) return source.replace(
      'final void updateCreatureSelectionPanel(byte param0) {', `$&
        if (ReportReasonDialog.watchingAi) {
          if (this.field_d) return;
          int size = 0;
          for (int i = 0; i < this.field_b.length; i++) {
            if (this.field_b[i] != null && size < this.field_f.field_h.field_k) {
              this.field_e |= 1 << i;
              size++;
            }
          }
          CreatureActor[] roster = new CreatureActor[size];
          int next = 0;
          for (int i = 0; i < this.field_b.length; i++) if ((this.field_e & (1 << i)) != 0) {
            roster[next++] = this.field_b[i];
          }
          this.field_f.placePlayerRoster(this.field_e, roster, false);
          this.field_d = true;
          return;
        }`);
    if (path.endsWith('/BattleScreen.java')) return source.replace(
      /if \(this.field_e.field_a &&\s*!this.field_cb &&\s*this.field_u <= 500\)/,
      'if (!this.field_cb && (ReportReasonDialog.watchingAi || (this.field_e.field_a && this.field_u <= 500)))');
    if (path.endsWith('/BattleSessionController.java')) return source
      .replace('this.field_d.initializePlayerRoster(param0 ^ 1, var4, 0);', `$&
          for (int seat = 1; seat < this.field_d.playerCount; seat++) {
            BattleCreature[] copy = new BattleCreature[var7.length];
            for (int i = 0; i < var7.length; i++) {
              if (var7[i] != null) copy[i] = new BattleCreature(var7[i], this.field_d, seat, i);
            }
            this.field_d.initializePlayerRoster(param0 ^ 1, copy, seat);
          }`)
      .replace('this.field_d.submitPlayerOrders(param1, 0, (byte) -31);',
        `if (!ReportReasonDialog.watchingAi) $&
            for (int seat = ReportReasonDialog.watchingAi ? 0 : 1; seat < this.field_d.playerCount; seat++) this.field_d.submitComputerOrders(seat);`);
    if (path.endsWith('/BattleState.java')) return source
      .replace('final void endMatch(boolean param0, int param1) {', `$&
        if (this.playerCount > 1) {
          StandardContentDialog.field_fb.writeCipheredByte(param1 < 0 ? 242 : param1 == 0 ? 240 : 241, (byte) 108);
        }`)
      .replace('final void submitPlayerOrders(', `final void submitComputerOrders(int seat) {
        CreatureOrder[] orders = new CreatureOrder[7];
        for (BattleCreature c : this.rosters[seat].field_b) {
          if (c == null || c.isDown(115)) continue;
          int[] target = this.chooseRageAttackTarget(c, 0);
          if (target == null) continue;
          AttackOrder attack = new AttackOrder(24, c);
          attack.field_j = target[0];
          attack.field_k = target[1];
          orders[c.rosterSlot] = attack;
        }
        this.submitPlayerOrders(orders, seat, (byte) -31);
    }

    $&`);
  }
  return source;
}
