'use strict';

// F02: Token usage, retries, human intervention, and repeated-text accounting.
// Explicit-input local measurement path; zero external dependencies, no spend inference.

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

  const acceptedOutcomes = counted.filter((a) => a.outcome === 'accepted').length;
  const failedRetries = counted.filter((a) => a.isRetry === true && a.outcome !== 'accepted').length;
  const totalAttempts = counted.length;
  const attemptsWithUsage = normalized.filter((n) => n.usage.hasUsage).length;
  const attemptsWithOutsideRead = normalized.filter((n) => n.usage.inputOutsideCacheRead !== null).length;
  const completeOutsideReadCoverage = totalAttempts > 0 && attemptsWithOutsideRead === totalAttempts;
  const completeUsageCoverage = totalAttempts > 0 && attemptsWithUsage === totalAttempts;

  const inputOutsideCacheRead = sumNullable(normalized.map((n) => n.usage.inputOutsideCacheRead));
  const cacheRead = sumNullable(normalized.map((n) => n.usage.cacheRead));
  const cacheWrite = sumNullable(normalized.map((n) => n.usage.cacheWrite));
  const output = sumNullable(normalized.map((n) => n.usage.output));
  const elapsedMs = sumNullable(counted.map((a) => a.elapsedMs));
  const toolOutputBytes = sumNullable(counted.map((a) => a.toolOutputBytes));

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

  const explicitCosts = counted.map((a) => (isFiniteNonNeg(a.verifiedCostUsd) ? a.verifiedCostUsd : null));
  const verifiedCostCount = explicitCosts.filter((c) => c !== null).length;
  const verifiedCostUsd = verifiedCostCount === counted.length && counted.length > 0
    ? sumNullable(explicitCosts)
    : null;

  // Never divide partial totals across all accepted outcomes as if unmeasured attempts used 0 tokens.
  const perAccepted = (val, fullCoverage = true) =>
    acceptedOutcomes > 0 && val !== null && fullCoverage ? Number((val / acceptedOutcomes).toFixed(4)) : null;

  const toolBytesComplete = totalAttempts > 0 && counted.every((a) => isFiniteNonNeg(a.toolOutputBytes));
  const elapsedComplete = totalAttempts > 0 && counted.every((a) => isFiniteNonNeg(a.elapsedMs));
  const rateUndefinedReason = acceptedOutcomes === 0
    ? 'zero_accepted_outcomes'
    : (!completeOutsideReadCoverage ? 'incomplete_usage_coverage' : null);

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
      outsideReadRecords: attemptsWithOutsideRead,
      verifiedCostRecords: verifiedCostCount,
      usageCoverageRatio: totalAttempts > 0 ? Number((attemptsWithUsage / totalAttempts).toFixed(4)) : null,
      outsideReadCoverageRatio: totalAttempts > 0 ? Number((attemptsWithOutsideRead / totalAttempts).toFixed(4)) : null,
      completeOutsideReadCoverage,
    },
    totals: {
      inputOutsideCacheRead,
      cacheRead,
      cacheWrite,
      output,
      elapsedMs,
      toolOutputBytes,
      verifiedCostUsd,
    },
    perAcceptedOutcome: {
      inputOutsideCacheRead: perAccepted(inputOutsideCacheRead, completeOutsideReadCoverage),
      cacheRead: perAccepted(cacheRead, completeUsageCoverage),
      cacheWrite: perAccepted(cacheWrite, completeUsageCoverage),
      output: perAccepted(output, completeUsageCoverage),
      elapsedMs: perAccepted(elapsedMs, elapsedComplete),
      toolOutputBytes: perAccepted(toolOutputBytes, toolBytesComplete),
      verifiedCostUsd: perAccepted(verifiedCostUsd, verifiedCostCount === counted.length && counted.length > 0),
      rateUndefinedReason,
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
  const coverageOk = Boolean(
    baseline?.coverage?.completeOutsideReadCoverage &&
    candidate?.coverage?.completeOutsideReadCoverage
  );
  return {
    baselineDenominators: baseline.denominators,
    candidateDenominators: candidate.denominators,
    coverageComparable: coverageOk,
    coverageWarning: coverageOk ? null : 'incomplete_usage_coverage',
    deltas: {
      inputOutsideCacheReadPerAcceptedPct: coverageOk
        ? pctDelta(
            baseline.perAcceptedOutcome.inputOutsideCacheRead,
            candidate.perAcceptedOutcome.inputOutsideCacheRead
          )
        : null,
      toolOutputBytesPerAcceptedPct: pctDelta(
        baseline.perAcceptedOutcome.toolOutputBytes,
        candidate.perAcceptedOutcome.toolOutputBytes
      ),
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
