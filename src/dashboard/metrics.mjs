const billable = new Set(['GENERATION', 'EMBEDDING']);
export const categories = ['input', 'output', 'reasoning', 'read', 'write'];
export function counters(sessions) {
  const sum = (k) =>
    sessions.length && sessions.every((s) => Number.isFinite(s[k])) ? sessions.reduce((n, s) => n + s[k], 0) : null;
  return Object.fromEntries([...categories, 'cost'].map((k) => [k, sum(k)]));
}
export function estimate(totals, rates) {
  let usd = 0;
  for (const k of categories) {
    if (!Number.isFinite(totals[k])) return null;
    if (!totals[k]) continue;
    if (!Number.isFinite(rates?.[k]) || rates[k] < 0) return null;
    usd += (totals[k] * rates[k]) / 1e6;
  }
  return Number.isFinite(usd) ? usd : null;
}
export function roleNames(runs, sessions, extra = []) {
  return [
    ...new Set([...runs.map((r) => r.agent), ...sessions.map((s) => s.role), ...extra].filter(Boolean)),
  ].sort();
}

export function usage(observations) {
  const leaves = observations.filter((o) => billable.has(o.type));
  const sum = (k) =>
    leaves.length && leaves.every((o) => Number.isFinite(o[k])) ? leaves.reduce((n, o) => n + o[k], 0) : null;
  return {
    cost: sum('cost'),
    input: sum('input'),
    output: sum('output'),
    priced: leaves.filter((o) => o.cost !== null).length,
    total: leaves.length,
  };
}

export function busy(intervals, from, to) {
  let last = from,
    ms = 0;
  for (const [start, end] of intervals
    .filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e))
    .sort((a, b) => a[0] - b[0])) {
    ms += Math.max(0, Math.min(to, end) - Math.max(last, start));
    last = Math.max(last, end);
  }
  return ms;
}

export function performanceFor(cards, from, to) {
  let completed = 0,
    first = 0,
    known = 0,
    retries = 0;
  const cycles = [];
  for (const c of cards) {
    const seen = new Set();
    for (const e of c.entries) {
      const key = e.stage + ':' + e.agent,
        t = Date.parse(e.ts);
      if (t >= from && t <= to) {
        if (!seen.has(key)) {
          known++;
          if (e.status === 'PASS') first++;
        }
        if (e.stage === 'retry') retries++;
      }
      seen.add(key);
    }
    const end = Date.parse(c.entries.at(-1)?.ts),
      start = Date.parse(c.entries[0]?.ts);
    if (c.archived && end >= from && end <= to) {
      completed++;
      if (end > start) cycles.push(end - start);
    }
  }
  cycles.sort((a, b) => a - b);
  const mid = Math.floor(cycles.length / 2);
  return {
    completed,
    first,
    known,
    retries,
    median: cycles.length ? (cycles[mid] + cycles[Math.floor((cycles.length - 1) / 2)]) / 2 : null,
  };
}

export function workIndex({ cards, runs }) {
  const byId = new Map(cards.map((c) => [c.id, c]));
  const open = runs.filter((r) => r.state !== 'complete');
  const current = Map.groupBy(open.filter((r) => !r.stale), (r) => r.change);
  return { byId, open, current };
}

// The snapshot contains thread summaries and the latest runner checkpoints.
// Keep those distinct from individual stage reports and operator requests.
export function workHistory({ cards, threads, runs, receipts }) {
  const events = [];
  function add(source, change, agent, detail, status, time, target) {
    const ms = typeof time === 'number' ? time : Date.parse(time);
    events.push({ source, change, agent, detail, status, time: Number.isFinite(ms) ? ms : null, target });
  }
  for (const c of cards)
    for (const e of c.entries)
      add('Stage', c.id, e.agent, e.stage, e.status, e.ts, `change/${encodeURIComponent(c.id)}/history`);
  for (const t of threads)
    add('Thread', t.change, t.author, `${t.subject || t.id} · ${t.count} replies`, t.kind, t.ts, 'thread/' + t.key);
  for (const r of runs)
    add(
      'Runner',
      r.change,
      r.agent,
      `${r.stage} · attempt ${r.attempt}`,
      r.stale ? 'Stale' : r.state,
      r.time,
      'run/' + r.run,
    );
  for (const a of receipts)
    add(
      'Operator',
      a.change,
      a.operator,
      `${a.action} · ${a.stage} · attempt ${a.attempt}`,
      a.status,
      a.time,
      'run/' + a.run,
    );
  return events.sort((a, b) => (b.time ?? -Infinity) - (a.time ?? -Infinity));
}

export function historyPage(events, filters) {
  const query = (filters.get('q') || '').trim().toLowerCase();
  const source = filters.get('source');
  const change = filters.get('change');
  const rows = events.filter(
    (e) =>
      (!source || e.source === source) &&
      (!change || e.change === change) &&
      (!query || [e.change, e.detail, e.agent, e.status].join(' ').toLowerCase().includes(query)),
  );
  const size = 50;
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const page = Math.min(pages, Math.max(1, Math.floor(Number(filters.get('page'))) || 1));
  return { page, pages, total: rows.length, items: rows.slice((page - 1) * size, page * size) };
}
