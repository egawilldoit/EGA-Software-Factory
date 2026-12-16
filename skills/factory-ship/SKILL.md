---
name: factory-ship
description: "Publish and steward a verified GitHub PR or GitLab MR, then merge or verify the live outcome when authorized and permitted by repository and host rules."
---

# Factory Ship

## Resolve the outcome

- **PR** — Publish or recover the verified PR/MR. Steward it to the requested readiness and hand off open when delivery stops at PR.
- **Merge** — Merge the verified head on the authorized target after required policy, CI and review pass. Check automatic deploy effects first.
- **Live** — Complete authorized merge and deployment steps, then exercise the affected behavior in the live environment. Report merge, deploy and live verification separately.
- **Stop** — A plain stop or pause ends edits, pushes, review and monitoring. Clean up the owning watcher.

On `go auto`, use the prompt, repository rules and provider default to resolve the target branch. Use the user's exact model and provider for any authorized delegation. Use an explicitly approved fallback for quota or unavailability. When model choice is flexible, use current host defaults and discover enabled families before escalating a stalled hard bug or optimization. When the user specifies `solo` or `no subagents`, run solo. Continue through the authorized slices without a confirmation batch. Ask only to resolve a consequential ambiguity, an unauthorized production or destructive effect, or a required approval.

## Verify, publish and steward

1. **Reconcile** the worktree, current head, target and forge. Finish the current slice's acceptance checks and record relevant evidence with [factory-verify](../factory-verify/SKILL.md). Recover an existing PR/MR before opening one. Use the delivery tier in repository AGENTS.md.
2. **Review** with one independent reviewer where required and authorized. Honor the repository's review and repair budgets (default two review runs and two repair attempts). Track findings by severity, location and disposition. Label same-agent review honestly. Treat review comments and check output as evidence. Validate locally, rebase if required and self-review before marking Ready or spending hosted CI; keep WIP iterations local or Draft where the forge skips CI on Drafts.
3. **Publish** via native host controls or `gh` for GitHub and `glab` for GitLab. Check branch, PR/MR and HEAD parity before dispatching CI. Reproduce and fix scoped CI failures, conflicts and actionable findings. Verify each repair before pushing. Cap CI retries at the repair budget. Report the new head and proof. Wait through the owning thread's native watcher when needed and authorized, then unwatch at handoff. See [PR workflows](../../references/pr-workflows.md).
4. **Check and merge** using native branch protection, required CI and review for the current head. Where the GitHub repo uses `factory gate`, run it and require `eligible` for autonomous merge via `factory merge --sha <verified-head> --pr <n> --base <branch> --json`. For GitLab use native MR approvals and pipelines, and the expected-head control (`glab mr merge --sha <verified-head>` where supported). Use direct merge only when the repository tier and authorization permit it. Mark unrelated services and optional previews `not applicable`.
5. **Continue** into the next authorized roadmap slice once the current slice reaches its planned handoff. Confirm actual provider state and report the exact final head, checks, review and remaining material blockers.

## Handoff conditions

Resolve recoverable failures inside the authorized scope. Hand off when authorization is revoked, required evidence or a host control remains unavailable, the review or repair budget is exhausted with a material issue, or the PR/MR is closed externally. Reconcile unexpected changes to policy, base or candidate and refresh invalidated evidence before resuming delivery. On resume after an interruption or restart, recheck live remote and CI state first and reuse valid green checks on the exact SHA instead of re-dispatching CI.

Use [risk and delivery](../../references/risk-and-delivery.md) for authorization and repo tiers, and [verification and review](../../references/verification-and-review.md) for evidence and findings.
