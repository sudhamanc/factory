import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { boardScope, threadRows } from '../src/cli/board.mjs';
import { gate, checkpoint } from '../src/dashboard/control.mjs';

const change = 'add-' + 'x'.repeat(76);
const run = randomUUID();
const agent = 'software-engineer';

function ledger(t, loops) {
  const dir = mkdtempSync(join(import.meta.dirname, '.run-'));
  const db = gate(dir, loops);
  t.after(() => {
    db.close();
    const file = join(dir, 'controls.sqlite');
    if (existsSync(file)) unlinkSync(file);
    rmdirSync(dir);
  });
  return db;
}

test('board inboxes isolate siblings, same-role sessions and explicitly forwarded threads', () => {
  const first = { change, run, assignment: '1.1' };
  const messages = [
    { ...first, id: 'm-0001', kind: 'challenge', to: [agent] },
    { ...first, id: 'm-0002', kind: 'question', owner: agent, assignment: '1.2' },
    { ...first, id: 'm-0003', kind: 'question', to: [agent], run: randomUUID() },
    { ...first, id: 'm-0004', kind: 'question', to: [agent], change: 'different' },
    { id: 'm-0005', change, kind: 'question', to: [agent] },
    { ...first, id: 'm-0006', kind: 'review-request', to: [agent], resolved: true },
    { ...first, id: 'm-0007', kind: 'question', to: ['another-agent'] },
  ];
  const reply = boardScope({}, messages[0]);
  assert.deepEqual(reply, first);
  messages.push({ ...reply, id: 'm-0008', thread: 'm-0001', kind: 'answer' });
  const inbox = (scope) => threadRows(messages, { ...scope, open: true, to: agent });
  assert.deepEqual(inbox(first).map((row) => [row.id, row.replies]), [['m-0001', 1]]);
  assert.deepEqual(inbox({ change, run }).map((row) => row.id), ['m-0001', 'm-0002']);
  assert.deepEqual(inbox({ change }).map((row) => row.id), ['m-0001', 'm-0002', 'm-0003', 'm-0005']);
  assert.throws(() => boardScope({ run: randomUUID() }, messages[0]), /reroute/);
  assert.throws(() => boardScope({ change, run: true }), /Invalid/);
  assert.throws(() => boardScope({ change, run: 'not-a-uuid' }), /Invalid/);
  assert.throws(() => boardScope({ change: change + 'x', run }), /Invalid/);
  assert.equal(boardScope({ change: 'intake', run }).run, run);
  assert.throws(() => boardScope({ assignment: '1.1' }), /--change/);
});

test('standalone run IDs keep long change IDs and exact assignments intact', (t) => {
  const g = ledger(t);
  const fields = { change, agent, stage: 'review-security', assigned: '1.1,review-2' };
  const first = g.signal(run, 'start', fields);
  assert.equal(first.run, run);
  assert.deepEqual(g.lookup(run), first);
  const other = randomUUID();
  g.signal(other, 'start', { ...fields, assigned: '1.2' });
  g.signal(other, 'complete');
  assert.equal(g.lookup(run).state, 'running');
  assert.equal(g.lookup(other).assigned, '1.2');
  assert.equal(g.lookup(randomUUID()), null);
  assert.throws(() => g.signal(randomUUID(), 'start', { ...fields, change: change + 'x' }), /invalid/);
  for (const assigned of ['1.1,1.1', '1.1, 1.2', '1.1\nrun: other', '', true]) {
    assert.throws(() => g.signal(randomUUID(), 'start', { ...fields, assigned }), /invalid/);
  }
  assert.equal(g.signal(randomUUID(), 'start', { change: 'intake', agent, stage: 'brief' }).assigned, 'n/a');
});

test('controller, checkpoint and dashboard enforce configured retry budgets together', async (t) => {
  const g = ledger(t, { test: 0, review: 1 });
  g.signal(run, 'start', { agent, change, stage: 'test' });
  const failed = g.signal(run, 'failed');
  assert.equal(g.request({ ...failed, requestId: randomUUID(), action: 'retry' }).status, 'rejected');
  assert.equal((await checkpoint(g, run, () => assert.fail('retry must stay disabled'))).state, 'failed');
  const review = randomUUID();
  g.signal(review, 'start', { agent, change, stage: 'review-code' });
  const request = { ...g.signal(review, 'failed'), requestId: randomUUID(), action: 'retry' };
  assert.equal(g.request(request).status, 'requested');
  const retry = await checkpoint(g, review, () => assert.fail('unexpected wait'));
  g.signal(review, 'dispatched', { id: retry.dispatch });
  g.signal(review, 'failed');
  assert.ok(g.snapshot().runs.every((r) => !r.actions.includes('retry')));
});

test('long change ID and run survive tracing without extending untrusted role or stage fields', {
  skip: !process.features.typescript,
}, async () => {
  const { parseHandoff } = await import('../plugin/handoff.ts');
  const { createRunTracer } = await import('../plugin/runs.ts');
  const text = ['FACTORY HANDOFF', 'change: ' + change, 'stage: review-security', 'role: ' + agent, 'run: ' + run].join('\n');
  assert.equal(parseHandoff(text).run, run);
  assert.equal(parseHandoff(text.replace(change, change + 'a')), null);
  assert.equal(parseHandoff(text.replace(agent, 'x'.repeat(65))), null);
  assert.equal(parseHandoff(text.replace(run, 'not-a-uuid')), null);
  const seen = [];
  const tracer = createRunTracer({
    createTraceId: async () => 'trace',
    environment: 'test',
    tracer: {
      openStageSegment: () => ({ end() {} }),
      openChild: (_, { metadata }) => {
        seen.push(metadata);
        return { end() {} };
      },
    },
  });
  await tracer.onChildSessionCreated({ sessionID: 'child', parentID: 'parent', handoffText: text });
  await tracer.shutdown();
  assert.deepEqual(seen, [{ change, stage: 'review-security', role: agent, sessionID: 'child', run }]);
});
