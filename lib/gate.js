'use strict';

const { execFileSync } = require('node:child_process');
const { githubRepository, readPullRequest, mergePullRequest } = require('./github');
const { POLICY_FILE, loadPolicy, protectedPaths, initPolicy } = require('./policy');

function command(executable, args, cwd) {
  try {
    return execFileSync(executable, args, {
      cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1' },
    });
  } catch {
    throw new Error(`${executable} ${args[0]} failed.`);
  }
}

function gitRunner(cwd) {
  return args => command('git', args, cwd);
}

const splitPaths = output => output.split('\0').filter(Boolean).sort();
const testFile = /(?:^|\/)(?:__tests__|tests?|spec|__snapshots__)\/|\.(?:test|spec)\.[^/]+$/i;
const gateConfig = /(?:^|\/)(?:\.(?:eslint|oxlint|mocha)rc(?:\.[^/]+)?|(?:eslint|oxlint|jest|vitest|playwright|cypress|prettier|biome|tsconfig)(?:\.[^/]+)?\.(?:[cm]?[jt]s|jsonc?|ya?ml)|pytest\.ini|tox\.ini|pyproject\.toml|\.gitlab-ci\.yml|\.circleci\/config\.yml)$/i;
const skip = /\.\s*skip\s*\(|\b(?:xit|xdescribe|xtest)\s*\(/;

function integrityFindings(git, range, paths) {
  const findings = [];
  const deleted = new Set(splitPaths(git(['diff', '--no-renames', '--diff-filter=D', '--name-only', '-z', range, '--'])));
  for (const file of paths) {
    if (file.startsWith('.github/workflows/') || gateConfig.test(file) || /(?:^|\/)\.gitattributes$/.test(file)) {
      findings.push({ file, kind: 'gate-configuration-changed' });
    }
    if (deleted.has(file) && testFile.test(file)) findings.push({ file, kind: 'test-file-deleted' });
    if (file === POLICY_FILE) continue;
    if (/(?:^|\/)package\.json$/.test(file)) {
      const [before, after] = range.split('..');
      const readScripts = sha => {
        const exists = git(['--literal-pathspecs', 'ls-tree', '-z', sha, '--', file]);
        return exists ? JSON.parse(git(['show', `${sha}:${file}`])).scripts || {} : {};
      };
      try {
        const previous = readScripts(before);
        const current = readScripts(after);
        if (Object.entries(previous).some(([key, value]) => current[key] !== value) ||
            Object.keys(current).some(key => /test|lint|check|verify|coverage/i.test(key) && !Object.hasOwn(previous, key))) {
          findings.push({ file, kind: 'package-gate-changed' });
        }
      } catch {
        findings.push({ file, kind: 'package-gate-unreadable' });
      }
    }
    if (deleted.has(file)) continue;
    const patch = git(['--literal-pathspecs', 'diff', '--no-ext-diff', '--no-textconv',
      '--no-renames', '--unified=0', range, '--', file]);
    let line = null;
    for (const row of patch.split('\n')) {
      const hunk = /^@@ .* \+(\d+)(?:,\d+)? @@/.exec(row);
      if (hunk) line = Number(hunk[1]);
      else if (line !== null && row.startsWith('+')) {
        if (skip.test(row.slice(1))) findings.push({ file, line, kind: 'skipped-test-added' });
        line++;
      }
    }
  }
  return findings;
}

function evaluateGate({ cwd = process.cwd(), base, pr, gh = args => command('gh', args, cwd) } = {}) {
  const git = gitRunner(cwd);
  const reasons = [];
  const add = (level, code, detail) => reasons.push({ level, code, ...detail });
  const candidate = { base };
  let policy;
  let hosted;
  let repo;
  try {
    candidate.head = git(['rev-parse', '--verify', 'HEAD^{commit}']).trim();
    candidate.dirty = splitPaths(git(['status', '--porcelain=v1', '-z', '--untracked-files=all']));
    if (candidate.dirty.length) add('blocked', 'DIRTY_WORKTREE');
    if (!base) {
      const defaultRef = /^ref: refs\/heads\/([^\t]+)\tHEAD$/m.exec(
        git(['ls-remote', '--symref', 'origin', 'HEAD']));
      if (!defaultRef) throw new Error('Origin default branch is unavailable.');
      base = defaultRef[1];
      candidate.base = base;
    }
    const remoteRef = `refs/heads/${base}`;
    git(['check-ref-format', remoteRef]);
    const tracking = `refs/remotes/origin/${base}`;
    git(['fetch', '--no-tags', '--no-recurse-submodules', 'origin', `+${remoteRef}:${tracking}`]);
    candidate.baseSha = git(['rev-parse', '--verify', `${tracking}^{commit}`]).trim();
    candidate.mergeBase = git(['merge-base', candidate.baseSha, candidate.head]).trim();
    candidate.behind = Number(git(['rev-list', '--count', `${candidate.mergeBase}..${candidate.baseSha}`]).trim());
    const range = `${candidate.mergeBase}..${candidate.head}`;
    candidate.paths = splitPaths(git(['diff', '--no-renames', '--name-only', '-z', range, '--']));
    if (!candidate.paths.length) add('blocked', 'EMPTY_DIFF');
    if (candidate.paths.includes(POLICY_FILE)) add('blocked', 'POLICY_CHANGED', { paths: [POLICY_FILE] });
    if (candidate.behind) {
      const basePaths = new Set(splitPaths(git(['log', '--format=', '--name-only', '-z', '--no-renames',
        '--diff-merges=first-parent', `${candidate.mergeBase}..${candidate.baseSha}`, '--'])));
      const paths = candidate.paths.filter(file => basePaths.has(file));
      if (paths.length) add('blocked', 'BEHIND_BASE_OVERLAP', { paths });
    }
    try {
      policy = loadPolicy(git, candidate.baseSha);
    } catch {
      add('blocked', 'INVALID_TRUSTED_POLICY');
    }
    if (policy) {
      const paths = protectedPaths(candidate.paths, policy);
      if (paths.length) add('blocked', 'HUMAN_REVIEW_REQUIRED', { paths });
      if (policy.delivery.requireGateIntegrity) {
        const findings = integrityFindings(git, range, candidate.paths);
        if (findings.length) add('blocked', 'GATE_INTEGRITY', { findings });
      }
      if (policy.delivery.mode === 'observe' || policy.delivery.maximumBoundary !== 'merge') {
        add('observe-only', 'POLICY_CAPS_DELIVERY_AT_PR');
      }
    }
  } catch {
    add('unverified', 'GIT_EVIDENCE_UNAVAILABLE');
  }

  if (policy) {
    try {
      repo = githubRepository(git(['config', '--get', 'remote.origin.url']).trim());
      const branch = pr ? null : git(['branch', '--show-current']).trim();
      hosted = readPullRequest(gh, { repo, pr, branch, base, requireGreenCI: policy.delivery.requireGreenCI });
      if (!hosted.open || hosted.draft) add('blocked', 'PR_NOT_OPEN_AND_READY');
      if (hosted.head !== candidate.head) add('blocked', 'PR_HEAD_MISMATCH');
      if (hosted.base !== base) add('blocked', 'PR_BASE_MISMATCH');
      else if (hosted.baseSha !== candidate.baseSha) add('unverified', 'PR_BASE_MOVED');
      if (hosted.mergeable == null || !hosted.mergeState || hosted.mergeState === 'UNKNOWN') {
        add('unverified', 'MERGEABILITY_UNAVAILABLE');
      } else if (!hosted.mergeable || hosted.mergeState !== 'CLEAN') {
        add('blocked', 'NATIVE_MERGE_GATE', { state: hosted.mergeState });
      }
      if (hosted.changesRequested || hosted.reviewDecision === 'CHANGES_REQUESTED' ||
          (policy.delivery.requireCurrentReview &&
            (!hosted.approved || hosted.reviewDecision === 'REVIEW_REQUIRED'))) {
        add('blocked', 'CURRENT_REVIEW_REQUIRED');
      }
      if (policy.delivery.requireGreenCI) {
        if (!hosted.hasCI) add('unverified', 'NO_HEAD_CI');
        else if (!hosted.greenCI) add('blocked', 'HEAD_CI_NOT_GREEN');
      }
    } catch {
      add('unverified', 'GITHUB_EVIDENCE_UNAVAILABLE');
    }
  }
  const verdict = ['blocked', 'unverified', 'observe-only'].find(level =>
    reasons.some(reason => reason.level === level)) || 'eligible';
  return { ok: verdict === 'eligible' || verdict === 'observe-only', verdict, candidate, policy, repository: repo, pr: hosted, reasons };
}

function mergeCandidate({ sha, cwd = process.cwd(), gh = args => command('gh', args, cwd), ...options }) {
  const result = evaluateGate({ ...options, cwd, gh });
  if (result.verdict !== 'eligible' || result.candidate.head !== sha) {
    const reasons = [...result.reasons];
    if (result.candidate.head !== sha) reasons.push({ level: 'blocked', code: 'EXPECTED_SHA_MISMATCH' });
    return { ...result, ok: false, verdict: reasons.some(reason => reason.level === 'blocked') ? 'blocked' : result.verdict, reasons };
  }
  try {
    const upstream = gitRunner(cwd)(['ls-remote', '--exit-code', 'origin', `refs/heads/${result.candidate.base}`]);
    if (upstream.split('\t')[0] !== result.candidate.baseSha) {
      return { ...result, ok: false, verdict: 'unverified', reasons: [{ level: 'unverified', code: 'PR_BASE_MOVED' }] };
    }
    const mergeSha = mergePullRequest(gh, result.repository, result.pr.number, sha);
    return { ...result, merged: true, mergeSha };
  } catch {
    return { ...result, ok: false, verdict: 'unverified', reasons: [{ level: 'unverified', code: 'MERGE_NOT_CONFIRMED' }] };
  }
}

function initRepository(cwd = process.cwd()) {
  return { ok: true, policyFile: initPolicy(gitRunner(cwd)(['rev-parse', '--show-toplevel']).trim()) };
}

module.exports = { evaluateGate, mergeCandidate, initRepository, integrityFindings };
