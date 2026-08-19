#!/usr/bin/env node
/**
 * validate-tool-use.js
 *
 * Blocks destructive shell commands and writes to credential files before the
 * agent executes them. Wired to the PreToolUse hook in
 * .kiro/hooks/quality-gates.json.
 *
 * Cross-platform: pure Node.js, no shell, no jq, no grep.
 *
 * Input:  hook event JSON on STDIN.
 * Exit:   0 = allow, 2 = block (STDERR is returned to the agent).
 *
 * Tool identification is deliberately shape-based rather than name-based.
 * Kiro delivers the *canonical* tool name on STDIN (execute_bash, fs_write),
 * while hook matchers also accept aliases (shell, write), and MCP tools arrive
 * namespaced (@server/tool). Inspecting tool_input is stable across all of them.
 */

'use strict';

const STDIN_TIMEOUT_MS = 4000;

const SHELL_TOOL_NAMES =
  /(^|[/.])(execute_bash|executeBash|execute_command|run_command|shell|bash|terminal)$/i;

const WRITE_TOOL_NAMES =
  /(^|[/.])(fs_write|fsWrite|write|str_replace|strReplace|fs_append|fsAppend|create_file|edit_file|delete_file|deleteFile)$/i;

const COMMAND_KEYS = ['command', 'cmd', 'script'];
const PATH_KEYS = ['path', 'file_path', 'filePath', 'target_file', 'targetFile', 'file'];

/**
 * Coarse heuristics, not a sandbox. Each pattern is anchored more tightly than
 * a substring match so that legitimate commands are not blocked — for example
 * `rm -rf ./build` and `git reset --soft` must pass.
 */
const BLOCKED_COMMANDS = [
  {
    label: 'recursive delete targeting the filesystem root',
    // rm -rf /   or   rm -rf /*   but not   rm -rf /tmp/foo   or   rm -rf ./dist
    pattern: /\brm\s+(?:-\S+\s+)*-\S*r\S*\s+(?:-\S+\s+)*\/\s*\*?\s*(?:$|[;&|])/i,
  },
  {
    label: 'recursive delete of the Windows system drive',
    pattern: /\b(?:rd|rmdir|del)\s+(?:\/\S+\s+)*[a-z]:\\?\s*\*?\s*(?:$|[;&|])/i,
  },
  {
    label: 'force push',
    pattern: /\bgit\s+push\b[^;&|]*?\s(?:--force(?!-with-lease)|-f)(?:\s|$)/i,
  },
  {
    label: 'hard reset',
    pattern: /\bgit\s+reset\b[^;&|]*\s--hard\b/i,
  },
  {
    label: 'force branch deletion',
    pattern: /\bgit\s+branch\b[^;&|]*\s-D\b/,
  },
  {
    label: 'force clean of untracked files',
    pattern: /\bgit\s+clean\b[^;&|]*\s-\S*f/i,
  },
  { label: 'DROP TABLE', pattern: /\bdrop\s+table\b/i, sql: true },
  { label: 'DROP DATABASE', pattern: /\bdrop\s+(?:database|schema)\b/i, sql: true },
  { label: 'TRUNCATE TABLE', pattern: /\btruncate\s+table\b/i, sql: true },
  {
    label: 'fork bomb',
    pattern: /:\s*\(\s*\)\s*\{[^}]*\|[^}]*&[^}]*\}\s*;\s*:/,
  },
  {
    label: 'raw write to a block device',
    pattern: /\bdd\b[^;&|]*\bof=\/dev\/(?:disk|sd|nvme|rdisk)/i,
  },
];

/**
 * Read-only commands that legitimately contain destructive-looking SQL as a
 * search term or literal text, e.g. `grep -r "drop table" docs/`. SQL rules do
 * not apply to these; the filesystem and git rules still do.
 */
const READ_ONLY_COMMAND =
  /^(?:grep|egrep|fgrep|rg|ag|ack|find|cat|bat|less|more|head|tail|echo|printf|ls|dir|type|wc|sort|uniq|diff|git\s+(?:grep|log|show|diff|status))\b/i;

/**
 * Matched against the normalised, forward-slash form of the path so the same
 * rules apply to `C:\repo\.env` and `/repo/.env`.
 */
