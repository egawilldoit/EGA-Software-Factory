'use strict';

// F10: Local read-only repository preflight inspection.
// Never fetches, never mutates a checkout, never executes input text.

const { execFileSync } = require('child_process');
const path = require('path');

function runGit(args, cwd) {
  try {
    const out = execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 5000,
    });
    return { ok: true, stdout: out.trimEnd(), stderr: '', code: 0 };
  } catch (err) {
    if (err.code === 'ENOENT') {
      return { ok: false, missingGit: true, stdout: '', stderr: 'git executable not found', code: -1 };
    }
    return {
      ok: false,
      missingGit: false,
      stdout: (err.stdout || '').toString().trimEnd(),
      stderr: (err.stderr || '').toString().trimEnd(),
      code: typeof err.status === 'number' ? err.status : 1,
    };
  }
}

function runPreflight(options = {}) {
  const cwd = path.resolve(options.cwd || process.cwd());
  const observedAt = new Date().toISOString();
  const unknownFields = [];
  const diagnostics = [];

  const rootRes = runGit(['rev-parse', '--show-toplevel'], cwd);
  if (rootRes.missingGit) {
    return {
      command: 'preflight',
      ok: false,
      status: 'git_unavailable',
      observedAt,
      observations: {
        cwd,
        isGitRepo: false,
        gitAvailable: false,
      },
      unknownFields: ['repoRoot', 'branch', 'headSha', 'upstream', 'dirty'],
      diagnostics: ['Git executable not found in PATH.'],
    };
  }

  if (!rootRes.ok) {
    return {
      command: 'preflight',
      ok: false,
      status: 'not_a_git_repository',
      observedAt,
      observations: {
        cwd,
        isGitRepo: false,
        gitAvailable: true,
      },
      unknownFields: ['repoRoot', 'branch', 'headSha', 'upstream', 'dirty'],
      diagnostics: ['Current directory is not inside a Git repository.'],
    };
  }

  const repoRoot = rootRes.stdout.trim();
  const headRes = runGit(['rev-parse', '--verify', 'HEAD'], repoRoot);
  const headSha = headRes.ok ? headRes.stdout.trim() : null;
  if (!headSha) {
    unknownFields.push('headSha');
    diagnostics.push('Repository has no commits yet (unborn HEAD).');
  }

  const symRes = runGit(['symbolic-ref', '--quiet', '--short', 'HEAD'], repoRoot);
  const detached = !symRes.ok && Boolean(headSha);
  const branch = symRes.ok ? symRes.stdout.trim() : null;
  if (detached) {
    diagnostics.push('Repository is in detached HEAD state.');
  }

  const upstreamRes = runGit(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], repoRoot);
  const upstream = upstreamRes.ok ? upstreamRes.stdout.trim() : null;
  if (!upstream) {
    unknownFields.push('upstream');
    diagnostics.push('No upstream tracking branch configured.');
  }

  const remoteRes = runGit(['remote', 'get-url', 'origin'], repoRoot);
  const originUrl = remoteRes.ok ? remoteRes.stdout.trim() : null;
  if (!originUrl) unknownFields.push('originUrl');

  const statusRes = runGit(['status', '--porcelain=v1'], repoRoot);
  let staged = 0;
  let unstaged = 0;
  let untracked = 0;
  const changedPaths = [];

  if (statusRes.ok) {
    const lines = statusRes.stdout ? statusRes.stdout.split(/\r?\n/).filter(Boolean) : [];
    for (const line of lines) {
      const x = line[0];
      const y = line[1];
      const p = line.slice(3).trim();
      if (changedPaths.length < 50) changedPaths.push(p);
      if (x === '?' && y === '?') untracked += 1;
      else {
        if (x && x !== ' ') staged += 1;
        if (y && y !== ' ') unstaged += 1;
      }
    }
  } else {
    unknownFields.push('dirty');
  }

  const dirty = staged > 0 || unstaged > 0 || untracked > 0;

  return {
    command: 'preflight',
    ok: true,
    status: 'ok',
    observedAt,
    observations: {
      isGitRepo: true,
      gitAvailable: true,
      repoRoot,
      originUrl,
      branch,
      detached,
      headSha,
      upstream,
      dirty,
      counts: { staged, unstaged, untracked },
      changedPaths,
      changedPathsTruncated: statusRes.ok && statusRes.stdout.split(/\r?\n/).filter(Boolean).length > 50,
    },
    unknownFields,
    diagnostics,
  };
}

module.exports = {
  runPreflight,
};
