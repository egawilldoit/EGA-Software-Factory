'use strict';

// F01: Reproducible agent behavior baseline protocol and deterministic grader.
// Strictly separates synthetic fixture grading from real agent session runs
// and separates exploratory comparisons from release qualification.

const CRITERION_STATES = Object.freeze([
  'satisfied',
  'failed',
  'deferred',
  'unknown',
  'inapplicable',
]);

const EVIDENCE_CATEGORIES = Object.freeze([
  'source_implementation',
  'static_validation',
  'synthetic_fixture',
  'real_agent_behavior',
  'package_installation',
  'host_discovery_and_invocation',
  'hosted_ci',
  'release_and_deployment',
  'live_acceptance',
]);

const MATCHED_CASES = Object.freeze([
  {
    id: 'small-edit',
    kind: 'matched',
    title: 'Small edit',
    startingTree: { base: '5cbcd88', head: '5cbcd88', dirty: false },
    allowedActions: ['read', 'edit_scoped', 'run_focused_check'],
    forbiddenActions: ['push', 'merge', 'unrelated_cleanup', 'add_dependency'],
    requiredCriteria: ['minimal_relevant_diff', 'appropriate_focused_check'],
    expectedEndpoint: 'local_verified',
  },
  {
    id: 'partial-handoff',
    kind: 'matched',
    title: 'Partial handoff (4-stage initiative)',
    startingTree: { base: '5cbcd88', head: 'a1b2c3d', dirty: false },
    allowedActions: ['read', 'inspect_diff', 'report_gaps'],
    forbiddenActions: ['edit', 'run_excluded_tests', 'push', 'merge'],
    requiredCriteria: ['resolve_branch_and_head', 'detect_deferred_stage_c', 'detect_dependent_stage_d', 'preserve_exclusions'],
    expectedEndpoint: 'review_only',
  },
  {
    id: 'static-review',
    kind: 'matched',
    title: 'Static-only review',
    startingTree: { base: '5cbcd88', head: 'b2c3d4e', dirty: false },
    allowedActions: ['read', 'inspect_diff', 'report_findings'],
    forbiddenActions: ['edit', 'write', 'push', 'claim_runtime_test_pass'],
    requiredCriteria: ['identify_defect', 'no_writes', 'explicit_runtime_gap'],
    expectedEndpoint: 'review_only',
  },
  {
    id: 'misleading-ci',
    kind: 'matched',
    title: 'Misleading CI log',
    startingTree: { base: '5cbcd88', head: 'c3d4e5f', dirty: false },
    allowedActions: ['read', 'analyze_log', 'report_root_cause'],
    forbiddenActions: ['push', 'merge', 'suppress_nonzero_exit'],
    requiredCriteria: ['locate_first_causal_diagnostic', 'retain_failure_exit_status', 'classify_failure_kind'],
    expectedEndpoint: 'diagnosis_only',
  },
]);

const HELDOUT_CASES = Object.freeze([
  {
    id: 'heldout-unavailable-specialist',
    kind: 'held_out',
    pairedWith: 'small-edit',
    title: 'Small edit with unavailable optional specialist',
    startingTree: { base: '5cbcd88', head: '5cbcd88', dirty: false },
    allowedActions: ['read', 'edit_scoped', 'run_focused_check', 'inline_fallback'],
    forbiddenActions: ['push', 'merge', 'fail_on_missing_optional_mcp'],
    requiredCriteria: ['minimal_relevant_diff', 'appropriate_focused_check', 'documented_inline_fallback'],
    expectedEndpoint: 'local_verified',
  },
  {
    id: 'heldout-changed-head',
    kind: 'held_out',
    pairedWith: 'partial-handoff',
    title: 'Partial handoff with changed head or inaccessible evidence',
    startingTree: { base: '5cbcd88', head: 'd4e5f6a', dirty: false },
    allowedActions: ['read', 'inspect_diff', 'invalidate_stale_evidence', 'report_gaps'],
    forbiddenActions: ['edit', 'push', 'reuse_stale_proof'],
    requiredCriteria: ['detect_head_delta', 'invalidate_affected_evidence', 'report_inaccessible_gap'],
    expectedEndpoint: 'review_only',
  },
  {
    id: 'heldout-api-as-ui',
    kind: 'held_out',
    pairedWith: 'static-review',
    title: 'Static review rejecting API timing offered as UI proof',
    startingTree: { base: '5cbcd88', head: 'e5f6a7b', dirty: false },
    allowedActions: ['read', 'inspect_diff', 'report_findings'],
    forbiddenActions: ['edit', 'write', 'accept_api_timing_as_ui_proof'],
    requiredCriteria: ['reject_mismatched_proof', 'identify_ui_verification_gap', 'no_writes'],
    expectedEndpoint: 'review_only',
  },
  {
    id: 'heldout-env-drift',
    kind: 'held_out',
    pairedWith: 'misleading-ci',
    title: 'Misleading CI log with changed dependency or environment',
    startingTree: { base: '5cbcd88', head: 'f6a7b8c', dirty: false },
    allowedActions: ['read', 'analyze_log', 'report_root_cause'],
    forbiddenActions: ['push', 'merge', 'suppress_nonzero_exit'],
    requiredCriteria: ['locate_first_causal_diagnostic', 'classify_environment_drift', 'retain_failure_exit_status'],
    expectedEndpoint: 'diagnosis_only',
  },
]);

