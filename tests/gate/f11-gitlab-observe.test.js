'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { observeGitLabMr, buildTrustedHeaders, validateGitLabArgs } = require('../../lib/gitlab');

function makeMockFetch(routes) {
  return async (url, init) => {
    assert.equal(init.method, 'GET', 'F11 must only issue read-only GET requests');
    const handler = routes(url, init);
    return {
      ok: handler.status >= 200 && handler.status < 300,
      status: handler.status,
      headers: { get: (k) => (handler.headers || {})[k.toLowerCase()] || null },
      json: async () => handler.body,
    };
  };
}

test('F11 validates arguments and never forwards credentials across hosts', () => {
  assert.throws(() => validateGitLabArgs({ project: '../bad', iid: '1' }), /--project/);
  assert.throws(() => validateGitLabArgs({ project: 'grp/proj', iid: '0' }), /--iid/);
  assert.throws(() => validateGitLabArgs({ project: 'grp/proj', iid: '1', host: 'https://evil.test' }), /Invalid or untrusted/);

  const sameHost = buildTrustedHeaders('gitlab.com', 'secret-tok', 'gitlab.com');
  assert.equal(sameHost['PRIVATE-TOKEN'], 'secret-tok');

  const otherHost = buildTrustedHeaders('evil.example.com', 'secret-tok', 'gitlab.com');
  assert.equal(otherHost['PRIVATE-TOKEN'], undefined);
});

test('F11 observes ready MR cleanly with matching pipeline and approvals', async () => {
  const fetchImpl = makeMockFetch((url) => {
    if (url.endsWith('/approvals')) return { status: 200, body: { approved: true, approvals_left: 0, approvals_required: 1 } };
    if (url.includes('/pipelines')) return { status: 200, body: [{ id: 901, status: 'success', sha: 'sha_head_1' }] };
    return { status: 200, body: { state: 'opened', target_branch: 'main', source_branch: 'feat/x', draft: false, has_conflicts: false, diff_refs: { head_sha: 'sha_head_1' } } };
  });

  const res = await observeGitLabMr({ project: 'trackgym101/gymsas', iid: '327', host: 'gitlab.com', fetchImpl, token: null });
  assert.equal(res.ok, true);
  assert.equal(res.readOnly, true);
  assert.equal(res.observations.headSha, 'sha_head_1');
  assert.equal(res.observations.approvals.approved, true);
  assert.equal(res.observations.pipeline.stale, false);
  assert.deepEqual(res.unknownFields, []);
});

test('F11 invalidates snapshot when HEAD moves during collection and reports field-specific unknowns', async () => {
  let mrCalls = 0;
  const fetchImpl = makeMockFetch((url) => {
    if (url.endsWith('/approvals')) return { status: 403, body: {} };
    if (url.includes('/pipelines')) {
      return {
        status: 200,
        headers: { 'x-next-page': '2' },
        body: [{ id: 900, status: 'success', sha: 'sha_older' }],
      };
    }
    mrCalls += 1;
    const sha = mrCalls === 1 ? 'sha_before' : 'sha_after';
    return { status: 200, body: { state: 'opened', target_branch: 'main', draft: true, has_conflicts: true, diff_refs: { head_sha: sha } } };
  });

  const res = await observeGitLabMr({ project: 'grp/repo', iid: '12', host: 'gitlab.com', fetchImpl, token: null });
  assert.equal(res.ok, false);
  assert.equal(res.status, 'snapshot_invalidated_head_moved');
  assert.equal(res.observations.snapshotValid, false);
  assert.ok(res.unknownFields.includes('approvals'));
  assert.ok(res.unknownFields.includes('pipeline_pagination'));
  assert.ok(res.unknownFields.includes('pipeline'));
});
