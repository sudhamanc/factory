import test from 'node:test';
import assert from 'node:assert/strict';
import { ago, byFreshness, featureFreshness, runFreshness, sessionFreshness, threadFreshness } from '../src/dashboard/freshness.mjs';

const now = Date.parse('2026-12-20T12:00:00Z');
const MINUTE = 60000, HOUR = 60 * MINUTE;
const before = (ms) => now - ms;
const iso = (ms) => new Date(now - ms).toISOString();
const run = { run: 'r1', change: 'cart', agent: 'builder', state: 'running', stale: true, actions: [] };
const session = { role: 'builder', change: 'cart', state: 'Running', updated: before(5000) };

test('A run turns stale after 15 silent minutes unless its session still runs', () => {
  const level = (r, sessions) => runFreshness({ ...run, ...r }, sessions, now).level;
  assert.equal(level({ stale: false, time: before(20000) }), 'live');
  assert.equal(level({ time: before(14 * MINUTE) }), 'recent');
  assert.equal(level({ time: before(16 * MINUTE) }), 'stale');
  assert.equal(level({ time: before(3 * HOUR) }, [session]), 'live');
  assert.equal(level({ time: before(3 * HOUR) }, [{ ...session, change: 'other' }]), 'stale');
  // The session may belong to this run, so neither live nor stale can be claimed.
  assert.equal(level({ time: before(3 * HOUR) }, [{ ...session, change: null }]), 'unknown');
  assert.equal(level({ time: undefined }), 'unknown');
});

test('Work that waits for a person never turns stale', () => {
  const old = before(90 * 24 * HOUR);
  assert.equal(runFreshness({ ...run, state: 'paused', time: old }, [], now).level, 'waiting');
  assert.equal(threadFreshness({ yours: true, open: true, ts: iso(90 * 24 * HOUR) }, now).level, 'waiting');
  const card = { id: 'cart', state: 'Blocked', status: 'BLOCKED', ts: iso(90 * 24 * HOUR) };
  assert.equal(featureFreshness(card, {}, now).level, 'waiting');
  assert.equal(featureFreshness({ ...card, status: 'FAIL' }, {}, now).level, 'stale');
  assert.equal(featureFreshness({ ...card, status: 'FAIL' }, { threads: [{ yours: true, ts: card.ts }] }, now).level, 'waiting');
});

test('Feature age uses its latest recorded activity and stays unknown without one', () => {
  const card = { id: 'cart', state: 'In progress', ts: iso(48 * HOUR), entries: [] };
  assert.equal(featureFreshness(card, {}, now).level, 'stale');
  assert.equal(featureFreshness(card, { threads: [{ ts: iso(HOUR) }] }, now).level, 'recent');
  assert.equal(featureFreshness(card, { sessions: [session] }, now).level, 'live');
  // A commit in another checkout says nothing about this feature.
  assert.equal(featureFreshness({ ...card, wt: 'main', commit: iso(HOUR) }, {}, now).level, 'stale');
  assert.equal(featureFreshness({ ...card, wt: 'change/cart', commit: iso(HOUR) }, {}, now).level, 'recent');
  assert.equal(featureFreshness({ id: 'cart', state: 'In progress' }, {}, now).level, 'unknown');
  assert.equal(featureFreshness({ id: 'cart', state: 'Ready to start' }, {}, now).level, 'idle');
  assert.equal(featureFreshness({ ...card, state: 'Parked' }, {}, now).level, 'idle');
  assert.equal(featureFreshness({ ...card, archived: true }, {}, now).level, 'done');
});

test('Settled threads and sessions, order and ages', () => {
  assert.equal(threadFreshness({ open: false, ts: iso(99 * HOUR) }, now).level, 'done');
  assert.equal(threadFreshness({ open: true, ts: iso(25 * HOUR) }, now).level, 'stale');
  assert.equal(sessionFreshness({ state: 'Idle', updated: before(25 * HOUR) }, now).level, 'stale');
  assert.equal(sessionFreshness({ state: 'Running', updated: before(25 * HOUR) }, now).level, 'live');
  const order = [{ level: 'stale', at: 9 }, { level: 'recent', at: 1 }, { level: 'recent', at: 2 }, { level: 'live', at: null }];
  assert.deepEqual(order.sort(byFreshness).map((f) => [f.level, f.at]), [['live', null], ['recent', 2], ['recent', 1], ['stale', 9]]);
  assert.deepEqual([null, NaN, before(1000), before(5 * MINUTE), before(47 * HOUR), before(72 * HOUR)].map((at) => ago(at, now)),
    ['time unknown', 'time unknown', 'just now', '5 min ago', '47 h ago', '3 days ago']);
});
