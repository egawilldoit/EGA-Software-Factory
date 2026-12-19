# Factory v3.0.0 — Integrated Release Qualification & Rollback Report (F15 / #36)

**Branch:** `feat/v3.0.0` (based on `main`)
**Baseline:** `v2.3.0` (`5cbcd889bc45afd205c3da7e07a650bd06baf5f7`)
**Previous reviewed HEAD:** `19c5bc795972c0e878b114f7faa3786d9078b327`
**Release decision:** **HOLD for `v3.0.0` stable tag** until hosted Ubuntu/macOS CI passes on the pushed corrective commit and real fresh-session behavioral/token qualification completes against matched `v2.3.0` and `v3.0.0` environments.

## 1. Completed slices (F01–F15 / #22–#36)

| Slice | Issue | Module(s) & Verification | Status |
| --- | --- | --- | --- |
| F01 | #22 | `lib/eval.js`, `fixtures/eval/PROTOCOL.md`, `tests/eval/f01-baseline.test.js` (7/7 pass) | Implemented & verified (release mode fails closed; synthetic separated from real) |
| F02 | #23 | `lib/metrics.js`, `tests/eval/f02-metrics.test.js` (8/8 pass) | Implemented & verified (independent per-metric coverage; partial totals separated) |
| F03 | #24 | `lib/evidence.js`, `tests/eval/f03-evidence.test.js` (5/5 pass) | Implemented & verified (fails closed on failed criteria & missing revision) |
| F04 | #25 | `lib/handoff.js`, `lib/cli.js` (`handoff`, `resume`), `tests/eval/f04-handoff.test.js` (3/3 pass) | Implemented & verified (canonical `schemaVersion: 1` JSON + Markdown round-trip) |
| F05 | #26 | `lib/memory-note.js`, `lib/cli.js` (`handoff --write-note --expected-hash`), `tests/eval/f05-memory-note.test.js` (4/4 pass) | Implemented & verified (CLI optimistic concurrency, lockfile, metadata checks) |
| F06 | #27 | `skills/factory/SKILL.md`, `skills/factory-verify/SKILL.md`, `tests/eval/f06-context-reduction.test.js` (1/1 pass) | Implemented & statically measured (see caveat below) |
| F07 | #28 | `lib/routing.js`, `lib/cli.js` (`route`), `tests/eval/f07-routing.test.js` (4/4 pass) | Implemented & verified (CLI + table matrix) |
| F08 | #29 | `lib/initiative.js`, `tests/eval/f08-initiative.test.js` (3/3 pass) | Implemented & verified (DAG & resume) |
| F09 | #30 | `lib/review-continuity.js`, `tests/eval/f09-review-continuity.test.js` (2/2 pass) | Implemented & verified (strict `headSha` required for head-bound reuse) |
| F10 | #31 | `lib/preflight.js`, `lib/summarize.js`, `lib/cli.js` (`preflight`, `summarize`), `tests/cli/f10-preflight-summarize.test.js` (2/2 pass) | Implemented & verified (bounded-memory full-stream scan past 256 KB) |
| F11 | #32 | `lib/gitlab.js`, `lib/cli.js` (`observe gitlab`), `tests/gate/f11-gitlab-observe.test.js` (3/3 pass) | Implemented & verified (sequential post-collection HEAD check, fails closed on HTTP error) |
| F12 | #33 | `lib/hook-check.js`, `lib/cli.js` (`check-file`, `hook post-edit`), `tests/cli/f12-hook-check.test.js` (2/2 pass) | Implemented & verified (portable `tool_profile.input.operations` supported; off by default) |
| F13 | #34 | `lib/scoring.js`, `lib/cli.js` (`score`), `tests/eval/f13-scoring.test.js` (2/2 pass) | Implemented & verified (CLI + calibration) |
| F14 | #35 | `lib/recurrence.js`, `lib/cli.js` (`analyze-recurrence`), `tests/eval/f14-recurrence.test.js` (2/2 pass) | Implemented & verified (CLI + proposals) |
| F15 | #36 | `package.json`, `.codex-plugin/plugin.json`, `.github/workflows/check.yml`, `.github/workflows/release.yml`, `tests/eval/f15-qualification.test.js` (3/3 pass) | Explicit `v2.3.0` fetch & peeled-commit verification in CI; shallow-clone + local upgrade/rollback verified |

Additional integration & regression suites:
- `tests/eval/pr37-regressions.test.js` (8/8 pass): covers PR #37 P1/P2 regressions across eval, evidence, metrics, memory notes, GitLab observer, portable hook, summarizer, and reuse checks.
- `tests/cli/v3-end-to-end-journey.test.js` (2/2 pass): exercises the full CLI journey with zero manual reconstruction between `factory handoff --json` and `factory resume --json`, Markdown memory-note resumption, and full resume safety matrix.

## 2. Second-review corrective findings (resolved)

