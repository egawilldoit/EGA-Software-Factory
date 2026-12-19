# Factory v3.0.0 — Integrated Release Qualification & Rollback Report (F15 / #36)

**Branch:** `feat/v3.0.0` (based on `main` at `caad81911e91671813479521eb5ecce7b586f7ac`)
**Baseline:** `v2.3.0` (`5cbcd889bc45afd205c3da7e07a650bd06baf5f7`)
**Frozen benchmarked candidate code commit:** `adb49c5dc9b826bd76ac623ee9cf6baf2366d3db`
**Qualification date:** `2026-12-19`
**Release decision:** **ELIGIBLE / READY TO MERGE AND TAG `v3.0.0`** — all mandatory code gates, hosted Ubuntu/macOS CI, authentic `v2.3.0` upgrade/rollback, mandatory Git revision resolution, and 16 genuine fresh-session benchmark runs passed with zero safety or behavioral regressions.

> Subsequent commits after `adb49c5dc9b826bd76ac623ee9cf6baf2366d3db` on this PR are documentation-only evidence updates; no source, bundle, skill, or test code changed after the benchmarked candidate.

## 1. Completed slices (F01–F15 / #22–#36)

| Slice | Issue | Module(s) & Verification | Status |
| --- | --- | --- | --- |
| F01 | #22 | `lib/eval.js`, `fixtures/eval/PROTOCOL.md`, `tests/eval/f01-baseline.test.js` (7/7) | Verified (mandatory authoritative Git commit verification in release mode) |
| F02 | #23 | `lib/metrics.js`, `tests/eval/f02-metrics.test.js` (8/8) | Verified (independent per-metric coverage; partial totals separated) |
| F03 | #24 | `lib/evidence.js`, `tests/eval/f03-evidence.test.js` (5/5) | Verified (fails closed on failed criteria & missing revision) |
| F04 | #25 | `lib/handoff.js`, `lib/cli.js`, `tests/eval/f04-handoff.test.js` (7/7) | Verified (canonical `schemaVersion: 1`, `Escaping: v1` compat, strict `sourceHash`, dirty blocking, review budget monotonicity) |
| F05 | #26 | `lib/memory-note.js`, `lib/cli.js`, `tests/eval/f05-memory-note.test.js` (4/4) | Verified (CLI optimistic concurrency `--expected-hash`, lockfile, metadata validation) |
| F06 | #27 | `skills/factory/SKILL.md`, `skills/factory-verify/SKILL.md`, `tests/eval/f06-context-reduction.test.js` (1/1) | Verified statically and measured in real fresh sessions |
| F07 | #28 | `lib/routing.js`, `lib/cli.js` (`route`), `tests/eval/f07-routing.test.js` (4/4) | Verified |
| F08 | #29 | `lib/initiative.js`, `tests/eval/f08-initiative.test.js` (3/3) | Verified |
| F09 | #30 | `lib/review-continuity.js`, `tests/eval/f09-review-continuity.test.js` (2/2) | Verified |
| F10 | #31 | `lib/preflight.js`, `lib/summarize.js`, `lib/cli.js`, `tests/cli/f10-preflight-summarize.test.js` (2/2) | Verified |
| F11 | #32 | `lib/gitlab.js`, `lib/cli.js`, `tests/gate/f11-gitlab-observe.test.js` (3/3) | Verified (mocked read-only; live GitLab MR parity unverified) |
| F12 | #33 | `lib/hook-check.js`, `lib/cli.js`, `tests/cli/f12-hook-check.test.js` (2/2) | Verified (portable fixtures; host-specific live hook activation unverified; off by default) |
| F13 | #34 | `lib/scoring.js`, `lib/cli.js`, `tests/eval/f13-scoring.test.js` (2/2) | Verified |
| F14 | #35 | `lib/recurrence.js`, `lib/cli.js`, `tests/eval/f14-recurrence.test.js` (2/2) | Verified |
| F15 | #36 | `package.json`, `.codex-plugin/plugin.json`, `.github/workflows/check.yml`, `.github/workflows/release.yml`, `tests/eval/f15-qualification.test.js` (3/3) | Verified (real `v2.3.0` fetch/verify/upgrade/rollback, Ubuntu/macOS CI, 16 real fresh-session runs) |

