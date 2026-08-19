# Autonomous Delivery Stack — Architecture

## Overview

This stack implements a multi-agent quality gate system where specialized AI agents
run in CI (GitLab), evaluate merge request changes against organizational standards,
and **block merges** when critical criteria are not met.

## Architecture Diagram

```mermaid
flowchart TB
    subgraph Local["Local Development"]
        hooks[".kiro/hooks/<br/>Node.js quality gates<br/>macOS + Windows"]
        steering[".kiro/steering/<br/>universal invariants<br/>always loaded"]
        skills[".kiro/skills/<br/>review agents<br/>invoked on demand"]
    end

    push(["git push, open merge request"])

    subgraph Agents["quality-agents (parallel)"]
        coding["coding<br/>/code-review"]
        testing["testing<br/>/test-review"]
        security["security<br/>/security-review"]
        documentation["documentation<br/>/doc-review"]
    end

    gate["Stage: quality-decision<br/>aggregate findings, apply thresholds"]
    verdict{"blocker, or high<br/>over threshold?"}
    blocked["exit 1, pipeline fails<br/>merge blocked"]
    allowed["exit 0, pipeline passes<br/>merge allowed"]

    hooks --> push
    steering --> push
    skills --> push

    push --> coding
    push --> testing
    push --> security
    push --> documentation

    coding --> gate
    testing --> gate
    security --> gate
    documentation --> gate

    gate --> verdict
    verdict -->|yes| blocked
    verdict -->|no| allowed
    blocked -.->|developer fixes, pushes again| Local
```

Standards flow the other way too: the skill `references/` directories are the
source of truth for both the local hooks and the CI agents, so a finding raised
in CI should already have surfaced on the developer machine.

### AWS Data Layer

```mermaid
flowchart LR
    runner["GitLab CI runner"]
    agg["quality-gate-decision job"]

    subgraph AWS["AWS Data Layer"]
        role["IAM CIRunnerRole<br/>assumed via GitLab OIDC"]
        secrets["Secrets Manager<br/>kiro-api-key, gitlab-token<br/>jira-token, webhook-secret"]
        ssm["Parameter Store<br/>max-high-findings<br/>max-medium-findings<br/>agent-config"]
        s3[("S3 KnowledgeBucket<br/>knowledge bases,<br/>reports, versioned")]
        bus["EventBridge bus<br/>MergeRequestEventRule"]
        sns["SNS QualityGateAlertsTopic"]
    end

    runner -->|federated login| role
    role -->|read| secrets
    role -->|read| ssm
    role -->|read, write| s3
    agg -->|archive report| s3
    agg -->|alert on blocker| sns
    bus -->|MR events| sns
```

## Blocking Mechanism

| Severity | Pipeline Effect              | Merge Effect     | Jira              | Notification |
| -------- | ---------------------------- | ---------------- | ----------------- | ------------ |
| Blocker  | Job exits 1 → pipeline fails | Merge blocked    | Ticket (Blocker)  | SNS alert    |
| High     | Job exits 1 → pipeline fails | Merge blocked    | Ticket (Critical) | SNS alert    |
| Medium   | Job passes (warning)         | Advisory comment | No auto-ticket    | None         |
| Low      | Job passes                   | Advisory comment | No auto-ticket    | None         |

**GitLab setting required:** Settings → Merge Requests → "Pipelines must succeed" = enabled

## Agent Responsibilities

| Agent             | Skill              | What it checks                                                  | Blocking criteria           |
| ----------------- | ------------------ | --------------------------------------------------------------- | --------------------------- |
| **Coding**        | `/code-review`     | Architecture compliance, code smells, anti-patterns, complexity | Blocker/High findings       |
| **Testing**       | `/test-review`     | Coverage delta, missing edge cases, flaky patterns              | Coverage below threshold    |
| **Security**      | `/security-review` | OWASP Top 10, CVEs, secrets, SAST                               | Any security finding ≥ High |
| **Documentation** | `/doc-review`      | Docs match code, compliance with templates                      | Missing required docs       |

