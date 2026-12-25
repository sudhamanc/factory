import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { posix } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { roleIds } from './config.mjs';
import { validChange } from './identity.mjs';
import { addressedTo } from './cli/board.mjs';
import { recordPath, transaction } from './cli/records.mjs';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const ledger = (root, config) => recordPath(root, config.paths.state, 'lessons.sqlite');
const credential = /-----BEGIN [A-Z0-9 ]{0,32}PRIVATE KEY|\b(?:gh[pousr]_|github_pat_|sk-|AKIA)[a-zA-Z0-9_-]{16,}/;
const secret = /(?:password|passwd|api[-_ ]?key|access[-_ ]?token|authorization|secret)\s*["']?\s*[:=]\s*\S|Bearer\s+\S+|:\/\/[^\s/]+:[^\s/]+@/i;

function text(value, field) {
  if (typeof value !== 'string' || !value.trim() || value.length > 500 ||
      /[\p{Cc}\p{Cf}\u2028\u2029]/u.test(value) || credential.test(value) || secret.test(value))
    throw Error('Invalid or sensitive lesson ' + field);
  return value.trim();
}

function checkRole(config, role) {
  if (!roleIds(config).includes(role) || (role === 'tech-writer' && !config.stages.docs))
    throw Error('Unknown or disabled lesson role');
}

function bytes(file, limit) {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || !stat.size || stat.size > limit) throw Error('Missing, empty or oversized lesson source');
  return readFileSync(file);
}

// A review finding must point to the supplied evidence. Treat a dated archive
// and the original OpenSpec path as the same logical file.
function canonical(config, change, file) {
  if (typeof file !== 'string' || file.length > 512 || !/^[a-zA-Z0-9_@.+/-]+$/.test(file) ||
      file.split('/').some((part) => !part || part === '.' || part === '..' ||
        /^(?:\.git|\.factory|\.opencode|\.ssh|\.aws|\.env|\.npmrc|\.netrc|id_rsa|id_ed25519|\.?credentials?|\.?secrets?)(?:\..*)?$/i.test(part)) ||
      /\.(?:pem|key|p12|pfx|sqlite|db)$/i.test(file) ||
      [config.paths.state, config.paths.board].some((dir) => (file + '/').toLowerCase().startsWith(dir.toLowerCase() + '/')))
    throw Error('Invalid lesson evidence path');
  const prefix = config.paths.changes + '/';
  if (!file.startsWith(prefix)) return file;
  const parts = file.slice(prefix.length).split('/');
  if (parts[0] === 'archive') {
    parts.shift();
    parts[0] = parts[0]?.replace(/^\d{4}-\d{2}-\d{2}-/, '');
  }
  if (parts[0] !== change || parts.length < 2) throw Error('Evidence belongs to another change');
  return prefix + parts.join('/');
}

function snapshot(root, config, change, evidence, logical) {
  let file = recordPath(root, evidence);
  const { changes } = config.paths;
  if (logical === evidence && logical.startsWith(changes + '/') && !existsSync(recordPath(root, changes, change))) {
    const dir = recordPath(root, changes, 'archive');
    const matches = existsSync(dir)
      ? readdirSync(dir).filter((s) => s.replace(/^\d{4}-\d{2}-\d{2}-/, '') === change)
      : [];
    if (matches.length !== 1) throw Error('Expected a unique lesson evidence archive');
    file = recordPath(dir, matches[0], posix.relative(posix.join(changes, change), logical));
  }
  const content = bytes(file, 4 * 1024 * 1024);
  const source = content.toString('utf8');
  if (content.includes(0) || !source.trim() || credential.test(source))
    throw Error('Evidence must be a nonsensitive text file');
  return sha(content);
}

function finding(root, config, /** @type {Record<string, any>} */ { change, role, thread }) {
  if (typeof thread !== 'string' || !/^m-\d{4,16}$/.test(thread)) throw Error('Invalid lesson thread');
  const content = bytes(recordPath(root, config.paths.board, thread + '.json'), 256 * 1024);
  let m;
  try {
    m = JSON.parse(content.toString('utf8'));
  } catch {
    throw Error('Invalid lesson thread record');
  }
  if (m?.id !== thread || m.change !== change || m.thread != null ||
      !['challenge', 'red-flag'].includes(m.kind) || !['code-reviewer', 'security-reviewer'].includes(m.author) ||
      m.author === role || (m.owner ? m.owner !== role : !Array.isArray(m.to) || !addressedTo(m, role)))
    throw Error('Expected a review finding for this change and role');
  if (m.status !== 'closed' || m.resolved !== true || m.verifiedBy !== m.author || m.resolvedBy !== m.author ||
      ![m.verifiedTs, m.closedTs].every((t) => typeof t === 'string' && Number.isFinite(Date.parse(t))) ||
      Date.parse(m.verifiedTs) > Date.parse(m.closedTs)) throw Error('Reviewer must verify and close the finding');
  return { m, threadHash: sha(content) };
}

