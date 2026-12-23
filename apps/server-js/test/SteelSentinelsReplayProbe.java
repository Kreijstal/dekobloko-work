import java.io.ByteArrayInputStream;
import java.io.DataInputStream;
import java.awt.image.BufferedImage;
import javax.imageio.ImageIO;

// Run the client side of the protocol in a native JVM, including the
// original client-mode world, independently of the JS JVM server.
public final class SteelSentinelsReplayProbe {
  static int u8(gi packet) { return packet.f((byte)-110); }

  static void run() throws Exception {
    hd.a(false);
    // Pickups look up a decorative icon in client mode.
    ie.d = new gk[35];
    bl.p = new gk[16];
    for (int i = 0; i < ie.d.length; i++) ie.d[i] = new gk(1, 1, 0, 0, 1, 1, new byte[1], new int[]{1});
    for (int i = 0; i < bl.p.length; i++) bl.p[i] = new gk(1, 1, 0, 0, 1, 1, new byte[1], new int[]{1});
    DataInputStream in = new DataInputStream(System.in);
    kc.x = new wk[5][];
    for (int groups = in.readUnsignedByte(); groups > 0; groups--) {
      int map = in.readUnsignedByte();
      int count = in.readUnsignedByte();
      if (count > 0) kc.x[map] = new wk[count];
      for (int i = 0; i < count; i++) {
        byte[] file = new byte[in.readInt()];
        in.readFully(file);
        if (map < 2) {
          BufferedImage image = ImageIO.read(new ByteArrayInputStream(file));
          int w = image.getWidth(), h = image.getHeight();
          kc.x[map][i] = new wk(w, h, 0, 0, w, h, image.getRGB(0, 0, w, h, null, 0, w));
        } else {
          ve.a(16, file);
          kc.x[map][i] = ij.j(-100);
        }
      }
    }
    ee game = null;
    for (int opcode; (opcode = in.read()) != -1;) {
      byte[] bytes = new byte[in.readUnsignedShort()];
      in.readFully(bytes);
      gi p = new gi(bytes);
      if (opcode == 57 || opcode == 58) {
        int seed = p.i(0), speed = u8(p), mode = u8(p), tier = u8(p), flags = u8(p);
        boolean rated = u8(p) != 0;
        String[] names = new String[u8(p)];
        int[][] designs = new int[names.length][];
        for (int i = 0; i < names.length; i++) {
          names[i] = p.e((byte)126);
          designs[i] = new int[u8(p)];
          for (int j = 0; j < designs[i].length; j++) {
            int value = u8(p);
            designs[i][j] = value == 255 ? -1 : value;
          }
        }
        int seat = p.d((byte)-2), tick = p.i(0);
        if (!"Home".equals(names[0]) || rated || flags != 0 || (opcode == 58 ? seat != -1 || tick == 0 : seat != 0 || tick != 0))
          throw new AssertionError("Invalid opening");
        game = new ee(seed, speed, names, designs, false, mode, 0, tier, false, false);
      } else if (opcode == 69) {
        int seat = u8(p), type = u8(p), slot = u8(p);
        je action = new je(type, slot == 255 ? -1 : slot, p.i(0));
        action.u = p.i(0);
        action.y = p.i(0);
        action.B = p.i(0);
        game.f(seat, -128).d((byte)79, action);
      } else if (opcode == 76) {
        int seat = u8(p);
        game.a(p.i(0), 28669, seat);
      } else if (opcode == 71) {
        int target = p.i(0), crc = p.i(0), check = p.i(0);
        while (game.r < target && !game.j) {
          game.b((byte)27);
          game.e(-1);
        }
        if (game.r != check || game.b(false) != crc)
          throw new AssertionError("At " + check + " expected " + crc + " got " + game.b(false) + " at " + game.r);
      } else if (opcode == 62) {
        if (!game.j || game.r != p.i(0)) throw new AssertionError("Invalid result tick");
        System.out.println("ok");
      } else throw new AssertionError("Unexpected packet");
    }
  }

  public static void main(String[] args) throws Exception {
    try { run(); }
    catch (od error) { throw new AssertionError(error.a, error.l); }
  }
}
