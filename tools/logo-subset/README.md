# Original Java logo renderer subset

This development test bypasses applet startup, networking and the game menu.
It copies unchanged classfiles from `.work/gamepacks/dekobloko.jar` and uses the
same parsed bytecode with a captured logo model/texture fixture. Preparation
selects the measured render dependencies. The full game launcher is unchanged.

Current fixture: 52 original classfiles, 21 prepared methods. Ticks 1, 50, 100,
150, 200 and 250 compare SHA-256 of the complete raster buffer against an
interpreter run with all 681 class definitions available. The state codec
preserves shared references, primitive fields and exact typed array contents,
and allocates fresh array storage for each run.

On kreijstalnuc:

```sh
cd ~/git/dekobloko-work
python3 tools/logo-subset/build.py
node tools/logo-subset/server.mjs .work/slow-host/logo/subset \
  .work/slow-host/logo/typed-byte-loop-hardened/jvm-debug-current.js 3837
```

On kreijstalaptop, forward the test port:

```sh
ssh -N -L 3837:127.0.0.1:3837 kreijstalnuc
```

Open `http://localhost:3837/` in the dedicated test Firefox on kreijstalaptop.
Loopback provides Web Crypto for pixel validation. With the existing Marionette
reverse tunnel on port 2831, run on the NUC:

```sh
node tools/logo-subset/firefox.cjs \
  .work/slow-host/logo/subset/laptop-result.json
```

`build.py` does not rewrite unchanged class copies or generated inputs.
To test another compiler bundle, pass its `jvm-debug-current.js` to the server.
The default fast regression test prepares JS bodies. It reports loading, preparation and individual render times. The native variant copies 68 original classfiles to retain declarations on
unexecuted branches. It still prepares just 21 methods, including the seven
selected Wasm methods. It restores Java objects through the JVM allocator and
compares the same six raster hashes. To use it, include compiler metadata:

```sh
python3 tools/logo-subset/build.py .work/slow-host/logo/subset --compiler-metadata
node tools/logo-subset/firefox.cjs \
  .work/slow-host/logo/subset/laptop-native-result.json \
  'http://localhost:3837/?wasm=1'
```

The server chooses the runner from the URL; its compiler bundle is the bundle
you passed when starting it. Use a separate fixture directory or run the build
again without the metadata flag to return to 52 classes. Preparation is repeated
for each fresh VM; unchanged class files are copied only once.

Measured on kreijstalaptop at the existing 900 MHz limit, fast JS runs took
5.3–6.8 seconds overall (2.6–3.5 seconds preparing). Native runs with fresh JVM
objects took 7.5–7.8 seconds overall (5.3–5.8 seconds preparing). These are
individual test runs, with loading and all six pixel checks included.

The captured state is from after boot; textures may already be decoded.
These renderer timings do not establish full-game FPS, cold logo latency,
scheduler or AWT presentation behavior. Final FPS acceptance still uses the
complete original game on kreijstalaptop.

The captured fixture and full-world references are in `.work/slow-host/logo/subset/`.
Regenerate references for the same state on the NUC:

```sh
JAVA_TOOLS_ROOT=~/git/java-tools node tools/logo-subset/trace.mjs \
  .work/slow-host/logo/subset
python3 tools/logo-subset/build.py
```

The bounded capture script is `.work/slow-host/logo/capture-logo-subset.cjs`;
use it only with the dedicated game test session after the logo completes.
A changed game pack requires fresh class metadata, capture and reference.

Full-game performance promotion follows [the repository rules](../../AGENTS.md)
and [the recorded default](baseline.json). The 10.21 FPS observation is a
historical peak; it is not a repeatable measurement of the rebuilt default.
Use two or more B–C–C–B blocks, with B measuring the immutable current default
and C measuring one unchanged candidate. Capture hashes, host, CPU limits and
cold-start evidence at launch; the required fields are listed in
`check-promotion.cjs`. Do not add missing evidence to old measurements.

```sh
node tools/logo-subset/check-promotion.cjs \
  B1.json C1.json C2.json B2.json B3.json C3.json C4.json B4.json
node tools/logo-subset/check-promotion.test.cjs
```

The checker exits with status 1 for missing evidence, changing conditions,
insufficient repetitions, inconsistent gains or stall regressions. Status 0
means the performance evidence is eligible; correctness checks and verifying
the rebuilt default are still required. Save the full report, promote only
after those checks, and update `baseline.json` to prevent the next experiment
from comparing against an obsolete default. This tooling does not change the
game runtime.
