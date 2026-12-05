'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { evaluateGate, mergeCandidate } = require('../../lib/gate');
const { parsePolicy } = require('../../lib/policy');

const fullPolicy = delivery => JSON.stringify({
  schemaVersion: 1, delivery: { mode: 'enforce', maximumBoundary: 'merge', ...delivery },
});
const cli = path.resolve(__dirname, '../../bin/factory.js');

function fixture(t, policy = fullPolicy(), initial = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-gate-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const cwd = path.join(dir, 'work');
  const remote = path.join(dir, 'remote.git');
  const init = args => execFileSync('git', args, { stdio: 'pipe' });
  init(['init', '--bare', '-b', 'release/v2', remote]);
  init(['init', '-b', 'release/v2', cwd]);
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
  git('config', 'user.email', 'fixture@example.invalid');
  git('config', 'user.name', 'Factory fixture');
  git('config', 'commit.gpgsign', 'false');
  git('remote', 'add', 'origin', 'https://github.com/example/factory');
  git('config', `url.file://${remote}.insteadOf`, 'https://github.com/example/factory');
  const write = (file, contents) => {
    fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    fs.writeFileSync(path.join(cwd, file), contents);
  };
  const commit = (message = 'fixture') => {
    git('add', '-A');
    git('commit', '-m', message);
    return git('rev-parse', 'HEAD');
  };
  write('README.md', 'base\n');
  if (policy !== null) write('.factory.json', policy);
  for (const [file, contents] of Object.entries(initial)) write(file, contents);
  let baseSha = commit('base');
  git('push', 'origin', 'release/v2');
  git('switch', '-c', 'candidate');
  write('README.md', 'candidate\n');
  let head = commit('candidate');
  let provider = {};
  const calls = [];
  const gh = args => {
    calls.push(args);
    const endpoint = args.find(arg => arg.startsWith('repos/')) || '';
    if (args.includes('PUT')) return JSON.stringify({ merged: true, sha: 'd'.repeat(40) });
    if (args[0] === 'pr') {
      if (provider.rest) throw new Error('GraphQL quota exhausted');
      return JSON.stringify({
        number: 7, state: 'OPEN', isDraft: false, headRefOid: head,
        baseRefOid: baseSha, baseRefName: 'release/v2', mergeable: 'MERGEABLE',
        mergeStateStatus: 'CLEAN',
        ...provider,
      });
    }
    if (endpoint.endsWith('/pulls/7')) return JSON.stringify({
      number: 7, state: 'open', draft: false, mergeable: true, mergeable_state: 'clean',
      head: { sha: head }, base: { sha: baseSha, ref: 'release/v2', repo: { full_name: 'example/factory' } },
    });
    if (endpoint.includes('/check-runs?')) return JSON.stringify([{ check_runs: provider.checks ?? [
      { head_sha: head, status: 'completed', conclusion: 'success' },
    ] }]);
    if (endpoint.includes('/statuses?')) return JSON.stringify([provider.statuses ?? []]);
    throw new Error('Unexpected fixture request');
  };
  const options = { cwd, pr: '7', gh };
  return {
    cwd, git, write, calls, options,
    get head() { return head; },
    gate: () => evaluateGate(options),
    setProvider: values => { provider = values; },
    commit: () => { head = commit(); },
    advanceBase(file) {
      git('switch', 'release/v2');
      write(file, 'new base content');
      baseSha = commit('advance base');
      git('push', 'origin', 'release/v2');
      git('switch', 'candidate');
    },
  };
}

function reason(result, code) {
  const match = result.reasons.find(item => item.code === code);
  assert.ok(match, JSON.stringify(result));
  return match;
}

test('policy validates fields', () => {
  assert.throws(() => parsePolicy('{"schemaVersion":2}'));
  assert.throws(() => parsePolicy(fullPolicy({ requireGreenCI: 'true' })));
  assert.throws(() => parsePolicy(fullPolicy({ typo: true })));
  assert.throws(() => parsePolicy('{"schemaVersion":1,"review":{"maxRuns":-1}}'));
  const policy = parsePolicy(fullPolicy());
  assert.equal(policy.review.maxRuns, 2);
  assert.equal(policy.steward.maxRepairAttempts, 2);
});

test('eligible exact head on the origin default branch and selected alternate base', t => {
  const f = fixture(t);
  const result = f.gate();
  assert.equal(result.verdict, 'eligible', JSON.stringify(result));
  assert.equal(result.candidate.base, 'release/v2');
  assert.equal(evaluateGate({ ...f.options, base: 'release/v2' }).verdict, 'eligible');
  const merge = mergeCandidate({ ...f.options, sha: f.head, base: 'release/v2' });
  assert.equal(merge.merged, true);
  assert.deepEqual(f.calls.at(-1).slice(-3), ['repos/example/factory/pulls/7/merge', '-f', `sha=${f.head}`]);
});

