import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readSync } from 'node:fs';
import { join, posix } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { readLink, worktrees } from './coordinator.mjs';
import { writesMatcher } from './dispatch.mjs';
import { validChange } from './identity.mjs';
import { roadmaps } from './roadmaps.mjs';
import { requireValidation } from './spec-validation.mjs';
import { recordPath, transaction } from './cli/records.mjs';

export const reports = new Map([
  ['test', ['test-engineer', 'test-report.md']],
  ['review-code', ['code-reviewer', 'review-code.md']],
  ['review-security', ['security-reviewer', 'review-security.md']],
]);

export function checkChange(id) {
  if (!validChange(id) && id !== 'intake')
    throw Error('Invalid change identifier');
}

function hashFile(file, buffer) {
  const hash = createHash('sha256');
  const fd = openSync(file, 'r');
  try {
    let size;
    while ((size = readSync(fd, buffer))) hash.update(buffer.subarray(0, size));
    return hash.digest('hex');
  } finally {
    closeSync(fd);
  }
}

const git = (cwd, ...args) => execFileSync('git', ['--no-optional-locks', ...args], {
  cwd, encoding: 'utf8', timeout: 15000, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
});

// Movable OpenSpec records and generated state are not implementation.
function skipper(config) {
  const { changes, board, state } = config.paths;
  const ignored = [changes, posix.join(posix.dirname(changes), 'specs'), board, state, '.opencode/agents'];
  return (f) => ignored.some((dir) => f === dir || f.startsWith(dir + '/'));
}

// Hash working files, including untracked tests. Git's index alone misses
// uncommitted fixes. Returns one entry per file, in a stable order.
function fileEntries(root, config) {
  const skip = skipper(config);
  const files = new Set();
  if (existsSync(join(root, '.git'))) {
    const names = git(root, 'ls-files', '--cached', '--others', '--exclude-standard', '-z');
    for (const file of names.split('\0')) if (file && !skip(file)) files.add(file);
  } else {
    const walk = (dir) => {
      for (const item of readdirSync(join(root, dir), { withFileTypes: true })) {
        const file = posix.join(dir, item.name);
        if (skip(file) || ['node_modules', '.git'].includes(item.name)) continue;
        if (item.isDirectory()) walk(file);
        else files.add(file);
      }
    };
    walk('');
  }
  const entries = new Map();
  const buffer = Buffer.allocUnsafe(64 * 1024);
  for (const name of [...files].sort()) {
    if (/(^|\/)(\.env(?:\..*)?|\.npmrc|\.netrc|id_rsa|id_ed25519|[^/]+\.(pem|key|p12|pfx))$/i.test(name)) {
      if (/\.env\.(example|sample|template)$/i.test(name)) continue;
      throw Error('Sensitive path in implementation. Exclude secrets before verification.');
    }
    const file = recordPath(root, name);
    const info = lstatSync(file, { throwIfNoEntry: false });
    if (!info) continue; // tracked deletion
    if (!info.isFile()) throw Error('Cannot verify non-regular implementation path');
    entries.set(name, JSON.stringify([name, info.mode & 0o111, hashFile(file, buffer)]));
  }
  return entries;
}

function combine(entries) {
  const hash = createHash('sha256');
  for (const entry of entries) hash.update(entry);
  return hash.digest('hex');
}

/** Digest of every implementation file in the checkout. Tests are bound to it. */
export const implementationDigest = (root, config) => combine(fileEntries(root, config).values());

// The newest integration commit this branch contains, read from the coordinator
// checkout and its upstream. Null when there is no separate integration branch.
function integrationBase(root, config) {
  const trees = worktrees(root);
  const home = readLink(root, config)?.root ?? trees[0].path;
  if (home === root || trees.find((tree) => tree.path === home)?.branch?.startsWith('change/')) return null;
  let base = null;
  for (const ref of ['HEAD', '@{upstream}']) {
    try {
      const found = git(root, 'merge-base', 'HEAD', git(home, 'rev-parse', '--verify', '--quiet', ref + '^{commit}').trim()).trim();
      // Keep the later commit: a stale local branch would count merged work as this feature's.
      if (!base || git(root, 'merge-base', base, found).trim() === base) base = found;
    } catch {
      /* no upstream, or no shared history */
    }
  }
  return base;
}

