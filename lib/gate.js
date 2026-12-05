'use strict';

const { execFileSync } = require('node:child_process');
const { githubRepository, readPullRequest, mergePullRequest } = require('./github');
const { POLICY_FILE, loadPolicy, initPolicy } = require('./policy');

function sanitizeErrorDetail(value) {
  if (!value) return null;
  const text = String(value).replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, 240) : null;
}

function command(executable, args, cwd) {
  try {
    return execFileSync(executable, args, {
      cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1' },
    });
  } catch (cause) {
    const detail = sanitizeErrorDetail(cause?.stderr || cause?.message);
    const err = new Error(`${executable} ${args[0]} failed.`);
    if (detail) err.detail = detail;
    throw err;
  }
}

function gitRunner(cwd) {
  return args => command('git', args, cwd);
}

const isPolicyFile = file => file.toLowerCase() === POLICY_FILE.toLowerCase();
const splitPaths = output => output.split('\0').filter(Boolean).sort();
const testFile = /(?:^|\/)(?:__tests__|tests?|spec|__snapshots__)\/|\.(?:test|spec)\.[^/]+$|(?:^|\/)(?:test_[^/]+|[^/]+_test)\.(?:py|go|rb|rs|[cm]?[jt]sx?)$/i;
const gateScript = key => /test|lint|check|verify|coverage/i.test(key);
const lifecycleTarget = key => /^(?:pre|post)(.+)$/.exec(key)?.[1] ?? null;
const gateConfig = /(?:^|\/)(?:\.(?:eslint|oxlint|mocha)rc(?:\.[^/]+)?|(?:eslint|oxlint|jest|vitest|playwright|cypress|prettier|biome|tsconfig)(?:\.[^/]+)?\.(?:[cm]?[jt]s|jsonc?|ya?ml)|pytest\.ini|tox\.ini|pyproject\.toml|\.gitlab-ci\.yml|\.circleci\/config\.yml)$/i;
const skip = /\.\s*(?:skip|only)\s*\(|\b(?:xit|xdescribe|xtest|fit|fdescribe)\s*\(|@pytest\.mark\.skip\b|\bunittest\.skip\b|\bt\.Skip(?:f|Now)?\s*\(|#\[\s*ignore\b/;

function integrityFindings(git, range, paths) {
  const findings = [];
  const deleted = new Set(splitPaths(git(['diff', '--no-renames', '--diff-filter=D', '--name-only', '-z', range, '--'])));
  for (const file of paths) {
    if (file.startsWith('.github/workflows/') || gateConfig.test(file) || /(?:^|\/)\.gitattributes$/.test(file)) {
      findings.push({ file, kind: 'gate-configuration-changed' });
    }
    if (deleted.has(file) && testFile.test(file)) findings.push({ file, kind: 'test-file-deleted' });
    if (isPolicyFile(file)) continue;
    if (/(?:^|\/)package\.json$/.test(file)) {
      const [before, after] = range.split('..');
      const readScripts = sha => {
        const exists = git(['--literal-pathspecs', 'ls-tree', '-z', sha, '--', file]);
        return exists ? JSON.parse(git(['show', `${sha}:${file}`])).scripts || {} : {};
      };
      try {
        const previous = readScripts(before);
        const current = readScripts(after);
        // Flag modifications or removals of existing scripts, plus new pre/post
        // hooks attached to an existing gate script, without blocking independent new scripts.
        const modified = Object.entries(previous).some(([key, value]) => current[key] !== value);
        const hooksExistingGate = Object.keys(current).some(key => {
          if (Object.hasOwn(previous, key)) return false;
          const target = lifecycleTarget(key);
          return Boolean(target && Object.hasOwn(previous, target) && gateScript(target));
        });
        if (modified || hooksExistingGate) {
          findings.push({ file, kind: 'package-gate-changed' });
        }
      } catch {
        findings.push({ file, kind: 'package-gate-unreadable' });
      }
    }
    if (deleted.has(file) || !testFile.test(file)) continue;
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
    if (candidate.paths.some(isPolicyFile)) add('blocked', 'POLICY_CHANGED', { paths: [POLICY_FILE] });
    if (candidate.behind) {
      const basePaths = new Set(splitPaths(git(['log', '--format=', '--name-only', '-z', '--no-renames',
        '--diff-merges=first-parent', `${candidate.mergeBase}..${candidate.baseSha}`, '--'])));
      const paths = candidate.paths.filter(file => basePaths.has(file));
      if (paths.length) add('blocked', 'BEHIND_BASE_OVERLAP', { paths });
    }
    try {
      policy = loadPolicy(git, candidate.baseSha);
    } catch (err) {
      add('blocked', 'INVALID_TRUSTED_POLICY', { detail: sanitizeErrorDetail(err?.detail || err?.message) });
    }
    if (policy) {
      if (policy.delivery.requireGateIntegrity) {
        const findings = integrityFindings(git, range, candidate.paths);
        if (findings.length) add('blocked', 'GATE_INTEGRITY', { findings });
      }
      if (policy.delivery.mode === 'observe' || policy.delivery.maximumBoundary !== 'merge') {
        add('observe-only', 'POLICY_CAPS_DELIVERY_AT_PR');
      }
    }
  } catch (err) {
    add('unverified', 'GIT_EVIDENCE_UNAVAILABLE', { detail: sanitizeErrorDetail(err?.detail || err?.message) });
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
      if (policy.delivery.requireGreenCI) {
        if (!hosted.hasCI) add('unverified', 'NO_HEAD_CI');
        else if (!hosted.greenCI) add('blocked', 'HEAD_CI_NOT_GREEN');
      }
    } catch (err) {
      add('unverified', 'GITHUB_EVIDENCE_UNAVAILABLE', { detail: sanitizeErrorDetail(err?.detail || err?.message) });
    }
  }
  const verdict = ['blocked', 'unverified', 'observe-only'].find(level =>
    reasons.some(reason => reason.level === level)) || 'eligible';
  return { ok: verdict === 'eligible' || verdict === 'observe-only', verdict, candidate, policy, repository: repo, pr: hosted, reasons };
}

function mergeCandidate({ sha, mergeMethod, cwd = process.cwd(), gh = args => command('gh', args, cwd), ...options }) {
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
    const method = mergeMethod || result.policy.delivery.mergeMethod || 'merge';
    const mergeSha = mergePullRequest(gh, result.repository, result.pr.number, sha, method);
    return { ...result, merged: true, mergeSha, mergeMethod: method };
  } catch (err) {
    return {
      ...result,
      ok: false,
      verdict: 'unverified',
      reasons: [{ level: 'unverified', code: 'MERGE_NOT_CONFIRMED', detail: sanitizeErrorDetail(err?.detail || err?.message) }],
    };
  }
}

function initRepository(cwd = process.cwd()) {
  return {
    ok: true,
    policyFile: initPolicy(gitRunner(cwd)(['rev-parse', '--show-toplevel']).trim()),
    notes: [
      'delivery.* fields are enforced by the CLI; review.* and steward.* fields are advisory guidance for the agent.',
      'Configure GitHub branch protection with required status checks and up-to-date branches before enabling enforce/merge.',
    ],
  };
}

module.exports = { evaluateGate, mergeCandidate, initRepository, integrityFindings };
