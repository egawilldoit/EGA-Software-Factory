'use strict';

const { DEFAULT_POLICY } = require('./policy');

const DEFAULT_WORKER_SELECTION = Object.freeze({ ...DEFAULT_POLICY.workerSelection });
const HOST_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const ACTIVE_BOX_STATES = new Set(['running', 'starting', 'resuming']);

function normalizeId(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  if (!trimmed || !HOST_ID_PATTERN.test(trimmed)) return null;
  return trimmed;
}

function normalizeState(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function resolveVerifiedExecutionHost({ runtimeIdentity, factoryConfig, remoteExecutionHost } = {}) {
  if (runtimeIdentity?.viaRemoteHop === true || normalizeId(remoteExecutionHost)) {
    return {
      ok: false,
      reason: 'REMOTE_HOP_PROHIBITED',
      host: null,
      source: null,
    };
  }

  let runtimeHost = null;
  if (runtimeIdentity && typeof runtimeIdentity === 'object' && runtimeIdentity.verified === true) {
    runtimeHost = normalizeId(runtimeIdentity.host);
  }

  let configHost = null;
  if (factoryConfig && typeof factoryConfig === 'object' && factoryConfig.trusted === true) {
    configHost = normalizeId(factoryConfig.executionHost);
  }

  if (runtimeHost && configHost && runtimeHost !== configHost) {
    return {
      ok: false,
      reason: 'EXECUTION_HOST_CONFLICT',
      host: null,
      source: null,
    };
  }

  if (runtimeHost) {
    return { ok: true, reason: 'VERIFIED', host: runtimeHost, source: 'runtime-identity' };
  }
  if (configHost) {
    return { ok: true, reason: 'VERIFIED', host: configHost, source: 'factory-config' };
  }

  return {
    ok: false,
    reason: 'EXECUTION_HOST_UNKNOWN',
    host: null,
    source: null,
  };
}

async function selectExecutionWorker(options = {}, instaboxClient = null) {
  const {
    needsIsolation = false,
    authorizeVmStart = false,
    runtimeIdentity = null,
    factoryConfig = null,
    remoteExecutionHost = null,
    policy = DEFAULT_WORKER_SELECTION,
  } = options;

  const allowedHost = normalizeId(policy?.instaboxAllowedHost) || DEFAULT_WORKER_SELECTION.instaboxAllowedHost;
  const allowedVm = normalizeId(policy?.instaboxAllowedVm) || DEFAULT_WORKER_SELECTION.instaboxAllowedVm;

  if (needsIsolation !== true) {
    return {
      worker: 'current-host',
      action: 'use-current-host',
      allowed: true,
      reason: 'ISOLATION_NOT_NEEDED',
      vm: null,
    };
  }

  const identity = resolveVerifiedExecutionHost({
    runtimeIdentity,
    factoryConfig,
    remoteExecutionHost,
  });

  if (!identity.ok) {
    return {
      worker: 'current-host',
      action: 'skip-instabox',
      allowed: false,
      reason: identity.reason,
      vm: null,
    };
  }

  if (identity.host !== allowedHost) {
    return {
      worker: 'current-host',
      action: 'skip-instabox',
      allowed: false,
      reason: 'EXECUTION_HOST_MISMATCH',
      host: identity.host,
      allowedHost,
      vm: null,
    };
  }

  if (!instaboxClient || typeof instaboxClient.listBoxes !== 'function') {
    return {
      worker: null,
      action: 'blocked',
      allowed: false,
      reason: 'INSTABOX_CLIENT_UNAVAILABLE',
      targetVm: allowedVm,
      host: identity.host,
      identitySource: identity.source,
    };
  }

  const boxes = await instaboxClient.listBoxes();
  if (!Array.isArray(boxes)) {
    return {
      worker: null,
      action: 'blocked',
      allowed: false,
      reason: 'TARGET_VM_UNAVAILABLE',
      targetVm: allowedVm,
      vmState: 'invalid-inventory',
      host: identity.host,
      identitySource: identity.source,
    };
  }

  const normalized = boxes
    .filter((box) => box && typeof box === 'object')
    .map((box) => ({
      name: normalizeId(box.name),
      state: normalizeState(box.state),
    }));

  const otherRunning = normalized
    .filter((box) => box.name && box.name !== allowedVm && ACTIVE_BOX_STATES.has(box.state))
    .map((box) => box.name);

  if (otherRunning.length > 0) {
    return {
      worker: null,
      action: 'blocked',
      allowed: false,
      reason: 'OTHER_INSTABOX_RUNNING',
      targetVm: allowedVm,
      runningBoxes: otherRunning,
      host: identity.host,
      identitySource: identity.source,
    };
  }

  const target = normalized.find((box) => box.name === allowedVm);
  if (!target) {
    return {
      worker: null,
      action: 'blocked',
      allowed: false,
      reason: 'TARGET_VM_UNAVAILABLE',
      targetVm: allowedVm,
      vmState: 'missing',
      host: identity.host,
      identitySource: identity.source,
    };
  }

  if (target.state === 'running') {
    return {
      worker: 'instabox',
      action: 'reuse-vm',
      allowed: true,
      reason: 'REUSE_RUNNING_VM',
      vm: allowedVm,
      vmState: 'running',
      host: identity.host,
      identitySource: identity.source,
    };
  }

  if (target.state === 'paused') {
    if (authorizeVmStart !== true) {
      return {
        worker: null,
        action: 'blocked',
        allowed: false,
        reason: 'VM_START_NOT_AUTHORIZED',
        targetVm: allowedVm,
        vmState: 'paused',
        host: identity.host,
        identitySource: identity.source,
      };
    }

    if (typeof instaboxClient.resume !== 'function') {
      return {
        worker: null,
        action: 'blocked',
        allowed: false,
        reason: 'INSTABOX_RESUME_UNAVAILABLE',
        targetVm: allowedVm,
        vmState: 'paused',
        host: identity.host,
        identitySource: identity.source,
      };
    }

    await instaboxClient.resume(allowedVm);
    return {
      worker: 'instabox',
      action: 'resume-vm',
      allowed: true,
      reason: 'RESUMED_PAUSED_VM',
      vm: allowedVm,
      vmState: 'running',
      host: identity.host,
      identitySource: identity.source,
    };
  }

  return {
    worker: null,
    action: 'blocked',
    allowed: false,
    reason: 'TARGET_VM_UNAVAILABLE',
    targetVm: allowedVm,
    vmState: target.state || 'unknown',
    host: identity.host,
    identitySource: identity.source,
  };
}

module.exports = {
  DEFAULT_WORKER_SELECTION,
  resolveVerifiedExecutionHost,
  selectExecutionWorker,
};
