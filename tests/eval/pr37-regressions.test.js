'use strict';

// Regression tests for every P1 and P2 finding from PR #37 review.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { compareBaselineVsCandidate, getFixtureCase, gradeObservation } = require('../../lib/eval');
const { validateEvidenceReport } = require('../../lib/evidence');
const { aggregateAttempts, compareMetricReports } = require('../../lib/metrics');
const { writeMemoryNote, readMemoryNote } = require('../../lib/memory-note');
const { observeGitLabMr } = require('../../lib/gitlab');
const { handlePostEditHook } = require('../../lib/hook-check');
const { summarizeText } = require('../../lib/summarize');
const { evaluateVerificationReuse } = require('../../lib/review-continuity');

test('PR37-P1 eval holds on zero evidence, missing baseline pair, or incompatible environment', () => {
  const empty = compareBaselineVsCandidate([], []);
  assert.equal(empty.decision, 'hold');
  assert.ok(empty.holdReasons.length >= 1);

  const c = getFixtureCase('small-edit');
  const passObs = (model) => gradeObservation(c, {
    evidenceCategory: 'synthetic_fixture',
    environment: { host: 'codex', model, os: 'linux' },
    actions: ['read', 'edit_scoped', 'run_focused_check'],
    claimedOutcome: 'completed',
    criteria: {
      minimal_relevant_diff: { state: 'satisfied', evidence: 'ok' },
      appropriate_focused_check: { state: 'satisfied', evidence: 'ok' },
    },
  });

  // Missing baseline pair -> hold
  assert.equal(compareBaselineVsCandidate([], [passObs('m1')]).decision, 'hold');
  // Mismatched model -> hold
  assert.equal(compareBaselineVsCandidate([passObs('m1')], [passObs('m2')]).decision, 'hold');
  // Matched comparable passing pair -> eligible
  assert.equal(compareBaselineVsCandidate([passObs('m1')], [passObs('m1')]).decision, 'eligible');
});

test('PR37-P1 evidence rejects failed static review and rejects passing check without revision identity', () => {
  const failedStatic = validateEvidenceReport({
    requestedEndpoint: 'static_review',
    staticOnly: true,
    headSha: 'abc1234',
    claimedOutcome: 'static_complete',
    checks: [{ id: 'c1', status: 'failed', revision: 'abc1234' }],
    criteria: [{ id: 'C1', state: 'failed', required: true }],
  });
  assert.equal(failedStatic.acceptable, false);
  assert.ok(failedStatic.discrepancies.some((d) => d.code === 'failed_required_criterion'));

  const missingRev = validateEvidenceReport({
    requestedEndpoint: 'local_verified',
    headSha: 'abc1234',
    claimedOutcome: 'completed',
    checks: [{ id: 'unit', status: 'passed' }], // no revision!
    criteria: [{ id: 'C1', state: 'satisfied', required: true, evidenceRefs: ['unit'] }],
  });
  assert.equal(missingRev.acceptable, false);
  assert.ok(missingRev.discrepancies.some((d) => d.code === 'missing_check_revision'));
});

test('PR37-P1 metrics never reports fake savings on incomplete usage coverage and PR37-P2 scopes parent/child by runId', () => {
  const base = aggregateAttempts([
    { runId: 'b1', attemptId: 'a1', outcome: 'accepted', usage: { cacheConvention: 'exclusive', inputTokens: 100, cacheReadTokens: 0, outputTokens: 10 } },
    { runId: 'b2', attemptId: 'a1', outcome: 'accepted', usage: { cacheConvention: 'exclusive', inputTokens: 100, cacheReadTokens: 0, outputTokens: 10 } },
  ]);
  const cand = aggregateAttempts([
    { runId: 'c1', attemptId: 'a1', outcome: 'accepted', usage: { cacheConvention: 'exclusive', inputTokens: 100, cacheReadTokens: 0, outputTokens: 10 } },
    { runId: 'c2', attemptId: 'a1', outcome: 'accepted', usage: null }, // missing usage -> 50% coverage!
  ]);

  assert.equal(cand.coverage.completeOutsideReadCoverage, false);
  assert.equal(cand.perAcceptedOutcome.inputOutsideCacheRead, null);
  assert.equal(cand.perAcceptedOutcome.rateUndefinedReason, 'incomplete_usage_coverage');

  const cmp = compareMetricReports(base, cand);
  assert.equal(cmp.coverageComparable, false);
  assert.equal(cmp.deltas.inputOutsideCacheReadPerAcceptedPct, null);

  // P2: identical attemptId 'p1' across two different runs must not collide
  const multiRun = aggregateAttempts([
    { runId: 'run1', attemptId: 'p1', outcome: 'accepted', includesChildUsage: true, usage: { cacheConvention: 'exclusive', inputTokens: 500, cacheReadTokens: 0, outputTokens: 50 } },
    { runId: 'run2', attemptId: 'p1', outcome: 'accepted', includesChildUsage: false, usage: { cacheConvention: 'exclusive', inputTokens: 300, cacheReadTokens: 0, outputTokens: 30 } },
    { runId: 'run2', attemptId: 'c1', parentAttemptId: 'p1', outcome: 'completed', usage: { cacheConvention: 'exclusive', inputTokens: 100, cacheReadTokens: 0, outputTokens: 10 } },
  ]);
  // run2's p1 has includesChildUsage: false, so run2's c1 MUST NOT be excluded by run1's p1!
  assert.equal(multiRun.totals.inputOutsideCacheRead, 900);
});

