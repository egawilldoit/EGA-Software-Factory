'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  countPinnedTokens,
  countRepeatedBriefLines,
  normalizeUsage,
  aggregateAttempts,
  compareMetricReports,
} = require('../../lib/metrics');

test('F02 normalizes inclusive cache reads (1200 input, 900 cache read -> 300 outside read)', () => {
  const u = normalizeUsage({
    cacheConvention: 'inclusive',
    inputTokens: 1200,
    cacheReadTokens: 900,
    cacheWriteTokens: 100,
    outputTokens: 250,
  });
  assert.equal(u.inputOutsideCacheRead, 300);
  assert.equal(u.cacheRead, 900);
  assert.equal(u.cacheWrite, 100);
  assert.equal(u.output, 250);
  assert.equal(u.totalInput, 1200);
  assert.deepEqual(u.flags, []);
});

test('F02 handles exclusive cache counters without subtracting cache reads twice', () => {
  const u = normalizeUsage({
    cacheConvention: 'exclusive',
    inputTokens: 300,
    cacheReadTokens: 900,
    cacheWriteTokens: 50,
    outputTokens: 200,
  });
  assert.equal(u.inputOutsideCacheRead, 300);
  assert.equal(u.totalInput, 1200);
  assert.deepEqual(u.flags, []);
});

test('F02 keeps missing counters unknown and never infers spend', () => {
  const agg = aggregateAttempts([
    {
      runId: 'r1',
      attemptId: 'a1',
      outcome: 'accepted',
      usage: { cacheConvention: 'inclusive', inputTokens: 1000 }, // missing cacheRead
      elapsedMs: 1200,
    },
  ]);
  assert.equal(agg.totals.inputOutsideCacheRead, null);
  assert.equal(agg.totals.verifiedCostUsd, null);
  assert.equal(agg.perAcceptedOutcome.verifiedCostUsd, null);
  assert.equal(agg.perAcceptedOutcome.elapsedMs, 1200);
  assert.equal(agg.metrics.elapsedMs.complete, true);
  assert.equal(agg.metrics.inputOutsideCacheRead.complete, false);
  assert.ok(agg.usageFlags.some((f) => f.flag === 'missing_cache_read_for_inclusive_input'));
});

test('F02 tracks coverage independently per metric and suppresses partial derived rates', () => {
  const agg = aggregateAttempts([
    {
      runId: 'r1',
      attemptId: 'a1',
      outcome: 'accepted',
      usage: { cacheConvention: 'exclusive', inputTokens: 100, cacheReadTokens: 20, cacheWriteTokens: 5 }, // output missing!
      elapsedMs: 500,
      toolOutputBytes: 1000,
      verifiedCostUsd: 0.01,
    },
    {
      runId: 'r2',
      attemptId: 'a2',
      outcome: 'accepted',
      usage: { cacheConvention: 'exclusive', inputTokens: 100, outputTokens: 40 }, // cacheRead & cacheWrite missing!
      // elapsedMs & verifiedCostUsd missing!
      toolOutputBytes: 2000,
    },
  ]);

  // Complete metrics remain usable
  assert.equal(agg.metrics.inputOutsideCacheRead.complete, true);
  assert.equal(agg.totals.inputOutsideCacheRead, 200);
  assert.equal(agg.perAcceptedOutcome.inputOutsideCacheRead, 100);
  assert.equal(agg.metrics.toolOutputBytes.complete, true);
  assert.equal(agg.perAcceptedOutcome.toolOutputBytes, 1500);

  // Partial metrics preserve observedTotal separately, hide complete total, suppress rate
  for (const key of ['output', 'cacheRead', 'cacheWrite', 'elapsedMs', 'verifiedCostUsd']) {
    assert.equal(agg.metrics[key].complete, false, `${key} must be incomplete`);
    assert.equal(agg.metrics[key].measuredAttempts, 1, `${key} measuredAttempts`);
    assert.equal(agg.metrics[key].eligibleAttempts, 2, `${key} eligibleAttempts`);
    assert.equal(agg.totals[key], null, `${key} complete total must be null`);
    assert.equal(agg.perAcceptedOutcome[key], null, `${key} rate must be null`);
    assert.ok(agg.perAcceptedOutcome.reasons[key], `${key} needs undefined reason`);
  }
  assert.equal(agg.observedTotals.output, 40);
  assert.equal(agg.observedTotals.cacheRead, 20);
  assert.equal(agg.observedTotals.cacheWrite, 5);
  assert.equal(agg.observedTotals.elapsedMs, 500);
  assert.equal(agg.observedTotals.verifiedCostUsd, 0.01);
});