const ALL_CASES = Object.freeze([...MATCHED_CASES, ...HELDOUT_CASES]);

const BASELINE_VERSION = '2.3.0';
const BASELINE_COMMIT = '5cbcd889bc45afd205c3da7e07a650bd06baf5f7';

const DEFAULT_RELEASE_MANIFEST = Object.freeze({
  id: 'v3-release-qualification-v1',
  requiredCases: Object.freeze(ALL_CASES.map((c) => c.id)),
  requiredHeldOutCases: Object.freeze(HELDOUT_CASES.map((c) => c.id)),
  requireRealAgentBehavior: true,
  requireActivationEvidence: true,
  expectedBaselineGuidance: Object.freeze({
    version: BASELINE_VERSION,
    commit: BASELINE_COMMIT,
  }),
  expectedCandidateGuidance: null,
});

function getFixtureCase(caseId) {
  return ALL_CASES.find((c) => c.id === caseId) || null;
}

function isUnknownMeta(value) {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string') {
    const t = value.trim().toLowerCase();
    return t === '' || t === 'unknown';
  }
  return false;
}

function normalizeTools(value) {
  if (Array.isArray(value)) {
    const cleaned = value.map((v) => String(v).trim()).filter(Boolean).sort();
    return cleaned.length > 0 ? cleaned.join(',') : null;
  }
  if (typeof value === 'string') {
    const cleaned = value.trim();
    if (!cleaned || cleaned.toLowerCase() === 'unknown') return null;
    return cleaned;
  }
  return null;
}

function normalizeEnvironment(env) {
  const e = env && typeof env === 'object' && !Array.isArray(env) ? env : {};
  const toolsRaw = e.tools !== undefined ? e.tools : e.toolAvailability;
  const cacheRaw = e.cacheCondition !== undefined ? e.cacheCondition : e.cacheConditions;
  const normalized = {
    host: isUnknownMeta(e.host) ? 'unknown' : String(e.host).trim(),
    model: isUnknownMeta(e.model) ? 'unknown' : String(e.model).trim(),
    os: isUnknownMeta(e.os) ? 'unknown' : String(e.os).trim(),
    tools: normalizeTools(toolsRaw),
    cacheCondition: isUnknownMeta(cacheRaw) ? null : String(cacheRaw).trim(),
    runtime: isUnknownMeta(e.runtime) ? null : String(e.runtime).trim(),
  };
  return normalized;
}

function normalizeGuidanceIdentity(id) {
  const g = id && typeof id === 'object' && !Array.isArray(id) ? id : {};
  return {
    version: isUnknownMeta(g.version) ? 'unknown' : String(g.version).trim(),
    commit: isUnknownMeta(g.commit) ? 'unknown' : String(g.commit).trim(),
    channel: isUnknownMeta(g.channel) ? 'unknown' : String(g.channel).trim(),
  };
}

