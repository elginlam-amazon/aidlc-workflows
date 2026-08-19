#!/usr/bin/env node
/**
 * sync-knowledge-base.js
 *
 * Pulls organization knowledge bases from S3 into .kiro/steering/knowledge/ so
 * agents review against the current standards. Wired to the SessionStart hook
 * in .kiro/hooks/quality-gates.json.
 *
 * Cross-platform: pure Node.js. Paths are built with path.join, directories are
 * created with fs.mkdirSync, and the AWS CLI is spawned directly rather than
 * through a shell, so there is no dependency on `mkdir -p` or POSIX quoting.
 *
 * Environment variables:
 *   KNOWLEDGE_S3_BUCKET — S3 bucket holding the knowledge bases (required)
 *   AGENT_NAME          — optional agent name for agent-specific knowledge
 *   AWS_DEFAULT_REGION  — AWS region (read by the AWS CLI itself)
 *
 * Exit: always 0. A missing bucket, missing CLI, or failed sync degrades to a
 * warning; the skill `references/` directories remain the source of truth.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const STEERING_DIR = path.join('.kiro', 'steering', 'knowledge');

// Bucket names are restricted so the value can never be misread as a flag or,
// in the shell fallback below, as shell syntax.
const VALID_BUCKET = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
// Used as both an S3 key prefix and a local directory name, so no separators
// or traversal sequences.
const VALID_AGENT_NAME = /^[A-Za-z0-9._-]{1,64}$/;

function log(message) {
  process.stdout.write(`[knowledge-sync] ${message}\n`);
}

function warn(message) {
  process.stderr.write(`[knowledge-sync] ${message}\n`);
}

/**
 * Runs the AWS CLI without a shell. On Windows the executable may be resolved
 * as aws.cmd, which Node cannot spawn directly, so fall back to a shell run.
 * Arguments are validated before this point, so the fallback is safe.
 */
function runAws(args) {
  let result = spawnSync('aws', args, {
    encoding: 'utf8',
    windowsHide: true,
  });

  if (result.error && result.error.code === 'ENOENT' && process.platform === 'win32') {
    result = spawnSync(process.env.ComSpec || 'cmd.exe', ['/c', 'aws', ...args], {
      encoding: 'utf8',
      windowsHide: true,
    });
  }

  return result;
}

function awsAvailable() {
  const result = runAws(['--version']);
  return !result.error && result.status === 0;
}

function syncPrefix(bucket, prefix, destination) {
  fs.mkdirSync(destination, { recursive: true });

  const result = runAws([
    's3',
    'sync',
    `s3://${bucket}/${prefix}/`,
    destination,
    '--quiet',
    '--delete',
  ]);

  if (result.error) {
    warn(`Warning: could not run the AWS CLI: ${result.error.message}`);
    return false;
  }

  if (result.status !== 0) {
    const detail = (result.stderr || '').trim().split(/\r?\n/)[0] || `exit ${result.status}`;
    warn(`Warning: failed to sync ${prefix}/ — ${detail}`);
    return false;
  }

  return true;
}

function main() {
  const bucket = (process.env.KNOWLEDGE_S3_BUCKET || '').trim();
  const agentName = (process.env.AGENT_NAME || '').trim();

  if (!bucket) {
    warn('KNOWLEDGE_S3_BUCKET not set — skipping sync');
    return 0;
  }

  if (!VALID_BUCKET.test(bucket)) {
    warn(`KNOWLEDGE_S3_BUCKET is not a valid bucket name — skipping sync`);
    return 0;
  }

  if (agentName && !VALID_AGENT_NAME.test(agentName)) {
    warn('AGENT_NAME contains unsupported characters — skipping agent-specific sync');
  }

  if (!awsAvailable()) {
    warn('AWS CLI not found on PATH — skipping sync');
    return 0;
  }

  log(`Syncing knowledge bases from s3://${bucket}/`);

  const synced = [];

  if (syncPrefix(bucket, 'shared', path.join(STEERING_DIR, 'shared'))) {
    synced.push('shared');
  }

  if (agentName && VALID_AGENT_NAME.test(agentName)) {
    if (syncPrefix(bucket, agentName, path.join(STEERING_DIR, agentName))) {
      synced.push(agentName);
    }
  }

  if (synced.length === 0) {
    warn(`No knowledge bases synced — agents will use the standards committed in Git`);
  } else {
    log(`Loaded ${synced.join(', ')} into ${STEERING_DIR}`);
  }

  return 0;
}

try {
  process.exit(main());
} catch (error) {
  process.stderr.write(`[knowledge-sync] Unexpected error: ${error.stack}\n`);
  // Never fail session start over a knowledge sync problem.
  process.exit(0);
}
