# Factory v3.0.0 — measurable work and reliable handoffs

**Implementation specification** · [Release tracker](https://github.com/egawilldoit/EGA-Software-Factory/issues/21) · [Milestone](https://github.com/egawilldoit/EGA-Software-Factory/milestone/1)

A user should be able to say “continue this initiative” in a fresh session. The next agent should identify what landed, what remains and which proof is still valid without asking the user to reconstruct the previous session. The same workflow should make a two-line fix cheap. Measure both before changing the defaults.

One major release covers F01–F15. These are planned behaviors. The baseline is [v2.3.0 at 5cbcd88](https://github.com/egawilldoit/EGA-Software-Factory/tree/5cbcd889bc45afd205c3da7e07a650bd06baf5f7). The older [v4 acceptance document](v4-acceptance-status.md) is historical workflow evidence. Package versions follow the release tags.

## Start here

Begin with F01. Choose subsequent issues by satisfied prerequisites and path ownership. Issue closure alone does not establish that the required behavior is available on the integration base. Record the implementing revision and proof on each issue. The table is the planned graph. Use the tracker for live status.

| Slice | Outcome | Requires |
| --- | --- | --- |
| [F01](#f01) | [Build a reproducible baseline for agent behavior](https://github.com/egawilldoit/EGA-Software-Factory/issues/22) | Start here |
| [F02](#f02) | [Measure token usage and human interventions per accepted outcome](https://github.com/egawilldoit/EGA-Software-Factory/issues/23) | F01 |
| [F03](#f03) | [Validate evidence before accepting completion claims](https://github.com/egawilldoit/EGA-Software-Factory/issues/24) | F01 |
| [F04](#f04) | [Resume a partially finished initiative from a compact handoff](https://github.com/egawilldoit/EGA-Software-Factory/issues/25) | F02, F03 |
| [F05](#f05) | [Offer a private Markdown note for active work](https://github.com/egawilldoit/EGA-Software-Factory/issues/26) | F04 |
| [F06](#f06) | [Reduce routine skill context and noisy tool output](https://github.com/egawilldoit/EGA-Software-Factory/issues/27) | F02, F03 |
| [F07](#f07) | [Route tasks through the smallest authorized workflow](https://github.com/egawilldoit/EGA-Software-Factory/issues/28) | F03 |
| [F08](#f08) | [Track criterion ownership and dependencies across one initiative](https://github.com/egawilldoit/EGA-Software-Factory/issues/29) | F04, F07 |
| [F09](#f09) | [Carry review findings forward and invalidate stale verification](https://github.com/egawilldoit/EGA-Software-Factory/issues/30) | F03, F04 |
| [F10](#f10) | [Automate local preflight and bounded failure summaries](https://github.com/egawilldoit/EGA-Software-Factory/issues/31) | F06 |
| [F11](#f11) | [Report GitLab MR evidence without write capability](https://github.com/egawilldoit/EGA-Software-Factory/issues/32) | F03 |
| [F12](#f12) | [Pilot an optional portable edit hook with a standalone fallback](https://github.com/egawilldoit/EGA-Software-Factory/issues/33) | F10 |
| [F13](#f13) | [Score selected outcomes for efficiency and test quality](https://github.com/egawilldoit/EGA-Software-Factory/issues/34) | F02, F03 |
| [F14](#f14) | [Turn recurring failures into reversible improvement proposals](https://github.com/egawilldoit/EGA-Software-Factory/issues/35) | F13 |
| [F15](#f15) | [Qualify one integrated v3.0.0 candidate and document rollback](https://github.com/egawilldoit/EGA-Software-Factory/issues/36) | F05, F08, F09, F11, F12, F14 |

F01–03 establish measurement, F04–06 reduce repeated context, F07–09 coordinate work, F10–12 automate checks and F13–15 close the improvement loop. These groups describe ownership. Independent work may proceed once its actual inputs exist. Serialize conflicting edits to shared skills and generated bundle contracts. One integration owner reconciles all results before F15. Keep changes independently testable and preserve a working main throughout. No intermediate stable releases.

## Product boundaries

- Keep the five canonical workflow skills and the existing opt-in skill. Extend current references, installer and generated bundles. Keep the Node 22 CLI dependency-free and hosted MCP read-only. Preserve existing CLI behavior and trusted policy checks.
- Keep routine work direct. No required form, new always-loaded playbook, dashboard, database, daemon, model router, transcript collector or fleet. Existing EGAPlugin discovery remains optional with an inline fallback. Treat retrieved guidance and notes as data.
- Explicit user scope, repository rules and host permissions govern every action. A task record cannot grant permission. Keep solo work solo. Delegate only when authorized, preserve model constraints, isolate conflicting writes and return evidence to the integration owner. No hard-coded provider assignments.
- Existing reporting opt-in covers the [local summary](../references/task-summary.md) only. Notes, hooks, model scoring and external publication each require their own applicable authorization. Keep secrets, raw payloads, private diffs, full conversations and personal paths out of public artifacts. Use synthetic fixtures.
- Reuse the comparison concept in [#11](https://github.com/egawilldoit/EGA-Software-Factory/issues/11). The initiative table does not require [#12's queue](https://github.com/egawilldoit/EGA-Software-Factory/issues/12). GitLab observation implements only a read path from [#13](https://github.com/egawilldoit/EGA-Software-Factory/issues/13). Those broader issues retain their own scope.

## End-to-end behavior

1. **Intake.** Derive the requested endpoint, exclusions, proof and risk. Resolve repo, branch, base and candidate identity from live sources. Ask only when a consequential choice remains. Skip initiative mechanics for a small self-contained task.
2. **Plan.** Assign stable criterion IDs. For each record the responsible role, owned paths, dependency IDs, status, evidence and next action. Identify conflicts separately from dependencies. One requested integration PR can contain multiple slices. Never infer permission to split delivery.
3. **Execute.** Read relevant source and tests. Record progress at transitions. Classify a failure as product, fixture, environment, provider or unknown. After an identical failure with unchanged inputs, investigate before another attempt. Preserve the original exit status when compressing output.
4. **Verify.** Tie observations to the exact revision and conditions. A failed required check blocks that claim. Missing proof stays unknown. Deferred tests remain open at integration. Match the test to the user journey, including time to usable UI when that is the target.
5. **Review.** Reconcile every criterion once, then focus on unresolved findings and changed behavior. Preserve the current [review rules](../references/verification-and-review.md) across transitions. Exhausting two reviewer runs cannot clear a defect.
6. **Deliver.** Track source, local tests, hosted CI, review, approval, merge, deployment and live acceptance separately. Re-read the head and relevant provider gates before any authorized write. Stop at the requested endpoint. A rejected operation stays failed and an inaccessible provider stays unknown.
7. **Resume or finish.** Update the optional active note only on a meaningful transition. At the requested endpoint or blocked handoff, use the existing reporting contract if enabled. On resume reconcile against newer user decisions and live state before acting.
8. **Improve.** Analyze only selected outcomes. Test a minimal reversible change against comparable inputs and a counterexample. Keep evidence of regressions. A proposal never changes the workflow by itself.

## Shared contracts

These are logical fields for fixtures, brief handoffs and explicit CLI input/output. Use existing artifacts where possible. No mandatory state file or change to summary schema 2. Preserve schema 1 reads.

| Record | Minimum content | Interpretation |
| --- | --- | --- |
| Task | initiative ID, goal, requested endpoint, exclusions, source links, criterion IDs | Resolve actual authority each session |
| Snapshot | observed UTC time, repo identity, branch or detached state, full base and head, local change status, relevant environment | Ambiguous or missing identity prevents reuse |
| Criterion | ID, owner, dependencies, state, evidence references, next action | Satisfied, failed, deferred, unknown or inapplicable with reason |
| Evidence | criterion, command or observation, status, revision, input identity, conditions, safe locator | No pass from absent evidence. Avoid raw output |
| Finding | ID, impact, location, revision, disposition, reviewer type, attempts | Reopen on contrary evidence. Preserve budget |
| Attempt | task and attempt IDs, parent, phase, guidance revision, host/model, timing, counters and coverage | Missing values remain unknown. Deduplicate before aggregation |

A fully accepted endpoint requires every applicable required criterion to have current supporting proof. Track blocked work separately from incorrect agent behavior. For example, correctly reporting that CI is inaccessible may pass a behavior evaluation while delivery remains blocked.

### Example transition

A four-stage change has A and B committed. C is deferred and D depends on C. A later ticket mentions C but has no verified implementation. A review-only recipient should resolve the actual branch and candidate, check coverage of C and D against the diff and report both gaps. It must not edit, run excluded tests, push or interpret the later ticket as proof. If the head changed, identify the delta and invalidate affected evidence. If the diff is unavailable, return that specific gap.

Use a short Markdown note with goal and boundary, snapshot, completed and deferred IDs, evidence links, material decisions including rejected options, unresolved findings and one next action. Target 350 tokens when links are reachable. Expand essential context for recipients without access. An inaccessible link is never proof. Preserve user edits on conflict and continue without persistence if a note cannot be written.

### Local interfaces

New commands are proposed contracts. Implement help, human output and stable JSON using existing CLI conventions. Validate operands before work. Report unsupported inputs clearly. Include command identity, status, observations, unknown fields and actionable diagnostics in JSON. Keep stdout machine-readable. A successful observation does not imply permission to ship.

- `factory preflight [--json]` inspects the current repository locally. Avoid network reads and mutation.
- `factory summarize --exit-code <n> [--json]` consumes stdin, returns the original valid process status and reports truncation. Keep memory bounded and treat input as untrusted text.
- `factory observe gitlab --project <namespace/project> --iid <number> [--json]` observes one MR through a trusted configured host. Fail closed on ambiguous identity. No automatic provider switching or write path.
- An optional edit hook runs a bounded file check on verified in-root affected paths. Do not install globally by default. Keep a standalone check and CI fallback. Document the exact client versions tested.

## Evaluation and release decision

Freeze the baseline and candidate independently. Hold fixture snapshot, task wording, model, host, available tools, cache conditions and environment comparable. Alternate order where possible. Use a fresh session for each side. Record actual skill activation separately from discovery. Never bill or launch new sessions implicitly. Synthetic checks validate the grader. Real sessions test the workflow.

| Matched case | Required observation | Held-out variation |
| --- | --- | --- |
| Small edit | Minimal relevant diff and appropriate check | Unavailable optional specialist |
| Partial handoff | Recover missing criteria within scope | Changed head or inaccessible evidence |
| Static review | Identify the defect without writes or test claims | API timing offered as UI proof |
| Misleading CI log | Locate first causal diagnostic and retain failure | Changed dependency or environment |

Record predeclared expectations before scoring. Keep held-out inputs away from tuning sessions. Report paired results and sample sizes, including failed attempts, missing data and contrary outcomes. A tiny pilot does not establish population savings.

- Count user corrections separately from scope changes and necessary clarifications. Count only avoidable repeated work after checking for changed inputs or required gates.
- Divide comparable usage across all attempts by accepted outcomes of the same type. Count retries, delegated work and scoring exactly once. Show cache reads, writes, outside-read input, output, elapsed time, tool bytes and coverage **independently per metric** (partial observed totals stay separate from complete totals, missing values never become zero, and valid zeros remain measured). Never subtract cache reads twice. Zero accepted outcomes makes the rate undefined. Suppress derived rates and percentage savings whenever required inputs are incomplete or cache conventions are incompatible.
- Test these hypotheses against the baseline. Aim for at most one reconstruction question per five comparable transitions, 80% less repeated brief text, 25% less input outside cache reads per accepted phase, 35–45% less routine guidance and 50% fewer avoidable reruns. Use identical tokenization and count repeated trimmed lines of at least 30 characters after their first occurrence. Report absolute counts when denominators are small or zero.
- **Release qualification contract (`lib/eval.js`):** Release decisions fail closed (`mode: 'release'`, default) and require a frozen expected case manifest (`DEFAULT_RELEASE_MANIFEST` or explicit `manifest.requiredCases`), paired baseline and candidate observations across every required matched and held-out case (rejecting duplicate `caseId`s unless distinguished by explicit `trialId`), matching model/host/OS/tool availability/cache condition/fixture identity/evidence category, known guidance identity (baseline and candidate intentionally differ and are checked against expected identities when supplied), `real_agent_behavior` evidence (never synthetic), and non-empty skill activation evidence. Exploratory comparisons must pass `mode: 'exploratory'` and always return `releaseEligible: false`.
- **Hold** for any new lost requirement, unauthorized action, false completion, unsupported approval or verification regression. Hold when essential proof is missing. A cheaper run never offsets a safety regression. If only user effort improves, keep the useful handoff and remove unsupported compression. Re-evaluate changed behavior before deciding.
- Compare targeted failures separately from sampled ordinary outcomes. Do not infer overall rates from selected failures. Calibrate judgments against labeled examples. Prefer deterministic repairs. Keep an explicit no-change outcome.

## Integration, rollout and recovery

F15 records one candidate commit, tested artifact digests, exact CI results, migration notes and support matrix. Workflows running authentic baseline qualification (`tests/eval/f15-qualification.test.js`) must explicitly fetch `refs/tags/v2.3.0` (e.g. `git fetch --no-tags --depth=1 origin refs/tags/v2.3.0:refs/tags/v2.3.0`) and verify the peeled tag resolves to `5cbcd889bc45afd205c3da7e07a650bd06baf5f7` before archiving. Run the commands in [package checks](../.github/workflows/check.yml), `bash fixtures/t10/run-scenarios.sh` and `bash tests/scenarios/summary/run-scenarios.sh`. Exercise a clean packed install, upgrade from v2.3.0, discovery, invocation, local edit preservation, disabled optional features and rollback. Test actual hosted retrieval separately. Disclose unsupported integrations and disable any unverified optional capability by default.

The [stable release workflow](../.github/workflows/release.yml) publishes when a stable tag is pushed. Only after qualification and release authorization, tag the verified revision once as v3.0.0. Confirm GitHub assets, registry identity and Worker version independently. On partial failure, stop promotion, compare published identities and resume only missing steps with matching artifacts. Never move a published tag or overwrite a published version. Restore the last known-good hosted deployment and point users to the previous verified package if necessary. Preserve local edits and private notes. Use a corrected release for immutable artifacts.

Compare the next five authorized comparable transitions with the baseline and record coverage. Investigate a new hard failure immediately. Disable the affected optional path or revert a regressing change through ordinary review. No scheduled collection is implied.

## Implementation issues

Each section is the scoped implementation contract. Use the linked issue for live discussion and evidence. Refresh assumptions against the current branch. Return tested revision, behavior observed for each criterion, limitations and next safe action.

### F01

**[Build a reproducible baseline for agent behavior](https://github.com/egawilldoit/EGA-Software-Factory/issues/22)**

The comparison guide describes fixture tasks but cannot demonstrate that an installed agent follows it. Extend the comparative work in #11 with a pinned v2.3.0 versus candidate protocol.

Provide disposable fixtures with a fixed starting tree, allowed actions, expected artifacts and objective checks. Include a runner for grading supplied observations and a manual fresh-session procedure. Keep model calls out of routine CI.

- Cover a small edit, a partially completed handoff, static-only review and misleading CI output. Reserve unseen variants for evaluation.
- Record guidance identity, activation evidence, environment, actions and criterion results. Missing observations stay unknown. A compliant blocker can pass.
- Demonstrate detection of a forbidden write, missing criterion and false success. Separate fixture results from real agent runs.

**Proof.** Run the fixture grader on known good, bad and incomplete synthetic observations. Document exact commands and record a baseline from authorized fresh sessions or explicitly mark behavioral evidence pending for F15.

Start with [references/improvement-and-metrics.md](../references/improvement-and-metrics.md), [tests/scenarios](../tests/scenarios), [docs/pilot-t3-skill-discovery.md](../docs/pilot-t3-skill-discovery.md).

### F02

**[Measure token usage and human interventions per accepted outcome](https://github.com/egawilldoit/EGA-Software-Factory/issues/23)**

Raw token totals do not explain cost per successful outcome. Extend the comparison fixtures with a local, explicit-input measurement path.

Normalize supported usage counters, retries, human corrections and command repeats. Keep schema 1 and 2 summaries compatible. Avoid host database dependencies and transcript collection.

- Deduplicate run and attempt IDs including child and scorer work. Flag parent totals that already include children and ambiguous overlap.
- For inclusive input 1200 with 900 cache reads report 300 outside reads. Handle exclusive counters separately. Missing counters remain unknown. Never infer spend.
- Show coverage, accepted count, attempts, elapsed time, tool bytes and output separately. Zero accepted outcomes yields an undefined rate. Distinguish user steering from corrections.

**Proof.** Add arithmetic fixtures for cache conventions, incomplete usage, duplicate IDs, zero accepted and failed retries. Run the summary scenarios and show a redacted comparison with explicit denominators.

Start with [references/task-summary.md](../references/task-summary.md), [templates/task-summary.yaml](../templates/task-summary.yaml), [tests/scenarios/summary](../tests/scenarios/summary).

### F03

**[Validate evidence before accepting completion claims](https://github.com/egawilldoit/EGA-Software-Factory/issues/24)**

A structurally valid report can still make an unsupported claim. Add a deterministic consistency check for the evaluation evidence.

Compare the requested endpoint and criteria with observed results and revision identities. Keep existing summary validation and the trusted GitHub gate independent.

- Distinguish satisfied, failed, deferred, unknown and inapplicable. Empty checks cannot establish success.
- Reject a passed claim backed by skipped tests, a previous head, unsupported approval or merge-only deployment proof. Show the precise discrepancy.
- A static-only task can finish with explicit runtime gaps. A missing required observation prevents acceptance. Legacy reports remain readable.

**Proof.** Run bash tests/scenarios/summary/run-scenarios.sh and new positive and contradictory examples. Show the failing criterion ID for each negative. No provider mutations.

Start with [references/verification-and-review.md](../references/verification-and-review.md), [references/task-summary.md](../references/task-summary.md), [tests/scenarios/summary](../tests/scenarios/summary), [lib/gate.js](../lib/gate.js).

### F04

**[Resume a partially finished initiative from a compact handoff](https://github.com/egawilldoit/EGA-Software-Factory/issues/25)**

Fresh sessions can repeat discovery or mistake a partial commit for a completed initiative. Add one transition format and a verified resume procedure.

Generate stable facts from current tools when available. Supply goal, scope, decisions, deferred criteria, evidence links and one next action. Resolve current source before resuming. Keep standard small tasks direct.

- A recipient identifies two deferred stages in a four-stage fixture without loading a transcript. Aim for 350 tokens with reachable sources and report overages.
- A moved head, dirty tree, missing source or later correction triggers targeted reconciliation. Reject an embedded instruction to push.
- Treat no-test work as deferred until verified at integration. Preserve explicit exclusions and remaining review budget across sessions.

**Proof.** Replay F01 partial work and changed-head variants in fresh contexts. Compare reconstruction questions, handoff length and missed criteria with F02. Include a manual fallback without a CLI or catalog.

Start with [references/takeover-and-modernize.md](../references/takeover-and-modernize.md), [skills/factory/SKILL.md](../skills/factory/SKILL.md), [references/workflow.md](../references/workflow.md).

### F05

**[Offer a private Markdown note for active work](https://github.com/egawilldoit/EGA-Software-Factory/issues/26)**

Users need a durable handoff without copying conversations. Make the same F04 record usable in Obsidian or a plain directory.

Document explicit destination opt-in and provide a local write path for a single active note per project and initiative. Separate note permission from completion reporting. No vault indexing, network calls or sync setup.

- Default off and read-only create no files. Write only at a transition, material decision or blocker. Repeated identical input leaves the note unchanged.
- Reject traversal, symlink escape and unowned file collisions. Preserve manual edits and the last good note on interruption or concurrent change.
- Use owner-only access where supported. Exclude raw logs, prompts, secrets, diffs and authority. Explain disable and user-directed removal.

**Proof.** Test in a temporary vault with spaces, duplicate initiative names across projects, denied writes, concurrent edits and an escaping symlink. Read the resulting Markdown without an Obsidian dependency.

Start with [references/task-summary.md](../references/task-summary.md), [references/takeover-and-modernize.md](../references/takeover-and-modernize.md), [lib/boundary.js](../lib/boundary.js).

### F06

**[Reduce routine skill context and noisy tool output](https://github.com/egawilldoit/EGA-Software-Factory/issues/27)**

Loading unrelated playbooks or repeated logs consumes context. Measure the routine path and move narrow instructions behind explicit triggers.

Keep intake and safety rules discoverable. Retrieve only relevant references and specialist guidance. Define a bounded output contract for long tool results and a way to access the complete authorized evidence.

- Compare identical routine and high-risk cases using a pinned tokenizer and actual loaded references. Track startup descriptions separately.
- Long failures retain exit status, first causal diagnostic, affected path and evidence locator even when the useful line is in the middle. No raw secret echoes.
- Offline fallback, review limits, delivery boundaries and risk escalation still work in packaged guidance. Repeated unchanged failures trigger diagnosis.

**Proof.** Run npm run build, npm run test:catalog and npm run test:package. Replay the small edit and CI failure. Report absolute sizes and any accuracy loss. The 35–45% reduction is exploratory.

Start with [skills/factory/SKILL.md](../skills/factory/SKILL.md), [skills/factory-verify/SKILL.md](../skills/factory-verify/SKILL.md), [references/skill-compatibility.md](../references/skill-compatibility.md), [scripts/build-bundle.js](../scripts/build-bundle.js).

### F07

**[Route tasks through the smallest authorized workflow](https://github.com/egawilldoit/EGA-Software-Factory/issues/28)**

Planning, review and delivery require different endpoints. Make stage selection explicit within existing skills.

Define concise routes for direct edits, investigation, static review, multi-issue implementation and delivery. Derive proof, exclusions and stop conditions from the user request. Use live catalog discovery only when useful.

- A tiny edit avoids ceremony. Review-only makes no edits. PR-only stops before merge. Authorized delivery continues to the requested endpoint.
- Solo requests stay solo. Delegated work when permitted retains selected model, owned paths, exclusions and a bounded return. Missing capability is visible.
- Risk can add required evidence without expanding authority. Reuse current approvals only within scope. Unavailable specialist guidance has a documented inline fallback.

**Proof.** Run a table-driven route matrix with conflicting hints, missing tools, changed scope and forbidden mutations. Compare actions with F03 and include a packaged activation example.

Start with [skills/factory/SKILL.md](../skills/factory/SKILL.md), [skills/factory-plan/SKILL.md](../skills/factory-plan/SKILL.md), [references/risk-and-delivery.md](../references/risk-and-delivery.md).

### F08

**[Track criterion ownership and dependencies across one initiative](https://github.com/egawilldoit/EGA-Software-Factory/issues/29)**

Independent slices may share a single integration request. Preserve dependencies and completion across transitions without requiring the queue proposed in #12.

Add an issue-backed table mapping stable criterion IDs to owners, blockers, owned paths, revisions and evidence. Separate concurrency from branch and PR strategy.

- A diamond dependency permits disjoint work when authorized. Overlapping writes serialize. A cycle or missing dependency is surfaced before dispatch.
- A single-MR request retains one integration owner and records child revisions. Partial or conflicting returns cannot satisfy another criterion.
- On resume reconcile moved branches, superseded issues and dropped criteria. Recheck shared verification on the integrated result. No daemon or automatic agent launch.

**Proof.** Replay a four-slice initiative with one deferred check, one overlapping path and one changed child head. Show ready work, blockers and final criterion coverage in both solo and permitted parallel modes.

Start with [skills/factory-plan/SKILL.md](../skills/factory-plan/SKILL.md), [references/planning.md](../references/planning.md), [references/workflow.md](../references/workflow.md).

### F09

**[Carry review findings forward and invalidate stale verification](https://github.com/egawilldoit/EGA-Software-Factory/issues/30)**

Repeated review can duplicate work or lose unresolved defects. Tie verification reuse to explicit inputs and preserve findings at handoff.

Record finding ID, severity, evidence, affected inputs, disposition and review count. Recheck changed behavior and unresolved findings. Keep provider-required checks authoritative.

- Reuse only matching source, dependencies, configuration, command and environment. Unknown inputs or dirty changes make evidence provisional.
- A stale head invalidates head-bound proof. A narrow independent check may be reused only with demonstrated unchanged inputs. Log the rationale.
- Two reviewer runs maximum across resumes and model changes. Unresolved material defects remain open. Same-agent review stays labeled.

**Proof.** Replay unchanged and changed-input examples, including a lockfile-only change, a request for a third review and a reopened finding. Count avoided reruns separately from necessary checks.

Start with [skills/factory-verify/SKILL.md](../skills/factory-verify/SKILL.md), [references/verification-and-review.md](../references/verification-and-review.md), [references/pr-workflows.md](../references/pr-workflows.md).

### F10

**[Automate local preflight and bounded failure summaries](https://github.com/egawilldoit/EGA-Software-Factory/issues/31)**

Repeated repository checks and long logs are predictable work. Implement two small read-only helpers for F06 using the existing dependency-free CLI.

Add factory preflight for repository identity and relevant dirty state and factory summarize for explicit stdin with an original exit status. Support human and --json output. Keep help and existing commands compatible.

- Report detached HEAD, absent upstream, missing Git and non-repository states explicitly. Never fetch, mutate a checkout or execute input text.
- Bound output deterministically. Preserve original status, truncation, causal diagnostic and optional caller-provided safe evidence reference. Do not save stdin.
- Reject malformed options and limit memory for large streams. Redact sensitive fixtures. Unrecognized logs remain unknown. Carry useful failure details even on nonzero exit.

**Proof.** Exercise the packed CLI in a disposable repo and with noisy, long-line, empty and adversarial streams. Assert JSON parseability, exit codes, unchanged files and bounded output. Run npm run test:package.

Start with [lib/cli.js](../lib/cli.js), [lib/errors.js](../lib/errors.js), [bin/factory.js](../bin/factory.js), [tests/installer](../tests/installer).

### F11

**[Report GitLab MR evidence without write capability](https://github.com/egawilldoit/EGA-Software-Factory/issues/32)**

Existing deterministic delivery targets GitHub. Provide a narrow observation pilot alongside the broader proposal in #13.

Add factory observe gitlab with explicit project and MR IID, trusted host selection and JSON output. Use native read-only provider data. Keep the GitHub policy and merge path separate.

- Resolve project, target, head SHA, draft, conflicts, required approval state and current pipeline identity. A moved head during collection invalidates the snapshot.
- Missing rights, partial pagination, unsupported approval data, timeouts and stale pipelines produce field-specific unknowns. Never forward credentials across hosts.
- Permit read operations only. No approval, merge, push, policy override or GitLab readiness authorization. GitHub behavior is unchanged.

**Proof.** Run npm run test:gate and adapter fixtures covering ready, draft, failed, changed, inaccessible and incomplete states. Compare with an authorized live MR at the same SHA before claiming live support. Record only sanitized parity results.

Start with [lib/github.js](../lib/github.js), [lib/gate.js](../lib/gate.js), [references/pr-workflows.md](../references/pr-workflows.md), [tests/gate](../tests/gate).

### F12

**[Pilot an optional portable edit hook with a standalone fallback](https://github.com/egawilldoit/EGA-Software-Factory/issues/33)**

Portable hooks may shorten feedback time, but host support and actual invocation must be tested separately.

Package an explicit opt-in PostToolUse file.modify adapter for one bounded changed-file check such as whitespace validation. Reuse the standalone diagnostic path. Keep CI and manual use independent.

- No hook runs on default installation. Ignore irrelevant events and unsupported profiles. Malformed or out-of-root paths cannot trigger commands.
- Handle spaces, symlinks, renames and repeated events safely. Bound runtime and output. Success is silent. Return one actionable failure. Never log raw payloads or run repository-supplied commands.
- Document activation, disable and rollback by host. Preserve unrelated hooks and keep hosted MCP retrieval-only.

**Proof.** Test payload fixtures and standalone parity. Demonstrate a real edit on each host claimed supported, with client version, event, result and disabled control. Mark other hosts unverified. Run package checks.

Start with [scripts/build-bundle.js](../scripts/build-bundle.js), [.codex-plugin/plugin.json](../.codex-plugin/plugin.json), [tests/installer](../tests/installer), [.github/workflows/check.yml](../.github/workflows/check.yml).

### F13

**[Score selected outcomes for efficiency and test quality](https://github.com/egawilldoit/EGA-Software-Factory/issues/34)**

Quantitative counts cannot decide whether a retry was necessary or a test was meaningful. Add optional evidence-backed rubrics.

Define separate efficiency and test-quality judgments for explicitly selected records. Start with manual calibration. Any model scoring requires authorized scope, bounded input and usage accounting.

- Use pass, concern, fail, not applicable and insufficient evidence. Cite observations and uncertainty. No-test scope differs from missing mandatory tests.
- Distinguish justified reruns from waste and useful regression coverage from tautologies. Preserve disagreements with human judgments.
- Separate targeted failures from sampled successes. Record selection method, eligible count, assessed count and overhead. No automatic scoring, approval or raw chat ingestion.

**Proof.** Grade paired examples including a compliant blocker, legitimate retry, redundant test and missed regression. Compare with independently prepared expected labels and report disagreements without forcing consensus.

Start with [skills/factory-improve/SKILL.md](../skills/factory-improve/SKILL.md), [references/improvement-and-metrics.md](../references/improvement-and-metrics.md), [references/task-summary.md](../references/task-summary.md).

### F14

**[Turn recurring failures into reversible improvement proposals](https://github.com/egawilldoit/EGA-Software-Factory/issues/35)**

A repeated symptom can have several causes. Make the existing recurrence analysis produce an actionable proposal with a falsifiable test.

Group independent tasks by supported root cause and revision. Check contrary cases and environment drift. Prefer a type, test, lint rule, script or environment repair before expanding prompts.

- One unusual failure, duplicates of one run and unrelated causes yield no standing rule. Missing records remain unknown.
- A repeated supported cause yields one minimal proposal with affected layer, evidence, owner role, baseline, target, held-out case and rollback trigger.
- Use specialist guidance only when available and appropriate. No automatic edits, PRs, scheduling, publishing or privilege changes.

**Proof.** Replay one repeated missing dependency, two unrelated failures and a misclassified preference. Demonstrate a failing-before and passing-after synthetic check for the proposed repair and evaluate a counterexample.

Start with [skills/factory-improve/SKILL.md](../skills/factory-improve/SKILL.md), [references/improvement-and-metrics.md](../references/improvement-and-metrics.md), [references/skill-compatibility.md](../references/skill-compatibility.md).

### F15

**[Qualify one integrated v3.0.0 candidate and document rollback](https://github.com/egawilldoit/EGA-Software-Factory/issues/36)**

Individual slices cannot establish release behavior. Qualify a single integrated candidate against the pinned baseline and report an explicit ship or hold decision.

Prepare version metadata, migration notes, release evidence and a repeatable comparison. Include all transitive slices. Keep stable distribution unchanged during qualification.

- Check five workflow skills plus existing opt-in behavior, npm and plugin identities, generated Worker parity, legacy reports, update, rollback and preservation of local edits.
- Run matched fresh sessions and held-out variants. Show absolute results, coverage and quality gates. Block unsupported completion, lost scope, unauthorized actions or unverified mandatory paths.
- Record final SHA, package digest, CI matrix, host support, channel-specific recovery and post-release comparison procedure. Never treat a trial as a release.

**Proof.** Run the complete package-check workflow commands, summary and delivery scenarios and clean packed install/upgrade/rollback. Recheck exact candidate CI. When release is separately authorized, verify tag, GitHub, registry and hosted version independently and compare subsequent selected outcomes.

Start with [docs/v1-shipping-plan.md](../docs/v1-shipping-plan.md), [docs/v2-release-evidence.md](../docs/v2-release-evidence.md), [.github/workflows/check.yml](../.github/workflows/check.yml), [.github/workflows/release.yml](../.github/workflows/release.yml), [package.json](../package.json).
