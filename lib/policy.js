'use strict';

const { execFileSync } = require('node:child_process');
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { DEFAULT_CATALOG_URL } = require('./constants');

const POLICY_FILE = '.factory.json';
const MERGE_METHODS = ['merge', 'squash', 'rebase'];
const HOST_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const DEFAULT_POLICY = {
  schemaVersion: 1,
  delivery: {
    mode: 'observe',
    maximumBoundary: 'pr',
    mergeMethod: 'merge',
    requireGreenCI: true,
    requireGateIntegrity: true,
  },
  review: { depth: 'standard', independent: true, maxRuns: 2 },
  steward: { enabled: true, maxRepairAttempts: 2 },
  catalog: { url: DEFAULT_CATALOG_URL },
  workerSelection: {
    defaultWorker: 'current-host',
    instaboxAllowedHost: 'openclaw',
    instaboxAllowedVm: 'egavm1',
  },
};

function isIdentifier(value) {
  return typeof value === 'string' && HOST_ID_PATTERN.test(value);
}

function isCatalogUrl(value) {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value) || /\s/.test(value)) return false;
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  if (url.username || url.password || url.hash) return false;
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  return url.protocol === 'https:' || (url.protocol === 'http:' && loopback);
}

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
      // Keep existing version 1 policies readable.
      if (section === 'delivery' && ['requireCurrentReview', 'requireHumanReviewPaths'].includes(key)) continue;
      const expected = defaults[key];
      let valid = false;
      if (section === 'catalog') valid = key === 'url' && isCatalogUrl(value);
      else if (section === 'workerSelection') {
        if (key === 'defaultWorker') valid = value === 'current-host';
        else if (key === 'instaboxAllowedHost' || key === 'instaboxAllowedVm') valid = isIdentifier(value);
      }
      else if (typeof expected === 'boolean') valid = typeof value === 'boolean';
      else if (typeof expected === 'number') valid = Number.isSafeInteger(value) && value >= 0;
      else if (key === 'mode') valid = ['observe', 'enforce'].includes(value);
      else if (key === 'maximumBoundary') valid = ['pr', 'merge'].includes(value);
      else if (key === 'mergeMethod') valid = MERGE_METHODS.includes(value);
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

function localCatalogUrl(cwd = process.cwd()) {
  let root = cwd;
  try {
    root = execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    }).trimEnd();
  } catch {
    // A standalone CLI invocation can use a policy file in its own directory.
  }
  let source;
  try {
    source = readFileSync(join(root, POLICY_FILE), 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return DEFAULT_CATALOG_URL;
    throw new Error(`Could not read ${POLICY_FILE}.`);
  }
  try {
    return parsePolicy(source).catalog.url;
  } catch {
    throw new Error(`Invalid ${POLICY_FILE}. Expected a version 1 policy with an optional valid catalog.url.`);
  }
}

function loadPolicy(git, baseSha) {
  return git(['ls-tree', '--name-only', baseSha, '--', POLICY_FILE]).trim()
    ? parsePolicy(git(['show', `${baseSha}:${POLICY_FILE}`]))
    : structuredClone(DEFAULT_POLICY);
}

function initPolicy(root) {
  const path = join(root, POLICY_FILE);
  writeFileSync(path, JSON.stringify(DEFAULT_POLICY, null, 2) + '\n', { flag: 'wx' });
  return path;
}

module.exports = { DEFAULT_POLICY, MERGE_METHODS, POLICY_FILE, parsePolicy, loadPolicy, initPolicy, isCatalogUrl, localCatalogUrl };
