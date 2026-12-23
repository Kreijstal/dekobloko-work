// The disk worker holds the cache lock while it writes a JS5 group. The
// client already supports contiguous write buffering, but creates the data
// file with a zero-byte buffer. Group 64 sectors per host write, then flush
// under the same lock before reporting success. Index files stay unbuffered.
export function patchCacheWrites(source, file) {
  switch (file) {
    case 'MenuButtonPanel.java':
      return source.replace('new BufferedRandomAccessFile(RasterSetupHelpers.field_g.field_q, 5200, 0)',
        'new BufferedRandomAccessFile(RasterSetupHelpers.field_g.field_q, 5200, 520 * 64)');
    case 'BufferedRandomAccessFile.java':
      return source.replace('private final void fillReadBuffer(int param0) throws IOException {',
        'final void fillReadBuffer(int param0) throws IOException {')
        .replaceAll('ArraySupport.copyBytes(', 'System.arraycopy(');
    case 'SectorCacheStore.java': {
      const end = '                return true;\n              } catch (java.io.IOException decompiledCaughtParameter2) {';
      if (source.includes('this.field_c.fillReadBuffer(-1);') || !source.includes('boolean writeEntrySectors(')) return source;
      return source.replace(end, '                this.field_c.fillReadBuffer(-1);\n' + end);
    }
    default:
      return source;
  }
}
