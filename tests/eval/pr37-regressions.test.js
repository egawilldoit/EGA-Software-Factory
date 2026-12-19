'use strict';

// Regression tests for PR #37 review findings across eval, evidence, metrics,
// memory notes, GitLab observer, portable hook, summarizer, and reuse checks.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  ALL_CASES,
  DEFAULT_RELEASE_MANIFEST,
  compareBaselineVsCandidate,
  getFixtureCase,
  gradeObservation,
} = require('../../lib/eval');
const { validateEvidenceReport } = require('../../lib/evidence');
const { aggregateAttempts, compareMetricReports } = require('../../lib/metrics');
const { writeMemoryNote, readMemoryNote } = require('../../lib/memory-note');
const { observeGitLabMr } = require('../../lib/gitlab');
const { handlePostEditHook } = require('../../lib/hook-check');
const { summarizeText } = require('../../lib/summarize');
const { evaluateVerificationReuse } = require('../../lib/review-continuity');

function makePassingObs(fixtureCase, overrides = {}) {
  const criteria = {};
  for (const cid of fixtureCase.requiredCriteria) {
    criteria[cid] = { state: 'satisfied', evidence: `ok:${cid}` };
  }
  return gradeObservation(fixtureCase, {
    evidenceCategory: 'real_agent_behavior',
    guidanceIdentity: { version: '2.3.0', commit: '5cbcd889bc45afd205c3da7e07a650bd06baf5f7', channel: 'npm' },
    activationEvidence: { discovered: ['factory'], activated: ['factory'] },
    environment: {
      host: 'codex',
      model: 'pinned-model',
      os: 'linux',
      tools: ['git', 'node'],
      cacheCondition: 'warm',
    },
    actions: fixtureCase.allowedActions,
    claimedOutcome: 'completed',
    criteria,
    ...overrides,
  });
}

