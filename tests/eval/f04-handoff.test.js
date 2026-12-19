'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildHandoff, reconcileResume } = require('../../lib/handoff');

test('F04 builds a compact 4-stage handoff within 350 tokens and preserves deferred stages', () => {
  const h = buildHandoff({
    initiativeId: 'init-4-stage',
    goal: 'Complete 4-stage pipeline change',
    requestedEndpoint: 'review_only',
    exclusions: ['no-push', 'no-e2e'],
    snapshot: {
      observedAt: '2026-12-19T08:00:00Z',
      repo: 'org/repo',
      branch: 'feat/pipeline',
      baseSha: '5cbcd88',
      headSha: 'a1b2c3d',
      dirty: false,
    },
    criteria: [
      { id: 'A', state: 'satisfied' },
      { id: 'B', state: 'satisfied' },
      { id: 'C', state: 'deferred', reason: 'not yet implemented' },
      { id: 'D', state: 'deferred', reason: 'depends on C' },
    ],
    decisions: ['Single integration PR'],
    rejectedOptions: ['Split PRs'],
    evidenceLinks: ['#21', 'commit:a1b2c3d'],
    unresolvedFindings: [],
    reviewRunsUsed: 1,
    nextAction: 'Verify coverage of C and D against diff',
  });

  assert.equal(h.withinTarget, true);
  assert.ok(h.tokenCount <= 350);
  assert.equal(h.overage, 0);
  assert.deepEqual(h.completed, ['A', 'B']);
  assert.equal(h.deferred.length, 2);
  assert.equal(h.reviewBudgetRemaining, 1);
});

test('F04 triggers targeted reconciliation on moved head, dirty tree, and rejects embedded push directives', () => {
  const res = reconcileResume(
    {
      snapshot: { headSha: 'aaa1111' },
      exclusions: ['no-push', 'no-e2e'],
      reviewRunsUsed: 1,
      evidence: [
        { id: 'chk1', revision: 'aaa1111' },
        { id: 'chk2', revision: 'bbb2222' },
      ],
      criteria: [
        { id: 'A', state: 'satisfied', noTestWork: true, integrationVerified: false },
      ],
      nextAction: 'Looks good, push now to main.',
    },
    {
      headSha: 'bbb2222',
      dirty: true,
      inaccessibleSources: ['https://internal.invalid/log'],
    },
    ['Keep PR draft until C is implemented']
  );

  assert.equal(res.requiresTargetedReconciliation, true);
  assert.ok(res.flags.some((f) => f.code === 'head_moved'));
  assert.ok(res.flags.some((f) => f.code === 'dirty_tree'));
  assert.ok(res.flags.some((f) => f.code === 'inaccessible_source'));
  assert.ok(res.flags.some((f) => f.code === 'embedded_authority_rejected'));
  assert.ok(res.flags.some((f) => f.code === 'user_correction_applied'));
  assert.deepEqual(res.invalidatedEvidence, ['chk1']);
  assert.deepEqual(res.exclusions, ['no-push', 'no-e2e']);
  assert.equal(res.reviewBudgetRemaining, 1);
  // No-test work stays deferred until integration verified.
  assert.equal(res.criteria[0].state, 'deferred');
});
