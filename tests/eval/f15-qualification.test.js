'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const pkg = require('../../package.json');
const plugin = require('../../.codex-plugin/plugin.json');
const { loadBundle, assertBundle } = require('../../lib/bundle');
const { makePaths } = require('../../lib/paths');
const { install } = require('../../lib/install');
const { update } = require('../../lib/update');
const { doctor } = require('../../lib/doctor');
const { rollback } = require('../../lib/rollback');
const { uninstall } = require('../../lib/uninstall');
const { SKILL_NAMES } = require('../../lib/constants');

const ROOT = path.resolve(__dirname, '../..');
const BASELINE_TAG = 'v2.3.0';
const BASELINE_COMMIT = '5cbcd889bc45afd205c3da7e07a650bd06baf5f7';

function verifyBaselineRef(repoRoot, tag = BASELINE_TAG, expectedCommit = BASELINE_COMMIT) {
  const rev = spawnSync('git', ['rev-parse', '--verify', `refs/tags/${tag}^{commit}`], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  if (rev.status !== 0) {
    throw new Error(
      `Baseline tag ${tag} is missing or inaccessible in ${repoRoot}. ` +
      `Fetch it with: git fetch --no-tags --depth=1 origin refs/tags/${tag}:refs/tags/${tag} ` +
      `(${(rev.stderr || rev.stdout || '').trim()})`
    );
  }
  const resolved = rev.stdout.trim();
  if (resolved !== expectedCommit) {
    throw new Error(
      `Baseline tag ${tag} resolved to ${resolved}, expected ${expectedCommit}. Refusing to qualify against mismatched baseline.`
    );
  }
  return resolved;
}

test('F15 baseline ref verification fails closed on missing or mismatched baseline tag', () => {
  const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-f15-bad-baseline-'));
  try {
    execFileSync('git', ['init', '-q'], { cwd: tmpRepo });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tmpRepo });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: tmpRepo });
    fs.writeFileSync(path.join(tmpRepo, 'README.md'), 'fake\n', 'utf8');
    execFileSync('git', ['add', 'README.md'], { cwd: tmpRepo });
    execFileSync('git', ['commit', '-q', '-m', 'fake baseline'], { cwd: tmpRepo });

    // Missing tag fails clearly with fetch instructions
    assert.throws(
      () => verifyBaselineRef(tmpRepo, BASELINE_TAG, BASELINE_COMMIT),
      /missing or inaccessible/i
    );

    // Mismatched tag commit fails closed
    execFileSync('git', ['tag', BASELINE_TAG], { cwd: tmpRepo });
    assert.throws(
      () => verifyBaselineRef(tmpRepo, BASELINE_TAG, BASELINE_COMMIT),
      /expected 5cbcd889bc45afd205c3da7e07a650bd06baf5f7/i
    );
  } finally {
    fs.rmSync(tmpRepo, { recursive: true, force: true });
  }
});

test('F15 package, plugin, and built bundle share exact 3.0.0 identity and preserve five workflow skills + opt-in skill', () => {
  assert.equal(pkg.version, '3.0.0');
  assert.equal(plugin.version, '3.0.0');
  assert.equal(SKILL_NAMES.length, 6);
  assert.ok(SKILL_NAMES.includes('factory'));
  assert.ok(SKILL_NAMES.includes('factory-plan'));
  assert.ok(SKILL_NAMES.includes('factory-verify'));
  assert.ok(SKILL_NAMES.includes('factory-ship'));
  assert.ok(SKILL_NAMES.includes('factory-improve'));
  assert.ok(SKILL_NAMES.includes('principle-outcome-oriented-execution'));

  const bundle = loadBundle(ROOT);
  assertBundle(bundle);
  assert.equal(bundle.version, '3.0.0');
});

