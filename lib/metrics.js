'use strict';

// F02: Token usage, retries, human intervention, and repeated-text accounting.
// Explicit-input local measurement path; zero external dependencies, no spend inference.

function isFiniteNonNeg(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
}

// Deterministic pinned tokenizer approximation (whitespace + punctuation tokens)
// used identically across baseline and candidate comparisons.
function tokenizePinned(text) {
  if (typeof text !== 'string' || !text.length) return [];
  return text.match(/[A-Za-z0-9_]+|[^\sA-Za-z0-9_]/g) || [];
}

function countPinnedTokens(text) {
  return tokenizePinned(text).length;
}

// Counts repeated trimmed lines of at least 30 characters after their first occurrence.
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
      // Cache reads missing; do not assume 0.
      flags.push('missing_cache_read_for_inclusive_input');
      totalInput = rawInput;
    }
  } else if (convention === 'exclusive') {
    // Never subtract cache reads twice: rawInput is already outside cache reads.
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
  const seenKeys = new Set();
  const deduped = [];
  const duplicateIds = [];
  const overlapFlags = [];

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const key = `${item.runId || 'no-run'}::${item.attemptId || 'no-attempt'}`;
    if (item.attemptId && seenKeys.has(key)) {
      duplicateIds.push(key);
      continue;
    }
    if (item.attemptId) seenKeys.add(key);
    deduped.push(item);
  }

  const byAttemptId = new Map(deduped.filter((a) => a.attemptId).map((a) => [a.attemptId, a]));

  // Detect parent-includes-children overlap and ambiguous overlap.
  const excludedChildIds = new Set();
  for (const item of deduped) {
    if (item.parentAttemptId && byAttemptId.has(item.parentAttemptId)) {
      const parent = byAttemptId.get(item.parentAttemptId);
      if (parent.includesChildUsage === true) {
        overlapFlags.push({
          code: 'parent_includes_children',
          parentAttemptId: parent.attemptId,
          childAttemptId: item.attemptId,
        });
        excludedChildIds.add(item.attemptId);
      } else if (parent.includesChildUsage === undefined || parent.includesChildUsage === null) {
        overlapFlags.push({
          code: 'ambiguous_parent_child_overlap',
          parentAttemptId: parent.attemptId,
          childAttemptId: item.attemptId,
        });
      }
    }
  }

  const counted = deduped.filter((a) => !excludedChildIds.has(a.attemptId));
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

  const inputOutsideCacheRead = sumNullable(normalized.map((n) => n.usage.inputOutsideCacheRead));
  const cacheRead = sumNullable(normalized.map((n) => n.usage.cacheRead));
  const cacheWrite = sumNullable(normalized.map((n) => n.usage.cacheWrite));
  const output = sumNullable(normalized.map((n) => n.usage.output));
  const elapsedMs = sumNullable(counted.map((a) => a.elapsedMs));
  const toolOutputBytes = sumNullable(counted.map((a) => a.toolOutputBytes));

  // Distinguish human corrections from scope changes / steering / necessary clarifications.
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

  // Cost: only aggregate explicit verified cost figures; never infer spend from tokens.
  const explicitCosts = counted.map((a) => (isFiniteNonNeg(a.verifiedCostUsd) ? a.verifiedCostUsd : null));
  const verifiedCostCount = explicitCosts.filter((c) => c !== null).length;
  const verifiedCostUsd = verifiedCostCount === counted.length && counted.length > 0
    ? sumNullable(explicitCosts)
    : null;

  const perAccepted = (val) => (acceptedOutcomes > 0 && val !== null ? Number((val / acceptedOutcomes).toFixed(4)) : null);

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
      inputOutsideCacheRead: perAccepted(inputOutsideCacheRead),
      cacheRead: perAccepted(cacheRead),
      cacheWrite: perAccepted(cacheWrite),
      output: perAccepted(output),
      elapsedMs: perAccepted(elapsedMs),
      toolOutputBytes: perAccepted(toolOutputBytes),
      verifiedCostUsd: perAccepted(verifiedCostUsd),
      rateUndefinedReason: acceptedOutcomes === 0 ? 'zero_accepted_outcomes' : null,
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
      excludedChildIds: [...excludedChildIds],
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
  return {
    baselineDenominators: baseline.denominators,
    candidateDenominators: candidate.denominators,
    deltas: {
      inputOutsideCacheReadPerAcceptedPct: pctDelta(
        baseline.perAcceptedOutcome.inputOutsideCacheRead,
        candidate.perAcceptedOutcome.inputOutsideCacheRead
      ),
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
