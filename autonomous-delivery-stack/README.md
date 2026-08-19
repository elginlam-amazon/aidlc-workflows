# Autonomous Delivery Stack

Multi-agent quality gate system that uses Kiro CLI headless agents in GitLab CI
to automatically review merge requests and **block merges** when critical criteria
are not met.

## What It Does

When a developer opens a merge request, four AI agents run in parallel:

| Agent             | Reviews                                         | Blocks on                |
| ----------------- | ----------------------------------------------- | ------------------------ |
| **Coding**        | Architecture, complexity, anti-patterns, naming | Blocker/High findings    |
| **Testing**       | Coverage delta, missing tests, flaky patterns   | Coverage below threshold |
| **Security**      | OWASP Top 10, secrets, CVEs, SAST               | Any security ≥ High      |
| **Documentation** | Docs match code, templates, CHANGELOG           | Missing required docs    |

Each agent uses organizational standards stored in S3 (knowledge bases) as its
review criteria. Results are posted as MR comments, and blocking findings
automatically create Jira tickets.

## Quick Start

### 1. Deploy AWS Infrastructure (CDK TypeScript)

```bash
cd autonomous-delivery-stack/infra
npm install
npx cdk deploy \
  --context environment=production \
  --context notificationEmail=your-team@company.com \
  --context gitlabProjectPath=your-group/your-project
```

### 2. Store Secrets

```bash
# Store your Kiro API key
aws secretsmanager put-secret-value \
  --secret-id delivery-stack/production/kiro-api-key \
  --secret-string "your-kiro-api-key-here"

# Store GitLab token (needs api scope for MR comments)
aws secretsmanager put-secret-value \
  --secret-id delivery-stack/production/gitlab-token \
  --secret-string "your-gitlab-token"

# Store Jira token
aws secretsmanager put-secret-value \
  --secret-id delivery-stack/production/jira-token \
  --secret-string "your-jira-api-token"
```

### 3. Upload Knowledge Bases to S3

```bash
cd autonomous-delivery-stack

# Get your bucket name from CDK outputs
BUCKET=$(aws cloudformation describe-stacks \
  --stack-name DeliveryStack-production \
  --query 'Stacks[0].Outputs[?OutputKey==`KnowledgeBucketName`].OutputValue' \
  --output text)

# Upload knowledge bases
aws s3 sync ./knowledge-bases/ s3://${BUCKET}/ --delete
```

### 4. Configure GitLab CI Variables

In your GitLab project, go to **Settings → CI/CD → Variables** and add:

| Variable                | Type     | Protected | Masked |
| ----------------------- | -------- | --------- | ------ |
| `KIRO_API_KEY`          | Variable | Yes       | Yes    |
| `GITLAB_QUALITY_TOKEN`  | Variable | Yes       | Yes    |
| `JIRA_API_TOKEN`        | Variable | Yes       | Yes    |
| `JIRA_URL`              | Variable | Yes       | No     |
| `JIRA_PROJECT_KEY`      | Variable | No        | No     |
| `KNOWLEDGE_S3_BUCKET`   | Variable | No        | No     |
| `AWS_ACCESS_KEY_ID`     | Variable | Yes       | Yes    |
| `AWS_SECRET_ACCESS_KEY` | Variable | Yes       | Yes    |
| `AWS_DEFAULT_REGION`    | Variable | No        | No     |