## Local Hook Layer

CI is the enforcement boundary, but the same standards are applied locally through
Kiro hooks so developers get feedback before pushing. Hooks are defined once in
`.kiro/hooks/quality-gates.json` and dispatch to scripts in `scripts/hooks/`.

| Hook                                 | Trigger        | Script                   | Effect                                  |
| ------------------------------------ | -------------- | ------------------------ | --------------------------------------- |
| Security scan on save                | `PostFileSave` | `security-scan.js`       | Exit 1 → findings surfaced as a warning |
| Block unsafe tool usage              | `PreToolUse`   | `validate-tool-use.js`   | Exit 2 → tool call blocked              |
| Validate commit message format       | `PreToolUse`   | `validate-commit-msg.js` | Exit 2 → `git commit` blocked           |
| Sync knowledge base on session start | `SessionStart` | `sync-knowledge-base.js` | Pulls optional S3 overrides             |
| Standards compliance check           | `Stop`         | (agent prompt)           | Agent self-checks before finishing      |

The `PostFileSave` hook receives the changed file through the `{{filePath}}`
template variable. The `PreToolUse` hooks read the event JSON from STDIN and
inspect `tool_name` and `tool_input`.

### Cross-Platform Execution Model

Kiro does not specify which shell executes a command action, and that shell
differs across platforms — `cmd.exe` or PowerShell on Windows, `sh` or `zsh` on
macOS and Linux. Rather than depend on an unspecified interpreter, every hook is
invoked as `node scripts/hooks/<name>.js`, a string all four shells parse
identically.

```mermaid
flowchart TB
    hook[".kiro/hooks/quality-gates.json<br/><code>command: node scripts/hooks/&lt;name&gt;.js</code>"]

    runtime["<b>Node.js 18+</b><br/>JSON.parse instead of jq<br/>RegExp instead of grep<br/>fs and path instead of mkdir"]

    mac["<b>macOS / Linux</b><br/>sh / zsh<br/>bash 3.2, BSD grep<br/>works unchanged"]
    win["<b>Windows</b><br/>cmd.exe / PowerShell<br/>no POSIX shell<br/>works unchanged"]

    hook --> runtime
    runtime --> mac
    runtime --> win
```

Design constraints this satisfies:

| Constraint          | How it is met                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------------ |
| No shell assumption | `node <script>` is valid in `cmd.exe`, PowerShell, `sh`, `zsh`                                   |
| No `jq`             | Event JSON parsed with `JSON.parse`                                                              |
| No GNU `grep`       | Pattern matching uses JavaScript `RegExp`; macOS ships BSD `grep`, which has no `-P`             |
| No executable bit   | Windows has no POSIX permission bits, and `node` does not need one                               |
| Path separators     | Paths normalised to `/` before matching, so `C:\repo\.env` and `/repo/.env` match the same rules |
| Line endings        | `.gitattributes` pins LF; scripts strip `\r` before counting lines                               |
| Console encoding    | Hook output is ASCII; the Python aggregator forces UTF-8 on stdout                               |

**Fail-open policy.** A missing AWS CLI, an unset environment variable, or
unparsable event JSON produces a warning and exit 0. Only an explicit policy
violation returns exit 2. A defect in the hook layer must never wedge the agent.

## Architecture: Skills vs. Steering

This stack uses a **thin steering + rich skills** architecture:

```text
STEERING (.kiro/steering/) — ~500 bytes, always loaded:
  • quality-gate-rules.md — universal invariants (advisory-only, output format, diff-only)

SKILLS (.kiro/skills/) — on-demand, one per quality gate:
  • code-review/     SKILL.md + references/coding-standards.md, anti-patterns.md, architecture-patterns.md
  • security-review/ SKILL.md + references/security-policy.md
  • test-review/     SKILL.md + references/testing-standards.md
  • doc-review/      SKILL.md + references/documentation-standards.md
```

