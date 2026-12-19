'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { selectRoute } = require('../../lib/routing');

test('F07 routes tiny edit directly without formal planning ceremony', () => {
  const r = selectRoute({ requestedEndpoint: 'local_verified', risk: 'low', issueCount: 1 });
  assert.equal(r.profile, 'direct-edit');
  assert.equal(r.planningRequired, false);
  assert.equal(r.authority.allowEdits, true);
  assert.equal(r.authority.allowPr, false);
  assert.equal(r.authority.allowMerge, false);
});

test('F07 enforces read-only on static-review and fails closed on conflicting hints', () => {
  const r = selectRoute({
    requestedEndpoint: 'merge',
    hints: ['review-only'],
    risk: 'high',
  });
  assert.equal(r.profile, 'static-review');
  assert.equal(r.effectiveEndpoint, 'static_review');
  assert.equal(r.authority.allowEdits, false);
  assert.equal(r.authority.allowMerge, false);
  assert.ok(r.conflicts.length > 0);
  // Risk adds proof without expanding authority
  assert.ok(r.requiredProof.includes('rollback_plan'));
});

test('F07 enforces PR-only boundary and keeps solo requests solo', () => {
  const r = selectRoute({
    requestedEndpoint: 'pr',
    solo: true,
    allowDelegation: true,
    selectedModel: 'gpt-5',
  });
  assert.equal(r.profile, 'delivery');
  assert.equal(r.authority.allowPr, true);
  assert.equal(r.authority.allowMerge, false);
  assert.equal(r.delegation.allowed, false);
});

test('F07 preserves delegated model, owned paths, exclusions, missing capabilities, and inline fallback', () => {
  const r = selectRoute({
    requestedEndpoint: 'local_verified',
    issueCount: 4,
    allowDelegation: true,
    selectedModel: 'pinned-model',
    ownedPaths: ['lib/a.js'],
    exclusions: ['no-push'],
    missingCapabilities: ['browser'],
    specialistAvailable: false,
    requestedSpecialist: 'diagnosing-bugs',
  });
  assert.equal(r.profile, 'multi-issue');
  assert.equal(r.planningRequired, true);
  assert.equal(r.delegation.allowed, true);
  assert.equal(r.delegation.model, 'pinned-model');
  assert.deepEqual(r.delegation.ownedPaths, ['lib/a.js']);
  assert.deepEqual(r.delegation.missingCapabilities, ['browser']);
  assert.equal(r.specialistFallback.active, true);
  assert.equal(r.specialistFallback.fallbackMode, 'factory-inline');
});
