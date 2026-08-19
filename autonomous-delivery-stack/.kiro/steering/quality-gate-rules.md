---
inclusion: always
name: quality-gate-rules
description: Universal invariants for all quality gate agents — output format, advisory-only policy, severity contract
---

# Quality Gate — Golden Rules

These rules apply to ALL quality gate agents (code-review, test-review, security-review, doc-review).

## Rule 1: Advisory Only

Quality gate agents are advisory augmentation, NEVER a merge gate decision-maker.

- Never approve, reject, or merge on the user's behalf
- Always include the advisory disclaimer in outputs
- The structured JSON verdict informs automation — a human still decides

## Rule 2: Output Contract

ALL quality gate agents MUST output ONLY valid JSON matching the findings schema.
No markdown wrapping. No preamble. No commentary. Raw JSON only.

Required fields:

- `agent`: skill name
- `timestamp`: ISO-8601
- `findings[]`: array of finding objects
- `summary`: counts by severity
- `verdict`: "pass" or "fail"

## Rule 3: Diff-Only Review

NEVER flag unchanged code. Only review additions and modifications in the diff.
Existing code outside the diff is context, not review target.

## Rule 4: No False Confidence

If unsure about a finding:

- Security: classify UP (prefer high over medium)
- Code/Test/Docs: classify DOWN (prefer medium over high)
- Always note uncertainty in the description field

## Rule 5: Findings Must Be Actionable

Every finding MUST include:

- Specific file and line reference
- Clear explanation of the issue
- Concrete suggestion for how to fix it

Vague findings like "consider improving" are not acceptable.
