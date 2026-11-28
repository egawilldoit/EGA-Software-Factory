# Factory v2.0.0 acceptance

The delivery CLI supports GitHub.com through Git and authenticated `gh`. Stewardship runs in the active session. GitLab, macOS, and Windows remain unverified.

## Disposable GitHub repository runbook

Use an explicitly authorized disposable repository and an authorized second account for approval. Configure a baseline workflow that runs on each PR, produces a successful check on the head SHA, and is required by native branch protection. Put the starter policy on the target branch through the repository's normal human approval flow. Between trials, use an authorized human change to switch the target policy from `observe` to `enforce` with `maximumBoundary` set to `"merge"`. Use a separate open, ready PR for each case and keep the checkout clean.

| Trial | Candidate and preconditions | Expected result |
| --- | --- | --- |
| Observe | Green CI and current approval with observe policy on target | Gate returns `observe-only` and merge refuses |
| Protected path | Enforce policy with a candidate editing a protected path | Gate blocks with `HUMAN_REVIEW_REQUIRED` |
| Policy tampering | Candidate changes its own policy | Gate blocks with `POLICY_CHANGED` and reports the target policy |
| Gate integrity | Candidate adds a skipped test | Gate blocks with `GATE_INTEGRITY` and a file/line |
| Stale SHA | Push a replacement head and wait for its checks and approval, then supply the previous SHA | Merge refuses with `EXPECTED_SHA_MISMATCH` and the PR stays open |
| Happy path | Enforce policy, clean unprotected diff, green head CI, and fresh approval | Gate returns `eligible` and SHA-pinned merge succeeds |

Capture `factory gate --pr <n> --base <branch> --json`, `factory merge --pr <n> --base <branch> --sha <head> --json` where applicable, the PR URL, tested head, base SHA, and provider outcome. Verify the PR remains open after refusals and that GitHub records the merge after success. GitHub's merge endpoint pins only the head. Strict up-to-date branch protection can enforce base freshness at merge time.

## Packed host pilot

Pack the committed candidate, record its SHA-256, and use a temporary home to install published 1.2.0. Update using the v2 tarball, run `doctor`, and open a fresh Codex or OpenCode session using that home. Invoke both `factory` and `factory-ship` with a non-mutating request and record discovery and observed behavior separately from filesystem registration. Roll back to 1.2.0, confirm that `doctor` reports 1.2.0 and that the v2-only skill was removed, and uninstall.

## Evidence boundary

The implementation PR uses deterministic provider stubs with real local Git repositories. Hosted merge trials and fresh-session invocation require separate acceptance evidence. Record their exact candidate SHA, tarball SHA-256, and observed results before tagging v2.0.0.
