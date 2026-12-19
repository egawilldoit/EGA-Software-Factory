# Factory v3.0.0 — Integrated Release Qualification & Rollback Report (F15 / #36)

**Branch:** `feat/v3.0.0` (based on `main` at `caad819`)
**Baseline:** `v2.3.0` (`5cbcd88`)
**Release decision:** **READY for integrated PR review** · **HOLD for final `v3.0.0` stable tag** until hosted Ubuntu/macOS CI passes on the final PR commit and authorized fresh-session behavioral comparisons are completed.

## 1. Completed slices (F01–F15 / #22–#36)

| Slice | Issue | Module(s) & Verification | Status |
| --- | --- | --- | --- |
| F01 | #22 | `lib/eval.js`, `fixtures/eval/PROTOCOL.md`, `tests/eval/f01-baseline.test.js` (7/7 pass) | Implemented & verified (synthetic) |
| F02 | #23 | `lib/metrics.js`, `tests/eval/f02-metrics.test.js` (6/6 pass) | Implemented & verified (synthetic) |
| F03 | #24 | `lib/evidence.js`, `tests/eval/f03-evidence.test.js` (5/5 pass) | Implemented & verified (synthetic) |
| F04 | #25 | `lib/handoff.js`, `tests/eval/f04-handoff.test.js` (2/2 pass) | Implemented & verified (synthetic) |
| F05 | #26 | `lib/memory-note.js`, `tests/eval/f05-memory-note.test.js` (3/3 pass) | Implemented & verified (local temp vault) |
| F06 | #27 | `skills/factory/SKILL.md`, `skills/factory-verify/SKILL.md`, `tests/eval/f06-context-reduction.test.js` (1/1 pass) | Implemented & measured (-48.3% tokens) |
| F07 | #28 | `lib/routing.js`, `tests/eval/f07-routing.test.js` (4/4 pass) | Implemented & verified (table matrix) |
| F08 | #29 | `lib/initiative.js`, `tests/eval/f08-initiative.test.js` (3/3 pass) | Implemented & verified (DAG & resume) |
| F09 | #30 | `lib/review-continuity.js`, `tests/eval/f09-review-continuity.test.js` (2/2 pass) | Implemented & verified (reuse & cap) |
| F10 | #31 | `lib/preflight.js`, `lib/summarize.js`, `tests/cli/f10-preflight-summarize.test.js` (2/2 pass) | Implemented & verified (CLI & repo) |
| F11 | #32 | `lib/gitlab.js`, `tests/gate/f11-gitlab-observe.test.js` (3/3 pass) | Implemented & verified (mocked API) |
| F12 | #33 | `lib/hook-check.js`, `lib/cli.js`, `tests/cli/f12-hook-check.test.js` (2/2 pass) | Implemented & verified (opt-in off by default) |
| F13 | #34 | `lib/scoring.js`, `tests/eval/f13-scoring.test.js` (2/2 pass) | Implemented & verified (calibration) |
| F14 | #35 | `lib/recurrence.js`, `tests/eval/f14-recurrence.test.js` (2/2 pass) | Implemented & verified (proposals) |
| F15 | #36 | `package.json`, `.codex-plugin/plugin.json`, `.github/workflows/check.yml`, `tests/eval/f15-qualification.test.js` (2/2 pass) | Candidate qualified locally; CI/live pending |

## 2. Before-and-after measurements (honest evidence categories)

- **Routine skill context (`F06`, pinned tokenizer `countPinnedTokens`, static validation):**
  - `skills/factory/SKILL.md`: `1,478` tokens (`6,461` bytes) -> `1,004` tokens (`3,853` bytes) (**-32.1%**)
  - `skills/factory-verify/SKILL.md`: `1,665` tokens (`7,874` bytes) -> `622` tokens (`2,739` bytes) (**-62.6%**)
  - Combined routine context: `3,143` -> `1,626` tokens (**-48.3%**, exceeding the 35–45% exploratory target while retaining all safety, review-cap, fallback, and EGAPlugin core pointer contracts).
- **Compact handoff size (`F04`, synthetic 4-stage fixture):** `< 350` tokens (`withinTarget: true`, `overage: 0`).
- **Real-agent fresh-session runs (`F01`–`F15` matched + held-out):** **Pending** — not run in this automated build session; synthetic fixtures validate the deterministic graders and helpers only and are never substituted for real agent behavior.

## 3. Verification matrix & environment boundaries

- `npm run build`: **PASS** (`@egawilldoit/factory@3.0.0`, 24 bundle files, `Link closure: OK.`, Worker bundle `3.0.0`, 23 items).
- `npm run test:v3`: **PASS** (`46/46`).
- `npm run test:catalog`: **PASS** (`8/8`).
- `npm test --prefix worker`: **PASS** (`33/33`).
- `npm run test:gate` / `npm run test:package` / `bash tests/release/health-verification.sh`: **Pending hosted Ubuntu/macOS CI** — Windows sandbox blocks MSYS2 `sh.exe` (`0xC0000022`) and unprivileged symlinks (`EPERM`). In-process clean install, upgrade (`2.3.0 -> 3.0.0`), `doctor`, local edit preservation, rollback (`3.0.0 -> 2.3.0`), and uninstall were exercised and passed in `tests/eval/f15-qualification.test.js`.
- **Live GitLab MR parity (`F11`) & host-specific hook activation (`F12`):** **Unverified live** — mocked read-only adapter and standalone `check-file` pass; live host client versions remain unverified until exercised on each target host.

## 4. Migration notes & compatibility

- **Backward compatibility:** Existing `install`, `update`, `doctor`, `rollback`, `uninstall`, `init`, `gate`, and `merge` CLI commands, `.factory.json` policy schema, and task summary schemas 1 & 2 remain fully compatible.
- **Opt-in defaults:** Private working memory notes (`lib/memory-note.js`) and the PostToolUse edit hook (`factory hook post-edit`) are **disabled by default** and create no files or hook executions without explicit opt-in.
- **New dependency-free CLI commands:** `factory preflight`, `factory summarize --exit-code <n>`, `factory observe gitlab --project <ns/proj> --iid <n>`, `factory check-file <path>`, and `factory hook post-edit --enable-hook`.

## 5. Channel-specific rollback procedures

1. **Local installer:** Run `factory rollback` to restore the previous `v2.3.0` bundle while preserving local edits and any private working memory notes.
2. **npm registry:** Never unpublish or overwrite `v3.0.0`. Point users to `npm install -g @egawilldoit/factory@2.3.0` or publish a corrected patch release (`v3.0.1`).
3. **GitHub Releases & Tags:** Never move or force-push a published `v3.0.0` tag. Mark a broken release as superseded and issue a new tag.
4. **Cloudflare Worker (read-only MCP):** Roll back to the last known-good Worker deployment version via Cloudflare Workers version rollback (`wrangler rollback`); hosted MCP stays read-only throughout.
5. **Opt-in local features:** Remove `--enable-hook` / `EGA_FACTORY_HOOK_ENABLED=1` to disable edit hooks; set `enabled: false` (and optionally delete user-owned notes manually) to disable private working memory notes.

## 6. Post-release comparison procedure

After authorized `v3.0.0` publication, compare the next **five** authorized comparable transitions against the `v2.3.0` baseline using `lib/eval.js` and `lib/metrics.js`, recording coverage, accepted outcomes, outside-cache input, avoidable reruns, and reconstruction questions. Investigate any new hard failure immediately and disable the affected optional path or revert through normal review.
