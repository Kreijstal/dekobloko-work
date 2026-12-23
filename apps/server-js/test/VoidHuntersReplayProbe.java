import java.io.DataInputStream;

// Use the gamepack's actual Carousel chunk reader, GZIP codec, snapshot
// reader, network event handler and compact checksum. No graphics required.
public final class VoidHuntersReplayProbe {
  public static void main(String[] args) throws Exception {
    pcb.a(114, false, false);
    dva.e((byte)117);
    fwa.g = new coa();
    fwa.g.a((byte)-65);
    DataInputStream in = new DataInputStream(System.in);
    kda client = new kda();
    oma state = null;
    int checks = 0;
    for (int opcode; (opcode = in.read()) != -1;) {
      byte[] payload = new byte[in.readUnsignedShort()];
      in.readFully(payload);
      faa packet = new faa(payload);
      if (opcode == 57 || opcode == 58) {
        byte[] data = client.b(packet, 1000);
        if (data == null) continue;
        faa header = wl.a(9, data);
        int mode = header.e((byte)-95);
        int seed = header.h(23);
        if (header.e((byte)-101) != 0) throw new AssertionError("Unexpected rated game");
        String[] names = new String[header.e((byte)-105)];
        for (int i = 0; i < names.length; i++) {
          if (header.e((byte)-114) == 1) names[i] = header.g(-1609246200);
        }
        int seat = header.d((byte)-114);
        if (seat != (opcode == 57 ? 0 : -1)) throw new AssertionError("Seat " + seat);
        state = new oma(names, -1, mode, seed, false);
        if (header.e((byte)-116) == 1) {
          header.p(-23497);
          state.a(-62, header);
          header.f((byte)-81);
        }
        if (header.e != header.h.length) throw new AssertionError("Trailing opening data");
        client.a(true, -13027);
      } else if (opcode == 68) {
        if (!client.a(null, packet, false, (byte)7, 68, state.l)) throw new AssertionError("Event");
      } else if (opcode == 69) {
        int tick = packet.h(23);
        int expected = packet.h(23);
        while (state.l.g < tick) state.l.a(state.l.g, (byte)106);
        int actual = tmb.a(state.l.b(28120), (byte)-9);
        if (tick != state.l.g || actual != expected) {
          throw new AssertionError("Tick " + tick + " actual " + actual + " expected " + expected);
        }
        checks++;
      } else throw new AssertionError("Unknown packet " + opcode);
    }
    System.out.println(checks);
  }
}
