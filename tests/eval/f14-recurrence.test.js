'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { analyzeRecurrence } = require('../../lib/recurrence');

test('F14 yields no_change for duplicates of one run, unrelated failures, and misclassified user preferences', () => {
  const res = analyzeRecurrence([
    { runId: 'r1', taskId: 't1', revision: 'c1', rootCause: 'missing_dep', evidence: 'e1' },
    { runId: 'r1', taskId: 't1', revision: 'c1', rootCause: 'missing_dep', evidence: 'e1-dup' }, // duplicate run
    { runId: 'r2', taskId: 't2', revision: 'c2', rootCause: 'unrelated_timeout', evidence: 'e2' },
    { runId: 'r3', taskId: 't3', revision: 'c3', rootCause: 'style_choice', isUserPreference: true },
  ]);
  assert.equal(res.outcome, 'no_change');
  assert.equal(res.duplicateRunsSkipped, 1);
  assert.equal(res.proposals.length, 0);
  assert.ok(res.noChangeReasons.length >= 3);
});

test('F14 produces a complete reversible deterministic proposal for a repeated supported root cause', () => {
  const res = analyzeRecurrence([
    {
      runId: 'r1',
      taskId: 't1',
      revision: 'revA',
      rootCause: 'missing_dependency_in_plan',
      preferredLayer: 'test',
      proposedFix: 'Validate DAG dependencies before dispatch in lib/initiative.js',
      evidence: 'F08 dispatch attempted child before parent',
      heldOutCounterexample: 'Valid diamond DAG dispatches without false positives',
    },
    {
      runId: 'r2',
      taskId: 't2',
      revision: 'revB',
      rootCause: 'missing_dependency_in_plan',
      preferredLayer: 'test',
      evidence: 'Second independent task hit undeclared dependency',
    },
  ]);

  assert.equal(res.outcome, 'proposal_generated');
  assert.equal(res.proposals.length, 1);
  const p = res.proposals[0];
  assert.equal(p.affectedLayer, 'test');
  assert.equal(p.autoApplied, false);
  assert.ok(p.observedProblem);
  assert.equal(p.supportingEvidence.length, 2);
  assert.ok(p.alternativeExplanations.length >= 2);
  assert.ok(p.proposedIntervention);
  assert.ok(p.expectedMeasurableImprovement);
  assert.ok(p.heldOutCounterexample);
  assert.ok(p.regressionProtection);
  assert.ok(p.rollbackTrigger);
});