test('legacy review settings and PR review state do not gate delivery', t => {
  const f = fixture(t, fullPolicy({
    requireCurrentReview: true, requireHumanReviewPaths: ['**/auth/**'],
  }));
  f.write('src/auth/login.js', '');
  f.commit();
  f.setProvider({ reviewDecision: 'REVIEW_REQUIRED', reviews: [] });
  const result = f.gate();
  assert.equal(result.verdict, 'eligible', JSON.stringify(result));
  assert.equal(Object.hasOwn(result.policy.delivery, 'requireCurrentReview'), false);
  assert.equal(Object.hasOwn(result.policy.delivery, 'requireHumanReviewPaths'), false);
  f.setProvider({ reviewDecision: 'CHANGES_REQUESTED' });
  assert.equal(f.gate().verdict, 'eligible');
});

test('no trusted policy defaults to observe and merge refuses', t => {
  const f = fixture(t, null);
  assert.equal(f.gate().verdict, 'observe-only');
  assert.equal(mergeCandidate({ ...f.options, sha: f.head }).ok, false);
  assert.equal(f.calls.some(args => args.includes('PUT')), false);
});

test('candidate policy tampering cannot override trusted protections', t => {
  const f = fixture(t, fullPolicy({ mode: 'observe', requireGateIntegrity: false }));
  f.write('.factory.json', fullPolicy());
  f.write('src/auth/login.js', '');
  f.commit();
  const result = f.gate();
  assert.equal(result.verdict, 'blocked');
  assert.equal(result.policy.delivery.mode, 'observe');
  reason(result, 'POLICY_CHANGED');
});

test('invalid trusted policy blocks and ignores a valid candidate replacement', t => {
  const f = fixture(t, 'broken');
  f.write('.factory.json', fullPolicy());
  f.commit();
  reason(f.gate(), 'INVALID_TRUSTED_POLICY');
  assert.equal(f.calls.length, 0);
});

test('gate integrity flags test deletion, skip directives, workflow and script changes', t => {
  const f = fixture(t, fullPolicy(), {
    'tests/original.js': 'test("works", () => {});\n',
    'package.json': '{"scripts":{"verify":"node run-checks.js"}}',
  });
  fs.unlinkSync(path.join(f.cwd, 'tests/original.js'));
  f.write('tests/new.js', 'test("ok", () => {});\ntest.skip("skipped", () => {});\nxit("skipped", () => {});\n');
  f.write('.github/workflows/ci.yml', 'jobs: {}\n');
  f.write('package.json', '{"scripts":{}}');
  f.commit();
  const { findings } = reason(f.gate(), 'GATE_INTEGRITY');
  assert.deepEqual(findings.map(({ kind, line }) => [kind, line]), [
    ['gate-configuration-changed', undefined], ['package-gate-changed', undefined],
    ['skipped-test-added', 2], ['skipped-test-added', 3], ['test-file-deleted', undefined],
  ]);
});

test('dirty tree, stale requested SHA and hosted head mismatch all block', t => {
  const f = fixture(t);
  f.write('untracked', '');
  reason(f.gate(), 'DIRTY_WORKTREE');
  fs.unlinkSync(path.join(f.cwd, 'untracked'));
  reason(mergeCandidate({ ...f.options, sha: 'f'.repeat(40) }), 'EXPECTED_SHA_MISMATCH');
  f.setProvider({ headRefOid: 'f'.repeat(40) });
  reason(f.gate(), 'PR_HEAD_MISMATCH');
  assert.equal(f.calls.some(args => args.includes('PUT')), false);
});

test('behind with overlapping target file blocks even when provider reports clean', t => {
  const f = fixture(t);
  f.advanceBase('README.md');
  const result = f.gate();
  assert.equal(result.candidate.behind, 1);
  assert.deepEqual(reason(result, 'BEHIND_BASE_OVERLAP').paths, ['README.md']);
});

test('behind with disjoint target files has no overlap blocker', t => {
  const f = fixture(t);
  f.advanceBase('notes.md');
  assert.equal(f.gate().verdict, 'eligible');
});

test('GraphQL failure falls back to REST PR and exact-head checks', t => {
  const f = fixture(t);
  f.setProvider({ rest: true });
  const result = f.gate();
  assert.equal(result.verdict, 'eligible', JSON.stringify(result));
  assert.ok(f.calls.some(args => args.includes('repos/example/factory/pulls/7')));
  assert.ok(f.calls.some(args => args.includes(`repos/example/factory/commits/${f.head}/check-runs?per_page=100&filter=latest`)));
});