> **Recommended:** Use [GitLab OIDC with AWS](https://docs.gitlab.com/ee/ci/cloud_services/aws/)
> instead of static credentials. The CloudFormation template includes an OIDC trust policy.

### 5. Enable Merge Blocking

In GitLab: **Settings → Merge Requests → Merge checks:**

- ✅ "Pipelines must succeed"

### 6. Copy CI Configuration

Copy `.gitlab-ci.yml` to your project root and adjust:

- Replace `make build` / `make test` with your actual build commands
- Adjust `MAX_HIGH_FINDINGS` / `MAX_MEDIUM_FINDINGS` thresholds

### 7. Copy Kiro Hooks (for local development)

Copy both `.kiro/hooks/` and `scripts/hooks/` into your project, preserving the
relative layout — hook commands run from the project root and reference
`scripts/hooks/` from there.

macOS / Linux:

```bash
cp -R .kiro/hooks /path/to/your/project/.kiro/
cp -R scripts/hooks /path/to/your/project/scripts/
```

Windows PowerShell:

```powershell
Copy-Item -Recurse .kiro\hooks C:\path\to\your\project\.kiro\
Copy-Item -Recurse scripts\hooks C:\path\to\your\project\scripts\
```

No `chmod` step is needed. The hooks are Node.js scripts invoked as
`node scripts/hooks/<name>.js`, so they need neither an executable bit nor a
POSIX shell.

### 8. Verify the Hooks

From your project root, confirm Node can run the scripts and that the policy
gate returns the expected exit codes. These commands work on macOS, Linux, and
Windows because Node reads the event JSON from STDIN.

Expect `2` (blocked) for a destructive command:

```bash
echo '{"tool_name":"execute_bash","tool_input":{"command":"git push --force"}}' | node scripts/hooks/validate-tool-use.js
echo "exit=$?"
```

Expect `0` (allowed) for a safe one:

```bash
echo '{"tool_name":"execute_bash","tool_input":{"command":"npm test"}}' | node scripts/hooks/validate-tool-use.js
echo "exit=$?"
```

On Windows PowerShell, use `$LASTEXITCODE` and single quotes:

```powershell
'{"tool_name":"execute_bash","tool_input":{"command":"git push --force"}}' | node scripts\hooks\validate-tool-use.js
$LASTEXITCODE   # 2
```

If a hook never fires, check the Kiro output panel for the hook name. The most
common causes are Node missing from `PATH` and the scripts not being copied to
`scripts/hooks/` relative to the project root.

## Directory Structure

```text
autonomous-delivery-stack/
├── .gitlab-ci.yml                    # CI pipeline with agent jobs
├── .kiro/
│   ├── hooks/
│   │   └── quality-gates.json        # Local gates; runs on macOS and Windows
│   ├── steering/
│   │   └── quality-gate-rules.md     # Thin steering (universal invariants only)
│   └── skills/                       # Self-contained review agents
│       ├── code-review/
│       │   ├── SKILL.md              # Skill definition + workflow
│       │   └── references/           # Standards this agent enforces
│       ├── security-review/
│       │   ├── SKILL.md
│       │   └── references/
│       ├── test-review/
│       │   ├── SKILL.md
│       │   └── references/
│       └── doc-review/
│           ├── SKILL.md
│           └── references/
├── .gitattributes                    # Forces LF endings on all checkouts
├── scripts/
│   ├── quality-gate-aggregator.py    # Aggregates findings, posts to GitLab/Jira
│   └── hooks/                        # Node.js — runs as-is on macOS and Windows
│       ├── sync-knowledge-base.js    # Optional: downloads S3 overrides
│       ├── validate-tool-use.js      # Blocks unsafe agent operations
│       ├── validate-commit-msg.js    # Enforces conventional commits
│       └── security-scan.js          # Lightweight post-save security scan
├── knowledge-bases/                  # S3 upload source (optional overrides)
│   ├── manifest.json                 # Version manifest + agent-to-file mapping
│   ├── shared/
│   ├── coding/
│   ├── testing/
│   ├── security/
│   └── documentation/
├── infra/
│   ├── lib/
│   │   ├── app.ts                    # CDK app entry point
│   │   └── delivery-stack.ts         # Main CDK stack (S3, Secrets, SNS, IAM)
│   ├── cdk.json                      # CDK configuration
│   ├── package.json                  # CDK dependencies
│   └── tsconfig.json                 # TypeScript configuration
├── ARCHITECTURE.md                   # Architecture diagram and design
└── README.md                         # This file
```

## How Blocking Works

```mermaid
flowchart TB
    mr(["MR pipeline starts"])

    subgraph parallel["quality-agents (parallel)"]
        coding["coding-agent<br/>/code-review"]
        testing["testing-agent<br/>/test-review"]
        security["security-agent<br/>/security-review"]
        docs["documentation-agent<br/>/doc-review"]
    end

    mr --> parallel

    coding --> findings["findings.json per agent<br/>each job exits 1 if it found blockers"]
    testing --> findings
    security --> findings
    docs --> findings

    findings --> gate["quality-gate-decision<br/>aggregate, post MR comment,<br/>create Jira tickets, archive to S3"]

    gate --> verdict{"blockers or high<br/>over threshold?"}
    verdict -->|yes| block["exit 1 — BLOCK<br/>pipeline fails<br/>merge blocked"]
    verdict -->|no| ok["exit 0 — PASS<br/>merge allowed"]
```

## Skills Architecture (Why Not Steering?)

Each agent is a **Kiro skill** rather than a steering file:

| Approach       | Context Cost                                   | When Loaded                       | Determinism                            |
| -------------- | ---------------------------------------------- | --------------------------------- | -------------------------------------- |
| Steering files | Always loaded (all agents pay for all content) | Every session turn                | Relies on agent reading the right file |
| **Skills**     | Zero until invoked                             | Only when `/skill-name` is called | Explicit invocation = predictable      |

In CI, each job invokes exactly one skill:

```bash
git diff | kiro-cli chat --no-interactive "/security-review"
```

The skill's `SKILL.md` defines the workflow and references its own `references/` standards.
No wasted context from unrelated standards.

## Kiro Hooks (Local Development)

The hooks in `.kiro/hooks/quality-gates.json` provide local quality gates:

| Hook                                 | Trigger        | Purpose                                | Blocks?      |
| ------------------------------------ | -------------- | -------------------------------------- | ------------ |
| Security scan on save                | `PostFileSave` | Fast pattern-based security check      | No — warns   |
| Block unsafe tool usage              | `PreToolUse`   | Prevents destructive operations        | Yes (exit 2) |
| Standards compliance check           | `Stop`         | End-of-session compliance verification | No           |
| Sync knowledge base on session start | `SessionStart` | Downloads latest org standards from S3 | No           |
| Validate commit message format       | `PreToolUse`   | Enforces conventional commits format   | Yes (exit 2) |

### Cross-platform design

The hooks run unmodified on macOS, Linux, and Windows. Kiro does not document
which shell it uses to execute a command action, and that shell differs by
platform, so the hooks avoid depending on one:

- **Node.js, not shell scripts.** `node scripts/hooks/<name>.js` is a valid
  command in `cmd.exe`, PowerShell, `sh`, and `zsh` alike. Node is already
  required by `infra/` (CDK), so this adds no new dependency.
- **No `jq` and no `grep`.** Hook event JSON is parsed with `JSON.parse`, and
  pattern matching uses JavaScript regular expressions. The previous Bash
  version required `jq` (not installed by default on any platform) and
  `grep -oP`, a GNU extension that the BSD `grep` shipped with macOS does not
  support.
- **Path handling.** Paths are normalised to forward slashes before matching, so
  the sensitive-path rules catch `C:\repo\.env` and `/repo/.env` equally. Hook
  matchers anchor on file extensions rather than directory separators.
- **Line endings.** `.gitattributes` forces LF, and the scripts strip `\r`
  before counting lines so findings report the same line numbers on a CRLF
  checkout.
- **Fail open.** Missing AWS CLI, unset environment variables, or unparsable
  event JSON produce a warning and exit 0. A broken hook never wedges the agent.

Local prerequisite: **Node.js 18 or later** on `PATH`.

### Hook exit codes

| Exit  | Meaning                                                                                                                        |
| ----- | ------------------------------------------------------------------------------------------------------------------------------ |
| `0`   | Allow. STDOUT is added to agent context for `SessionStart` and `UserPromptSubmit`.                                             |
| `2`   | Block the triggering event. STDERR is returned to the agent. Honoured for `PreToolUse`, `UserPromptSubmit`, and `PreTaskExec`. |
| other | Error, not a block. STDERR is surfaced as a warning and execution proceeds.                                                    |

`security-scan.js` exits `1` when it finds something, because `PostFileSave`
cannot block and exit `0` would discard the findings.

## Knowledge Base Management

### Primary: Skill References (Git-Versioned)

Each skill carries its own standards in its `references/` directory. This is the
**source of truth** — versioned in Git, reviewed in MRs, always available.

To update standards:

1. Edit files in `.kiro/skills/<skill-name>/references/`
2. Submit as a normal MR (the skills themselves get reviewed!)
3. Standards take effect on next CI run

### Optional: S3 Overrides (Dynamic, Centralized)

For organizations needing to push standard updates without redeploying repos:

```bash
# Override a skill's references from S3 (add to before_script if needed)
aws s3 sync "s3://${KNOWLEDGE_S3_BUCKET}/security/" .kiro/skills/security-review/references/ --quiet
```

This allows a central security team to update policies across all repos without PRs.

### Adding New Standards to a Skill

1. Create the markdown file in `.kiro/skills/<skill-name>/references/`
2. Reference it in the skill's `SKILL.md` workflow section
3. Commit and push — standards are immediately available

## Customization

### Adjusting Severity Thresholds

In `.gitlab-ci.yml`, change:

```yaml
variables:
  MAX_HIGH_FINDINGS: "0"     # Any high finding blocks (strict)
  MAX_MEDIUM_FINDINGS: "10"  # Up to 10 medium findings allowed
```

### Adding a New Agent

1. Add a new job in `.gitlab-ci.yml` extending `.agent-base`
2. Create a knowledge base directory in `knowledge-bases/<agent-name>/`
3. Update `manifest.json` with the new agent entry
4. Add the new job as a dependency of `quality-gate-decision`
5. Update `scripts/quality-gate-aggregator.py` AGENTS list

### Disabling an Agent

Set the job to `allow_failure: true` in `.gitlab-ci.yml` — findings will be
advisory only and won't block merges.

## Requirements

- **Kiro CLI** with Pro subscription (for API key / headless mode)
- **Node.js 18+** — runs the CDK deploy and the local hook scripts
- **Python 3.9+** with `requests` — runs `quality-gate-aggregator.py` in CI
- **GitLab** (any tier with "Pipelines must succeed" setting)
- **AWS Account** with permissions for S3, Secrets Manager, SSM, SNS, IAM
- **AWS CLI v2** (optional — only for the S3 knowledge base sync)
- **Jira** (optional — for automatic ticket creation)

Local development is supported on macOS, Linux, and Windows. The CI jobs in
`.gitlab-ci.yml` assume a Linux runner.

## Cost Estimate

| Component                        | Monthly Cost         |
| -------------------------------- | -------------------- |
| Kiro CLI API key (Pro+)          | ~$39/key             |
| S3 storage (knowledge + reports) | < $1                 |
| Secrets Manager (4 secrets)      | ~$2                  |
| SNS notifications                | < $1                 |
| SSM Parameter Store              | Free tier            |
| **Total AWS infrastructure**     | **~$3-5/month**      |
| **Kiro CLI usage**               | **Per-seat pricing** |

CI compute costs depend on your GitLab runner configuration and MR volume.