// Retractions are separate events. A later checkout cannot erase a recorded
// reversal by restoring the old board file.
const select = 'SELECT l.*, r.reason, r.retractedAt FROM lessons l LEFT JOIN retractions r USING (id)';
const row = (db, id) => db.prepare(select + ' WHERE l.id=?').get(id);
const view = (item) => ({ ...item, status: item.reason ? 'retracted' : 'shadow' });
const retract = (db, id, reason) => db.prepare(
  'INSERT INTO retractions (id, reason, retractedAt) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING',
).run(id, reason, new Date().toISOString());

export function saveLesson(root, config, input) {
  const { change, role, thread, evidence } = input ?? {};
  if (!validChange(change)) throw Error('Invalid lesson change');
  checkRole(config, role);
  const cue = text(input.cue, 'cue');
  const action = text(input.action, 'action');
  const logical = canonical(config, change, evidence);
  const { m, threadHash } = finding(root, config, input);
  if (!Array.isArray(m.refs) || !m.refs.some((ref) => {
    if (typeof ref !== 'string') return false;
    try {
      return canonical(config, change, ref.replace(/(?::\d+(?:-\d+)?|#L\d+(?:-L\d+)?)$/, '')) === logical;
    } catch {
      return false;
    }
  })) throw Error('Evidence must be cited by the review finding');

  // One receipt per recipient and closure. Changing a cue, file or action
  // cannot inflate the support count or revive a retracted lesson.
  const id = sha(JSON.stringify([change, role, thread, m.author, m.verifiedTs, m.closedTs]));
  const evidenceHash = snapshot(root, config, change, evidence, logical);
  mkdirSync(recordPath(root, config.paths.state), { recursive: true, mode: 0o700 });
  return transaction(ledger(root, config), (db) => {
    db.exec('CREATE TABLE IF NOT EXISTS lessons (id TEXT PRIMARY KEY, change TEXT, role TEXT, thread TEXT, ' +
      'reviewer TEXT, cue TEXT, action TEXT, evidence TEXT, evidenceHash TEXT, threadHash TEXT, createdAt TEXT);' +
      'CREATE TABLE IF NOT EXISTS retractions (id TEXT PRIMARY KEY, reason TEXT, retractedAt TEXT)');
    const previous = row(db, id);
    if (previous) {
      if (previous.cue !== cue || previous.action !== action || previous.evidence !== logical ||
          previous.threadHash !== threadHash) throw Error('Conflicting lesson for this closure');
      return view(previous);
    }
    db.prepare('INSERT INTO lessons VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(
      id, change, role, thread, m.author, cue, action, logical, evidenceHash, threadHash, new Date().toISOString(),
    );
    return view(row(db, id));
  });
}

export function retractLesson(root, config, id, reason) {
  if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id) || !existsSync(ledger(root, config)))
    throw Error('Unknown lesson');
  const why = text(reason, 'reason');
  return transaction(ledger(root, config), (db) => {
    if (!row(db, id)) throw Error('Unknown lesson');
    retract(db, id, why);
    return view(row(db, id));
  });
}

export function listLessons(root, config, /** @type {{ role?: string, change?: string, readOnly?: boolean }} */ { role, change, readOnly = false } = {}) {
  if (role !== undefined) checkRole(config, role);
  if (change !== undefined && !validChange(change)) throw Error('Invalid lesson change');
  const file = ledger(root, config);
  if (!existsSync(file)) return [];
  const db = new DatabaseSync(file, { readOnly: true });
  let items;
  try {
    db.exec('PRAGMA busy_timeout=2500');
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='lessons'").get()) return [];
    items = db.prepare(select + ' WHERE (? IS NULL OR l.role=?) AND (? IS NULL OR l.change=?) ORDER BY l.rowid DESC')
      .all(role ?? null, role ?? null, change ?? null, change ?? null);
  } finally {
    db.close();
  }
  const revoked = [];
  for (const item of items) {
    if (item.reason) continue;
    try {
      if (finding(root, config, item).threadHash === item.threadHash) continue;
    } catch {
      // Missing, invalid or reopened records can no longer support a lesson.
    }
    item.reason = 'Source review missing, changed or no longer verified and closed';
    revoked.push(item);
  }
  if (!readOnly && revoked.length) transaction(file, (writer) => {
    for (const item of revoked) {
      retract(writer, item.id, item.reason);
      Object.assign(item, row(writer, item.id));
    }
  });
  return items.map(view);
}
