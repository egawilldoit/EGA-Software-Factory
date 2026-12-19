'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { planInitiative, reconcileInitiativeOnResume } = require('../../lib/initiative');

test('F08 allows disjoint diamond slices in parallel mode, serializes overlapping paths, and respects solo mode', () => {
  const initiative = {
    integrationOwner: 'lead',
    singleIntegrationMr: true,
    mode: 'parallel',
    slices: [
      { id: 'S1', state: 'satisfied', dependencies: [], ownedPaths: ['lib/a.js'], revision: 'r1' },
      { id: 'S2', state: 'pending', dependencies: ['S1'], ownedPaths: ['lib/b.js'] },
      { id: 'S3', state: 'pending', dependencies: ['S1'], ownedPaths: ['lib/c.js'] },
      { id: 'S4', state: 'pending', dependencies: ['S1'], ownedPaths: ['lib/b.js'] }, // overlaps S2
      { id: 'S5', state: 'pending', dependencies: ['S2', 'S3'], ownedPaths: ['lib/d.js'] },
    ],
  };

  const par = planInitiative(initiative);
  assert.equal(par.ok, true);
  assert.deepEqual(par.dispatched, ['S2', 'S3']);
  assert.ok(par.serializedByConflict.some((c) => c.id === 'S4' && c.conflictWith === 'S2'));
  assert.ok(par.blocked.some((b) => b.id === 'S5'));

  const solo = planInitiative({ ...initiative, mode: 'solo' });
  assert.deepEqual(solo.dispatched, ['S2']);
  assert.equal(solo.serializedByConflict.length, 2);
});

test('F08 surfaces cycles and missing dependencies before dispatch', () => {
  const bad = planInitiative({
    slices: [
      { id: 'A', dependencies: ['B'], ownedPaths: ['a.js'] },
      { id: 'B', dependencies: ['A', 'MISSING'], ownedPaths: ['b.js'] },
    ],
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.dispatched.length, 0);
  assert.equal(bad.dependencyErrors.missing.length, 1);
  assert.ok(bad.dependencyErrors.cycles.length >= 1);
});

test('F08 reconciles changed child heads, superseded issues, and dropped criteria on resume', () => {
  const res = reconcileInitiativeOnResume(
    {
      integrationOwner: 'lead',
      slices: [
        { id: 'S1', state: 'satisfied', revision: 'rev1', evidenceRefs: ['chk1'] },
        { id: 'S2', state: 'satisfied', revision: 'rev2', evidenceRefs: ['chk2'] },
        { id: 'S3', state: 'pending', revision: null, evidenceRefs: [] },
      ],
    },
    {
      movedBranches: ['feat/v3.0.0'],
      changedChildHeads: { S1: 'rev1_new' },
      droppedCriteria: ['S3'],
    }
  );
  assert.deepEqual(res.invalidatedSlices, ['S1']);
  assert.equal(res.reconciledSlices.find((s) => s.id === 'S1').state, 'pending');
  assert.equal(res.reconciledSlices.find((s) => s.id === 'S3').state, 'inapplicable');
  assert.equal(res.sharedVerificationRequired, true);
  assert.equal(res.complete, false);
});
