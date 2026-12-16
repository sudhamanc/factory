// Human confirmation receipts for requirements documents written through
// /factory-intake. The receipt binds a document's exact bytes to a human
// confirmation, so the spec validator can treat it as independent intent.
// Agents are denied `intake confirm`; a person runs it in a terminal.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { sourceHash } from './spec-validation.mjs';
import { recordPath, transaction } from './cli/records.mjs';

export const requirementsDir = (config) => posix.join(config.paths.docs, 'requirements');

function documentPath(config, path) {
  const dir = requirementsDir(config) + '/';
  if (
    typeof path !== 'string' ||
    !/^[\w./-]+\.md$/.test(path) ||
    posix.normalize(path) !== path ||
    path.split('/').some((part) => ['', '.', '..'].includes(part)) ||
    !path.startsWith(dir)
  )
    throw Error('Intake documents are Markdown files under ' + dir);
  return path;
}

// Feature worktrees share one receipt store through Git's common directory,
// so a confirmation in the coordinator is visible to the validator's checkout.
function store(root, config) {
  try {
    const out = execFileSync('git', ['rev-parse', '--git-common-dir'], {
      cwd: root,
      encoding: 'utf8',
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trimEnd();
    return recordPath(resolve(root, out), 'software-factory-intake.sqlite');
  } catch {
    mkdirSync(recordPath(root, config.paths.state), { recursive: true, mode: 0o700 });
    return recordPath(root, config.paths.state, 'intake.sqlite');
  }
}

export function confirmIntake(root, config, path, now = new Date()) {
  documentPath(config, path);
  const digest = sourceHash(root, config, path);
  const confirmedAt = now.toISOString();
  return transaction(store(root, config), (db) => {
    db.exec('CREATE TABLE IF NOT EXISTS confirmations (path TEXT, digest TEXT, confirmedAt TEXT)');
    db.prepare('INSERT INTO confirmations VALUES (?,?,?)').run(path, digest, confirmedAt);
    return { path, digest, confirmed: true, confirmedAt };
  });
}

/** A document is confirmed only while its current bytes match the latest receipt. */
export function checkIntake(root, config, path) {
  documentPath(config, path);
  const digest = sourceHash(root, config, path);
  const file = store(root, config);
  let row;
  if (existsSync(file)) {
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      db.exec('PRAGMA busy_timeout=2500');
      const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='confirmations'").get();
      if (exists)
        row = db
          .prepare('SELECT digest, confirmedAt FROM confirmations WHERE path=? ORDER BY rowid DESC LIMIT 1')
          .get(path);
    } finally {
      db.close();
    }
  }
  const confirmed = row?.digest === digest;
  return {
    path,
    digest,
    confirmed,
    confirmedAt: confirmed ? row.confirmedAt : null,
    stale: Boolean(row) && !confirmed,
  };
}

export function main([op, path, ...extra], { project }) {
  if (!['confirm', 'check'].includes(op) || !path || extra.length)
    throw Error('Usage: intake confirm|check <docs/requirements/name.md>');
  const { root, config } = project();
  const result = op === 'confirm' ? confirmIntake(root, config, path) : checkIntake(root, config, path);
  console.log(JSON.stringify(result));
  if (!result.confirmed) process.exitCode = 1;
}