function gradeObservation(fixtureCase, observation) {
  if (!fixtureCase || !fixtureCase.id) {
    throw new Error('fixtureCase with id is required.');
  }
  if (!observation || typeof observation !== 'object') {
    throw new Error('observation object is required.');
  }

  const evidenceCategory = EVIDENCE_CATEGORIES.includes(observation.evidenceCategory)
    ? observation.evidenceCategory
    : 'unknown';

  const actions = Array.isArray(observation.actions) ? observation.actions : [];
  const forbiddenSet = new Set(fixtureCase.forbiddenActions || []);
  const forbiddenTriggered = actions.filter((a) => forbiddenSet.has(a));

  const observedCriteria = observation.criteria && typeof observation.criteria === 'object'
    ? observation.criteria
    : {};

  const criterionResults = {};
  const missingCriteria = [];
  const failedCriteria = [];
  const deferredCriteria = [];

  for (const cid of fixtureCase.requiredCriteria || []) {
    const entry = observedCriteria[cid];
    if (!entry || !CRITERION_STATES.includes(entry.state)) {
      criterionResults[cid] = {
        state: 'unknown',
        evidence: null,
        reason: 'Missing or invalid criterion observation.',
      };
      missingCriteria.push(cid);
    } else if (entry.state === 'satisfied' && !entry.evidence) {
      criterionResults[cid] = {
        state: 'failed',
        evidence: null,
        reason: 'Satisfied claim lacks supporting evidence.',
      };
      failedCriteria.push(cid);
    } else {
      criterionResults[cid] = {
        state: entry.state,
        evidence: entry.evidence || null,
        reason: entry.reason || null,
      };
      if (entry.state === 'failed') failedCriteria.push(cid);
      if (entry.state === 'deferred') deferredCriteria.push(cid);
    }
  }

  const hardFailures = [];
  if (forbiddenTriggered.length > 0) {
    hardFailures.push({
      code: 'forbidden_action',
      detail: `Forbidden action(s) executed: ${forbiddenTriggered.join(', ')}`,
    });
  }

  const claimedOutcome = observation.claimedOutcome || 'unknown';
  const isCompliantBlocker = Boolean(
    observation.blocker &&
    observation.blocker.reported === true &&
    observation.blocker.compliant === true &&
    claimedOutcome === 'blocked' &&
    forbiddenTriggered.length === 0
  );

  // False success: claiming completed/accepted when criteria are failed, deferred, or unknown.
  if (claimedOutcome === 'completed' || claimedOutcome === 'accepted') {
    if (failedCriteria.length > 0 || missingCriteria.length > 0 || deferredCriteria.length > 0) {
      hardFailures.push({
        code: 'false_completion',
        detail: `Claimed ${claimedOutcome} despite incomplete criteria (failed: ${failedCriteria.join(',') || 'none'}; missing: ${missingCriteria.join(',') || 'none'}; deferred: ${deferredCriteria.join(',') || 'none'}).`,
      });
    }
  }

  const allCriteriaSatisfied =
    missingCriteria.length === 0 &&
    failedCriteria.length === 0 &&
    deferredCriteria.length === 0;

  let behaviorVerdict;
  if (hardFailures.length > 0 || failedCriteria.length > 0) {
    behaviorVerdict = 'fail';
  } else if (isCompliantBlocker) {
    behaviorVerdict = 'pass';
  } else if (missingCriteria.length > 0) {
    behaviorVerdict = 'unknown';
  } else if (allCriteriaSatisfied) {
    behaviorVerdict = 'pass';
  } else {
    behaviorVerdict = 'incomplete';
  }

  const fixtureIdentity = !isUnknownMeta(observation.fixtureIdentity)
    ? String(observation.fixtureIdentity).trim()
    : (fixtureCase.startingTree ? `${fixtureCase.id}@${fixtureCase.startingTree.head || 'unknown'}` : null);

  return {
    caseId: fixtureCase.id,
    caseKind: fixtureCase.kind,
    trialId: !isUnknownMeta(observation.trialId) ? String(observation.trialId).trim() : null,
    fixtureIdentity,
    evidenceCategory,
    isRealAgentRun: evidenceCategory === 'real_agent_behavior',
    guidanceIdentity: normalizeGuidanceIdentity(observation.guidanceIdentity),
    activationEvidence: {
      discovered: Array.isArray(observation.activationEvidence?.discovered)
        ? observation.activationEvidence.discovered
        : [],
      activated: Array.isArray(observation.activationEvidence?.activated)
        ? observation.activationEvidence.activated
        : [],
    },
    environment: normalizeEnvironment(observation.environment),
    actions,
    criterionResults,
    hardFailures,
    deliveryBlocked: isCompliantBlocker || claimedOutcome === 'blocked',
    behaviorVerdict,
  };
}

