'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createReviewState,
  canRunReviewer,
  recordReviewRun,
  reopenFinding,
  hasOpenMaterialDefect,
  evaluateVerificationReuse,
  summarizeReuseBatch,
} = require('../../lib/review-continuity');

test('F09 caps reviewer runs at 2 across resumes, labels same-agent, and preserves open/reopened defects', () => {
  let st = createReviewState();
  const r1 = recordReviewRun(st, {
    isSameAgent: true,
    findings: [{ id: 'F1', severity: 'high', evidence: 'null deref', disposition: 'open' }],
  });
  assert.equal(r1.ok, true);
  assert.equal(r1.state.findings[0].reviewerType, 'same-agent');
  st = r1.state;

  const r2 = recordReviewRun(st, {
    isSameAgent: false,
    findings: [{ id: 'F1', severity: 'high', evidence: 'fixed', disposition: 'resolved' }],
  });
  assert.equal(r2.ok, true);
  st = r2.state;
  assert.equal(hasOpenMaterialDefect(st), false);

  // 3rd review request blocked even after resume/model change
  assert.equal(canRunReviewer(st).allowed, false);
  const r3 = recordReviewRun(st, { isSameAgent: false, findings: [] });
  assert.equal(r3.ok, false);

  // Contrary evidence reopens finding; exhausted budget cannot clear defect
  st = reopenFinding(st, 'F1', 'reproduced in integration test');
  assert.equal(hasOpenMaterialDefect(st), true);
});

test('F09 reuses verification only on identical inputs and invalidates on lockfile-only change or stale HEAD', () => {
  const baseInputs = {
    headSha: 'h1',
    dirty: false,
    sourceHash: 's1',
    lockfileHash: 'l1',
    configHash: 'c1',
    command: 'npm test',
    environment: 'node22-linux',
  };
  const prior = { id: 'unit', headSha: 'h1', headBound: true, inputs: { ...baseInputs } };

  // Identical inputs -> reusable
  const same = evaluateVerificationReuse(prior, { ...baseInputs });
  assert.equal(same.reusable, true);

  // Lockfile-only change -> invalidated
  const lockChanged = evaluateVerificationReuse(prior, { ...baseInputs, lockfileHash: 'l2' });
  assert.equal(lockChanged.reusable, false);
  assert.match(lockChanged.reason, /lockfileHash/);

  // Stale HEAD -> invalidated for head-bound check
  const staleHead = evaluateVerificationReuse(prior, { ...baseInputs, headSha: 'h2' });
  assert.equal(staleHead.reusable, false);
  assert.match(staleHead.reason, /Stale HEAD/);

  // Narrow independent check with unchanged inputs -> reusable with rationale
  const narrow = evaluateVerificationReuse(
    { id: 'lint-docs', headSha: 'h1', headBound: false, inputs: { ...baseInputs } },
    { ...baseInputs, headSha: 'h2' }
  );
  assert.equal(narrow.reusable, true);
  assert.match(narrow.reason, /Narrow independent check reused/);

  const batch = summarizeReuseBatch([
    { priorCheck: prior, currentInputs: { ...baseInputs } },
    { priorCheck: prior, currentInputs: { ...baseInputs, lockfileHash: 'l2' } },
  ]);
  assert.equal(batch.avoidedReruns, 1);
  assert.equal(batch.necessaryChecks, 1);
});
