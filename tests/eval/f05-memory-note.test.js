'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { writeMemoryNote, readMemoryNote, resolveNotePath } = require('../../lib/memory-note');

function makeTempVault(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('F05 default off, read-only, and non-meaningful events create no files', () => {
  const vault = path.join(makeTempVault('factory-mem-off-'), 'My Vault With Spaces');
  const r1 = writeMemoryNote({ enabled: false, vaultDir: vault, project: 'p1', initiative: 'i1', trigger: 'transition', body: '# Note' });
  const r2 = writeMemoryNote({ enabled: true, readOnly: true, vaultDir: vault, project: 'p1', initiative: 'i1', trigger: 'transition', body: '# Note' });
  const r3 = writeMemoryNote({ enabled: true, vaultDir: vault, project: 'p1', initiative: 'i1', trigger: 'heartbeat', body: '# Note' });
  assert.equal(r1.written, false);
  assert.equal(r2.written, false);
  assert.equal(r3.written, false);
  assert.equal(fs.existsSync(vault), false);
});

test('F05 writes idempotently in vault with spaces and separates duplicate initiative names across projects', () => {
  const vault = path.join(makeTempVault('factory-mem-spaces-'), 'Obsidian Vault Notes');
  const first = writeMemoryNote({
    enabled: true,
    vaultDir: vault,
    project: 'alpha',
    initiative: 'release-v3',
    trigger: 'transition',
    body: '# Handoff\n- Goal: Ship alpha',
  });
  assert.equal(first.written, true);

  // Repeated identical input leaves note unchanged
  const repeat = writeMemoryNote({
    enabled: true,
    vaultDir: vault,
    project: 'alpha',
    initiative: 'release-v3',
    trigger: 'transition',
    body: '# Handoff\n- Goal: Ship alpha',
  });
  assert.equal(repeat.written, false);
  assert.equal(repeat.reason, 'unchanged');

  // Same initiative name in different project creates distinct file
  const otherProj = writeMemoryNote({
    enabled: true,
    vaultDir: vault,
    project: 'beta',
    initiative: 'release-v3',
    trigger: 'decision',
    body: '# Handoff\n- Goal: Ship beta',
  });
  assert.equal(otherProj.written, true);
  assert.notEqual(first.path, otherProj.path);

  const readBack = readMemoryNote(vault, 'alpha', 'release-v3');
  assert.equal(readBack.managed, true);
  assert.equal(readBack.project, 'alpha');
  assert.match(readBack.body, /Ship alpha/);
});

test('F05 preserves manual edits and rejects unowned file collisions, traversal, and secrets', () => {
  const vault = makeTempVault('factory-mem-safety-');
  const created = writeMemoryNote({
    enabled: true,
    vaultDir: vault,
    project: 'proj',
    initiative: 'init',
    trigger: 'transition',
    body: '- State: step 1',
  });
  assert.equal(created.written, true);

  // Simulate manual user edit
  fs.appendFileSync(created.path, '\n- User manual note: keep this\n', 'utf8');
  const afterManual = writeMemoryNote({
    enabled: true,
    vaultDir: vault,
    project: 'proj',
    initiative: 'init',
    trigger: 'transition',
    body: '- State: step 2',
  });
  assert.equal(afterManual.written, false);
  assert.equal(afterManual.reason, 'manual_edit_preserved');
  assert.match(fs.readFileSync(created.path, 'utf8'), /User manual note/);

  // Unowned file collision
  const { targetPath: unownedPath } = resolveNotePath(vault, 'proj', 'unowned');
  fs.writeFileSync(unownedPath, '# My private note\n', 'utf8');
  assert.throws(() => writeMemoryNote({
    enabled: true,
    vaultDir: vault,
    project: 'proj',
    initiative: 'unowned',
    trigger: 'transition',
    body: '- State: overwrite attempt',
  }), /unowned/i);

  // Traversal rejection
  assert.throws(() => writeMemoryNote({
    enabled: true,
    vaultDir: vault,
    project: '../escape',
    initiative: 'init',
    trigger: 'transition',
    body: '- State: bad',
  }), /traversal/i);

  // Secret & raw diff rejection
  assert.throws(() => writeMemoryNote({
    enabled: true,
    vaultDir: vault,
    project: 'proj',
    initiative: 'sec',
    trigger: 'blocker',
    body: 'Token: ghp_1234567890abcdefghij123456',
  }), /prohibited content/i);
});
