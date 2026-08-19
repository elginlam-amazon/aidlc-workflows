---
inclusion: always
name: severity-rubric
description: Severity classification used by all quality gate agents — determines blocking behavior
---

# Severity Classification Rubric

All findings from quality gate agents MUST be classified using this rubric.
The classification directly determines whether the merge request is blocked.

## Severity Levels

### 🔴 Blocker

**Definition:** Issue that will cause immediate production failure, security breach, or data loss.
**Merge impact:** BLOCKED — MR cannot be merged until resolved.
**Examples:**

- Confirmed security vulnerability (exploitable)
- Data loss or corruption risk
- Breaking change to public API without versioning
- Production credential exposed in code
- Infinite loop or guaranteed crash in critical path

### 🟠 High

**Definition:** Real bug, significant security risk, or major functionality/performance impact.
**Merge impact:** BLOCKED — MR cannot be merged until resolved.
**Examples:**

- Unhandled error in critical code path
- SQL injection or XSS vulnerability
- Missing authentication on sensitive endpoint
- Major performance regression (>3x slower)
- Race condition with data corruption potential
- Test coverage drops below minimum threshold

### 🟡 Medium

**Definition:** Should fix — non-critical issue that degrades quality but doesn't cause immediate harm.
**Merge impact:** WARNING — Advisory comment posted, but merge is allowed.
**Examples:**

- Missing error handling on non-critical path
- Code complexity exceeds limits
- Incomplete documentation for public API
- Minor security hardening missing (headers, CORS)
- Test coverage below target but above minimum

### 🔵 Low / Nit

**Definition:** Style preference, minor improvement opportunity.
**Merge impact:** ADVISORY — Noted in comment, no action required.
**Examples:**

- Naming convention deviation (not misleading)
- Could use more descriptive variable name
- Minor documentation formatting issue
- Opportunity for refactoring (not causing problems)

## Classification Rules

1. **When in doubt, classify DOWN** — prefer medium over high to avoid false-positive blocking
2. **Security findings start at high** — only downgrade if confirmed to be defense-in-depth only
3. **Context matters** — a bug in a rarely-used utility is medium; the same bug in auth is high
4. **Combination effect** — multiple medium findings in the same area may warrant a high
5. **False positive acknowledgment** — if a finding appears to be a false positive, classify as low with explanation

## Output Format

Each finding must include:

```json
{
  "severity": "blocker|high|medium|low",
  "category": "specific category for the agent type",
  "file": "relative/path/to/file",
  "line": 42,
  "title": "One-line description (max 80 chars)",
  "description": "Detailed explanation of the issue and why it matters",
  "suggestion": "Concrete fix recommendation"
}
```
