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

export function openLocalSimulation(slug, name, computer, send, rated, map = -1, options) {
  const opening = localSimulations.get(slug);
  if (!opening) return null;
  let bytes = [];
  if (slug === 'arcanistsmulti') {
    // Resolve Random per match, including Arcane Crystals. Keep all 32 seed bits independent.
    const selected = options ? arcanistsRoomMaps[options[1]] : map;
    const theme = selected === -1 ? Math.floor(Math.random() * arcanistsMaps.length) : selected;
    bytes = [theme, ...crypto.getRandomValues(new Uint8Array(4)), options?.[0] ?? 0];
  } else if (slug === 'kickabout') {
    if (options) bytes = [options[0]];
  } else if (slug === 'bachelorfridge') {
    // BattleState expects actual roster size and a one-based mode.
    bytes = options ? [options[0], options[1], options[2] + 3, options[3] + 1, options[4]] : [3, 0, 2, 1, 3];
  } else if (slug === 'voidhunters') {
    bytes = [options?.[0] ?? 0];
  } else if (slug === 'steelsentinels') {
    bytes = options ? [options[0], options[1]] : [1, 2];
  } else if (slug === 'tombracer') {
    bytes = options ? [options[0] + 3, options[1] + 2] : [0, 1];
  } else if (slug === 'pixelate') {
    // Rated flag, player count, local seat, names, difficulty, race length, skin and random seed.
    const seed = Math.floor(Math.random() * 0x7fffffff);
    bytes = [Number(rated), 2, 0, 0, ...name, 0, 0, ...computer, 0, options?.[0] ?? 0, options?.[1] ?? 0, 0,
      seed >>> 24, seed >>> 16 & 255, seed >>> 8 & 255, seed & 255, 0];
  } else if (slug === 'vertigo2') {
    // Level numbers are one-based in the menu. Co-op has 30 maps, Paint-off has 40.
    const [mode, first, count] = options ?? [1, 0, 0];
    const total = mode ? 40 : 30;
    const level = Math.max(0, Math.min(first * 5, total) - 1);
    const length = Math.min([1, 5, 10, total][count], total - level);
    bytes = [mode + 1, level, level, length, 0, 0, 0, 0, Number(rated), 2, 2, ...name, 0, ...computer, 0, 0];
  }
  return {
    serverLengths: {[opening]: -2, 59: 0, 62: 5},
    clientLengths: slug === 'pixelate' ? {57: 0, 58: 3, 59: 0, 60: 0, 61: 0, 64: 0} : {},
    start() { send(opening, bytes); },
    handle(opcode) {
      if (slug === 'pixelate' && opcode === 60) send(62, [1, 0, 0, 0, 1]);
      if (slug === 'pixelate' && opcode === 61) send(59, []);
      return false;
    },
    close() {},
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
    private void playComputerPiece() {
        PlayerBoard b = this.field_a.boards[1];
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
        this.field_d[1].applyInput(0, action);
    }

    private final void tickMultiplayer(int param0) {
        if (!this.field_r && !this.field_u) {
          this.computerTicks++;
          if (this.computerTicks % 9 == 0) this.playComputerPiece();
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
        if (!this.field_a && this.field_j == 2 && this.field_l.length == 2) {
          LobbyRoom.field_Wb.writeCipheredByte(param1 < 0 ? 242 : 240 + param1, 119);
        }`);
    if (path.endsWith('/Vertigo2.java')) return source.replace(
      'new GameplayScreen(true, var11, var10,', 'new GameplayScreen(false, var11, var10,');
    if (path.endsWith('/GameplayScreen.java')) return source.replace(
      'this.field_D.tickMatch(this.field_L, 20, this.field_F);', `if (this.field_L.length == 2) {
              int tick = this.field_D.field_r.field_n;
              int input = var4 & 60;
              if (input == 0 || tick % 120 < 12) input = 4 << ((tick / 120) & 3);
              this.field_L[1] = input | (tick % 35 < 5 ? 1 : 0);
            }
            this.field_D.tickMatch(this.field_L, 20, this.field_F);`);
  }
  if (slug === 'tombracer') {
    if (path.endsWith('/TombRacer.java')) return source.replace(
      'final boolean handleGamePacket(int param0, BitPacketBuffer param1, byte param2) {', `$&
        if (param0 == 64) {
          RandomMazeBehaviour.field_n = false;
          int rooms = param1.readUnsignedByte(255);
          int wins = param1.readUnsignedByte(255);
          TextBlockLayout.startSinglePlayerMatch(0, (byte) 101, 0, rooms, wins);
          return true;
        }`);
    if (path.endsWith('/TextBlockLayout.java')) return source
      .replace('final static void startSinglePlayerMatch(int param0, byte param1, int param2) {', `$&
        startSinglePlayerMatch(param0, param1, param2, -1, 1);
    }
    final static void startSinglePlayerMatch(int param0, byte param1, int param2, int rooms, int wins) {
        boolean computer = rooms >= 0;`)
      .replace('SinglePlayerCourseGenerator var6 = new SinglePlayerCourseGenerator(param0, var5);', `$&
        if (rooms > 0) var6.roomCount = Math.min(rooms, var6.roomCount);`)
      .replace('ModelVertexAttachment.getCourseRoomCount(26499, param0), 0, 1, param2,', 'var6.roomCount, 0, wins, param2,')
      .replace('String[] var4 = new String[1];', 'String[] var4 = computer ? new String[]{var3, "Computer AI"} : new String[1];')
      .replace('new boolean[]{ReportAbuseDialog.field_ub > 0 ? true : false}', 'computer ? new boolean[]{ReportAbuseDialog.field_ub > 0, false} : $&');
    if (path.endsWith('/CharacterSelectPhase.java')) return source.replace(
      'this.onCharacterChosen(this.screen.localPlayerIndex, 0, param1);', `$&
          if (this.screen.matchState.playerCount == 2) this.onCharacterChosen(1, 0, param1 == 0 ? 1 : 0);`);
    if (path.endsWith('/MatchScreen.java')) return source
      .replace('this.matchState.declareWinner(param0, (byte) 119);', `$&
        if (this.protocol == null && this.matchState.playerCount == 2) {
          CollisionGridEntryNodeBase.field_k.writeCipheredOpcode(param0 < 0 ? 242 : 240 + param0, -2988);
        }`)
      .replace('this.inputQueues[param1].push(79, var3);', `$&
        if (this.protocol == null && this.matchState.playerCount == 2 && param1 == 0) {
          int tick = this.matchState.getSimulationTick((byte) 115, 0);
          int direction = (var3 & 15) == 0 ? 2 : var3 & 15;
          this.inputQueues[1].push(79, direction | (tick % 30 < 4 ? 16 : 0));
        }`);
  }
  if (slug === 'arcanistsmulti') {
    // Let the usual practice transition prepare the arena, spells and sprites.
    if (path.endsWith('/ArcanistsMulti.java')) return source
      .replace('class ArcanistsMulti extends GameApplet {', `$&
    private static boolean computerMatch;
    private static int computerTheme;
    private static int computerSeed;
    private static int computerClock;

    static void finishComputerMatch(int result) {
        // Use the practice exit once, allowing its screen transition to finish.
        if (DecimalCheckHelpers.field_h) return;
        StatusMessageHelpers.field_e.writeOpcode((byte) -59, result);
        SpriteState.field_z.returnToLobby(-111, false);
        DecimalCheckHelpers.field_h = true;
        MusicCrossfadeStream.field_A = false;
    }`)
      .replace('if (LoginMessageTable.field_g == 57 ||', `if (LoginMessageTable.field_g == 57) {
                  ScreenTransitionHelpers.switchToRequestedScreen((byte) 80);
                  PlayerInfoPanel.field_Ob = false;
                  computerTheme = UiContainer.field_z.readUnsignedByte((byte) 100);
                  computerSeed = UiContainer.field_z.readInt(-10674);
                  computerClock = UiContainer.field_z.readUnsignedByte((byte) 100);
                  computerMatch = true;
                  ScreenSwitchHelpers.switchScreen(false, true, -3, MatchingFieldValidator.field_r);
                  continue;
                }
                $&`)
      .replace('new String[]{var3, ImageProducerRasterBuffer.field_n, HighscoreEntry.field_l, TextTableInitializer.field_c};',
        'computerMatch ? new String[]{var3, "Computer AI"} : $&\n            computerMatch = false;')
      .replace('new BattleScreen(false, 0, 3, false, var4_ref_String__, 0, var5_array, var6, var7, 0, 0,',
        'new BattleScreen(false, var4_ref_String__.length == 2 ? computerClock : 0, var4_ref_String__.length == 2 ? computerTheme : 3, false, var4_ref_String__, 0, var5_array, var6, var7, var4_ref_String__.length == 2 ? computerSeed : 0, 0,')
      .replace('ScreenSwitchHelpers.switchScreen(LoadingTask.field_d, true, 14, -1);',
        'ScreenSwitchHelpers.switchScreen(LoadingTask.field_d, true, var4_ref_String__.length == 2 ? -1 : 14, -1);');
    if (path.endsWith('/DelegatingCanvas.java')) return source.replace(
      /if \(StatefulTextPainter.field_p == 6\) \{\s+if \(null == GradientBarButton.field_O.getUnitByOwner\(0, true\)\) \{/,
      `$&
            if (GradientBarButton.field_O.playerNames.length == 2) {
              ArcanistsMulti.finishComputerMatch(241);
              return;
            }`);
    if (path.endsWith('/BattleScreen.java')) return source
      .replace('this.field_V.isGameOver(this.field_J, -93)) {', `$&
                if (this.field_V.playerNames.length == 2) {
                  boolean home = this.field_V.getUnitByOwner(0, true) != null;
                  boolean away = this.field_V.getUnitByOwner(1, true) != null;
                  // Advancing to the next tutorial would require four seats.
                  ArcanistsMulti.finishComputerMatch(home == away ? 242 : home ? 240 : 241);
                  return;
                }`)
      .replace('UiContainer.selectMenuPage((byte) 83, 0);', 'UiContainer.selectMenuPage((byte) 83, param4.length == 2 ? 6 : 0);');
    // BattleScreen has already called regenerateTerrain and renderTerrainSprite.
    // Keep the original collision-tested spawns, including the AI's unit type.
    if (path.endsWith('/BattleUnit.java')) return source.replace(
      'BattleUnit(int unitType, int x, int y, int unitId, Battle battle, int ownerPlayer) {', `$&
        if (battle.playerNames.length == 2 && unitId == 1 && ownerPlayer == 1 && unitType == 0) unitType = 3;`);
    if (path.endsWith('/ClientIOException.java')) return source.replace(
      'GradientBarButton.field_O.setCurrentPlayer(-4207, 3);',
      'GradientBarButton.field_O.setCurrentPlayer(-4207, GradientBarButton.field_O.playerCount - 1);');
    if (path.endsWith('/BattleResetHelpers.java')) return source
      .replace('WhirlpoolHasher.field_k = 0;', `boolean computer = GradientBarButton.field_O.playerNames.length == 2;
          WhirlpoolHasher.field_k = computer ? 5 : 0;`)
      .replace('GradientBarButton.field_O.setSeed(3, true);', 'if (!computer) { $&')
      .replace('GradientBarButton.field_O.generateTerrain(649860712, true);', '$& }')
      .replace('GradientBarButton.field_O.clearUnits((byte) -96);', 'if (!computer) $&')
      .replace('GradientBarButton.field_O.addUnit((byte) -116, new BattleUnit(0, 707, 365,', 'if (!computer) { $&')
      .replace('GradientBarButton.field_O.setPlayerCount(4, (byte) -105);', '$& }');
  }
  if (slug === 'voidhunters') {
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
      .replace(/(int )?var4 = 2;/, `if (computer) var3 = new String[]{var2, "Computer AI"};
        $1var4 = computer ? AccountNameAvailabilityReplies.field_b.readUnsignedByte((byte) -107) : 2;`);
    if (path.endsWith('/World.java')) return source.replace(
      /if \(!var12.connected &&\s+SetMissionResnetResourceTickTime.field_p == 1\) \{/,
      `if ((param2.length == 2 && var11.getOwner((byte) -117) == 1) ||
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
                BoundedUrlRequest.field_i = new GameplayController(false, 0, speed,
                  new String[]{GrowableIntList.field_l}, 0, false,
                  new int[][]{DesignerPageTables.field_b}, 0, tier, false, false);
                IterableNodeHashTable.switchScreen(-1, ArticulatedPart.field_B, -1, 0);
                Sprite.field_k = true;
                continue;
              }
              $&`);
    if (path.endsWith('/GameplayController.java')) return source
      .replace('this.field_e = new int[var3];', `$&
          if (this.world.field_j && this.world.playerCount == 1 && this.world.computerPlayerCount == 1 && this.field_W.length == 2) {
            Sentinel first = this.field_W[0], second = this.field_W[1];
            int outcome = Integer.compare(first.field_vb, second.field_vb);
            if (first.playerId != 0) outcome = -outcome;
            ClockAndCookieHelpers.field_g.writeCipheredOpcode(outcome == 0 ? 242 : outcome > 0 ? 240 : 241, (byte) -117);
          }`)
      .replace('param7, var12_int, param8, param9, param10);',
      'param7, !param0 && param7 == 0 && param3.length == 1 ? 1 : var12_int, param8, param9, param10);');
    if (path.endsWith('/CombatWorld.java')) return source.replace(
      'var15 = var14 * 2 / this.playerCount;', 'var15 = var14 * 2 / (this.playerCount + param6);');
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
      .replace('final static void initializeBattleInterface(int param0) {', `$&
        initializeBattleInterface(param0, false);
    }
    final static void initializeBattleInterface(int param0, boolean computer) {`)
      .replace('String[] var6 = new String[]{CreatureRemovalConfirmationDialog.field_l};',
        `$&
        if (computer) {
          var1 = BrickPatternOperator.field_m.readUnsignedByte(16711935);
          var2 = BrickPatternOperator.field_m.readUnsignedByte(16711935);
          var3 = BrickPatternOperator.field_m.readUnsignedByte(16711935);
          var4 = BrickPatternOperator.field_m.readUnsignedByte(16711935);
          var5 = BrickPatternOperator.field_m.readUnsignedByte(16711935);
          var6 = new String[]{var6[0], "Computer AI"};
        }`);
    if (path.endsWith('/BattleSessionController.java')) return source
      .replace('this.field_d.initializePlayerRoster(param0 ^ 1, var4, 0);', `$&
          if (this.field_d.playerCount == 2) {
            BattleCreature[] copy = new BattleCreature[var7.length];
            for (int i = 0; i < var7.length; i++) {
              if (var7[i] != null) copy[i] = new BattleCreature(var7[i], this.field_d, 1, i);
            }
            this.field_d.initializePlayerRoster(param0 ^ 1, copy, 1);
          }`)
      .replace('this.field_d.submitPlayerOrders(param1, 0, (byte) -31);',
        '$&\n            if (this.field_d.playerCount == 2) this.field_d.submitComputerOrders();');
    if (path.endsWith('/BattleState.java')) return source
      .replace('final void endMatch(boolean param0, int param1) {', `$&
        if (this.playerCount == 2) {
          StandardContentDialog.field_fb.writeCipheredByte(param1 < 0 ? 242 : 240 + param1, (byte) 108);
        }`)
      .replace('final void submitPlayerOrders(', `final void submitComputerOrders() {
        CreatureOrder[] orders = new CreatureOrder[7];
        for (BattleCreature c : this.rosters[1].field_b) {
          if (c == null || c.isDown(115)) continue;
          int[] target = this.chooseRageAttackTarget(c, 0);
          if (target == null) continue;
          AttackOrder attack = new AttackOrder(24, c);
          attack.field_j = target[0];
          attack.field_k = target[1];
          orders[c.rosterSlot] = attack;
        }
        this.submitPlayerOrders(orders, 1, (byte) -31);
    }

    $&`);
  }
  return source;
}
