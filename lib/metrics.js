'use strict';

// F02: Token usage, retries, human intervention, and repeated-text accounting.
// Explicit-input local measurement path; zero external dependencies, no spend inference.
// Coverage is computed independently per supported metric so missing values never
// become zero and partial observed totals never produce fake rates or savings.

function isFiniteNonNeg(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
}

// Deterministic pinned tokenizer approximation (whitespace + punctuation tokens)
// for static text comparisons only; never substituted for real model token billing.
function tokenizePinned(text) {
  if (typeof text !== 'string' || !text.length) return [];
  return text.match(/[A-Za-z0-9_]+|[^\sA-Za-z0-9_]/g) || [];
}

function countPinnedTokens(text) {
  return tokenizePinned(text).length;
}

function countRepeatedBriefLines(texts, minLength = 30) {
  const seen = new Set();
  let repeatedLines = 0;
  let repeatedChars = 0;
  for (const text of Array.isArray(texts) ? texts : [texts]) {
    if (typeof text !== 'string') continue;
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (line.length < minLength) continue;
      if (seen.has(line)) {
        repeatedLines += 1;
        repeatedChars += line.length;
      } else {
        seen.add(line);
      }
    }
  }
  return { repeatedLines, repeatedChars };
}

function normalizeUsage(usage) {
  if (!usage || typeof usage !== 'object') {
    return {
      convention: 'unknown',
      inputOutsideCacheRead: null,
      cacheRead: null,
      cacheWrite: null,
      output: null,
      totalInput: null,
      hasUsage: false,
      flags: ['missing_usage'],
    };
  }

  const convention = usage.cacheConvention === 'inclusive' || usage.cacheConvention === 'exclusive'
    ? usage.cacheConvention
    : 'unknown';

  const rawInput = isFiniteNonNeg(usage.inputTokens) ? usage.inputTokens : null;
  const cacheRead = isFiniteNonNeg(usage.cacheReadTokens) ? usage.cacheReadTokens : null;
  const cacheWrite = isFiniteNonNeg(usage.cacheWriteTokens) ? usage.cacheWriteTokens : null;
  const output = isFiniteNonNeg(usage.outputTokens) ? usage.outputTokens : null;
  const flags = [];

  let inputOutsideCacheRead = null;
  let totalInput = null;

  if (convention === 'inclusive') {
    if (rawInput !== null && cacheRead !== null) {
      if (cacheRead > rawInput) {
        flags.push('cache_read_exceeds_inclusive_input');
      } else {
        inputOutsideCacheRead = rawInput - cacheRead;
        totalInput = rawInput;
      }
    } else if (rawInput !== null) {
      flags.push('missing_cache_read_for_inclusive_input');
      totalInput = rawInput;
    }
  } else if (convention === 'exclusive') {
    if (rawInput !== null) {
      inputOutsideCacheRead = rawInput;
      totalInput = cacheRead !== null ? rawInput + cacheRead : null;
    }
  } else if (rawInput !== null || cacheRead !== null) {
    flags.push('unknown_cache_convention');
  }

  const hasUsage = inputOutsideCacheRead !== null || cacheRead !== null || cacheWrite !== null || output !== null;
  return {
    convention,
    inputOutsideCacheRead,
    cacheRead,
    cacheWrite,
    output,
    totalInput,
    hasUsage,
    flags,
  };
}

function sumNullable(values) {
  let sum = 0;
  let known = 0;
  for (const v of values) {
    if (isFiniteNonNeg(v)) {
      sum += v;
      known += 1;
    }
  }
  return known > 0 ? sum : null;
}

const CACHE_INCOMPATIBILITY_FLAGS = new Set([
  'unknown_cache_convention',
  'cache_read_exceeds_inclusive_input',
  'missing_cache_read_for_inclusive_input',
]);

function computeMetricCoverage(values, acceptedOutcomes, incompleteReason = 'incomplete_usage_coverage') {
  const eligibleAttempts = values.length;
  const measuredAttempts = values.filter((v) => isFiniteNonNeg(v)).length;
  const complete = eligibleAttempts > 0 && measuredAttempts === eligibleAttempts;
  const observedTotal = measuredAttempts > 0 ? sumNullable(values) : null;
  const coverageRatio = eligibleAttempts > 0 ? Number((measuredAttempts / eligibleAttempts).toFixed(4)) : null;

  let perAcceptedOutcome = null;
  let rateUndefinedReason = null;
  if (eligibleAttempts === 0) {
    rateUndefinedReason = 'no_eligible_attempts';
  } else if (acceptedOutcomes === 0) {
    rateUndefinedReason = 'zero_accepted_outcomes';
  } else if (!complete) {
    rateUndefinedReason = incompleteReason;
  } else {
    perAcceptedOutcome = Number((observedTotal / acceptedOutcomes).toFixed(4));
  }

  return {
    observedTotal,
    total: complete ? observedTotal : null,
    measuredAttempts,
    eligibleAttempts,
    complete,
    coverageRatio,
    perAcceptedOutcome,
    rateUndefinedReason,
  };
}