1. **P1-01 — CI baseline qualification:** `.github/workflows/check.yml` now fetches `refs/tags/v2.3.0:refs/tags/v2.3.0` with `--no-tags --depth=1` and verifies the peeled commit equals `5cbcd889bc45afd205c3da7e07a650bd06baf5f7` before tests run. `.github/workflows/release.yml` performs the same identity verification (fetching only if absent). `tests/eval/f15-qualification.test.js` verifies the peeled commit before `git archive` and tests fail-closed behavior on missing or mismatched tags. Verified in a disposable shallow clone (fails before fetch, passes after fetch).
2. **P1-02 — Handoff/resume interoperability:** `lib/handoff.js` establishes one canonical `schemaVersion: 1` contract emitted directly by `factory handoff --json` and generates compact Markdown from that same state. `normalizeEvidenceList` normalizes structured `evidence` and plain `evidenceLinks` without inventing missing revisions and deduplicates by `locator + revision` so generated links do not duplicate structured entries. `reconcileResume` accepts canonical JSON, legacy objects (flagged), and Markdown notes (frontmatter stripped), fails closed on missing/malformed/unsupported schemas and unknown snapshot identity, invalidates stale revision-bound evidence on moved HEAD, keeps no-test work deferred, preserves exclusions unless superseded by `{ authorizedBy: 'user', supersedesExclusion }`, and rejects embedded authority directives.
3. **P2-01 — CLI memory-note concurrency:** `lib/cli.js` exposes `--expected-hash <sha256>` and forwards `input.expectedHash` (rejecting conflicting flag vs stdin values), returning non-zero exit status on conflict while preserving JSON diagnostics. `lib/memory-note.js` returns `contentHash` on writes and unchanged reads, validates `schema_version`, `project`, `initiative`, and 64-hex `content_hash` under the exclusive lockfile, returns `concurrent_write_conflict` with `currentHash` on stale hash or missing target with `expectedHash`, returns `expected_hash_required` on blind overwrites of differing content, and preserves manual edits and existing notes byte-for-byte.
4. **P2-02 — Per-metric usage coverage:** `lib/metrics.js` computes coverage independently across all seven metrics (`inputOutsideCacheRead`, `cacheRead`, `cacheWrite`, `output`, `elapsedMs`, `toolOutputBytes`, `verifiedCostUsd`). Partial observed totals live in `metrics[k].observedTotal` and `observedTotals[k]` with `complete: false`, while `totals[k]` and `perAcceptedOutcome[k]` stay `null` until complete. Valid zeros remain measured. `compareMetricReports` gates percentage deltas per metric and suppresses input/cacheRead deltas on incompatible cache conventions.
5. **P2-03 — Fail-closed release eval eligibility:** `lib/eval.js` defaults `compareBaselineVsCandidate` to `mode: 'release'` requiring a frozen manifest (`DEFAULT_RELEASE_MANIFEST` or explicit `manifest.requiredCases`), paired observations across the union of baseline and candidate keys (catching missing candidate pairs), distinct `trialId` for repeated trials (holding on duplicate `caseId`), matching model/host/OS/tools/cache condition/fixture identity/evidence category, known guidance identity (allowing baseline vs candidate differences while checking expected identities), `real_agent_behavior` evidence, and non-empty activation evidence. Exploratory comparisons pass `mode: 'exploratory'` and always return `releaseEligible: false`.

## 3. Before-and-after measurements (honest evidence categories)

- **Static routine skill prompt size (`F06`, `countPinnedTokens` whitespace/punctuation approximation — static validation only):**
  - `skills/factory/SKILL.md`: `1,478` approx tokens (`6,461` bytes) -> `1,004` approx tokens (`3,853` bytes) (**-32.1%**)
  - `skills/factory-verify/SKILL.md`: `1,665` approx tokens (`7,874` bytes) -> `622` approx tokens (`2,739` bytes) (**-62.6%**)
  - Combined static prompt size: `3,143` -> `1,626` approx tokens (**-48.3%**).
  - **Caveat:** `countPinnedTokens` is a deterministic whitespace/punctuation tokenizer approximation, not a provider billing tokenizer. Static prompt-size reduction does **not** prove real-world end-to-end model token savings.
- **Compact handoff size (`F04`, synthetic 4-stage fixture):** `< 350` approx tokens (`withinTarget: true`, `overage: 0`).
- **Real-agent fresh-session runs (`F01`–`F15` matched + held-out):** **BLOCKED / NOT RUN** — this harness does not expose isolated `v2.3.0` vs `v3.0.0` skill registration with per-session provider cache-aware token telemetry (`inputOutsideCacheRead`, `cacheRead`, `cacheWrite`, `output`) or verified separate activation logs without modifying user-installed skills or incurring external API spending. Synthetic fixtures validate deterministic graders, validators, and CLI contracts only and are never substituted for real agent behavior or real token-savings claims.

### Reproducible real-agent qualification procedure

