// The applet loads resources on its draw thread. Keep each original archive
// readiness check and publish its next stage only after the last sample.
const stage = /^( +)SectorCacheStore\.field_f = (\d+);\n((?:\1(?:this\.registerSample\(|[\w.]+(?:\[.*\])? = ).+;\n)+)/gm;
const vorbis = /VorbisSample\.loadNamed\(MusicVolumeHelpers\.field_b, ("\w+", "\w+")\)\.decodeAllToPcm\(\)/;
const start = 'long deadline = System.nanoTime() + 5000000L;';

const decoder = `
    private int browserSoundStep;
    private VorbisSample browserPending;
    private PcmSample browserPcm;
    private int[] browserBudget;

    private boolean browserDecode(String group, String file, long deadline) {
        if (this.browserPending == null) {
            this.browserPending = VorbisSample.loadNamed(MusicVolumeHelpers.field_b, group, file);
            if (this.browserBudget == null) this.browserBudget = new int[1];
        }
        do {
            // decodeToPcm checks its output budget between complete packets.
            this.browserBudget[0] = 1;
            this.browserPcm = this.browserPending.decodeToPcm(this.browserBudget);
            if (this.browserPcm != null) {
                this.browserPending = null;
                return true;
            }
        } while (System.nanoTime() < deadline);
        return false;
    }
`;

function soundGroup(number, body) {
  const steps = [];
  const preamble = [];
  for (const line of body.trim().split(/\n +/)) {
    if (line.startsWith('this.registerSample(')) {
      steps.push([]);
      const match = line.match(vorbis);
      if (match) steps.at(-1).push(`if (!this.browserDecode(${match[1]}, deadline)) return false;`);
      steps.at(-1).push(line.replace(vorbis, 'this.browserPcm'));
      if (match) steps.at(-1).push('this.browserPcm = null;');
    } else {
      // Aliases and archive cleanup belong to the preceding registration.
      (steps.at(-1) ?? preamble).push(line);
    }
  }
  const lines = [...preamble, start];
  for (const [i, statements] of steps.entries()) {
    lines.push(`if (this.browserSoundStep == ${i}) {`, ...statements.map(s => '    ' + s));
    if (i + 1 < steps.length) {
      lines.push(`    this.browserSoundStep = ${i + 1};`, '    if (System.nanoTime() >= deadline) return false;');
    }
    lines.push('}');
  }
  lines.push('this.browserSoundStep = 0;', 'return true;');
  return `
    private boolean browserLoadSounds${number}() {
        ${lines.join('\n        ')}
    }
`;
}

export function patchAudioLoading(source) {
  const methods = [];
  let result = source.replace(stage, (original, indent, number, body) => {
    if (!body.includes('this.registerSample(')) return original;
    if (!body.includes('VorbisSample.') && body.trim().split('\n').length === 1) return original;
    methods.push(soundGroup(number, body));
    return `${indent}if (!this.browserLoadSounds${number}()) return;\n${indent}SectorCacheStore.field_f = ${number};\n`;
  });
  if (!methods.length || result.includes('.decodeAllToPcm()') || methods.some(m => m.includes('.decodeAllToPcm()'))) return source;

  // Music patches already retain partially decoded instruments. Retry the
  // same track until preparation finishes, including the title track.
  result = result.replace('null == DelegatingCanvas.field_c[0] &&\n              PasswordFieldPainter.field_x.isNamedFileAvailable',
    'null != DelegatingCanvas.field_c[0] ||\n              PasswordFieldPainter.field_x.isNamedFileAvailable')
    .replace('DelegatingCanvas.field_c[0] = MusicTrack.loadNamed(', 'if (DelegatingCanvas.field_c[0] == null) DelegatingCanvas.field_c[0] = MusicTrack.loadNamed(')
    .replace(/^( +)(BitHelpers\.field_c = \d+;)\n\1(GrowableIntList\.field_h\.prepareTrack\(0, .+\));/gm, '$1$3;\n$1$2')
    .replace(/^( +)GrowableIntList\.field_h\.prepareTrack\(0, (.+)\);/gm,
      '$1if (!GrowableIntList.field_h.prepareTrack(4096, $2)) return;');

  return result.replace('    private final void loadResources(', () => decoder + methods.join('') + '\n    private final void loadResources(');
}

// The two possible window widths and the direction fully determine these
// coefficients. Retain the intermediate float rounding of the Java decoder.
const windows = `
    private static float[][] browserWindows = new float[4][];

    private static float[] browserWindow(int width, boolean right) {
        int slot = (width == (field_n >> 1) ? 0 : 2) + (right ? 1 : 0);
        float[] window = browserWindows[slot];
        if (window == null || window.length != width) {
            window = new float[width];
            for (int i = 0; i < width; i++) {
                double phase = ((double)i + 0.5) / (double)width * 0.5 * 3.141592653589793;
                if (right) phase += 1.5707963267948966;
                float sine = (float)Math.sin(phase);
                window[i] = (float)Math.sin(1.5707963267948966 * (double)sine * (double)sine);
            }
            browserWindows[slot] = window;
        }
        return window;
    }
`;

export function patchVorbisWindows(source) {
  const begin = source.indexOf('          for (int var26Lifetime10 = var8;');
  const end = source.indexOf('\n        }\n        Object var17 = null;', begin);
  if (begin < 0 || end < 0 || source.slice(begin, end).match(/Math\.sin/g)?.length !== 4) return source;
  return (source.slice(0, begin) + `          float[] left = browserWindow(var10, false);
          float[] right = browserWindow(var13, true);
          for (int i = var8; i < var9; i++) field_D[i] *= left[i - var8];
          for (int i = var11; i < var12; i++) field_D[i] *= right[i - var11];` + source.slice(end))
    .replace('    final PcmSample decodeToPcm(', windows + '\n    final PcmSample decodeToPcm(');
}

// A live AudioService already pumps both outputs. The duplicate game tick
// can otherwise block on the mixer, then try to refill an entire device
// buffer itself. Leave voice cleanup and the playback-state check in place.
export function patchAudioOutput(source) {
  const declaration = '    final synchronized void serviceOutput() {';
  if (source.includes('serviceFromGame')) return source;
  return source.replace(declaration, `    final void serviceFromGame() {
        AudioService service = field_o;
        if (service != null && service.field_a && !service.field_g &&
            (service.field_b[0] == this || service.field_b[1] == this)) return;
        this.serviceOutput();
    }

` + declaration);
}

export function patchAudioTick(source) {
  return source.replace('ReflectionCheckRequest.field_k.serviceOutput();', 'ReflectionCheckRequest.field_k.serviceFromGame();')
    .replace('ScreenTransitionHelpers.field_a.serviceOutput();', 'ScreenTransitionHelpers.field_a.serviceFromGame();');
}
