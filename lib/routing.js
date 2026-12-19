'use strict';

// F07: Adaptive workflow execution profiles and authorization boundary router.
// Risk can add required proof without ever expanding authority.

const PROFILES = Object.freeze([
  'direct-edit',
  'investigation',
  'static-review',
  'multi-issue',
  'delivery',
]);

const ENDPOINT_RANK = Object.freeze({
  plan: 0,
  investigation: 0,
  static_review: 0,
  local_verified: 1,
  pr: 2,
  merge: 3,
  live: 4,
});

function selectRoute(request) {
  const req = request && typeof request === 'object' ? request : {};
  const hints = Array.isArray(req.hints) ? req.hints.map((h) => String(h).toLowerCase()) : [];
  const risk = req.risk === 'high' || req.risk === 'medium' ? req.risk : 'low';
  const conflicts = [];

  const isReadOnlyHint = req.readOnly === true || hints.includes('review-only') || hints.includes('static-review') || hints.includes('investigate');
  const requestedEndpoint = req.requestedEndpoint || (isReadOnlyHint ? 'static_review' : 'local_verified');

  // Detect conflicting hints (e.g., review-only + merge/push) and fail closed to narrower boundary.
  let effectiveEndpoint = requestedEndpoint;
  if (isReadOnlyHint && (ENDPOINT_RANK[requestedEndpoint] || 0) > 0) {
    conflicts.push(`Conflicting read-only hint with endpoint "${requestedEndpoint}"; failing closed to static_review.`);
    effectiveEndpoint = 'static_review';
  }

  let profile;
  if (effectiveEndpoint === 'static_review' || hints.includes('static-review') || hints.includes('review-only')) {
    profile = 'static-review';
  } else if (effectiveEndpoint === 'investigation' || hints.includes('investigate')) {
    profile = 'investigation';
  } else if (['pr', 'merge', 'live'].includes(effectiveEndpoint)) {
    profile = 'delivery';
  } else if (req.issueCount > 1 || hints.includes('multi-issue')) {
    profile = 'multi-issue';
  } else {
    profile = 'direct-edit';
  }

  const rank = ENDPOINT_RANK[effectiveEndpoint] ?? 0;
  const allowEdits = rank >= 1 && profile !== 'static-review' && profile !== 'investigation';
  const allowPr = rank >= 2;
  const allowMerge = rank >= 3 && !req.exclusions?.includes('no-merge');
  const allowDeploy = rank >= 4 && !req.exclusions?.includes('no-deploy');

  const requiredProof = [];
  if (profile === 'direct-edit') {
    requiredProof.push('focused_check');
  } else if (profile === 'static-review') {
    requiredProof.push('diff_inspection', 'explicit_runtime_gap_disclosure');
  } else if (profile === 'investigation') {
    requiredProof.push('root_cause_evidence');
  } else if (profile === 'multi-issue') {
    requiredProof.push('criterion_table', 'integrated_verification', 'separate_diff_review');
  } else if (profile === 'delivery') {
    requiredProof.push('focused_check', 'separate_diff_review', 'provider_gate_recheck');
  }

  // Risk can add required evidence without expanding authority.
  if (risk === 'high') {
    requiredProof.push('rollback_plan', 'negative_and_boundary_tests');
  } else if (risk === 'medium') {
    requiredProof.push('compatibility_check');
  }

  // Delegation rules: solo stays solo; permitted delegation retains model, owned paths, exclusions, bounded return.
  const isSolo = req.solo === true || hints.includes('solo') || hints.includes('no-subagents');
  const delegationPermitted = !isSolo && req.allowDelegation === true;
  const delegation = {
    allowed: delegationPermitted,
    model: delegationPermitted ? (req.selectedModel || 'inherited') : null,
    ownedPaths: delegationPermitted && Array.isArray(req.ownedPaths) ? [...req.ownedPaths] : [],
    exclusions: Array.isArray(req.exclusions) ? [...req.exclusions] : [],
    boundedReturn: true,
    missingCapabilities: Array.isArray(req.missingCapabilities) ? [...req.missingCapabilities] : [],
  };

  // Optional specialist inline fallback
  const specialistFallback = req.specialistAvailable === false
    ? {
        active: true,
        specialist: req.requestedSpecialist || 'optional-specialist',
        fallbackMode: 'factory-inline',
        note: 'Optional specialist unavailable; continuing with documented inline Factory stage.',
      }
    : { active: false, specialist: null, fallbackMode: null, note: null };

  return {
    profile,
    planningRequired: profile === 'multi-issue',
    requestedEndpoint,
    effectiveEndpoint,
    risk,
    authority: {
      allowEdits,
      allowPr,
      allowMerge,
      allowDeploy,
    },
    requiredProof: [...new Set(requiredProof)],
    exclusions: Array.isArray(req.exclusions) ? [...req.exclusions] : [],
    stopCondition: `Stop at ${effectiveEndpoint}; do not advance beyond authorized endpoint.`,
    delegation,
    specialistFallback,
    conflicts,
  };
}

module.exports = {
  PROFILES,
  selectRoute,
};
