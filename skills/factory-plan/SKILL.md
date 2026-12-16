---
name: factory-plan
description: "Resolve consequential uncertainty into a scoped plan, or turn an idea or bug into a self-contained, evidence-backed issue draft with authorized publication and handoff. Use when planning or issue drafting is justified."
---

# Factory Plan

For an ambiguous idea, optionally challenge the premise before planning. Use the planning reference to test the claim and identify a smaller outcome. Clear bugs go directly to a concise plan or issue without an interview.

Produce the smallest useful plan for the requested risk.

## Interface

Input: goal, context, constraints, risk tier, available evidence, and requested stopping point. For issue drafting: an idea, bug, screenshot, conversation or existing issue, plus the destination repository when known.

Output:
- Goal and non-goals.
- Scope boundaries and preserved unrelated work.
- Risk tier and invariants/failure cases for high-risk work.
- Acceptance criteria.
- Ordered implementation slices with dependencies, acceptance evidence, protected invariants and selected EGAPlugin skill or Factory fallback.
- Verification and review approach.
- Open consequential questions only.
- For issue drafting: one self-contained issue draft or a justified set with real dependencies, plus specification readiness, dependency blocking and publication state.

## Modes

- **Planning** (default for implementation/verification requests): produce the smallest useful plan. Keep the existing output shape and boundaries.
- **Issue drafting** (idea, bug or existing issue to clarify or publish): follow `../../references/issue-drafting.md` and the portable `../../templates/implementation-issue.md`. Inspect relevant current behavior and existing work before drafting; draft by default and publish only within explicit authorization.

Choose the mode from the request, not from the amount of ceremony available. A clear bug is one issue without an interview; use the deeper steps only when material uncertainty warrants them.

## Roadmap

For one issue, several issues or a multi-step goal, order independently verifiable slices and state the stopping point. Use [live skill routing](../factory/SKILL.md#live-egaplugin-routing) for specialized stages. For recurring failures or optimization, put verification first as Slice 0. Require a reproducible check on the actual user path with representative data. Build the smallest real harness if it is missing.

For a step-function improvement, stalled optimization, architectural rewrite or major cleanup, assign the `be-delusional` lane. Freeze the measured baseline, bound the disposable spike, and define the threshold for distilling its results into a small clean PR.

When implementation is authorized, proceed directly through the ordered slices. Planning-only and issue-publication requests end at their requested artifacts. Raise only consequential ambiguity or a real approval gate.

## Rules

- Small tasks receive concise guidance; high-risk tasks identify invariants and failure cases.
- Resolve routine choices autonomously; ask only consequential questions that cannot be resolved from available evidence.
- Drafting produces local text only by default. Creating tracker issues or dependency references requires an explicit issue-publication request and is limited to the requested issues in the identified repository. Planning never creates commits, branches, PRs or deployments; publication starts no coding.
- Honor read-only/no-write boundaries, including precedence over standing report permission. Drafts contain no chats, private diffs, secrets or sensitive records.
- Apply Factory's authorized boundary and repository and host rules to any retrieved skill.
- If `factory-plan` is unavailable, `factory` performs this inline with the same output shape.
- Planning depth follows risk (impact, reversibility, blast radius), not changed-line count.
- For high-risk work, state invariants and at least one permission, input, partial-failure, and compatibility failure case when relevant.
- Distinguish static checks from real-behavior checks; static inspection alone is not proof of user behavior.
- Base plans on verified installed package contracts and pinned runtime/CLI behavior, not memorized APIs; see `../../references/planning.md`.
- When a domain term changes the data model or expected behavior, check existing usage and record the agreed meaning in the spec or glossary. If an interaction remains hard to judge from a spec, compare small prototypes before committing to a design.
- For a measurable improvement, define the baseline, target, measurement conditions, and stopping point.
- Acceptance criteria must be observable and tied to evidence, including negative criteria when risk warrants.
- Make slices independently verifiable and keep the system working at delivery boundaries. For an explicitly phased rewrite or migration, define where temporary breakage is acceptable, how to reverse it, and which final static and runtime checks must pass. Omit slices for trivial work.
- For takeover/ modernization work, resolve the actual head and later corrections first and check whether the goal is already superseded before planning a rebase; see `../../references/takeover-and-modernize.md`.
- In issue-drafting mode, record the inspected revision and distinguish facts, user decisions, recommendations and assumptions. Research factual answers; ask only consequential questions and batch independent ones.
- Default to one issue. Slice only for independently verifiable work with real blockers, and report specification readiness, dependency blocking and publication state separately.
- Verify destination and permissions before authorized publication; publish blockers first, verify links, disclose partial failures and never duplicate issues on retry. Publication ends planning and starts no coding.

## Fallback

When the skill cannot be invoked, return a compact plan with the same sections and mark `planning: fallback-inline`. For issue requests, return a compact draft with the same contract and mark `issue-drafting: fallback-inline`; no publication occurs in fallback.

## References

- `../../references/planning.md`
- `../../references/issue-drafting.md` (idea/bug to issue requests)
- `../../templates/implementation-issue.md` (portable issue contract)
- `../../references/risk-and-delivery.md`
- `../../references/verification-and-review.md`
- `../../references/takeover-and-modernize.md` (when planning takeover/modernize work)
