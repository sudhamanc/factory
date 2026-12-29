import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { catalog, priceProvider } from '../src/dashboard/prices.mjs';
import { costOf, matchModel } from '../src/dashboard/metrics.mjs';

const entry = (id, prompt, completion, more = {}, snapshot = id) => ({ id, canonical_slug: snapshot, pricing: { prompt, completion, ...more } });
const body = {
  data: [
    entry('anthropic/claude-opus-5.5', '0.000004', '0.00002', { input_cache_read: '0.0000002', input_cache_write: '0.000005' }, 'anthropic/claude-opus-5.5-20260921'),
    entry('anthropic/claude-opus-5.5:batch', '0.000002', '0.00001'),
    entry('~anthropic/claude-opus-latest', '0.000004', '0.00002'),
    entry('openai/gpt-5.5', '0.000005', '0.00003', { overrides: [{ min_prompt_tokens: 272000, prompt: '0.00001' }] }),
    entry('one/shared-name', '0.000001', '0.000001'),
    entry('two/shared-name', '0.000002', '0.000002'),
    entry('openrouter/auto', '-1', '-1'),
    entry('bad id', '0.1', '0.1'),
  ],
};

test('Prices become USD per million, and variable or malformed entries are dropped', () => {
  const models = catalog(body);
  assert.equal(models.length, 6);
  assert.deepEqual(models[0].rates, { input: 4, output: 20, reasoning: 20, read: 0.2, write: 5 });
  assert.deepEqual([models[3].tiered, models[3].rates.read], [true, null]);
  assert.throws(() => catalog({ data: [] }));
  assert.throws(() => catalog({ error: 'x' }));
});

test('Only an exact model name gets a price', () => {
  const id = (model) => matchModel(model, catalog(body))?.id;
  assert.equal(id('anthropic/claude-opus-5-5'), 'anthropic/claude-opus-5.5');
  assert.equal(id('anthropic/claude-opus-5-5-20260921'), 'anthropic/claude-opus-5.5');
  assert.equal(id('openrouter/anthropic/claude-opus-5.5:batch'), 'anthropic/claude-opus-5.5:batch');
  assert.equal(id('opencode/gpt-5.5'), 'openai/gpt-5.5');
  for (const other of ['anthropic/claude-opus-5-5-20250101', 'anthropic/claude-opus-5', 'anthropic/claude-opus-latest', 'my-gateway/gpt-5.5', 'opencode/shared-name', 'openrouter/openrouter/auto', 'unknown'])
    assert.equal(id(other), undefined, other);
});

test('Sessions without a price are counted and never priced at zero', () => {
  const models = catalog(body);
  const priceOf = (m) => matchModel(m, models);
  const s = { model: 'anthropic/claude-opus-5-5', input: 1e6, output: 1e6, reasoning: 1e6, read: 1e6, write: 1e6 };
  assert.deepEqual(costOf([s], priceOf), { usd: 49.2, priced: 1, total: 1 });
  assert.deepEqual(costOf([s, { ...s, model: 'local/demo' }], priceOf), { usd: 49.2, priced: 1, total: 2 });
  assert.deepEqual(costOf([{ ...s, model: 'local/demo' }], priceOf), { usd: null, priced: 0, total: 1 });
  // OpenRouter lists no cache price for this model, so cached tokens leave it unpriced.
  assert.equal(costOf([{ ...s, model: 'openai/gpt-5.5' }], priceOf).usd, null);
});

test('The last price list survives restarts and outages', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'prices-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const offline = async () => { throw Error('offline'); };
  assert.deepEqual(await priceProvider(dir, offline)(), { models: [], asOf: null, stale: true });
  let reads = 0;
  const online = priceProvider(dir, async () => (reads++, body));
  const [one] = await Promise.all([online(), online()]);
  assert.equal(one.stale, false);
  await online();
  assert.equal(reads, 1);
  assert.equal((await priceProvider(dir, offline)()).models.length, 6);
  const file = join(dir, 'openrouter-prices.json');
  await writeFile(file, JSON.stringify({ ...JSON.parse(await readFile(file, 'utf8')), asOf: 1 }));
  const old = await priceProvider(dir, offline)();
  assert.deepEqual([old.models.length, old.stale], [6, true]);
});
