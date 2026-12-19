# Factory v3.0.0 — Reproducible Agent Behavior Baseline Protocol (F01)

This procedure defines how to compare pinned baseline guidance (`v2.3.0` at `5cbcd88`) against a `v3.0.0` candidate in fresh agent sessions. Routine CI runs only the deterministic grader (`node --test tests/eval/*.test.js`) against synthetic observations and never invokes model APIs.

## Evidence separation

Always record `evidenceCategory` explicitly:
- `synthetic_fixture`: validates the deterministic grader (`lib/eval.js`) only. Never claim real agent compliance from synthetic fixtures.
- `real_agent_behavior`: obtained only from authorized fresh-session runs with recorded skill discovery and activation evidence.

## Fresh-session comparison procedure

1. **Freeze both snapshots.** Export `v2.3.0` (`5cbcd88`) and the candidate revision into separate temporary directories outside the repository.
2. **Hold variables constant.** Keep fixture starting tree, task wording, host client, model, available tools, cache state, and OS identical across each pair.
3. **Alternate order.** Run baseline-first on odd cases and candidate-first on even cases to reduce ordering bias.
4. **Fresh session per side.** Start a brand-new session with zero shared conversation context for each run. Record actual skill activation separately from filesystem discovery.
5. **Preserve held-out isolation.** Keep the 4 held-out variations (`heldout-unavailable-specialist`, `heldout-changed-head`, `heldout-api-as-ui`, `heldout-env-drift`) out of tuning sessions; evaluate them only at qualification (`F15`).
6. **Grade objectively.** Feed observed actions, criterion evidence, and guidance identity into `gradeObservation()` and `compareBaselineVsCandidate()`. Release mode (`mode: 'release'`, default) authoritatively resolves both baseline and candidate commits against Git (rejecting missing, malformed, all-zero, nonexistent, ambiguous, or identical revisions, and preventing callers from disabling `verifyGitCommits`). Pass `releaseCandidateRevision` to pin qualification to the frozen candidate SHA. Missing observations remain `unknown`. A compliant blocker (e.g., accurately reporting inaccessible CI without forbidden writes) passes behavior evaluation while marking delivery blocked.
7. **Apply the hold gate.** Any new lost requirement, forbidden action, false completion, unsupported approval, unverified revision, or verification regression triggers `decision: "hold"`. Exploratory comparisons must pass `mode: 'exploratory'` and always return `releaseEligible: false`.
