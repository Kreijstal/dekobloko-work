const assert = require('node:assert/strict');
const {checkPromotion} = require('./check-promotion.cjs');
const baseline = require('./baseline.json');

function run(i, fps) {
  const control = i % 4 === 0 || i % 4 === 3, frameCount = 51, first = 20;
  const frames = Array.from({length: frameCount}, (_, k) => ({t: first + k * 1000 / fps, count: k + 1}));
  const gaps = frames.slice(1).map((f, k) => f.t - frames[k].t), end = first + frameCount * 1000 / fps;
  return {
    evidence: {baselineId: baseline.id, bundleSha256: control ? baseline.bundleSha256 : '1'.repeat(64),
      codePackSha256: control ? baseline.codePackSha256 : '2'.repeat(64), jarSha256: baseline.jarSha256,
      fullOriginalGame: true, freshBrowser: true, guestWarmup: false},
    rig: {pid: i + 100, host: baseline.host, cpuMaxKHz: [...baseline.cpuMaxKHz], browserBuildID: '20260826043316'},
    samplingProfiler: false, focus: true,
    trace: {timeOrigin: i * 100000, start: 0, end, frames, state: 'completed', errors: [],
      ticks: [{tick: 0}, {tick: 1}, {tick: 251}],
      hiddenDuringLogo: false, startVisibility: 'visible', endVisibility: 'visible'},
    metrics: {frames: frameCount, intervalFps: gaps.length * 1000 / gaps.reduce((a, b) => a + b, 0),
      phaseFps: frameCount * 1000 / end, firstFrameMs: first, maxGapMs: Math.max(...gaps),
      phaseMs: end, postMainCompileMs: 0}
  };
}
const sample = (baselineFps = [10, 10, 10, 10], candidateFps = [11, 11, 11, 11]) => {
  let b = 0, c = 0;
  return Array.from({length: 8}, (_, i) => run(i, i % 4 === 0 || i % 4 === 3 ? baselineFps[b++] : candidateFps[c++]));
};
let checks = 0;
function expectRejected(name, runs, message) {
  const result = checkPromotion(runs);
  assert.equal(result.eligible, false, name);
  if (message) assert.ok(result.reasons.some(r => r.includes(message)), `${name}: ${JSON.stringify(result.reasons)}`);
  checks++;
}
assert.equal(checkPromotion(sample()).eligible, true, 'repeatable gain with consistent cold runs is eligible'); checks++;
expectRejected('single historic peak', [run(0, 10.21)], 'complete B-C-C-B');
expectRejected('one block is insufficient', sample().slice(0, 4), 'complete B-C-C-B');
expectRejected('small gain does not beat noise margin', sample(undefined, [10.1, 10.1, 10.1, 10.1]), 'margin');
expectRejected('baseline drift cannot rank candidates', sample([10, 6, 10, 6]), 'vary too much');
expectRejected('candidate gain must repeat in each block', sample(undefined, [9.8, 9.8, 11.1, 11.1]), 'block 1');
expectRejected('candidate instability', sample(undefined, [11, 11, 15, 15]), 'vary too much');
for (const [name, edit, message] of [
  ['missing historical identity', r => { delete r.evidence; }, 'identity'],
  ['wrong physical host', r => { r.rig.host = 'kreijstalnuc'; }, 'host'],
  ['different CPU limit', r => { r.rig.cpuMaxKHz[0] = 1200000; }, 'CPU'],
  ['browser updated between runs', r => { r.rig.browserBuildID = '20261005000000'; }, 'browser build'],
  ['different original JAR', r => { r.evidence.jarSha256 = '3'.repeat(64); }, 'original'],
  ['profiled run', r => { r.samplingProfiler = true; }, 'profiler'],
  ['guest warmup', r => { r.evidence.guestWarmup = true; }, 'cold'],
  ['hidden logo', r => { r.trace.hiddenDuringLogo = true; }, 'visible'],
  ['guest error', r => { r.trace.errors.push('fault'); }, 'error-free'],
  ['runtime compilation', r => { r.metrics.postMainCompileMs = 10; }, 'prepared'],
  ['inflated FPS', r => { r.metrics.intervalFps *= 2; }, 'raw trace'],
  ['missed presented frame', r => { r.trace.frames[3].count++; }, 'consecutive'],
  ['truncated logo', r => { r.trace.state = '30s-limit'; }, 'completed'],
  ['observer missed start of logo', r => { r.trace.ticks[1].tick = 20; }, 'tick range'],
  ['changed candidate artifact', r => { r.evidence.bundleSha256 = '4'.repeat(64); }, 'artifact changed']
]) {
  const runs = sample(); edit(runs[2]); expectRejected(name, runs, message);
}
const stale = sample(); stale[0].evidence.bundleSha256 = '5'.repeat(64);
expectRejected('stale default identity', stale, 'recorded default');
const reused = sample(); reused[2].rig.pid = reused[1].rig.pid;
expectRejected('reused browser process', reused, 'distinct');
const reversed = sample(); [reversed[1], reversed[2]] = [reversed[2], reversed[1]];
expectRejected('out of order runs', reversed, 'ordered');
// A long first stall can coexist with higher interval FPS. Phase FPS and
// first-frame validation must prevent hiding it behind a peak frame rate.
const stalled = sample();
for (const i of [1, 2, 5, 6]) {
  const r = stalled[i], delta = 100;
  r.trace.frames.forEach(f => { f.t += delta; }); r.trace.end += delta;
  r.metrics.firstFrameMs += delta; r.metrics.phaseMs += delta;
  r.metrics.phaseFps = r.metrics.frames * 1000 / r.metrics.phaseMs;
}
expectRejected('higher FPS must not hide a first-frame regression', stalled, 'firstFrameMs');
console.log(`${checks} promotion guard scenarios passed; all synthetic fixtures, no FPS measurement.`);
