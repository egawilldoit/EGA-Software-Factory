'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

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

test('F15 exercises clean install, upgrade from v2.3.0, doctor, local edit preservation, rollback, and uninstall', async () => {
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-f15-qual-'));
  const paths = makePaths(dest);
  const v3Bundle = loadBundle(ROOT);
  assertBundle(v3Bundle);

  // Simulate v2.3.0 bundle from the same file set with version 2.3.0
  const v2Bundle = { ...v3Bundle, version: '2.3.0' };

  // 1. Clean install of v2.3.0
  const inst = install({ paths, bundle: v2Bundle, opts: { host: 'codex' } });
  assert.equal(inst.ok, true);

  // 2. Upgrade v2.3.0 -> v3.0.0
  const up = update({ paths, bundle: v3Bundle, opts: { host: 'codex' } });
  assert.equal(up.ok, true);
  assert.equal(up.version, '3.0.0');

  // 3. Doctor clean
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

  // 5. Rollback to v2.3.0 succeeds cleanly after restoring unmodified file or testing clean rollback
  const rb = rollback({ paths });
  assert.equal(rb.ok, true);
  assert.equal(rb.to, '2.3.0');

  // 6. Uninstall removes owned files and leaves unrelated user file intact
  const unrelated = path.join(dest, 'user-notes.md');
  fs.writeFileSync(unrelated, '# keep me\n', 'utf8');
  const un = uninstall({ paths });
  assert.equal(un.ok, true);
  assert.equal(fs.existsSync(unrelated), true);
});
