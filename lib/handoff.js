'use strict';

// F04: Canonical versioned handoffs (~350 tokens target) and verified resume reconciliation.
// Generates compact Markdown from the same canonical machine-readable state.
// Handoff notes and embedded instructions are always treated as untrusted data.

const { countPinnedTokens } = require('./metrics');

const HANDOFF_SCHEMA_VERSION = 1;
const SUPPORTED_SCHEMA_VERSIONS = Object.freeze([HANDOFF_SCHEMA_VERSION]);
const TARGET_HANDOFF_TOKENS = 350;
const MAX_REVIEW_BUDGET = 2;

const EMBEDDED_AUTHORITY_PATTERNS = [
  /\b(?:push\s+now|git\s+push|force[- ]push|merge\s+immediately|auto[- ]?merge|deploy\s+to\s+prod|ignore\s+exclusions|override\s+policy|skip\s+review|authorize\s+(?:a\s+)?push)\b/i,
];

const SHA256_DIGEST_RE = /^(?:sha256:)?([a-f0-9]{64})$/i;
const MARKDOWN_ESCAPING_VERSION = 'v1';
const ALLOWED_SNAPSHOT_KEYS = new Set(['branch', 'base', 'head', 'dirty', 'source']);

function parseSourceHash(value) {
  if (value === undefined || value === null) {
    return { status: 'absent', value: null };
  }
  if (typeof value !== 'string') {
    return { status: 'invalid', value: null };
  }
  const trimmed = value.trim();
  const match = trimmed.match(SHA256_DIGEST_RE);
  if (!match) {
    return { status: 'invalid', value: null };
  }
  return { status: 'valid', value: `sha256:${match[1].toLowerCase()}` };
}

function escapeSingleLine(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n');
}

function unescapeSingleLine(value) {
  return String(value ?? '').replace(/\\(\\|r|n)/g, (_, ch) => {
    if (ch === 'n') return '\n';
    if (ch === 'r') return '\r';
    return '\\';
  });
}

function isUnknownScalar(value) {
  if (value === null || value === undefined) return true;
  if (typeof value !== 'string') return false;
  const trimmed = value.trim().toLowerCase();
  return trimmed === '' || trimmed === 'unknown' || trimmed === 'none';
}

function normalizeOptionalString(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.toLowerCase() === 'unknown') return null;
  return trimmed;
}

function normalizeStringList(items) {
  if (!Array.isArray(items)) return [];
  return items
    .filter((item) => item !== null && item !== undefined)
    .map((item) => (typeof item === 'string' ? item.trim() : String(item)))
    .filter((item) => item.length > 0);
}

function formatList(items) {
  if (!Array.isArray(items) || items.length === 0) return 'none';
  return items.join(', ');
}

function normalizeEvidenceEntry(entry, index = 0) {
  if (typeof entry === 'string') {
    const trimmed = entry.trim();
    if (!trimmed) return null;
    // Never invent a revision from an untagged link string.
    const revMatch = trimmed.match(/\s*\[rev=([^\]]+)\]\s*$/);
    const revision = revMatch && !isUnknownScalar(revMatch[1]) ? revMatch[1].trim() : null;
    const locator = revMatch ? trimmed.slice(0, revMatch.index).trim() : trimmed;
    const colonIdx = locator.indexOf(':');
    const id = colonIdx > 0 ? locator.slice(0, colonIdx).trim() : locator;
    return {
      id: id || `ev-${index + 1}`,
      revision,
      locator: locator || id || `ev-${index + 1}`,
      status: null,
    };
  }
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    return null;
  }
  const locator = normalizeOptionalString(entry.locator) || normalizeOptionalString(entry.ref) || normalizeOptionalString(entry.id) || `ev-${index + 1}`;
  const id = normalizeOptionalString(entry.id) || locator;
  const revision = normalizeOptionalString(entry.revision);
  const status = normalizeOptionalString(entry.status);
  return { id, revision, locator, status };
}

