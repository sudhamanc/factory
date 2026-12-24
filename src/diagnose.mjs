// Read-only diagnosis of one feature's factory run, after the evidence-first
// method of Superpowers' diagnosing-superpowers (MIT): every signal cites the
// record it came from, and every number comes from those records.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { posix } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { checkChange, requireEvidence } from './evidence.mjs';
import { requireValidation } from './spec-validation.mjs';
import { recordPath } from './cli/records.mjs';

const ENTRY = /^##\s+(\d+)\.\s+(.+?)\s*·\s*(.+?)\s*·\s*(.+?)\s*·\s*(\S+)\s*$/;
const LEASE = 15 * 60 * 1000;

function changeRecords(root, config, change) {
  const active = posix.join(config.paths.changes, change);
  if (existsSync(recordPath(root, active))) return active;
  const archive = posix.join(config.paths.changes, 'archive');
  if (!existsSync(recordPath(root, archive))) return null;
  const matches = readdirSync(recordPath(root, archive)).filter((d) => d.replace(/^\d{4}-\d{2}-\d{2}-/, '') === change);
  return matches.length === 1 ? posix.join(archive, matches[0]) : null;
}

function logEntries(root, file) {
  if (!existsSync(recordPath(root, file))) return [];
  return readFileSync(recordPath(root, file), 'utf8')
    .split('\n')
    .flatMap((line, i) => {
      const m = ENTRY.exec(line);
      return m ? [{ n: Number(m[1]), stage: m[2], agent: m[3], status: m[4], ts: m[5], ref: `${file}:${i + 1}` }] : [];
    });
}

function rows(file, sql, ...params) {
  if (!existsSync(file)) return [];
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout=2500');
    const table = /FROM (\w+)/.exec(sql)[1];
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table)) return [];
    return db
      .prepare(sql)
      .all(...params)
      .map((r) => ({ ...r }));
  } finally {
    db.close();
  }
}

function boardMessages(roots, config, change) {
  const byId = new Map();
  for (const root of roots) {
    const dir = recordPath(root, config.paths.board);
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      if (!/^m-\d{4,}\.json$/.test(name)) continue;
      try {
        const m = JSON.parse(readFileSync(recordPath(dir, name), 'utf8'));
        if (m?.id && !byId.has(m.id)) byId.set(m.id, m);
      } catch {
        /* unreadable messages are skipped, not trusted */
      }
    }
  }
  const all = [...byId.values()];
  const threadRoots = all.filter((m) => !m.thread && m.change === change);
  const replies = new Map();
  for (const m of all) if (m.thread) replies.set(m.thread, (replies.get(m.thread) || 0) + 1);
  return threadRoots.map((m) => ({
    id: m.id,
    kind: m.kind,
    severity: m.severity ?? null,
    owner: m.owner ?? null,
    status:
      m.status ?? (m.resolved ? 'closed' : ['challenge', 'red-flag', 'question'].includes(m.kind) ? 'open' : 'n/a'),
    replies: replies.get(m.id) || 0,
  }));
}

const attempt = (fn) => {
  try {
    return { ok: true, ...fn() };
  } catch (e) {
    return { ok: false, message: e.message };
  }
};

// Where the time went, from completed runs only. A run lasts from dispatch until
// the director recorded its report, so it includes the wait for the director.
export function timing(runs) {
  const spans = runs
    .filter((r) => r.state === 'complete' && Number.isFinite(r.started) && r.time >= r.started)
    .sort((a, b) => a.started - b.started);
  if (!spans.length) return null;
  const minutes = (ms) => Math.round(ms / 6000) / 10;
  const stages = {};
  let sum = 0, covered = 0, end = spans[0].started, peak = 0;
  for (const s of spans) {
    sum += s.time - s.started;
    stages[s.stage] = (stages[s.stage] || 0) + s.time - s.started;
    covered += Math.max(0, s.time - Math.max(end, s.started));
    end = Math.max(end, s.time);
    peak = Math.max(peak, spans.filter((o) => o.started <= s.started && o.time > s.started).length);
  }
  const elapsed = end - spans[0].started;
  return {
    runs: spans.length,
    elapsedMinutes: minutes(elapsed),
    runMinutes: minutes(sum),
    idleMinutes: minutes(elapsed - covered),
    peakParallel: peak,
    stageMinutes: Object.fromEntries(Object.entries(stages).map(([k, v]) => [k, minutes(v)])),
  };
}