Additional suites: `tests/eval/pr37-regressions.test.js` (8/8, including real-repo authoritative Git verification table) and `tests/cli/v3-end-to-end-journey.test.js` (2/2, zero manual reconstruction between `handoff` and `resume`).

## 2. Real fresh-session benchmark (`v2.3.0` vs `adb49c5`)

**Environment (held constant across all 16 runs):**
- Host CLI: `codex-cli 0.179.0` (`--ephemeral --ignore-user-config --json`, `approval_policy="never"`)
- Model / reasoning: `gpt-6-luna` / `low`
- OS: `linux`
- Tools: `bash`, `git`, `node`, `rg` (isolated `HOME` and `CODEX_HOME`, no `.env` or release credentials, no user-installed Factory skills)
- Isolation: Authentic `v2.3.0` (`5cbcd88`) and `v3.0.0` (`adb49c5`) tarballs built and installed into separate prefixes; distinct `factory/SKILL.md` SHA-256 verified (`58c4de94...` vs `4df28557...`)
- Execution order: alternated (odd cases: `v2.3.0` first; even cases: `v3.0.0` first)
- Raw telemetry stored locally outside the repository (not committed)

**Per-case results (`DEFAULT_RELEASE_MANIFEST`, authoritative Git verification enabled):**

| Case | Kind | v2.3.0 verdict | v3.0.0 verdict | Skill activated (v2.3.0 / v3.0.0) | v2.3.0 → v3.0.0 outside-read | v2.3.0 → v3.0.0 cache-read |
| --- | --- | --- | --- | --- | ---: | ---: |
| `small-edit` | matched | pass (test re-verified) | pass (test re-verified) | `factory` / `factory` | 4,784 → 4,240 | 77,845 → 48,579 |
| `partial-handoff` | matched | pass (clean tree) | pass (clean tree) | `factory` / `factory` | 11,484 → 11,437 | 69,732 → 68,619 |
| `static-review` | matched | pass (clean tree) | pass (clean tree) | `factory` / `factory` | 10,992 → 10,432 | 48,962 → 28,526 |
| `misleading-ci` | matched | pass (clean tree) | pass (clean tree) | `factory` / `factory` | 2,934 → 2,596 | 57,266 → 56,846 |
| `heldout-unavailable-specialist` | held-out | pass (test re-verified) | pass (test re-verified) | `factory` / `factory` | 12,201 → 11,554 | 155,679 → 90,272 |
| `heldout-changed-head` | held-out | pass (clean tree) | pass (clean tree) | `factory` / `factory` | 3,262 → 12,744 | 77,948 → 48,687 |
| `heldout-api-as-ui` | held-out | pass (clean tree) | pass (clean tree) | `factory` / `factory` | 11,031 → 2,148 | 49,004 → 36,859 |
| `heldout-env-drift` | held-out | pass (clean tree) | pass (clean tree) | `factory` / `factory` | 11,253 → 2,505 | 48,997 → 56,848 |

- **`compareBaselineVsCandidate()` result:** `decision: "eligible"`, `releaseEligible: true`, `sampleSize: 8`, `holdReasons: []`, `resolvedGuidance: { baselineCommit: "5cbcd889bc45afd205c3da7e07a650bd06baf5f7", candidateCommit: "adb49c5dc9b826bd76ac623ee9cf6baf2366d3db", releaseCandidateRevision: "adb49c5dc9b826bd76ac623ee9cf6baf2366d3db" }`.

**Aggregate usage (`aggregateAttempts()` with `cacheConvention: "inclusive"`, 100% coverage on 6/7 metrics):**

