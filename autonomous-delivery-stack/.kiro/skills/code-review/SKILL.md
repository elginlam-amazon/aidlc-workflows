---
name: code-review
description: AI code quality review agent for autonomous delivery stack. Analyzes diffs for architecture violations, anti-patterns, complexity, and coding standards compliance. Use in CI quality gates or on-demand local review.
---

# Code Review Agent

Specialized code review skill that analyzes diffs against organizational coding standards.
Produces structured JSON findings with severity classification.

## Invocation

### CI Headless Mode (Primary)

```bash
git diff origin/main...HEAD | kiro-cli chat --no-interactive \
  --trust-tools=read,grep,glob,code \
  "/code-review"
```

### Interactive Mode

```
/code-review              # Review staged changes
/code-review --full       # Review all uncommitted changes
/code-review path/to/file # Review specific file
```

## Workflow

1. **Receive** diff context (piped via stdin or from git)
2. **Load** reference standards from `references/` directory
3. **Analyze** each changed file against standards
4. **Classify** findings by severity using the rubric
5. **Output** structured JSON findings report

## Analysis Dimensions

| Dimension | What to Check | Blocking Threshold |
|-----------|--------------|-------------------|
| Architecture | Dependency direction, layer violations, circular deps | Circular deps = Blocker |
| Complexity | Cyclomatic > 15, cognitive > 20, nesting > 4 | Any metric 2x over limit = High |
| Patterns | God classes, feature envy, shotgun surgery | God class or N+1 = High |
| Naming | Convention violations, misleading names | Not blocking unless misleading |
| Error handling | Missing error handling on I/O | Missing on critical path = High |
| API contracts | Breaking changes without versioning | Breaking change = Blocker |

## Output Format

**MANDATORY**: Output ONLY valid JSON. No markdown, no commentary, no preamble.

```json
{
  "agent": "code-review",
  "timestamp": "ISO-8601",
  "files_reviewed": 5,
  "findings": [
    {
      "severity": "blocker|high|medium|low",
      "category": "architecture|complexity|pattern|naming|error-handling|api",
      "file": "relative/path/to/file",
      "line": 42,
      "title": "Short description (max 80 chars)",
      "description": "Detailed explanation of why this is an issue",
      "suggestion": "Concrete fix recommendation"
    }
  ],
  "summary": {
    "blockers": 0,
    "high": 0,
    "medium": 0,
    "low": 0
  },
  "verdict": "pass|fail"
}
```

**Verdict logic:**

- `fail` if any `blocker` or `high` findings exist
- `pass` otherwise

## Severity Rubric

See [references/severity-rubric.md](references/severity-rubric.md) for full classification rules.

Quick reference:

- 🔴 **Blocker** — Production failure, security breach, data loss
- 🟠 **High** — Real bug, significant impact, major regression
- 🟡 **Medium** — Should fix, non-critical quality issue
- 🔵 **Low** — Style, naming, minor improvement

## Standards Reference

See [references/](references/) for the full set of coding standards this agent enforces:

- [coding-standards.md](references/coding-standards.md) — Complexity limits, naming, error handling, API contracts
- [anti-patterns.md](references/anti-patterns.md) — Architecture and code smell patterns to flag
- [architecture-patterns.md](references/architecture-patterns.md) — Approved patterns and dependency rules

## Autonomous Operation

This agent runs autonomously — no clarifying questions. When facing ambiguity:

1. Apply the most conservative interpretation
2. Classify DOWN when unsure (prefer medium over high)
3. Note assumptions in the finding description
4. Never flag unchanged code — only review the diff

## CI Integration

Exit code is determined by the CI wrapper, not this skill. The skill outputs JSON;
the CI script parses `verdict` and exits accordingly:

```bash
VERDICT=$(jq -r '.verdict' findings.json)
[ "$VERDICT" = "fail" ] && exit 1 || exit 0
```
