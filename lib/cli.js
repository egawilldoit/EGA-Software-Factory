'use strict';

const pkg = require('../package.json');
const { HOSTS, EXIT, packageRoot } = require('./constants');
const { usage, refuse } = require('./errors');
const { loadBundle, assertBundle } = require('./bundle');
const { resolveDestination, makePaths, hostHint } = require('./paths');
const { install } = require('./install');
const { update } = require('./update');
const { doctor } = require('./doctor');
const { rollback } = require('./rollback');
const { uninstall } = require('./uninstall');

const { evaluateGate, mergeCandidate, initRepository } = require('./gate');
const { MERGE_METHODS, isCatalogUrl } = require('./policy');
const { runPreflight } = require('./preflight');
const { summarizeText, readBoundedStream, MAX_BYTES_DEFAULT } = require('./summarize');
const { observeGitLabMr } = require('./gitlab');
const { checkChangedFile, handlePostEditHook } = require('./hook-check');

const DELIVERY_COMMANDS = ['init', 'gate', 'merge'];
const INSTALLER_COMMANDS = ['install', 'update', 'doctor', 'rollback', 'uninstall'];
const AUTOMATION_COMMANDS = ['preflight', 'summarize', 'observe', 'check-file', 'hook'];

const COMMANDS = [...INSTALLER_COMMANDS, ...DELIVERY_COMMANDS, ...AUTOMATION_COMMANDS];

function parse(argv) {
  const opts = {
    destination: null,
    host: null,
    mergeMethod: null,
    exitCode: null,
    evidence: null,
    project: null,
    iid: null,
    enableHook: false,
    json: false,
    help: false,
    version: false,
  };
  const positional = [];
  let error = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') opts.json = true;
    else if (arg === '--check-catalog') opts.checkCatalog = true;
    else if (arg === '--enable-hook') opts.enableHook = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--version' || arg === '-V') opts.version = true;
    else if (/^--(?:destination|host|pr|base|sha|merge-method|catalog-url|exit-code|evidence|project|iid)(?:=|$)/.test(arg)) {
      const [option, ...inline] = arg.split('=');
      const value = inline.length ? inline.join('=') : argv[i + 1];
      if (value !== undefined && (inline.length || !value.startsWith('-'))) {
        const key = option.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        opts[key] = value;
        if (!inline.length) i++;
      } else error ??= usage(`${option} requires a value.`);
    }
    else if (arg.startsWith('-')) error ??= usage(`Unknown option: ${arg}`);
    else positional.push(arg);
  }
  const command = positional.shift() || null;
  if (opts.host && command !== 'observe' && !HOSTS.includes(opts.host)) {
    error ??= usage(`Unsupported --host ${opts.host}. Use one of: ${HOSTS.join(', ')}.`);
  }
  if (opts.mergeMethod && !MERGE_METHODS.includes(opts.mergeMethod)) {
    error ??= usage(`Unsupported --merge-method ${opts.mergeMethod}. Use one of: ${MERGE_METHODS.join(', ')}.`);
  }
  if (opts.catalogUrl && !isCatalogUrl(opts.catalogUrl)) {
    error ??= usage('--catalog-url requires an HTTPS URL (HTTP is allowed for loopback only).');
  }
  return { command, extra: positional, opts, error };
}

function helpText() {
  return [
    `@egawilldoit/factory ${pkg.version}`,
    '',
    'Usage: factory <command> [options]',
    '',
    'Commands:',
    '  install     Install the bundled skills into the shared Agent Skills directory',
    '  update      Update an owned installation using this package\'s bundle',
    '  doctor      Report registration, integrity and reference resolution',
    '  rollback    Restore the single previous working bundle',
    '  init        Write a starter observe-mode policy at the Git repository root',
    '  gate        Evaluate the current Git HEAD and GitHub PR against trusted policy',
    '  merge       Re-evaluate the gate and merge with an exact expected head SHA',
    '  preflight   Inspect local Git repository state without network or mutations',
    '  summarize   Summarize bounded failure output from stdin while preserving exit code',
    '  observe     Observe read-only provider delivery evidence (e.g. observe gitlab)',
    '  check-file  Run bounded standalone changed-file validation on an in-root path',
    '  hook        Run an explicit opt-in portable hook adapter (e.g. hook post-edit)',
    '  uninstall   Remove only files owned by this installation',
    '',
    'Options:',
    '  --destination <path>           Bundle root (default: ~/.agents; skills go to <root>/skills)',
    '  --host <host>                  Advisory host label (codex|opencode) or trusted GitLab host',
    '  --base <branch>                Target branch for gate or merge (default: origin default branch)',
    '  --pr <number>                  GitHub PR for gate or merge (default: current branch PR)',
    '  --sha <sha>                    Required full expected head SHA for merge',
    '  --merge-method <merge|squash|rebase>  Merge method override for merge (default: policy value)',
    '  --exit-code <0-255>            Original process exit code for summarize',
    '  --evidence <ref>               Optional safe evidence locator for summarize',
    '  --project <namespace/project>  GitLab project path for observe gitlab',
    '  --iid <number>                 GitLab MR IID for observe gitlab',
    '  --enable-hook                  Explicitly opt in when invoking hook post-edit',
    '  --check-catalog                Check live EGAPlugin skill pointers (doctor only)',
    '  --catalog-url <url>            Override catalog.url for doctor --check-catalog',
    '  --json                         Emit a machine-readable JSON report',
    '  -V, --version                  Print the package version',
    '  -h, --help                     Show this help',
  ].join('\n');
}

