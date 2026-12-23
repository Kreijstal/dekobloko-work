// Usage: node check-promotion.cjs B1.json C1.json C2.json B2.json [B3 C3 C4 B4 ...]
// Additional launch evidence: evidence.{baselineId,bundleSha256,codePackSha256,
// jarSha256,freshBrowser,guestWarmup,fullOriginalGame}; rig.{host,cpuMaxKHz,browserBuildID}.
// This checks performance evidence; correctness and default verification remain required.
const fs = require('node:fs');
const path = require('node:path');
const manifest = require('./baseline.json');
const median = a => { const s = [...a].sort((x, y) => x - y), i = s.length >> 1;
  return s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2; };
const sha = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

function checkPromotion(runs, baseline = manifest) {
  const reasons = [], reject = s => reasons.push(s), policy = baseline.promotion;
  const valid = runs.length >= policy.minBlocks * 4 && runs.length % 4 === 0;
  if (!valid) reject(`Need at least ${policy.minBlocks} complete B-C-C-B blocks.`);
  const groups = {baseline: [], candidate: []}, identities = {}, pids = new Set();
  let previousEnd = -Infinity;
  let browserBuild;
  runs.forEach((run, i) => {
    const role = i % 4 === 0 || i % 4 === 3 ? 'baseline' : 'candidate';
    const label = `Run ${i + 1} (${role})`, e = run.evidence || {}, r = run.rig || {};
    const t = run.trace || {}, m = run.metrics || {}, frames = t.frames || [];
    const requireThat = (ok, why) => { if (!ok) reject(`${label}: ${why}`); };
    requireThat(e.baselineId === baseline.id, 'baseline identity missing or different');
    requireThat(sha(e.bundleSha256) && sha(e.codePackSha256), 'artifact hashes missing');
    const identity = `${e.bundleSha256}:${e.codePackSha256}`;
    if (identities[role]) requireThat(identities[role] === identity, 'artifact changed within comparison');
    else identities[role] = identity;
    if (role === 'baseline') requireThat(e.bundleSha256 === baseline.bundleSha256 &&
      e.codePackSha256 === baseline.codePackSha256, 'does not measure recorded default');
    requireThat(e.jarSha256 === baseline.jarSha256 && e.fullOriginalGame === true, 'original full game not established');
    requireThat(r.host === baseline.host && JSON.stringify(r.cpuMaxKHz) ===
      JSON.stringify(baseline.cpuMaxKHz), 'host or CPU limits missing or different');
    requireThat(typeof r.browserBuildID === 'string' && r.browserBuildID.length > 0 &&
      (!browserBuild || browserBuild === r.browserBuildID), 'browser build missing or different');
    browserBuild ||= r.browserBuildID;
    requireThat(e.freshBrowser === true && e.guestWarmup === false, 'cold fresh process not established');
    requireThat(Number.isInteger(r.pid) && r.pid > 0 && !pids.has(r.pid), 'fresh distinct browser PID missing');
    pids.add(r.pid);
    requireThat(run.samplingProfiler === false, 'profiler absence not established');
    requireThat(t.state === 'completed' && t.hiddenDuringLogo === false &&
      t.startVisibility === 'visible' && t.endVisibility === 'visible' && run.focus === true,
      'completed visible focused logo not established');
    const ticks = t.ticks || [];
    requireThat(ticks.find(tick => tick.tick > 0)?.tick === 1 &&
      ticks.at(-1)?.tick > baseline.logoTickEnd, 'complete logo tick range not established');
    requireThat(Array.isArray(t.errors) && t.errors.length === 0 && m.postMainCompileMs === 0,
      'error-free prepared execution not established');
    const start = t.timeOrigin + t.start, end = t.timeOrigin + t.end;
    requireThat(Number.isFinite(start) && Number.isFinite(end) && end > start && start > previousEnd,
      'ordered non-overlapping measurement times missing');
    previousEnd = end;
    const gaps = frames.slice(1).map((f, k) => f.t - frames[k].t);
    requireThat(frames.length >= 3 && gaps.every(g => Number.isFinite(g) && g > 0) &&
      frames.every((f, k) => f.t >= t.start && f.t <= t.end && Number.isInteger(f.count) &&
        (!k || f.count === frames[k - 1].count + 1)),
      'consecutive presented frames missing');
    const computed = {
      frames: frames.length,
      intervalFps: gaps.length * 1000 / gaps.reduce((a, b) => a + b, 0),
      phaseFps: frames.length * 1000 / (t.end - t.start),
      firstFrameMs: frames[0]?.t - t.start,
      maxGapMs: Math.max(...gaps), phaseMs: t.end - t.start
    };
    for (const [key, value] of Object.entries(computed)) requireThat(Number.isFinite(value) &&
      Number.isFinite(m[key]) && Math.abs(m[key] - value) <= 1e-6, `${key} disagrees with raw trace`);
    for (const key of ['intervalFps', 'phaseFps']) requireThat(m[key] > 0, `${key} must be positive`);
    groups[role].push(m);
  });
  if (identities.baseline && identities.candidate === identities.baseline) reject('Candidate is the same artifact as the baseline.');
  if (reasons.length) return {eligible: false, reasons};
  const summary = {};
  for (const key of ['intervalFps', 'phaseFps']) {
    const b = groups.baseline.map(m => m[key]), c = groups.candidate.map(m => m[key]);
    summary[key] = {baselineMedian: median(b), candidateMedian: median(c), gain: median(c) / median(b) - 1};
    if (Math.max(...b) / Math.min(...b) > policy.maxFpsSpanRatio ||
      Math.max(...c) / Math.min(...c) > policy.maxFpsSpanRatio) reject(`${key}: runs vary too much to rank configurations`);
    if (summary[key].gain < policy.minMedianGain) reject(`${key}: median gain below required margin`);
    for (let i = 0; i < runs.length; i += 4) {
      const bMean = (runs[i].metrics[key] + runs[i + 3].metrics[key]) / 2;
      const cMean = (runs[i + 1].metrics[key] + runs[i + 2].metrics[key]) / 2;
      if (cMean <= bMean) reject(`${key}: block ${i / 4 + 1} did not improve`);
    }
  }
  for (const key of ['firstFrameMs', 'maxGapMs']) {
    const b = median(groups.baseline.map(m => m[key])), c = median(groups.candidate.map(m => m[key]));
    summary[key] = {baselineMedian: b, candidateMedian: c};
    if (c > b * policy.maxMedianStallRatio + policy.stallToleranceMs) reject(`${key}: median stall regressed`);
  }
  return {eligible: reasons.length === 0, reasons, summary,
    remainingRequirements: ['Correctness checks', 'Rebuilt default matches tested configuration', 'Update baseline manifest']};
}

module.exports = {checkPromotion};
if (require.main === module) {
  try {
    const result = checkPromotion(process.argv.slice(2).map(file => JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'))));
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    process.exitCode = result.eligible ? 0 : 1;
  } catch (error) {
    process.stdout.write(JSON.stringify({eligible: false, reasons: [error.message]}, null, 2) + '\n');
    process.exitCode = 1;
  }
}
