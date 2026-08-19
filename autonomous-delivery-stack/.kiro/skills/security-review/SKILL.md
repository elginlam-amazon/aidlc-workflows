---
name: security-review
description: AI security review agent for autonomous delivery stack. Analyzes diffs for OWASP Top 10, secrets exposure, dependency CVEs, and security policy violations. ANY high/blocker finding blocks merge.
---

# Security Review Agent

Specialized security review skill that combines deterministic scanner results (SARIF)
with AI-powered vulnerability analysis. Produces structured JSON findings.

## Invocation

### CI Headless Mode (Primary)

```bash
git diff origin/main...HEAD | kiro-cli chat --no-interactive \
  --trust-tools=read,grep,glob,code,shell \
  "/security-review"
```

### Interactive Mode

```
/security-review              # Review staged changes
/security-review --sarif dir/ # Include SARIF scanner results
/security-review path/to/file # Review specific file
```

## Workflow

1. **Receive** diff context (piped via stdin or from git)
2. **Load** security policy from `references/` directory
3. **Scan** for SARIF files in workspace (from deterministic scanners)
4. **Analyze** diff against OWASP Top 10 checklist
5. **Cross-reference** AI findings with scanner results
6. **Classify** findings — security findings default to HIGH minimum
7. **Output** structured JSON findings report

## Analysis Dimensions

| Check | Category | Default Severity |
|-------|----------|-----------------|
| SQL/Command/Template injection | injection | Blocker |
| XSS (reflected, stored, DOM) | xss | High |
| Hardcoded secrets/credentials | secrets | Blocker |
| Broken authentication | auth | Blocker |
| IDOR / authorization bypass | auth | High |
| Insecure deserialization | deserialization | High |
| SSRF | ssrf | High |
| Insecure crypto (MD5, SHA1, DES) | crypto | High |
| Missing input validation | input-validation | Medium |
| Security misconfiguration | config | Medium |
| Dependency CVE (Critical) | dependency | Blocker |
| Dependency CVE (High) | dependency | High |

## Output Format

**MANDATORY**: Output ONLY valid JSON. No markdown, no commentary, no preamble.

```json
{
  "agent": "security-review",
  "timestamp": "ISO-8601",
  "files_reviewed": 5,
  "scanner_results_incorporated": ["semgrep.sarif", "gitleaks.sarif"],
  "findings": [
    {
      "severity": "blocker|high|medium|low",
      "category": "injection|xss|auth|secrets|crypto|input-validation|dependency|config|ssrf|deserialization",
      "file": "relative/path/to/file",
      "line": 42,
      "title": "Short description (max 80 chars)",
      "description": "Detailed explanation with attack scenario",
      "suggestion": "Concrete fix recommendation",
      "cwe": "CWE-XXX",
      "owasp": "A01-A10 (if applicable)"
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

- `fail` if ANY `blocker` or `high` findings exist
- Security agent is the strictest — zero tolerance for high+ findings

## Severity Rules (Security-Specific)

**Security findings are NEVER classified below medium.**

- Confirmed exploitable vulnerability → **Blocker**
- Likely vulnerability requiring specific conditions → **High**
- Defense-in-depth issue (not directly exploitable) → **Medium**
- Best practice deviation → **Low** (only for minor hardening suggestions)

## SARIF Integration

If deterministic scanners have been run, their SARIF output will be in the workspace.
The agent should:

1. Read any `*.sarif` files found in the findings/reports directory
2. Cross-reference scanner findings with AI analysis
3. Confirm or dismiss scanner findings based on context
4. Add AI-only findings that scanners missed
5. Note which findings came from scanners vs. AI analysis

## Standards Reference

See [references/](references/) for security policies:

- [security-policy.md](references/security-policy.md) — OWASP Top 10 detailed checks, secrets detection, dependency policy

## Autonomous Operation

This agent runs autonomously — no clarifying questions. For security:

1. **Always classify UP** when unsure — prefer high over medium for security
2. Never dismiss a potential vulnerability without clear justification
3. Include CWE references where applicable
4. Describe the attack scenario in the description
5. Never flag unchanged code — only review the diff
