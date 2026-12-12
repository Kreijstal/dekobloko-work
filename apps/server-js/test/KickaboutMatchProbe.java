import java.io.DataInputStream;

// Decode server traffic with the unmodified game's CommonGame, using the
// tick-before-delta ordering from Kickabout's online packet handler.
public class KickaboutMatchProbe {
  public static void main(String[] args) throws Exception {
    td.b(-120);
    DataInputStream in = new DataInputStream(System.in);
    nu game = new nu(args, 0, (1 << args.length) - 1, false, false, false, false, false, false);
    nu received = new nu(game);
    int count = 0;
    for (int opcode; (opcode = in.read()) != -1; count++) {
      int expected = in.readInt();
      int time = in.readInt();
      byte[] bytes = new byte[in.readUnsignedShort()];
      in.readFully(bytes);
      ml packet = new ml(bytes);
      if (opcode == 69) {
        received.a(packet, 0, 1);
        game.a(received, (byte)77);
      } else {
        for (int i = 0; i < (bytes[0] & 255); i++) game.d(4);
        packet.n = 5;
        game.a(packet, -5);
        received.a(game, (byte)119);
      }
      if (packet.n != bytes.length || game.v != time || game.c(-98) != expected)
        throw new AssertionError("packet " + count + " read " + packet.n + "/" + bytes.length +
          " time " + game.v + "/" + time + " checksum " + game.c(-98) + "/" + expected + "\n" + game);
    }
    System.out.println(count);
  }
}