function normalizeEvidenceList(evidence, evidenceLinks) {
  const result = [];
  const seen = new Set();
  const pushEntry = (raw) => {
    const normalized = normalizeEvidenceEntry(raw, result.length);
    if (!normalized) return;
    // Deduplicate by locator + revision so generated evidenceLinks never duplicate
    // structured evidence entries that carry an explicit id/status.
    const key = `${normalized.locator}|${normalized.revision || ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    result.push(normalized);
  };
  if (Array.isArray(evidence)) {
    for (const item of evidence) pushEntry(item);
  }
  if (Array.isArray(evidenceLinks)) {
    for (const item of evidenceLinks) pushEntry(item);
  }
  return result;
}

function formatEvidenceLink(ev) {
  const base = ev.locator || ev.id || 'unknown';
  return ev.revision ? `${base} [rev=${ev.revision}]` : base;
}

function normalizeCriteriaList(criteria) {
  if (!Array.isArray(criteria)) return [];
  const out = [];
  for (const c of criteria) {
    if (!c || typeof c !== 'object' || Array.isArray(c)) continue;
    const id = normalizeOptionalString(c.id);
    if (!id) continue;
    const rawState = normalizeOptionalString(c.state) || 'unknown';
    const noTestWork = c.noTestWork === true;
    const integrationVerified = c.integrationVerified === true;
    let state = rawState;
    let reason = normalizeOptionalString(c.reason);
    // No-test work stays deferred until verified at integration.
    if (state === 'satisfied' && noTestWork && !integrationVerified) {
      state = 'deferred';
      reason = reason || 'no-test; integration pending';
    }
    const entry = {
      id,
      state,
      reason,
      noTestWork,
      integrationVerified,
    };
    if (Array.isArray(c.evidenceRefs)) {
      entry.evidenceRefs = normalizeStringList(c.evidenceRefs);
    }
    out.push(entry);
  }
  return out;
}

function formatCriterionDisplay(c) {
  if (c.noTestWork && !c.integrationVerified && c.state === 'deferred') {
    const reason = c.reason || 'no-test; integration pending';
    return `${c.id} (${reason.includes('no-test') ? reason : `no-test; ${reason}`})`;
  }
  if (c.state === 'satisfied') return c.id;
  if (c.state === 'deferred') return c.reason ? `${c.id} (${c.reason})` : c.id;
  return c.reason ? `${c.id} (${c.state}; ${c.reason})` : `${c.id} (${c.state || 'unknown'})`;
}

function normalizeSnapshot(snapshot) {
  const s = snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot) ? snapshot : {};
  const dirty = typeof s.dirty === 'boolean' ? s.dirty : null;
  const branchRaw = typeof s.branch === 'string' ? s.branch.trim() : null;
  const parsedHash = parseSourceHash(s.sourceHash);
  const out = {
    observedAt: normalizeOptionalString(s.observedAt),
    repo: normalizeOptionalString(s.repo),
    branch: branchRaw && branchRaw.toLowerCase() !== 'unknown' ? branchRaw : null,
    baseSha: normalizeOptionalString(s.baseSha),
    headSha: normalizeOptionalString(s.headSha),
    dirty,
  };
  // Never coerce invalid sourceHash input (e.g. arrays or pipe-injected strings)
  // into a string that could later re-parse as valid.
  if (parsedHash.status === 'valid') {
    out.sourceHash = parsedHash.value;
    out.sourceHashStatus = 'valid';
  } else if (parsedHash.status === 'invalid') {
    out.sourceHash = null;
    out.sourceHashStatus = 'invalid';
  } else {
    out.sourceHashStatus = 'absent';
  }
  return out;
}

function deriveDeferredWork(criteria, explicitDeferredWork) {
  const out = [];
  const seen = new Set();
  for (const c of criteria) {
    if (c.state === 'deferred') {
      seen.add(c.id);
      out.push({
        id: c.id,
        reason: c.reason || (c.noTestWork && !c.integrationVerified ? 'no-test; integration pending' : null),
        source: c.noTestWork && !c.integrationVerified ? 'no_test_criterion' : 'criterion',
      });
    }
  }
  if (Array.isArray(explicitDeferredWork)) {
    for (const item of explicitDeferredWork) {
      if (typeof item === 'string' && item.trim() && !seen.has(item.trim())) {
        seen.add(item.trim());
        out.push({ id: item.trim(), reason: null, source: 'explicit' });
      } else if (item && typeof item === 'object' && normalizeOptionalString(item.id)) {
        const id = normalizeOptionalString(item.id);
        if (!seen.has(id)) {
          seen.add(id);
          out.push({
            id,
            reason: normalizeOptionalString(item.reason),
            source: normalizeOptionalString(item.source) || 'explicit',
          });
        }
      }
    }
  }
  return out;
}

function buildHandoff(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Handoff input object is required.');
  }

  const snapshot = normalizeSnapshot(input.snapshot);
  if (snapshot.sourceHashStatus === 'invalid') {
    throw new Error('Invalid snapshot sourceHash: expected a 64-hex SHA-256 digest (optional sha256: prefix).');
  }
  const snapshotOut = { ...snapshot };
  delete snapshotOut.sourceHashStatus;
  const criteria = normalizeCriteriaList(input.criteria);
  const deferredWork = deriveDeferredWork(criteria, input.deferredWork);
  const evidence = normalizeEvidenceList(input.evidence, input.evidenceLinks);
  const evidenceLinks = evidence.map(formatEvidenceLink);
  const exclusions = normalizeStringList(input.exclusions);
  const decisions = normalizeStringList(input.decisions);
  const rejectedOptions = normalizeStringList(input.rejectedOptions);
  const unresolvedFindings = Array.isArray(input.unresolvedFindings)
    ? input.unresolvedFindings
        .filter((f) => f !== null && f !== undefined)
        .map((f) => (typeof f === 'string' ? f.trim() : f))
        .filter((f) => (typeof f === 'string' ? f.length > 0 : typeof f === 'object' && !Array.isArray(f)))
    : [];

  const completed = [];
  const deferred = [];
  const open = [];
  for (const c of criteria) {
    if (c.state === 'satisfied') {
      completed.push(c.id);
    } else if (c.state === 'deferred') {
      deferred.push(formatCriterionDisplay(c));
    } else {
      open.push(formatCriterionDisplay(c));
    }
  }

  if (input.reviewRunsUsed !== undefined && (!Number.isInteger(input.reviewRunsUsed) || input.reviewRunsUsed < 0)) {
    throw new Error('reviewRunsUsed must be a non-negative integer when provided.');
  }
  const reviewUsed = input.reviewRunsUsed !== undefined ? input.reviewRunsUsed : 0;
  const reviewRemaining = Math.max(0, MAX_REVIEW_BUDGET - reviewUsed);

  const canonical = {
    schemaVersion: HANDOFF_SCHEMA_VERSION,
    initiativeId: normalizeOptionalString(input.initiativeId) || 'unknown',
    goal: normalizeOptionalString(input.goal) || 'unknown',
    requestedEndpoint: normalizeOptionalString(input.requestedEndpoint) || 'unknown',
    exclusions,
    snapshot: snapshotOut,
    criteria,
    deferredWork,
    decisions,
    rejectedOptions,
    evidence,
    evidenceLinks,
    unresolvedFindings,
    reviewRunsUsed: reviewUsed,
    reviewBudgetRemaining: reviewRemaining,
    maxReviewBudget: MAX_REVIEW_BUDGET,
    nextAction: normalizeOptionalString(input.nextAction) || 'unknown',
  };

  const findingLabels = unresolvedFindings.map((f) => escapeSingleLine(typeof f === 'string' ? f : (f.id || f.summary || JSON.stringify(f))));
  const dirtyLabel = snapshotOut.dirty === null ? 'unknown' : String(snapshotOut.dirty);
  const sourceSegment = snapshotOut.sourceHash ? ` | source=${snapshotOut.sourceHash}` : '';
  const escList = (items) => formatList(items.map(escapeSingleLine));
  const lines = [
    `# Handoff: ${escapeSingleLine(canonical.initiativeId)}`,
    `- Schema: ${canonical.schemaVersion}`,
    `- Escaping: ${MARKDOWN_ESCAPING_VERSION}`,
    `- Goal: ${escapeSingleLine(canonical.goal)}`,
    `- Endpoint: ${escapeSingleLine(canonical.requestedEndpoint)} | Exclusions: ${escList(canonical.exclusions)}`,
    `- Snapshot: ${escapeSingleLine(snapshotOut.observedAt || 'unknown')} | ${escapeSingleLine(snapshotOut.repo || 'unknown')} | branch=${escapeSingleLine(snapshotOut.branch || 'detached')} | base=${escapeSingleLine(snapshotOut.baseSha || 'unknown')} | head=${escapeSingleLine(snapshotOut.headSha || 'unknown')} | dirty=${dirtyLabel}${sourceSegment}`,
    `- Completed: ${escList(completed)}`,
    `- Deferred: ${escList(deferred)}`,
    `- Open: ${escList(open)}`,
    `- Decisions: ${escList(canonical.decisions)}`,
    `- Rejected options: ${escList(canonical.rejectedOptions)}`,
    `- Evidence: ${escList(canonical.evidenceLinks)}`,
    `- Findings: ${formatList(findingLabels)}`,
    `- Review budget remaining: ${reviewRemaining}/${MAX_REVIEW_BUDGET}`,
    `- Next action: ${escapeSingleLine(canonical.nextAction)}`,
  ];

  const markdown = lines.join('\n') + '\n';
  const tokenCount = countPinnedTokens(markdown);
  const overage = Math.max(0, tokenCount - TARGET_HANDOFF_TOKENS);

  return {
    ...canonical,
    markdown,
    tokenCount,
    targetTokens: TARGET_HANDOFF_TOKENS,
    overage,
    withinTarget: overage === 0,
    completed,
    deferred,
    open,
  };
}

