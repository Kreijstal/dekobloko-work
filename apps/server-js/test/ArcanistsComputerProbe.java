import java.util.Arrays;

// Use the compiled local launcher and the game's own spawn and turn code.
public final class ArcanistsComputerProbe {
    public static void main(String[] args) throws Exception {
        ArcanistsClientProbe.loadScene(args[0]);
        StatefulTextPainter.field_p = 6;
        WhirlpoolHasher.field_k = 5;
        for (int theme = 0; theme < 9; theme++) {
            run(theme, theme % 5 + 2, theme % 2 == 0);
        }
        spellCounters();
        cycleUnits();
        resignAndRematch();
    }

    private static void spellCounters() {
        String[] names = {"First", "Second"};
        ArcanistsMulti.localPlayers = names;
        ArcanistsMulti.spectating = false;
        int[] book = {0, 2, 4, 6, 8, 10, 12, 13, 14, 15, 16, 17, 18, 19, 20, -1};
        Battle game = new Battle(false, false, 0, 3, false, names, 501528339, 0,
            new int[2][18], new int[][]{book, book}, new int[2], 1000, new boolean[2]);
        GradientBarButton.field_O = game;
        game.regenerateTerrain(88);
        game.renderTerrainSprite(true);
        for (int turn = 0; turn <= 10; turn++) {
            game.resetTurnState(-111);
            game.runUntilIdle((byte) 72);
            game.refreshUnits((byte) -20);
            int seat = game.getCurrentPlayer(false);
            if (seat == 0) {
                int remaining = 5 - turn / 2;
                if (turn > 0 && (game.getSpellRecharge(16, -102, 0) != remaining ||
                    game.canOwnerCast(16, true, 0) != (remaining == 0)))
                    throw new AssertionError("Shield cooldown on turn " + turn);
                if (game.getSpellCharges(15, 0, -770226943) != Math.min(4, remaining)
                    || game.canOwnerCast(15, true, 0) != (remaining > 0))
                    throw new AssertionError("Magma Bomb count on turn " + turn);
                if (!game.canOwnerCast(14, true, 0)) throw new AssertionError("Lava Bomb should stay unlimited");
                if (turn < 10) {
                    BattleUnit wizard = game.getUnitByOwner(0, true);
                    int id = turn == 0 ? 16 : 15;
                    game.queueAction(0, id, (byte) -107, 45, wizard.x + 180, wizard.y - 100, 0, 0, -1000);
                    game.runUntilIdle((byte) 72);
                    if (turn == 0 && game.getSpellRecharge(16, -102, 0) != 5)
                        throw new AssertionError("Shield did not enter cooldown");
                    if (turn > 0 && game.getSpellCharges(15, 0, -770226943) != remaining - 1)
                        throw new AssertionError("Magma Bomb charge not spent");
                }
            } else if (game.getSpellRecharge(16, -102, 0) != 5 - turn / 2 ||
                game.getSpellCharges(15, 1, -770226943) != 4) {
                throw new AssertionError("Other seat changed counters");
            }
            game.updateTurnTimer((byte) 88, 0);
            game.runUntilIdle((byte) 72);
            game.advanceToNextPlayer(-1);
        }
    }