/**
 * Assemble the evidence for one change. `root` is the coordinator. Gate
 * runs live there; the evidence ledger lives in the feature checkout.
 */
export function diagnose(root, config, change, { checkout = root, now = Date.now() } = {}) {
  checkChange(change);
  if (change === 'intake') throw Error('Diagnose a feature change, not intake');
  const records = changeRecords(checkout, config, change) ?? changeRecords(root, config, change);
  const logFile = records && posix.join(records, 'factory', 'log.md');
  const base = records && existsSync(recordPath(checkout, records)) ? checkout : root;
  const timeline = logFile ? logEntries(base, logFile) : [];
  const controls = recordPath(root, config.paths.state, 'controls.sqlite');
  const runs = rows(controls, 'SELECT data FROM runs')
    .map((r) => JSON.parse(String(r.data)))
    .filter((r) => r?.change === change)
    .map(({ run, stage, agent, attempt: n, state, assigned, started, time }) => ({
      run,
      stage,
      agent,
      attempt: n,
      state,
      assigned,
      started,
      time,
    }));
  const ledger = recordPath(checkout, config.paths.state, 'evidence-' + change + '.sqlite');
  const results = rows(ledger, 'SELECT key, stage, status FROM results ORDER BY rowid');
  const practices = rows(ledger, 'SELECT key, kind, item, path FROM practices ORDER BY rowid');
  const threads = boardMessages([...new Set([root, checkout])], config, change);

  const signals = [];
  const add = (kind, detail, refs) => signals.push({ kind, detail, refs });
  const count = (fn) => timeline.filter(fn);
  const limits = [
    ['test', (e) => e.stage === 'test' && e.status === 'FAIL', config.loops.test, 'build⇄test'],
    ['review', (e) => e.stage.startsWith('review-') && e.status === 'CHANGES_REQUESTED', config.loops.review, 'review'],
    [
      'validate-spec',
      (e) => e.stage === 'validate-spec' && e.status === 'CHANGES_REQUESTED',
      config.loops.design,
      'validation',
    ],
  ];
  for (const [name, match, limit, label] of limits) {
    const hits = count(match);
    if (hits.length && hits.length >= limit)
      add(
        'loop-limit',
        `${hits.length} ${label} rework cycles reached the ${name} limit of ${limit}`,
        hits.map((e) => e.ref),
      );
  }
  const pairs = new Map();
  for (const e of timeline) pairs.set(e.stage + ' · ' + e.agent, [...(pairs.get(e.stage + ' · ' + e.agent) || []), e]);
  for (const [pair, entries] of pairs)
    if (entries.length >= 3)
      add(
        'repeated-work',
        `${pair} logged ${entries.length} times`,
        entries.map((e) => e.ref),
      );
  for (const e of count((e) => e.status === 'BLOCKED'))
    add('blocked', `${e.stage} · ${e.agent} returned BLOCKED`, [e.ref]);
  for (const r of runs) {
    if (r.attempt > 1) add('retry', `${r.stage} · ${r.agent} ran ${r.attempt} attempts`, [`run:${r.run}`]);
    if (r.state !== 'complete' && Number.isFinite(r.time) && now - r.time > LEASE)
      add(
        'stale-run',
        `${r.stage} · ${r.agent} is ${r.state} without a heartbeat for ${Math.round((now - r.time) / 60000)} minutes`,
        [`run:${r.run}`],
      );
  }
  const exempt = practices.filter((p) => p.kind === 'exempt');
  const cycles = practices.filter((p) => p.kind === 'tdd');
  if (exempt.length)
    add(
      'exemption',
      `${exempt.length} TDD exemption(s) for ${[...new Set(exempt.map((p) => p.item))].join(', ')}`,
      exempt.map((p) => `evidence:${p.key}`),
    );
  if (exempt.length > cycles.length)
    add('exemption-heavy', `More exemptions (${exempt.length}) than red-green cycles (${cycles.length})`, []);
  for (const t of threads) {
    if (
      ['challenge', 'red-flag'].includes(t.kind) &&
      t.status !== 'closed' &&
      ['blocker', 'major'].includes(t.severity)
    )
      add('open-finding', `${t.severity} ${t.kind} owned by ${t.owner ?? 'unassigned'} is ${t.status}`, [
        `board:${t.id}`,
      ]);
    if (t.replies >= 4) add('long-thread', `${t.kind} thread has ${t.replies} replies`, [`board:${t.id}`]);
  }
  const validation = attempt(() => requireValidation(checkout, config, change));
  const evidence = attempt(() => requireEvidence(checkout, config, change));
  if (!validation.ok) add('validation', validation.message, []);
  if (!evidence.ok) add('evidence', evidence.message, []);

  return {
    change,
    checkout,
    // Only the records that contributed to this change's report.
    sources: [
      timeline.length && logFile,
      runs.length && posix.join(config.paths.state, 'controls.sqlite'),
      (results.length || practices.length) && posix.join(config.paths.state, 'evidence-' + change + '.sqlite'),
      threads.length && config.paths.board,
    ].filter(Boolean),
    counts: {
      log: timeline.length,
      runs: runs.length,
      results: results.length,
      threads: threads.length,
      tdd: cycles.length,
      exemptions: exempt.length,
      rootCauses: practices.filter((p) => p.kind === 'root-cause').length,
    },
    timing: timing(runs),
    timeline,
    runs,
    results,
    signals,
    validation: validation.ok ? 'current' : 'missing or stale',
    evidence: evidence.ok ? 'current' : 'missing or stale',
  };
}