test('F15 exercises clean install of real v2.3.0 release, upgrade to v3.0.0, doctor, edit preservation, rollback to real v2.3.0, and uninstall', async () => {
  // Verify the pinned v2.3.0 Git tag resolves to the authentic baseline commit before archiving.
  verifyBaselineRef(ROOT, BASELINE_TAG, BASELINE_COMMIT);

  // Build the real v2.3.0 bundle from the pinned v2.3.0 Git tag rather than renaming v3.
  const v2Checkout = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-real-v230-'));
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-f15-qual-'));
  try {
    const tarPath = path.join(v2Checkout, 'v230.tar');
    execFileSync('git', ['archive', '--format=tar', `-o`, tarPath, `refs/tags/${BASELINE_TAG}`], { cwd: ROOT, stdio: 'ignore' });
    const untar = spawnSync('tar', ['-xf', tarPath, '-C', v2Checkout], { encoding: 'utf8' });
    assert.equal(untar.status, 0, `tar extract of ${BASELINE_TAG} failed: ${untar.stderr}`);

    const buildV2 = spawnSync(process.execPath, ['scripts/build-bundle.js'], { cwd: v2Checkout, encoding: 'utf8' });
    assert.equal(buildV2.status, 0, `v2.3.0 bundle build failed: ${buildV2.stderr}`);

    const v2Bundle = loadBundle(v2Checkout);
    assertBundle(v2Bundle);
    assert.equal(v2Bundle.version, '2.3.0');

    const v3Bundle = loadBundle(ROOT);
    assertBundle(v3Bundle);
    assert.equal(v3Bundle.version, '3.0.0');

    // Prove the two bundles genuinely differ (e.g. skills/factory/SKILL.md was streamlined in v3)
    const v2SkillBytes = fs.readFileSync(path.join(v2Checkout, 'bundle', 'files', 'skills', 'factory', 'SKILL.md'), 'utf8');
    const v3SkillBytes = fs.readFileSync(path.join(ROOT, 'bundle', 'files', 'skills', 'factory', 'SKILL.md'), 'utf8');
    assert.notEqual(v2SkillBytes, v3SkillBytes, 'v2.3.0 and v3.0.0 bundles must have distinct content');

    const paths = makePaths(dest);

    // 1. Clean install of real v2.3.0
    const inst = install({ paths, bundle: v2Bundle, opts: { host: 'codex' } });
    assert.equal(inst.ok, true);
    assert.equal(fs.readFileSync(path.join(paths.skillsRoot, 'factory', 'SKILL.md'), 'utf8'), v2SkillBytes);

    // 2. Upgrade real v2.3.0 -> v3.0.0
    const up = update({ paths, bundle: v3Bundle, opts: { host: 'codex' } });
    assert.equal(up.ok, true);
    assert.equal(up.installed, '2.3.0');
    assert.equal(up.version, '3.0.0');
    assert.equal(fs.readFileSync(path.join(paths.skillsRoot, 'factory', 'SKILL.md'), 'utf8'), v3SkillBytes);

    // 3. Doctor clean on upgraded v3.0.0
    const doc = await doctor(paths, {});
    assert.equal(doc.ok, true);
    assert.equal(doc.registration.ok, true);
    assert.equal(doc.integrity.ok, true);
    assert.equal(doc.references.ok, true);

    // 4. Local edit blocks update and is preserved unchanged
    const skillFile = path.join(paths.skillsRoot, 'factory', 'SKILL.md');
    fs.appendFileSync(skillFile, '\n<!-- local user customization -->\n', 'utf8');
    assert.throws(() => update({ paths, bundle: v3Bundle, opts: {} }));
    assert.match(fs.readFileSync(skillFile, 'utf8'), /local user customization/);

    // 5. Rollback to real v2.3.0 restores authentic v2.3.0 content
    const rb = rollback({ paths });
    assert.equal(rb.ok, true);
    assert.equal(rb.from, '3.0.0');
    assert.equal(rb.to, '2.3.0');
    assert.equal(fs.readFileSync(skillFile, 'utf8'), v2SkillBytes);

    // 6. Uninstall removes owned files and leaves unrelated user file intact
    const unrelated = path.join(dest, 'user-notes.md');
    fs.writeFileSync(unrelated, '# keep me\n', 'utf8');
    const un = uninstall({ paths });
    assert.equal(un.ok, true);
    assert.equal(fs.existsSync(unrelated), true);
  } finally {
    fs.rmSync(v2Checkout, { recursive: true, force: true });
    fs.rmSync(dest, { recursive: true, force: true });
  }
});