    private static void resignAndRematch() {
        String[] names = {"Player", "Computer AI"};
        int[][] outfits = new int[2][18], spells = new int[2][16];
        ArcanistsMulti.localPlayers = names;
        ArcanistsMulti.spectating = false;
        ArcanistsMulti.prepareComputerPlayers(outfits, spells);
        // Load the scene without the tutorial's UI assets, then use the
        // locally simulated turn and the original menu command handlers.
        BattleScreen screen = new BattleScreen(true, 0, 3, false, names, 0, outfits, spells,
            new int[2], 812345, 0, false, 0, new boolean[2]);
        SpriteState.field_z = screen;
        screen.field_ab = false;
        Battle game = screen.field_V;
        game.resetTurnState(-111);
        game.runUntilIdle((byte) 72);
        CipherPacketBuffer output = new CipherPacketBuffer(new byte[8]);
        output.installCipher(100, new int[4]);
        StatusMessageHelpers.field_e = output;
        screen.sendTurnCommand59(true);
        screen.sendTurnCommand60(26873);
        LoginMessageTable.field_g = 69;
        UiContainer.field_z = new CipherPacketBuffer(new byte[]{1});
        if (!screen.handleCurrentMessage((byte) -78) || screen.field_J != 1 || !game.isAnimating(true))
            throw new AssertionError("Resignation did not end the player's turn");
        game.updateTurnTimer((byte) 88, screen.field_J);
        game.runUntilIdle((byte) 72);
        if (!game.isGameOver(screen.field_J, -93) || game.getCurrentPlayer(false) != 1)
            throw new AssertionError("Resignation did not award the surviving wizard");
        ArcanistsMulti.finishComputerMatch(1);
        ArcanistsMulti.finishComputerMatch(1);
        if (!screen.field_ab || !game.hasStats(1)) throw new AssertionError("Missing multiplayer results");
        screen.sendTurnCommand61((byte) -61);
        if (output.position != 4) throw new AssertionError("Unexpected number of result commands");
        output.position = 0;
        output.installCipher(100, new int[4]);
        for (int opcode : new int[]{59, 60, 241, 61}) {
            if (output.readOpcode((byte) 64) != opcode) throw new AssertionError("Expected command " + opcode);
        }
    }

    // Reproduce pressing C in a four-player Graveyard battle. The other
    // three wizards must be skipped even when no summon can be selected.
    private static void cycleUnits() throws Exception {
        String[] names = {"Player", "Computer AI", "Computer 2", "Computer 3"};
        int[][] outfits = new int[4][18], spells = new int[4][16];
        ArcanistsMulti.localPlayers = names;
        ArcanistsMulti.spectating = false;
        ArcanistsMulti.prepareComputerPlayers(outfits, spells);
        BattleScreen screen = new BattleScreen(true, 0, 5, false, names, 0, outfits, spells,
            new int[4], -705828412, 0, false, 0, new boolean[4]);
        Battle game = screen.field_V;
        BattleUnit wizard = game.getUnitByOwner(0, true);
        java.lang.reflect.Method cycle = BattleScreen.class.getDeclaredMethod("getSelectedUnit", int.class);
        cycle.setAccessible(true);
        for (int press = 0; press < 10; press++) {
            if (cycle.invoke(screen, 10781) != wizard) throw new AssertionError("Lost the selected wizard");
        }
        BattleUnit ally = new BattleUnit(2, wizard.x, wizard.y, 4, game, 0);
        game.addUnit((byte) -116, ally);
        if (cycle.invoke(screen, 10781) != ally || cycle.invoke(screen, 10781) != wizard)
            throw new AssertionError("C did not cycle between the wizard and its summon");

        // A submerged bot used to trigger the tutorial's seat-zero gate on
        // every frame. Run the actual queued spell on the reported map.
        GradientBarButton.field_O = game;
        game.setCurrentPlayer(-4207, 1);
        game.resetTurnState(-111);
        game.runUntilIdle((byte) 72);
        BattleUnit bot = game.getUnitByOwner(1, true);
        int x = wizard.x, y = wizard.y;
        game.eraseUnitMask(bot, 0);
        bot.y = game.arenaHeight + 128;
        bot.subpixelY = bot.y << 4;
        ClientIOException.updateAiTargets(-20602);
        if (!game.hasPendingActions(-127)) throw new AssertionError("No gate queued for submerged bot");
        game.runUntilIdle((byte) 72);
        if (wizard.x != x || wizard.y != y) throw new AssertionError("Gate moved seat zero");
        if (bot.y >= game.arenaHeight || game.hasPendingActions(-127))
            throw new AssertionError("Gate did not finish above water");
        game.updateTurnTimer((byte) 88, 0);
        game.advanceToNextPlayer(-1);
        if (game.getCurrentPlayer(false) != 2) throw new AssertionError("Turn did not advance after gate");

        // Destroying all available ground must not cause another attempt.
        BattleUnit next = game.getUnitByOwner(2, true);
        game.resetTurnState(-111);
        game.eraseUnitMask(next, 0);
        next.y = game.arenaHeight + 128;
        next.subpixelY = next.y << 4;
        Arrays.fill(game.terrainSprite.field_m, (byte) 0);
        ClientIOException.updateAiTargets(-20602);
        if (!game.isAnimating(true) || game.hasPendingActions(-127))
            throw new AssertionError("No landing should end the bot's turn without a cast");
    }