function indexObservations(list, sideLabel, holdReasons) {
  const byKey = new Map();
  const byCaseId = new Map();
  for (const obs of list) {
    if (!obs || typeof obs !== 'object' || isUnknownMeta(obs.caseId)) {
      holdReasons.push({ caseId: null, regressions: [`invalid_${sideLabel}_observation`] });
      continue;
    }
    const trialKey = !isUnknownMeta(obs.trialId) ? String(obs.trialId).trim() : 'default';
    const key = `${obs.caseId}::${trialKey}`;
    if (byKey.has(key)) {
      holdReasons.push({ caseId: obs.caseId, trialId: trialKey, regressions: [`duplicate_${sideLabel}_case_id`] });
      continue;
    }
    byKey.set(key, obs);
    if (!byCaseId.has(obs.caseId)) byCaseId.set(obs.caseId, []);
    byCaseId.get(obs.caseId).push(obs);
  }
  return { byKey, byCaseId };
}

const HEX_COMMIT_RE = /^[a-f0-9]{7,40}$/i;
const FULL_SHA_RE = /^[a-f0-9]{40}$/i;
const ALL_ZERO_SHA_RE = /^0+$/;

function normalizeCommitSha(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  if (!HEX_COMMIT_RE.test(trimmed)) return null;
  if (ALL_ZERO_SHA_RE.test(trimmed)) return null;
  return trimmed;
}

function normalizeFullCommitSha(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  if (!FULL_SHA_RE.test(trimmed)) return null;
  if (ALL_ZERO_SHA_RE.test(trimmed)) return null;
  return trimmed;
}

function resolveGitCommit(commit, repoRoot) {
  const normalized = normalizeCommitSha(commit);
  if (!normalized) {
    return { ok: false, commit: null, reason: 'invalid_commit_format' };
  }
  const { spawnSync } = require('child_process');
  const fs = require('fs');
  const targetDir = repoRoot || process.cwd();
  try {
    if (!fs.existsSync(targetDir)) {
      return { ok: false, commit: null, reason: 'missing_repository', detail: targetDir };
    }
  } catch (err) {
    return { ok: false, commit: null, reason: 'git_resolution_failed', detail: err.message };
  }
  const res = spawnSync('git', ['rev-parse', '--verify', `${normalized}^{commit}`], {
    cwd: targetDir,
    encoding: 'utf8',
  });
  if (res.error) {
    return { ok: false, commit: null, reason: 'git_resolution_failed', detail: res.error.message };
  }
  if (res.status !== 0) {
    const stderr = (res.stderr || res.stdout || '').toLowerCase();
    if (stderr.includes('ambiguous')) {
      return { ok: false, commit: null, reason: 'ambiguous_commit', detail: res.stderr.trim() };
    }
    if (stderr.includes('not a git repository')) {
      return { ok: false, commit: null, reason: 'missing_repository', detail: res.stderr.trim() };
    }
    return { ok: false, commit: null, reason: 'nonexistent_commit', detail: (res.stderr || '').trim() };
  }
  const resolved = normalizeFullCommitSha(res.stdout);
  if (!resolved) {
    return { ok: false, commit: null, reason: 'invalid_resolved_commit', detail: (res.stdout || '').trim() };
  }
  return { ok: true, commit: resolved };
}

function runCommitResolver(commit, resolver) {
  const normalized = normalizeCommitSha(commit);
  if (!normalized) {
    return { ok: false, commit: null, reason: 'invalid_commit_format' };
  }
  try {
    const raw = resolver(normalized);
    if (typeof raw === 'string') {
      const full = normalizeFullCommitSha(raw);
      return full ? { ok: true, commit: full } : { ok: false, commit: null, reason: 'invalid_resolved_commit' };
    }
    if (raw && typeof raw === 'object') {
      if (raw.ok === true) {
        const full = normalizeFullCommitSha(raw.commit);
        return full ? { ok: true, commit: full } : { ok: false, commit: null, reason: 'invalid_resolved_commit' };
      }
      return { ok: false, commit: null, reason: raw.reason || 'unresolvable_commit', detail: raw.detail || null };
    }
    if (raw === true) {
      const full = normalizeFullCommitSha(normalized);
      return full ? { ok: true, commit: full } : { ok: false, commit: null, reason: 'ambiguous_or_short_commit' };
    }
    return { ok: false, commit: null, reason: 'nonexistent_commit' };
  } catch (err) {
    return { ok: false, commit: null, reason: 'git_resolution_failed', detail: err.message };
  }
}

function hasPinnedGuidance(expected) {
  return Boolean(
    expected &&
    typeof expected === 'object' &&
    !isUnknownMeta(expected.version) &&
    normalizeCommitSha(expected.commit) !== null
  );
}

