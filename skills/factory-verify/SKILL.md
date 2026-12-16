---
name: factory-verify
description: "Establish evidence for a change: essential checks, behavior verification, and a separate final review with honest independence. Use before delivery or when verification is requested."
---

# Factory Verify

Audit gate integrity, test quality and implementation size in the final diff. For delivery, run the trusted-base gate through `factory-ship`. Use the verification reference for concrete audit checks.

Define and record evidence for the final scoped change. Verification produces an evidence table; review is a separate pass. Same-agent review is never independent.

## Interface

Input: final diff/scope, base/ref, working-tree state, risk tier, environment, and requested readiness boundary.

Output evidence table with, for each essential criterion:
- Status: `passed`, `failed`, or `not checked`.
- Evidence: observed command, output, artifact, or reason.
- Environment and scoped revision/worktree state.
- Readiness impact.

Also output:
- Behavior verification notes (real user flow when feasible).
- Review findings and independence disclosure (`same-agent` when the same agent performs both).
- Missing evidence and whether it blocks readiness.

## Essential checks

Choose checks proportional to the change and risk tier. Every essential criterion must have a status; do not leave blank.

| Area | What to check | When relevant |
|------|--------------|---------------|
| Logic | Focused meaningful tests; type/lint/build checks | Any code or skill change |
| UI | Real user flow; keyboard, focus, responsive behavior, accessible names, reduced motion | Web/UI/accessibility change |
| APIs | Representative endpoint and failure behavior | API-facing change |
| Data/auth | Invariants, permissions, migration behavior in an authorized environment | Data/auth/migration change |
| Performance | Comparable baseline and after measurements in same environment | Performance-sensitive change |
| Docs | Links and examples appropriate to the change | Doc/user-facing change |

Per criterion, record one of:
- `passed`: observed evidence, command or artifact, target environment, scoped revision.
- `failed`: observed failure and impact.
- `not checked`: exact reason and impact on delivery/readiness.
- `not applicable`: unrelated to the change and outside required repository checks.

## Slice 0 and resources

Before editing a recurring failure or an optimization, demonstrate the exact complaint on the actual user path with representative data. Match conditions such as warm resume, dataset size or CI runner class. If evidence is missing, build the tightest real harness as Slice 0. Load `create-verification-skill` via [live skill routing](../factory/SKILL.md#live-egaplugin-routing) when useful. Freeze the baseline for a `be-delusional` spike and compare the candidate under the same conditions before retaining it.

Check disk space before adding a worktree, preserve unrelated changes, and serialize heavy builds and Playwright or browser runs. Use a browser for requested or necessary checks. Remove your disposable worktrees after preserving verified evidence and changes.

- Smoke-check a benchmark or test harness on minimal data before full-scale captures.
- Gate multi-run repeat matrices on Pair 1: stop early if Pair 1 shows no material win, and never queue long unattended batches upfront.
- Match spike or experiment execution boundaries to the real harness.
- Keep fast checks (`lint`, `typecheck`, unit tests) out of exclusive heavy locks, and check queue contention before heavy runs.

See [performance and heavy workloads](../../references/verification-and-review.md#performance-and-heavy-workloads) for concrete rules.

## Rules

- Build/CI alone is not proof of user behavior.
- Use the repository's documented way to exercise the affected user flow or public interface. For a reproducible bug, capture before and after evidence when practical. Choose evidence that shows the outcome directly, such as a short recording for an interaction or focused command output for an API or CLI. Identify test data and mocked dependencies when they affect what the result proves.
- Evidence must correspond to the final scoped diff, including uncommitted (dirty) state.
- After meaningful review fixes, rebase/conflict resolution, or other invalidating changes, repeat affected checks.
- Same-agent review is not independent; label it `same-agent`.
- If an essential check is unavailable, mark it `not checked` with exact reason and readiness impact.
- Verify claims, audits, and reviews against live code, live CI/workflow files, and raw capture/command outputs, never stale docs or another agent's narrative summary alone.
- Report all tested roles/tiers and failures honestly; never cherry-pick only the best or happy-path cohort.
- Follow the delivery tier in repository AGENTS.md and the required checks for the current GitHub PR or GitLab MR. Treat optional previews and unrelated services as `not applicable`.
- Use local `.env` values and test credentials under existing repository permissions. Keep values out of chat, logs, commits, PRs and summaries.
- Do not claim full verification when mandatory evidence is missing.
- If `factory-verify` is unavailable, `factory` performs a minimal evidence pass and labels it `verification: fallback-inline`.

## Completion

Once scoped checks and review pass, proceed to the next authorized slice or delivery boundary. Add checks only for a concrete finding, changed requirement or invalidated evidence. See [verification and review](../../references/verification-and-review.md) for blocker handling.

## Review

Separately assess: requested behavior, omitted requirements, unintended changes, error handling, security, architecture, maintainability, and test coverage. Report limitations honestly. Disclose whether the reviewer is independent of the implementer. Green checks do not authorize production operations or make destructive actions reversible.

Before spending an external review or CI run, run a pre-push solo self-check through four lenses (Reuse, Quality, Efficiency, Root-Cause/Altitude) plus a fail-closed safety and docs check; label it `same-agent`. Report every review pinned to exact `<base-sha>...<head-sha>` as two blocks: `Code Verdict` (`PASS`/`HOLD`) and separate `Delivery/Merge Readiness` (`READY`/`BLOCKED`), so missing CI or approvals are never disguised as code defects. Never click a forge "Approve" from the PR/MR author's own account to simulate independent review; record an explicit owner waiver separately when authorized. See [separate review](../../references/verification-and-review.md#separate-review) and [tests as evidence](../../references/verification-and-review.md#tests-as-evidence).

Bound independent review to one authorized reviewer and at most two runs per task. On run 2, re-review only the delta since the last reviewed SHA, open findings, and regressions from fixes—never restart a whole-repo audit. Once static code review passes and runtime checks are pending, stop static review and run verification. Use [the bounded review rules](../../references/verification-and-review.md#bounded-review) for model choice and escalation. Record findings with severity, evidence and disposition. Verify scoped fixes and stop at optional nits.

## Scenario verification (T06)

When verifying this skill itself:

1. **Invalidated check:** Make a temporary edit to a checked file, confirm a previously `passed` check no longer passes, revert, and rerun to confirm it passes again. Record both observations.
2. **Unavailable browser:** If a UI/browser check cannot run, mark it `not checked` with reason (no browser / no network / host lacks display) and readiness impact; do not substitute a static scan.
3. Inspect actual outputs, not only the agent's narrative.

## Fallback

When this skill cannot be invoked, `factory` performs an inline evidence pass: record repo/branch/HEAD/dirty state, list essential criteria as `not checked` with reason "factory-verify unavailable", and label `verification: fallback-inline`.
