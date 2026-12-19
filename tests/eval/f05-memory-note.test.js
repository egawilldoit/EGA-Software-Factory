'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { writeMemoryNote, readMemoryNote, resolveNotePath } = require('../../lib/memory-note');

const BIN = path.resolve(__dirname, '../../bin/factory.js');

function makeTempVault(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function runCli(args, input) {
  const res = spawnSync(process.execPath, [BIN, ...args], {
    input: typeof input === 'string' ? input : JSON.stringify(input),
    encoding: 'utf8',
    timeout: 10000,
  });
  let json = null;
  if (res.stdout.trim()) {
    try { json = JSON.parse(res.stdout); } catch (_) { json = null; }
  }
  return { status: res.status, stdout: res.stdout, stderr: res.stderr, json };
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
  assert.ok(first.contentHash);

  // Repeated identical input leaves note unchanged and returns current contentHash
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
  assert.equal(repeat.contentHash, first.contentHash);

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

test('F05 preserves manual edits and rejects unowned file collisions, missing/malformed metadata, traversal, and secrets', () => {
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
    expectedHash: created.contentHash,
    body: '- State: step 2',
  });
  assert.equal(afterManual.written, false);
  assert.equal(afterManual.reason, 'manual_edit_preserved');
  assert.match(fs.readFileSync(created.path, 'utf8'), /User manual note/);

  // Missing content_hash in owned file fails closed
  const { targetPath: noHashPath } = resolveNotePath(vault, 'proj', 'no-hash');
  fs.writeFileSync(noHashPath, '---\nfactory_memory: true\nschema_version: 1\nproject: "proj"\ninitiative: "no-hash"\n---\nbody\n', 'utf8');
  assert.throws(() => writeMemoryNote({
    enabled: true,
    vaultDir: vault,
    project: 'proj',
    initiative: 'no-hash',
    trigger: 'transition',
    body: '- State: overwrite attempt',
  }), /content_hash/i);

  // Malformed schema_version metadata fails closed
  const { targetPath: badSchemaPath } = resolveNotePath(vault, 'proj', 'bad-schema');
  fs.writeFileSync(badSchemaPath, '---\nfactory_memory: true\nschema_version: 99\nproject: "proj"\ninitiative: "bad-schema"\ncontent_hash: "' + 'a'.repeat(64) + '"\n---\nbody\n', 'utf8');
  assert.throws(() => writeMemoryNote({
    enabled: true,
    vaultDir: vault,
    project: 'proj',
    initiative: 'bad-schema',
    trigger: 'transition',
    body: '- State: overwrite attempt',
  }), /schema_version/i);

  // Creation with expectedHash supplied fails with conflict instead of recreating
  const missingTarget = writeMemoryNote({
    enabled: true,
    vaultDir: vault,
    project: 'proj',
    initiative: 'deleted',
    trigger: 'transition',
    expectedHash: 'b'.repeat(64),
    body: '- State: recreate attempt',
  });
  assert.equal(missingTarget.written, false);
  assert.equal(missingTarget.conflict, true);
  assert.equal(missingTarget.reason, 'concurrent_write_conflict');

  // Active lockfile blocks overlapping write
  const { targetPath: lockedPath } = resolveNotePath(vault, 'proj', 'locked');
  fs.writeFileSync(`${lockedPath}.lock`, '', 'utf8');
  const lockedWrite = writeMemoryNote({
    enabled: true,
    vaultDir: vault,
    project: 'proj',
    initiative: 'locked',
    trigger: 'transition',
    body: '- State: blocked by lock',
  });
  assert.equal(lockedWrite.written, false);
  assert.equal(lockedWrite.conflict, true);
  assert.equal(lockedWrite.reason, 'concurrent_write_conflict');
  fs.unlinkSync(`${lockedPath}.lock`);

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

test('F05 CLI enforces optimistic concurrency across two independent sessions and rejects blind overwrites', () => {
  const vault = makeTempVault('factory-mem-cli-');
  try {
    // 1. Create note A via CLI and capture hash A
    const writeA = runCli(
      ['handoff', '--write-note', '--vault', vault, '--project', 'alpha beta', '--initiative', 'sync-test', '--trigger', 'transition', '--json'],
      { initiativeId: 'sync-test', goal: 'Version A', nextAction: 'Step A' }
    );
    assert.equal(writeA.status, 0, writeA.stderr || writeA.stdout);
    assert.equal(writeA.json.memoryNote.written, true);
    const hashA = writeA.json.memoryNote.contentHash;
    assert.match(hashA, /^[a-f0-9]{64}$/);
    const notePath = writeA.json.memoryNote.path;

    // 2. Blind overwrite without expectedHash is rejected safely
    const blindOverwrite = runCli(
      ['handoff', '--write-note', '--vault', vault, '--project', 'alpha beta', '--initiative', 'sync-test', '--trigger', 'transition', '--json'],
      { initiativeId: 'sync-test', goal: 'Blind overwrite', nextAction: 'Nope' }
    );
    assert.notEqual(blindOverwrite.status, 0);
    assert.equal(blindOverwrite.json.ok, false);
    assert.equal(blindOverwrite.json.memoryNote.reason, 'expected_hash_required');
    assert.equal(blindOverwrite.json.memoryNote.currentHash, hashA);

    // 3. Session 1 writes note B using hash A via --expected-hash flag
    const writeB = runCli(
      ['handoff', '--write-note', '--vault', vault, '--project', 'alpha beta', '--initiative', 'sync-test', '--trigger', 'transition', '--expected-hash', hashA, '--json'],
      { initiativeId: 'sync-test', goal: 'Version B', nextAction: 'Step B' }
    );
    assert.equal(writeB.status, 0, writeB.stderr || writeB.stdout);
    assert.equal(writeB.json.memoryNote.written, true);
    const hashB = writeB.json.memoryNote.contentHash;
    assert.notEqual(hashB, hashA);
    const bytesB = fs.readFileSync(notePath);

    // 4. Session 2 attempts note C using stale hash A via --expected-hash flag -> conflict, note B byte-for-byte unchanged
    const staleC = runCli(
      ['handoff', '--write-note', '--vault', vault, '--project', 'alpha beta', '--initiative', 'sync-test', '--trigger', 'transition', '--expected-hash', hashA, '--json'],
      { initiativeId: 'sync-test', goal: 'Version C', nextAction: 'Step C' }
    );
    assert.notEqual(staleC.status, 0);
    assert.equal(staleC.json.ok, false);
    assert.equal(staleC.json.memoryNote.written, false);
    assert.equal(staleC.json.memoryNote.conflict, true);
    assert.equal(staleC.json.memoryNote.reason, 'concurrent_write_conflict');
    assert.equal(staleC.json.memoryNote.currentHash, hashB);
    assert.deepEqual(fs.readFileSync(notePath), bytesB);

    // 5. Retry note C using current hash B via JSON stdin expectedHash -> succeeds
    const retryC = runCli(
      ['handoff', '--write-note', '--vault', vault, '--project', 'alpha beta', '--initiative', 'sync-test', '--trigger', 'transition', '--json'],
      { initiativeId: 'sync-test', goal: 'Version C', nextAction: 'Step C', expectedHash: hashB }
    );
    assert.equal(retryC.status, 0, retryC.stderr || retryC.stdout);
    assert.equal(retryC.json.memoryNote.written, true);
    assert.match(fs.readFileSync(notePath, 'utf8'), /Version C/);

    // 6. Conflicting slug projects get distinct filenames
    const dashProj = runCli(
      ['handoff', '--write-note', '--vault', vault, '--project', 'alpha-beta', '--initiative', 'sync-test', '--trigger', 'transition', '--json'],
      { initiativeId: 'sync-test', goal: 'Dash project', nextAction: 'Keep separate' }
    );
    assert.equal(dashProj.status, 0);
    assert.notEqual(dashProj.json.memoryNote.path, notePath);
    assert.match(fs.readFileSync(notePath, 'utf8'), /Version C/);
    assert.match(fs.readFileSync(dashProj.json.memoryNote.path, 'utf8'), /Dash project/);

    // 7. Conflicting flag vs stdin expectedHash is rejected
    const mismatch = runCli(
      ['handoff', '--write-note', '--vault', vault, '--project', 'alpha beta', '--initiative', 'sync-test', '--trigger', 'transition', '--expected-hash', hashA, '--json'],
      { initiativeId: 'sync-test', goal: 'Mismatch', nextAction: 'Nope', expectedHash: hashB }
    );
    assert.notEqual(mismatch.status, 0);
    assert.equal(mismatch.json.ok, false);
  } finally {
    fs.rmSync(vault, { recursive: true, force: true });
  }
});
