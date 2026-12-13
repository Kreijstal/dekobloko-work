import java.lang.reflect.Method;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Base64;

// Replays spectator and reconnect packets with the original BattleScreen readers.
// The Java gamepack decodes the original compressed cache independently of Node.
public final class ArcanistsReplayProbe extends tl {
    private final Path cache;
    private ArcanistsReplayProbe(Path cache) { this.cache = cache; }

    private byte[] read(String file) {
        try {
            return Files.readAllBytes(cache.resolve(file));
        } catch (java.io.IOException error) {
            throw new IllegalStateException(error);
        }
    }

    int a(int id, byte guard) { return 100; }
    jk d(byte guard) {
        byte[] index = read("255-1.bin");
        return new jk(index, mj.a(index.length, (byte) -104, index), null);
    }
    byte[] a(int group, boolean guard) { return read("1-" + group + ".bin"); }

    private static int u8(wk packet) { return packet.e((byte) 99); }

    private static le open(wk packet) {
        int clock = u8(packet), theme = u8(packet);
        boolean teams = u8(packet) != 0, rated = u8(packet) != 0;
        int level = packet.n(-98), size = u8(packet), seat = packet.o(6);
        String[] names = new String[size];
        int[][] colors = new int[size][18], spells = new int[size][16];
        int[] prestige = new int[size];
        boolean[] flags = new boolean[size];
        for (int i = 0; i < size; i++) {
            names[i] = packet.e(-32461);
            for (int j = 0; j < 18; j++) colors[i][j] = u8(packet);
            for (int j = 0; j < 16; j++) {
                int id = u8(packet);
                spells[i][j] = id == 255 ? -1 : id;
            }
            prestige[i] = u8(packet);
            flags[i] = u8(packet) == 1;
        }
        int seed = packet.d(-10674), start = u8(packet), first = start & 127;
        if (seat < -1 || seat >= size || first >= size || (seat >= 0 && (start & 128) == 0) ||
                packet.g != packet.j.length) throw new AssertionError("Invalid replay opening");
        return new le(true, clock, theme, teams, names, seat, colors, spells, prestige, seed, first, rated, level, flags);
    }

    private static void invoke(le screen, String name, Object first, Object second) throws Exception {
        Method method = le.class.getDeclaredMethod(name,
            first instanceof Integer ? int.class : byte.class, wk.class);
        method.setAccessible(true);
        method.invoke(screen, first, second);
    }

    public static void main(String[] args) throws Exception {
        dh.a(new eg(new ArcanistsReplayProbe(Paths.get(args[0])), false, 0), (byte) -66);
        tg.e = ki.e((byte) -126);
        le screen = open(new wk(Base64.getDecoder().decode(args[1])));
        Method end = le.class.getDeclaredMethod("a", wk.class, int.class);
        Method advance = le.class.getDeclaredMethod("c", wk.class, int.class);
        end.setAccessible(true);
        advance.setAccessible(true);
        int checks = 0;
        for (int i = 2; i < args.length; i += 2) {
            byte[] bytes = Base64.getDecoder().decode(args[i + 1]);
            wk packet = new wk(bytes);
            switch (Integer.parseInt(args[i])) {
                case 61: invoke(screen, "a", 5158, packet); break;
                case 63: invoke(screen, "b", 33, packet); break;
                case 64: invoke(screen, "a", (byte) 59, packet); break;
                case 65: end.invoke(screen, packet, -122); break;
                case 66:
                    advance.invoke(screen, packet, 105);
                    if (screen.w.o(4) != new wk(bytes).d(-10674)) throw new AssertionError("Turn checksum mismatch");
                    checks++;
                    break;
                case 67:
                    int winner = u8(packet), resigned = u8(packet);
                    screen.w.t(-111);
                    screen.w.e((byte) 72);
                    screen.w.f((byte) -20);
                    screen.w.e(true);
                    screen.w.b((byte) 88, resigned);
                    screen.w.e((byte) 72);
                    if (!screen.w.b(resigned, -93) || screen.w.d(false) != winner ||
                            screen.w.d(-108, winner) != 1 || screen.w.d(-108, 1 - winner) != 0)
                        throw new AssertionError("Rated battle rewards");
                    break;
                default: throw new AssertionError("Unexpected replay packet");
            }
            if (packet.g != bytes.length) throw new AssertionError("Trailing replay bytes");
        }
        StringBuilder prices = new StringBuilder();
        for (int id = 0; id < 58; id++) prices.append(ta.a(true, id));
        if (md.a(false, (1L << 58) - 1) != 153) throw new AssertionError("Full shop cost");
        System.out.println(checks + " " + prices);
    }
}
