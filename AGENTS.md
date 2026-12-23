# Jagex logo performance work

The authoritative repositories are `~/git/dekobloko-work` and
`~/git/java-tools` on kreijstalnuc. Build there; measure FPS on
kreijstalaptop. The laptop workspace also contains review copies.

Before optimizing or changing a performance default, read
`tools/logo-subset/baseline.json`. Keep the recorded default bundle and
matching code pack immutable. Save trials separately and change one
optimization at a time. Run the fast subset raster checks before full boots.

For automatic performance promotion, use repeated B–C–C–B comparisons
(B = current default, C = candidate) with fresh owned Firefox processes,
the complete original JAR and unchanged game behavior and CPU limits.
Record artifact hashes, physical host, CPU limits and cold-start conditions
at launch in each raw measurement's `evidence` and `rig` fields. Never
retrofit missing evidence onto historical measurements.

Run `node tools/logo-subset/check-promotion.cjs` on those raw files in run
order. Follow the requirements in the baseline manifest. A failed or
incomplete comparison leaves the default unchanged. A passing comparison
and passing correctness checks require promoting the tested configuration,
rebuilding its matching pack, verifying the resulting default, and updating
the manifest before calling the change an improvement.

Report all runs, phase FPS, interval FPS and stalls. A peak is historical
evidence, not a reproducible baseline. Fast subset timings are not full-game
FPS. Do not attribute changes to background work without evidence or stop
the user's other processes to obtain a better score.

An explicit user choice of default takes precedence: apply it, record the
reason and performance uncertainty, and do not describe it as a proven gain.
