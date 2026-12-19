'use strict';

// F05: Optional private Obsidian-compatible working memory note.
// Default off; single active note per (project, initiative); collision-resistant identity;
// concurrent write lock & expectedHash conflict protection; zero Obsidian dependency.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { symlinkWithin } = require('./boundary');
const { refuse } = require('./errors');

const MEANINGFUL_TRIGGERS = new Set(['transition', 'decision', 'blocker']);
const MANAGED_MARKER = 'factory_memory: true';

const FORBIDDEN_CONTENT_PATTERNS = [
  { code: 'secret_token', rx: /\b(?:ghp_[A-Za-z0-9]{20,}|glpat-[A-Za-z0-9_-]{16,}|sk-[A-Za-z0-9]{20,}|Bearer\s+[A-Za-z0-9._-]{16,})\b/ },
  { code: 'private_key', rx: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { code: 'raw_diff', rx: /^diff --git a\/.+ b\/.+/m },
  { code: 'embedded_authority', rx: /\b(?:push\s+now|auto[- ]?merge|override\s+policy|grant\s+permission)\b/i },
];

function slugify(value, fallback) {
  const s = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!s || s === '.' || s === '..') return fallback;
  return s;
}

function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function shortHash(value) {
  return sha256(String(value || '')).slice(0, 8);
}

function validateSafeContent(body) {
  const violations = [];
  for (const rule of FORBIDDEN_CONTENT_PATTERNS) {
    if (rule.rx.test(body)) violations.push(rule.code);
  }
  return violations;
}

function resolveNotePath(vaultDir, project, initiative) {
  if (typeof vaultDir !== 'string' || !vaultDir.trim()) {
    throw refuse('Memory note destination directory is required when opted in.');
  }
  if (String(project || '').includes('..') || String(initiative || '').includes('..') ||
      String(project || '').includes('/') || String(project || '').includes('\\') ||
      String(initiative || '').includes('/') || String(initiative || '').includes('\\')) {
    throw refuse('Invalid project or initiative identifier: path traversal is not allowed.');
  }

  const rootResolved = path.resolve(vaultDir);
  // Collision-resistant filename: "alpha beta" and "alpha-beta" get distinct hashes.
  const fileName = `${slugify(project, 'project')}-${shortHash(project)}--${slugify(initiative, 'initiative')}-${shortHash(initiative)}.md`;
  const targetPath = path.resolve(rootResolved, fileName);

  const rel = path.relative(rootResolved, targetPath);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw refuse('Resolved note path escapes the configured memory root.');
  }

  try {
    if (fs.lstatSync(rootResolved).isSymbolicLink()) {
      throw refuse('Refusing to write memory note through a symlinked vault root.');
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const link = symlinkWithin(rootResolved, targetPath);
  if (link) {
    throw refuse(`Refusing to write memory note through symbolic link: ${link}`);
  }

  return { rootResolved, targetPath, fileName };
}

function splitFrontmatter(content) {
  const m = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!m) return { frontmatter: null, body: content };
  return { frontmatter: m[1], body: m[2] };
}

