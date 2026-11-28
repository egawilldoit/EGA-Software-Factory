'use strict';

const { writeFileSync } = require('node:fs');
const { join, matchesGlob } = require('node:path');

const POLICY_FILE = '.factory.json';
const DEFAULT_POLICY = {
  schemaVersion: 1,
  delivery: {
    mode: 'observe',
    maximumBoundary: 'pr',
    requireGreenCI: true,
    requireCurrentReview: true,
    requireGateIntegrity: true,
    requireHumanReviewPaths: [POLICY_FILE, '.github/**', '**/migrations/**', '**/auth/**'],
  },
  review: { depth: 'standard', independent: true, maxRuns: 2 },
  steward: { enabled: true, maxRepairAttempts: 2 },
};

function parsePolicy(source) {
  const input = JSON.parse(source);
  if (!input || input.schemaVersion !== 1) throw new Error('Expected policy schemaVersion 1.');
  const policy = structuredClone(DEFAULT_POLICY);
  for (const [section, defaults] of Object.entries(DEFAULT_POLICY)) {
    if (section === 'schemaVersion' || !Object.hasOwn(input, section)) continue;
    const values = input[section];
    if (!values || typeof values !== 'object' || Array.isArray(values)) {
      throw new Error(`Expected an object at ${section}.`);
    }
    for (const [key, value] of Object.entries(values)) {
      const expected = defaults[key];
      let valid = false;
      if (Array.isArray(expected)) {
        valid = Array.isArray(value) && value.every(pattern =>
          typeof pattern === 'string' && pattern.length > 0 &&
          !/^[!/]|\\|(^|\/)\.\.(\/|$)/.test(pattern));
      } else if (typeof expected === 'boolean') valid = typeof value === 'boolean';
      else if (typeof expected === 'number') valid = Number.isSafeInteger(value) && value >= 0;
      else if (key === 'mode') valid = ['observe', 'enforce'].includes(value);
      else if (key === 'maximumBoundary') valid = ['pr', 'merge'].includes(value);
      else if (key === 'depth') valid = ['light', 'standard', 'deep'].includes(value);
      if (!valid) throw new Error(`Invalid policy field ${section}.${key}.`);
      policy[section][key] = value;
    }
  }
  if (Object.keys(input).some(key => !Object.hasOwn(DEFAULT_POLICY, key))) {
    throw new Error('Unknown top-level policy field.');
  }
  return policy;
}

function loadPolicy(git, baseSha) {
  return git(['ls-tree', '--name-only', baseSha, '--', POLICY_FILE]).trim()
    ? parsePolicy(git(['show', `${baseSha}:${POLICY_FILE}`]))
    : structuredClone(DEFAULT_POLICY);
}

function protectedPaths(paths, policy) {
  return paths.filter(file =>
    policy.delivery.requireHumanReviewPaths.some(pattern => matchesGlob(file, pattern)));
}

function initPolicy(root) {
  const path = join(root, POLICY_FILE);
  writeFileSync(path, JSON.stringify(DEFAULT_POLICY, null, 2) + '\n', { flag: 'wx' });
  return path;
}

module.exports = { DEFAULT_POLICY, POLICY_FILE, parsePolicy, loadPolicy, protectedPaths, initPolicy };
