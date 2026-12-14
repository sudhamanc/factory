import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmdirSync, symlinkSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { recordPath, reserveMessageId, withLogLock } from '../src/cli/records.mjs';

function fixture(t) {
  const root = mkdtempSync(join(import.meta.dirname, '.record-'));
  t.after(() => {
    for (const name of ['software-factory-board.sqlite', 'state/log-build.sqlite', 'log.md']) {
      const file = join(root, name);
      if (existsSync(file)) unlinkSync(file);
    }
    if (existsSync(join(root, 'state'))) rmdirSync(join(root, 'state'));
    rmdirSync(root);
  });
  return root;
}

function writer(root) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: root });
    let ids;
    worker.once('message', (message) => (ids = message));
    worker.once('error', reject);
    worker.once('exit', (code) => (code ? reject(Error(`Writer exited ${code}`)) : resolve(ids)));
  });
}

if (!isMainThread) {
  const file = join(workerData, 'log.md');
  const ids = [];
  for (let i = 0; i < 12; i++) {
    // Simulate worktrees whose directory scans all found the same maximum.
    ids.push(reserveMessageId(workerData, 10));
    withLogLock(workerData, 'state', 'build', () => {
      const next = existsSync(file) ? readFileSync(file, 'utf8').split('\n').length : 1;
      appendFileSync(file, next + '\n');
    });
  }
  parentPort.postMessage(ids);
} else {
  test('parallel writers reserve distinct board IDs and append consecutive log entries', async (t) => {
    const root = fixture(t);
    const ids = (await Promise.all(Array.from({ length: 4 }, () => writer(root)))).flat();
    const expected = Array.from({ length: 48 }, (_, i) => i + 1);
    assert.deepEqual(ids.sort((a, b) => a - b), expected.map((n) => n + 9));
    assert.deepEqual(readFileSync(join(root, 'log.md'), 'utf8').trim().split('\n').map(Number), expected);
    assert.equal(reserveMessageId(root, 100), 100);
    assert.equal(reserveMessageId(root, 1), 101);
  });

  test('failed writes release their lock and invalid sequences are rejected', (t) => {
    const root = fixture(t);
    assert.throws(() => withLogLock(root, 'state', 'build', () => { throw Error('failed'); }), /failed/);
    assert.equal(withLogLock(root, 'state', 'build', () => 7), 7);
    assert.throws(() => reserveMessageId(root, Infinity), /sequence/);
  });

  test('record paths exclude traversal and linked directories before a write', (t) => {
    const root = fixture(t);
    assert.throws(() => recordPath(root, '../log.md'), /Invalid record path/);
    const link = join(root, 'linked');
    symlinkSync(root, link, 'junction');
    try {
      assert.throws(() => recordPath(root, 'linked', 'log.md'), /Linked record path/);
    } finally {
      unlinkSync(link);
    }
  });
}