/**
 * Digest of one feature's own files, which its reviews are bound to: every file
 * inside its declared Writes, and every file that differs from the integration
 * branch it last merged. Anything else is exactly what that branch contains, so
 * it can only have arrived through a merge. Null when the two cannot be told
 * apart (no Git, no Writes, `exclusive`). Reviews then cover the whole checkout.
 */
function featureDigest(root, config, change, entries) {
  try {
    if (!existsSync(join(root, '.git'))) return null;
    const rows = roadmaps(root, config.paths).flatMap((t) => t.changes).filter((c) => c.id === change);
    const inWrites = rows.length === 1 && writesMatcher(rows[0].writes);
    const base = inWrites && integrationBase(root, config);
    if (!base) return null;
    const skip = skipper(config);
    const changed = [
      git(root, 'diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--name-only', '-z', base, '--'),
      git(root, 'ls-files', '--others', '--exclude-standard', '-z'),
    ].join('').split('\0').filter((file) => file && !skip(file));
    const names = new Set([...changed, ...[...entries.keys()].filter(inWrites)]);
    return combine([...names].sort().map((name) => entries.get(name) ?? JSON.stringify([name, 'deleted'])));
  } catch {
    return null;
  }
}

function snapshot(root, config, change) {
  const entries = fileEntries(root, config);
  return { digest: combine(entries.values()), feature: featureDigest(root, config, change, entries) };
}

function reportHash(root, config, change, name) {
  const dir = recordPath(root, config.paths.changes, change);
  let base = dir;
  if (!existsSync(dir)) {
    const archive = recordPath(root, config.paths.changes, 'archive');
    const matches = existsSync(archive)
      ? readdirSync(archive).filter((d) => d.replace(/^\d{4}-\d{2}-\d{2}-/, '') === change)
      : [];
    if (matches.length !== 1) throw Error('Expected one archive for this change');
    base = recordPath(archive, matches[0]);
  }
  const file = recordPath(base, 'factory', name);
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || !stat.size) throw Error('Missing report ' + name);
  return hashFile(file, Buffer.allocUnsafe(16384));
}

const ledger = (root, config, change) => recordPath(root, config.paths.state, 'evidence-' + change + '.sqlite');
const latest = (db, stage) => db.prepare('SELECT * FROM results WHERE stage=? ORDER BY rowid DESC LIMIT 1').get(stage);

function requireReport(root, config, id, stage, result) {
  if (result.report !== reportHash(root, config, id, reports.get(stage)[1]))
    throw Error('Changed ' + stage + ' report. Verify again.');
  return result.key;
}

function requireCurrentTest(db, root, config, id, digest, validationRun) {
  const result = latest(db, 'test');
  if (result?.status !== 'PASS' || result.digest !== digest || result.testRun !== validationRun)
    throw Error('Missing or stale test evidence. Test again, then run `evidence check` to see which reviews to repeat.');
  return requireReport(root, config, id, 'test', result);
}

// A review holds for the test receipt it cites. It also outlives a merge: after
// a new test it still holds while the feature's own files and the validated spec
// are the ones it approved. Returns null for a review that must be repeated.
function reviewState(db, stage, { digest, feature }, testRun, validationRun) {
  const result = latest(db, stage);
  if (result?.status !== 'PASS') return null;
  if (result.digest === digest && result.testRun === testRun) return { result, kept: false };
  const cited = db.prepare("SELECT testRun FROM results WHERE key=? AND stage='test' AND status='PASS'").get(result.testRun);
  // An identical checkout means a plain retest, which still replaces the reviews.
  const merged = result.digest !== digest && Boolean(feature) && result.feature === feature;
  return merged && cited?.testRun === validationRun ? { result, kept: true } : null;
}

