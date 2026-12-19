'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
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

test('F10 preflight reports git repo state cleanly and reports non-repository state explicitly', () => {
  const inRepo = runCli(['preflight', '--json']);
  assert.equal(inRepo.status, 0);
  const parsed = JSON.parse(inRepo.stdout);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.observations.isGitRepo, true);
  assert.ok(parsed.observations.headSha);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-nogit-'));
  const nonRepo = runPreflight({ cwd: tmpDir });
  assert.equal(nonRepo.ok, false);
  assert.equal(nonRepo.status, 'not_a_git_repository');
  assert.ok(nonRepo.unknownFields.includes('headSha'));
});

test('F10 summarize preserves nonzero exit code, finds middle causal diagnostic, redacts secrets, and bounds large streams', () => {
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

  // Bounded stream truncation and unrecognized log -> unknown
  const huge = 'x'.repeat(300 * 1024);
  const trunc = summarizeText(huge, { exitCode: 1, maxBytes: 1024 });
  assert.equal(trunc.observations.truncated, true);
  assert.equal(trunc.classification, 'unknown');
  assert.ok(trunc.unknownFields.includes('firstCausalDiagnostic'));

  // Malformed exit-code option rejected with usage error
  const bad = runCli(['summarize', '--exit-code', '999', '--json'], { input: '' });
  assert.notEqual(bad.status, 0);
  assert.equal(JSON.parse(bad.stdout).ok, false);
});