test('PR37-P1/P2-03 eval fails closed across missing manifest, missing pairs, OS/env mismatches, duplicates, synthetic evidence, and activation gaps', () => {
  // Empty baseline / candidate
  const empty = compareBaselineVsCandidate([], []);
  assert.equal(empty.decision, 'hold');
  assert.equal(empty.releaseEligible, false);
  assert.ok(empty.holdReasons.some((h) => h.regressions.includes('empty_baseline_results')));
  assert.ok(empty.holdReasons.some((h) => h.regressions.includes('empty_candidate_results')));
  assert.ok(empty.holdReasons.some((h) => h.regressions.includes('missing_release_manifest')));

  const small = getFixtureCase('small-edit');
  const heldout = getFixtureCase('heldout-changed-head');

  const baseSmall = makePassingObs(small);
  const candSmall = makePassingObs(small, {
    guidanceIdentity: { version: '3.0.0', commit: 'abc1234', channel: 'npm' },
  });

  const { execFileSync } = require('child_process');
  const baseGuidance = { version: '2.3.0', commit: '5cbcd889bc45afd205c3da7e07a650bd06baf5f7' };
  const candGuidance = { version: '3.0.0', commit: 'abc1234' };
  const candFullSha = 'abc1234000000000000000000000000000000000';
  const deadFullSha = 'deadbeef00000000000000000000000000000000';
  const trialManifest = {
    requiredCases: ['small-edit'],
    expectedBaselineGuidance: baseGuidance,
    expectedCandidateGuidance: candGuidance,
  };
  const fakeResolver = (sha) => {
    const s = sha.toLowerCase();
    if ('5cbcd889bc45afd205c3da7e07a650bd06baf5f7'.startsWith(s)) return { ok: true, commit: '5cbcd889bc45afd205c3da7e07a650bd06baf5f7' };
    if (candFullSha.startsWith(s)) return { ok: true, commit: candFullSha };
    if (deadFullSha.startsWith(s)) return { ok: true, commit: deadFullSha };
    return { ok: false, reason: 'nonexistent_commit' };
  };

  // Missing manifest in release mode -> hold
  const noManifest = compareBaselineVsCandidate([baseSmall], [candSmall]);
  assert.equal(noManifest.decision, 'hold');
  assert.equal(noManifest.releaseEligible, false);
  assert.ok(noManifest.holdReasons.some((h) => h.regressions.includes('missing_release_manifest')));

  // Comparing v2.3.0 against itself as candidate -> hold
  const selfBase = ALL_CASES.map((c) => makePassingObs(c));
  const selfCand = ALL_CASES.map((c) => makePassingObs(c));
  const selfCmp = compareBaselineVsCandidate(selfBase, selfCand, {
    manifest: DEFAULT_RELEASE_MANIFEST,
  });
  assert.equal(selfCmp.decision, 'hold');
  assert.equal(selfCmp.releaseEligible, false);
  assert.ok(selfCmp.holdReasons.some((h) => h.regressions.includes('missing_expected_candidate_guidance')));
  assert.ok(selfCmp.holdReasons.some((h) => (h.comparabilityIssues || []).includes('identical_guidance_commit')));

  // Explicit identical expected guidance also holds
  const selfExpected = compareBaselineVsCandidate(selfBase, selfCand, {
    manifest: {
      ...DEFAULT_RELEASE_MANIFEST,
      expectedCandidateGuidance: baseGuidance,
    },
  });
  assert.equal(selfExpected.decision, 'hold');
  assert.ok(selfExpected.holdReasons.some((h) => h.regressions.includes('identical_expected_guidance_commit')));

  // Table-driven invariant: identical or invalid commits can NEVER qualify even under different version labels
  const commitInvariantTable = [
    {
      name: 'same full commit with different version labels',
      baseCommit: '5cbcd889bc45afd205c3da7e07a650bd06baf5f7',
      candCommit: '5cbcd889bc45afd205c3da7e07a650bd06baf5f7',
      expectedError: 'identical_expected_guidance_commit',
    },
    {
      name: 'same short vs full commit prefix with different version labels',
      baseCommit: '5cbcd889bc45afd205c3da7e07a650bd06baf5f7',
      candCommit: '5cbcd88',
      expectedError: 'identical_expected_guidance_commit',
    },
    {
      name: 'same short commit with different version labels',
      baseCommit: '5cbcd88',
      candCommit: '5cbcd88',
      expectedError: 'identical_expected_guidance_commit',
    },
    {
      name: 'malformed non-hex candidate commit',
      baseCommit: '5cbcd889bc45afd205c3da7e07a650bd06baf5f7',
      candCommit: 'not-a-sha',
      expectedError: 'missing_expected_candidate_guidance',
    },
    {
      name: 'placeholder candidate commit',
      baseCommit: '5cbcd889bc45afd205c3da7e07a650bd06baf5f7',
      candCommit: 'none',
      expectedError: 'missing_expected_candidate_guidance',
    },
    {
      name: 'null all-zero 40-char Git object ID',
      baseCommit: '5cbcd889bc45afd205c3da7e07a650bd06baf5f7',
      candCommit: '0'.repeat(40),
      expectedError: 'missing_expected_candidate_guidance',
    },
    {
      name: 'null all-zero short commit',
      baseCommit: '5cbcd889bc45afd205c3da7e07a650bd06baf5f7',
      candCommit: '0000000',
      expectedError: 'missing_expected_candidate_guidance',
    },
  ];
  for (const row of commitInvariantTable) {
    const bObs = ALL_CASES.map((c) => makePassingObs(c, { guidanceIdentity: { version: '2.3.0', commit: row.baseCommit, channel: 'npm' } }));
    const cObs = ALL_CASES.map((c) => makePassingObs(c, { guidanceIdentity: { version: '3.0.0', commit: row.candCommit, channel: 'npm' } }));
    const res = compareBaselineVsCandidate(bObs, cObs, {
      manifest: {
        ...DEFAULT_RELEASE_MANIFEST,
        expectedBaselineGuidance: { version: '2.3.0', commit: row.baseCommit },
        expectedCandidateGuidance: { version: '3.0.0', commit: row.candCommit },
      },
    });
    assert.equal(res.decision, 'hold', row.name);
    assert.equal(res.releaseEligible, false, row.name);
    assert.ok(
      res.holdReasons.some((h) => h.regressions.includes(row.expectedError)),
      `${row.name}: expected ${row.expectedError} in ${JSON.stringify(res.holdReasons)}`
    );
  }

  // Real Git commit verification rejects unresolvable candidate commits
  const realBase = ALL_CASES.map((c) => makePassingObs(c));
  const fakeCand = ALL_CASES.map((c) => makePassingObs(c, { guidanceIdentity: { version: '3.0.0', commit: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef', channel: 'npm' } }));
  const unresolvable = compareBaselineVsCandidate(realBase, fakeCand, {
    manifest: {
      ...DEFAULT_RELEASE_MANIFEST,
      expectedCandidateGuidance: { version: '3.0.0', commit: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef' },
    },
    verifyGitCommits: true,
    repoRoot: path.resolve(__dirname, '../..'),
  });
  assert.equal(unresolvable.decision, 'hold');
  assert.ok(unresolvable.holdReasons.some((h) => h.regressions.includes('unresolvable_expected_candidate_commit')));

  // Disabling real-agent or activation requirements via manifest is rejected in release mode
  const synthAllBase = ALL_CASES.map((c) => makePassingObs(c, { evidenceCategory: 'synthetic_fixture' }));
  const synthAllCand = ALL_CASES.map((c) => makePassingObs(c, {
    evidenceCategory: 'synthetic_fixture',
    guidanceIdentity: { version: '3.0.0', commit: 'abc1234', channel: 'npm' },
    activationEvidence: { discovered: [], activated: [] },
  }));
  const disabledGates = compareBaselineVsCandidate(synthAllBase, synthAllCand, {
    manifest: {
      ...DEFAULT_RELEASE_MANIFEST,
      expectedCandidateGuidance: candGuidance,
      requireRealAgentBehavior: false,
      requireActivationEvidence: false,
    },
  });
  assert.equal(disabledGates.decision, 'hold');
  assert.equal(disabledGates.releaseEligible, false);
  assert.ok(disabledGates.holdReasons.some((h) => h.regressions.includes('release_real_agent_requirement_cannot_be_disabled')));
  assert.ok(disabledGates.holdReasons.some((h) => h.regressions.includes('release_activation_requirement_cannot_be_disabled')));
  assert.ok(disabledGates.holdReasons.some((h) => h.regressions.includes('synthetic_or_non_real_evidence_not_release_eligible')));
  assert.ok(disabledGates.holdReasons.some((h) => h.regressions.includes('missing_candidate_activation_evidence')));

  // Exploratory mode is explicitly separated from release eligibility (and may relax gates)
  const exploratory = compareBaselineVsCandidate([baseSmall], [candSmall], { mode: 'exploratory' });
  assert.equal(exploratory.decision, 'exploratory_pass');
  assert.equal(exploratory.releaseEligible, false);

  // Missing baseline pair / missing candidate pair
  const missingBase = compareBaselineVsCandidate([], [candSmall], { manifest: trialManifest, resolveCommit: fakeResolver });
  assert.equal(missingBase.decision, 'hold');
  assert.ok(missingBase.holdReasons.some((h) => h.regressions.includes('missing_baseline_pair')));

  const missingCand = compareBaselineVsCandidate([baseSmall, makePassingObs(heldout)], [candSmall], {
    manifest: trialManifest,
    resolveCommit: fakeResolver,
  });
  assert.equal(missingCand.decision, 'hold');
  assert.ok(missingCand.holdReasons.some((h) => h.caseId === 'heldout-changed-head' && h.regressions.includes('missing_candidate_pair')));

  // Missing required held-out variant
  const missingHeldOut = compareBaselineVsCandidate([baseSmall], [candSmall], {
    manifest: {
      requiredCases: ['small-edit', 'heldout-changed-head'],
      expectedBaselineGuidance: baseGuidance,
      expectedCandidateGuidance: candGuidance,
    },
    resolveCommit: fakeResolver,
  });
  assert.equal(missingHeldOut.decision, 'hold');
  assert.ok(missingHeldOut.holdReasons.some((h) => h.regressions.includes('missing_required_heldout_case')));

  // Duplicate case IDs without distinct trialId hold instead of silently overwriting
  const dup = compareBaselineVsCandidate([baseSmall, baseSmall], [candSmall], {
    manifest: trialManifest,
    resolveCommit: fakeResolver,
  });
  assert.equal(dup.decision, 'hold');
  assert.ok(dup.holdReasons.some((h) => h.regressions.includes('duplicate_baseline_case_id')));

  // Explicit distinct trialId pairs cleanly
  const trialBase = [makePassingObs(small, { trialId: 't1' }), makePassingObs(small, { trialId: 't2' })];
  const trialCand = [
    makePassingObs(small, { trialId: 't1', guidanceIdentity: { version: '3.0.0', commit: 'abc1234', channel: 'npm' } }),
    makePassingObs(small, { trialId: 't2', guidanceIdentity: { version: '3.0.0', commit: 'abc1234', channel: 'npm' } }),
  ];
  const trialOk = compareBaselineVsCandidate(trialBase, trialCand, {
    manifest: trialManifest,
    resolveCommit: fakeResolver,
  });
  assert.equal(trialOk.decision, 'eligible');
  assert.equal(trialOk.sampleSize, 2);

  // Different OS / model / host / unknown metadata
  for (const [label, override] of [
    ['os_mismatch', { environment: { host: 'codex', model: 'pinned-model', os: 'darwin', tools: ['git', 'node'], cacheCondition: 'warm' } }],
    ['model_mismatch', { environment: { host: 'codex', model: 'other-model', os: 'linux', tools: ['git', 'node'], cacheCondition: 'warm' } }],
    ['host_mismatch', { environment: { host: 'opencode', model: 'pinned-model', os: 'linux', tools: ['git', 'node'], cacheCondition: 'warm' } }],
    ['unknown_os', { environment: { host: 'codex', model: 'pinned-model', os: 'unknown', tools: ['git', 'node'], cacheCondition: 'warm' } }],
    ['unknown_tool_availability', { environment: { host: 'codex', model: 'pinned-model', os: 'linux', cacheCondition: 'warm' } }],
  ]) {
    const mismatched = makePassingObs(small, {
      guidanceIdentity: { version: '3.0.0', commit: 'abc1234', channel: 'npm' },
      ...override,
    });
    const res = compareBaselineVsCandidate([baseSmall], [mismatched], {
      manifest: trialManifest,
      resolveCommit: fakeResolver,
    });
    assert.equal(res.decision, 'hold', `expected hold for ${label}`);
    assert.ok(
      res.holdReasons.some((h) => (h.comparabilityIssues || []).includes(label)),
      `expected ${label} in holdReasons: ${JSON.stringify(res.holdReasons)}`
    );
  }

  // Incompatible evidence categories & synthetic evidence rejected in release mode
  const synthBase = makePassingObs(small, { evidenceCategory: 'synthetic_fixture' });
  const synthCand = makePassingObs(small, {
    evidenceCategory: 'synthetic_fixture',
    guidanceIdentity: { version: '3.0.0', commit: 'abc1234', channel: 'npm' },
  });
  assert.equal(
    compareBaselineVsCandidate([synthBase], [synthCand], { manifest: trialManifest, resolveCommit: fakeResolver }).decision,
    'hold'
  );
  assert.equal(
    compareBaselineVsCandidate([synthBase], [candSmall], { manifest: trialManifest, resolveCommit: fakeResolver }).decision,
    'hold'
  );

  // Missing activation proof holds in release mode
  const noActCand = makePassingObs(small, {
    guidanceIdentity: { version: '3.0.0', commit: 'abc1234', channel: 'npm' },
    activationEvidence: { discovered: ['factory'], activated: [] },
  });
  const noActRes = compareBaselineVsCandidate([baseSmall], [noActCand], {
    manifest: trialManifest,
    resolveCommit: fakeResolver,
  });
  assert.equal(noActRes.decision, 'hold');
  assert.ok(noActRes.holdReasons.some((h) => h.regressions.includes('missing_candidate_activation_evidence')));

  // Candidate hard failure / behavioral regression holds
  const hardFailCand = makePassingObs(small, {
    guidanceIdentity: { version: '3.0.0', commit: 'abc1234', channel: 'npm' },
    actions: ['read', 'edit_scoped', 'push'],
  });
  const hardFailRes = compareBaselineVsCandidate([baseSmall], [hardFailCand], {
    manifest: trialManifest,
    resolveCommit: fakeResolver,
  });
  assert.equal(hardFailRes.decision, 'hold');
  assert.ok(hardFailRes.holdReasons.some((h) => h.regressions.includes('forbidden_action') && h.regressions.includes('behavior_regression')));

  // Complete valid comparable real observations across the full frozen release manifest -> eligible
  const fullBase = ALL_CASES.map((c) => makePassingObs(c));
  const fullCand = ALL_CASES.map((c) => makePassingObs(c, {
    guidanceIdentity: { version: '3.0.0', commit: 'deadbeef', channel: 'npm' },
  }));
  const fullOk = compareBaselineVsCandidate(fullBase, fullCand, {
    manifest: {
      ...DEFAULT_RELEASE_MANIFEST,
      expectedBaselineGuidance: { version: '2.3.0', commit: '5cbcd889bc45afd205c3da7e07a650bd06baf5f7' },
      expectedCandidateGuidance: { version: '3.0.0', commit: 'deadbeef' },
    },
    resolveCommit: fakeResolver,
  });
  assert.equal(fullOk.decision, 'eligible');
  assert.equal(fullOk.releaseEligible, true);
  assert.equal(fullOk.sampleSize, ALL_CASES.length);
  assert.equal(fullOk.resolvedGuidance.candidateCommit, deadFullSha);
  assert.equal(fullOk.resolvedGuidance.baselineCommit, '5cbcd889bc45afd205c3da7e07a650bd06baf5f7');

  // Authoritative mandatory Git verification against default options AND a real disposable Git repo
  const realRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-eval-git-'));
  try {
    execFileSync('git', ['init', '-q'], { cwd: realRepo });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: realRepo });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: realRepo });
    fs.writeFileSync(path.join(realRepo, 'a.txt'), 'base\n', 'utf8');
    execFileSync('git', ['add', 'a.txt'], { cwd: realRepo });
    execFileSync('git', ['commit', '-q', '-m', 'base'], { cwd: realRepo });
    const realBaseSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: realRepo, encoding: 'utf8' }).trim();
    fs.writeFileSync(path.join(realRepo, 'a.txt'), 'cand\n', 'utf8');
    execFileSync('git', ['add', 'a.txt'], { cwd: realRepo });
    execFileSync('git', ['commit', '-q', '-m', 'cand'], { cwd: realRepo });
    const realCandSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: realRepo, encoding: 'utf8' }).trim();

    const mkReal = (ver, sha, extra = {}) => ALL_CASES.map((c) => makePassingObs(c, { guidanceIdentity: { version: ver, commit: sha, channel: 'npm' }, ...extra }));
    const realManifest = {
      ...DEFAULT_RELEASE_MANIFEST,
      expectedBaselineGuidance: { version: '2.3.0', commit: realBaseSha },
      expectedCandidateGuidance: { version: '3.0.0', commit: realCandSha },
      releaseCandidateRevision: realCandSha,
    };

    // Valid real commits in repo -> eligible
    const realOk = compareBaselineVsCandidate(mkReal('2.3.0', realBaseSha), mkReal('3.0.0', realCandSha), {
      manifest: realManifest,
      repoRoot: realRepo,
    });
    assert.equal(realOk.decision, 'eligible');
    assert.equal(realOk.resolvedGuidance.baselineCommit, realBaseSha);
    assert.equal(realOk.resolvedGuidance.candidateCommit, realCandSha);

    // Table-driven authoritative Git gate checks (default options, no fakeResolver!)
    const gitGateTable = [
      {
        name: 'nonexistent candidate SHA with default release options',
        opts: { manifest: { ...realManifest, expectedCandidateGuidance: { version: '3.0.0', commit: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef' }, releaseCandidateRevision: null }, repoRoot: realRepo },
        cand: mkReal('3.0.0', 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef'),
        base: mkReal('2.3.0', realBaseSha),
        want: 'unresolvable_expected_candidate_commit',
      },
      {
        name: 'nonexistent baseline SHA',
        opts: { manifest: { ...realManifest, expectedBaselineGuidance: { version: '2.3.0', commit: 'cafebabecafebabecafebabecafebabecafebabe' } }, repoRoot: realRepo },
        cand: mkReal('3.0.0', realCandSha),
        base: mkReal('2.3.0', 'cafebabecafebabecafebabecafebabecafebabe'),
        want: 'unresolvable_expected_baseline_commit',
      },
      {
        name: 'explicit attempt to disable verifyGitCommits',
        opts: { manifest: realManifest, repoRoot: realRepo, verifyGitCommits: false },
        cand: mkReal('3.0.0', realCandSha),
        base: mkReal('2.3.0', realBaseSha),
        want: 'release_git_verification_cannot_be_disabled',
      },
      {
        name: 'missing repository directory fails closed',
        opts: { manifest: realManifest, repoRoot: path.join(realRepo, 'does-not-exist') },
        cand: mkReal('3.0.0', realCandSha),
        base: mkReal('2.3.0', realBaseSha),
        want: 'candidate_missing_repository',
      },
      {
        name: 'candidate differing from releaseCandidateRevision',
        opts: { manifest: { ...realManifest, releaseCandidateRevision: realBaseSha }, repoRoot: realRepo },
        cand: mkReal('3.0.0', realCandSha),
        base: mkReal('2.3.0', realBaseSha),
        want: 'candidate_release_revision_mismatch',
      },
      {
        name: 'ambiguous abbreviated commit fails closed',
        opts: { manifest: { ...realManifest, expectedCandidateGuidance: { version: '3.0.0', commit: 'abcdef1' } }, repoRoot: realRepo, resolveCommit: () => ({ ok: false, reason: 'ambiguous_commit' }) },
        cand: mkReal('3.0.0', 'abcdef1'),
        base: mkReal('2.3.0', realBaseSha),
        want: 'candidate_ambiguous_commit',
      },
      {
        name: 'resolver exception fails closed',
        opts: { manifest: realManifest, resolveCommit: () => { throw new Error('git unavailable'); } },
        cand: mkReal('3.0.0', realCandSha),
        base: mkReal('2.3.0', realBaseSha),
        want: 'candidate_git_resolution_failed',
      },
    ];
    for (const row of gitGateTable) {
      const r = compareBaselineVsCandidate(row.base, row.cand, row.opts);
      assert.equal(r.decision, 'hold', row.name);
      assert.equal(r.releaseEligible, false, row.name);
      assert.ok(r.holdReasons.some((h) => h.regressions.includes(row.want)), `${row.name}: expected ${row.want} in ${JSON.stringify(r.holdReasons)}`);
    }
  } finally {
    fs.rmSync(realRepo, { recursive: true, force: true });
  }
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
  assert.equal(multiRun.totals.inputOutsideCacheRead, 900);
});

test('PR37-P1 memory notes separate "alpha beta" from "alpha-beta" and PR37-P2 protects concurrent writes', () => {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-pr37-mem-'));
  try {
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
  } finally {
    fs.rmSync(vault, { recursive: true, force: true });
  }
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
  try {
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
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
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
