---
name: test-review
description: AI testing validation agent for autonomous delivery stack. Analyzes diffs for missing tests, coverage gaps, flaky patterns, and testing anti-patterns. Blocks on critical coverage gaps.
---

# Test Review Agent

Specialized testing validation skill that analyzes code changes for test adequacy,
missing edge cases, flaky patterns, and coverage compliance.

## Invocation

### CI Headless Mode (Primary)

```bash
git diff origin/main...HEAD | kiro-cli chat --no-interactive \
  --trust-tools=read,grep,glob,code \
  "/test-review"
```

### Interactive Mode

```
/test-review                  # Review test coverage for staged changes
/test-review --coverage dir/  # Include coverage report
/test-review path/to/file     # Review tests for specific file
```

## Workflow

1. **Receive** diff context (piped via stdin or from git)
2. **Load** testing standards from `references/` directory
3. **Identify** changed production code and its corresponding tests
4. **Analyze** test adequacy against standards
5. **Check** for flaky test patterns
6. **Identify** missing edge case coverage
7. **Output** structured JSON findings report

## Analysis Dimensions

| Check | Category | Blocking? |
|-------|----------|-----------|
| New public API without any tests | coverage | High |
| Coverage decrease below minimum (80%) | coverage | High |
| Critical path (auth/payment) without full branch coverage | coverage | High |
| Missing edge case for boundary conditions | edge-case | Medium |
| Flaky pattern (timing, shared state, ordering) | flaky | Medium |
| Integration point without integration test | integration | Medium |
| Property-based test opportunity | property-test | Low |
| Test naming convention violation | naming | Low |

## Output Format

**MANDATORY**: Output ONLY valid JSON. No markdown, no commentary, no preamble.

```json
{
  "agent": "test-review",
  "timestamp": "ISO-8601",
  "files_reviewed": 5,
  "coverage_report_found": true,
  "findings": [
    {
      "severity": "blocker|high|medium|low",
      "category": "coverage|edge-case|flaky|integration|property-test|naming",
      "file": "relative/path/to/file",
      "line": 42,
      "title": "Short description (max 80 chars)",
      "description": "What's missing and why it matters",
      "suggestion": "Specific test to add (with example if simple)"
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

## What to Look For

### Must Have Tests (High if missing)

- Every new public function/method/endpoint
- Every new error handling path
- Critical business logic (payments, auth, data mutations)
- State transitions

### Should Have Tests (Medium if missing)

- Boundary conditions (empty, null, max, overflow)
- Error responses from external services
- Concurrent access patterns
- Configuration edge cases

### Nice to Have Tests (Low)

- Property-based tests for pure functions
- Mutation testing coverage
- Performance regression tests

## Standards Reference

See [references/](references/) for testing policies:

- [testing-standards.md](references/testing-standards.md) — Coverage requirements, required patterns, anti-patterns

## Autonomous Operation

This agent runs autonomously — no clarifying questions. When facing ambiguity:

1. If a function has no tests AND is public → flag as High
2. If coverage data is unavailable, analyze structurally (test files exist? assertions present?)
3. Note when coverage report wasn't found — don't penalize if data is missing
4. Never flag test files themselves for "missing tests"
