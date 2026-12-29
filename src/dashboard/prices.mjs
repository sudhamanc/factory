import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// The public price list. This request carries no key and nothing about the project.
const URL = 'https://openrouter.ai/api/v1/models';
const DAY = 24 * 3600000;
const RETRY = 5 * 60000;
const LIMIT = 20 * 1024 * 1024;

// OpenRouter quotes strings in USD per token. A negative price means it varies by request.
function perMillion(value) {
  if (typeof value !== 'string' || !/^\d+(?:\.\d+)?(?:e-?\d+)?$/i.test(value)) return null;
  const n = Number(value) * 1e6;
  return Number.isFinite(n) ? Number(n.toPrecision(12)) : null;
}

/** Keep only the ids and token prices the dashboard uses. */
export function catalog(body) {
  if (!Array.isArray(body?.data)) throw Error('Unexpected price list');
  const models = [];
  for (const m of body.data) {
    if (typeof m?.id !== 'string' || !/^~?[\w.-]+\/[\w.:-]{1,120}$/.test(m.id)) continue;
    const p = m.pricing || {};
    const input = perMillion(p.prompt), output = perMillion(p.completion);
    if (input === null || output === null) continue;
    models.push({
      id: m.id,
      snapshot: typeof m.canonical_slug === 'string' ? m.canonical_slug : '',
      tiered: Array.isArray(p.overrides) && p.overrides.length > 0,
      rates: {
        input,
        output,
        reasoning: perMillion(p.internal_reasoning) ?? output,
        read: perMillion(p.input_cache_read),
        write: perMillion(p.input_cache_write),
      },
    });
  }
  if (!models.length) throw Error('Empty price list');
  return models;
}

async function download() {
  const response = await fetch(URL, { redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw Error('Price list unavailable');
  const text = await response.text();
  if (text.length > LIMIT) throw Error('Price list too large');
  return JSON.parse(text);
}

/** Prices refresh once a day. The last good list stays on disk, so estimates also work offline. */
export function priceProvider(dir, read = download) {
  const file = join(dir, 'openrouter-prices.json');
  let last, pending, failed = 0;
  async function load() {
    if (!last)
      last = await readFile(file, 'utf8')
        .then(JSON.parse)
        .then((saved) => (Array.isArray(saved.models) && Number.isFinite(saved.asOf) ? saved : undefined))
        .catch(() => undefined);
    if (last && Date.now() - last.asOf < DAY) return;
    if (Date.now() - failed < RETRY) return;
    try {
      last = { models: catalog(await read()), asOf: Date.now() };
    } catch {
      failed = Date.now();
      return;
    }
    // A read-only project still gets prices for this run.
    await mkdir(dir, { recursive: true, mode: 0o700 })
      .then(() => writeFile(file + '.tmp', JSON.stringify(last)))
      .then(() => rename(file + '.tmp', file))
      .catch(() => {});
  }
  return async () => {
    pending ??= load().finally(() => (pending = null));
    await pending;
    if (!last) return { models: [], asOf: null, stale: true };
    return { ...last, stale: Date.now() - last.asOf >= DAY };
  };
}
