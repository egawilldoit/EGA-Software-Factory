'use strict';

// F12: Optional portable PostToolUse file.modify hook adapter with standalone fallback.
// Default off; bounded changed-file check on verified in-root paths; silent on success;
// returns one actionable failure on error; never logs raw payloads or executes repo commands.

const fs = require('fs');
const path = require('path');
const { symlinkWithin } = require('./boundary');

const MAX_CHECK_BYTES = 512 * 1024; // 512 KB cap

function checkChangedFile(targetFile, options = {}) {
  const repoRoot = path.resolve(options.repoRoot || process.cwd());
  if (typeof targetFile !== 'string' || !targetFile.trim() || targetFile.includes('\0')) {
    return {
      ok: false,
      checked: false,
      reason: 'malformed_path',
      diagnostic: 'Malformed or empty file path rejected.',
    };
  }

  const resolved = path.isAbsolute(targetFile)
    ? path.resolve(targetFile)
    : path.resolve(repoRoot, targetFile);

  const rel = path.relative(repoRoot, resolved);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    return {
      ok: false,
      checked: false,
      reason: 'out_of_root',
      diagnostic: 'Target file is outside the repository root and will not be checked.',
    };
  }

  // Reject symlink escape inside root
  const link = symlinkWithin(repoRoot, resolved);
  if (link) {
    return {
      ok: false,
      checked: false,
      reason: 'symlink_rejected',
      diagnostic: 'Refusing to check symbolic link path.',
    };
  }

  if (!fs.existsSync(resolved)) {
    // File may have been deleted or renamed away; silent no-op.
    return { ok: true, checked: false, reason: 'missing_or_renamed', diagnostic: null };
  }

  const stat = fs.lstatSync(resolved);
  if (!stat.isFile()) {
    return { ok: true, checked: false, reason: 'not_a_regular_file', diagnostic: null };
  }
  if (stat.size > MAX_CHECK_BYTES) {
    return { ok: true, checked: false, reason: 'exceeds_size_bound', diagnostic: null };
  }

  const buf = fs.readFileSync(resolved);
  // Skip binary files (NUL byte detected)
  if (buf.includes(0)) {
    return { ok: true, checked: false, reason: 'binary_skipped', diagnostic: null };
  }

  const text = buf.toString('utf8');
  const lines = text.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^(?:<{7}|={7}|>{7})(?:\s|$)/.test(line)) {
      return {
        ok: false,
        checked: true,
        reason: 'conflict_marker',
        diagnostic: `${rel}:${i + 1}: unresolved merge conflict marker detected.`,
      };
    }
    if (/[ \t]+$/.test(line)) {
      return {
        ok: false,
        checked: true,
        reason: 'trailing_whitespace',
        diagnostic: `${rel}:${i + 1}: trailing whitespace detected.`,
      };
    }
  }

  return { ok: true, checked: true, reason: 'clean', diagnostic: null };
}

function handlePostEditHook(rawPayload, options = {}) {
  // Disabled by default unless explicitly opted in.
  if (options.enabled !== true) {
    return { ok: true, ran: false, reason: 'hook_disabled', diagnostic: null };
  }

  let payload;
  try {
    payload = typeof rawPayload === 'string' ? JSON.parse(rawPayload) : rawPayload;
  } catch (_) {
    return { ok: true, ran: false, reason: 'invalid_payload_ignored', diagnostic: null };
  }

  if (!payload || typeof payload !== 'object') {
    return { ok: true, ran: false, reason: 'invalid_payload_ignored', diagnostic: null };
  }

  const event = payload.event || payload.hook_event_name || '';
  const profileName = payload.tool_profile?.name || payload.tool_profile?.profile || '';
  const tool = payload.tool || payload.tool_name || '';
  const isPortableModify = profileName === 'file.modify';
  const isNativeModify = tool === 'file.modify' || tool === 'edit_file' || tool === 'write_file';
  const isFileModify = event === 'PostToolUse' && (isPortableModify || isNativeModify);

  if (!isFileModify) {
    return { ok: true, ran: false, reason: 'irrelevant_event_ignored', diagnostic: null };
  }

  // Extract affected paths from portable tool_profile.input.operations or direct fields.
  const paths = [];
  const ops = payload.tool_profile?.input?.operations;
  if (Array.isArray(ops)) {
    for (const op of ops) {
      const p = op && (op.path || op.file_path || op.target_path);
      if (typeof p === 'string' && p.trim()) paths.push(p);
    }
  }
  const directPath = payload.path || payload.file_path || payload.tool_input?.path || payload.tool_input?.file_path || null;
  if (typeof directPath === 'string' && directPath.trim()) paths.push(directPath);

  const uniquePaths = [...new Set(paths)];
  if (uniquePaths.length === 0) {
    return { ok: true, ran: false, reason: 'missing_path_ignored', diagnostic: null };
  }

  let anyChecked = false;
  for (const filePath of uniquePaths) {
    const res = checkChangedFile(filePath, { repoRoot: options.repoRoot });
    if (res.checked) anyChecked = true;
    if (!res.ok) {
      return {
        ok: false,
        ran: res.checked,
        reason: res.reason,
        diagnostic: res.diagnostic,
        checkedPaths: uniquePaths,
      };
    }
  }

  return {
    ok: true,
    ran: anyChecked,
    reason: anyChecked ? 'clean' : 'no_checkable_files',
    diagnostic: null,
    checkedPaths: uniquePaths,
  };
}

module.exports = {
  MAX_CHECK_BYTES,
  checkChangedFile,
  handlePostEditHook,
};
