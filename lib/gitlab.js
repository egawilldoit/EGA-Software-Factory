'use strict';

// F11: Read-only GitLab MR evidence observer.
// Strict trusted host validation; never forwards credentials across hosts;
// fail closed on ambiguous identity or moved HEAD during collection; zero write path.

const { usage, refuse } = require('./errors');

const PROJECT_RE = /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+$/;
const IID_RE = /^[1-9]\d*$/;
const HOST_RE = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$|^localhost(?::\d+)?$|^127\.0\.0\.1(?::\d+)?$/i;

function validateGitLabArgs({ project, iid, host }) {
  if (!project || !PROJECT_RE.test(project) || project.includes('..')) {
    throw usage('observe gitlab requires --project <namespace/project> without traversal.');
  }
  if (!iid || !IID_RE.test(String(iid))) {
    throw usage('observe gitlab requires --iid <positive integer>.');
  }
  const normalizedHost = String(host || 'gitlab.com').trim().toLowerCase();
  if (normalizedHost.includes('://') || normalizedHost.includes('@') || normalizedHost.includes('/') || !HOST_RE.test(normalizedHost)) {
    throw usage(`Invalid or untrusted GitLab host "${host}". Provide a bare hostname such as gitlab.com.`);
  }
  return { project, iid: Number(iid), host: normalizedHost };
}

function buildTrustedHeaders(targetHost, configuredToken, configuredTokenHost) {
  const headers = {
    Accept: 'application/json',
    'User-Agent': 'ega-software-factory/3.0.0',
  };
  // Never forward credentials across hosts: send token ONLY if host strictly matches configuredTokenHost.
  if (configuredToken && configuredTokenHost && targetHost.toLowerCase() === String(configuredTokenHost).trim().toLowerCase()) {
    headers['PRIVATE-TOKEN'] = configuredToken;
  }
  return headers;
}

async function fetchJsonSafe(fetchImpl, url, headers, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { method: 'GET', headers, signal: controller.signal });
    const nextPage = res.headers?.get ? res.headers.get('x-next-page') : null;
    if (res.status === 401 || res.status === 403) {
      return { ok: false, reason: 'missing_rights', status: res.status, data: null, partialPagination: false };
    }
    if (res.status === 404) {
      return { ok: false, reason: 'not_found', status: res.status, data: null, partialPagination: false };
    }
    if (!res.ok) {
      return { ok: false, reason: `http_${res.status}`, status: res.status, data: null, partialPagination: false };
    }
    const data = await res.json();
    return {
      ok: true,
      reason: null,
      status: res.status,
      data,
      partialPagination: Boolean(nextPage && String(nextPage).trim() !== ''),
    };
  } catch (err) {
    if (err.name === 'AbortError') {
      return { ok: false, reason: 'timeout', status: null, data: null, partialPagination: false };
    }
    return { ok: false, reason: 'network_error', status: null, data: null, partialPagination: false };
  } finally {
    clearTimeout(timer);
  }
}

