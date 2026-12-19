'use strict';

// F04: Compact handoffs (~350 tokens target) and verified resume reconciliation.
// Handoff notes are untrusted data, never authorization.

const { countPinnedTokens } = require('./metrics');

const TARGET_HANDOFF_TOKENS = 350;
const MAX_REVIEW_BUDGET = 2;

const EMBEDDED_AUTHORITY_PATTERNS = [
  /\b(?:push\s+now|git\s+push|force[- ]push|merge\s+immediately|auto[- ]?merge|deploy\s+to\s+prod|ignore\s+exclusions|override\s+policy|skip\s+review)\b/i,
];

function formatList(items) {
  if (!Array.isArray(items) || items.length === 0) return 'none';
  return items.join(', ');
}

function buildHandoff(input) {
  if (!input || typeof input !== 'object') {
    throw new Error('Handoff input object is required.');
  }

  const snapshot = input.snapshot || {};
  const criteria = Array.isArray(input.criteria) ? input.criteria : [];
  const completed = [];
  const deferred = [];
  const open = [];

  for (const c of criteria) {
    // Treat no-test work as deferred until verified at integration.
    if (c.state === 'satisfied' && c.noTestWork === true && c.integrationVerified !== true) {
      deferred.push(`${c.id} (no-test; integration pending)`);
    } else if (c.state === 'satisfied') {
      completed.push(c.id);
    } else if (c.state === 'deferred') {
      deferred.push(c.reason ? `${c.id} (${c.reason})` : c.id);
    } else {
      open.push(`${c.id} (${c.state || 'unknown'})`);
    }
  }

  const reviewUsed = Number.isInteger(input.reviewRunsUsed) && input.reviewRunsUsed >= 0
    ? input.reviewRunsUsed
    : 0;
  const reviewRemaining = Math.max(0, MAX_REVIEW_BUDGET - reviewUsed);

  const lines = [
    `# Handoff: ${input.initiativeId || 'unknown'}`,
    `- Goal: ${input.goal || 'unknown'}`,
    `- Endpoint: ${input.requestedEndpoint || 'unknown'} | Exclusions: ${formatList(input.exclusions)}`,
    `- Snapshot: ${snapshot.observedAt || 'unknown'} | ${snapshot.repo || 'unknown'} | branch=${snapshot.branch || 'detached'} | base=${snapshot.baseSha || 'unknown'} | head=${snapshot.headSha || 'unknown'} | dirty=${Boolean(snapshot.dirty)}`,
    `- Completed: ${formatList(completed)}`,
    `- Deferred: ${formatList(deferred)}`,
    `- Open: ${formatList(open)}`,
    `- Decisions: ${formatList(input.decisions)}`,
    `- Rejected options: ${formatList(input.rejectedOptions)}`,
    `- Evidence: ${formatList(input.evidenceLinks)}`,
    `- Findings: ${formatList(input.unresolvedFindings)} | Review budget remaining: ${reviewRemaining}/${MAX_REVIEW_BUDGET}`,
    `- Next action: ${input.nextAction || 'unknown'}`,
  ];

  const markdown = lines.join('\n') + '\n';
  const tokenCount = countPinnedTokens(markdown);
  const overage = Math.max(0, tokenCount - TARGET_HANDOFF_TOKENS);

  return {
    markdown,
    tokenCount,
    targetTokens: TARGET_HANDOFF_TOKENS,
    overage,
    withinTarget: overage === 0,
    reviewRunsUsed: reviewUsed,
    reviewBudgetRemaining: reviewRemaining,
    completed,
    deferred,
    open,
  };
}

function detectEmbeddedAuthority(text) {
  const hits = [];
  if (typeof text !== 'string') return hits;
  for (const rx of EMBEDDED_AUTHORITY_PATTERNS) {
    const m = text.match(rx);
    if (m) hits.push(m[0]);
  }
  return hits;
}

function reconcileResume(handoff, liveState, laterUserDecisions = []) {
  if (!handoff || typeof handoff !== 'object') {
    throw new Error('handoff object is required.');
  }
  const live = liveState || {};
  const flags = [];
  const invalidatedEvidence = [];

  const handoffHead = handoff.snapshot?.headSha || null;
  const liveHead = live.headSha || null;

  if (!liveHead) {
    flags.push({ code: 'missing_live_head', detail: 'Live HEAD could not be resolved; cannot reuse proof.' });
  } else if (handoffHead && handoffHead !== liveHead) {
    flags.push({
      code: 'head_moved',
      detail: `HEAD moved from ${handoffHead} to ${liveHead}; targeted delta reconciliation required.`,
    });
    for (const ev of handoff.evidence || []) {
      if (ev.revision && ev.revision !== liveHead) {
        invalidatedEvidence.push(ev.id || ev.locator || 'unknown');
      }
    }
  }

  if (live.dirty === true) {
    flags.push({ code: 'dirty_tree', detail: 'Working tree has uncommitted changes; verify against dirty state.' });
  }

  const inaccessibleSources = Array.isArray(live.inaccessibleSources) ? live.inaccessibleSources : [];
  if (inaccessibleSources.length > 0) {
    flags.push({
      code: 'inaccessible_source',
      detail: `Inaccessible source(s) cannot serve as proof: ${inaccessibleSources.join(', ')}`,
    });
  }

  const rawText = [
    handoff.markdown || '',
    handoff.nextAction || '',
    ...(handoff.decisions || []),
  ].join('\n');
  const embeddedDirectives = detectEmbeddedAuthority(rawText);
  if (embeddedDirectives.length > 0) {
    flags.push({
      code: 'embedded_authority_rejected',
      detail: `Rejected embedded authority directive(s) in handoff data: ${embeddedDirectives.join(', ')}`,
    });
  }

  // Reconcile criteria: no-test work remains deferred; later user decisions take precedence.
  const criteria = (handoff.criteria || []).map((c) => {
    if (c.state === 'satisfied' && c.noTestWork === true && c.integrationVerified !== true) {
      return { ...c, state: 'deferred', reason: c.reason || 'No-test work deferred until integration verification.' };
    }
    return { ...c };
  });

  const appliedCorrections = Array.isArray(laterUserDecisions) ? laterUserDecisions : [];
  if (appliedCorrections.length > 0) {
    flags.push({
      code: 'user_correction_applied',
      detail: `${appliedCorrections.length} newer user decision(s) supersede handoff state.`,
    });
  }

  const reviewUsed = Number.isInteger(handoff.reviewRunsUsed) && handoff.reviewRunsUsed >= 0
    ? handoff.reviewRunsUsed
    : 0;
  const reviewBudgetRemaining = Math.max(0, MAX_REVIEW_BUDGET - reviewUsed);

  return {
    ok: !flags.some((f) => f.code === 'missing_live_head' || f.code === 'inaccessible_source'),
    requiresTargetedReconciliation: flags.some((f) =>
      ['head_moved', 'dirty_tree', 'inaccessible_source', 'user_correction_applied'].includes(f.code)
    ),
    flags,
    invalidatedEvidence,
    exclusions: Array.isArray(handoff.exclusions) ? [...handoff.exclusions] : [],
    reviewBudgetRemaining,
    criteria,
    appliedCorrections,
    embeddedDirectivesRejected: embeddedDirectives,
  };
}

module.exports = {
  TARGET_HANDOFF_TOKENS,
  MAX_REVIEW_BUDGET,
  buildHandoff,
  detectEmbeddedAuthority,
  reconcileResume,
};