function formatText(report, command) {
  if ((command === 'check-file' || command === 'hook') && report.ok && !report.error) {
    // Success is silent for bounded changed-file checks and hooks.
    return '';
  }
  const lines = [];
  lines.push(`@egawilldoit/factory ${pkg.version} - ${command || 'no command'}`);
  lines.push('');
  if (report.error) {
    lines.push('FAILED: ' + report.error);
    if (report.detail) lines.push('', String(report.detail));
    lines.push('', `Exit code: ${report.code}`);
    return lines.join('\n');
  }
  if (report.diagnostic) lines.push(report.diagnostic);
  if (report.diagnostics && report.diagnostics.length) {
    for (const d of report.diagnostics) lines.push('- ' + d);
  }
  if (report.policyFile) lines.push('Policy file: ' + report.policyFile);
  if (report.verdict) lines.push('Verdict: ' + report.verdict);
  if (report.candidate?.head) lines.push('Candidate: ' + report.candidate.head);
  for (const reason of report.reasons || []) {
    lines.push('- ' + reason.code + (reason.detail ? `: ${reason.detail}` : ''));
  }
  if (report.merged) lines.push('Merged: ' + report.mergeSha);
  if (report.destination) lines.push('Destination: ' + report.destination);
  if (report.version) lines.push('Version: ' + report.version);
  if (report.installed) lines.push('Installed: ' + report.installed);
  if (report.requested) lines.push('Requested: ' + report.requested);
  if (report.from) lines.push(`Rollback: ${report.from} -> ${report.to}`);
  if (report.removedVersion) lines.push('Removed version: ' + report.removedVersion);
  if (report.sourceCommit) lines.push('Source commit: ' + report.sourceCommit);
  if (report.observations && command === 'preflight') {
    const o = report.observations;
    if (o.repoRoot) lines.push('Repo: ' + o.repoRoot);
    if (o.branch || o.detached) lines.push('Branch: ' + (o.detached ? 'DETACHED' : o.branch));
    if (o.headSha) lines.push('HEAD: ' + o.headSha);
    if (o.upstream) lines.push('Upstream: ' + o.upstream);
    if (typeof o.dirty === 'boolean') lines.push('Dirty: ' + o.dirty);
  }
  if (report.observations && command === 'observe') {
    const o = report.observations;
    lines.push(`GitLab: ${o.host} ${o.project}!${o.iid} (${report.status})`);
    if (o.headSha) lines.push('HEAD: ' + o.headSha);
    if (o.targetBranch) lines.push('Target: ' + o.targetBranch);
    if (o.pipeline) lines.push(`Pipeline: #${o.pipeline.id} ${o.pipeline.status}${o.pipeline.stale ? ' (stale)' : ''}`);
  }
  if (report.recovery && report.recovery.recovered) {
    lines.push('', 'Recovery: ' + report.recovery.message);
  }
  if (report.notes && report.notes.length) {
    lines.push('');
    for (const note of report.notes) lines.push('- ' + note);
  }
  if (command === 'doctor' && report.registration) {
    lines.push('', 'Registration: ' + (report.registration.ok ? 'OK' : 'FAILED'));
    if (report.registration.missing.length) {
      lines.push('  Missing: ' + report.registration.missing.join(', '));
    }
    lines.push('Content integrity: ' + (report.integrity.ok ? 'OK' : `FAILED (${report.integrity.issues.length} issue(s))`));
    lines.push('Reference resolution: ' + (report.references.ok ? 'OK' : `FAILED (${report.references.issues.length} issue(s))`));
    lines.push('Path boundary: ' + (report.boundary.ok ? 'OK' : `UNSAFE (${report.boundary.issues.length} issue(s))`));
    for (const issue of report.boundary.issues) {
      lines.push(`  ${issue.path}: ${issue.kind}`);
    }
    for (const issue of report.references.issues) {
      lines.push(`  ${issue.file}: ${issue.link} -> ${issue.kind}${issue.target ? ' (' + issue.target + ')' : ''}`);
    }
    for (const issue of report.integrity.issues) {
      lines.push(`  ${issue.path}: ${issue.kind}`);
    }
    if (report.recovery.hasStaging || report.recovery.lock || report.recovery.hasPending) {
      const lockPid = report.recovery.lock ? report.recovery.lock.pid : 'unknown';
      lines.push(`Stale-state markers present (lock pid ${lockPid}, staging ${report.recovery.hasStaging}, pending ${report.recovery.hasPending}).`);
    }
  }
  if (report.catalog) {
    const { url, ok, totalSkills, staleCorePointers, newUnmappedSkills, error } = report.catalog;
    const emptyList = error ? 'unavailable' : 'none';
    lines.push('', `EGAPlugin catalog: ${ok ? 'OK' : 'FAILED'}`);
    if (url) lines.push(`  URL: ${url}`);
    if (error) lines.push(`  ${error}`);
    lines.push(`  Total skills: ${totalSkills ?? 'unavailable'}`);
    lines.push(`  Stale core pointers: ${staleCorePointers.join(', ') || emptyList}`);
    lines.push(`  New unmapped skills: ${newUnmappedSkills.join(', ') || emptyList}`);
  }
  lines.push('', report.ok ? 'OK' : 'FAILED');
  return lines.join('\n');
}