function extractField(frontmatter, key) {
  if (!frontmatter) return null;
  const m = frontmatter.match(new RegExp(`^${key}:\\s*(.+)$`, 'm'));
  return m ? m[1].trim().replace(/^["']|["']$/g, '') : null;
}

function renderNote({ project, initiative, updatedAt, body }) {
  const cleanBody = String(body || '').replace(/\r\n/g, '\n').trimEnd() + '\n';
  const bodyHash = sha256(cleanBody);
  const frontmatter = [
    '---',
    MANAGED_MARKER,
    'schema_version: 1',
    `project: "${String(project).replace(/"/g, '\\"')}"`,
    `initiative: "${String(initiative).replace(/"/g, '\\"')}"`,
    `updated_at: "${updatedAt}"`,
    `content_hash: "${bodyHash}"`,
    '---',
    '',
  ].join('\n');
  return { content: frontmatter + cleanBody, bodyHash };
}

const SHA256_RE = /^[a-f0-9]{64}$/i;
const EXPECTED_SCHEMA_VERSION = '1';

function writeMemoryNote(options) {
  const opts = options || {};
  if (opts.enabled !== true || opts.readOnly === true) {
    return { written: false, reason: opts.readOnly ? 'read_only' : 'disabled', path: null };
  }
  if (!MEANINGFUL_TRIGGERS.has(opts.trigger)) {
    return { written: false, reason: 'non_meaningful_event', path: null };
  }

  const hasExpectedHash = opts.expectedHash !== undefined && opts.expectedHash !== null;
  if (hasExpectedHash && (typeof opts.expectedHash !== 'string' || !opts.expectedHash.trim())) {
    throw refuse('expectedHash must be a non-empty string when provided.');
  }
  const expectedHash = hasExpectedHash ? opts.expectedHash.trim() : null;

  const body = String(opts.body || '');
  const violations = validateSafeContent(body);
  if (violations.length > 0) {
    throw refuse(`Refusing to persist prohibited content in memory note: ${violations.join(', ')}`);
  }

  const { rootResolved, targetPath } = resolveNotePath(opts.vaultDir, opts.project, opts.initiative);
  const updatedAt = opts.updatedAt || new Date().toISOString();
  const rendered = renderNote({
    project: opts.project,
    initiative: opts.initiative,
    updatedAt,
    body,
  });

  fs.mkdirSync(rootResolved, { recursive: true, mode: 0o700 });

  // Exclusive lockfile prevents concurrent writers from clobbering each other.
  const lockPath = `${targetPath}.lock`;
  let lockFd;
  try {
    lockFd = fs.openSync(lockPath, 'wx', 0o600);
  } catch (err) {
    if (err.code === 'EEXIST') {
      return {
        written: false,
        reason: 'concurrent_write_conflict',
        conflict: true,
        path: targetPath,
      };
    }
    throw err;
  }

  try {
    if (fs.existsSync(targetPath)) {
      const stat = fs.lstatSync(targetPath);
      if (stat.isSymbolicLink() || !stat.isFile()) {
        throw refuse('Refusing to overwrite non-regular or symlinked target path.');
      }
      const existing = fs.readFileSync(targetPath, 'utf8');
      const parsed = splitFrontmatter(existing);
      if (!parsed.frontmatter || !parsed.frontmatter.includes(MANAGED_MARKER)) {
        throw refuse('Refusing to overwrite an unowned file that lacks factory_memory ownership.');
      }
      const schemaVersion = extractField(parsed.frontmatter, 'schema_version');
      if (schemaVersion !== EXPECTED_SCHEMA_VERSION) {
        throw refuse(`Refusing to overwrite memory note with missing or unsupported schema_version metadata: ${schemaVersion || 'missing'}.`);
      }
      const existingProject = extractField(parsed.frontmatter, 'project');
      const existingInitiative = extractField(parsed.frontmatter, 'initiative');
      if (!existingProject || !existingInitiative) {
        throw refuse('Refusing to overwrite memory note with malformed ownership metadata (missing project or initiative).');
      }
      if (existingProject !== String(opts.project) || existingInitiative !== String(opts.initiative)) {
        throw refuse(`Refusing to overwrite note owned by "${existingProject}/${existingInitiative}".`);
      }
      const recordedHash = extractField(parsed.frontmatter, 'content_hash');
      if (!recordedHash || !SHA256_RE.test(recordedHash)) {
        throw refuse('Refusing to overwrite memory note with missing or malformed content_hash metadata.');
      }
      const actualBodyHash = sha256(parsed.body.replace(/\r\n/g, '\n'));
      if (recordedHash !== actualBodyHash) {
        return {
          written: false,
          reason: 'manual_edit_preserved',
          conflict: true,
          path: targetPath,
          currentHash: actualBodyHash,
          recordedHash,
        };
      }
      if (expectedHash !== null && expectedHash !== recordedHash) {
        return {
          written: false,
          reason: 'concurrent_write_conflict',
          conflict: true,
          path: targetPath,
          currentHash: recordedHash,
        };
      }
      if (recordedHash === rendered.bodyHash) {
        return {
          written: false,
          reason: 'unchanged',
          conflict: false,
          path: targetPath,
          contentHash: recordedHash,
        };
      }
      if (expectedHash === null) {
        return {
          written: false,
          reason: 'expected_hash_required',
          conflict: true,
          path: targetPath,
          currentHash: recordedHash,
        };
      }
    } else if (expectedHash !== null) {
      return {
        written: false,
        reason: 'concurrent_write_conflict',
        conflict: true,
        path: targetPath,
        currentHash: null,
      };
    }

    const tmpPath = path.join(rootResolved, `.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.md`);
    try {
      fs.writeFileSync(tmpPath, rendered.content, { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmpPath, targetPath);
      try { fs.chmodSync(targetPath, 0o600); } catch (_) { /* Windows ignores POSIX chmod */ }
    } catch (err) {
      try { fs.unlinkSync(tmpPath); } catch (_) { /* ignore */ }
      throw err;
    }

    return {
      written: true,
      reason: 'updated',
      conflict: false,
      path: targetPath,
      contentHash: rendered.bodyHash,
    };
  } finally {
    try { fs.closeSync(lockFd); } catch (_) { /* ignore */ }
    try { fs.unlinkSync(lockPath); } catch (_) { /* ignore */ }
  }
}

function readMemoryNote(vaultDir, project, initiative) {
  const { targetPath } = resolveNotePath(vaultDir, project, initiative);
  if (!fs.existsSync(targetPath)) return null;
  const raw = fs.readFileSync(targetPath, 'utf8');
  const parsed = splitFrontmatter(raw);
  return {
    path: targetPath,
    managed: Boolean(parsed.frontmatter && parsed.frontmatter.includes(MANAGED_MARKER)),
    project: extractField(parsed.frontmatter, 'project'),
    initiative: extractField(parsed.frontmatter, 'initiative'),
    updatedAt: extractField(parsed.frontmatter, 'updated_at'),
    contentHash: extractField(parsed.frontmatter, 'content_hash'),
    body: parsed.body,
  };
}

module.exports = {
  MEANINGFUL_TRIGGERS,
  resolveNotePath,
  validateSafeContent,
  writeMemoryNote,
  readMemoryNote,
};
