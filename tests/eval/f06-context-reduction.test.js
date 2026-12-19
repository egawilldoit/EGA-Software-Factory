'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { countPinnedTokens } = require('../../lib/metrics');

const ROOT = path.resolve(__dirname, '../..');

// Pinned v2.3.0 baseline measurements (commit 5cbcd88 / caad819) using countPinnedTokens:
const BASELINE_TOKENS = {
  'skills/factory/SKILL.md': 1478,
  'skills/factory-verify/SKILL.md': 1665,
};

test('F06 reduces routine skill context substantially while preserving startup descriptions and safety rules', () => {
  let baselineTotal = 0;
  let candidateTotal = 0;

  for (const [rel, baseTokens] of Object.entries(BASELINE_TOKENS)) {
    const body = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const candTokens = countPinnedTokens(body);
    baselineTotal += baseTokens;
    candidateTotal += candTokens;
    assert.ok(candTokens < baseTokens, `${rel} should be smaller than baseline (${candTokens} vs ${baseTokens})`);
  }

  const reductionPct = ((baselineTotal - candidateTotal) / baselineTotal) * 100;
  // Target is 35-45% reduction (or better without losing required safety contracts)
  assert.ok(reductionPct >= 35, `Expected >= 35% routine skill token reduction, got ${reductionPct.toFixed(1)}%`);

  // Verify safety, fallback, review budget, and delivery boundary rules remain intact
  const factoryText = fs.readFileSync(path.join(ROOT, 'skills/factory/SKILL.md'), 'utf8');
  const verifyText = fs.readFileSync(path.join(ROOT, 'skills/factory-verify/SKILL.md'), 'utf8');
  assert.match(factoryText, /never authorization/i);
  assert.match(factoryText, /fallback/i);
  assert.match(factoryText, /solo/);
  assert.match(verifyText, /at most two runs/i);
  assert.match(verifyText, /same-agent/);
  assert.match(verifyText, /fallback-inline/);
  assert.match(verifyText, /factory summarize --exit-code/);
});