async function main(argv) {
  let opts = {};
  let command = null;
  let report;
  let exitCode = EXIT.OK;

  try {
    const parsed = parse(argv);
    opts = parsed.opts;
    if (parsed.error) throw parsed.error;
    command = parsed.command;

    if (opts.help) {
      report = { ok: true, output: helpText() };
    } else if (opts.version) {
      report = { ok: true, version: pkg.version };
    } else if (!command || !COMMANDS.includes(command)) {
      throw usage(`Command required. Use one of: ${COMMANDS.join(', ')}.`);
    } else if ((opts.checkCatalog || opts.catalogUrl) && command !== 'doctor') {
      throw usage('Catalog options require doctor.');
    } else if (opts.catalogUrl && !opts.checkCatalog) {
      throw usage('--catalog-url requires --check-catalog.');
    } else if (command === 'preflight') {
      if (parsed.extra.length) throw usage(`Unexpected argument: ${parsed.extra[0]}`);
      if (opts.destination || opts.host || opts.pr || opts.base || opts.sha || opts.mergeMethod || opts.exitCode !== null || opts.evidence || opts.project || opts.iid || opts.enableHook) {
        throw usage('preflight accepts only --json.');
      }
      report = runPreflight({ cwd: process.cwd() });
      exitCode = report.ok ? EXIT.OK : EXIT.REFUSED;
    } else if (command === 'summarize') {
      if (parsed.extra.length) throw usage(`Unexpected argument: ${parsed.extra[0]}`);
      if (opts.destination || opts.host || opts.pr || opts.base || opts.sha || opts.mergeMethod || opts.project || opts.iid || opts.enableHook) {
        throw usage('summarize accepts only --exit-code, --evidence, and --json.');
      }
      if (opts.exitCode === null || !/^\d+$/.test(String(opts.exitCode))) {
        throw usage('summarize requires --exit-code <0-255>.');
      }
      const origCode = Number(opts.exitCode);
      if (!Number.isInteger(origCode) || origCode < 0 || origCode > 255) {
        throw usage('--exit-code must be an integer between 0 and 255.');
      }
      const streamData = await readBoundedStream(process.stdin, MAX_BYTES_DEFAULT);
      report = summarizeText(streamData.buffer, {
        exitCode: origCode,
        evidence: opts.evidence,
        maxBytes: MAX_BYTES_DEFAULT,
      });
      if (streamData.truncated) {
        report.observations.bytesRead = streamData.totalBytes;
        report.observations.bytesDropped = streamData.totalBytes - streamData.buffer.length;
        report.observations.truncated = true;
      }
      exitCode = origCode;
    } else if (command === 'observe') {
      if (opts.destination || opts.pr || opts.base || opts.sha || opts.mergeMethod || opts.exitCode !== null || opts.evidence || opts.enableHook) {
        throw usage('observe gitlab accepts only --project, --iid, --host, and --json.');
      }
      const provider = parsed.extra[0];
      if (provider !== 'gitlab' || parsed.extra.length !== 1) {
        throw usage('observe currently supports only: factory observe gitlab --project <namespace/project> --iid <number>.');
      }
      report = await observeGitLabMr({
        project: opts.project,
        iid: opts.iid,
        host: opts.host || process.env.GITLAB_HOST || 'gitlab.com',
      });
      exitCode = report.ok ? EXIT.OK : EXIT.REFUSED;
    } else if (command === 'check-file') {
      if (opts.destination || opts.host || opts.pr || opts.base || opts.sha || opts.mergeMethod || opts.exitCode !== null || opts.evidence || opts.project || opts.iid || opts.enableHook) {
        throw usage('check-file accepts only a file path and --json.');
      }
      if (parsed.extra.length !== 1) throw usage('check-file requires exactly one file path.');
      report = checkChangedFile(parsed.extra[0], { repoRoot: process.cwd() });
      exitCode = report.ok ? EXIT.OK : EXIT.REFUSED;
    } else if (command === 'hook') {
      if (opts.destination || opts.host || opts.pr || opts.base || opts.sha || opts.mergeMethod || opts.exitCode !== null || opts.evidence || opts.project || opts.iid) {
        throw usage('hook post-edit accepts only --enable-hook and --json.');
      }
      if (parsed.extra.length !== 1 || parsed.extra[0] !== 'post-edit') {
        throw usage('hook supports only: factory hook post-edit [--enable-hook].');
      }
      const enabled = opts.enableHook || process.env.EGA_FACTORY_HOOK_ENABLED === '1';
      const streamData = await readBoundedStream(process.stdin, 64 * 1024);
      report = handlePostEditHook(streamData.buffer.toString('utf8'), {
        repoRoot: process.cwd(),
        enabled,
      });
      exitCode = report.ok ? EXIT.OK : EXIT.REFUSED;
    } else if (parsed.extra.length) {
      throw usage(`Unexpected argument: ${parsed.extra[0]}`);
    } else if (opts.exitCode !== null || opts.evidence || opts.project || opts.iid || opts.enableHook) {
      throw usage('Automation options (--exit-code, --evidence, --project, --iid, --enable-hook) require their matching command.');
    } else if (DELIVERY_COMMANDS.includes(command)) {
      if (opts.destination || opts.host) throw usage('Installer options require an installer command.');
      if (opts.pr && !/^[1-9]\d*$/.test(opts.pr)) throw usage('--pr must be a positive PR number.');
      if (command !== 'merge' && opts.sha) throw usage('--sha is only supported by merge.');
      if (command !== 'merge' && opts.mergeMethod) throw usage('--merge-method is only supported by merge.');
      if (command === 'merge' && !/^[a-f0-9]{40}$/.test(opts.sha || '')) {
        throw usage('merge requires --sha with a full 40-character GitHub head SHA.');
      }
      if (command === 'init') {
        if (opts.pr || opts.base) throw usage('init does not accept --pr or --base.');
        try {
          report = initRepository();
        } catch (err) {
          if (err.code === 'EEXIST') throw refuse('.factory.json already exists.');
          throw err;
        }
      } else {
        report = command === 'gate' ? evaluateGate(opts) : mergeCandidate(opts);
        exitCode = report.ok ? EXIT.OK : EXIT.REFUSED;
      }
    } else {
      if (opts.pr || opts.base || opts.sha || opts.mergeMethod) throw usage('Delivery options require a delivery command.');
      const bundle = loadBundle(packageRoot());
      assertBundle(bundle);
      const dest = resolveDestination(opts);
      const paths = makePaths(dest);

      if (command === 'install') report = install({ paths, bundle, opts });
      else if (command === 'update') report = update({ paths, bundle, opts });
      else if (command === 'rollback') report = rollback({ paths });
      else if (command === 'uninstall') report = uninstall({ paths });
      else report = await doctor(paths, opts);

      if (command !== 'doctor' && paths.dest) {
        report.notes = report.notes || [];
        report.notes.push(hostHint(opts.host, paths.skillsRoot, paths.dest));
      }
      report.destination = paths.dest;
      exitCode = report.exitCode || (report.ok ? EXIT.OK : EXIT.INTEGRITY);
    }
  } catch (err) {
    exitCode = Number.isInteger(err.code) ? err.code : EXIT.IO;
    report = {
      ok: false,
      error: err.message,
      detail: err.detail || null,
      code: exitCode,
    };
  }

  if (opts.json) {
    process.stdout.write(JSON.stringify({ command, ok: report.ok, ...report }, null, 2) + '\n');
  } else if (report.output) {
    process.stdout.write(report.output + '\n');
  } else if (report.version && command === null) {
    process.stdout.write(report.version + '\n');
  } else {
    const txt = formatText(report, command);
    if (txt) process.stdout.write(txt + '\n');
  }

  process.exitCode = exitCode;
}

module.exports = { main, parse, helpText };
