'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  HANDOFF_SCHEMA_VERSION,
  buildHandoff,
  parseHandoffMarkdown,
  reconcileResume,
} = require('../../lib/handoff');

test('F04 builds a compact versioned 4-stage handoff within 350 tokens and preserves canonical fields', () => {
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
    evidence: [{ id: 'ci-a', revision: 'a1b2c3d', locator: 'commit:a1b2c3d' }],
    evidenceLinks: ['#21'],
    unresolvedFindings: [],
    reviewRunsUsed: 1,
    nextAction: 'Verify coverage of C and D against diff',
  });

  assert.equal(h.schemaVersion, HANDOFF_SCHEMA_VERSION);
  assert.equal(h.withinTarget, true);
  assert.ok(h.tokenCount <= 350);
  assert.equal(h.overage, 0);
  assert.deepEqual(h.completed, ['A', 'B']);
  assert.equal(h.deferred.length, 2);
  assert.equal(h.deferredWork.length, 2);
  assert.equal(h.reviewBudgetRemaining, 1);

  // Never invent revision on plain evidenceLinks strings
  const untagged = h.evidence.find((e) => e.locator === '#21');
  assert.ok(untagged);
  assert.equal(untagged.revision, null);
  const tagged = h.evidence.find((e) => e.id === 'ci-a');
  assert.equal(tagged.revision, 'a1b2c3d');

  // Markdown round-trip preserves canonical state
  const parsed = parseHandoffMarkdown(h.markdown);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.handoff.schemaVersion, HANDOFF_SCHEMA_VERSION);
  assert.equal(parsed.handoff.snapshot.headSha, 'a1b2c3d');
  assert.deepEqual(parsed.handoff.exclusions, ['no-push', 'no-e2e']);
  assert.equal(parsed.handoff.deferredWork.length, 2);
  assert.equal(parsed.handoff.reviewBudgetRemaining, 1);
  assert.equal(parsed.handoff.nextAction, 'Verify coverage of C and D against diff');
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

  assert.equal(res.legacy, true);
  assert.ok(res.flags.some((f) => f.code === 'legacy_handoff_schema'));
  assert.equal(res.requiresTargetedReconciliation, true);
  assert.equal(res.verificationReuseAllowed, false);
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

test('F04 fails closed on missing, malformed, and unsupported handoffs', () => {
  assert.equal(reconcileResume(null, { headSha: 'aaa' }).status, 'missing_handoff');
  assert.equal(reconcileResume('', { headSha: 'aaa' }).status, 'missing_handoff');
  assert.equal(reconcileResume([], { headSha: 'aaa' }).status, 'malformed_handoff');
  assert.equal(reconcileResume({ schemaVersion: 2 }, { headSha: 'aaa' }).status, 'unsupported_schema_version');
  assert.equal(reconcileResume({ schemaVersion: 1, snapshot: 'bad' }, { headSha: 'aaa' }).status, 'malformed_handoff');
});

test('F04 preserves exhausted review budget when findings contain pipe characters and fails closed on missing/invalid budget', () => {
  const h = buildHandoff({
    initiativeId: 'pipe-budget',
    goal: 'Keep review budget intact',
    requestedEndpoint: 'review_only',
    snapshot: { observedAt: '2026-12-19T10:00:00Z', repo: 'org/repo', branch: 'feat/x', baseSha: '5cbcd88', headSha: 'aaa1111', dirty: false },
    unresolvedFindings: ['API | missing test'],
    reviewRunsUsed: 2,
    nextAction: 'Fix API test gap',
  });
  assert.equal(h.reviewBudgetRemaining, 0);

  const parsed = parseHandoffMarkdown(h.markdown);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.handoff.reviewBudgetRemaining, 0);
  assert.equal(parsed.handoff.reviewRunsUsed, 2);
  assert.deepEqual(parsed.handoff.unresolvedFindings, ['API | missing test']);

  // Legacy single-line Markdown with pipe in finding preserves 0/2 budget
  const legacyMd = [
    '# Handoff: legacy-pipe',
    '- Goal: Check legacy pipe',
    '- Endpoint: review_only | Exclusions: none',
    '- Snapshot: 2026-12-19T10:00:00Z | org/repo | branch=feat/x | base=5cbcd88 | head=aaa1111 | dirty=false',
    '- Completed: none',
    '- Deferred: none',
    '- Open: none',
    '- Decisions: none',
    '- Rejected options: none',
    '- Evidence: none',
    '- Findings: API | missing test | Review budget remaining: 0/2',
    '- Next action: Fix finding',
  ].join('\n');
  const legacyParsed = parseHandoffMarkdown(legacyMd);
  assert.equal(legacyParsed.ok, true);
  assert.equal(legacyParsed.handoff.reviewBudgetRemaining, 0);
  assert.equal(legacyParsed.handoff.reviewRunsUsed, 2);
  assert.deepEqual(legacyParsed.handoff.unresolvedFindings, ['API | missing test']);

  // Missing budget on canonical Markdown fails closed instead of resetting to 2
  const missingBudgetMd = h.markdown.replace(/^- Review budget remaining:.*\n/m, '');
  assert.equal(reconcileResume(missingBudgetMd, { headSha: 'aaa1111', dirty: false }).status, 'malformed_handoff');

  // Corrupt budget line fails closed
  const corruptBudgetMd = h.markdown.replace(/^- Review budget remaining:.*$/m, '- Review budget remaining: bad/2');
  assert.equal(reconcileResume(corruptBudgetMd, { headSha: 'aaa1111', dirty: false }).status, 'malformed_handoff');

  // Missing budget on legacy Markdown never restores budget (0 remaining + flagged)
  const legacyNoBudget = legacyMd.replace(/\s*\|\s*Review budget remaining:.*$/m, '');
  const legacyRes = reconcileResume(legacyNoBudget, { headSha: 'aaa1111', dirty: false });
  assert.equal(legacyRes.reviewBudgetRemaining, 0);
  assert.ok(legacyRes.flags.some((f) => f.code === 'unknown_review_budget'));
});

