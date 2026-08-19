#!/usr/bin/env python3
"""
Quality Gate Aggregator

Collects findings from all agent reports, applies severity thresholds,
posts MR comment to GitLab, creates Jira tickets for blocking findings,
and uploads full report to S3.

Environment variables:
  CI_API_V4_URL           — GitLab API base URL
  CI_PROJECT_ID           — GitLab project ID
  CI_MERGE_REQUEST_IID    — MR internal ID
  CI_PIPELINE_ID          — Pipeline ID for audit trail
  GITLAB_QUALITY_TOKEN    — GitLab API token (MR comment permissions)
  JIRA_URL                — Jira instance URL
  JIRA_API_TOKEN          — Jira API token
  JIRA_PROJECT_KEY        — Jira project key for ticket creation
  KNOWLEDGE_S3_BUCKET     — S3 bucket for report archival
  AWS_DEFAULT_REGION      — AWS region
  MAX_HIGH_FINDINGS       — Max allowed high findings (default: 0)
  MAX_MEDIUM_FINDINGS     — Max allowed medium findings (default: 10)
  FINDINGS_DIR            — Directory containing agent reports
"""

import json
import os
import sys
from pathlib import Path

import requests

# ─── Console encoding ───────────────────────────────────────────
# On Windows the default console encoding is a legacy code page (cp1252), and
# printing the status emoji below raises UnicodeEncodeError. Force UTF-8 and
# degrade unmappable characters instead of crashing the pipeline.
for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        _stream.reconfigure(encoding="utf-8", errors="replace")

# ─── Configuration ──────────────────────────────────────────────

GITLAB_API = os.environ.get("CI_API_V4_URL", "")
PROJECT_ID = os.environ.get("CI_PROJECT_ID", "")
MR_IID = os.environ.get("CI_MERGE_REQUEST_IID", "")
PIPELINE_ID = os.environ.get("CI_PIPELINE_ID", "")
GITLAB_TOKEN = os.environ.get("GITLAB_QUALITY_TOKEN", "")
JIRA_URL = os.environ.get("JIRA_URL", "")
JIRA_TOKEN = os.environ.get("JIRA_API_TOKEN", "")
JIRA_PROJECT_KEY = os.environ.get("JIRA_PROJECT_KEY", "")
S3_BUCKET = os.environ.get("KNOWLEDGE_S3_BUCKET", "")
FINDINGS_DIR = os.environ.get("FINDINGS_DIR", "quality-reports")
MAX_HIGH = int(os.environ.get("MAX_HIGH_FINDINGS", "0"))
MAX_MEDIUM = int(os.environ.get("MAX_MEDIUM_FINDINGS", "10"))

AGENTS = ["coding", "testing", "security", "documentation"]

SEVERITY_TO_JIRA_PRIORITY = {
    "blocker": "Blocker",
    "high": "Critical",
    "medium": "Major",
    "low": "Minor",
}


# ─── Report Loading ─────────────────────────────────────────────

def load_agent_reports() -> dict:
    """Load all agent findings from JSON files."""
    reports = {}
    for agent in AGENTS:
        path = Path(FINDINGS_DIR) / f"{agent}-findings.json"
        if path.exists():
            try:
                # Explicit UTF-8: open() defaults to the locale encoding, which
                # is cp1252 on Windows and misreads UTF-8 agent reports.
                with open(path, encoding="utf-8") as f:
                    reports[agent] = json.load(f)
            except (json.JSONDecodeError, OSError) as e:
                print(f"⚠️  Failed to parse {agent} report: {e}")
                reports[agent] = {
                    "findings": [
                        {
                            "severity": "high",
                            "category": "agent-error",
                            "file": "N/A",
                            "line": 0,
                            "title": f"{agent} agent report was unparseable",
                            "description": str(e),
                            "suggestion": "Check agent logs for errors",
                        }
                    ],
                    "summary": {"blockers": 0, "high": 1, "medium": 0, "low": 0},
                    "verdict": "error",
                }
        else:
            print(f"⚠️  No report found for {agent} agent")
            reports[agent] = {
                "findings": [],
                "summary": {"blockers": 0, "high": 0, "medium": 0, "low": 0},
                "verdict": "skipped",
            }
    return reports


# ─── Decision Logic ─────────────────────────────────────────────

def compute_verdict(reports: dict) -> dict:
    """Apply threshold rules and compute overall verdict."""
    all_findings = []
    for agent, report in reports.items():
        for finding in report.get("findings", []):
            finding["agent"] = agent
            all_findings.append(finding)

    blockers = [f for f in all_findings if f.get("severity") == "blocker"]
    high = [f for f in all_findings if f.get("severity") == "high"]
    medium = [f for f in all_findings if f.get("severity") == "medium"]
    low = [f for f in all_findings if f.get("severity") == "low"]

    if blockers:
        verdict = "BLOCK"
    elif len(high) > MAX_HIGH:
        verdict = "BLOCK"
    elif len(medium) > MAX_MEDIUM:
        verdict = "WARN"
    else:
        verdict = "PASS"

    return {
        "verdict": verdict,
        "summary": (
            f"{len(blockers)} blocker(s), {len(high)} high, "
            f"{len(medium)} medium, {len(low)} low"
        ),
        "blockers": blockers,
        "high": high,
        "medium": medium,
        "low": low,
        "all_findings": all_findings,
        "total": len(all_findings),
    }


