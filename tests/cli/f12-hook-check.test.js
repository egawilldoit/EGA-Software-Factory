'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { checkChangedFile, handlePostEditHook } = require('../../lib/hook-check');

test('F12 standalone check passes silently on clean file with spaces and catches trailing whitespace and conflict markers', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-hook-'));
  const cleanFile = path.join(root, 'file with spaces.js');
  const dirtyWs = path.join(root, 'ws.js');
  const conflict = path.join(root, 'conflict.js');

  fs.writeFileSync(cleanFile, 'const x = 1;\n', 'utf8');
  fs.writeFileSync(dirtyWs, 'const x = 1;   \n', 'utf8');
  fs.writeFileSync(conflict, '<<<<<<< HEAD\nconst a = 1;\n=======\nconst a = 2;\n>>>>>>> branch\n', 'utf8');

  assert.equal(checkChangedFile('file with spaces.js', { repoRoot: root }).ok, true);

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

  // Disabled by default -> no-op
  const off = handlePostEditHook(payload, { repoRoot: root, enabled: false });
  assert.equal(off.ok, true);
  assert.equal(off.ran, false);
  assert.equal(off.reason, 'hook_disabled');

  // Irrelevant event ignored
  const other = handlePostEditHook(JSON.stringify({ event: 'PreToolUse', tool: 'bash', path: 'bad.js' }), { repoRoot: root, enabled: true });
  assert.equal(other.ok, true);
  assert.equal(other.ran, false);
  assert.equal(other.reason, 'irrelevant_event_ignored');

  // Opted-in PostToolUse file.modify catches failure
  const on = handlePostEditHook(payload, { repoRoot: root, enabled: true });
  assert.equal(on.ok, false);
  assert.equal(on.ran, true);
  assert.equal(on.reason, 'trailing_whitespace');
});
