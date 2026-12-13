import java.lang.reflect.Field;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Base64;
import java.util.Scanner;

// Run the launcher's compiled BattleScreen against turns from the JS server.
public final class ArcanistsClientProbe extends ArchiveProvider {
    private final Path cache;
    private ArcanistsClientProbe(Path cache) { this.cache = cache; }

    private byte[] read(String file) {
        try {
            return Files.readAllBytes(cache.resolve(file));
        } catch (java.io.IOException error) {
            throw new IllegalStateException(error);
        }
    }

    int getGroupProgress(int id, byte guard) { return 100; }
    ArchiveIndex getIndex(byte guard) {
        byte[] index = read("255-1.bin");
        return new ArchiveIndex(index, StatefulTextPainter.crc32(index.length, (byte) -104, index), null);
    }
    byte[] getGroupData(int group, boolean guard) { return read("1-" + group + ".bin"); }

    static void loadScene(String directory) {
        SceneTextInput.loadSceneSprites(new ResourceArchive(new ArcanistsClientProbe(Paths.get(directory)), false, 0), (byte) -66);
        DualLinkDeque.field_e = EmailValidator.createFrameClock((byte) -126);
    }

    public static void main(String[] args) throws Exception {
        loadScene(args[0]);
        // Same initial values as ArcBridge.load, in spectator replay mode.
        String[] names = args[1].split(",");
        Scanner input = new Scanner(args[2]);
        int clock = input.nextInt(), theme = input.nextInt(), teams = input.nextInt();
        int seed = input.nextInt(), first = input.nextInt(), rating = input.nextInt();
        int[][] colors = new int[names.length][18], spells = new int[names.length][16];
        int[] prestige = new int[names.length];
        for (int i = 0; i < names.length; i++) {
            for (int j = 0; j < 18; j++) colors[i][j] = input.nextInt();
            for (int j = 0; j < 16; j++) spells[i][j] = input.nextInt();
        }
        for (int i = 0; i < names.length; i++) prestige[i] = input.nextInt();
        BattleScreen screen = new BattleScreen(true, clock, theme, teams != 0, names, -1,
            colors, spells, prestige, seed, first, true, rating, new boolean[names.length]);

        // The camera update clears this flag once per frame. Deliver one
        // packet per frame without starting the applet's graphics loop.
        Field processed = BattleScreen.class.getDeclaredField("field_o");
        processed.setAccessible(true);
        for (int i = 3; i < args.length; i += 2) {
            int opcode = Integer.parseInt(args[i]);
            byte[] bytes = Base64.getDecoder().decode(args[i + 1]);
            processed.setBoolean(screen, false);
            UiContainer.field_z = new CipherPacketBuffer(bytes);
            LoginMessageTable.field_g = opcode;
            BitAndSpriteHelpers.field_h = bytes.length;
            if (!screen.handleCurrentMessage((byte) -100) || UiContainer.field_z.position != bytes.length)
                throw new AssertionError("Unexpected packet " + opcode);
            if (opcode == 66) {
                Battle battle = screen.field_w;
                System.out.println(battle.getRound((byte) -75) + " " + battle.getCurrentPlayer(false)
                    + " " + battle.countUnitsWithDebugOverlay(4));
            }
        }
    }
}