# ─── GitLab Integration ─────────────────────────────────────────

def post_mr_comment(decision: dict) -> None:
    """Post formatted findings summary as MR comment."""
    if not all([GITLAB_API, PROJECT_ID, MR_IID, GITLAB_TOKEN]):
        print("⚠️  GitLab API vars not set — skipping MR comment")
        return

    comment = build_mr_comment(decision)
    url = f"{GITLAB_API}/projects/{PROJECT_ID}/merge_requests/{MR_IID}/notes"
    headers = {"PRIVATE-TOKEN": GITLAB_TOKEN}

    resp = requests.post(url, headers=headers, json={"body": comment})
    if resp.status_code in (200, 201):
        print(f"✅ Posted MR comment (note ID: {resp.json().get('id')})")
    else:
        print(f"⚠️  Failed to post MR comment: {resp.status_code} {resp.text[:200]}")


def build_mr_comment(decision: dict) -> str:
    """Build formatted markdown comment for MR."""
    verdict = decision["verdict"]
    emoji = {"PASS": "✅", "WARN": "⚠️", "BLOCK": "🚫"}
    lines = [
        f"## {emoji.get(verdict, '❓')} AI Quality Gate: **{verdict}**",
        "",
        f"**Summary:** {decision['summary']}",
        "",
    ]

    # Blocking findings
    if decision["blockers"] or decision["high"]:
        lines.append("### 🔴 Blocking Findings")
        lines.append("")
        lines.append("| Agent | Severity | File | Finding |")
        lines.append("|-------|----------|------|---------|")
        for f in (decision["blockers"] + decision["high"])[:15]:
            agent = f.get("agent", "unknown")
            sev = f.get("severity", "?")
            file_ref = f"{f.get('file', '?')}:{f.get('line', '?')}"
            title = f.get("title", "No title")[:60]
            lines.append(f"| {agent} | {sev} | `{file_ref}` | {title} |")
        if len(decision["blockers"]) + len(decision["high"]) > 15:
            lines.append(
                f"| | | | _...and {len(decision['blockers']) + len(decision['high']) - 15} more_ |"
            )
        lines.append("")

    # Advisory findings
    if decision["medium"]:
        lines.append(
            f"<details><summary>🟡 {len(decision['medium'])} Medium findings (advisory)</summary>\n"
        )
        for f in decision["medium"][:10]:
            lines.append(
                f"- **[{f.get('agent')}]** {f.get('title')} (`{f.get('file')}:{f.get('line')}`)"
            )
        lines.append("\n</details>\n")

    # Verdict
    lines.append("---")
    if verdict == "BLOCK":
        lines.append(
            "### 🚫 Merge blocked — fix all blocker/high findings before merge"
        )
    elif verdict == "WARN":
        lines.append("### ⚠️ Merge allowed with warnings — consider fixing medium findings")
    else:
        lines.append("### ✅ All quality gates passed")

    lines.append("")
    lines.append(
        "> 🤖 _Automated advisory review. This does not approve or reject the MR. "
        "A human decides._"
    )

    return "\n".join(lines)


# ─── Jira Integration ───────────────────────────────────────────

def create_jira_tickets(decision: dict) -> list:
    """Create Jira tickets for blocking findings."""
    if not all([JIRA_URL, JIRA_TOKEN, JIRA_PROJECT_KEY]):
        print("⚠️  Jira vars not set — skipping ticket creation")
        return []

    created_tickets = []
    blocking_findings = decision["blockers"] + decision["high"]

    headers = {
        "Authorization": f"Bearer {JIRA_TOKEN}",
        "Content-Type": "application/json",
    }

    for finding in blocking_findings[:10]:  # Cap at 10 tickets per run
        payload = {
            "fields": {
                "project": {"key": JIRA_PROJECT_KEY},
                "summary": f"[{finding.get('agent', 'unknown').upper()}] {finding.get('title', 'Quality gate finding')[:80]}",
                "description": (
                    f"*Severity:* {finding.get('severity')}\n"
                    f"*Agent:* {finding.get('agent')}\n"
                    f"*File:* {finding.get('file')}:{finding.get('line', 'N/A')}\n"
                    f"*Category:* {finding.get('category')}\n\n"
                    f"h3. Description\n{finding.get('description', 'No details')}\n\n"
                    f"h3. Suggested Fix\n{finding.get('suggestion', 'N/A')}\n\n"
                    f"_Auto-generated by AI Quality Gate — Pipeline #{PIPELINE_ID}, MR !{MR_IID}_"
                ),
                "issuetype": {"name": "Bug"},
                "priority": {
                    "name": SEVERITY_TO_JIRA_PRIORITY.get(
                        finding.get("severity", "medium"), "Major"
                    )
                },
                "labels": [
                    "quality-gate",
                    "ai-detected",
                    finding.get("agent", "unknown"),
                ],
            }
        }

        resp = requests.post(
            f"{JIRA_URL}/rest/api/2/issue",
            headers=headers,
            json=payload,
        )

        if resp.status_code == 201:
            ticket_key = resp.json().get("key")
            created_tickets.append(ticket_key)
            print(f"  📋 Created {ticket_key}: {finding.get('title', '')[:50]}")
        else:
            print(
                f"  ⚠️  Failed to create ticket: {resp.status_code} {resp.text[:100]}"
            )

    return created_tickets