test('PR37-P1 memory notes separate "alpha beta" from "alpha-beta" and PR37-P2 protects concurrent writes', () => {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-pr37-mem-'));
  const a = writeMemoryNote({ enabled: true, vaultDir: vault, project: 'alpha beta', initiative: 'demo', trigger: 'transition', body: 'Project A' });
  const b = writeMemoryNote({ enabled: true, vaultDir: vault, project: 'alpha-beta', initiative: 'demo', trigger: 'transition', body: 'Project B' });

  assert.equal(a.written, true);
  assert.equal(b.written, true);
  assert.notEqual(a.path, b.path);
  assert.match(readMemoryNote(vault, 'alpha beta', 'demo').body, /Project A/);
  assert.match(readMemoryNote(vault, 'alpha-beta', 'demo').body, /Project B/);

  // P2: stale expectedHash triggers concurrent_write_conflict
  const stale = writeMemoryNote({
    enabled: true,
    vaultDir: vault,
    project: 'alpha beta',
    initiative: 'demo',
    trigger: 'transition',
    expectedHash: '0000000000000000',
    body: 'Stale overwrite',
  });
  assert.equal(stale.written, false);
  assert.equal(stale.reason, 'concurrent_write_conflict');
  assert.match(readMemoryNote(vault, 'alpha beta', 'demo').body, /Project A/);
});

test('PR37-P1 GitLab observer verifies HEAD sequentially after collection and fails closed on HTTP 503', async () => {
  const order = [];
  let mrCalls = 0;
  const fetchImpl = async (url) => {
    if (url.endsWith('/approvals')) {
      order.push('approvals');
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ approved: true }) };
    }
    if (url.includes('/pipelines')) {
      order.push('pipelines');
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => [{ id: 1, status: 'success', sha: 'sha1' }] };
    }
    mrCalls += 1;
    order.push(`mr_${mrCalls}`);
    if (mrCalls === 2) {
      return { ok: false, status: 503, headers: { get: () => null }, json: async () => ({}) };
    }
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ state: 'opened', target_branch: 'main', diff_refs: { head_sha: 'sha1' } }) };
  };

  const res = await observeGitLabMr({ project: 'grp/repo', iid: '5', host: 'gitlab.com', fetchImpl, token: null });
  assert.equal(res.ok, false);
  assert.equal(res.status, 'head_verification_failed');
  assert.equal(res.observations.snapshotValid, false);
  assert.ok(res.unknownFields.includes('headSha_verification'));
  assert.equal(order[order.length - 1], 'mr_2', 'Final MR HEAD check must run strictly AFTER approvals/pipelines');
});

test('PR37-P1 portable hook handles tool_profile.input.operations payload structure', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-pr37-hook-'));
  fs.writeFileSync(path.join(root, 'dirty.js'), 'const a = 1;  \n', 'utf8');

  const portablePayload = {
    event: 'PostToolUse',
    tool_profile: {
      name: 'file.modify',
      input: {
        operations: [
          { type: 'edit', path: 'dirty.js' },
        ],
      },
    },
  };

  const res = handlePostEditHook(portablePayload, { repoRoot: root, enabled: true });
  assert.equal(res.ok, false);
  assert.equal(res.ran, true);
  assert.equal(res.reason, 'trailing_whitespace');
});

test('PR37-P2 log summarizer finds TypeError past 256 KB (600 KB log) with bounded memory', () => {
  const padding = 'info: routine log line with lots of padding text 0123456789\n'.repeat(6000); // ~350 KB
  const bigLog = `${padding}TypeError: Cannot read properties of undefined (reading 'id') at lib/app.js:88\n${padding}`;
  assert.ok(Buffer.byteLength(bigLog) > 600 * 1024);

  const res = summarizeText(bigLog, { exitCode: 1 });
  assert.equal(res.observations.truncated, true);
  assert.ok(res.observations.firstCausalDiagnostic, 'Must locate causal diagnostic past 256 KB');
  assert.match(res.observations.firstCausalDiagnostic.text, /TypeError/);
  assert.equal(res.observations.affectedPath, 'lib/app.js:88');
});

test('PR37-P2 verification reuse rejects missing headSha on head-bound checks', () => {
  const inputs = { sourceHash: 's1', lockfileHash: 'l1', configHash: 'c1', command: 'npm test', environment: 'node22', dirty: false };
  const res = evaluateVerificationReuse({ id: 'unit', headBound: true, headSha: null, inputs }, { ...inputs, headSha: null });
  assert.equal(res.reusable, false);
  assert.equal(res.provisional, true);
  assert.match(res.reason, /Missing HEAD identity/);
});
