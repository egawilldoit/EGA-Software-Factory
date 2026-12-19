'use strict';

// F10: Bounded failure log summarizer.
// Consumes explicit stdin with bounded memory, preserves original exit code,
// locates first causal diagnostic even in middle of noisy logs, redacts secrets,
// and never executes or persists input text.

const MAX_BYTES_DEFAULT = 256 * 1024; // 256 KB processing cap for bounded memory
const MAX_LINE_CHARS = 300;
const MAX_DIAGNOSTIC_LINES = 8;

const SECRET_PATTERNS = [
  /\bghp_[A-Za-z0-9]{16,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bglpat-[A-Za-z0-9_-]{12,}\b/g,
  /\bsk-[A-Za-z0-9]{16,}\b/g,
  /\bBearer\s+[A-Za-z0-9._-]{12,}\b/gi,
  /((?:token|password|passwd|secret|api[_-]?key)\s*[:=]\s*)([^\s"',;]+)/gi,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
];

const CAUSAL_PATTERNS = [
  { kind: 'assertion', rx: /\b(?:AssertionError|ERR_ASSERTION|Expected|Received)\b/ },
  { kind: 'runtime_error', rx: /\b(?:TypeError|ReferenceError|SyntaxError|RangeError|Error:)\b/ },
  { kind: 'test_failure', rx: /(?:^|\s)(?:FAIL|✖|FAILED|not ok\s+\d+)\b/ },
  { kind: 'build_error', rx: /\b(?:error TS\d+|ELIFECYCLE|ENOENT|EACCES|EPERM|Segmentation fault|exit code [1-9])\b/i },
  { kind: 'env_error', rx: /\b(?:command not found|not recognized as an internal|Cannot find module|MODULE_NOT_FOUND)\b/i },
];

const PATH_REGEX = /([A-Za-z0-9_./\\-]+\.(?:js|mjs|cjs|ts|tsx|jsx|json|md|py|sh|yml|yaml))(?::(\d+)(?::(\d+))?)?/;

function redactSecrets(text) {
  if (typeof text !== 'string') return '';
  let out = text;
  out = out.replace(SECRET_PATTERNS[6], '[REDACTED_PRIVATE_KEY]');
  out = out.replace(SECRET_PATTERNS[5], '$1[REDACTED]');
  for (let i = 0; i < 5; i++) {
    out = out.replace(SECRET_PATTERNS[i], '[REDACTED]');
  }
  return out;
}

function clampLine(line) {
  const clean = redactSecrets(String(line || '').replace(/\r$/, ''));
  if (clean.length <= MAX_LINE_CHARS) return clean;
  return clean.slice(0, MAX_LINE_CHARS) + '... [line truncated]';
}

function summarizeText(rawInput, options = {}) {
  const exitCode = Number.isInteger(options.exitCode) ? options.exitCode : 0;
  const maxBytes = Number.isInteger(options.maxBytes) && options.maxBytes > 0
    ? options.maxBytes
    : MAX_BYTES_DEFAULT;
  const evidenceRef = typeof options.evidence === 'string' && options.evidence.trim()
    ? options.evidence.trim()
    : null;

  const buf = Buffer.isBuffer(rawInput) ? rawInput : Buffer.from(String(rawInput || ''), 'utf8');
  const bytesRead = buf.length;
  const truncated = bytesRead > maxBytes;
  const boundedText = (truncated ? buf.subarray(0, maxBytes) : buf).toString('utf8');
  const bytesDropped = truncated ? bytesRead - maxBytes : 0;

  const lines = boundedText.length ? boundedText.split(/\r?\n/) : [];
  let firstCausal = null;
  let classification = exitCode === 0 ? 'passed' : 'unknown';
  let affectedPath = null;
  const diagnosticLines = [];

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (!raw.trim()) continue;
    for (const rule of CAUSAL_PATTERNS) {
      if (rule.rx.test(raw)) {
        const safeLine = clampLine(raw);
        if (!firstCausal) {
          firstCausal = { lineNumber: i + 1, kind: rule.kind, text: safeLine };
          classification = rule.kind === 'env_error' ? 'environment' : 'product';
        }
        if (diagnosticLines.length < MAX_DIAGNOSTIC_LINES) {
          diagnosticLines.push({ lineNumber: i + 1, text: safeLine });
        }
        if (!affectedPath) {
          const pm = raw.match(PATH_REGEX);
          if (pm) affectedPath = pm[2] ? `${pm[1]}:${pm[2]}` : pm[1];
        }
        break;
      }
    }
    if (!affectedPath && firstCausal && diagnosticLines.length <= MAX_DIAGNOSTIC_LINES) {
      const pm = raw.match(PATH_REGEX);
      if (pm) affectedPath = pm[2] ? `${pm[1]}:${pm[2]}` : pm[1];
    }
  }

  const unknownFields = [];
  if (exitCode !== 0 && !firstCausal) unknownFields.push('firstCausalDiagnostic');
  if (exitCode !== 0 && !affectedPath) unknownFields.push('affectedPath');

  return {
    command: 'summarize',
    ok: exitCode === 0,
    status: exitCode === 0 ? 'passed' : 'failed',
    originalExitCode: exitCode,
    classification,
    observations: {
      bytesRead,
      bytesDropped,
      truncated,
      lineCount: lines.length,
      firstCausalDiagnostic: firstCausal,
      affectedPath,
      diagnosticLines,
      evidenceRef,
    },
    unknownFields,
    diagnostics: firstCausal
      ? [`First causal diagnostic at line ${firstCausal.lineNumber}: ${firstCausal.text}`]
      : (exitCode === 0 ? ['Command exited 0 with no causal failures detected.'] : ['Nonzero exit with unrecognized failure format; inspect full evidence.']),
  };
}

function readBoundedStream(stream, maxBytes = MAX_BYTES_DEFAULT) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let keptBytes = 0;
    let totalBytes = 0;
    stream.on('data', (chunk) => {
      const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8');
      totalBytes += b.length;
      if (keptBytes < maxBytes) {
        const remaining = maxBytes - keptBytes;
        chunks.push(b.length <= remaining ? b : b.subarray(0, remaining));
        keptBytes += Math.min(b.length, remaining);
      }
    });
    stream.on('error', reject);
    stream.on('end', () => {
      resolve({ buffer: Buffer.concat(chunks), totalBytes, truncated: totalBytes > maxBytes });
    });
  });
}

module.exports = {
  MAX_BYTES_DEFAULT,
  redactSecrets,
  summarizeText,
  readBoundedStream,
};
