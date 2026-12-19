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
  assert.ok(agg.usageFlags.some((f) => f.flag === 'missing_cache_read_for_inclusive_input'));
});

test('F02 deduplicates attempt IDs and flags parent-inclusive and ambiguous child overlaps', () => {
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
      attemptId: 'p2',
      outcome: 'accepted',
      // includesChildUsage omitted -> ambiguous
      usage: { cacheConvention: 'exclusive', inputTokens: 400, cacheReadTokens: 0, outputTokens: 80 },
    },
    {
      runId: 'r2',
      attemptId: 'c2',
      parentAttemptId: 'p2',
      role: 'scorer',
      outcome: 'completed',
      usage: { cacheConvention: 'exclusive', inputTokens: 100, cacheReadTokens: 0, outputTokens: 20 },
    },
  ]);

  assert.equal(agg.deduplication.duplicateIds.length, 1);
  assert.deepEqual(agg.deduplication.excludedChildIds, ['c1']);
  assert.ok(agg.deduplication.overlapFlags.some((f) => f.code === 'parent_includes_children'));
  assert.ok(agg.deduplication.overlapFlags.some((f) => f.code === 'ambiguous_parent_child_overlap'));
  // p1(500) + p2(400) + c2(100) = 1000 (c1 excluded, duplicate p1 excluded)
  assert.equal(agg.totals.inputOutsideCacheRead, 1000);
});

test('F02 yields undefined rate when zero accepted outcomes exist and counts failed retries', () => {
  const agg = aggregateAttempts([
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
  assert.equal(agg.denominators.acceptedOutcomes, 0);
  assert.equal(agg.denominators.failedRetries, 1);
  assert.equal(agg.perAcceptedOutcome.inputOutsideCacheRead, null);
  assert.equal(agg.perAcceptedOutcome.rateUndefinedReason, 'zero_accepted_outcomes');
  assert.equal(agg.interventions.humanCorrections, 2);
  assert.equal(agg.interventions.userSteering, 1);
  assert.equal(agg.interventions.necessaryClarifications, 1);
});

test('F02 counts repeated trimmed brief lines >= 30 chars after first occurrence and compares reports', () => {
  const repeated = 'Always verify every acceptance criterion against live HEAD.';
  const rep = countRepeatedBriefLines([
    `${repeated}\nShort line.\n${repeated}`,
    `${repeated}\nShort line.`,
  ]);
  assert.equal(rep.repeatedLines, 2);
  assert.ok(countPinnedTokens(repeated) > 5);

  const base = aggregateAttempts([
    { runId: 'b1', attemptId: 'a1', outcome: 'accepted', usage: { cacheConvention: 'exclusive', inputTokens: 1000, cacheReadTokens: 0, outputTokens: 200 }, toolOutputBytes: 4000, commands: { avoidableRepeats: 4 } },
  ]);
  const cand = aggregateAttempts([
    { runId: 'c1', attemptId: 'a1', outcome: 'accepted', usage: { cacheConvention: 'exclusive', inputTokens: 700, cacheReadTokens: 0, outputTokens: 180 }, toolOutputBytes: 2000, commands: { avoidableRepeats: 2 } },
  ]);
  const cmp = compareMetricReports(base, cand);
  assert.equal(cmp.deltas.inputOutsideCacheReadPerAcceptedPct, -30);
  assert.equal(cmp.deltas.avoidableRepeatsPct, -50);
});
