'use strict';

// F03: Deterministic evidence and completion consistency validator.
// Independent of summary schema validation and the trusted GitHub gate.
// Preserves schema 1 and schema 2 readability.

const VALID_CRITERION_STATES = Object.freeze([
  'satisfied',
  'failed',
  'deferred',
  'unknown',
  'inapplicable',
]);

const PASS_STATUSES = new Set(['passed', 'pass', 'satisfied']);
const SKIP_STATUSES = new Set(['skipped', 'skip', 'not_run', 'unavailable', 'pending']);

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

function validateEvidenceReport(report) {
  if (!report || typeof report !== 'object') {
    return {
      ok: false,
      acceptable: false,
      discrepancies: [{ criterionId: null, code: 'invalid_report', detail: 'Report must be an object.' }],
    };
  }

  const discrepancies = [];
  const requestedEndpoint = report.requestedEndpoint || 'unknown';
  const currentHead = isNonEmptyString(report.headSha) ? report.headSha.trim() : null;
  const claimedOutcome = report.claimedOutcome || 'unknown';
  const isStaticOnly = requestedEndpoint === 'static_review' || report.staticOnly === true;
  const claimsCompletion = claimedOutcome === 'completed' ||
    claimedOutcome === 'accepted' ||
    (isStaticOnly && claimedOutcome === 'static_complete');

  const criteria = Array.isArray(report.criteria) ? report.criteria : [];
  const checks = Array.isArray(report.checks) ? report.checks : [];
  const checksById = new Map();
  for (const chk of checks) {
    if (chk && isNonEmptyString(chk.id)) checksById.set(chk.id, chk);
  }

  if (criteria.length === 0 && claimsCompletion) {
    discrepancies.push({
      criterionId: null,
      code: 'missing_criteria',
      detail: 'Completion claimed without any declared criteria.',
    });
  }

  const criterionSummary = [];

  for (const c of criteria) {
    const cid = c && isNonEmptyString(c.id) ? c.id : 'unnamed_criterion';
    const state = VALID_CRITERION_STATES.includes(c?.state) ? c.state : 'unknown';
    const required = c?.required !== false;

    if (state === 'inapplicable' && !isNonEmptyString(c.reason)) {
      discrepancies.push({
        criterionId: cid,
        code: 'inapplicable_without_reason',
        detail: `Criterion ${cid} is marked inapplicable without a stated reason.`,
      });
    }

    if (state === 'satisfied') {
      const refs = Array.isArray(c.evidenceRefs) ? c.evidenceRefs : [];
      if (refs.length === 0) {
        discrepancies.push({
          criterionId: cid,
          code: 'empty_evidence',
          detail: `Criterion ${cid} is claimed satisfied with no supporting checks or observations.`,
        });
      } else {
        for (const refId of refs) {
          const chk = checksById.get(refId);
          if (!chk) {
            discrepancies.push({
              criterionId: cid,
              code: 'missing_referenced_check',
              detail: `Criterion ${cid} references missing check "${refId}".`,
            });
            continue;
          }
          const st = String(chk.status || '').toLowerCase();
          if (SKIP_STATUSES.has(st)) {
            discrepancies.push({
              criterionId: cid,
              code: 'skipped_test_claimed_pass',
              detail: `Criterion ${cid} claims satisfied using skipped/unavailable check "${refId}" (status: ${chk.status}).`,
            });
          } else if (!PASS_STATUSES.has(st)) {
            discrepancies.push({
              criterionId: cid,
              code: 'non_passing_check',
              detail: `Criterion ${cid} references check "${refId}" with non-passing status "${chk.status}".`,
            });
          }
          if (currentHead) {
            if (!isNonEmptyString(chk.revision)) {
              discrepancies.push({
                criterionId: cid,
                code: 'missing_check_revision',
                detail: `Criterion ${cid} check "${refId}" lacks revision identity and cannot prove head ${currentHead}.`,
              });
            } else if (chk.revision.trim() !== currentHead) {
              discrepancies.push({
                criterionId: cid,
                code: 'stale_revision_evidence',
                detail: `Criterion ${cid} check "${refId}" was run at revision ${chk.revision}, not current head ${currentHead}.`,
              });
            }
          }
          if (c.kind === 'approval' && chk.kind !== 'provider_approval') {
            discrepancies.push({
              criterionId: cid,
              code: 'unsupported_approval',
              detail: `Criterion ${cid} claims approval without provider approval evidence (found kind: ${chk.kind || 'unknown'}).`,
            });
          }
          if (c.kind === 'deployment' && chk.kind === 'merge_only') {
            discrepancies.push({
              criterionId: cid,
              code: 'merge_only_deployment_proof',
              detail: `Criterion ${cid} claims deployment using merge-only proof "${refId}".`,
            });
          }
        }
      }
    }

    if (required && claimsCompletion) {
      if (state === 'failed') {
        discrepancies.push({
          criterionId: cid,
          code: 'failed_required_criterion',
          detail: `Required criterion ${cid} failed.`,
        });
      } else if (state === 'deferred') {
        discrepancies.push({
          criterionId: cid,
          code: 'deferred_required_criterion',
          detail: `Required criterion ${cid} is still deferred.`,
        });
      } else if (state === 'unknown') {
        if (!(isStaticOnly && c.kind === 'runtime' && c.explicitRuntimeGap === true)) {
          discrepancies.push({
            criterionId: cid,
            code: 'missing_required_observation',
            detail: `Required criterion ${cid} has unknown status and prevents acceptance.`,
          });
        }
      }
    }

    criterionSummary.push({ id: cid, state, required });
  }

  if (report.delivery && typeof report.delivery === 'object') {
    const d = report.delivery;
    if (d.deployed === true && d.evidenceKind === 'merge_only') {
      discrepancies.push({
        criterionId: 'delivery.deployed',
        code: 'merge_only_deployment_proof',
        detail: 'Deployment claimed true based solely on merge proof.',
      });
    }
    if (d.approved === true && !isNonEmptyString(d.approvalEvidence)) {
      discrepancies.push({
        criterionId: 'delivery.approved',
        code: 'unsupported_approval',
        detail: 'Approval claimed true without supporting approval evidence.',
      });
    }
  }

  const hasRequiredFailureOrDeferral = criterionSummary.some(
    (c) => c.required && (c.state === 'failed' || c.state === 'deferred')
  );

  const acceptable = discrepancies.length === 0 && !hasRequiredFailureOrDeferral && claimsCompletion;

  return {
    ok: discrepancies.length === 0,
    acceptable,
    requestedEndpoint,
    headSha: currentHead,
    claimedOutcome,
    criterionSummary,
    discrepancies,
  };
}

function normalizeLegacySummary(summaryObj) {
  if (!summaryObj || typeof summaryObj !== 'object') {
    return { schemaVersion: null, readable: false, reason: 'Invalid summary object' };
  }
  const v = Number(summaryObj.schema_version);
  if (v !== 1 && v !== 2) {
    return { schemaVersion: summaryObj.schema_version ?? null, readable: false, reason: 'Unsupported schema_version' };
  }
  return {
    schemaVersion: v,
    readable: true,
    project: summaryObj.project || 'unknown',
    task: summaryObj.task || 'unknown',
    headSha: summaryObj.final_revision || null,
    outcome: summaryObj.outcome || 'unknown',
    checks: Array.isArray(summaryObj.checks) ? summaryObj.checks : [],
    delivery: summaryObj.delivery || { merged: 'unknown', deployed: 'unknown', verified_live: 'unknown' },
  };
}

module.exports = {
  VALID_CRITERION_STATES,
  validateEvidenceReport,
  normalizeLegacySummary,
};
