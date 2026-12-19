'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');
const { runPreflight } = require('../../lib/preflight');
const { summarizeText } = require('../../lib/summarize');

const BIN = path.resolve(__dirname, '../../bin/factory.js');

function runCli(args, options = {}) {
  return spawnSync(process.execPath, [BIN, ...args], {
    cwd: options.cwd || process.cwd(),
    input: options.input,
    encoding: 'utf8',
    timeout: 10000,
  });
}

test('F10 preflight reports normal repo, detached HEAD, absent upstream, dirty tree, and non-repo without mutating files', () => {
  const inRepo = runCli(['preflight', '--json']);
  assert.equal(inRepo.status, 0);
  const parsed = JSON.parse(inRepo.stdout);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.observations.isGitRepo, true);
  assert.ok(parsed.observations.headSha);

  // Non-repository directory
  const tmpNonRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-nogit-'));
  const nonRepo = runPreflight({ cwd: tmpNonRepo });
  assert.equal(nonRepo.ok, false);
  assert.equal(nonRepo.status, 'not_a_git_repository');
  assert.ok(nonRepo.unknownFields.includes('headSha'));

  // Disposable Git repository: absent upstream, dirty tree, detached HEAD
  const dispRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-disposable-'));
  execFileSync('git', ['init'], { cwd: dispRepo, stdio: 'ignore' });
  fs.writeFileSync(path.join(dispRepo, 'a.txt'), 'hello\n', 'utf8');
  execFileSync('git', ['add', 'a.txt'], { cwd: dispRepo, stdio: 'ignore' });
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'init'], { cwd: dispRepo, stdio: 'ignore' });
  const headSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dispRepo, encoding: 'utf8' }).trim();

  // Absent upstream + untracked dirty file
  fs.writeFileSync(path.join(dispRepo, 'dirty.txt'), 'untracked\n', 'utf8');
  const dirtyRes = runPreflight({ cwd: dispRepo });
  assert.equal(dirtyRes.ok, true);
  assert.equal(dirtyRes.observations.detached, false);
  assert.equal(dirtyRes.observations.upstream, null);
  assert.ok(dirtyRes.unknownFields.includes('upstream'));
  assert.equal(dirtyRes.observations.dirty, true);
  assert.equal(dirtyRes.observations.counts.untracked, 1);
  // Verify read-only: dirty file content untouched
  assert.equal(fs.readFileSync(path.join(dispRepo, 'dirty.txt'), 'utf8'), 'untracked\n');

  // Detached HEAD
  execFileSync('git', ['checkout', '--detach', headSha], { cwd: dispRepo, stdio: 'ignore' });
  const detRes = runPreflight({ cwd: dispRepo });
  assert.equal(detRes.ok, true);
  assert.equal(detRes.observations.detached, true);
  assert.equal(detRes.observations.branch, null);
  assert.equal(detRes.observations.headSha, headSha);
});

test('F10 summarize preserves nonzero exit code, finds middle causal diagnostic, handles empty stream, redacts secrets, and bounds large streams', () => {
  const noisy = [
    ...Array.from({ length: 40 }, (_, i) => `info: build step ${i}`),
    'AssertionError [ERR_ASSERTION]: Expected 300 to equal 400 at lib/metrics.js:42',
    'debug token: ghp_1234567890abcdefghij123456',
    ...Array.from({ length: 40 }, (_, i) => `info: teardown ${i}`),
  ].join('\n');

  const res = runCli(['summarize', '--exit-code', '2', '--evidence', 'ci://job/42', '--json'], { input: noisy });
  assert.equal(res.status, 2);
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.originalExitCode, 2);
  assert.equal(parsed.observations.affectedPath, 'lib/metrics.js:42');
  assert.equal(parsed.observations.evidenceRef, 'ci://job/42');
  assert.ok(parsed.observations.firstCausalDiagnostic.lineNumber === 41);
  assert.doesNotMatch(res.stdout, /ghp_1234567890/);

  // Empty stream with exit 1 stays unknown and preserves exit 1
  const emptyFail = runCli(['summarize', '--exit-code', '1', '--json'], { input: '' });
  assert.equal(emptyFail.status, 1);
  const emptyParsed = JSON.parse(emptyFail.stdout);
  assert.equal(emptyParsed.classification, 'unknown');
  assert.ok(emptyParsed.unknownFields.includes('firstCausalDiagnostic'));

  // Bounded stream truncation and unrecognized log -> unknown
  const huge = 'x'.repeat(300 * 1024);
  const trunc = summarizeText(huge, { exitCode: 1, maxBytes: 1024 });
  assert.equal(trunc.observations.truncated, true);
  assert.equal(trunc.classification, 'unknown');
  assert.ok(trunc.unknownFields.includes('firstCausalDiagnostic'));

  // Malformed exit-code and cross-command options rejected with usage error
  const bad = runCli(['summarize', '--exit-code', '999', '--json'], { input: '' });
  assert.notEqual(bad.status, 0);
  assert.equal(JSON.parse(bad.stdout).ok, false);

  const crossOpt = runCli(['preflight', '--destination', '/tmp', '--json']);
  assert.notEqual(crossOpt.status, 0);
  assert.equal(JSON.parse(crossOpt.stdout).ok, false);
});