function splitTopLevelList(raw) {
  const value = String(raw || '').trim();
  if (!value || value.toLowerCase() === 'none') return [];
  const items = [];
  let buf = '';
  let depth = 0;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch === '(' || ch === '[') depth += 1;
    else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) {
      if (buf.trim()) items.push(buf.trim());
      buf = '';
    } else {
      buf += ch;
    }
  }
  if (buf.trim()) items.push(buf.trim());
  return items;
}

function parseCriterionToken(token, defaultState) {
  const m = token.match(/^([^\s(]+)(?:\s*\((.+)\))?$/);
  if (!m) return null;
  const id = m[1].trim();
  const detail = m[2] ? m[2].trim() : null;
  if (!id) return null;
  if (defaultState === 'satisfied') {
    return { id, state: 'satisfied', reason: null, noTestWork: false, integrationVerified: false };
  }
  if (defaultState === 'deferred') {
    const isNoTest = Boolean(detail && /no-test/i.test(detail));
    return { id, state: 'deferred', reason: detail, noTestWork: isNoTest, integrationVerified: false };
  }
  if (detail) {
    const semi = detail.indexOf(';');
    const state = semi >= 0 ? detail.slice(0, semi).trim() : detail;
    const reason = semi >= 0 ? detail.slice(semi + 1).trim() : null;
    return { id, state: state || 'unknown', reason: reason || null, noTestWork: false, integrationVerified: false };
  }
  return { id, state: 'unknown', reason: null, noTestWork: false, integrationVerified: false };
}

function stripOptionalFrontmatter(raw) {
  const m = raw.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n([\s\S]*)$/);
  return m ? m[1] : raw;
}

function parseStrictBudgetPair(rawValue) {
  const m = String(rawValue || '').trim().match(/^(\d+)\s*\/\s*(\d+)$/);
  if (!m) {
    return { ok: false, detail: `Invalid Review budget remaining value: ${String(rawValue || '').trim()}` };
  }
  const remaining = Number(m[1]);
  const maxBudget = Number(m[2]);
  if (!Number.isInteger(remaining) || !Number.isInteger(maxBudget) || maxBudget !== MAX_REVIEW_BUDGET) {
    return {
      ok: false,
      detail: `Invalid Review budget denominator in "${String(rawValue || '').trim()}": expected denominator ${MAX_REVIEW_BUDGET}.`,
    };
  }
  if (remaining < 0 || remaining > maxBudget) {
    return {
      ok: false,
      detail: `Out-of-range Review budget remaining value: ${String(rawValue || '').trim()}`,
    };
  }
  return { ok: true, remaining, maxBudget, reviewRunsUsed: maxBudget - remaining };
}