async function observeGitLabMr(options = {}) {
  const { project, iid, host } = validateGitLabArgs(options);
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw refuse('Fetch API is unavailable in this Node runtime.');
  }

  const scheme = /^(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(host) ? 'http' : 'https';
  const encodedProject = encodeURIComponent(project);
  const baseUrl = `${scheme}://${host}/api/v4/projects/${encodedProject}/merge_requests/${iid}`;

  const token = options.token ?? process.env.GITLAB_TOKEN ?? null;
  const tokenHost = options.tokenHost ?? process.env.GITLAB_HOST ?? 'gitlab.com';
  const headers = buildTrustedHeaders(host, token, tokenHost);
  const timeoutMs = Number.isInteger(options.timeoutMs) ? options.timeoutMs : 8000;

  const unknownFields = [];
  const diagnostics = [];

  const mrRes = await fetchJsonSafe(fetchImpl, baseUrl, headers, timeoutMs);
  if (!mrRes.ok) {
    return {
      command: 'observe gitlab',
      ok: false,
      status: mrRes.reason,
      readOnly: true,
      observations: { host, project, iid },
      unknownFields: ['targetBranch', 'sourceBranch', 'headSha', 'draft', 'hasConflicts', 'approvals', 'pipeline'],
      diagnostics: [`Failed to observe GitLab MR !${iid} on ${host}: ${mrRes.reason}.`],
    };
  }

  const mr = mrRes.data || {};
  const initialHeadSha = mr.diff_refs?.head_sha || mr.sha || null;
  if (!initialHeadSha) {
    unknownFields.push('headSha');
    diagnostics.push('MR response lacked a head SHA.');
  }

  // Read-only approvals & pipelines endpoints first, then verify MR HEAD sequentially after collection.
  const [approvalsRes, pipelinesRes] = await Promise.all([
    fetchJsonSafe(fetchImpl, `${baseUrl}/approvals`, headers, timeoutMs),
    fetchJsonSafe(fetchImpl, `${baseUrl}/pipelines?per_page=20`, headers, timeoutMs),
  ]);

  const verifyMrRes = await fetchJsonSafe(fetchImpl, baseUrl, headers, timeoutMs);
  const headVerifyFailed = !verifyMrRes.ok;
  const finalHeadSha = verifyMrRes.ok
    ? (verifyMrRes.data?.diff_refs?.head_sha || verifyMrRes.data?.sha || null)
    : null;
  const headMoved = Boolean(initialHeadSha && finalHeadSha && initialHeadSha !== finalHeadSha);

  if (headVerifyFailed) {
    unknownFields.push('headSha_verification');
    diagnostics.push(`Final MR HEAD verification failed (${verifyMrRes.reason}); failing closed.`);
  } else if (!finalHeadSha) {
    unknownFields.push('headSha_verification');
    diagnostics.push('Final MR verification response lacked a head SHA; failing closed.');
  } else if (headMoved) {
    diagnostics.push(`HEAD moved during collection (${initialHeadSha} -> ${finalHeadSha}); snapshot invalidated.`);
  }

  let approvals = null;
  if (!approvalsRes.ok) {
    unknownFields.push('approvals');
    diagnostics.push(`Approvals unavailable (${approvalsRes.reason}).`);
  } else if (typeof approvalsRes.data?.approved !== 'boolean' && typeof approvalsRes.data?.approvals_left !== 'number') {
    unknownFields.push('approvals');
    diagnostics.push('Approval data shape unsupported on this GitLab tier/endpoint.');
  } else {
    approvals = {
      approved: Boolean(approvalsRes.data.approved),
      approvalsLeft: typeof approvalsRes.data.approvals_left === 'number' ? approvalsRes.data.approvals_left : null,
      approvalsRequired: typeof approvalsRes.data.approvals_required === 'number' ? approvalsRes.data.approvals_required : null,
    };
  }

  let pipeline = null;
  if (!pipelinesRes.ok) {
    unknownFields.push('pipeline');
    diagnostics.push(`Pipelines unavailable (${pipelinesRes.reason}).`);
  } else {
    if (pipelinesRes.partialPagination) {
      unknownFields.push('pipeline_pagination');
      diagnostics.push('Pipeline listing was partially paginated; later pages were not fetched.');
    }
    const list = Array.isArray(pipelinesRes.data) ? pipelinesRes.data : [];
    const latest = list[0] || null;
    if (!latest) {
      unknownFields.push('pipeline');
      diagnostics.push('No pipeline found for this MR.');
    } else if (initialHeadSha && latest.sha && latest.sha !== initialHeadSha) {
      unknownFields.push('pipeline');
      diagnostics.push(`Latest pipeline SHA (${latest.sha}) is stale relative to MR HEAD (${initialHeadSha}).`);
      pipeline = { id: latest.id, status: latest.status, sha: latest.sha, stale: true };
    } else {
      pipeline = { id: latest.id, status: latest.status, sha: latest.sha || null, stale: false };
    }
  }

  const snapshotValid = !headVerifyFailed && !headMoved && Boolean(initialHeadSha) && Boolean(finalHeadSha);
  const status = headVerifyFailed || !finalHeadSha
    ? 'head_verification_failed'
    : (headMoved ? 'snapshot_invalidated_head_moved' : (snapshotValid ? 'observed' : 'incomplete'));

  return {
    command: 'observe gitlab',
    ok: snapshotValid,
    status,
    readOnly: true,
    observations: {
      host,
      project,
      iid,
      state: mr.state || 'unknown',
      targetBranch: mr.target_branch || null,
      sourceBranch: mr.source_branch || null,
      headSha: initialHeadSha,
      draft: Boolean(mr.draft || mr.work_in_progress),
      hasConflicts: typeof mr.has_conflicts === 'boolean' ? mr.has_conflicts : null,
      approvals,
      pipeline,
      snapshotValid,
      credentialForwarded: Boolean(headers['PRIVATE-TOKEN']),
    },
    unknownFields,
    diagnostics,
  };
}

module.exports = {
  validateGitLabArgs,
  buildTrustedHeaders,
  observeGitLabMr,
};
