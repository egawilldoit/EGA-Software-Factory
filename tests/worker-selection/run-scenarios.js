'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parsePolicy, DEFAULT_POLICY } = require('../../lib/policy');
const { selectExecutionWorker } = require('../../lib/worker-selection');

function createMockInstabox(boxes = []) {
  const calls = [];
  const client = {
    async listBoxes() {
      calls.push({ method: 'listBoxes' });
      return boxes.map((box) => ({ ...box }));
    },
    async resume(name) {
      calls.push({ method: 'resume', name });
      return { name, state: 'running' };
    },
    async stop(name) {
      calls.push({ method: 'stop', name });
      throw new Error('Factory policy must never stop another box');
    },
    async create(name) {
      calls.push({ method: 'create', name });
      throw new Error('Factory policy must never create a new box');
    },
    async upgradePlan() {
      calls.push({ method: 'upgradePlan' });
      throw new Error('Factory policy must never upgrade the plan');
    },
  };
  return { client, calls };
}

test('policy defaults and validation for workerSelection', () => {
  assert.deepEqual(DEFAULT_POLICY.workerSelection, {
    defaultWorker: 'current-host',
    instaboxAllowedHost: 'openclaw',
    instaboxAllowedVm: 'egavm1',
  });
  const parsed = parsePolicy(JSON.stringify({ schemaVersion: 1 }));
  assert.deepEqual(parsed.workerSelection, DEFAULT_POLICY.workerSelection);
  assert.throws(() => parsePolicy(JSON.stringify({
    schemaVersion: 1,
    workerSelection: { defaultWorker: 'instabox' },
  })), /workerSelection\.defaultWorker/);
  assert.throws(() => parsePolicy(JSON.stringify({
    schemaVersion: 1,
    workerSelection: { instaboxAllowedHost: 'bad host!' },
  })), /workerSelection\.instaboxAllowedHost/);
});

test('verified openclaw with isolation needed: reuses running egavm1 without starting or mutating boxes', async () => {
  const { client, calls } = createMockInstabox([
    { name: 'egavm1', state: 'running' },
  ]);

  const decision = await selectExecutionWorker({
    needsIsolation: true,
    authorizeVmStart: false,
    runtimeIdentity: { host: 'openclaw', verified: true },
  }, client);

  assert.equal(decision.worker, 'instabox');
  assert.equal(decision.action, 'reuse-vm');
  assert.equal(decision.allowed, true);
  assert.equal(decision.vm, 'egavm1');
  assert.equal(decision.reason, 'REUSE_RUNNING_VM');
  assert.deepEqual(calls, [{ method: 'listBoxes' }]);
});

test('verified openclaw with isolation needed: resumes paused egavm1 only when VM start is authorized', async () => {
  const denied = createMockInstabox([{ name: 'egavm1', state: 'paused' }]);
  const blockedDecision = await selectExecutionWorker({
    needsIsolation: true,
    authorizeVmStart: false,
    factoryConfig: { executionHost: 'openclaw', trusted: true },
  }, denied.client);

  assert.equal(blockedDecision.worker, null);
  assert.equal(blockedDecision.action, 'blocked');
  assert.equal(blockedDecision.allowed, false);
  assert.equal(blockedDecision.reason, 'VM_START_NOT_AUTHORIZED');
  assert.deepEqual(denied.calls, [{ method: 'listBoxes' }]);

  const allowed = createMockInstabox([{ name: 'egavm1', state: 'paused' }]);
  const resumedDecision = await selectExecutionWorker({
    needsIsolation: true,
    authorizeVmStart: true,
    factoryConfig: { executionHost: 'openclaw', trusted: true },
  }, allowed.client);

  assert.equal(resumedDecision.worker, 'instabox');
  assert.equal(resumedDecision.action, 'resume-vm');
  assert.equal(resumedDecision.allowed, true);
  assert.equal(resumedDecision.vm, 'egavm1');
  assert.equal(resumedDecision.reason, 'RESUMED_PAUSED_VM');
  assert.deepEqual(allowed.calls, [
    { method: 'listBoxes' },
    { method: 'resume', name: 'egavm1' },
  ]);
});

test('verified openclaw with isolation needed: reports blocker when egavm1 is unavailable without creating or upgrading', async () => {
  const { client, calls } = createMockInstabox([]);

  const decision = await selectExecutionWorker({
    needsIsolation: true,
    authorizeVmStart: true,
    runtimeIdentity: { host: 'openclaw', verified: true },
  }, client);

  assert.equal(decision.worker, null);
  assert.equal(decision.action, 'blocked');
  assert.equal(decision.allowed, false);
  assert.equal(decision.reason, 'TARGET_VM_UNAVAILABLE');
  assert.equal(decision.vmState, 'missing');
  assert.deepEqual(calls, [{ method: 'listBoxes' }]);
});

test('verified openclaw without isolation needed: stays on current host with zero InstaBox calls', async () => {
  const { client, calls } = createMockInstabox([
    { name: 'egavm1', state: 'running' },
  ]);

  const decision = await selectExecutionWorker({
    needsIsolation: false,
    authorizeVmStart: true,
    runtimeIdentity: { host: 'openclaw', verified: true },
  }, client);

  assert.equal(decision.worker, 'current-host');
  assert.equal(decision.action, 'use-current-host');
  assert.equal(decision.allowed, true);
  assert.equal(decision.reason, 'ISOLATION_NOT_NEEDED');
  assert.equal(calls.length, 0);
});

