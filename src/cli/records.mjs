import { lstatSync, mkdirSync } from 'node:fs';
import { join, relative, resolve, isAbsolute, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// Reject symlinks even when their targets do not exist yet. Project paths
// come from the checkout, and must not redirect writes beyond that checkout.
export function recordPath(root, ...parts) {
  const file = resolve(root, ...parts);
  const rel = relative(root, file);
  if (!rel || isAbsolute(rel) || rel.split(sep)[0] === '..') throw Error('Invalid record path');
  let current = root;
  for (const part of rel.split(sep)) {
    current = join(current, part);
    const entry = lstatSync(current, { throwIfNoEntry: false });
    if (!entry) break;
    if (entry.isSymbolicLink() || (entry.isFile() && entry.nlink > 1)) throw Error('Linked record path');
  }
  return file;
}

// Keep callbacks synchronous. A second caller must never block the event loop
// while the first is awaiting I/O inside its transaction.
export function transaction(file, write) {
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA busy_timeout=5000; BEGIN IMMEDIATE');
    const result = write(db);
    if (typeof result?.then === 'function') throw Error('Record transactions must be synchronous');
    db.exec('COMMIT');
    return result;
  } finally {
    db.close(); // SQLite rolls back an outstanding transaction on close.
  }
}

// All linked worktrees share this directory. A reservation survives branch
// removal or an interrupted writer. Gaps are harmless, duplicate IDs are not.
export function reserveMessageId(commonDir, minimum) {
  if (!Number.isSafeInteger(minimum) || minimum < 1) throw Error('Invalid board sequence');
  return transaction(recordPath(commonDir, 'software-factory-board.sqlite'), (db) => {
    db.exec('CREATE TABLE IF NOT EXISTS board (id INTEGER PRIMARY KEY, last INTEGER NOT NULL)');
    const previous = db.prepare('SELECT last FROM board WHERE id = 1').get()?.last ?? 0;
    const next = Math.max(minimum, Number(previous) + 1);
    if (!Number.isSafeInteger(next)) throw Error('Board sequence exhausted');
    db.prepare('INSERT OR REPLACE INTO board VALUES (1, ?)').run(next);
    return next;
  });
}

export function withLogLock(root, state, change, write) {
  const dir = recordPath(root, state);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return transaction(recordPath(dir, `log-${change}.sqlite`), write);
}
