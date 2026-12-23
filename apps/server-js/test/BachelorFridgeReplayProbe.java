import java.io.DataInputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

// Decode server packets with the unmodified game's profile and battle readers.
class BachelorFridgeReplayProbe extends tja {
    private final byte[] index, group, manifest;

    BachelorFridgeReplayProbe(Path root, int id) throws Exception {
        index = Files.readAllBytes(root.resolve("255-" + id + ".bin"));
        group = Files.readAllBytes(root.resolve(id + "-0.bin"));
        manifest = id == 15 ? Files.readAllBytes(root.resolve("15-1.bin")) : null;
    }

    int a(int a, int b) { return 100; }
    rf b(int guard) { return new rf(index, wc.a(index, -31303, index.length), null); }
    byte[] a(byte guard, int id) { return id == 0 ? group : manifest; }

    static lu packet(DataInputStream in) throws Exception {
        byte[] bytes = new byte[in.readUnsignedShort()];
        in.readFully(bytes);
        return new lu(bytes);
    }

    static void check(boolean valid, String message) {
        if (!valid) throw new AssertionError(message);
    }

    static void replay(DataInputStream in) throws Exception {
        int count = in.readUnsignedByte(), size = in.readUnsignedByte(), mode = in.readUnsignedByte();
        String[] names = new String[count];
        for (int i = 0; i < count; i++) names[i] = "Player" + i;
        op game = new op(0, mode - 1, size, mode, 0, names);
        int expected = 0;
        for (int stage = 0; stage <= 7; stage++) {
            lu buf = packet(in);
            int checksum = in.readInt();
            if (stage < 2) {
                game.a(-2, buf);
                expected = checksum;
            } else {
                game.a(stage, -16292, in.readBoolean());
                game.M = in.readByte();
                game.Q = in.readUnsignedByte();
                game.a(buf.h.length, true, buf);
                for (cj update = (cj)game.U.b((byte)90); update != null; update = (cj)game.U.c(0)) {
                    // BoardChangeAnimation ticks timers before applying changes.
                    if (update instanceof lc) game.a(23189);
                    update.a(game, false);
                    expected = update.j;
                }
                op other = new op(0, mode - 1, size, mode, 0, names);
                other.a(-2, packet(in));
                check(other.c((byte)-81) == checksum, "spectator checksum turn "+stage);
            }
            check(buf.g == buf.h.length, "trailing bytes at turn " + stage);
            check(game.A == stage, "wrong turn");
            int actual = game.c((byte)-81);
            check(actual == checksum && actual == expected,
                "mode " + mode + " turn " + stage + " client=" + actual + " server=" + checksum + " update=" + expected);
        }
        lu stats = packet(in);
        stats.g++;
        for (int seat = 0; seat < count; seat++) ika.a((byte)85, stats);
        check(stats.g == stats.h.length, "match statistics");
    }

    public static void main(String[] args) throws Exception {
        try {
            Path root = Paths.get(args[0]);
            ce.a(new vr(new BachelorFridgeReplayProbe(root, 15), false, 0), 15);
            nw.a(new vr(new BachelorFridgeReplayProbe(root, 16), false, 0), (byte)2);
            kk.e((byte)113);
            gha.b(16);
            og.a(12);
            DataInputStream in = new DataInputStream(System.in);
            for (int i = 0; i < 50; i++) check(in.readUnsignedShort() == fw.h[i].f, "food price " + i);
            lu start = packet(in);
            mu initial = new mu(start);
            check(initial.a == 500 && initial.e.i[2][3].f.e == 0 && initial.f[28] == 1, "initial profile");
            check(start.g == start.h.length - 2, "initial dirt offset");
            lu saved = packet(in);
            mu profile = new mu(saved);
            check(profile.a == 100 && profile.g == 10 && profile.f[0] == 3, "saved inventory");
            check(profile.i[3].c == 123 && profile.i[3].g[1] && profile.i[3].m[2] == 3, "frozen creature");
            check(saved.g == saved.h.length - 2, "saved dirt offset");
            for (int mode = 1; mode <= 3; mode++) replay(in);
            check(in.read() == -1, "trailing packets");
        } catch (gi error) {
            throw new AssertionError(error.e, error.d);
        }
    }
}
