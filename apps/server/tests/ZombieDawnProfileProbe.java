// Compiled against the original Zombie Dawn gamepack. The client writes
// each record and reads the replies, including the result-row lookup by ID.
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.math.BigInteger;
import java.net.Socket;
import java.util.Locale;

public final class ZombieDawnProfileProbe {
    private static void require(boolean valid, String message) {
        if (!valid) throw new AssertionError(message);
    }

    private static long base37(String name) {
        long id = 0;
        for (char ch : name.toLowerCase(Locale.ROOT).toCharArray()) {
            id = id * 37 + "_abcdefghijklmnopqrstuvwxyz0123456789".indexOf(ch);
        }
        return id;
    }

    private static void send(DataOutputStream out) throws Exception {
        out.write(dp.e.h, 0, dp.e.j);
        out.flush();
        dp.e.j = 0;
    }

    private static void receive(DataInputStream in, am cipher, int expectedOpcode) throws Exception {
        int opcode;
        do {
            cipher.h[0] = in.readByte();
            cipher.j = 0;
            opcode = cipher.i((byte) 124);
        } while (opcode == 0);
        require(opcode == expectedOpcode, "unexpected server opcode: " + opcode);
        byte[] body = new byte[opcode == 2 ? in.readUnsignedShort() : in.readUnsignedByte()];
        in.readFully(body);
        fj.g = new am(body);
        jd.b = body.length;
        if (opcode == 2) ej.a((byte) -83);
        else if (opcode == 3) fm.b(true);
        else if (opcode == 4) pb.c((byte) 68);
    }

    private static void checkProgress(DataInputStream in, DataOutputStream out, am cipher, int campaign, int expected) throws Exception {
        lo progress = m.a((byte) -119, 1, 5, campaign);
        send(out);
        receive(in, cipher, 4);
        require(progress.h && progress.o[0] == expected, "campaign " + campaign + " progress: " + progress.o[0]);
    }

    private static void checkAchievement(DataInputStream in, DataOutputStream out, am cipher, boolean expected) throws Exception {
        b achievements = l.b(62, 4);
        send(out);
        receive(in, cipher, 3);
        require(achievements.o && (((achievements.k[1] & (1 << 5)) != 0) == expected), "achievement 37");
    }

    public static void main(String[] args) throws Exception {
        String name = args[2];
        int score = Integer.parseInt(args[3]);
        int expectedRow = Integer.parseInt(args[4]);
        boolean restored = args.length > 5;
        try (Socket socket = new Socket("127.0.0.1", Integer.parseInt(args[0]))) {
            socket.setSoTimeout(5000);
            DataInputStream in = new DataInputStream(socket.getInputStream());
            DataOutputStream out = new DataOutputStream(socket.getOutputStream());
            out.write(new byte[]{14, 0});
            out.flush();
            require(in.readUnsignedByte() == 0, "login challenge status");
            long challenge = in.readLong();
            int[] seed = {123, 456, (int) (challenge >>> 32), (int) challenge};
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            DataOutputStream inner = new DataOutputStream(bytes);
            for (int word : seed) inner.writeInt(word);
            inner.write(new byte[24]);
            inner.writeShort(0);
            de credentials = new de(64);
            new ld(base37(name), "pass123").a(false, credentials);
            inner.write(credentials.h, 0, credentials.j);
            byte[] plaintext = bytes.toByteArray();
            de encrypted = new de(4096);
            oh.a(plaintext, 0, BigInteger.valueOf(65537), encrypted, plaintext.length, 31857, new BigInteger(args[1]));
            out.writeByte(16);
            out.writeShort(14 + encrypted.j);
            out.write(new byte[14]);
            out.write(encrypted.h, 0, encrypted.j);
            out.flush();
            require(in.readUnsignedByte() == 0, "login success");
            in.readFully(new byte[in.readUnsignedByte()]);

            dp.e = new am(4096);
            dp.e.a(-90, seed);
            for (int i = 0; i < seed.length; i++) seed[i] += 50;
            am cipher = new am(1);
            cipher.a(-90, seed);
            ce.r = name;
            kf.T = fm.a(name, -48);

            int campaign = expectedRow;
            checkProgress(in, out, cipher, campaign, restored ? 3 : 0);
            checkProgress(in, out, cipher, 1 - campaign, 0);
            dd.a(5, new wg(campaign, 2, 11, 22, 33, 44), -62);
            send(out);
            receive(in, cipher, 4);
            checkProgress(in, out, cipher, campaign, 3);

            checkAchievement(in, out, cipher, restored);
            bo award = new bo(37, 0, 11, 22, 33, 44);
            mp.g.a(0, award);
            ag.a(4, true, award);
            send(out);
            receive(in, cipher, 3);
            checkAchievement(in, out, cipher, true);

            int board = 42;
            rc submit = nd.a(11, 22, board, new int[]{score}, 1159192543, 3, 33, 44, board ^ 65535);
            send(out);
            receive(in, cipher, 2);
            require(submit.s > 0, "score acknowledged with a result ID");

            jc table = fg.a(3, 10, 1, board, 1);
            send(out);
            receive(in, cipher, 2);
            require(table.j && table.k[0][expectedRow] == score, "ranked score");
            require(ph.a(submit, (byte) -93, 0, table) == expectedRow, "client highlights the matching submission");
            require(table.k[1][0] == score, "personal best");
            require(expectedRow == 0 || "Bob".equalsIgnoreCase(table.m[0][0]), "other player's score");

            jc other = fg.a(3, 10, 1, 43, 1);
            send(out);
            receive(in, cipher, 2);
            require(other.j && other.m[0][0] == null, "campaign boards are separate");
            System.out.println("ZombieDawnProfileProbe verified profile and rankings for " + name);
        }
    }
}
