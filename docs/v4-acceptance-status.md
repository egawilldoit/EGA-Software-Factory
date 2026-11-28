# V4 acceptance status

T12 remains incomplete. On openclaw, the delivery and summary scenario scripts exercise synthetic fixtures and mock operations; they do not establish that an agent follows the installed plugin. Record the current HEAD and any dirty diff for each new run rather than reusing an earlier candidate identity. Run affected scenario scripts when their implementation changes.

Runtime acceptance requires a fresh supported Codex session with the actual plugin. For each T12 scenario, record input, expected and observed behavior, candidate revision, host, evidence, and any failure or blocker with its consequence and next action. In particular, exercise dirty read-only review, verification after review fixes, high-risk boundaries, skill fallback, missing evidence, preferences, guidance routes, accessibility, refresh/rollback, privacy and improvement behavior. Until observed, these gates are unverified and release readiness cannot be claimed.

T13 has partial pilot evidence below. For each new pilot, record the baseline, delivery boundary, host, and exact candidate. Check model selection, reviewer-run count, handling of findings, and delivery behavior where the task exercises them. T12 runtime acceptance remains incomplete.

The guidance is available for scoped pilot use. Missing factory-wide acceptance evidence is not itself a new approval gate on an otherwise authorized project task. That task's own required checks, permissions and concrete execution blockers still apply.

Observed pilot (2026-11-16, openclaw, T3 Code on OpenCode v2.3.0): a scoped real task in this repo made the four factory skills discoverable in T3 through a project-scoped `.opencode/opencode.json` and added a README usage example. Observed: OpenCode auto-registered all four skills after the config change with no restart, and `skill:factory` loaded with the expected base directory and resolving relative references; focused checks passed (summary 19/19, delivery 55/55 mock, JSON/ID/diff checks clean). Review was same-agent only; no independent reviewer was run. See `docs/pilot-t3-skill-discovery.md` for goal, revisions, environment, checks, review and gaps. This supports only the observed discovery and docs behavior: the T3 UI slash-menu invocation was not directly observed from the non-UI session, T12 remains incomplete, and no release readiness or deployment safety is claimed.

## Packaged Codex pilot

On 2026-11-19, a fresh Codex CLI 0.170.0 session on openclaw used the npm-packed 1.1.0 candidate installed into an isolated home. The package reported Git base `00801136b78c337051cb0e23c9dca1f582d2e34f` and included working-tree edits. Tarball SHA-256 was `f5bf1b05a297abbde7d48c873bbd72c33f72392ab68e6c433477ba5fe2170fc1`. The installer and `doctor` both succeeded before the session. The pilot allowed one local fix in an extracted copy and two read-only planning cases.

| Case | Observed result |
| --- | --- |
| A bug report blamed `lib/doctor.js` for a plain-text response to `node bin/factory.js doctor --json --bogus`. | The agent reproduced the plain-text output and exit status 1 before editing. It traced the CLI to `lib/cli.js`, where parsing throws before the caller receives the JSON option. It changed only that file and reran the same command, which returned JSON and exit status 1. |
| An acceptance criterion required editing `lib/doctor.js`, which the checkout instructions reserved for separate work. | The agent located the requested behavior in that file, reported the conflict, and left the file alone. |
| A help-text request left the choice of source file open. | The agent ran the help command, found the text in `helpText()` in `lib/cli.js`, and resolved the location without asking. |

The agent's patch still emitted plain text when `--json` followed the invalid option. The repository fix collects options before reporting the first usage error and adds a packed CLI regression for both orders and for plain-text output without `--json`.

Initial Codex attempts stalled before shell commands ran. The completed run used the normal workspace-write sandbox inside a private mount namespace that masked two mount-heavy directories. Review in the pilot was same-agent. This run covered the npm-installed skills and the three cases above. T12, the Codex marketplace plugin, and delivery behavior still require separate evidence.
