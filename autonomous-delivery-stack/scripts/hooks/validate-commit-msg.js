#!/usr/bin/env node
/**
 * validate-commit-msg.js
 *
 * Enforces conventional commit format on `git commit -m ...` before the agent
 * runs it. Wired to the PreToolUse hook in .kiro/hooks/quality-gates.json.
 *
 * Cross-platform: pure Node.js. The previous bash version used `grep -oP`,
 * which is a GNU extension absent from the BSD grep shipped with macOS and
 * absent from Windows entirely.
 *
 * Input:  hook event JSON on STDIN.
 * Exit:   0 = allow, 2 = block (STDERR is returned to the agent).
 */

'use strict';

const STDIN_TIMEOUT_MS = 3000;

const EXIT_ALLOW = 0;
const EXIT_BLOCK = 2;

const COMMAND_KEYS = ['command', 'cmd', 'script'];

const TYPES = [
  'feat',
  'fix',
  'docs',
  'style',
  'refactor',
  'perf',
  'test',
  'build',
  'ci',
  'chore',
  'revert',
];

// type(optional-scope)!: description
const CONVENTIONAL = new RegExp(`^(${TYPES.join('|')})(\\([a-z0-9._-]+\\))?!?: .+`);

// A commit body supplied via -F/--file, --amend with no message, or a template
// is out of scope for this check.
const NO_INLINE_MESSAGE_FLAGS = /(?:^|\s)(?:-F|--file)(?:[=\s]|$)/;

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

/**
 * Extracts the inline commit subject from a `git commit` invocation.
 * Handles -m "x", -m 'x', -mx, --message="x", --message x, and combined short
 * flags such as -am "x" and -sm "x".
 * Returns '' when no inline message is present.
 *
 * `-[a-zA-Z]*m` deliberately does not match `--message`: after the first
 * hyphen the next character is another hyphen, not a letter.
 */
function extractCommitSubject(command) {
  const patterns = [
    /(?:^|\s)-[a-zA-Z]*m\s*"([^"]*)"/,
    /(?:^|\s)-[a-zA-Z]*m\s*'([^']*)'/,
    /(?:^|\s)--message[=\s]+"([^"]*)"/,
    /(?:^|\s)--message[=\s]+'([^']*)'/,
    // Unquoted, single token.
    /(?:^|\s)-[a-zA-Z]*m\s+([^\s"'-][^\s]*)/,
    /(?:^|\s)--message=([^\s"'][^\s]*)/,
  ];

  for (const pattern of patterns) {
    const match = pattern.exec(command);
    if (match && match[1] !== undefined) {
      // Only the subject line matters; a -m body may span newlines.
      return match[1].split(/\r?\n/)[0].trim();
    }
  }

  return '';
}

async function main() {
  const event = parseEvent(await readStdin());

  // Fail open: without a parsable event there is nothing to validate.
  if (!event) return EXIT_ALLOW;

  const command = firstString(toolInputOf(event), COMMAND_KEYS);
  if (!command) return EXIT_ALLOW;

  // Collapse whitespace so multi-line commands are matched consistently.
  const normalised = command.replace(/\\\r?\n/g, ' ');

  if (!/\bgit\s+commit\b/.test(normalised)) return EXIT_ALLOW;
  if (NO_INLINE_MESSAGE_FLAGS.test(normalised)) return EXIT_ALLOW;

  const subject = extractCommitSubject(normalised);

  // No inline message: git will open an editor or reuse an existing message.
  if (!subject) return EXIT_ALLOW;

  if (CONVENTIONAL.test(subject)) return EXIT_ALLOW;

  process.stderr.write(
    [
      'BLOCKED by validate-commit-msg: commit message is not in conventional commits format.',
      '',
      `Your message: ${subject}`,
      '',
      'Expected: type(scope): description   (scope is optional)',
      `Allowed types: ${TYPES.join(', ')}`,
      'Example: feat(auth): add JWT token refresh mechanism',
      '',
      'Rewrite the message and retry.',
    ].join('\n') + '\n'
  );

  return EXIT_BLOCK;
}

main().then(
  (code) => process.exit(code),
  (error) => {
    process.stderr.write(`[validate-commit-msg] Unexpected error: ${error.stack}\n`);
    // Fail open rather than blocking every commit because of a bug here.
    process.exit(EXIT_ALLOW);
  }
);