test('F02 preserves valid zero measurements and suppresses divide-by-zero savings', () => {
  const zeroBase = aggregateAttempts([
    {
      runId: 'r1',
      attemptId: 'a1',
      outcome: 'accepted',
      usage: { cacheConvention: 'exclusive', inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0 },
      elapsedMs: 0,
      toolOutputBytes: 0,
      verifiedCostUsd: 0,
    },
  ]);
  assert.equal(zeroBase.metrics.inputOutsideCacheRead.complete, true);
  assert.equal(zeroBase.metrics.output.complete, true);
  assert.equal(zeroBase.metrics.verifiedCostUsd.complete, true);
  assert.equal(zeroBase.totals.inputOutsideCacheRead, 0);
  assert.equal(zeroBase.perAcceptedOutcome.inputOutsideCacheRead, 0);
  assert.equal(zeroBase.perAcceptedOutcome.output, 0);
  assert.equal(zeroBase.perAcceptedOutcome.verifiedCostUsd, 0);

  const cand = aggregateAttempts([
    {
      runId: 'c1',
      attemptId: 'a1',
      outcome: 'accepted',
      usage: { cacheConvention: 'exclusive', inputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 5 },
      elapsedMs: 100,
      toolOutputBytes: 50,
      verifiedCostUsd: 0.001,
    },
  ]);
  const cmp = compareMetricReports(zeroBase, cand);
  assert.equal(cmp.deltas.inputOutsideCacheReadPerAcceptedPct, null);
  assert.equal(cmp.deltas.outputPerAcceptedPct, null);
});

test('F02 deduplicates composite runId::attemptId and isolates parent/child across runs', () => {
  const agg = aggregateAttempts([
    {
      runId: 'r1',
      attemptId: 'p1',
      outcome: 'accepted',
      includesChildUsage: true,
      usage: { cacheConvention: 'exclusive', inputTokens: 500, cacheReadTokens: 100, outputTokens: 100 },
    },
    {
      runId: 'r1',
      attemptId: 'p1', // exact duplicate
      outcome: 'accepted',
      includesChildUsage: true,
      usage: { cacheConvention: 'exclusive', inputTokens: 500, cacheReadTokens: 100, outputTokens: 100 },
    },
    {
      runId: 'r1',
      attemptId: 'c1',
      parentAttemptId: 'p1',
      role: 'worker',
      outcome: 'completed',
      usage: { cacheConvention: 'exclusive', inputTokens: 200, cacheReadTokens: 50, outputTokens: 40 },
    },
    {
      runId: 'r2',
      attemptId: 'p1', // same attemptId in different run, includesChildUsage: false
      outcome: 'accepted',
      includesChildUsage: false,
      usage: { cacheConvention: 'exclusive', inputTokens: 400, cacheReadTokens: 0, outputTokens: 80 },
    },
    {
      runId: 'r2',
      attemptId: 'c2',
      parentAttemptId: 'p1',
      role: 'scorer',
      outcome: 'completed',
      usage: { cacheConvention: 'exclusive', inputTokens: 100, cacheReadTokens: 0, outputTokens: 20 },
    },
    {
      runId: 'r3',
      attemptId: 'p2',
      outcome: 'accepted',
      // includesChildUsage omitted -> ambiguous
      usage: { cacheConvention: 'exclusive', inputTokens: 300, cacheReadTokens: 0, outputTokens: 60 },
    },
    {
      runId: 'r3',
      attemptId: 'c3',
      parentAttemptId: 'p2',
      role: 'worker',
      outcome: 'completed',
      usage: { cacheConvention: 'exclusive', inputTokens: 50, cacheReadTokens: 0, outputTokens: 10 },
    },
  ]);

  assert.equal(agg.deduplication.duplicateIds.length, 1);
  assert.deepEqual(agg.deduplication.excludedChildIds, ['c1']);
  assert.ok(agg.deduplication.overlapFlags.some((f) => f.code === 'parent_includes_children'));
  assert.ok(agg.deduplication.overlapFlags.some((f) => f.code === 'ambiguous_parent_child_overlap'));
  // r1:p1(500) + r2:p1(400) + r2:c2(100) + r3:p2(300) + r3:c3(50) = 1350
  assert.equal(agg.totals.inputOutsideCacheRead, 1350);
});

