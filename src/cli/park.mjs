// Set an unfinished change aside. It keeps its files, branch and reservation,
// but stops blocking claims until a person or the director resumes it.
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { coordinator } from '../coordinator.mjs';
import { gate, working } from '../dashboard/control.mjs';
import { resumeConflicts } from '../dispatch.mjs';
import { validChange } from '../identity.mjs';
import { roadmaps } from '../roadmaps.mjs';
import { changeSets, reservations } from './dispatch.mjs';
import { recordPath, transaction } from './records.mjs';

const USAGE = 'Usage: park <change> [--reason <text>] | park --resume <change> | park --list';
const ledger = (root, paths) => recordPath(root, paths.state, 'dispatch.sqlite');
const TABLE = 'CREATE TABLE IF NOT EXISTS parked (id TEXT PRIMARY KEY, reason TEXT, time INTEGER NOT NULL)';

export function parkedList(root, paths) {
  const file = ledger(root, paths);
  if (!existsSync(file)) return [];
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout=2500');
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='parked'").get()) return [];
    return db.prepare('SELECT id, reason, time FROM parked ORDER BY time').all().map((r) => ({ ...r }));
  } finally {
    db.close();
  }
}

export const parkedChanges = (root, paths) => new Set(parkedList(root, paths).map((r) => String(r.id)));

/** Agents still at work would keep writing files that other features may now claim. */
function requireIdle(root, config, change) {
  if (!existsSync(join(root, config.paths.state, 'controls.sqlite'))) return;
  const g = gate(recordPath(root, config.paths.state), config.loops);
  try {
    const run = g.snapshot().runs.find((r) => r.change === change && working(r));
    if (run) throw Error(`${run.agent} is still working on ${change} in run ${run.run}. Wait for its report first`);
  } finally {
    g.close();
  }
}

export function park(root, config, change, reason = '') {
  const { paths } = config;
  if (!validChange(change)) throw Error(USAGE);
  if (reason.length > 200 || /\p{Cc}/u.test(reason)) throw Error('Give the reason as one line of up to 200 characters');
  const known = changeSets(root, paths).active.has(change) || reservations(root, paths).some((c) => c.id === change);
  if (!known) throw Error(`${change} is neither active nor reserved`);
  requireIdle(root, config, change);
  mkdirSync(recordPath(root, paths.state), { recursive: true, mode: 0o700 });
  transaction(ledger(root, paths), (db) => {
    db.exec(TABLE);
    db.prepare('INSERT OR REPLACE INTO parked VALUES (?,?,?)').run(change, reason, Date.now());
  });
  return { parked: change };
}

export function resume(root, config, change) {
  const { paths } = config;
  if (!parkedChanges(root, paths).has(change)) throw Error(`${change} is not parked`);
  return transaction(ledger(root, paths), (db) => {
    // Read inside the transaction, so no claim can take the files meanwhile.
    const claims = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='claims'").get()
      ? db.prepare('SELECT data FROM claims').all().map((r) => JSON.parse(String(r.data))) : [];
    const conflicts = resumeConflicts(roadmaps(root, paths), change, { ...changeSets(root, paths), claims });
    if (conflicts.length) throw Error(`${change} stays parked. It may write the same files as ${conflicts.join(', ')}`);
    db.prepare('DELETE FROM parked WHERE id=?').run(change);
    return { resumed: change };
  });
}

export function main(args) {
  const { root, config } = coordinator();
  let result;
  if (args[0] === '--list' && args.length === 1) result = parkedList(root, config.paths);
  else if (args[0] === '--resume' && args.length === 2) result = resume(root, config, args[1]);
  else if (args.length === 1 || (args.length === 3 && args[1] === '--reason')) result = park(root, config, args[0], args[2]);
  else throw Error(USAGE);
  console.log(JSON.stringify(result, null, 2));
}
