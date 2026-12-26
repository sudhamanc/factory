import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { project } from '../config.mjs';
import { coordinator } from '../coordinator.mjs';
import { rows } from '../dashboard/plan.mjs';
import { features, buildTasks, checkRoadmap, verifyFiles } from '../dispatch.mjs';
import { standards } from '../standards.mjs';
import { requireEvidence } from '../evidence.mjs';
import { requireValidation } from '../spec-validation.mjs';
import { parkedChanges } from './park.mjs';
import { recordPath, transaction } from './records.mjs';
import { validName as valid, validChange } from '../identity.mjs';

const ledger = (root, paths) => recordPath(root, paths.state, 'dispatch.sqlite');
const readClaims = (db) => db.prepare('SELECT data FROM claims').all().map((r) => JSON.parse(r.data));

export function reservations(root, paths) {
  const file = ledger(root, paths);
  if (!existsSync(file)) return [];
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout=2500');
    // The first claimant may still be in its schema-creation transaction.
    return db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='claims'").get() ? readClaims(db) : [];
  } finally {
    db.close();
  }
}

export function roadmaps(root, paths) {
  const dir = recordPath(root, paths.roadmaps);
  return readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => {
    const name = f.slice(0, -3);
    const text = readFileSync(recordPath(dir, f), 'utf8');
    const changes = rows(text, name);
    if (text.split('\n').filter((line) => /^\s*\|\s*\d+[a-z]?\s*\|/.test(line)).length !== changes.length ||
        changes.some((c) => !validChange(c.id)) || new Set(changes.map((c) => c.n)).size !== changes.length)
      throw Error('Malformed or duplicate rows in ' + f);
    return { name, changes };
  });
}

function git(root, ...args) {
  return execFileSync('git', ['--no-optional-locks', ...args], {
    cwd: root,
    encoding: 'utf8',
    timeout: 10000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function checkBranch(root, id) {
  const branch = git(root, 'symbolic-ref', '--quiet', '--short', 'HEAD').trim();
  if (branch !== 'change/' + id) throw Error('Expected branch change/' + id);
}

export function verifyBranch(root, feature, config, target, command = git) {
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(target)) throw Error('Expected full target commit SHA');
  const head = command(root, 'rev-parse', 'HEAD').trim();
  if (command(root, 'status', '--porcelain', '-z')) throw Error('Commit or reconcile outstanding changes before review');
  if (command(root, 'merge-base', target, head).trim() !== target) throw Error('Feature is behind target. Reconcile and retest');
  const files = command(root, 'diff', '--no-ext-diff', '--no-textconv', '--name-only', '--no-renames', '-z', target, head, '--')
    .split('\0').filter(Boolean);
  if (!files.length) throw Error('No feature diff');
  verifyFiles(feature, config, files);
  return { id: feature.id, target, head, files: files.length };
}

/** Changes in the coordinator's checkout, by where OpenSpec keeps them. */
export function changeSets(root, paths) {
  return {
    archived: new Set(directories(recordPath(root, paths.changes, 'archive')).map((d) => d.replace(/^\d{4}-\d{2}-\d{2}-/, ''))),
    active: new Set(directories(recordPath(root, paths.changes)).filter(validChange)),
    parked: parkedChanges(root, paths),
  };
}

function directories(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
}

/** @param {Record<string, any>} [options] */
export function dispatch(root, config, name, options = {}) {
  if (!valid(name)) throw Error('Expected a roadmap id');
  const { claim = false, release, build, verify, target, running, check } = options;
  const { paths } = config;
  const limit = options.limit ?? (build ? config.parallel.agents : config.parallel.features);
  const run = (db) => {
    if (db) db.exec('CREATE TABLE IF NOT EXISTS claims (id TEXT PRIMARY KEY, data TEXT NOT NULL)');
    const claims = db ? readClaims(db) : reservations(root, paths);
    if (release) {
      const match = claims.find((c) => c.track === name && c.claim === release);
      if (!match) throw Error('Unknown or already released reservation');
      db.prepare('DELETE FROM claims WHERE id=?').run(match.id);
      return { released: match.id };
    }
    const tracks = roadmaps(root, paths);
    const current = claims.filter((c) => c.track === name);
    if (build || verify) {
      const feature = tracks.find((t) => t.name === name)?.changes.find((c) => c.id === (build || verify));
      if (!feature) throw Error('Unknown change in roadmap');
      if (verify || existsSync(join(root, '.git'))) checkBranch(root, feature.id);
      if (verify) {
        requireEvidence(root, config, feature.id);
        return verifyBranch(root, feature, config, target);
      }
      requireValidation(root, config, feature.id);
      const file = recordPath(root, paths.changes, feature.id, 'tasks.md');
      return buildTasks(readFileSync(file, 'utf8'), config, feature.writes, limit, {
        change: feature.id,
        running,
        checkPath: (path) => recordPath(root, path),
      });
    }
    const sets = changeSets(root, paths);
    const review = checkRoadmap(tracks, name, sets);
    if (check) return review;
    if (claim && !review.ok)
      throw Error('Fix the roadmap before claiming:\n' + review.problems.map((p) => `  ${p.id}: ${p.problem}. ${p.fix}`).join('\n'));
    const plan = features(tracks, name, { limit, claims, ...sets });
    if (claim) {
      const save = db.prepare('INSERT INTO claims VALUES (?,?)');
      for (const next of plan.ready) {
        Object.assign(next, { claim: randomUUID(), track: name, started: Date.now() });
        save.run(next.id, JSON.stringify(next));
      }
    }
    return { ...plan, current };
  };
  if (claim || build || verify) {
    const missing = standards(root, config).filter((c) => !c.pass);
    if (missing.length) throw Error('Project standards missing: ' + missing.map((c) => c.name).join(', '));
  }
  if (!claim && !release) return run();
  mkdirSync(recordPath(root, paths.state), { recursive: true, mode: 0o700 });
  return transaction(ledger(root, paths), run);
}

export function main([name, ...args]) {
  const options = {};
  while (args.length) {
    const key = args.shift();
    if (key === '--claim') options.claim = true;
    else if (key === '--check') options.check = true;
    else if (key === '--verify' && valid(args[0]) && args[1]) {
      options.verify = args.shift();
      options.target = args.shift();
    } else if (key === '--running' && args[0]) options.running = args.shift().split(',');
    else if (key === '--limit') options.limit = Number(args.shift());
    else if ((key === '--release' || key === '--build') && args[0] && !args[0].startsWith('-')) options[key.slice(2)] = args.shift();
    else throw Error('Usage: dispatch <roadmap> [--limit 1..16] [--check | --claim | --release <uuid> | --build <change> [--running <ids>] | --verify <change> <target-sha>]');
  }
  if ([options.check, options.claim, options.build, options.release, options.verify].filter(Boolean).length > 1) throw Error('Choose one dispatch operation');
  if (options.running && !options.build) throw Error('Use --running with --build');
  // Plans and diffs belong to the current checkout. Reservations live in the coordinator.
  const here = project(), { root, config } = options.build || options.verify ? here : coordinator();
  if ((options.claim || options.release) && root !== here.root) throw Error('Reserve and release features in the coordinator checkout');
  const result = dispatch(root, config, name, options);
  console.log(JSON.stringify(result, null, 2));
  if (options.check && !result.ok) process.exitCode = 1;
}