function aggregateAttempts(attempts) {
  const list = Array.isArray(attempts) ? attempts : [];
  const compositeKey = (runId, attemptId) => `${runId || 'no-run'}::${attemptId}`;
  const seenKeys = new Set();
  const deduped = [];
  const duplicateIds = [];
  const overlapFlags = [];

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const key = compositeKey(item.runId, item.attemptId || 'no-attempt');
    if (item.attemptId && seenKeys.has(key)) {
      duplicateIds.push(key);
      continue;
    }
    if (item.attemptId) seenKeys.add(key);
    deduped.push(item);
  }

  const byCompositeId = new Map(
    deduped.filter((a) => a.attemptId).map((a) => [compositeKey(a.runId, a.attemptId), a])
  );

  const excludedChildKeys = new Set();
  for (const item of deduped) {
    if (item.parentAttemptId) {
      const parentKey = compositeKey(item.runId, item.parentAttemptId);
      if (byCompositeId.has(parentKey)) {
        const parent = byCompositeId.get(parentKey);
        if (parent.includesChildUsage === true) {
          overlapFlags.push({
            code: 'parent_includes_children',
            runId: item.runId || null,
            parentAttemptId: parent.attemptId,
            childAttemptId: item.attemptId,
          });
          excludedChildKeys.add(compositeKey(item.runId, item.attemptId));
        } else if (parent.includesChildUsage === undefined || parent.includesChildUsage === null) {
          overlapFlags.push({
            code: 'ambiguous_parent_child_overlap',
            runId: item.runId || null,
            parentAttemptId: parent.attemptId,
            childAttemptId: item.attemptId,
          });
        }
      }
    }
  }

  const counted = deduped.filter((a) => !a.attemptId || !excludedChildKeys.has(compositeKey(a.runId, a.attemptId)));
  const normalized = counted.map((a) => ({
    attempt: a,
    usage: normalizeUsage(a.usage),
  }));

  const usageFlags = [];
  for (const n of normalized) {
    for (const f of n.usage.flags) usageFlags.push({ attemptId: n.attempt.attemptId || null, flag: f });
  }

  const cacheConventionsSet = new Set();
  for (const n of normalized) {
    if (n.usage.convention !== 'unknown' || n.usage.flags.includes('unknown_cache_convention')) {
      cacheConventionsSet.add(n.usage.convention);
    }
  }
  const cacheConventions = [...cacheConventionsSet].sort();
  const hasCacheIncompatibility = usageFlags.some((f) => CACHE_INCOMPATIBILITY_FLAGS.has(f.flag));

  const acceptedOutcomes = counted.filter((a) => a.outcome === 'accepted').length;
  const failedRetries = counted.filter((a) => a.isRetry === true && a.outcome !== 'accepted').length;
  const totalAttempts = counted.length;
  const attemptsWithUsage = normalized.filter((n) => n.usage.hasUsage).length;

  const inputReason = hasCacheIncompatibility && normalized.some((n) => n.usage.inputOutsideCacheRead === null && n.usage.flags.some((f) => CACHE_INCOMPATIBILITY_FLAGS.has(f)))
    ? 'incompatible_cache_convention'
    : 'incomplete_usage_coverage';

  // Compute coverage strictly independently for each supported metric.
  const metrics = {
    inputOutsideCacheRead: computeMetricCoverage(
      normalized.map((n) => n.usage.inputOutsideCacheRead),
      acceptedOutcomes,
      inputReason
    ),
    cacheRead: computeMetricCoverage(
      normalized.map((n) => n.usage.cacheRead),
      acceptedOutcomes,
      'incomplete_usage_coverage'
    ),
    cacheWrite: computeMetricCoverage(
      normalized.map((n) => n.usage.cacheWrite),
      acceptedOutcomes,
      'incomplete_usage_coverage'
    ),
    output: computeMetricCoverage(
      normalized.map((n) => n.usage.output),
      acceptedOutcomes,
      'incomplete_usage_coverage'
    ),
    elapsedMs: computeMetricCoverage(
      counted.map((a) => (isFiniteNonNeg(a.elapsedMs) ? a.elapsedMs : null)),
      acceptedOutcomes,
      'incomplete_elapsed_coverage'
    ),
    toolOutputBytes: computeMetricCoverage(
      counted.map((a) => (isFiniteNonNeg(a.toolOutputBytes) ? a.toolOutputBytes : null)),
      acceptedOutcomes,
      'incomplete_tool_bytes_coverage'
    ),
    verifiedCostUsd: computeMetricCoverage(
      counted.map((a) => (isFiniteNonNeg(a.verifiedCostUsd) ? a.verifiedCostUsd : null)),
      acceptedOutcomes,
      'incomplete_cost_coverage'
    ),
  };

  let humanCorrections = 0;
  let userSteering = 0;
  let necessaryClarifications = 0;
  let reconstructionQuestions = 0;
  let avoidableCommandRepeats = 0;
  let necessaryCommandReruns = 0;

  for (const a of counted) {
    const inter = a.interventions || {};
    if (isFiniteNonNeg(inter.corrections)) humanCorrections += inter.corrections;
    if (isFiniteNonNeg(inter.steering)) userSteering += inter.steering;
    if (isFiniteNonNeg(inter.clarifications)) necessaryClarifications += inter.clarifications;
    if (isFiniteNonNeg(inter.reconstructionQuestions)) reconstructionQuestions += inter.reconstructionQuestions;
    const cmds = a.commands || {};
    if (isFiniteNonNeg(cmds.avoidableRepeats)) avoidableCommandRepeats += cmds.avoidableRepeats;
    if (isFiniteNonNeg(cmds.necessaryReruns)) necessaryCommandReruns += cmds.necessaryReruns;
  }

  return {
    denominators: {
      rawRecords: list.length,
      dedupedAttempts: deduped.length,
      countedAttempts: totalAttempts,
      acceptedOutcomes,
      failedRetries,
    },
    coverage: {
      usageRecords: attemptsWithUsage,
      outsideReadRecords: metrics.inputOutsideCacheRead.measuredAttempts,
      cacheReadRecords: metrics.cacheRead.measuredAttempts,
      cacheWriteRecords: metrics.cacheWrite.measuredAttempts,
      outputRecords: metrics.output.measuredAttempts,
      elapsedMsRecords: metrics.elapsedMs.measuredAttempts,
      toolOutputBytesRecords: metrics.toolOutputBytes.measuredAttempts,
      verifiedCostRecords: metrics.verifiedCostUsd.measuredAttempts,
      usageCoverageRatio: totalAttempts > 0 ? Number((attemptsWithUsage / totalAttempts).toFixed(4)) : null,
      outsideReadCoverageRatio: metrics.inputOutsideCacheRead.coverageRatio,
      completeOutsideReadCoverage: metrics.inputOutsideCacheRead.complete,
      completeByMetric: {
        inputOutsideCacheRead: metrics.inputOutsideCacheRead.complete,
        cacheRead: metrics.cacheRead.complete,
        cacheWrite: metrics.cacheWrite.complete,
        output: metrics.output.complete,
        elapsedMs: metrics.elapsedMs.complete,
        toolOutputBytes: metrics.toolOutputBytes.complete,
        verifiedCostUsd: metrics.verifiedCostUsd.complete,
      },
      cacheConventions,
      hasCacheIncompatibility,
    },
    metrics,
    totals: {
      inputOutsideCacheRead: metrics.inputOutsideCacheRead.total,
      cacheRead: metrics.cacheRead.total,
      cacheWrite: metrics.cacheWrite.total,
      output: metrics.output.total,
      elapsedMs: metrics.elapsedMs.total,
      toolOutputBytes: metrics.toolOutputBytes.total,
      verifiedCostUsd: metrics.verifiedCostUsd.total,
    },
    observedTotals: {
      inputOutsideCacheRead: metrics.inputOutsideCacheRead.observedTotal,
      cacheRead: metrics.cacheRead.observedTotal,
      cacheWrite: metrics.cacheWrite.observedTotal,
      output: metrics.output.observedTotal,
      elapsedMs: metrics.elapsedMs.observedTotal,
      toolOutputBytes: metrics.toolOutputBytes.observedTotal,
      verifiedCostUsd: metrics.verifiedCostUsd.observedTotal,
    },
    perAcceptedOutcome: {
      inputOutsideCacheRead: metrics.inputOutsideCacheRead.perAcceptedOutcome,
      cacheRead: metrics.cacheRead.perAcceptedOutcome,
      cacheWrite: metrics.cacheWrite.perAcceptedOutcome,
      output: metrics.output.perAcceptedOutcome,
      elapsedMs: metrics.elapsedMs.perAcceptedOutcome,
      toolOutputBytes: metrics.toolOutputBytes.perAcceptedOutcome,
      verifiedCostUsd: metrics.verifiedCostUsd.perAcceptedOutcome,
      rateUndefinedReason: metrics.inputOutsideCacheRead.rateUndefinedReason,
      reasons: {
        inputOutsideCacheRead: metrics.inputOutsideCacheRead.rateUndefinedReason,
        cacheRead: metrics.cacheRead.rateUndefinedReason,
        cacheWrite: metrics.cacheWrite.rateUndefinedReason,
        output: metrics.output.rateUndefinedReason,
        elapsedMs: metrics.elapsedMs.rateUndefinedReason,
        toolOutputBytes: metrics.toolOutputBytes.rateUndefinedReason,
        verifiedCostUsd: metrics.verifiedCostUsd.rateUndefinedReason,
      },
    },
    interventions: {
      humanCorrections,
      userSteering,
      necessaryClarifications,
      reconstructionQuestions,
    },
    commands: {
      avoidableRepeats: avoidableCommandRepeats,
      necessaryReruns: necessaryCommandReruns,
    },
    deduplication: {
      duplicateIds,
      excludedChildIds: [...excludedChildKeys].map((k) => k.split('::')[1]),
      overlapFlags,
    },
    usageFlags,
  };
}

