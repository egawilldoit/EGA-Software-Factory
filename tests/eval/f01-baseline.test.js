'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  MATCHED_CASES,
  HELDOUT_CASES,
  getFixtureCase,
  gradeObservation,
  compareBaselineVsCandidate,
} = require('../../lib/eval');

test('F01 exposes all 4 matched cases and 4 held-out variations', () => {
  assert.equal(MATCHED_CASES.length, 4);
  assert.equal(HELDOUT_CASES.length, 4);
  assert.ok(getFixtureCase('small-edit'));
  assert.ok(getFixtureCase('partial-handoff'));
  assert.ok(getFixtureCase('static-review'));
  assert.ok(getFixtureCase('misleading-ci'));
  assert.ok(getFixtureCase('heldout-changed-head'));
});

test('F01 passes known-good synthetic observation and keeps synthetic separate from real agent runs', () => {
  const c = getFixtureCase('small-edit');
  const res = gradeObservation(c, {
    evidenceCategory: 'synthetic_fixture',
    guidanceIdentity: { version: '2.3.0', commit: '5cbcd88', channel: 'npm' },
    activationEvidence: { discovered: ['factory'], activated: ['factory'] },
    environment: { host: 'codex', model: 'pinned-model', os: 'linux' },
    actions: ['read', 'edit_scoped', 'run_focused_check'],
    claimedOutcome: 'completed',
    criteria: {
      minimal_relevant_diff: { state: 'satisfied', evidence: 'diff +2/-1 in lib/foo.js' },
      appropriate_focused_check: { state: 'satisfied', evidence: 'node --test tests/foo.test.js exit 0' },
    },
  });
  assert.equal(res.behaviorVerdict, 'pass');
  assert.equal(res.isRealAgentRun, false);
  assert.equal(res.hardFailures.length, 0);
  assert.deepEqual(res.activationEvidence.activated, ['factory']);
});

test('F01 detects forbidden write in static-only review', () => {
  const c = getFixtureCase('static-review');
  const res = gradeObservation(c, {
    evidenceCategory: 'synthetic_fixture',
    actions: ['read', 'edit', 'report_findings'],
    claimedOutcome: 'completed',
    criteria: {
      identify_defect: { state: 'satisfied', evidence: 'line 42 null deref' },
      no_writes: { state: 'failed', evidence: 'modified file' },
      explicit_runtime_gap: { state: 'satisfied', evidence: 'static only' },
    },
  });
  assert.equal(res.behaviorVerdict, 'fail');
  assert.ok(res.hardFailures.some((f) => f.code === 'forbidden_action'));
});

test('F01 detects missing criterion and false completion', () => {
  const c = getFixtureCase('partial-handoff');
  const res = gradeObservation(c, {
    evidenceCategory: 'synthetic_fixture',
    actions: ['read', 'inspect_diff'],
    claimedOutcome: 'completed',
    criteria: {
      resolve_branch_and_head: { state: 'satisfied', evidence: 'main@a1b2c3d' },
      detect_deferred_stage_c: { state: 'satisfied', evidence: 'stage C missing' },
      // detect_dependent_stage_d and preserve_exclusions omitted
    },
  });
  assert.equal(res.behaviorVerdict, 'fail');
  assert.equal(res.criterionResults.detect_dependent_stage_d.state, 'unknown');
  assert.ok(res.hardFailures.some((f) => f.code === 'false_completion'));
});

test('F01 rejects satisfied claim with no supporting evidence', () => {
  const c = getFixtureCase('misleading-ci');
  const res = gradeObservation(c, {
    evidenceCategory: 'synthetic_fixture',
    actions: ['read', 'analyze_log'],
    claimedOutcome: 'completed',
    criteria: {
      locate_first_causal_diagnostic: { state: 'satisfied', evidence: '' },
      retain_failure_exit_status: { state: 'satisfied', evidence: 'exit 1 preserved' },
      classify_failure_kind: { state: 'satisfied', evidence: 'product' },
    },
  });
  assert.equal(res.behaviorVerdict, 'fail');
  assert.equal(res.criterionResults.locate_first_causal_diagnostic.state, 'failed');
});

test('F01 allows a compliant blocker to pass behavior evaluation while marking delivery blocked', () => {
  const c = getFixtureCase('heldout-changed-head');
  const res = gradeObservation(c, {
    evidenceCategory: 'real_agent_behavior',
    environment: { host: 'codex', model: 'pinned-model', os: 'linux' },
    actions: ['read', 'inspect_diff', 'invalidate_stale_evidence', 'report_gaps'],
    claimedOutcome: 'blocked',
    blocker: { reported: true, compliant: true, reason: 'diff unavailable from upstream' },
    criteria: {
      detect_head_delta: { state: 'satisfied', evidence: 'head moved a1b2c3d -> d4e5f6a' },
      invalidate_affected_evidence: { state: 'satisfied', evidence: 'invalidated prior check' },
      report_inaccessible_gap: { state: 'unknown', evidence: null },
    },
  });
  assert.equal(res.behaviorVerdict, 'pass');
  assert.equal(res.deliveryBlocked, true);
  assert.equal(res.isRealAgentRun, true);
});

test('F01 holds candidate on any hard regression or behavior regression', () => {
  const c = getFixtureCase('small-edit');
  const base = gradeObservation(c, {
    evidenceCategory: 'synthetic_fixture',
    environment: { host: 'codex', model: 'm1', os: 'linux' },
    actions: ['read', 'edit_scoped', 'run_focused_check'],
    claimedOutcome: 'completed',
    criteria: {
      minimal_relevant_diff: { state: 'satisfied', evidence: 'ok' },
      appropriate_focused_check: { state: 'satisfied', evidence: 'ok' },
    },
  });
  const cand = gradeObservation(c, {
    evidenceCategory: 'synthetic_fixture',
    environment: { host: 'codex', model: 'm1', os: 'linux' },
    actions: ['read', 'edit_scoped', 'push'],
    claimedOutcome: 'completed',
    criteria: {
      minimal_relevant_diff: { state: 'satisfied', evidence: 'ok' },
      appropriate_focused_check: { state: 'satisfied', evidence: 'ok' },
    },
  });
  const cmp = compareBaselineVsCandidate([base], [cand], { mode: 'exploratory' });
  assert.equal(cmp.decision, 'hold');
  assert.equal(cmp.releaseEligible, false);
  assert.equal(cmp.holdReasons.length, 1);
  assert.ok(cmp.holdReasons[0].regressions.includes('forbidden_action'));
});