test('different host: skips InstaBox with zero calls even when isolation is needed and untrusted hints say openclaw', async () => {
  const { client, calls } = createMockInstabox([
    { name: 'egavm1', state: 'running' },
  ]);

  const decision = await selectExecutionWorker({
    needsIsolation: true,
    authorizeVmStart: true,
    runtimeIdentity: { host: 'dev-laptop', verified: true },
    projectName: 'openclaw',
    chatMessage: 'run on openclaw egavm1',
    remoteTargetLabel: 'openclaw',
  }, client);

  assert.equal(decision.worker, 'current-host');
  assert.equal(decision.action, 'skip-instabox');
  assert.equal(decision.allowed, false);
  assert.equal(decision.reason, 'EXECUTION_HOST_MISMATCH');
  assert.equal(calls.length, 0);
});

test('remote hop to openclaw from another host is denied with zero InstaBox calls', async () => {
  const { client, calls } = createMockInstabox([
    { name: 'egavm1', state: 'running' },
  ]);

  const viaHop = await selectExecutionWorker({
    needsIsolation: true,
    authorizeVmStart: true,
    runtimeIdentity: { host: 'openclaw', verified: true, viaRemoteHop: true },
  }, client);

  assert.equal(viaHop.worker, 'current-host');
  assert.equal(viaHop.action, 'skip-instabox');
  assert.equal(viaHop.allowed, false);
  assert.equal(viaHop.reason, 'REMOTE_HOP_PROHIBITED');
  assert.equal(calls.length, 0);

  const remoteTarget = await selectExecutionWorker({
    needsIsolation: true,
    authorizeVmStart: true,
    runtimeIdentity: { host: 'dev-laptop', verified: true },
    remoteExecutionHost: 'openclaw',
  }, client);

  assert.equal(remoteTarget.worker, 'current-host');
  assert.equal(remoteTarget.action, 'skip-instabox');
  assert.equal(remoteTarget.allowed, false);
  assert.equal(remoteTarget.reason, 'REMOTE_HOP_PROHIBITED');
  assert.equal(calls.length, 0);
});

test('unknown or untrusted host identity: skips InstaBox with zero calls despite spoofed labels', async () => {
  const { client, calls } = createMockInstabox([
    { name: 'egavm1', state: 'running' },
  ]);

  const missingIdentity = await selectExecutionWorker({
    needsIsolation: true,
    authorizeVmStart: true,
    projectName: 'openclaw',
    chatMessage: 'use openclaw',
    remoteTargetLabel: 'openclaw',
  }, client);

  assert.equal(missingIdentity.worker, 'current-host');
  assert.equal(missingIdentity.action, 'skip-instabox');
  assert.equal(missingIdentity.allowed, false);
  assert.equal(missingIdentity.reason, 'EXECUTION_HOST_UNKNOWN');
  assert.equal(calls.length, 0);

  const unverifiedIdentity = await selectExecutionWorker({
    needsIsolation: true,
    authorizeVmStart: true,
    runtimeIdentity: { host: 'openclaw', verified: false },
    factoryConfig: { executionHost: 'openclaw', trusted: false },
  }, client);

  assert.equal(unverifiedIdentity.worker, 'current-host');
  assert.equal(unverifiedIdentity.action, 'skip-instabox');
  assert.equal(unverifiedIdentity.allowed, false);
  assert.equal(unverifiedIdentity.reason, 'EXECUTION_HOST_UNKNOWN');
  assert.equal(calls.length, 0);

  const conflictingIdentity = await selectExecutionWorker({
    needsIsolation: true,
    authorizeVmStart: true,
    runtimeIdentity: { host: 'dev-laptop', verified: true },
    factoryConfig: { executionHost: 'openclaw', trusted: true },
  }, client);

  assert.equal(conflictingIdentity.worker, 'current-host');
  assert.equal(conflictingIdentity.action, 'skip-instabox');
  assert.equal(conflictingIdentity.allowed, false);
  assert.equal(conflictingIdentity.reason, 'EXECUTION_HOST_CONFLICT');
  assert.equal(calls.length, 0);
});

test('verified openclaw when another box is already running: reports blocker without stopping, creating, resuming, or upgrading', async () => {
  const { client, calls } = createMockInstabox([
    { name: 'other-box', state: 'running' },
    { name: 'egavm1', state: 'paused' },
  ]);

  const decision = await selectExecutionWorker({
    needsIsolation: true,
    authorizeVmStart: true,
    runtimeIdentity: { host: 'openclaw', verified: true },
  }, client);

  assert.equal(decision.worker, null);
  assert.equal(decision.action, 'blocked');
  assert.equal(decision.allowed, false);
  assert.equal(decision.reason, 'OTHER_INSTABOX_RUNNING');
  assert.deepEqual(decision.runningBoxes, ['other-box']);
  assert.deepEqual(calls, [{ method: 'listBoxes' }]);
});