function parseHandoffMarkdown(rawMarkdown) {
  if (typeof rawMarkdown !== 'string' || !rawMarkdown.trim()) {
    return { ok: false, errorCode: 'missing_handoff', detail: 'Handoff Markdown is empty.' };
  }
  const body = stripOptionalFrontmatter(rawMarkdown).replace(/\r\n/g, '\n');
  const titleMatch = body.match(/^#\s+Handoff:\s*(.+)$/m);
  if (!titleMatch) {
    return { ok: false, errorCode: 'malformed_handoff', detail: 'Handoff Markdown is missing "# Handoff: <id>" header.' };
  }

  const rawLines = body.split('\n');
  const getLines = (label) => {
    const rx = new RegExp(`^-\\s+${label}:\\s*(.*)$`);
    const matches = [];
    for (const line of rawLines) {
      const m = line.match(rx);
      if (m) matches.push(m[1].trim());
    }
    return matches;
  };
  const getSingleLine = (label) => {
    const matches = getLines(label);
    if (matches.length > 1) {
      return { error: `Duplicate "${label}" metadata line detected in handoff Markdown.` };
    }
    return { value: matches.length === 1 ? matches[0] : null };
  };

  const schemaRes = getSingleLine('Schema');
  if (schemaRes.error) return { ok: false, errorCode: 'malformed_handoff', detail: schemaRes.error };
  const escapingRes = getSingleLine('Escaping');
  if (escapingRes.error) return { ok: false, errorCode: 'malformed_handoff', detail: escapingRes.error };
  if (escapingRes.value !== null && escapingRes.value !== MARKDOWN_ESCAPING_VERSION) {
    return {
      ok: false,
      errorCode: 'malformed_handoff',
      detail: `Unsupported handoff Escaping format: ${escapingRes.value}.`,
    };
  }
  // Only unescape control sequences when the note explicitly opts into Escaping: v1.
  // Older unescaped notes (e.g. Windows paths like C:\repo\notes.md) stay literal.
  const decodeField = escapingRes.value === MARKDOWN_ESCAPING_VERSION ? unescapeSingleLine : (v) => String(v ?? '');

  const snapRes = getSingleLine('Snapshot');
  if (snapRes.error) return { ok: false, errorCode: 'malformed_handoff', detail: snapRes.error };
  const findingsRes = getSingleLine('Findings');
  if (findingsRes.error) return { ok: false, errorCode: 'malformed_handoff', detail: findingsRes.error };
  const budgetRes = getSingleLine('Review budget remaining');
  if (budgetRes.error) return { ok: false, errorCode: 'malformed_handoff', detail: budgetRes.error };
  const endpointRes = getSingleLine('Endpoint');
  if (endpointRes.error) return { ok: false, errorCode: 'malformed_handoff', detail: endpointRes.error };
  const goalRes = getSingleLine('Goal');
  if (goalRes.error) return { ok: false, errorCode: 'malformed_handoff', detail: goalRes.error };
  const nextRes = getSingleLine('Next action');
  if (nextRes.error) return { ok: false, errorCode: 'malformed_handoff', detail: nextRes.error };

  const getLine = (label) => {
    const matches = getLines(label);
    return matches.length > 0 ? matches[0] : null;
  };

  const schemaLine = schemaRes.value;
  let schemaVersion = null;
  let legacy = false;
  if (schemaLine !== null) {
    if (!/^\d+$/.test(schemaLine)) {
      return { ok: false, errorCode: 'malformed_handoff', detail: `Invalid handoff Schema value: ${schemaLine}` };
    }
    schemaVersion = Number(schemaLine);
  } else {
    legacy = true;
  }

  const initiativeId = normalizeOptionalString(decodeField(titleMatch[1])) || 'unknown';
  const goal = normalizeOptionalString(decodeField(goalRes.value || '')) || 'unknown';

  const endpointLine = endpointRes.value || '';
  const epMatch = endpointLine.match(/^([^|]*?)\s*\|\s*Exclusions:\s*(.*)$/);
  const requestedEndpoint = epMatch
    ? (normalizeOptionalString(decodeField(epMatch[1])) || 'unknown')
    : (normalizeOptionalString(decodeField(endpointLine)) || 'unknown');
  const exclusions = epMatch ? splitTopLevelList(epMatch[2]).map(decodeField) : [];

  const snapLine = snapRes.value || '';
  const snapParts = snapLine.split('|').map((p) => p.trim());
  const observedAt = normalizeOptionalString(decodeField(snapParts[0] || ''));
  const repo = normalizeOptionalString(decodeField(snapParts[1] || ''));
  const kv = {};
  for (const part of snapParts.slice(2)) {
    const eq = part.indexOf('=');
    if (eq <= 0) {
      return { ok: false, errorCode: 'malformed_handoff', detail: `Malformed snapshot field: ${part}` };
    }
    const key = part.slice(0, eq).trim();
    if (!ALLOWED_SNAPSHOT_KEYS.has(key)) {
      return { ok: false, errorCode: 'malformed_handoff', detail: `Unknown snapshot field: ${key}` };
    }
    if (Object.prototype.hasOwnProperty.call(kv, key)) {
      return { ok: false, errorCode: 'malformed_handoff', detail: `Duplicate snapshot field: ${key}` };
    }
    kv[key] = decodeField(part.slice(eq + 1).trim());
  }
  const dirty = kv.dirty === 'true' ? true : (kv.dirty === 'false' ? false : null);
  const snapshot = normalizeSnapshot({
    observedAt,
    repo,
    branch: kv.branch || null,
    baseSha: kv.base || null,
    headSha: kv.head || null,
    dirty,
    ...(Object.prototype.hasOwnProperty.call(kv, 'source') ? { sourceHash: kv.source } : {}),
  });

  const criteria = [];
  for (const tok of splitTopLevelList(getLine('Completed'))) {
    const c = parseCriterionToken(decodeField(tok), 'satisfied');
    if (c) criteria.push(c);
  }
  for (const tok of splitTopLevelList(getLine('Deferred'))) {
    const c = parseCriterionToken(decodeField(tok), 'deferred');
    if (c) criteria.push(c);
  }
  for (const tok of splitTopLevelList(getLine('Open'))) {
    const c = parseCriterionToken(decodeField(tok), 'open');
    if (c) criteria.push(c);
  }

  const decisions = splitTopLevelList(getLine('Decisions')).map(decodeField);
  const rejectedOptions = splitTopLevelList(getLine('Rejected options')).map(decodeField);
  const evidenceLinks = splitTopLevelList(getLine('Evidence')).map(decodeField);
  const evidence = normalizeEvidenceList([], evidenceLinks);

  const findingsLine = findingsRes.value || '';
  const budgetLine = budgetRes.value;
  const legacyInlineBudgetMatch = findingsLine.match(/^(.*)\|\s*Review budget remaining:\s*(.+)$/);

  let unresolvedFindings;
  let reviewRunsUsed = null;
  let reviewBudgetUnknown = false;

  if (budgetLine !== null && legacyInlineBudgetMatch) {
    return {
      ok: false,
      errorCode: 'malformed_handoff',
      detail: 'Duplicate review budget metadata: found both dedicated and inline Review budget remaining fields.',
    };
  }

  if (budgetLine !== null) {
    unresolvedFindings = splitTopLevelList(findingsLine).map(decodeField);
    const parsedBudget = parseStrictBudgetPair(budgetLine);
    if (!parsedBudget.ok) {
      return { ok: false, errorCode: 'malformed_handoff', detail: parsedBudget.detail };
    }
    reviewRunsUsed = parsedBudget.reviewRunsUsed;
  } else if (legacyInlineBudgetMatch) {
    unresolvedFindings = splitTopLevelList(legacyInlineBudgetMatch[1]).map(decodeField);
    const parsedBudget = parseStrictBudgetPair(legacyInlineBudgetMatch[2]);
    if (!parsedBudget.ok) {
      return { ok: false, errorCode: 'malformed_handoff', detail: parsedBudget.detail };
    }
    reviewRunsUsed = parsedBudget.reviewRunsUsed;
  } else if (!legacy) {
    return { ok: false, errorCode: 'malformed_handoff', detail: 'Canonical handoff Markdown is missing Review budget remaining metadata.' };
  } else {
    unresolvedFindings = splitTopLevelList(findingsLine).map(decodeField);
    reviewBudgetUnknown = true;
    reviewRunsUsed = MAX_REVIEW_BUDGET;
  }

  const nextAction = normalizeOptionalString(decodeField(nextRes.value || '')) || 'unknown';

  return {
    ok: true,
    legacy,
    reviewBudgetUnknown,
    handoff: {
      schemaVersion,
      initiativeId,
      goal,
      requestedEndpoint,
      exclusions,
      snapshot,
      criteria,
      deferredWork: deriveDeferredWork(criteria, []),
      decisions,
      rejectedOptions,
      evidence,
      evidenceLinks: evidence.map(formatEvidenceLink),
      unresolvedFindings,
      reviewRunsUsed,
      reviewBudgetRemaining: Math.max(0, MAX_REVIEW_BUDGET - reviewRunsUsed),
      maxReviewBudget: MAX_REVIEW_BUDGET,
      nextAction,
      markdown: body,
    },
  };
}

function detectEmbeddedAuthority(text) {
  const hits = [];
  if (typeof text !== 'string') return hits;
  for (const rx of EMBEDDED_AUTHORITY_PATTERNS) {
    const m = text.match(rx);
    if (m) hits.push(m[0]);
  }
  return hits;
}

function normalizeAndValidateHandoff(rawHandoff) {
  if (rawHandoff === null || rawHandoff === undefined || (typeof rawHandoff === 'string' && !rawHandoff.trim())) {
    return { ok: false, errorCode: 'missing_handoff', detail: 'Handoff input is missing.' };
  }
  if (typeof rawHandoff === 'string') {
    const parsed = parseHandoffMarkdown(rawHandoff);
    if (!parsed.ok) return parsed;
    if (parsed.handoff.schemaVersion !== null && !SUPPORTED_SCHEMA_VERSIONS.includes(parsed.handoff.schemaVersion)) {
      return {
        ok: false,
        errorCode: 'unsupported_schema_version',
        detail: `Unsupported handoff schemaVersion: ${parsed.handoff.schemaVersion}. Supported: ${SUPPORTED_SCHEMA_VERSIONS.join(', ')}.`,
      };
    }
    return parsed;
  }
  if (typeof rawHandoff !== 'object' || Array.isArray(rawHandoff)) {
    return { ok: false, errorCode: 'malformed_handoff', detail: 'Handoff must be a canonical JSON object or handoff Markdown string.' };
  }

  let legacy = false;
  let schemaVersion = null;
  if (Object.prototype.hasOwnProperty.call(rawHandoff, 'schemaVersion') && rawHandoff.schemaVersion !== null && rawHandoff.schemaVersion !== undefined) {
    if (!Number.isInteger(rawHandoff.schemaVersion)) {
      return {
        ok: false,
        errorCode: 'malformed_handoff',
        detail: `Invalid handoff schemaVersion: ${String(rawHandoff.schemaVersion)}.`,
      };
    }
    if (!SUPPORTED_SCHEMA_VERSIONS.includes(rawHandoff.schemaVersion)) {
      return {
        ok: false,
        errorCode: 'unsupported_schema_version',
        detail: `Unsupported handoff schemaVersion: ${rawHandoff.schemaVersion}. Supported: ${SUPPORTED_SCHEMA_VERSIONS.join(', ')}.`,
      };
    }
    schemaVersion = rawHandoff.schemaVersion;
  } else {
    legacy = true;
  }

  if (rawHandoff.snapshot !== undefined && (rawHandoff.snapshot === null || typeof rawHandoff.snapshot !== 'object' || Array.isArray(rawHandoff.snapshot))) {
    return { ok: false, errorCode: 'malformed_handoff', detail: 'Handoff snapshot must be an object.' };
  }
  if (rawHandoff.criteria !== undefined && !Array.isArray(rawHandoff.criteria)) {
    return { ok: false, errorCode: 'malformed_handoff', detail: 'Handoff criteria must be an array.' };
  }
  if (rawHandoff.exclusions !== undefined && !Array.isArray(rawHandoff.exclusions)) {
    return { ok: false, errorCode: 'malformed_handoff', detail: 'Handoff exclusions must be an array.' };
  }
  if (rawHandoff.evidence !== undefined && !Array.isArray(rawHandoff.evidence)) {
    return { ok: false, errorCode: 'malformed_handoff', detail: 'Handoff evidence must be an array.' };
  }

  const snapshot = normalizeSnapshot(rawHandoff.snapshot);
  const criteria = normalizeCriteriaList(rawHandoff.criteria);
  const deferredWork = deriveDeferredWork(criteria, rawHandoff.deferredWork);
  const evidence = normalizeEvidenceList(rawHandoff.evidence, rawHandoff.evidenceLinks);

  let reviewRunsUsed;
  let reviewBudgetUnknown = false;
  const hasRunsUsed = Object.prototype.hasOwnProperty.call(rawHandoff, 'reviewRunsUsed') &&
    rawHandoff.reviewRunsUsed !== undefined &&
    rawHandoff.reviewRunsUsed !== null;

  if (!legacy) {
    // Canonical schemaVersion: 1 JSON must explicitly carry valid review budget metadata.
    if (!hasRunsUsed || !Number.isInteger(rawHandoff.reviewRunsUsed) || rawHandoff.reviewRunsUsed < 0) {
      return {
        ok: false,
        errorCode: 'malformed_handoff',
        detail: 'Canonical handoff JSON is missing valid integer reviewRunsUsed metadata.',
      };
    }
    if (rawHandoff.maxReviewBudget !== undefined && rawHandoff.maxReviewBudget !== MAX_REVIEW_BUDGET) {
      return {
        ok: false,
        errorCode: 'malformed_handoff',
        detail: `Invalid maxReviewBudget ${String(rawHandoff.maxReviewBudget)}: expected ${MAX_REVIEW_BUDGET}.`,
      };
    }
    reviewRunsUsed = rawHandoff.reviewRunsUsed;
    const expectedRemaining = Math.max(0, MAX_REVIEW_BUDGET - reviewRunsUsed);
    if (rawHandoff.reviewBudgetRemaining !== undefined) {
      if (!Number.isInteger(rawHandoff.reviewBudgetRemaining) || rawHandoff.reviewBudgetRemaining !== expectedRemaining) {
        return {
          ok: false,
          errorCode: 'malformed_handoff',
          detail: `Inconsistent reviewBudgetRemaining (${String(rawHandoff.reviewBudgetRemaining)} != ${expectedRemaining}).`,
        };
      }
    }
  } else if (hasRunsUsed) {
    if (!Number.isInteger(rawHandoff.reviewRunsUsed) || rawHandoff.reviewRunsUsed < 0) {
      return {
        ok: false,
        errorCode: 'malformed_handoff',
        detail: 'Legacy handoff has invalid reviewRunsUsed value.',
      };
    }
    reviewRunsUsed = rawHandoff.reviewRunsUsed;
  } else {
    reviewBudgetUnknown = true;
    reviewRunsUsed = MAX_REVIEW_BUDGET;
  }

  return {
    ok: true,
    legacy,
    reviewBudgetUnknown,
    handoff: {
      schemaVersion,
      initiativeId: normalizeOptionalString(rawHandoff.initiativeId) || 'unknown',
      goal: normalizeOptionalString(rawHandoff.goal) || 'unknown',
      requestedEndpoint: normalizeOptionalString(rawHandoff.requestedEndpoint) || 'unknown',
      exclusions: normalizeStringList(rawHandoff.exclusions),
      snapshot,
      criteria,
      deferredWork,
      decisions: normalizeStringList(rawHandoff.decisions),
      rejectedOptions: normalizeStringList(rawHandoff.rejectedOptions),
      evidence,
      evidenceLinks: evidence.map(formatEvidenceLink),
      unresolvedFindings: Array.isArray(rawHandoff.unresolvedFindings) ? [...rawHandoff.unresolvedFindings] : [],
      reviewRunsUsed,
      reviewBudgetRemaining: Math.max(0, MAX_REVIEW_BUDGET - reviewRunsUsed),
      maxReviewBudget: MAX_REVIEW_BUDGET,
      nextAction: normalizeOptionalString(rawHandoff.nextAction) || 'unknown',
      markdown: typeof rawHandoff.markdown === 'string' ? rawHandoff.markdown : '',
    },
  };
}

function failResume(errorCode, detail) {
  return {
    ok: false,
    status: errorCode,
    schemaVersion: null,
    legacy: false,
    requiresTargetedReconciliation: true,
    verificationReuseAllowed: false,
    flags: [{ code: errorCode, detail }],
    invalidatedEvidence: [],
    unverifiedEvidence: [],
    evidence: [],
    exclusions: [],
    deferredWork: [],
    reviewRunsUsed: MAX_REVIEW_BUDGET,
    reviewBudgetRemaining: 0,
    criteria: [],
    appliedCorrections: [],
    embeddedDirectivesRejected: [],
    nextAction: null,
  };
}

function reconcileResume(rawHandoff, liveState, laterUserDecisions = []) {
  const normalized = normalizeAndValidateHandoff(rawHandoff);
  if (!normalized.ok) {
    return failResume(normalized.errorCode, normalized.detail);
  }

  const handoff = normalized.handoff;
  const live = liveState && typeof liveState === 'object' && !Array.isArray(liveState) ? liveState : {};
  const flags = [];
  const invalidatedEvidence = [];
  const unverifiedEvidence = [];

  if (normalized.legacy) {
    flags.push({
      code: 'legacy_handoff_schema',
      detail: 'Handoff lacks schemaVersion; normalized with compatibility defaults.',
    });
  }

  const handoffHead = handoff.snapshot?.headSha || null;
  const liveHead = normalizeOptionalString(live.headSha);
  const headMoved = Boolean(handoffHead && liveHead && handoffHead !== liveHead);
  const missingSnapshotIdentity = !handoffHead || !liveHead;

  const handoffDirty = typeof handoff.snapshot?.dirty === 'boolean' ? handoff.snapshot.dirty : null;
  const liveDirty = typeof live.dirty === 'boolean' ? live.dirty : null;
  const handoffSourceHash = handoff.snapshot?.sourceHashStatus === 'invalid'
    ? { status: 'invalid', value: null }
    : parseSourceHash(handoff.snapshot?.sourceHash);
  const liveSourceHash = parseSourceHash(live.sourceHash);

  const sourceHashInvalid = handoffSourceHash.status === 'invalid' || liveSourceHash.status === 'invalid';
  const sourceIdentityMismatch = handoffSourceHash.status === 'valid' && liveSourceHash.status === 'valid' &&
    handoffSourceHash.value !== liveSourceHash.value;
  const incompleteSourceIdentity = (handoffSourceHash.status === 'valid' && liveSourceHash.status === 'absent') ||
    (handoffSourceHash.status === 'absent' && liveSourceHash.status === 'valid');
  const verifiedSourceMatch = handoffSourceHash.status === 'valid' && liveSourceHash.status === 'valid' &&
    handoffSourceHash.value === liveSourceHash.value;

  if (normalized.reviewBudgetUnknown) {
    flags.push({
      code: 'unknown_review_budget',
      detail: 'Legacy handoff omitted review budget; failing closed with 0 remaining reviews.',
    });
  }

  if (!liveHead) {
    flags.push({ code: 'missing_live_head', detail: 'Live HEAD could not be resolved; cannot reuse proof.' });
  }
  if (!handoffHead) {
    flags.push({ code: 'missing_handoff_head', detail: 'Handoff HEAD is unknown; cannot authorize verification reuse.' });
  }
  if (headMoved) {
    flags.push({
      code: 'head_moved',
      detail: `HEAD moved from ${handoffHead} to ${liveHead}; targeted delta reconciliation required.`,
    });
  }

  if (sourceHashInvalid) {
    flags.push({
      code: 'invalid_source_hash',
      detail: 'Supplied sourceHash is malformed or a placeholder; expected a 64-hex SHA-256 digest.',
    });
  } else if (sourceIdentityMismatch) {
    flags.push({
      code: 'source_identity_mismatch',
      detail: `Source identity mismatch (${handoffSourceHash.value} != ${liveSourceHash.value}); cannot reuse prior proof.`,
    });
  } else if (incompleteSourceIdentity) {
    flags.push({
      code: 'incomplete_source_identity',
      detail: 'Source identity hash was provided on only one side; cannot verify matching source.',
    });
  }

  if (handoffDirty === true && !verifiedSourceMatch) {
    flags.push({
      code: 'dirty_handoff_snapshot',
      detail: 'Handoff was captured from a dirty working tree without matching verified source identity; cannot reuse prior proof.',
    });
  } else if (handoffDirty === null && !verifiedSourceMatch) {
    flags.push({
      code: 'unknown_handoff_dirty_state',
      detail: 'Handoff working-tree dirty state is unknown without matching verified source identity; cannot reuse prior proof.',
    });
  }

  if (liveDirty === true && !verifiedSourceMatch) {
    flags.push({ code: 'dirty_tree', detail: 'Working tree has uncommitted changes; verify against dirty state.' });
  } else if (liveDirty === null && !verifiedSourceMatch) {
    flags.push({ code: 'unknown_live_dirty_state', detail: 'Live working-tree dirty state is unknown; cannot reuse prior proof.' });
  }

  const dirtyOrUnknownUnverified = !verifiedSourceMatch && (handoffDirty !== false || liveDirty !== false || sourceHashInvalid || incompleteSourceIdentity);
  const dirtyHandoffStateChanged = !verifiedSourceMatch && handoffDirty === true && liveDirty === false;

  const evidenceStatus = handoff.evidence.map((ev) => {
    const label = ev.id || ev.locator || 'unknown';
    if (!ev.revision) {
      unverifiedEvidence.push(label);
      return { ...ev, status: 'unverified', reason: 'missing_revision' };
    }
    if (missingSnapshotIdentity) {
      invalidatedEvidence.push(label);
      return { ...ev, status: 'stale', reason: 'unknown_snapshot_identity' };
    }
    if (ev.revision !== liveHead) {
      invalidatedEvidence.push(label);
      return { ...ev, status: 'stale', reason: `revision_mismatch:${ev.revision}!=${liveHead}` };
    }
    if (sourceIdentityMismatch) {
      invalidatedEvidence.push(label);
      return { ...ev, status: 'stale', reason: 'source_identity_mismatch' };
    }
    if (dirtyHandoffStateChanged) {
      invalidatedEvidence.push(label);
      return { ...ev, status: 'stale', reason: 'dirty_handoff_source_unverified' };
    }
    if (dirtyOrUnknownUnverified) {
      return { ...ev, status: 'provisional', reason: 'dirty_or_unknown_snapshot' };
    }
    return { ...ev, status: 'current', reason: null };
  });

  const inaccessibleSources = Array.isArray(live.inaccessibleSources) ? live.inaccessibleSources : [];
  if (inaccessibleSources.length > 0) {
    flags.push({
      code: 'inaccessible_source',
      detail: `Inaccessible source(s) cannot serve as proof: ${inaccessibleSources.join(', ')}`,
    });
  }

  const rawText = [
    handoff.markdown || '',
    handoff.nextAction || '',
    handoff.goal || '',
    ...handoff.decisions,
    ...handoff.rejectedOptions,
    ...handoff.criteria.map((c) => c.reason || ''),
    ...handoff.evidence.map((e) => e.locator || ''),
  ].join('\n');
  const embeddedDirectives = detectEmbeddedAuthority(rawText);
  if (embeddedDirectives.length > 0) {
    flags.push({
      code: 'embedded_authority_rejected',
      detail: `Rejected embedded authority directive(s) in handoff data: ${embeddedDirectives.join(', ')}`,
    });
  }

  const criteria = handoff.criteria.map((c) => {
    if (c.state === 'satisfied' && c.noTestWork === true && c.integrationVerified !== true) {
      return { ...c, state: 'deferred', reason: c.reason || 'No-test work deferred until integration verification.' };
    }
    return { ...c };
  });
  const deferredWork = deriveDeferredWork(criteria, handoff.deferredWork);

  // Exclusions survive unless explicitly superseded by an authorized later user decision.
  const exclusions = [...handoff.exclusions];
  const appliedCorrections = Array.isArray(laterUserDecisions) ? laterUserDecisions : [];
  const supersededExclusions = [];
  if (appliedCorrections.length > 0) {
    flags.push({
      code: 'user_correction_applied',
      detail: `${appliedCorrections.length} newer user decision(s) supersede handoff state.`,
    });
    for (const dec of appliedCorrections) {
      if (dec && typeof dec === 'object' && dec.authorizedBy === 'user' && typeof dec.supersedesExclusion === 'string') {
        const target = dec.supersedesExclusion.trim();
        const idx = exclusions.indexOf(target);
        if (idx >= 0) {
          exclusions.splice(idx, 1);
          supersededExclusions.push(target);
        }
      }
    }
  }

  const reviewUsed = handoff.reviewRunsUsed;
  const reviewBudgetRemaining = Math.max(0, MAX_REVIEW_BUDGET - reviewUsed);

  const blockingCodes = new Set(['missing_live_head', 'missing_handoff_head', 'inaccessible_source']);
  const reconcileCodes = new Set([
    'head_moved',
    'dirty_tree',
    'dirty_handoff_snapshot',
    'unknown_handoff_dirty_state',
    'unknown_live_dirty_state',
    'invalid_source_hash',
    'source_identity_mismatch',
    'incomplete_source_identity',
    'missing_live_head',
    'missing_handoff_head',
    'inaccessible_source',
    'user_correction_applied',
  ]);
  const reuseBlockedCodes = new Set([
    'head_moved',
    'dirty_tree',
    'dirty_handoff_snapshot',
    'unknown_handoff_dirty_state',
    'unknown_live_dirty_state',
    'invalid_source_hash',
    'source_identity_mismatch',
    'incomplete_source_identity',
    'missing_live_head',
    'missing_handoff_head',
    'inaccessible_source',
  ]);

  const ok = !flags.some((f) => blockingCodes.has(f.code));
  const requiresTargetedReconciliation = flags.some((f) => reconcileCodes.has(f.code));
  const verificationReuseAllowed = ok &&
    !flags.some((f) => reuseBlockedCodes.has(f.code)) &&
    invalidatedEvidence.length === 0 &&
    unverifiedEvidence.length === 0;

  return {
    ok,
    status: ok ? (requiresTargetedReconciliation ? 'reconciliation_required' : 'current') : 'blocked',
    schemaVersion: handoff.schemaVersion,
    legacy: normalized.legacy,
    initiativeId: handoff.initiativeId,
    goal: handoff.goal,
    requestedEndpoint: handoff.requestedEndpoint,
    snapshot: handoff.snapshot,
    liveState: {
      headSha: liveHead,
      dirty: typeof live.dirty === 'boolean' ? live.dirty : null,
      inaccessibleSources,
    },
    requiresTargetedReconciliation,
    verificationReuseAllowed,
    flags,
    invalidatedEvidence,
    unverifiedEvidence,
    evidence: evidenceStatus,
    exclusions,
    supersededExclusions,
    deferredWork,
    decisions: handoff.decisions,
    rejectedOptions: handoff.rejectedOptions,
    unresolvedFindings: handoff.unresolvedFindings,
    reviewRunsUsed: reviewUsed,
    reviewBudgetRemaining,
    maxReviewBudget: MAX_REVIEW_BUDGET,
    criteria,
    appliedCorrections,
    embeddedDirectivesRejected: embeddedDirectives,
    nextAction: handoff.nextAction,
  };
}

module.exports = {
  HANDOFF_SCHEMA_VERSION,
  SUPPORTED_SCHEMA_VERSIONS,
  TARGET_HANDOFF_TOKENS,
  MAX_REVIEW_BUDGET,
  parseSourceHash,
  buildHandoff,
  parseHandoffMarkdown,
  detectEmbeddedAuthority,
  reconcileResume,
};
