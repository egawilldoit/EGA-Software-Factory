'use strict';

const path = require('path');

// Bundle-root relative layout. These names are part of the published contract:
// skills/<name>/SKILL.md uses ../../references, ../../docs and ../../templates,
// so skills, references, docs and templates must stay siblings under the root.
const SKILL_NAMES = [
  'factory',
  'factory-plan',
  'factory-verify',
  'factory-improve',
  'factory-ship',
  'principle-outcome-oriented-execution',
];

const EGA_PLUGIN_CORE_SKILLS = Object.freeze([
  'grill-me', 'to-spec', 'to-tickets', 'triage',
  'be-delusional', 'benchmark-checklist',
  'diagnosing-bugs', 'blast-radius',
  'codebase-design', 'improve-codebase-architecture', 'prototype', 'arena',
  'sol-loop', 'council', 'code-review', 'unslop', 'create-verification-skill',
  'full-send', 'full-stop', 'file-pr', 'pr', 'babysit-pr', 'takeover', 'modernize', 'handoff', 'correct', 'retro',
]);
const DEFAULT_CATALOG_URL = 'https://ega-plugin.a2003-2015.workers.dev/mcp';

const META_DIR = '.ega-factory';
const PRESERVED_DIR = '.factory-preserved';
const HOSTS = ['codex', 'opencode'];

const EXIT = {
  OK: 0,
  USAGE: 1,
  REFUSED: 2,
  INTEGRITY: 3,
  RECOVERY: 4,
  IO: 5,
};

function packageRoot() {
  // lib/ sits directly under the package root in the packed artifact.
  return path.resolve(__dirname, '..');
}

function defaultDestination() {
  // The bundle root lives at ~/.agents; the shared Agent Skills directory is
  // <destination>/skills (i.e. ~/.agents/skills by default).
  const home = process.env.HOME || process.env.USERPROFILE;
  if (!home) return null;
  return path.join(home, '.agents');
}

module.exports = {
  SKILL_NAMES,
  EGA_PLUGIN_CORE_SKILLS,
  DEFAULT_CATALOG_URL,
  META_DIR,
  PRESERVED_DIR,
  HOSTS,
  EXIT,
  packageRoot,
  defaultDestination,
};
