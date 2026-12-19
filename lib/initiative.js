'use strict';

// F08: Initiative criterion ownership, DAG dependencies, write-conflict serialization,
// single-MR integration owner, and resume reconciliation.

function pathsOverlap(pathsA, pathsB) {
  const aList = (pathsA || []).map((p) => String(p).replace(/\\/g, '/').replace(/\/+$/, ''));
  const bList = (pathsB || []).map((p) => String(p).replace(/\\/g, '/').replace(/\/+$/, ''));
  for (const a of aList) {
    for (const b of bList) {
      if (!a || !b) continue;
      if (a === b || a.startsWith(b + '/') || b.startsWith(a + '/')) return true;
    }
  }
  return false;
}

function validateDependencies(slices) {
  const byId = new Map((slices || []).map((s) => [s.id, s]));
  const missing = [];
  for (const s of slices || []) {
    for (const dep of s.dependencies || []) {
      if (!byId.has(dep)) missing.push({ sliceId: s.id, missingDependency: dep });
    }
  }

  // Cycle detection via 3-color DFS
  const color = new Map(); // 0=unvisited, 1=visiting, 2=visited
  const cycles = [];
  function dfs(id, stack) {
    color.set(id, 1);
    const node = byId.get(id);
    for (const dep of node?.dependencies || []) {
      if (!byId.has(dep)) continue;
      if (color.get(dep) === 1) {
        cycles.push([...stack.slice(stack.indexOf(dep)), dep]);
      } else if (!color.get(dep)) {
        dfs(dep, [...stack, dep]);
      }
    }
    color.set(id, 2);
  }
  for (const s of slices || []) {
    if (!color.get(s.id)) dfs(s.id, [s.id]);
  }

  return { ok: missing.length === 0 && cycles.length === 0, missing, cycles };
}

function planInitiative(initiative) {
  const slices = Array.isArray(initiative?.slices) ? initiative.slices : [];
  const mode = initiative?.mode === 'parallel' ? 'parallel' : 'solo';
  const depCheck = validateDependencies(slices);

  if (!depCheck.ok) {
    return {
      ok: false,
      integrationOwner: initiative?.integrationOwner || 'conductor',
      singleIntegrationMr: initiative?.singleIntegrationMr !== false,
      dependencyErrors: depCheck,
      ready: [],
      dispatched: [],
      serializedByConflict: [],
      blocked: slices.map((s) => s.id),
    };
  }

  const stateById = new Map(slices.map((s) => [s.id, s.state || 'pending']));
  const ready = [];
  const blocked = [];

  for (const s of slices) {
    if (s.state === 'satisfied' || s.state === 'inapplicable') continue;
    const unmet = (s.dependencies || []).filter((d) => stateById.get(d) !== 'satisfied');
    if (unmet.length === 0) {
      ready.push(s);
    } else {
      blocked.push({ id: s.id, waitingOn: unmet });
    }
  }

  const dispatched = [];
  const serializedByConflict = [];

  for (const candidate of ready) {
    if (mode === 'solo' && dispatched.length >= 1) {
      serializedByConflict.push({ id: candidate.id, reason: 'solo_mode' });
      continue;
    }
    const conflictWith = dispatched.find((d) => pathsOverlap(d.ownedPaths, candidate.ownedPaths));
    if (conflictWith) {
      serializedByConflict.push({ id: candidate.id, reason: 'overlapping_owned_paths', conflictWith: conflictWith.id });
    } else {
      dispatched.push(candidate);
    }
  }

  return {
    ok: true,
    mode,
    integrationOwner: initiative?.integrationOwner || 'conductor',
    singleIntegrationMr: initiative?.singleIntegrationMr !== false,
    dependencyErrors: depCheck,
    ready: ready.map((s) => s.id),
    dispatched: dispatched.map((s) => s.id),
    serializedByConflict,
    blocked,
    childRevisions: Object.fromEntries(slices.map((s) => [s.id, s.revision || null])),
  };
}

function reconcileInitiativeOnResume(initiative, liveUpdates = {}) {
  const movedBranches = Array.isArray(liveUpdates.movedBranches) ? liveUpdates.movedBranches : [];
  const supersededIssues = new Set(liveUpdates.supersededIssues || []);
  const droppedCriteria = new Set(liveUpdates.droppedCriteria || []);
  const changedChildHeads = liveUpdates.changedChildHeads || {};

  const reconciledSlices = [];
  const invalidatedSlices = [];

  for (const s of initiative?.slices || []) {
    if (droppedCriteria.has(s.id)) {
      reconciledSlices.push({ ...s, state: 'inapplicable', reason: 'Dropped on resume' });
      continue;
    }
    if (supersededIssues.has(s.id)) {
      reconciledSlices.push({ ...s, state: 'deferred', reason: 'Superseded issue; re-verify replacement' });
      invalidatedSlices.push(s.id);
      continue;
    }
    if (changedChildHeads[s.id] && changedChildHeads[s.id] !== s.revision) {
      reconciledSlices.push({
        ...s,
        revision: changedChildHeads[s.id],
        state: 'pending',
        evidenceRefs: [],
        reason: `Child head moved ${s.revision || 'none'} -> ${changedChildHeads[s.id]}`,
      });
      invalidatedSlices.push(s.id);
      continue;
    }
    reconciledSlices.push({ ...s });
  }

  const allSatisfied = reconciledSlices.every((s) => s.state === 'satisfied' || s.state === 'inapplicable');

  return {
    integrationOwner: initiative?.integrationOwner || 'conductor',
    movedBranches,
    invalidatedSlices,
    reconciledSlices,
    sharedVerificationRequired: invalidatedSlices.length > 0 || movedBranches.length > 0 || allSatisfied,
    complete: allSatisfied && invalidatedSlices.length === 0,
  };
}

module.exports = {
  pathsOverlap,
  validateDependencies,
  planInitiative,
  reconcileInitiativeOnResume,
};