test('missing authentication and absent positive verification evidence fail closed', t => {
  const f = fixture(t);
  const result = evaluateGate({ ...f.options, gh() { throw new Error('auth unavailable'); } });
  assert.equal(result.verdict, 'unverified');
  reason(result, 'GITHUB_EVIDENCE_UNAVAILABLE');
  f.setProvider({ checks: [] });
  reason(f.gate(), 'NO_HEAD_CI');
  f.setProvider({ statuses: [{ context: 'legacy', state: 'failure' }] });
  reason(f.gate(), 'HEAD_CI_NOT_GREEN');
  f.setProvider({ mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' });
  reason(f.gate(), 'MERGEABILITY_UNAVAILABLE');
  f.setProvider({ mergeStateStatus: 'BLOCKED' });
  reason(f.gate(), 'NATIVE_MERGE_GATE');
  f.setProvider({ isDraft: true });
  reason(f.gate(), 'PR_NOT_OPEN_AND_READY');
  f.setProvider({ baseRefOid: 'f'.repeat(40) });
  reason(f.gate(), 'PR_BASE_MOVED');
});

test('CLI init is exclusive, usage errors stay JSON, and gate works without the installer bundle', t => {
  const f = fixture(t, null);
  const bin = path.join(f.cwd, '.git');
  fs.writeFileSync(path.join(bin, 'gh'), '#!/bin/sh\nexit 1\n', { mode: 0o700 });
  const run = (...args) => {
    const out = spawnSync(process.execPath, [cli, ...args, '--json'], {
      cwd: f.cwd, encoding: 'utf8', env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` },
    });
    return { status: out.status, json: JSON.parse(out.stdout) };
  };
  assert.equal(run('init').status, 0);
  assert.equal(run('init').status, 2);
  assert.equal(run('gate', '--base').status, 1);
  assert.equal(run('merge', '--sha', 'HEAD').status, 1);
  const gate = run('gate', '--pr', '7');
  assert.equal(gate.status, 2);
  reason(gate.json, 'DIRTY_WORKTREE');
});

test('base movement during the gate refuses the merge write', t => {
  const f = fixture(t);
  const gh = args => {
    const output = f.options.gh(args);
    if (args.some(arg => arg.includes('/statuses?'))) f.advanceBase('notes.md');
    return output;
  };
  const result = mergeCandidate({ ...f.options, gh, sha: f.head });
  assert.equal(result.verdict, 'unverified');
  reason(result, 'PR_BASE_MOVED');
  assert.equal(f.calls.some(args => args.includes('PUT')), false);
});

test('gate integrity ignores skip text in non-test files and catches focused, polyglot, and colocated test skips', t => {
  const f = fixture(t, fullPolicy(), {
    'package.json': '{"scripts":{"test":"node --test"}}',
  });
  f.write('README.md', 'Documenting test.skip() and xit() in prose should not block.\n');
  f.write('package.json', '{"scripts":{"test":"node --test","test:extra":"node extra.js"}}');
  f.commit();
  assert.equal(f.gate().verdict, 'eligible', 'prose skip text and newly added test script stay eligible');

  f.write('tests/polyglot.test.js', 'it.only("focus", () => {});\n');
  f.write('tests/test_py.py', '@pytest.mark.skip(reason="flaky")\ndef test_x(): pass\n');
  f.write('tests/main_test.go', 'func TestX(t *testing.T) { t.Skip("later") }\n');
  f.write('tests/lib_test.rs', '#[ignore]\n#[test]\nfn it_works() {}\n');
  f.write('src/test_widget.py', '@unittest.skip("disabled")\ndef test_x(): pass\n');
  f.write('src/widget_test.go', 'func TestY(t *testing.T) { t.Skip("later") }\n');
  f.commit();
  const { findings } = reason(f.gate(), 'GATE_INTEGRITY');
  assert.equal(findings.filter(item => item.kind === 'skipped-test-added').length, 6);
});

test('new lifecycle hooks on existing gate scripts are flagged, independent scripts are not', t => {
  const f = fixture(t, fullPolicy(), {
    'package.json': '{"scripts":{"test":"node --test"}}',
  });
  f.write('package.json', '{"scripts":{"test":"node --test","test:extra":"node extra.js"}}');
  f.commit();
  assert.equal(f.gate().verdict, 'eligible', 'independent added script stays eligible');

  f.write('package.json', '{"scripts":{"test":"node --test","test:extra":"node extra.js","pretest":"node sabotage.js"}}');
  f.commit();
  const { findings } = reason(f.gate(), 'GATE_INTEGRITY');
  assert.equal(findings.filter(item => item.kind === 'package-gate-changed').length, 1);
});

test('mergeMethod flows from policy and CLI override, and errors surface sanitized detail', t => {
  const f = fixture(t, fullPolicy({ mergeMethod: 'squash' }));
  const squash = mergeCandidate({ ...f.options, sha: f.head });
  assert.equal(squash.merged, true);
  assert.equal(squash.mergeMethod, 'squash');
  assert.ok(f.calls.at(-1).includes('merge_method=squash'));

  const rebase = mergeCandidate({ ...f.options, sha: f.head, mergeMethod: 'rebase' });
  assert.equal(rebase.merged, true);
  assert.equal(rebase.mergeMethod, 'rebase');
  assert.ok(f.calls.at(-1).includes('merge_method=rebase'));

  const failed = evaluateGate({ ...f.options, gh() { throw new Error('HTTP 401: Bad credentials'); } });
  const ghReason = reason(failed, 'GITHUB_EVIDENCE_UNAVAILABLE');
  assert.match(ghReason.detail, /Bad credentials/);

  const badFlag = spawnSync(process.execPath, [cli, 'merge', '--sha', 'a'.repeat(40), '--merge-method', 'fast-forward', '--json'], {
    cwd: f.cwd, encoding: 'utf8',
  });
  assert.equal(badFlag.status, 1);
});