export function format(report) {
  const lines = [
    `Diagnosis for ${report.change}`,
    `Checkout: ${report.checkout}`,
    `Sources: ${report.sources.join(', ') || 'none found'}`,
    '',
  ];
  lines.push('Timeline');
  if (!report.timeline.length) lines.push('  (no factory log entries)');
  for (const e of report.timeline)
    lines.push(`  ${String(e.n).padStart(3)}. ${e.stage} · ${e.agent} · ${e.status} · ${e.ts}  [${e.ref}]`);
  lines.push(
    '',
    `Counts: ${Object.entries(report.counts)
      .map(([k, v]) => `${k} ${v}`)
      .join(', ')}`,
  );
  const t = report.timing;
  if (t)
    lines.push(
      `Time: ${t.elapsedMinutes} min elapsed over ${t.runs} completed runs, ${t.runMinutes} run minutes, ` +
        `${t.idleMinutes} min with no run active, at most ${t.peakParallel} in parallel`,
      `By stage (min): ${Object.entries(t.stageMinutes).map(([k, v]) => `${k} ${v}`).join(', ')}`,
    );
  lines.push(`Validation: ${report.validation}. Evidence: ${report.evidence}.`, '', 'Signals');
  if (!report.signals.length) lines.push('  none');
  for (const s of report.signals)
    lines.push(`  [${s.kind}] ${s.detail}${s.refs.length ? '  ' + s.refs.join(' ') : ''}`);
  return lines.join('\n');
}

export function main(args, { project, featureCheckout }) {
  const json = args.includes('--json');
  const rest = args.filter((a) => a !== '--json');
  if (rest.length !== 1) throw Error('Usage: diagnose <change> [--json]');
  const { root, config } = project();
  let checkout = root;
  try {
    checkout = featureCheckout(root, rest[0]);
  } catch {
    /* archived or never checked out: read the coordinator */
  }
  const report = diagnose(root, config, rest[0], { checkout });
  console.log(json ? JSON.stringify(report, null, 2) : format(report));
}
