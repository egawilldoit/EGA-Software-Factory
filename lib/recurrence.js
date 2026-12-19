'use strict';

// F14: Recurring failure analysis and reversible improvement proposals.
// Prefers deterministic repairs (type/test/lint/script/env) over prompt expansion.
// Never auto-applies changes, PRs, schedules, or privilege changes.

const DETERMINISTIC_LAYERS = ['test', 'lint', 'type', 'script', 'environment', 'prompt_or_skill'];

function chooseSmallestLayer(suggestedLayer) {
  if (DETERMINISTIC_LAYERS.includes(suggestedLayer)) return suggestedLayer;
  return 'test';
}

function analyzeRecurrence(records = []) {
  const list = Array.isArray(records) ? records : [];
  if (list.length === 0) {
    return {
      outcome: 'unknown',
      proposals: [],
      noChangeReasons: ['No records provided; absence of records is unknown, not absence of failures.'],
    };
  }

  // Deduplicate by runId so duplicate logs of one run never masquerade as recurrence.
  const seenRuns = new Set();
  const uniqueRecords = [];
  let duplicateRunsSkipped = 0;

  for (const r of list) {
    if (!r || typeof r !== 'object') continue;
    if (r.runId && seenRuns.has(r.runId)) {
      duplicateRunsSkipped += 1;
      continue;
    }
    if (r.runId) seenRuns.add(r.runId);
    uniqueRecords.push(r);
  }

  // Group by supported rootCause (ignoring user preference misclassifications).
  const byCause = new Map();
  const noChangeReasons = [];

  for (const r of uniqueRecords) {
    if (r.isUserPreference === true) {
      noChangeReasons.push(`Record ${r.taskId || r.runId || 'unknown'} classified as user preference; no standing rule warranted.`);
      continue;
    }
    if (!r.rootCause || r.rootCause === 'unknown') {
      noChangeReasons.push(`Record ${r.taskId || r.runId || 'unknown'} has unknown root cause.`);
      continue;
    }
    if (!byCause.has(r.rootCause)) byCause.set(r.rootCause, []);
    byCause.get(r.rootCause).push(r);
  }

  const proposals = [];

  for (const [rootCause, group] of byCause.entries()) {
    const distinctTasks = new Set(group.map((g) => g.taskId || g.runId));
    const distinctRevisions = new Set(group.map((g) => g.revision || 'unknown'));

    if (distinctTasks.size < 2) {
      noChangeReasons.push(`Root cause "${rootCause}" appeared in only ${distinctTasks.size} independent task(s); single unusual failure yields no standing rule.`);
      continue;
    }

    const preferredLayer = chooseSmallestLayer(group[0].preferredLayer || 'test');
    const contraryCases = group.flatMap((g) => Array.isArray(g.contraryCases) ? g.contraryCases : []);
    const envDriftNoted = group.some((g) => g.environmentDrift === true);

    proposals.push({
      id: `proposal-${rootCause.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`,
      rootCause,
      observedProblem: `Recurring supported failure "${rootCause}" across ${distinctTasks.size} independent tasks (${distinctRevisions.size} revision(s)).`,
      supportingEvidence: group.map((g) => ({
        runId: g.runId || null,
        taskId: g.taskId || null,
        revision: g.revision || 'unknown',
        evidence: g.evidence || null,
      })),
      alternativeExplanations: [
        envDriftNoted ? 'Environment drift observed in at least one occurrence; verify pinned runtime.' : 'Checked environment drift: none reported.',
        contraryCases.length ? `Contrary case(s) evaluated: ${contraryCases.join('; ')}` : 'Check whether a clean task with similar inputs succeeded without this repair.',
      ],
      proposedIntervention: group[0].proposedFix || `Add a minimal deterministic ${preferredLayer} check preventing "${rootCause}".`,
      affectedLayer: preferredLayer,
      ownerRole: group[0].ownerRole || 'integration-owner',
      baseline: `${distinctTasks.size} failed occurrences in selected sample`,
      expectedMeasurableImprovement: `Eliminate recurrence of "${rootCause}" on matched and held-out checks without adding prompt bloat.`,
      heldOutCounterexample: group[0].heldOutCounterexample || `Verify clean case without "${rootCause}" still passes without false positives.`,
      regressionProtection: 'Failing-before / passing-after deterministic check plus existing test suite.',
      rollbackTrigger: 'Revert immediately if false positives appear on held-out counterexamples or if recurrence persists unchanged.',
      autoApplied: false,
    });
  }

  return {
    outcome: proposals.length > 0 ? 'proposal_generated' : 'no_change',
    duplicateRunsSkipped,
    proposals,
    noChangeReasons,
  };
}

module.exports = {
  DETERMINISTIC_LAYERS,
  analyzeRecurrence,
};