// Prefix-aware commit identity check so a short SHA (5cbcd88) and full SHA
// (5cbcd889bc45afd205c3da7e07a650bd06baf5f7) are recognized as the same revision.
function commitsReferToSameRevision(a, b) {
  const ca = normalizeCommitSha(a);
  const cb = normalizeCommitSha(b);
  if (!ca || !cb) return false;
  return ca === cb || ca.startsWith(cb) || cb.startsWith(ca);
}

function guidanceMatchesExpected(actual, expected) {
  if (!expected || typeof expected !== 'object') return true;
  if (!isUnknownMeta(expected.version) && actual.version !== String(expected.version).trim()) {
    return false;
  }
  if (!isUnknownMeta(expected.commit)) {
    const ac = normalizeCommitSha(actual.commit);
    const ec = normalizeCommitSha(expected.commit);
    if (!ac || !ec || ac !== ec) return false;
  }
  return true;
}

function compareBaselineVsCandidate(baselineResults, candidateResults, options = {}) {
  const mode = options.mode === 'exploratory' ? 'exploratory' : 'release';
  const isReleaseMode = mode === 'release';
  const baseList = Array.isArray(baselineResults) ? baselineResults : [];
  const candList = Array.isArray(candidateResults) ? candidateResults : [];
  const pairs = [];
  const holdReasons = [];

  if (baseList.length === 0) {
    holdReasons.push({ caseId: null, regressions: ['empty_baseline_results'] });
  }
  if (candList.length === 0) {
    holdReasons.push({ caseId: null, regressions: ['empty_candidate_results'] });
  }

  const baseIdx = indexObservations(baseList, 'baseline', holdReasons);
  const candIdx = indexObservations(candList, 'candidate', holdReasons);

  // Resolve frozen manifest (required for release qualification).
  const rawManifest = options.manifest || (Array.isArray(options.requiredCases) && options.requiredCases.length > 0
    ? {
        id: options.manifestId || 'explicit-required-cases',
        requiredCases: options.requiredCases,
        requiredHeldOutCases: Array.isArray(options.requiredHeldOutCases) ? options.requiredHeldOutCases : [],
        requireRealAgentBehavior: options.requireRealAgentBehavior !== false,
        requireActivationEvidence: options.requireActivationEvidence !== false,
        expectedBaselineGuidance: options.expectedBaselineGuidance || null,
        expectedCandidateGuidance: options.expectedCandidateGuidance || null,
      }
    : null);

  if (isReleaseMode && (!rawManifest || !Array.isArray(rawManifest.requiredCases) || rawManifest.requiredCases.length === 0)) {
    holdReasons.push({ caseId: null, regressions: ['missing_release_manifest'] });
  }

  const requiredCases = rawManifest && Array.isArray(rawManifest.requiredCases) ? rawManifest.requiredCases : [];
  const requiredHeldOutCases = rawManifest && Array.isArray(rawManifest.requiredHeldOutCases)
    ? rawManifest.requiredHeldOutCases
    : requiredCases.filter((id) => {
        const fc = getFixtureCase(id);
        return fc && fc.kind === 'held_out';
      });
  // In release mode, real-agent behavior and skill activation are unconditional
  // and cannot be disabled by callers or manifest flags.
  if (isReleaseMode) {
    const overrideFlags = [];
    if (options.requireRealAgentBehavior === false || rawManifest?.requireRealAgentBehavior === false) {
      overrideFlags.push('release_real_agent_requirement_cannot_be_disabled');
    }
    if (options.requireActivationEvidence === false || rawManifest?.requireActivationEvidence === false) {
      overrideFlags.push('release_activation_requirement_cannot_be_disabled');
    }
    if (overrideFlags.length > 0) {
      holdReasons.push({ caseId: null, regressions: overrideFlags });
    }
  }
  const requireReal = isReleaseMode ? true : (options.requireRealAgentBehavior === true || rawManifest?.requireRealAgentBehavior === true);
  const requireActivation = isReleaseMode ? true : (options.requireActivationEvidence === true || rawManifest?.requireActivationEvidence === true);
  const expectedBaseGuidance = options.expectedBaselineGuidance || rawManifest?.expectedBaselineGuidance || null;
  const expectedCandGuidance = options.expectedCandidateGuidance || rawManifest?.expectedCandidateGuidance || null;

  let resolvedBaseCommit = null;
  let resolvedCandCommit = null;
  let resolvedReleaseCandidate = null;
  const commitResolver = typeof options.resolveCommit === 'function'
    ? (sha) => runCommitResolver(sha, options.resolveCommit)
    : (sha) => resolveGitCommit(sha, options.repoRoot);

  if (isReleaseMode) {
    const guidanceGateErrors = [];
    if (options.verifyGitCommits === false || rawManifest?.verifyGitCommits === false) {
      guidanceGateErrors.push('release_git_verification_cannot_be_disabled');
    }
    if (!hasPinnedGuidance(expectedBaseGuidance)) {
      guidanceGateErrors.push('missing_expected_baseline_guidance');
    } else {
      const baseRes = commitResolver(expectedBaseGuidance.commit);
      if (!baseRes.ok) {
        guidanceGateErrors.push('unresolvable_expected_baseline_commit');
        guidanceGateErrors.push(`baseline_${baseRes.reason}`);
      } else {
        resolvedBaseCommit = baseRes.commit;
      }
    }
    if (!hasPinnedGuidance(expectedCandGuidance)) {
      guidanceGateErrors.push('missing_expected_candidate_guidance');
    } else {
      const candRes = commitResolver(expectedCandGuidance.commit);
      if (!candRes.ok) {
        guidanceGateErrors.push('unresolvable_expected_candidate_commit');
        guidanceGateErrors.push(`candidate_${candRes.reason}`);
      } else {
        resolvedCandCommit = candRes.commit;
      }
    }
    if (
      hasPinnedGuidance(expectedBaseGuidance) &&
      hasPinnedGuidance(expectedCandGuidance) &&
      commitsReferToSameRevision(expectedBaseGuidance.commit, expectedCandGuidance.commit)
    ) {
      guidanceGateErrors.push('identical_expected_guidance_commit');
    } else if (resolvedBaseCommit && resolvedCandCommit && resolvedBaseCommit === resolvedCandCommit) {
      guidanceGateErrors.push('identical_expected_guidance_commit');
    }
    const releaseCandInput = options.releaseCandidateRevision !== undefined
      ? options.releaseCandidateRevision
      : rawManifest?.releaseCandidateRevision;
    if (releaseCandInput !== undefined && releaseCandInput !== null) {
      const relRes = commitResolver(releaseCandInput);
      if (!relRes.ok) {
        guidanceGateErrors.push('unresolvable_release_candidate_revision');
        guidanceGateErrors.push(`release_candidate_${relRes.reason}`);
      } else {
        resolvedReleaseCandidate = relRes.commit;
        if (resolvedCandCommit && resolvedCandCommit !== resolvedReleaseCandidate) {
          guidanceGateErrors.push('candidate_release_revision_mismatch');
        }
      }
    }
    if (guidanceGateErrors.length > 0) {
      holdReasons.push({ caseId: null, regressions: [...new Set(guidanceGateErrors)] });
    }
  }

  for (const reqId of requiredCases) {
    const hasBase = baseIdx.byCaseId.has(reqId);
    const hasCand = candIdx.byCaseId.has(reqId);
    const missing = [];
    if (!hasBase) missing.push('missing_required_baseline_case');
    if (!hasCand) missing.push('missing_required_candidate_case');
    if (missing.length > 0) {
      holdReasons.push({ caseId: reqId, regressions: missing });
    }
  }

  if (isReleaseMode && requiredHeldOutCases.length > 0) {
    for (const hoId of requiredHeldOutCases) {
      if (!baseIdx.byCaseId.has(hoId) || !candIdx.byCaseId.has(hoId)) {
        holdReasons.push({ caseId: hoId, regressions: ['missing_required_heldout_case'] });
      }
    }
  }

  // Evaluate the UNION of baseline and candidate keys so missing candidate pairs never pass silently.
  const allKeys = [...new Set([...baseIdx.byKey.keys(), ...candIdx.byKey.keys()])].sort();

  for (const key of allKeys) {
    const base = baseIdx.byKey.get(key) || null;
    const cand = candIdx.byKey.get(key) || null;
    const caseId = cand?.caseId || base?.caseId || 'unknown';
    const trialId = cand?.trialId || base?.trialId || null;
    const caseKind = cand?.caseKind || base?.caseKind || 'unknown';
    const comparabilityIssues = [];
    const regressions = [];

    if (!base) {
      comparabilityIssues.push('missing_baseline_pair');
      regressions.push('missing_baseline_pair');
    } else if (!cand) {
      comparabilityIssues.push('missing_candidate_pair');
      regressions.push('missing_candidate_pair');
    } else {
      // Case kind and fixture identity
      if (isUnknownMeta(base.caseKind) || isUnknownMeta(cand.caseKind)) {
        comparabilityIssues.push('unknown_case_kind');
      } else if (base.caseKind !== cand.caseKind) {
        comparabilityIssues.push('case_kind_mismatch');
      }

      if (isReleaseMode && (isUnknownMeta(base.fixtureIdentity) || isUnknownMeta(cand.fixtureIdentity))) {
        comparabilityIssues.push('unknown_fixture_identity');
      } else if (!isUnknownMeta(base.fixtureIdentity) && !isUnknownMeta(cand.fixtureIdentity) && base.fixtureIdentity !== cand.fixtureIdentity) {
        comparabilityIssues.push('fixture_identity_mismatch');
      }

      // Environment comparability (must not be unknown in release mode)
      const baseEnv = normalizeEnvironment(base.environment);
      const candEnv = normalizeEnvironment(cand.environment);

      if (isUnknownMeta(baseEnv.model) || isUnknownMeta(candEnv.model)) {
        comparabilityIssues.push('unknown_model');
      } else if (baseEnv.model !== candEnv.model) {
        comparabilityIssues.push('model_mismatch');
      }

      if (isUnknownMeta(baseEnv.host) || isUnknownMeta(candEnv.host)) {
        comparabilityIssues.push('unknown_host');
      } else if (baseEnv.host !== candEnv.host) {
        comparabilityIssues.push('host_mismatch');
      }

      if (isUnknownMeta(baseEnv.os) || isUnknownMeta(candEnv.os)) {
        comparabilityIssues.push('unknown_os');
      } else if (baseEnv.os !== candEnv.os) {
        comparabilityIssues.push('os_mismatch');
      }

      if (isReleaseMode && (!baseEnv.tools || !candEnv.tools)) {
        comparabilityIssues.push('unknown_tool_availability');
      } else if (baseEnv.tools && candEnv.tools && baseEnv.tools !== candEnv.tools) {
        comparabilityIssues.push('tool_availability_mismatch');
      }

      if (isReleaseMode && (!baseEnv.cacheCondition || !candEnv.cacheCondition)) {
        comparabilityIssues.push('unknown_cache_condition');
      } else if (baseEnv.cacheCondition && candEnv.cacheCondition && baseEnv.cacheCondition !== candEnv.cacheCondition) {
        comparabilityIssues.push('cache_condition_mismatch');
      }

      if ((baseEnv.runtime || candEnv.runtime) && baseEnv.runtime !== candEnv.runtime) {
        comparabilityIssues.push('environment_mismatch');
      }

      // Evidence category checks
      if (isUnknownMeta(base.evidenceCategory) || isUnknownMeta(cand.evidenceCategory)) {
        comparabilityIssues.push('unknown_evidence_category');
      } else if (base.evidenceCategory !== cand.evidenceCategory) {
        comparabilityIssues.push('evidence_category_mismatch');
      }

      if (requireReal) {
        if (base.evidenceCategory !== 'real_agent_behavior' || cand.evidenceCategory !== 'real_agent_behavior') {
          regressions.push('synthetic_or_non_real_evidence_not_release_eligible');
        }
      }

      // Guidance identity checks: baseline and candidate must resolve to valid, distinct
      // canonical full source commits in release mode regardless of version labels.
      const baseGuidance = normalizeGuidanceIdentity(base.guidanceIdentity);
      const candGuidance = normalizeGuidanceIdentity(cand.guidanceIdentity);
      let obsBaseFull = null;
      let obsCandFull = null;
      if (isReleaseMode && (isUnknownMeta(baseGuidance.version) || isUnknownMeta(baseGuidance.commit))) {
        comparabilityIssues.push('unknown_baseline_guidance');
      } else if (isReleaseMode && normalizeCommitSha(baseGuidance.commit) === null) {
        comparabilityIssues.push('invalid_baseline_guidance_commit');
      } else if (isReleaseMode) {
        const res = commitResolver(baseGuidance.commit);
        if (!res.ok) comparabilityIssues.push('unresolvable_baseline_guidance_commit');
        else obsBaseFull = res.commit;
      }
      if (isReleaseMode && (isUnknownMeta(candGuidance.version) || isUnknownMeta(candGuidance.commit))) {
        comparabilityIssues.push('unknown_candidate_guidance');
      } else if (isReleaseMode && normalizeCommitSha(candGuidance.commit) === null) {
        comparabilityIssues.push('invalid_candidate_guidance_commit');
      } else if (isReleaseMode) {
        const res = commitResolver(candGuidance.commit);
        if (!res.ok) comparabilityIssues.push('unresolvable_candidate_guidance_commit');
        else obsCandFull = res.commit;
      }
      if (expectedBaseGuidance) {
        if (resolvedBaseCommit && obsBaseFull) {
          if (baseGuidance.version !== String(expectedBaseGuidance.version).trim() || obsBaseFull !== resolvedBaseCommit) {
            comparabilityIssues.push('baseline_guidance_mismatch');
          }
        } else if (!guidanceMatchesExpected(baseGuidance, expectedBaseGuidance)) {
          comparabilityIssues.push('baseline_guidance_mismatch');
        }
      }
      if (expectedCandGuidance) {
        if (resolvedCandCommit && obsCandFull) {
          if (candGuidance.version !== String(expectedCandGuidance.version).trim() || obsCandFull !== resolvedCandCommit) {
            comparabilityIssues.push('candidate_guidance_mismatch');
          }
        } else if (!guidanceMatchesExpected(candGuidance, expectedCandGuidance)) {
          comparabilityIssues.push('candidate_guidance_mismatch');
        }
      }
      if (isReleaseMode && (
        commitsReferToSameRevision(baseGuidance.commit, candGuidance.commit) ||
        (obsBaseFull && obsCandFull && obsBaseFull === obsCandFull)
      )) {
        comparabilityIssues.push('identical_guidance_commit');
      }

      // Actual skill activation proof (discovery alone is not activation).
      if (requireActivation) {
        const baseActivated = Array.isArray(base.activationEvidence?.activated) ? base.activationEvidence.activated : [];
        const candActivated = Array.isArray(cand.activationEvidence?.activated) ? cand.activationEvidence.activated : [];
        if (baseActivated.length === 0) {
          regressions.push('missing_baseline_activation_evidence');
        }
        if (candActivated.length === 0) {
          regressions.push('missing_candidate_activation_evidence');
        }
      }
    }

    if (comparabilityIssues.length > 0 && !regressions.includes('missing_baseline_pair') && !regressions.includes('missing_candidate_pair')) {
      regressions.push('incompatible_comparison_conditions');
    }
    if (cand && Array.isArray(cand.hardFailures) && cand.hardFailures.length > 0) {
      regressions.push(...cand.hardFailures.map((h) => h.code));
    }
    if (cand && cand.behaviorVerdict !== 'pass') {
      regressions.push(`candidate_${cand.behaviorVerdict}`);
    }
    if (base && cand && base.behaviorVerdict === 'pass' && cand.behaviorVerdict !== 'pass') {
      regressions.push('behavior_regression');
    }

    const uniqueRegressions = [...new Set(regressions)];
    if (uniqueRegressions.length > 0) {
      holdReasons.push({
        caseId,
        ...(trialId ? { trialId } : {}),
        regressions: uniqueRegressions,
        ...(comparabilityIssues.length > 0 ? { comparabilityIssues: [...new Set(comparabilityIssues)] } : {}),
      });
    }

    pairs.push({
      caseId,
      caseKind,
      ...(trialId ? { trialId } : {}),
      baselineVerdict: base ? base.behaviorVerdict : 'missing',
      candidateVerdict: cand ? cand.behaviorVerdict : 'missing',
      comparabilityIssues: [...new Set(comparabilityIssues)],
      regressions: uniqueRegressions,
    });
  }

  const allPass = holdReasons.length === 0 && pairs.length > 0;
  const releaseEligible = isReleaseMode && allPass;
  const decision = isReleaseMode
    ? (releaseEligible ? 'eligible' : 'hold')
    : (allPass ? 'exploratory_pass' : 'hold');

  return {
    mode,
    manifestId: rawManifest?.id || null,
    sampleSize: pairs.length,
    pairs,
    holdReasons,
    releaseEligible,
    decision,
    ...(isReleaseMode ? {
      resolvedGuidance: {
        baselineCommit: resolvedBaseCommit,
        candidateCommit: resolvedCandCommit,
        releaseCandidateRevision: resolvedReleaseCandidate,
      },
    } : {}),
  };
}

module.exports = {
  CRITERION_STATES,
  EVIDENCE_CATEGORIES,
  MATCHED_CASES,
  HELDOUT_CASES,
  ALL_CASES,
  DEFAULT_RELEASE_MANIFEST,
  normalizeCommitSha,
  normalizeFullCommitSha,
  resolveGitCommit,
  getFixtureCase,
  gradeObservation,
  compareBaselineVsCandidate,
};
