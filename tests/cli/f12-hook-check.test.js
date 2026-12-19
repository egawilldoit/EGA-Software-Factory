'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { checkChangedFile, handlePostEditHook } = require('../../lib/hook-check');

const BIN = path.resolve(__dirname, '../../bin/factory.js');

function runCli(args, options = {}) {
  return spawnSync(process.execPath, [BIN, ...args], {
    cwd: options.cwd || process.cwd(),
    input: options.input,
    encoding: 'utf8',
    timeout: 10000,
  });
}

test('F12 standalone check passes silently on clean file with spaces and catches trailing whitespace and conflict markers', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-hook-'));
  const cleanFile = path.join(root, 'file with spaces.js');
  const dirtyWs = path.join(root, 'ws.js');
  const conflict = path.join(root, 'conflict.js');

  fs.writeFileSync(cleanFile, 'const x = 1;\n', 'utf8');
  fs.writeFileSync(dirtyWs, 'const x = 1;   \n', 'utf8');
  fs.writeFileSync(conflict, '<<<<<<< HEAD\nconst a = 1;\n=======\nconst a = 2;\n>>>>>>> branch\n', 'utf8');

  assert.equal(checkChangedFile('file with spaces.js', { repoRoot: root }).ok, true);

  // CLI standalone parity: clean file exits 0 and emits silent stdout in text mode
  const cliClean = runCli(['check-file', 'file with spaces.js'], { cwd: root });
  assert.equal(cliClean.status, 0);
  assert.equal(cliClean.stdout, '');

  // CLI standalone parity: trailing whitespace exits nonzero with actionable diagnostic
  const cliDirty = runCli(['check-file', 'ws.js'], { cwd: root });
  assert.notEqual(cliDirty.status, 0);
  assert.match(cliDirty.stdout, /trailing whitespace/i);

  const wsRes = checkChangedFile('ws.js', { repoRoot: root });
  assert.equal(wsRes.ok, false);
  assert.equal(wsRes.reason, 'trailing_whitespace');

  const cfRes = checkChangedFile('conflict.js', { repoRoot: root });
  assert.equal(cfRes.ok, false);
  assert.equal(cfRes.reason, 'conflict_marker');

  // Out-of-root path rejected
  const outRes = checkChangedFile('../outside.js', { repoRoot: root });
  assert.equal(outRes.ok, false);
  assert.equal(outRes.reason, 'out_of_root');

  // Deleted/renamed file is a safe no-op
  assert.equal(checkChangedFile('renamed-away.js', { repoRoot: root }).ok, true);
});

test('F12 hook adapter is disabled by default, ignores irrelevant events, and checks file.modify when opted in', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-hook-optin-'));
  fs.writeFileSync(path.join(root, 'bad.js'), 'const y = 2;  \n', 'utf8');

  const payload = JSON.stringify({ event: 'PostToolUse', tool: 'file.modify', path: 'bad.js' });

  // Disabled by default -> no-op (both library and CLI)
  const off = handlePostEditHook(payload, { repoRoot: root, enabled: false });
  assert.equal(off.ok, true);
  assert.equal(off.ran, false);
  assert.equal(off.reason, 'hook_disabled');

  const cliOff = runCli(['hook', 'post-edit'], { cwd: root, input: payload });
  assert.equal(cliOff.status, 0);
  assert.equal(cliOff.stdout, '');

  // Irrelevant event ignored
  const other = handlePostEditHook(JSON.stringify({ event: 'PreToolUse', tool: 'bash', path: 'bad.js' }), { repoRoot: root, enabled: true });
  assert.equal(other.ok, true);
  assert.equal(other.ran, false);
  assert.equal(other.reason, 'irrelevant_event_ignored');

  // Opted-in PostToolUse file.modify catches failure (both library and CLI)
  const on = handlePostEditHook(payload, { repoRoot: root, enabled: true });
  assert.equal(on.ok, false);
  assert.equal(on.ran, true);
  assert.equal(on.reason, 'trailing_whitespace');

  const cliOn = runCli(['hook', 'post-edit', '--enable-hook'], { cwd: root, input: payload });
  assert.notEqual(cliOn.status, 0);
  assert.match(cliOn.stdout, /trailing whitespace/i);
});