// Persist only identifiers and hashes, never raw report content.
export function recordResult(root, config, result) {
  const { change, stage, status, run, attempt, agent } = result;
  checkChange(change);
  const role = reports.get(stage);
  const pass = status === 'PASS';
  // Each accepted downstream result requires the current validation. Always
  // record negative verdicts so they can supersede earlier approvals.
  const validation = pass && !['brief', 'scope', 'intake', 'requirements'].includes(stage)
    ? requireValidation(root, config, change) : null;
  if (pass && stage === 'test' && result.validationRun !== validation.key)
    throw Error('Test must reference the current validation run');
  let digest = null, report = null, feature = null;
  if (role) {
    if (agent !== role[0]) throw Error('Wrong evidence owner');
    if (pass) {
      ({ digest, feature } = snapshot(root, config, change));
      if (result.digest !== digest) throw Error('Implementation changed before handoff');
      report = reportHash(root, config, change, role[1]);
    }
  }
  mkdirSync(recordPath(root, config.paths.state), { recursive: true, mode: 0o700 });
  return transaction(ledger(root, config, change), (db) => {
    db.exec('CREATE TABLE IF NOT EXISTS results (key TEXT PRIMARY KEY, stage TEXT, status TEXT, digest TEXT, report TEXT, testRun TEXT, feature TEXT)');
    // Ledgers from earlier versions lack the last column. Their reviews need the cited test.
    if (!db.prepare('PRAGMA table_info(results)').all().some((c) => c.name === 'feature')) db.exec('ALTER TABLE results ADD COLUMN feature TEXT');
    const key = run + ':' + attempt;
    if (db.prepare('SELECT 1 FROM results WHERE key=?').get(key)) throw Error('Duplicate handoff');
    // The existing testRun column stores the parent receipt. A test points
    // to validation, and each review points to that test. Legacy tests have
    // a null parent and therefore require a fresh run.
    let parent = stage === 'test' && pass ? validation.key : null;
    if (pass && role && stage !== 'test') {
      parent = requireCurrentTest(db, root, config, change, digest, validation.key);
      if (parent !== result.testRun) throw Error('Review must reference the current test run');
    }
    db.prepare('INSERT INTO results (key, stage, status, digest, report, testRun, feature) VALUES (?,?,?,?,?,?,?)')
      .run(key, stage, status, digest, report, parent, feature);
    // Keep practice evidence as identifiers and paths only. Reasons and
    // failure messages stay in the handoff and the factory log.
    const claims = stage !== 'build' ? [] : [
      ...(result.tdd || []).map((e) => [Object.hasOwn(e, 'exempt') ? 'exempt' : 'tdd', e.id, e.test ?? null]),
      ...(result.rootCause || []).map((e) => ['root-cause', e.id, e.file]),
    ];
    if (claims.length) {
      db.exec('CREATE TABLE IF NOT EXISTS practices (key TEXT, kind TEXT, item TEXT, path TEXT)');
      const insert = db.prepare('INSERT INTO practices VALUES (?,?,?,?)');
      for (const [kind, item, path] of claims) insert.run(key, kind, item, path);
    }
    return { key, change, stage, status, digest, ...(claims.length ? { practices: claims.length } : {}) };
  });
}

/** The passing test receipt for the current code, which a review must cite. */
export function requireTest(root, config, change) {
  checkChange(change);
  const file = ledger(root, config, change);
  if (!existsSync(file)) throw Error('No test evidence for this change');
  const validation = requireValidation(root, config, change);
  const digest = implementationDigest(root, config);
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout=2500');
    return { digest, testRun: requireCurrentTest(db, root, config, change, digest, validation.key) };
  } finally {
    db.close();
  }
}

/** Current tests and two valid reviews. `kept` names reviews made before the last merge. */
export function requireEvidence(root, config, change) {
  checkChange(change);
  const file = ledger(root, config, change);
  if (!existsSync(file)) throw Error('No test or review evidence for this change');
  const validation = requireValidation(root, config, change);
  const current = snapshot(root, config, change);
  const { digest } = current;
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout=2500; BEGIN');
    const testRun = requireCurrentTest(db, root, config, change, digest, validation.key);
    const reviews = ['review-code', 'review-security'].map((stage) => ({ stage, state: reviewState(db, stage, current, testRun, validation.key) }));
    const stale = reviews.filter((r) => !r.state).map((r) => r.stage);
    if (stale.length) throw Error(`Missing or stale ${stale.join(' and ')} evidence. Repeat ${stale.length > 1 ? 'both reviews' : 'that review'}.`);
    for (const { stage, state } of reviews) requireReport(root, config, change, stage, state.result);
    return { change, digest, testRun, kept: reviews.filter((r) => r.state.kept).map((r) => r.stage), validationRun: validation.key, specDigest: validation.specDigest };
  } finally {
    db.close();
  }
}
