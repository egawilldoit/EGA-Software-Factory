'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { validateEvidenceReport, normalizeLegacySummary } = require('../../lib/evidence');

test('F03 accepts valid completion with current-head passing evidence', () => {
  const res = validateEvidenceReport({
    requestedEndpoint: 'local_verified',
    headSha: 'abc1234',
    claimedOutcome: 'completed',
    checks: [
      { id: 'unit', status: 'passed', revision: 'abc1234', kind: 'test' },
    ],
    criteria: [
      { id: 'C1', state: 'satisfied', required: true, evidenceRefs: ['unit'] },
      { id: 'C2', state: 'inapplicable', required: true, reason: 'No UI changes in scope' },
    ],
  });
  assert.equal(res.ok, true);
  assert.equal(res.acceptable, true);
  assert.equal(res.discrepancies.length, 0);
});

test('F03 rejects satisfied claim backed by empty checks, skipped test, or previous head', () => {
  const res = validateEvidenceReport({
    requestedEndpoint: 'local_verified',
    headSha: 'head_new',
    claimedOutcome: 'completed',
    checks: [
      { id: 'chk_skip', status: 'skipped', revision: 'head_new' },
      { id: 'chk_old', status: 'passed', revision: 'head_old' },
    ],
    criteria: [
      { id: 'C_empty', state: 'satisfied', evidenceRefs: [] },
      { id: 'C_skip', state: 'satisfied', evidenceRefs: ['chk_skip'] },
      { id: 'C_stale', state: 'satisfied', evidenceRefs: ['chk_old'] },
    ],
  });
  assert.equal(res.ok, false);
  assert.equal(res.acceptable, false);
  assert.ok(res.discrepancies.some((d) => d.criterionId === 'C_empty' && d.code === 'empty_evidence'));
  assert.ok(res.discrepancies.some((d) => d.criterionId === 'C_skip' && d.code === 'skipped_test_claimed_pass'));
  assert.ok(res.discrepancies.some((d) => d.criterionId === 'C_stale' && d.code === 'stale_revision_evidence'));
});

test('F03 rejects unsupported approval and merge-only deployment proof with exact criterion IDs', () => {
  const res = validateEvidenceReport({
    requestedEndpoint: 'deployed',
    headSha: 'abc1234',
    claimedOutcome: 'completed',
    checks: [
      { id: 'chk_comment', status: 'passed', revision: 'abc1234', kind: 'pr_comment' },
      { id: 'chk_merge', status: 'passed', revision: 'abc1234', kind: 'merge_only' },
    ],
    criteria: [
      { id: 'C_approve', kind: 'approval', state: 'satisfied', evidenceRefs: ['chk_comment'] },
      { id: 'C_deploy', kind: 'deployment', state: 'satisfied', evidenceRefs: ['chk_merge'] },
    ],
    delivery: { approved: true, approvalEvidence: '', deployed: true, evidenceKind: 'merge_only' },
  });
  assert.equal(res.ok, false);
  assert.ok(res.discrepancies.some((d) => d.criterionId === 'C_approve' && d.code === 'unsupported_approval'));
  assert.ok(res.discrepancies.some((d) => d.criterionId === 'C_deploy' && d.code === 'merge_only_deployment_proof'));
  assert.ok(res.discrepancies.some((d) => d.criterionId === 'delivery.deployed' && d.code === 'merge_only_deployment_proof'));
});

test('F03 allows static-only task to finish with explicit runtime gap while blocking missing required observations', () => {
  const staticRes = validateEvidenceReport({
    requestedEndpoint: 'static_review',
    staticOnly: true,
    headSha: 'abc1234',
    claimedOutcome: 'completed',
    checks: [{ id: 'diff_review', status: 'passed', revision: 'abc1234' }],
    criteria: [
      { id: 'C_static', state: 'satisfied', evidenceRefs: ['diff_review'] },
      { id: 'C_runtime', kind: 'runtime', state: 'unknown', required: true, explicitRuntimeGap: true },
    ],
  });
  assert.equal(staticRes.ok, true);
  assert.equal(staticRes.acceptable, true);

  const normalRes = validateEvidenceReport({
    requestedEndpoint: 'local_verified',
    headSha: 'abc1234',
    claimedOutcome: 'completed',
    checks: [],
    criteria: [
      { id: 'C_missing', state: 'unknown', required: true },
    ],
  });
  assert.equal(normalRes.ok, false);
  assert.ok(normalRes.discrepancies.some((d) => d.criterionId === 'C_missing' && d.code === 'missing_required_observation'));
});

test('F03 preserves schema 1 and schema 2 legacy summary readability', () => {
  const s1 = normalizeLegacySummary({ schema_version: 1, project: 'p1', task: 't1', outcome: 'done' });
  const s2 = normalizeLegacySummary({ schema_version: 2, project: 'p2', task: 't2', final_revision: 'abc', outcome: 'done', checks: [] });
  const bad = normalizeLegacySummary({ schema_version: 99 });
  assert.equal(s1.readable, true);
  assert.equal(s1.schemaVersion, 1);
  assert.equal(s2.readable, true);
  assert.equal(s2.schemaVersion, 2);
  assert.equal(bad.readable, false);
});
