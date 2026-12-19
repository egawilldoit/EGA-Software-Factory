---
name: factory-verify
description: "Establish evidence for a change: essential checks, behavior verification, and a separate final review with honest independence. Use before delivery or when verification is requested."
---

# Factory Verify

Establish scoped evidence for the final diff, then run a separate review pass. Same-agent review is never independent (`same-agent`). For delivery gates, use `factory-ship`. Detailed audit and heavy-workload procedures live in [verification and review](../../references/verification-and-review.md).

## Evidence contract

Record per essential criterion (`satisfied`, `failed`, `deferred`, `unknown`, or `inapplicable` with reason):
- Observed command/artifact, status, exact revision/dirty state, conditions and safe locator.
- Never claim `satisfied` from empty checks, skipped tests, stale HEADs, or merge-only deployment proof.
- Static-only tasks may finish with explicit runtime gaps; missing required observations block acceptance.
- Bound long failure outputs (`factory summarize --exit-code <n>`): preserve original exit code, first causal diagnostic, affected path and safe evidence locator; never echo secrets.
- After an identical failure with unchanged inputs, investigate root cause before retrying.

## Verification reuse & rules

- Choose checks proportional to scope and risk (logic, UI user flow, API, data/auth, performance, docs). Build/CI alone does not prove user behavior.
- Reuse prior verification only when source, dependencies/lockfile, config, command and environment match verbatim; log the rationale. A moved HEAD or lockfile change invalidates affected proof.
- Verify against live code, CI and raw outputs—never stale docs or narratives. Report all cohorts and failures honestly.
- Use local `.env` values only under existing permissions; keep secrets out of chat, logs, commits and summaries.

## Bounded review

- Run a solo self-check (`same-agent`) before spending external review or CI runs.
- Pin PR/MR reviews to `<base-sha>...<head-sha>` and separate `Code Verdict` (`PASS`/`HOLD`) from `Delivery/Merge Readiness` (`READY`/`BLOCKED`).
- Cap independent review at **one reviewer and at most two runs** across resumes and model changes ([bounded review](../../references/verification-and-review.md#bounded-review)). Run 2 checks only the delta, open findings and fix regressions.
- Carry unresolved findings forward (`id`, `severity`, `evidence`, `affectedInputs`, `disposition`, `attempts`); exhausting two runs cannot clear a defect.

## Fallback

When `factory-verify` is unavailable, `factory` performs an inline evidence pass recording repo/branch/HEAD/dirty state, marking unverified criteria `unknown`, and labeling `verification: fallback-inline`.