const SENSITIVE_PATHS = [
  { label: 'dotenv file', pattern: /(?:^|\/)\.env(?:\.[A-Za-z0-9_-]+)?$/ },
  { label: 'credentials file', pattern: /(?:^|\/)credentials(?:\.[A-Za-z0-9]+)?$/i },
  { label: 'secrets file', pattern: /(?:^|\/)secrets?(?:\.[A-Za-z0-9]+)?$/i },
  { label: 'credentials or secrets directory', pattern: /(?:^|\/)(?:credentials|secrets)\//i },
  { label: 'SSH private key', pattern: /(?:^|\/)id_(?:rsa|dsa|ecdsa|ed25519)$/ },
  { label: 'AWS credentials file', pattern: /(?:^|\/)\.aws\/credentials$/ },
  { label: 'PEM key or certificate', pattern: /\.pem$/i },
  { label: 'private key file', pattern: /\.key$/i },
  { label: 'PKCS#12 keystore', pattern: /\.(?:p12|pfx)$/i },
  { label: 'keystore', pattern: /\.(?:jks|keystore)$/i },
];

const EXIT_ALLOW = 0;
const EXIT_BLOCK = 2;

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

function parseEvent(raw) {
  if (!raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * tool_input arrives as an object, but has been observed as a JSON string in
 * some payloads. Normalise both.
 */
function toolInputOf(event) {
  const input = event.tool_input ?? event.toolInput ?? event.input;
  if (!input) return {};
  if (typeof input === 'string') {
    try {
      const parsed = JSON.parse(input);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof input === 'object' ? input : {};
}

function firstString(source, keys) {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return '';
}

function normalisePath(value) {
  return value.replace(/\\/g, '/').replace(/\/+$/, '');
}

function block(lines) {
  process.stderr.write(`${lines.join('\n')}\n`);
  return EXIT_BLOCK;
}

function checkCommand(command) {
  // Collapse whitespace so line continuations and odd spacing do not evade
  // the patterns.
  const normalised = command.replace(/\\\r?\n/g, ' ').replace(/\s+/g, ' ').trim();
  const isReadOnly = READ_ONLY_COMMAND.test(normalised);

  for (const rule of BLOCKED_COMMANDS) {
    if (rule.sql && isReadOnly) continue;

    if (rule.pattern.test(normalised)) {
      return block([
        `BLOCKED by validate-tool-use: ${rule.label}.`,
        '',
        `Command: ${normalised.slice(0, 300)}`,
        '',
        'This command is denied by the organisation security policy.',
        'If it is genuinely required, stop and ask the user for explicit confirmation',
        'rather than retrying or working around this hook.',
      ]);
    }
  }

  return EXIT_ALLOW;
}

function checkWritePath(rawPath) {
  const candidate = normalisePath(rawPath);

  for (const rule of SENSITIVE_PATHS) {
    if (rule.pattern.test(candidate)) {
      return block([
        `BLOCKED by validate-tool-use: write to a ${rule.label}.`,
        '',
        `Path: ${rawPath}`,
        '',
        'Writing to credential, key, or secret files requires explicit user approval.',
        'Ask the user before retrying.',
      ]);
    }
  }

  return EXIT_ALLOW;
}

async function main() {
  const event = parseEvent(await readStdin());

  // No parsable event means nothing to validate. Fail open: a broken hook must
  // not wedge the agent.
  if (!event) return EXIT_ALLOW;

  const toolName = typeof event.tool_name === 'string' ? event.tool_name : '';
  const toolInput = toolInputOf(event);

  const command = firstString(toolInput, COMMAND_KEYS);
  const writePath = firstString(toolInput, PATH_KEYS);

  // Shape first, name second: a tool_input carrying a command is a shell call
  // regardless of what the tool is called.
  if (command && (SHELL_TOOL_NAMES.test(toolName) || !toolName || !writePath)) {
    const verdict = checkCommand(command);
    if (verdict !== EXIT_ALLOW) return verdict;
  }

  if (writePath && (WRITE_TOOL_NAMES.test(toolName) || !toolName || !command)) {
    const verdict = checkWritePath(writePath);
    if (verdict !== EXIT_ALLOW) return verdict;
  }

  return EXIT_ALLOW;
}

main().then(
  (code) => process.exit(code),
  (error) => {
    process.stderr.write(`[validate-tool-use] Unexpected error: ${error.stack}\n`);
    // Fail open rather than blocking every tool call because of a bug here.
    process.exit(EXIT_ALLOW);
  }
);
