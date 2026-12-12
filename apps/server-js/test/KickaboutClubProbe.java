import java.io.DataInputStream;
import java.lang.reflect.Field;
import java.lang.reflect.Modifier;
import java.util.Arrays;
import java.util.Base64;

// Decode opcode 70 with the original ClubState and compare its squad to
// the client's own generated players, independently of the JS serializer.
public final class KickaboutClubProbe {
    public static void main(String[] args) throws Exception {
        if ("shop".equals(args[0])) {
            checkShop();
            return;
        }
        for (int index = 0; index < args.length; index++) {
            byte[] data = Base64.getDecoder().decode(args[index]);
            iw packet = new iw(data);
            gr decoded = new gr();
            decoded.a(85, packet, 4);
            if (packet.n != data.length - 1 || data[packet.n] != 0) throw new AssertionError("Profile length");
            gr original = new gr(decoded.e);
            if (index == args.length - 1) {
                original.a(new hn(4, new int[]{2}), false, 0);
                original.a(new hn(5, new int[]{4}), false, 0);
                original.a(new hn(6, new int[]{22}), false, 0);
                original.a(new hn(7, new int[]{1, 1}), false, 0);
                original.a(new hn(9, new int[]{1, 0, 3, 2, 4, 5, 6, 7, 8}), false, 0);
                original.a(new hn(8, new int[]{2, 0}), false, 0);
                if (decoded.p != 33 || decoded.F != 99 || !decoded.A || decoded.L || !decoded.d ||
                        !Arrays.equals(decoded.J, new boolean[]{true, false, false, false, true, false, false}))
                    throw new AssertionError("Preferences");
            }
            compare(decoded, original);
        }
    }

    private static void compare(gr decoded, gr original) throws Exception {
        for (int i = 0; i < original.N.length; i++) {
            if (decoded.N[i] != (original.N[i] & 15)) throw new AssertionError("Shop counter " + i);
        }
        if (decoded.t != original.t || decoded.n != original.n || decoded.x != original.x || decoded.K != original.K || decoded.o != original.o ||
                decoded.w != original.w || decoded.k != original.k || decoded.R != original.R ||
                !Arrays.equals(decoded.q, original.q) || !Arrays.deepEquals(decoded.a, original.a))
            throw new AssertionError("Club state");
        for (int i = 0; i < original.i.length; i++) {
            for (Field field : up.class.getDeclaredFields()) {
                if (Modifier.isStatic(field.getModifiers())) continue;
                field.setAccessible(true);
                if (!java.util.Objects.deepEquals(field.get(decoded.i[i]), field.get(original.i[i])))
                    throw new AssertionError("Player " + i + " field " + field.getName());
            }
        }
    }

    private static final DataInputStream input = new DataInputStream(System.in);

    private static gr readClub() throws Exception {
        byte[] data = new byte[input.readUnsignedShort()];
        input.readFully(data);
        iw packet = new iw(data);
        gr club = new gr();
        club.a(85, packet, 4);
        if (packet.n != data.length - 1) throw new AssertionError("Profile length");
        return club;
    }

    private static void checkShop() throws Exception {
        td.b(-120); // Build the original trinket table.
        for (int league = 0; league < 7; league++) {
            for (int slot = 0; slot < 8; slot++) {
                for (int count = 0; count < 16; count++) {
                    gr decoded = readClub();
                    gr original = new gr(decoded.e);
                    original.x = 1000000;
                    original.t = league;
                    original.N[8 * (league + 1) + slot] = count;
                    original.a(new hn(0, new int[]{league + 1, slot}), false, 0);
                    try {
                        compare(decoded, original);
                    } catch (AssertionError error) {
                        throw new AssertionError("League " + league + " slot " + slot + " count " + count, error);
                    }
                }
            }
        }
        for (int id = 0; id < pa.g.length; id++) {
            if (input.readUnsignedByte() != pa.g[id].k) throw new AssertionError("Trinket shape " + id);
            gr decoded = readClub();
            gr original = new gr(decoded.e);
            original.x = 1000000;
            original.n = 1;
            original.i[0].h[0] = pa.g[id].k;
            original.a(new hn(2, new int[]{0, 0, id}), false, 0);
            compare(decoded, original);
            original.a(new hn(1, new int[]{0}), false, 0);
            compare(readClub(), original);
        }
        for (int stat = 0; stat < 3; stat++) {
            gr decoded = readClub();
            gr original = new gr(decoded.e);
            original.i[0].r = 125;
            original.a(new hn(3, new int[]{0, stat}), false, 0);
            compare(decoded, original);
        }
        if (input.read() != -1) throw new AssertionError("Trailing profiles");
    }
}
