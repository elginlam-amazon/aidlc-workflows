#!/usr/bin/env node
/**
 * security-scan.js
 *
 * Lightweight, pattern-based security scan run on file save.
 * Wired to the PostFileSave hook in .kiro/hooks/quality-gates.json.
 *
 * Cross-platform: pure Node.js, no shell, no external binaries.
 *
 * Input, in order of preference:
 *   1. argv[2]  — an explicit path, for manual runs: `node security-scan.js foo.py`
 *   2. stdin    — the hook event JSON, which is how Kiro invokes this script
 *
 * Exit codes:
 *   0 — no findings
 *   1 — findings present; STDERR is surfaced to the user and the agent
 *       (PostFileSave cannot block, so 1 means "warn", not "stop")
 */

'use strict';

const fs = require('fs');
const path = require('path');

// Never read more than this from a single file. Guards against a stray
// save on a large generated artifact stalling the hook.
const MAX_BYTES = 2 * 1024 * 1024;

const STDIN_TIMEOUT_MS = 1500;

// Field names the hook event might use for the changed file. The payload shape
// for file triggers is not published, so accept the plausible spellings.
const FILE_PATH_KEYS = [
  'file_path',
  'filePath',
  'path',
  'file',
  'target_file',
  'targetFile',
];

const CHECKS = [
  {
    category: 'secrets',
    label: 'Potential hardcoded secret',
    // key: "value" / key = 'value' with a plausible-length literal
    pattern:
      /\b(password|passwd|secret|api[_-]?key|auth[_-]?token|access[_-]?token|token|private[_-]?key)\b\s*[:=]\s*(["'])([^"']{8,})\2/i,
    // Skip obvious non-secrets: env lookups, placeholders, interpolation.
    ignore: /^(\$|\{|<|process\.env|os\.environ|your[-_]|xxx|todo|changeme|example|placeholder|\*+$)/i,
    ignoreGroup: 3,
  },
  {
    category: 'injection',
    label: 'Possible SQL injection (string built from concatenation)',
    pattern: /\b(execute|executemany|query|cursor)\s*\([^)]*\+[^)]*\)/i,
  },
  {
    category: 'injection',
    label: 'Possible SQL injection (interpolated f-string query)',
    pattern: /\bf(["'])[^"']*\b(select|insert|update|delete|drop)\b[^"']*\{/i,
  },
  {
    category: 'dangerous-exec',
    label: 'Dynamic code or command execution',
    pattern:
      /\b(eval|exec|os\.system|os\.popen|subprocess\.(?:call|run|Popen)|child_process\.exec)\s*\(/,
  },
  {
    category: 'deserialization',
    label: 'Insecure deserialization',
    // yaml.load without an explicit Loader= is the unsafe form.
    pattern: /\b(pickle\.loads?|marshal\.loads|yaml\.load\s*\((?![^)]*Loader\s*=))/,
  },
];

// Recognised suppression comments, checked per line across languages.
const SUPPRESSION = /(?:#|\/\/|\/\*|--)\s*(nosec|nosemgrep|noqa)\b/i;

function readStdin() {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) {
      resolve('');
      return;
    }

    let buffered = '';
    let settled = false;

    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(buffered);
    };

    const timer = setTimeout(finish, STDIN_TIMEOUT_MS);

    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      buffered += chunk;
    });
    process.stdin.on('end', finish);
    process.stdin.on('error', finish);
  });
}

/**
 * An unexpanded template variable (`{{filePath}}`) means the host did not
 * substitute it, so the argument is not a usable path.
 */
function isUnexpandedTemplate(value) {
  return /\{\{.*\}\}/.test(value);
}

function filePathFromEvent(raw) {
  if (!raw.trim()) return '';

  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    return '';
  }
  if (!event || typeof event !== 'object') return '';

  for (const key of FILE_PATH_KEYS) {
    const value = event[key];
    if (typeof value === 'string' && value.trim()) return value;
  }

  // Some payloads nest the path under tool_input.
  const nested = event.tool_input;
  if (nested && typeof nested === 'object') {
    for (const key of FILE_PATH_KEYS) {
      const value = nested[key];
      if (typeof value === 'string' && value.trim()) return value;
    }
  }

  return '';
}

function looksBinary(buffer) {
  // A NUL byte in the first few KB is a reliable enough binary signal.
  return buffer.subarray(0, 8000).includes(0);
}

function readSource(absolutePath) {
  const handle = fs.openSync(absolutePath, 'r');
  try {
    const { size } = fs.fstatSync(handle);
    const length = Math.min(size, MAX_BYTES);
    const buffer = Buffer.alloc(length);
    fs.readSync(handle, buffer, 0, length, 0);
    if (looksBinary(buffer)) return null;
    return buffer.toString('utf8');
  } finally {
    fs.closeSync(handle);
  }
}

function scan(source, displayPath) {
  const findings = [];
  // Split on \n after stripping \r so CRLF files report the same line numbers
  // as LF files.
  const lines = source.replace(/\r\n?/g, '\n').split('\n');

  lines.forEach((line, index) => {
    if (SUPPRESSION.test(line)) return;

    for (const check of CHECKS) {
      const match = check.pattern.exec(line);
      if (!match) continue;

      if (check.ignore) {
        const candidate = match[check.ignoreGroup] || '';
        if (check.ignore.test(candidate.trim())) continue;
      }

      findings.push({
        category: check.category,
        label: check.label,
        line: index + 1,
        file: displayPath,
      });
    }
  });

  return findings;
}

async function main() {
  let target = process.argv[2] || '';

  if (!target || isUnexpandedTemplate(target)) {
    target = filePathFromEvent(await readStdin());
  }

  if (!target) return 0;

  const absolutePath = path.resolve(process.cwd(), target);

  let stats;
  try {
    stats = fs.statSync(absolutePath);
  } catch {
    // File was moved or deleted between the save and this hook running.
    return 0;
  }
  if (!stats.isFile()) return 0;

  let source;
  try {
    source = readSource(absolutePath);
  } catch (error) {
    process.stderr.write(
      `[security-scan] Could not read ${target}: ${error.message}\n`
    );
    return 0;
  }
  if (source === null) return 0;

  // Prefer a workspace-relative path, but fall back to the absolute path rather
  // than emitting a chain of `../` for files outside the workspace.
  const relativePath = path.relative(process.cwd(), absolutePath);
  const displayPath =
    relativePath && !relativePath.startsWith('..') ? relativePath : absolutePath;
  const findings = scan(source, displayPath);

  if (findings.length === 0) return 0;

  const lines = [`[security-scan] ${findings.length} finding(s) in ${displayPath}:`];
  for (const finding of findings) {
    lines.push(`  ${displayPath}:${finding.line}  [${finding.category}] ${finding.label}`);
  }
  lines.push(
    '  Advisory only. Suppress a false positive with a "nosec" comment on the line.'
  );
  process.stderr.write(`${lines.join('\n')}\n`);

  // Non-zero so STDERR is surfaced. PostFileSave cannot block, so this warns.
  return 1;
}

main().then(
  (code) => process.exit(code),
  (error) => {
    process.stderr.write(`[security-scan] Unexpected error: ${error.stack}\n`);
    // Never fail the save over a bug in this hook.
    process.exit(0);
  }
);