1. Export `v2.3.0` (`5cbcd889bc45afd205c3da7e07a650bd06baf5f7`) and the candidate revision into isolated disposable directories and run `npm run build` in each.
2. In fresh agent sessions using the same pinned model, host, OS, tool availability, and cache condition (alternating baseline/candidate order), run all 4 matched cases and all 4 held-out variants from `lib/eval.js` (`DEFAULT_RELEASE_MANIFEST`).
3. Record actual skill discovery vs activation separately, exact criterion evidence, actions, and provider-reported usage counters (`cacheConvention`, `inputTokens`, `cacheReadTokens`, `cacheWriteTokens`, `outputTokens`, `elapsedMs`, `toolOutputBytes`, verified cost if available).
4. Evaluate behavior with `compareBaselineVsCandidate(base, cand, { manifest: { ...DEFAULT_RELEASE_MANIFEST, expectedBaselineGuidance, expectedCandidateGuidance } })` and usage with `aggregateAttempts()` / `compareMetricReports()`. Keep any unmeasured dimension `null` and hold on any missing case, comparability mismatch, activation gap, or regression.

## 4. Verification matrix & environment boundaries

Observed on Linux (`node v22`, local checkout):
- `npm run build`: **PASS** (`@egawilldoit/factory@3.0.0`, 24 bundle files, `Link closure: OK.`, Worker bundle `3.0.0`, 23 items).
- `npm run test:catalog`: **PASS** (`8/8`).
- `npm run test:v3`: **PASS** (`61/61`, including `f15-qualification` 3/3, `pr37-regressions` 8/8, `v3-end-to-end-journey` 2/2).
- `npm run test:gate`: **PASS** (`17/17`).
- `npm run test:package`: **PASS** (`25/25` scenarios).
- `npm test --prefix worker`: **PASS** (`33/33`).
- `bash tests/release/health-verification.sh`: **PASS** (`5/5`).
- `bash fixtures/t10/run-scenarios.sh`: **PASS** (`55/55` mock checks).
- `bash tests/scenarios/summary/run-scenarios.sh`: **PASS** (`20/20`).
- `git diff --check`: **PASS**.
- Isolated `npm pack` install check (`egawilldoit-factory-3.0.0.tgz`, sha256 `5a593bed509ef28e5bcbf45dedc179de0b6eea3995c1b648e419cb5575ccb799`): **PASS** (`install`, `doctor`, `handoff --write-note`, `resume`).
- Shallow-clone baseline verification: **PASS** (fails before `git fetch --no-tags --depth=1`, passes 3/3 after fetch & peeled-SHA verification).
- **Live GitLab MR parity (`F11`) & host-specific hook activation (`F12`):** **Unverified live** — mocked read-only adapter and standalone `check-file` / portable `hook post-edit` pass; live host client versions remain unverified until exercised on each target host.

## 5. Migration notes & compatibility

- **Backward compatibility:** Existing `install`, `update`, `doctor`, `rollback`, `uninstall`, `init`, `gate`, and `merge` CLI commands, `.factory.json` policy schema, and task summary schemas 1 & 2 remain compatible. Legacy handoffs without `schemaVersion` are normalized with a `legacy_handoff_schema` flag.
- **Opt-in defaults:** Private working memory notes (`lib/memory-note.js`) and the PostToolUse edit hook (`factory hook post-edit`) remain **disabled by default**.
- **CLI contract updates:** `factory handoff --write-note` supports `--expected-hash <sha256>` (and `expectedHash` in JSON stdin) and exits non-zero on conflict; `factory handoff --json` emits canonical `schemaVersion: 1` state directly consumable by `factory resume --json` without manual reconstruction.

## 6. Channel-specific rollback procedures

1. **Local installer:** Run `factory rollback` to restore the previous `v2.3.0` bundle while preserving local edits and any private working memory notes.
2. **npm registry:** Never unpublish or overwrite `v3.0.0`. Point users to `npm install -g @egawilldoit/factory@2.3.0` or publish a corrected patch release (`v3.0.1`).
3. **GitHub Releases & Tags:** Never move or force-push a published `v3.0.0` tag. Mark a broken release as superseded and issue a new tag.
4. **Cloudflare Worker (read-only MCP):** Roll back to the last known-good Worker deployment version via Cloudflare Workers version rollback (`wrangler rollback`); hosted MCP stays read-only throughout.
5. **Opt-in local features:** Remove `--enable-hook` / `EGA_FACTORY_HOOK_ENABLED=1` to disable edit hooks; omit `--write-note` / set `enabled: false` (and optionally delete user-owned notes manually) to disable private working memory notes.

## 7. Post-release comparison procedure

After authorized `v3.0.0` publication, compare the next **five** authorized comparable transitions against the `v2.3.0` baseline using `lib/eval.js` and `lib/metrics.js`, recording per-metric coverage, accepted outcomes, outside-cache input, avoidable reruns, and reconstruction questions. Investigate any new hard failure immediately and disable the affected optional path or revert through normal review.
