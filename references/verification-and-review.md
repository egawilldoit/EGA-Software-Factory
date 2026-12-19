# Verification and Review

## Final diff audits

- Gate integrity. Inspect changes to CI, lint and tests for removed checks, skipped cases, weakened thresholds and bypassed failures. Explain intended gate changes.
- Test quality. Check that assertions fail for the relevant regression, that fixtures exercise the supported behavior, and that incidental implementation details do not make tests brittle.
- Anti-slop. Inspect `git diff --shortstat` and remove unrelated churn, unused abstractions and redundant checks. Keep review within the existing budget.

Evidence must correspond to the final scoped diff, base/ref, and working-tree state (including uncommitted/dirty changes). A commit SHA alone does not describe uncommitted modifications.

## Evidence table

For each essential criterion report `passed`, `failed`, or `not checked` with command/output/artifact and readiness impact:

| Column | Meaning |
|--------|---------|
| Criterion | Essential check area (logic, UI, API, data/auth, performance, docs) |
| Status | `passed` / `failed` / `not checked` |
| Evidence | Observed command, output, artifact, or exact reason |
| Environment | Tested host, client, environment |
| Revision | Scoped base/final revision and worktree state |
| Readiness impact | What the status means for delivery |

## Check areas

- **Logic:** focused meaningful tests plus relevant type/lint/build checks.
- **UI:** real user flow, keyboard, focus, responsive behavior, accessible names, reduced motion.
- **APIs:** representative endpoint and failure behavior.
- **Data/auth:** invariants, permissions, migration behavior in an authorized environment.
- **Performance:** comparable baseline and after measurements in the same environment.
- **Docs:** links and examples appropriate to the change. Update affected
  existing owning docs and prune stale or superseded sections in the same
  PR/MR rather than adding one-off plan, audit, or ticket-diary files to
  `docs/`.

## Performance and heavy workloads

- **Smoke the harness first.** Run the benchmark or test harness on minimal data before full-scale captures. On that fast smoke run, verify the harness JSON/output schema, capture error causes, and confirm plans and diagnostics are not truncated.
- **Gate repeats on Pair 1.** For multi-pair benchmark matrices, run one baseline/candidate pair first and stop early if it misses the target threshold; do not queue long unattended repeat batches until Pair 1 proves signal, unless the user explicitly requested the full matrix upfront.
- **Match execution boundaries.** Spikes and experiments must use the same transaction, connection and role boundaries as the real harness so measurements reflect actual behavior.
- **Serialize only truly heavy work.** Keep fast checks (`lint`, `typecheck`, unit tests) unserialized outside exclusive heavy locks, and check queue contention before starting heavy DB, browser or full-build suites.

## Rules

- Build/CI alone is not represented as proof of user behavior.
- Repeat checks invalidated by later edits, rebase, or conflict resolution.
- If an essential check is unavailable, mark it `not checked` with exact reason and readiness impact.
- Missing essential evidence affects readiness; do not claim full verification when mandatory evidence is missing.
- Green checks do not authorize production operations or make deletion reversible.

## Parallel subagents and shared-host isolation

- Keep one writer per file and give parallel subagents disjoint file scopes. Never mutate another agent's checkout or stash, and do not edit a shared or protected default branch directly unless the task and repository tier authorize it.
- Keep parallel children to edits and cheap focused checks. The parent owns integration and consolidated heavy verification (builds, DB, browser suites) unless a subagent is explicitly assigned verification, so children do not thrash shared CPU, database or browser locks.
- Isolate concurrent work in a dedicated worktree when another task is active in the primary checkout, use ephemeral, non-colliding ports, and stop or clean up only processes and disposable worktrees you started.

## Failure diagnosis

When a check fails, diagnose before changing code so the fix targets the cause rather than the symptom.

- **Reproduce:** capture the exact command, input and environment, reduce to a minimal repeatable case, and confirm the failure before editing where practical. If reproduction is unavailable or would require unauthorized access, state the gap and distinguish the diagnosis from an observed result.
- **Localize:** narrow to the smallest step or component that flips the result from failing to passing; inspect actual output, not only the narrative.
- **Classify:** decide whether the failure is in the product, the environment (host, dependencies, permissions, version drift, network) or the fixture/mock/harness. State the classification and why. An environment or fixture defect is not a product bug, and masking one layer's cause in another hides the real problem.
- **Fix the cause, then prove it narrowly:** keep or add the smallest check that fails before the fix and passes after under the same input and environment. A passing build or static scan alone is not that proof.
- Record anything still unknown and its readiness impact. Do not turn one reproduced failure into a blanket rule without the recurrence checks in `improvement-and-metrics.md`.