# ─── S3 Archival ────────────────────────────────────────────────

def upload_to_s3(decision: dict, reports: dict) -> None:
    """Archive full report to S3 for audit trail."""
    if not S3_BUCKET:
        print("⚠️  S3 bucket not set — skipping archival")
        return

    try:
        import boto3

        s3 = boto3.client("s3")
        prefix = f"reports/{PROJECT_ID}/mr-{MR_IID}/pipeline-{PIPELINE_ID}"

        # Upload aggregated report
        s3.put_object(
            Bucket=S3_BUCKET,
            Key=f"{prefix}/aggregated-report.json",
            Body=json.dumps(
                {"decision": decision, "agent_reports": reports}, indent=2
            ),
            ContentType="application/json",
        )
        print(f"  📦 Report archived to s3://{S3_BUCKET}/{prefix}/")
    except Exception as e:
        print(f"  ⚠️  S3 upload failed: {e}")


# ─── Code Quality Report (GitLab native format) ─────────────────

def generate_gl_code_quality(decision: dict) -> None:
    """Generate GitLab-native Code Quality report format."""
    gl_findings = []
    for finding in decision["all_findings"]:
        severity_map = {
            "blocker": "blocker",
            "high": "critical",
            "medium": "major",
            "low": "minor",
        }
        gl_findings.append(
            {
                "description": f"[{finding.get('agent', '?')}] {finding.get('title', 'Finding')}",
                "check_name": f"ai-{finding.get('agent', 'unknown')}-{finding.get('category', 'general')}",
                "fingerprint": (
                    f"{finding.get('file', 'unknown')}:"
                    f"{finding.get('line', 0)}:"
                    f"{finding.get('title', '')[:50]}"
                ),
                "severity": severity_map.get(finding.get("severity", "medium"), "major"),
                "location": {
                    "path": finding.get("file", "unknown"),
                    "lines": {"begin": finding.get("line", 1)},
                },
            }
        )

    output_path = Path(FINDINGS_DIR) / "gl-code-quality-report.json"
    with open(output_path, "w", encoding="utf-8") as f:
        json.dump(gl_findings, f, indent=2)
    print(f"  📄 GitLab Code Quality report: {output_path}")


# ─── Main ───────────────────────────────────────────────────────

def main():
    print("=" * 60)
    print("  AI Quality Gate — Aggregating Agent Findings")
    print("=" * 60)
    print()

    # Load reports
    reports = load_agent_reports()
    print(f"📂 Loaded reports from {len(reports)} agents")
    print()

    # Compute verdict
    decision = compute_verdict(reports)
    print(f"📊 Verdict: {decision['verdict']}")
    print(f"   {decision['summary']}")
    print()

    # Save summary
    summary_path = Path(FINDINGS_DIR) / "quality-gate-summary.json"
    with open(summary_path, "w", encoding="utf-8") as f:
        json.dump(decision, f, indent=2, default=str)

    # Generate GitLab Code Quality report
    generate_gl_code_quality(decision)

    # Post MR comment
    print("💬 Posting MR comment...")
    post_mr_comment(decision)

    # Create Jira tickets for blocking findings
    if decision["verdict"] == "BLOCK":
        print("📋 Creating Jira tickets for blocking findings...")
        tickets = create_jira_tickets(decision)
        if tickets:
            print(f"   Created {len(tickets)} ticket(s): {', '.join(tickets)}")

    # Archive to S3
    print("📦 Archiving report to S3...")
    upload_to_s3(decision, reports)

    print()
    print("=" * 60)

    # Exit with appropriate code
    if decision["verdict"] == "BLOCK":
        print(f"🚫 QUALITY GATE FAILED — {decision['summary']}")
        print("   Fix all blocker/high findings before this MR can be merged.")
        sys.exit(1)
    elif decision["verdict"] == "WARN":
        print(f"⚠️  QUALITY GATE PASSED WITH WARNINGS — {decision['summary']}")
        sys.exit(0)
    else:
        print(f"✅ QUALITY GATE PASSED — {decision['summary']}")
        sys.exit(0)


if __name__ == "__main__":
    main()
