import test from 'node:test';
import assert from 'node:assert/strict';
import { historyPage, workHistory, workIndex } from '../src/dashboard/metrics.mjs';

const run = { run: 'r1', change: 'billing', agent: 'builder', stage: 'build', attempt: 1, state: 'running', time: 4000 };
const data = {
  cards: [
    { id: 'billing', entries: [] },
    {
      id: 'cart',
      archived: true,
      entries: [
        { ts: 'unknown', stage: 'build', status: 'FAIL', agent: 'builder' },
        { ts: '1970-01-01T00:00:02Z', stage: 'build', status: 'PASS', agent: 'builder' },
      ],
    },
  ],
  runs: [
    run,
    { ...run, run: 'r2', agent: 'reviewer', stage: 'review', state: 'paused', time: 5000 },
    { ...run, run: 'r3', stale: true, time: 1000 },
    { ...run, run: 'r4', state: 'complete', time: 3000 },
  ],
  threads: [{ key: 'k1', author: 'human', kind: 'review', subject: 'Scope', count: 1, ts: '1970-01-01T00:00:06Z' }],
  receipts: [{ ...run, action: 'retry', operator: 'human', status: 'requested', time: 7000 }],
};

test('all fresh parallel runners remain visible while stale and completed runs stay distinguishable', () => {
  const { open, current, byId } = workIndex(data);
  assert.equal(byId.get('cart').archived, true);
  assert.deepEqual(open.map((r) => r.run), ['r1', 'r2', 'r3']);
  assert.deepEqual(current.get('billing').map((r) => r.agent), ['builder', 'reviewer']);
});

test('history merges all record sources, including archived retries and unknown timestamps', () => {
  const events = workHistory(data);
  assert.deepEqual(events.map((e) => e.time), [7000, 6000, 5000, 4000, 3000, 2000, 1000, null]);
  assert.equal(events[0].source, 'Operator');
  assert.equal(events[1].target, 'thread/k1');
  assert.equal(events[6].status, 'Stale');
  const page = historyPage(events, new URLSearchParams('change=cart&source=Stage&q=fail'));
  assert.equal(page.total, 1);
  assert.equal(page.items[0].target, 'change/cart/history');
});

test('history limits rendering to 50 records per page and clamps invalid pages', () => {
  const events = Array.from({ length: 51 }, (_, i) => ({ change: 'feature-' + i }));
  const first = historyPage(events, new URLSearchParams('page=-1'));
  const last = historyPage(events, new URLSearchParams('page=999'));
  assert.equal(first.items.length, 50);
  assert.equal(last.page, 2);
  assert.deepEqual(last.items, [{ change: 'feature-50' }]);
  assert.equal(historyPage([], new URLSearchParams('page=abc')).page, 1);
});