## External diagnostics and telemetry

When local reproduction is insufficient, use live telemetry or diagnostics through the first available read-only path on the host: **MCP server -> local CLI -> local read-only `.env`/API fallback -> mark only the unavailable live signal `BLOCKED` and continue all independent local code, test and reproduction work**. Name the unavailable signal and its readiness impact; do not block unrelated local verification on it.

Read-only telemetry inspection (logs, metrics, traces, dashboards, alert definitions, query plans) may run within authorized debugging scope. Never mutate hosted dashboards, alerts, projects or database schemas through diagnostic tools without explicit authorization.

Decompose before rewriting hot-path code:

- Verify the telemetry classification itself is not masking the true error (for example, generic aborts hiding timeouts, or no-data-as-OK alerts hiding a failing query).
- Separate queueing, lock/pool waits, query planning and execution before changing hot-path code.

## Tests as evidence

- A useful test demonstrates observable behavior and would have failed on the original bug; a test that only restates the implementation it calls proves little.
- Prefer one focused regression test for the original failure over broad, duplicated coverage. Add a test only when it checks a distinct behavior or failure path that existing coverage does not.
- Distinguish a proposed or added test from an executed one: run it and record the before/after result when it serves as the regression proof above.
- Choose checks from the actual risk (the check areas above), not a mandatory unit/integration/E2E stack.

**Testing Keep Bar.** Distinguish one-time fix proof from permanent CI tests. A one-time failing-before/passing-after demonstration proves a fix without adding permanent coverage. Any reviewer requesting a new permanent test must name the exact future regression it prevents and why existing types, schemas, lint, and tests would miss it; otherwise decline it as a follow-up nit.

## Ground-truth and harness honesty

- Verify claims against live source code, active workflow definitions, and raw output artifacts, not stale docs or prior narrative summaries.
- Harness honesty: never swallow stderr or underlying error causes, and never let a verification or benchmark harness report pass when requests fail, time out, or degrade.
- Independent oracle: prove correctness of rewritten queries or logic against an independent expected-result check, not by reusing the changed code under test.
- Full-cohort reporting: report outcomes across every tested role, permission tier, dataset size, and failure count; never cherry-pick only the admin or happy-path metric.

## Completion and blockers

Identify the essential checks for this scope and why they are needed. Separate user/project requirements and checks justified by concrete risks from optional improvements. Do not present every possible coverage gap as a blocker.

When relevant checks and final review pass and delivery is authorized, proceed to delivery. Expand testing or request another review only for a concrete finding, changed requirement, or evidence invalidated by changes. Rerun affected checks rather than restarting unrelated verification. Reuse evidence only while the relevant code and environment remain applicable.

If blocked, focus on resolving the blocker through permitted alternatives. Do not compensate with unrelated tests, cleanup or repeated delegation. Report the exact unmet condition, its source, consequence, attempted alternatives and the smallest external input needed. Missing evidence must remain visible even when it does not block the requested boundary; do not claim unobserved production success.

## Separate review

Review separately from verification: requested behavior, omitted requirements, unintended changes, error handling, security, architecture, maintainability, and test coverage. Ground findings in the relevant callers, contracts and failure paths you actually inspected: cite concrete evidence (file, line, command output or observed behavior) and state impact and reachability. Keep the review inside the requested scope; do not expand it on speculative risks without evidence, decline unsupported suggestions with a reason under Bounded review. Report limitations honestly and disclose review independence. Same-agent review is labeled `same-agent` and is not independent.

**Pre-push solo 4-lens self-check.** Before pushing non-trivial changes or spending an external review or CI run, run a concise solo self-check proportional to risk through four lenses—Reuse, Quality, Efficiency, and Root-Cause/Altitude—plus a safety and docs check. Resolve concrete findings first; label the self-check `same-agent`.

**Two-block review output.** Pin each review to exact `<base-sha>...<head-sha>`. When delivery or merge gates apply, emit separate `Code Verdict` (`PASS`/`HOLD`) and `Delivery/Merge Readiness` (`READY`/`BLOCKED`) blocks so missing CI, required approvals, or other external evidence are never disguised as code defects (local-only or read-only reviews need only `Code Verdict`). Any substantive change invalidates the pinned verdict; comment, doc, or format-only tweaks do not require a new review cycle.

