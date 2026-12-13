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
            if (spells[i][5] != 36 || spells[i][6] != 37) throw new AssertionError("Missing AI spells");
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
