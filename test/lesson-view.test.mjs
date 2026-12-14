import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { DEFAULTS } from '../src/config.mjs';
import { board } from '../src/dashboard/server.mjs';
import { saveLesson } from '../src/lessons.mjs';

test('lessons are session-protected, read-only and independent of snapshot polling', async (t) => {
  const root = mkdtempSync(join(import.meta.dirname, '.lesson-view-'));
  const paths = { ...DEFAULTS.paths, state: 'state', board: 'board' };
  const config = { ...DEFAULTS, paths };
  const target = join(root, 'board', 'm-0001.json');
  const evidence = join(root, 'test.md');
  const ledger = join(root, 'state', 'lessons.sqlite');
  mkdirSync(join(root, 'board'));
  const server = board(root, config, null, null);
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    for (const file of [target, evidence, ledger, join(root, 'state', 'controls.sqlite')]) unlinkSync(file);
    for (const dir of ['state', 'board', '']) rmdirSync(join(root, dir));
  });
  const now = new Date().toISOString();
  const review = {
    id: 'm-0001', kind: 'challenge', change: 'add-export', author: 'code-reviewer',
    ts: now, subject: 'Check empty input', body: 'private discussion', refs: ['test.md'],
    owner: 'backend-developer', status: 'closed', resolved: true,
    verifiedBy: 'code-reviewer', resolvedBy: 'code-reviewer', verifiedTs: now, closedTs: now,
  };
  writeFileSync(target, JSON.stringify(review));
  writeFileSync(evidence, 'private artifact');
  saveLesson(root, config, {
    change: review.change, role: review.owner, evidence: 'test.md', thread: review.id,
    cue: 'Empty input', action: 'Test the empty response',
  });
  const previous = readFileSync(ledger);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port;
  const endpoint = url + '/api/lessons';
  const html = await (await fetch(url)).text();
  const headers = { 'x-board-session': html.match(/name="session" content="([^"]+)/)[1] };
  assert.equal((await fetch(endpoint)).status, 401);
  const post = { ...headers, origin: url, 'content-type': 'application/json' };
  assert.equal((await fetch(endpoint, { method: 'POST', headers: post, body: '{}' })).status, 404);
  assert.equal((await fetch(endpoint, { headers: { ...headers, origin: 'https://example.org' } })).status, 403);
  const snapshot = await (await fetch(url + '/api/snapshot', { headers })).json();
  assert.ok(Array.isArray(snapshot.cards));
  assert.doesNotMatch(JSON.stringify(snapshot), /Test the empty response/);
  const response = await fetch(endpoint, { headers });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const data = await response.json();
  assert.equal(data.items[0].status, 'shadow');
  assert.equal(data.items[0].reviewer, 'code-reviewer');
  assert.equal(data.items[0].action, 'Test the empty response');
  assert.doesNotMatch(JSON.stringify(data), /private artifact|private discussion|threadHash/);

  writeFileSync(target, JSON.stringify({ ...review, status: 'open', resolved: false }));
  const fresh = await (await fetch(endpoint, { headers })).json();
  assert.equal(fresh.items[0].status, 'retracted');
  assert.ok(fresh.items[0].reason);
  assert.deepEqual(readFileSync(ledger), previous);
});