**Why skills over steering?**

- Each CI job invokes only its specific skill → no wasted context
- Skills are self-contained, versionable, testable units
- Teams own their skill independently (security team owns security-review/)
- Deterministic invocation via `/skill-name` in CI

## Knowledge Base System

Organization standards are stored as **skill references** — each skill carries its own
standards in its `references/` directory. This is the primary mechanism.

For organizations that need centralized, dynamic standards (updated without redeploying
the repo), S3 sync is available as an optional override:

```text
.kiro/skills/
├── code-review/
│   ├── SKILL.md                      # Skill definition + workflow
│   └── references/                   # Bundled standards (source of truth)
│       ├── coding-standards.md
│       ├── anti-patterns.md
│       ├── architecture-patterns.md
│       └── severity-rubric.md
├── security-review/
│   ├── SKILL.md
│   └── references/
│       ├── security-policy.md
│       └── severity-rubric.md
├── test-review/
│   ├── SKILL.md
│   └── references/
│       ├── testing-standards.md
│       └── severity-rubric.md
└── doc-review/
    ├── SKILL.md
    └── references/
        ├── documentation-standards.md
        └── severity-rubric.md

Optional S3 override (for dynamic org-wide standards):
s3://delivery-stack-knowledge-{ACCOUNT_ID}/
├── shared/                    # Overrides merged into all skills
├── coding/                    # Overrides for code-review skill
├── security/                  # Overrides for security-review skill
├── testing/                   # Overrides for test-review skill
└── documentation/             # Overrides for doc-review skill
```

## How It Works End-to-End

### Locally, while the developer works

1. Session starts → `sync-knowledge-base.js` pulls any S3 standard overrides
   (skipped cleanly when `KNOWLEDGE_S3_BUCKET` is unset)
2. Agent proposes a tool call → `validate-tool-use.js` blocks destructive
   commands and writes to credential files
3. Agent runs `git commit` → `validate-commit-msg.js` blocks non-conventional
   commit messages
4. Agent saves a source file → `security-scan.js` warns on secrets, injection,
   dynamic execution, and unsafe deserialization
5. Agent finishes its turn → the `Stop` hook asks it to self-check against
   `.kiro/steering/`

### In CI, once the MR is opened

1. Developer pushes code to GitLab MR
2. GitLab CI triggers the `quality-agents` stage
3. Each agent job:
   a. Installs Kiro CLI
   b. Invokes its specific skill: `git diff | kiro-cli --no-interactive "/skill-name"`
   c. The skill loads its own `references/` standards (no S3 sync needed)
   d. Skill outputs a structured JSON findings report
   e. CI script parses verdict — exits 1 if blockers found, 0 otherwise
4. Aggregator job collects all findings:
   a. Posts formatted summary as MR comment
   b. Creates Jira tickets for blocking findings
   c. Uploads full report to S3 for audit
   d. Exits 1 if any agent had blockers → pipeline fails → merge blocked
5. Developer fixes findings, pushes again → cycle repeats

The local hooks and the CI agents read the same standards, so a finding raised in
CI should already have surfaced on the developer's machine. The local layer is
advisory and fast; CI is authoritative and blocking.

## Platform Support

| Component                            | macOS | Windows | Linux | Notes                          |
| ------------------------------------ | :---: | :-----: | :---: | ------------------------------ |
| `.kiro/hooks/` + `scripts/hooks/`    | Yes   | Yes     | Yes   | Requires Node.js 18+ on `PATH` |
| `.kiro/skills/` + `.kiro/steering/`  | Yes   | Yes     | Yes   | Markdown only, no execution    |
| `infra/` (Terraform)                 | Yes   | Yes     | Yes   | Terraform 1.5+ and AWS credentials |
| `scripts/quality-gate-aggregator.py` | Yes   | Yes     | Yes   | Python 3.9+ and `requests`     |
| `.gitlab-ci.yml`                     | —     | —       | Yes   | Assumes a Linux runner         |