test('F04 blocks verification reuse when handoff or live dirty state is dirty or unknown without matching source identity', () => {
  const dirtyHandoff = buildHandoff({
    initiativeId: 'dirty-check',
    goal: 'Prevent stale dirty reuse',
    snapshot: { observedAt: '2026-12-19T10:00:00Z', repo: 'org/repo', branch: 'feat/x', baseSha: '5cbcd88', headSha: 'same_head', dirty: true },
    evidence: [{ id: 'ev1', revision: 'same_head', locator: 'test:1' }],
    nextAction: 'Re-verify',
  });
  const dirtyToClean = reconcileResume(dirtyHandoff, { headSha: 'same_head', dirty: false });
  assert.equal(dirtyToClean.status, 'reconciliation_required');
  assert.equal(dirtyToClean.verificationReuseAllowed, false);
  assert.equal(dirtyToClean.requiresTargetedReconciliation, true);
  assert.ok(dirtyToClean.flags.some((f) => f.code === 'dirty_handoff_snapshot'));
  assert.deepEqual(dirtyToClean.invalidatedEvidence, ['ev1']);

  const unknownDirty = buildHandoff({
    initiativeId: 'unknown-dirty',
    goal: 'Block unknown dirty state',
    snapshot: { observedAt: '2026-12-19T10:00:00Z', repo: 'org/repo', branch: 'feat/x', baseSha: '5cbcd88', headSha: 'same_head' },
    evidence: [{ id: 'ev1', revision: 'same_head', locator: 'test:1' }],
    nextAction: 'Re-verify',
  });
  const unknownRes = reconcileResume(unknownDirty, { headSha: 'same_head', dirty: false });
  assert.equal(unknownRes.verificationReuseAllowed, false);
  assert.equal(unknownRes.requiresTargetedReconciliation, true);
  assert.ok(unknownRes.flags.some((f) => f.code === 'unknown_handoff_dirty_state'));

  // Unknown live dirty state also blocks reuse
  const cleanHandoff = buildHandoff({
    initiativeId: 'clean-to-unknown',
    goal: 'Block unknown live dirty state',
    snapshot: { observedAt: '2026-12-19T10:00:00Z', repo: 'org/repo', branch: 'feat/x', baseSha: '5cbcd88', headSha: 'same_head', dirty: false },
    evidence: [{ id: 'ev1', revision: 'same_head', locator: 'test:1' }],
    nextAction: 'Check',
  });
  const liveUnknown = reconcileResume(cleanHandoff, { headSha: 'same_head' });
  assert.equal(liveUnknown.verificationReuseAllowed, false);
  assert.equal(liveUnknown.requiresTargetedReconciliation, true);
  assert.ok(liveUnknown.flags.some((f) => f.code === 'unknown_live_dirty_state'));

  // Independently matching sourceHash allows reuse even with dirty snapshot
  const verifiedDirty = buildHandoff({
    initiativeId: 'dirty-verified',
    goal: 'Allow matching sourceHash',
    snapshot: { observedAt: '2026-12-19T10:00:00Z', repo: 'org/repo', branch: 'feat/x', baseSha: '5cbcd88', headSha: 'same_head', dirty: true, sourceHash: 'sha256:abc' },
    evidence: [{ id: 'ev1', revision: 'same_head', locator: 'test:1' }],
    nextAction: 'Continue',
  });
  const matchedSource = reconcileResume(verifiedDirty, { headSha: 'same_head', dirty: true, sourceHash: 'sha256:abc' });
  assert.equal(matchedSource.verificationReuseAllowed, true);
  assert.equal(matchedSource.requiresTargetedReconciliation, false);
});
