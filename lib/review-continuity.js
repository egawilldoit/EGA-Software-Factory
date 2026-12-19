'use strict';

// F09: Review finding continuity, max-2 reviewer budget across resumes/model changes,
// and input-pinned verification reuse with invalidation.

const MAX_REVIEWER_RUNS = 2;

function createReviewState(initial = {}) {
  return {
    reviewerRuns: Number.isInteger(initial.reviewerRuns) ? initial.reviewerRuns : 0,
    findings: Array.isArray(initial.findings) ? initial.findings.map((f) => ({ ...f })) : [],
  };
}

function canRunReviewer(state) {
  const used = state?.reviewerRuns || 0;
  if (used >= MAX_REVIEWER_RUNS) {
    return {
      allowed: false,
      used,
      remaining: 0,
      reason: `Reviewer budget exhausted (${used}/${MAX_REVIEWER_RUNS}); cannot start a 3rd review run.`,
    };
  }
  return {
    allowed: true,
    used,
    remaining: MAX_REVIEWER_RUNS - used,
    reason: null,
  };
}

function recordReviewRun(state, run) {
  const gate = canRunReviewer(state);
  if (!gate.allowed) {
    return { ok: false, error: gate.reason, state };
  }
  const reviewerType = run.isSameAgent ? 'same-agent' : (run.reviewerType || 'independent');
  const nextFindings = [...state.findings];

  for (const f of run.findings || []) {
    const existingIdx = nextFindings.findIndex((x) => x.id === f.id);
    const entry = {
      id: f.id,
      severity: f.severity || 'medium',
      evidence: f.evidence || null,
      affectedInputs: Array.isArray(f.affectedInputs) ? [...f.affectedInputs] : [],
      disposition: f.disposition || 'open',
      reviewerType,
      attempts: existingIdx >= 0 ? (nextFindings[existingIdx].attempts || 1) + 1 : 1,
    };
    if (existingIdx >= 0) nextFindings[existingIdx] = entry;
    else nextFindings.push(entry);
  }

  return {
    ok: true,
    state: {
      reviewerRuns: state.reviewerRuns + 1,
      findings: nextFindings,
    },
  };
}

function reopenFinding(state, findingId, contraryEvidence) {
  const nextFindings = state.findings.map((f) => {
    if (f.id !== findingId) return f;
    return {
      ...f,
      disposition: 'reopened',
      evidence: contraryEvidence || f.evidence,
    };
  });
  return { ...state, findings: nextFindings };
}

function hasOpenMaterialDefect(state) {
  return (state?.findings || []).some(
    (f) => ['open', 'reopened'].includes(f.disposition) && ['high', 'critical', 'material', 'medium'].includes(f.severity)
  );
}

function evaluateVerificationReuse(priorCheck, currentInputs) {
  if (!priorCheck || !currentInputs) {
    return { reusable: false, provisional: true, reason: 'Missing prior check or current inputs.' };
  }
  if (currentInputs.dirty === true) {
    return { reusable: false, provisional: true, reason: 'Working tree is dirty; prior evidence is provisional.' };
  }

  const requiredKeys = ['sourceHash', 'lockfileHash', 'configHash', 'command', 'environment'];
  for (const key of requiredKeys) {
    if (!priorCheck.inputs?.[key] || !currentInputs[key]) {
      return { reusable: false, provisional: true, reason: `Unknown input "${key}"; cannot reuse verification.` };
    }
  }

  // Head-bound checks require positive HEAD identity on both prior check and current inputs.
  if (priorCheck.headBound !== false) {
    if (!priorCheck.headSha || typeof priorCheck.headSha !== 'string' || !priorCheck.headSha.trim() ||
        !currentInputs.headSha || typeof currentInputs.headSha !== 'string' || !currentInputs.headSha.trim()) {
      return {
        reusable: false,
        provisional: true,
        reason: 'Missing HEAD identity; cannot reuse head-bound verification.',
      };
    }
    if (priorCheck.headSha !== currentInputs.headSha) {
      return {
        reusable: false,
        provisional: false,
        reason: `Stale HEAD (${priorCheck.headSha} != ${currentInputs.headSha}) invalidates head-bound proof.`,
      };
    }
  }

  for (const key of requiredKeys) {
    if (priorCheck.inputs[key] !== currentInputs[key]) {
      return {
        reusable: false,
        provisional: false,
        reason: `Input "${key}" changed (${priorCheck.inputs[key]} -> ${currentInputs[key]}); rerun required.`,
      };
    }
  }

  return {
    reusable: true,
    provisional: false,
    reason: priorCheck.headBound === false && priorCheck.headSha !== currentInputs.headSha
      ? 'Narrow independent check reused: all declared inputs (source, lockfile, config, command, environment) unchanged.'
      : 'All declared inputs and HEAD match verbatim; verification reused.',
  };
}

function summarizeReuseBatch(checksWithCurrentInputs) {
  let avoidedReruns = 0;
  let necessaryChecks = 0;
  const details = [];
  for (const item of checksWithCurrentInputs || []) {
    const decision = evaluateVerificationReuse(item.priorCheck, item.currentInputs);
    if (decision.reusable) avoidedReruns += 1;
    else necessaryChecks += 1;
    details.push({ checkId: item.priorCheck?.id || 'unknown', ...decision });
  }
  return { avoidedReruns, necessaryChecks, details };
}

module.exports = {
  MAX_REVIEWER_RUNS,
  createReviewState,
  canRunReviewer,
  recordReviewRun,
  reopenFinding,
  hasOpenMaterialDefect,
  evaluateVerificationReuse,
  summarizeReuseBatch,
};