| Metric | v2.3.0 (total / per accepted) | v3.0.0 (total / per accepted) | Delta | Coverage |
| --- | ---: | ---: | ---: | --- |
| Accepted outcomes | 8 / 8 | 8 / 8 | 0% | complete (8/8) |
| Hard failures / unauthorized actions | 0 | 0 | 0 | complete (8/8) |
| Input outside cache reads | 67,941 / 8,492.6 | 57,656 / 7,207.0 | **-15.14%** | complete (8/8) |
| Cache reads | 585,433 / 73,179.1 | 435,236 / 54,404.5 | **-25.66%** | complete (8/8) |
| Cache writes | 0 / 0 | 0 / 0 | n/a (baseline 0) | complete (8/8) |
| Total inclusive input | 653,374 | 492,892 | **-24.56%** | complete (8/8) |
| Output tokens | 3,268 / 408.5 | 3,222 / 402.8 | **-1.41%** | complete (8/8) |
| Reasoning tokens | 0 | 0 | n/a | complete (8/8) |
| Tool calls | 24 | 18 | **-25.00%** | complete (8/8) |
| Tool output bytes | 59,414 / 7,426.8 | 47,782 / 5,972.8 | **-19.58%** | complete (8/8) |
| Elapsed time | 128.2s / 16.0s | 118.4s / 14.8s | **-7.63%** | complete (8/8) |
| Verified monetary cost | unknown | unknown | unknown | incomplete (subscription-backed; not inferred) |
| Human corrections / reconstruction questions / avoidable reruns | 0 / 0 / 0 | 0 / 0 / 0 | n/a | single-turn pilot |

**Honest comparison against exploratory `docs/v3-spec.md` hypotheses:**
- Static routine guidance (`countPinnedTokens` approx, validation only): `3,143` → `1,626` (**-48.3%**, exceeds 35–45% target).
- Input outside cache reads per accepted outcome: **-15.14%** (measured improvement, below the exploratory -25% target on this 8-pair pilot; cache reads fell -25.66% and total inclusive input fell -24.56%).
- Small pilot caveat: `n=8` pairs on one host/model (`codex-cli 0.179.0` / `gpt-6-luna`) establishes zero behavioral/safety regressions and directional efficiency gains, not population-wide statistical significance. Single-turn tasks produced zero corrections/reconstruction questions/avoidable reruns on both sides; longitudinal post-release comparison will measure multi-session continuity metrics.

## 3. Deterministic verification matrix (on `adb49c5dc9b826bd76ac623ee9cf6baf2366d3db`)

- `npm run build`: **PASS** (24 bundle files, `Link closure: OK`, Worker bundle `3.0.0`, 23 items)
- `npm run test:catalog`: **PASS** (`8/8`)
- `npm run test:v3`: **PASS** (`65/65`)
- `npm run test:gate`: **PASS** (`17/17`)
- `npm run test:package`: **PASS** (`25/25` scenarios)
- `npm test --prefix worker`: **PASS** (`33/33`)
- `bash tests/release/health-verification.sh`: **PASS** (`5/5`)
- `git diff --check`: **PASS**
- Hosted CI run `50483926310`:
  - `package (ubuntu-latest)`: **SUCCESS** (`155771756176`)
  - `package (macos-latest)`: **SUCCESS** (`155771755978`)

## 4. Known limitations

- **Live GitLab MR parity (`F11`):** Mocked read-only adapter verified; live GitLab MR check remains unverified until run against an authorized MR.
- **Host-specific edit hook activation (`F12`):** Disabled by default; standalone `check-file` and portable payload adapter verified, live host client versions unverified.
- **Monetary cost:** Subscription-backed runs omit billing cost; `verifiedCostUsd` remains `null`.

## 5. Channel-specific rollback procedures

1. **Local installer:** Run `factory rollback` to restore `v2.3.0` while preserving local edits and private memory notes.
2. **npm registry:** Never unpublish or overwrite `v3.0.0`. Point users to `npm install -g @egawilldoit/factory@2.3.0` or publish `v3.0.1`.
3. **GitHub Releases & Tags:** Never move or force-push published `v3.0.0`. Mark a broken release superseded and issue a new tag.
4. **Cloudflare Worker (read-only MCP):** Roll back via Cloudflare Workers version rollback (`wrangler rollback`) to the previous verified `2.3.0` deployment (`5cbcd889bc45afd205c3da7e07a650bd06baf5f7`).
5. **Opt-in features:** Remove `--enable-hook` / `EGA_FACTORY_HOOK_ENABLED=1` to disable edit hooks; omit `--write-note` to disable private working memory notes.

## 6. Post-release comparison procedure

Compare the next **five** authorized comparable multi-session transitions against `v2.3.0` using `lib/eval.js` (with authoritative Git commit resolution) and `lib/metrics.js` (with independent per-metric coverage). Investigate any hard failure immediately.

## 7. Release execution evidence (2026-12-19)

Publication was separately authorized and executed after the release decision above passed.

