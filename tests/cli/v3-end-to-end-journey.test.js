'use strict';

// End-to-end integration test proving installed agents can invoke the complete
// Factory v3.0.0 journey through bin/factory.js without importing internal modules.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const BIN = path.resolve(__dirname, '../../bin/factory.js');

function runCli(args, options = {}) {
  const res = spawnSync(process.execPath, [BIN, ...args], {
    cwd: options.cwd || process.cwd(),
    input: options.input !== undefined ? (typeof options.input === 'string' ? options.input : JSON.stringify(options.input)) : undefined,
    encoding: 'utf8',
    timeout: 10000,
  });
  return { status: res.status, stdout: res.stdout, stderr: res.stderr, json: res.stdout.trim() ? JSON.parse(res.stdout) : null };
}

test('v3 end-to-end agent journey: route -> preflight -> summarize -> validate-evidence -> handoff+note -> resume -> score -> analyze-recurrence', () => {
  // 1. Route task
  const routed = runCli(['route', '--endpoint', 'local_verified', '--risk', 'medium', '--issues', '2', '--solo', '--json']);
  assert.equal(routed.status, 0);
  assert.equal(routed.json.profile, 'multi-issue');
  assert.equal(routed.json.delegation.allowed, false);

  // 2. Preflight
  const pre = runCli(['preflight', '--json']);
  assert.equal(pre.status, 0);
  const headSha = pre.json.observations.headSha;
  assert.ok(headSha);

  // 3. Summarize failure stream > 300 KB
  const bigErr = 'info: step\n'.repeat(30000) + 'TypeError: boom at lib/x.js:12\n';
  const sum = runCli(['summarize', '--exit-code', '1', '--json'], { input: bigErr });
  assert.equal(sum.status, 1);
  assert.equal(sum.json.observations.affectedPath, 'lib/x.js:12');

  // 4. Validate evidence
  const ev = runCli(['validate-evidence', '--json'], {
    input: {
      requestedEndpoint: 'local_verified',
      headSha,
      claimedOutcome: 'completed',
      checks: [{ id: 'unit', status: 'passed', revision: headSha }],
      criteria: [{ id: 'C1', state: 'satisfied', required: true, evidenceRefs: ['unit'] }],
    },
  });
  assert.equal(ev.status, 0);
  assert.equal(ev.json.acceptable, true);

  // 5. Write compact handoff + opted-in Obsidian-compatible memory note
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-e2e-vault-'));
  const ho = runCli([
    'handoff', '--write-note', '--vault', vault, '--project', 'demo proj', '--initiative', 'v3-e2e', '--trigger', 'transition', '--json',
  ], {
    input: {
      initiativeId: 'v3-e2e',
      goal: 'Complete v3 journey',
      requestedEndpoint: 'local_verified',
      exclusions: ['no-push'],
      snapshot: { observedAt: '2026-12-19T09:00:00Z', repo: 'demo proj', branch: 'feat/v3', baseSha: '5cbcd88', headSha, dirty: false },
      criteria: [{ id: 'C1', state: 'satisfied' }, { id: 'C2', state: 'deferred', reason: 'pending' }],
      decisions: ['Keep CLI dependency-free'],
      evidenceLinks: ['unit:passed'],
      nextAction: 'Finish C2',
    },
  });
  assert.equal(ho.status, 0);
  assert.equal(ho.json.withinTarget, true);
  assert.equal(ho.json.memoryNote.written, true);
  assert.equal(fs.existsSync(ho.json.memoryNote.path), true);

  // 6. Fresh agent resumes & reconciles moved HEAD
  const res = runCli(['resume', '--json'], {
    input: {
      handoff: {
        snapshot: { headSha },
        exclusions: ['no-push'],
        evidence: [{ id: 'unit', revision: headSha }],
        criteria: [{ id: 'C1', state: 'satisfied' }],
        nextAction: 'Continue safely',
      },
      liveState: { headSha: 'new_head_sha', dirty: false },
      laterUserDecisions: [],
    },
  });
  assert.equal(res.status, 0);
  assert.equal(res.json.requiresTargetedReconciliation, true);
  assert.deepEqual(res.json.invalidatedEvidence, ['unit']);

  // 7. Score outcome
  const scored = runCli(['score', '--json'], {
    input: {
      selectionMethod: 'explicit_e2e',
      eligibleCount: 1,
      records: [{ id: 'e2e-1', cohort: 'sampled_ordinary', commands: { necessaryReruns: 1, avoidableRepeats: 0 }, tests: { coversRegression: true, negativeCasesTested: true } }],
    },
  });
  assert.equal(scored.status, 0);
  assert.equal(scored.json.cohorts.sampledOrdinary[0].efficiency.grade, 'pass');
  assert.equal(scored.json.cohorts.sampledOrdinary[0].testQuality.grade, 'pass');

  // 8. Analyze recurrence -> reversible proposal
  const rec = runCli(['analyze-recurrence', '--json'], {
    input: [
      { runId: 'r1', taskId: 't1', revision: 'c1', rootCause: 'missing_rev', preferredLayer: 'test', evidence: 'e1' },
      { runId: 'r2', taskId: 't2', revision: 'c2', rootCause: 'missing_rev', preferredLayer: 'test', evidence: 'e2' },
    ],
  });
  assert.equal(rec.status, 0);
  assert.equal(rec.json.outcome, 'proposal_generated');
  assert.equal(rec.json.proposals[0].autoApplied, false);
});