    private static void run(int theme, int seats, boolean spectating) {
        String[] names = new String[seats];
        int[][] outfits = new int[seats][18], spells = new int[seats][16];
        for (int i = 0; i < seats; i++) names[i] = "Player " + i;
        final int[] mySpells = {0, 2, 4, 6, 8, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20};
        spells[0] = mySpells.clone();
        Arrays.fill(outfits[0], 1);
        int[] mine = outfits[0].clone();
        ArcanistsMulti.localPlayers = names;
        ArcanistsMulti.spectating = spectating;
        ArcanistsMulti.prepareComputerPlayers(outfits, spells);
        if (!spectating && (!Arrays.equals(outfits[0], mine) || !Arrays.equals(spells[0], mySpells)))
            throw new AssertionError("Local player's outfit or spells changed");
        int[] limits = {12, 54, 12, 12, 42, 42};
        for (int i = spectating ? 0 : 1; i < seats; i++) {
            for (int j = 0; j < limits.length; j++) {
                int part = outfits[i][12 + j];
                if (part < 0 || part >= limits[j]) throw new AssertionError("Invalid outfit part");
            }
            if (ArcanistsMulti.tactical[i] ? spells[i][7] != 12 : spells[i][5] != 36 || spells[i][6] != 37)
                throw new AssertionError("Strategy and spellbook disagree");
            // Exercise both strategies deterministically across maps and seats.
            ArcanistsMulti.setStrategy(spells, i, (i + theme) % 2 == 0);
        }
        Battle battle = new Battle(false, false, 5, theme, false, names, -67282901 + theme, 0,
            outfits, spells, new int[seats], 0, new boolean[seats]);
        GradientBarButton.field_O = battle;
        battle.regenerateTerrain(88);
        battle.renderTerrainSprite(true);
        for (int i = 0; i < seats; i++) {
            BattleUnit wizard = battle.getUnitByOwner(i, true);
            if (wizard == null || wizard.unitType != 0 || wizard.ownerPlayer != i)
                throw new AssertionError("Expected a wizard at seat " + i + " on map " + theme);
        }
        for (int turn = 0; turn < seats * 2; turn++) {
            battle.resetTurnState(-111);
            battle.runUntilIdle((byte) 72);
            battle.refreshUnits((byte) -20);
            if (battle.isGameOver(0, -93)) break;
            int current = battle.getCurrentPlayer(false);
            if (battle.field_f != (!spectating && turn < seats))
                throw new AssertionError("Opening restriction on theme " + theme + " turn " + turn);
            if (spectating || current != 0) {
                ClientIOException.updateAiTargets(-20602);
                if (!battle.isAnimating(true)) throw new AssertionError("Computer did not act");
                battle.runUntilIdle((byte) 72);
            }
            if (battle.isGameOver(0, -93)) break;
            battle.updateTurnTimer((byte) 88, 0);
            battle.runUntilIdle((byte) 72);
            if (battle.isGameOver(0, -93)) break;
            battle.advanceToNextPlayer(-1);
            if (battle.getCurrentPlayer(false) == current) throw new AssertionError("Turn did not advance");
        }
    }
}