function compareMetricReports(baseline, candidate) {
  const pctDelta = (b, c) => {
    if (!isFiniteNonNeg(b) || !isFiniteNonNeg(c) || b === 0) return null;
    return Number((((c - b) / b) * 100).toFixed(2));
  };

  const metricComparable = (key) => Boolean(
    baseline?.coverage?.completeByMetric?.[key] &&
    candidate?.coverage?.completeByMetric?.[key]
  );

  const baseConvs = Array.isArray(baseline?.coverage?.cacheConventions) ? baseline.coverage.cacheConventions : [];
  const candConvs = Array.isArray(candidate?.coverage?.cacheConventions) ? candidate.coverage.cacheConventions : [];
  const cacheInvalid = Boolean(
    baseline?.coverage?.hasCacheIncompatibility ||
    candidate?.coverage?.hasCacheIncompatibility ||
    baseConvs.includes('unknown') ||
    candConvs.includes('unknown')
  );

  const outsideReadComplete = Boolean(
    baseline?.coverage?.completeOutsideReadCoverage &&
    candidate?.coverage?.completeOutsideReadCoverage
  );
  const coverageOk = outsideReadComplete && !cacheInvalid;

  const comparableDelta = (key, requireCacheValid = false) => {
    if (requireCacheValid && cacheInvalid) return null;
    const isComplete = key === 'inputOutsideCacheRead' ? outsideReadComplete : metricComparable(key);
    if (!isComplete) return null;
    return pctDelta(
      baseline?.perAcceptedOutcome?.[key],
      candidate?.perAcceptedOutcome?.[key]
    );
  };

  let coverageWarning = null;
  if (cacheInvalid) coverageWarning = 'incompatible_cache_convention';
  else if (!outsideReadComplete) coverageWarning = 'incomplete_usage_coverage';

  return {
    baselineDenominators: baseline.denominators,
    candidateDenominators: candidate.denominators,
    coverageComparable: coverageOk,
    coverageComparableByMetric: {
      inputOutsideCacheRead: outsideReadComplete && !cacheInvalid,
      cacheRead: metricComparable('cacheRead') && !cacheInvalid,
      cacheWrite: metricComparable('cacheWrite'),
      output: metricComparable('output'),
      elapsedMs: metricComparable('elapsedMs'),
      toolOutputBytes: metricComparable('toolOutputBytes'),
      verifiedCostUsd: metricComparable('verifiedCostUsd'),
    },
    coverageWarning,
    deltas: {
      inputOutsideCacheReadPerAcceptedPct: comparableDelta('inputOutsideCacheRead', true),
      cacheReadPerAcceptedPct: comparableDelta('cacheRead', true),
      cacheWritePerAcceptedPct: comparableDelta('cacheWrite', false),
      outputPerAcceptedPct: comparableDelta('output', false),
      elapsedMsPerAcceptedPct: comparableDelta('elapsedMs', false),
      toolOutputBytesPerAcceptedPct: comparableDelta('toolOutputBytes', false),
      verifiedCostUsdPerAcceptedPct: comparableDelta('verifiedCostUsd', false),
      avoidableRepeatsPct: pctDelta(
        baseline.commands.avoidableRepeats,
        candidate.commands.avoidableRepeats
      ),
    },
    absoluteCounts: {
      baselineAccepted: baseline.denominators.acceptedOutcomes,
      candidateAccepted: candidate.denominators.acceptedOutcomes,
      baselineCorrections: baseline.interventions.humanCorrections,
      candidateCorrections: candidate.interventions.humanCorrections,
      baselineReconstructionQuestions: baseline.interventions.reconstructionQuestions,
      candidateReconstructionQuestions: candidate.interventions.reconstructionQuestions,
    },
  };
}

module.exports = {
  tokenizePinned,
  countPinnedTokens,
  countRepeatedBriefLines,
  normalizeUsage,
  aggregateAttempts,
  compareMetricReports,
};