**Honest approval.** Never click a forge "Approve" from the PR/MR author's own account to simulate independent review. Record same-agent review as `same-agent`; when an authorized owner waives independent review, record the explicit owner waiver separately and never present it as independent approval.

## Bounded review

A final review is one focused reviewer pass, not a standing loop:

- Use **one** independent reviewer when required by the repository or justified by a concrete concern and permitted. Honor `solo` and `no subagents` with a same-agent review. If independent review is essential, report the conflict and its delivery impact. Council, fan-out and extra reviewers need explicit authorization.
- Honor the exact provider, model and effort the user specifies. Check host availability and use only an explicitly approved fallback on quota or unavailability. When no model is pinned, resolve it from the repository or host. For a stalled hard bug or optimization, use T3 `orchestrator_capabilities` or the active harness's provider discovery to find a different enabled model family within the delegation scope. Carry over the reproduction, baseline and failed approaches.
- Allow at most **two reviewer runs per task**, including retries. The second run is only for material fixes or unresolved important findings. Changing models or restarting the workflow does not reset this limit. At the limit, stop requesting reviews and report unresolved findings; budget exhaustion is not approval or permission to ignore blockers.
- Run 2 is delta-only: inspect only the delta since the last reviewed SHA, previously open findings, and regressions introduced by fixes—never restart a fresh whole-repo audit. Once static code review passes and runtime checks are pending, stop static review and run verification.
- Give the reviewer the goal, relevant invariants, base-to-final diff including uncommitted changes, revision identity, relevant context and verification results. State out-of-scope paths. Keep delegates read-only: no edits, pushes or additional agents. Do not edit files while a reviewer inspects the same checkout.
- Record each finding with evidence and a stable id, severity (`blocker` / `should` / `nit`), and disposition (`fixed` / `disagree` / `declined` + reason). Verify severity yourself by credible impact, reachability and relevance to the goal, not the label it arrived with. Rarity or a location outside the diff lowers priority only when impact is genuinely small; it does not make a credible data-loss, auth-bypass or broken-caller defect optional. Example: a rare auth bypass reachable through an unusual but supported input stays at least a `should` even with no test for that path. Keep scope control by declining speculative or genuinely low-impact coverage with a written reason.
- Make the smallest fix for real, in-scope findings; prefer deleting or narrowing code. Verify each fix, rerun affected checks, and re-review the final diff. Disagree or decline with evidence, and list declined nits as follow-ups.
- Stop when agreed findings are fixed, no blocker or should remains, and no concern of your own is open. Stop at optional nits; declined nits and comment/doc/format-only fixes need no new cycle. An exhausted budget is not approval, and a docs-only change needs no mandatory extra review cycle.

## Optional council

A council (multiple models in parallel, scores, repeated rounds) runs only on
explicit user request. No automatic fan-out, unbounded rounds, or score gates.
If used, collect useful findings and disagreements, keep review work read-only,
act on concrete findings against the current diff, and stop when the user's
goal is met rather than continuing to chase perfect scores.

Agent-behavior scenarios for completion, blockers and scope are in
`../docs/authorization-and-completion-scenarios.md`; observed status is in
`../docs/v4-acceptance-status.md`.

## T06 verification scenarios

- Test a previously passing check invalidated by a later edit; revert and confirm it passes again.
- Test an unavailable browser case: mark `not checked`, do not substitute a static scan.
- Inspect actual outputs, not only the agent's narrative.

## Bounded failure summaries & optional edit hook (F10 / F12)

- **Bounded failure summaries:** Pipe noisy command output through `factory summarize --exit-code <n> [--evidence <ref>] [--json]` to bound memory, redact secrets, locate the first causal diagnostic and affected path, and preserve the exact original exit status without saving stdin or executing untrusted text.
- **Standalone changed-file check:** Run `factory check-file <path> [--json]` on any in-root file to verify no trailing whitespace or unresolved conflict markers (silent on success; rejects out-of-root paths and symlinks).
- **Optional PostToolUse edit hook:** Disabled by default on installation (`factory install` installs no global hooks). Opt in per host by invoking `factory hook post-edit --enable-hook` (or setting `EGA_FACTORY_HOOK_ENABLED=1`) on `PostToolUse` `file.modify` events; unrelated hooks are preserved and hosted MCP remains retrieval-only. Disable or roll back by removing the host hook entry or unsetting `EGA_FACTORY_HOOK_ENABLED`.