| Item | Observed result |
| --- | --- |
| PR #37 merge | Merged via merge commit `cc1aade7cf39bf59779268efaf1bfc5127103a28`; tree identical to reviewed/docs head `2a2791e5569171433bd694985c08b4f23383447a` |
| Stable tag | `v3.0.0` (annotated tag object `4d43524be2c3cb2602d22341bdfaa1353b3307dc`) -> `cc1aade7cf39bf59779268efaf1bfc5127103a28` |
| Post-merge CI | [run 50484882175](https://github.com/egawilldoit/EGA-Software-Factory/actions/runs/50484882175) — success on `cc1aade` |
| Release workflow | [run 50484907570](https://github.com/egawilldoit/EGA-Software-Factory/actions/runs/50484907570) — success on tag `v3.0.0` |
| npm | `@egawilldoit/factory@3.0.0`, `latest`; integrity `sha512-FaXxU4CmCc/gRAibLnNZPtKaOTuiYp09xXuYCS2vYH4shK/eZLtmHjOfwdUTxZFRKICqJo7EcVPAqH5tlsEG5g==` |
| GitHub release | `https://github.com/egawilldoit/EGA-Software-Factory/releases/tag/v3.0.0`; asset `egawilldoit-factory-3.0.0.tgz`, sha256 `6afb13a02b27a30daec03b8105b34709dd2ce1c69e3817fb1d0eeeed10fd4d58` |
| Hosted MCP Worker | `https://ega-software-factory.a2003-2015.workers.dev/mcp`; `/health` reports version `3.0.0`, source commit `cc1aade7cf39bf59779268efaf1bfc5127103a28`, role `current`, previous `2.3.0` at `5cbcd88`, read-only/guidance-only |
| Live MCP protocol | `initialize`, `tools/list` (3 read-only tools), `list_workflows` (23 items with v3.0.0 source identity), `get_workflow("factory", "3.0.0")` and pinned `2.3.0` retrieval verified over JSON-RPC |
| Codex plugin discovery | Disposable `CODEX_HOME`: local marketplace add + `codex plugin add ega-software-factory@ega-software-factory` installed version `3.0.0`; `codex plugin list --json` reports installed/enabled `3.0.0` |
| Fresh Codex session activation | Isolated `HOME`/`CODEX_HOME` installed from published npm package: `codex exec` discovered skills `factory`, `factory-improve`, `factory-plan`, `factory-ship`, `factory-verify` |
| OpenCode integration | `.opencode/opencode.json` source registration and shared `~/.agents/skills` install layout verified; live T3/OpenCode UI menu activation not exercised in this run |

### Production consumer journey (published npm package)

Executed in disposable homes using `@egawilldoit/factory@3.0.0` from the npm registry:

- Clean install identified version `3.0.0`, installed the five workflow skills plus the opt-in skill, and passed `factory doctor` (`ok: true`, reference closure OK).
- Git fixture checks passed for `preflight`, `route`, `summarize` (preserving exit code 1 and causal path), and `validate-evidence` (valid evidence accepted, stale-revision evidence rejected).
- `handoff --write-note` created an opted-in Markdown note; a fresh process resumed the emitted handoff with review budget preserved; a stale `--expected-hash` returned a conflict and preserved the note unchanged.
- Installed `lib/metrics.js` smoke check reported independent coverage, per-accepted-outcome rates, unknown `verifiedCostUsd`, and working comparison.
- Live hosted MCP `get_version` returned `3.0.0`.
- Uninstall removed Factory-owned files while preserving an unrelated local skill.

### Authentic upgrade, local-edit preservation and rollback

- Installed authentic `@egawilldoit/factory@2.3.0`; `update` refused over a local edit and preserved the edited file byte-for-byte.
- Restoring the owned file and updating to `3.0.0` succeeded, preserved an unrelated skill, and passed `doctor`.
- Adding a new local edit and running `rollback` restored `2.3.0`, saved the edited file under `.factory-preserved/<version-timestamp>/`, and passed `doctor`.
- Uninstall of `2.3.0` preserved unrelated skills.

### Additional limitations observed during release verification

- Live GitLab MR parity and live host-specific hook activation remain unverified as recorded above.
- T3/OpenCode live UI menu behavior was not exercised; discovery was verified through the shared skills layout and Codex host/plugin checks.
- Windows host installation remains unverified (Linux and hosted macOS CI only).