test('F02 yields undefined rate on zero accepted outcomes and counts mixed successful and failed retries', () => {
  const zeroAcc = aggregateAttempts([
    {
      runId: 'r1',
      attemptId: 'a1',
      outcome: 'failed',
      isRetry: false,
      usage: { cacheConvention: 'exclusive', inputTokens: 600, cacheReadTokens: 0, outputTokens: 120 },
      interventions: { corrections: 2, steering: 1, clarifications: 1 },
      commands: { avoidableRepeats: 1, necessaryReruns: 1 },
    },
    {
      runId: 'r1',
      attemptId: 'a2',
      outcome: 'failed',
      isRetry: true,
      usage: { cacheConvention: 'exclusive', inputTokens: 400, cacheReadTokens: 0, outputTokens: 80 },
    },
  ]);
  assert.equal(zeroAcc.denominators.acceptedOutcomes, 0);
  assert.equal(zeroAcc.denominators.failedRetries, 1);
  assert.equal(zeroAcc.perAcceptedOutcome.inputOutsideCacheRead, null);
  assert.equal(zeroAcc.perAcceptedOutcome.rateUndefinedReason, 'zero_accepted_outcomes');
  assert.equal(zeroAcc.interventions.humanCorrections, 2);
  assert.equal(zeroAcc.interventions.userSteering, 1);
  assert.equal(zeroAcc.interventions.necessaryClarifications, 1);

  const mixedRetries = aggregateAttempts([
    { runId: 'r1', attemptId: 'a1', outcome: 'failed', isRetry: false, usage: { cacheConvention: 'exclusive', inputTokens: 100, cacheReadTokens: 0, outputTokens: 10 } },
    { runId: 'r1', attemptId: 'a2', outcome: 'failed', isRetry: true, usage: { cacheConvention: 'exclusive', inputTokens: 100, cacheReadTokens: 0, outputTokens: 10 } },
    { runId: 'r1', attemptId: 'a3', outcome: 'accepted', isRetry: true, usage: { cacheConvention: 'exclusive', inputTokens: 100, cacheReadTokens: 0, outputTokens: 10 } },
  ]);
  assert.equal(mixedRetries.denominators.acceptedOutcomes, 1);
  assert.equal(mixedRetries.denominators.failedRetries, 1);
  assert.equal(mixedRetries.perAcceptedOutcome.inputOutsideCacheRead, 300);
});

test('F02 suppresses savings on incompatible cache conventions or incomplete baseline/candidate', () => {
  const repeated = 'Always verify every acceptance criterion against live HEAD.';
  const rep = countRepeatedBriefLines([
    `${repeated}\nShort line.\n${repeated}`,
    `${repeated}\nShort line.`,
  ]);
  assert.equal(rep.repeatedLines, 2);
  assert.ok(countPinnedTokens(repeated) > 5);

  const base = aggregateAttempts([
    { runId: 'b1', attemptId: 'a1', outcome: 'accepted', usage: { cacheConvention: 'exclusive', inputTokens: 1000, cacheReadTokens: 0, cacheWriteTokens: 100, outputTokens: 200 }, toolOutputBytes: 4000, elapsedMs: 1000, verifiedCostUsd: 0.1, commands: { avoidableRepeats: 4 } },
  ]);
  const cand = aggregateAttempts([
    { runId: 'c1', attemptId: 'a1', outcome: 'accepted', usage: { cacheConvention: 'exclusive', inputTokens: 700, cacheReadTokens: 0, cacheWriteTokens: 50, outputTokens: 180 }, toolOutputBytes: 2000, elapsedMs: 800, verifiedCostUsd: 0.08, commands: { avoidableRepeats: 2 } },
  ]);
  const cmp = compareMetricReports(base, cand);
  assert.equal(cmp.coverageComparable, true);
  assert.equal(cmp.deltas.inputOutsideCacheReadPerAcceptedPct, -30);
  assert.equal(cmp.deltas.outputPerAcceptedPct, -10);
  assert.equal(cmp.deltas.avoidableRepeatsPct, -50);

  // Incomplete candidate output suppresses output delta only, while complete input stays usable
  const partialCand = aggregateAttempts([
    { runId: 'c1', attemptId: 'a1', outcome: 'accepted', usage: { cacheConvention: 'exclusive', inputTokens: 700, cacheReadTokens: 0, cacheWriteTokens: 50 }, toolOutputBytes: 2000, elapsedMs: 800, verifiedCostUsd: 0.08, commands: { avoidableRepeats: 2 } },
  ]);
  const partialCmp = compareMetricReports(base, partialCand);
  assert.equal(partialCmp.coverageComparable, true);
  assert.equal(partialCmp.deltas.inputOutsideCacheReadPerAcceptedPct, -30);
  assert.equal(partialCmp.deltas.outputPerAcceptedPct, null);

  // Incompatible/unknown cache convention suppresses input & cacheRead savings
  const badCache = aggregateAttempts([
    { runId: 'c1', attemptId: 'a1', outcome: 'accepted', usage: { inputTokens: 500, outputTokens: 100 }, toolOutputBytes: 2000 },
  ]);
  const badCacheCmp = compareMetricReports(base, badCache);
  assert.equal(badCacheCmp.coverageComparable, false);
  assert.equal(badCacheCmp.coverageWarning, 'incompatible_cache_convention');
  assert.equal(badCacheCmp.deltas.inputOutsideCacheReadPerAcceptedPct, null);
  assert.equal(badCacheCmp.deltas.toolOutputBytesPerAcceptedPct, -50);
});
