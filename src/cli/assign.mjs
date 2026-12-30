// One coordinator call per side of a handoff. `assign` replaces the separate
// gate, inbox and board commands before a dispatch, and `handoff --record`
// replaces those after a report. Each step keeps its own check.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { loadConfig } from '../config.mjs';
import { coordinator, readLink } from '../coordinator.mjs';
import { checkpoint, gate, working } from '../dashboard/control.mjs';
import { fixTargets } from '../dispatch.mjs';
import { requireEvidence, requireTest } from '../evidence.mjs';
import { requireValidation } from '../spec-validation.mjs';
import { addressedTo, loadMessages, postStatus, threadRows } from './board.mjs';
import { acceptHandoff, assignedTasks, checkStage, featureCheckout, featureWrites, issueIds, validateHandoff } from './handoff.mjs';
import { assignedModel } from './model.mjs';
import { parkedChanges } from './park.mjs';
import { checkEntry, recordEntry } from './log.mjs';
import { recordPath, withLogLock } from './records.mjs';

const oneLine = (text) => text.replace(/\s+/g, ' ').trim();
const within = (a, b) => a === b || a.startsWith(b + '/');
const collide = (a, b) => within(a.toLowerCase(), b.toLowerCase()) || within(b.toLowerCase(), a.toLowerCase());

function openGate(root, config) {
  recordPath(root, config.paths.state, 'controls.sqlite');
  return gate(recordPath(root, config.paths.state), config.loops);
}

// A pause on any run holds the whole change until the person resumes it.
function checkHolds(runs, receipts) {
  for (const r of runs) {
    const requested = r.pending && receipts.find((a) => a.requestId === r.pending)?.action === 'pause';
    if (r.state === 'paused' || requested) throw Error(`Change is held by run ${r.run}. Run \`gate wait ${r.run}\` first`);
  }
}

// These stages write project files. Every ID they are assigned needs a file list.
const WRITERS = ['build', 'test', 'docs'];

// Work as {id, targets}: planned tasks, plus the fixed issues with the files
// declared for them.
function work(checkout, config, run) {
  const issues = issueIds(run.assigned);
  return [
    ...assignedTasks(checkout, config, run),
    ...issues.map((id) => ({ id, targets: run.files ?? null })),
  ];
}

// Rolling dispatch starts writers while others still work in the checkout.
// Refuse a second writer for a task, issue or file that a registered run holds.
function siblings(checkout, config, runs, own) {
  const held = [];
  for (const r of runs.filter((r) => r.state === 'running' && WRITERS.includes(r.stage))) {
    for (const item of work(checkout, config, r)) {
      // A run registered without files could touch anything, so it is exclusive.
      if (own.some((o) => o.id === item.id || !item.targets || o.targets.some((a) => item.targets.some((b) => collide(a, b)))))
        throw Error(`${item.id} in run ${r.run} already holds this work. Reconcile that run first`);
      held.push(`${item.id} ${(item.targets || ['unknown files']).join(' ')}`);
    }
  }
  return held;
}

export async function assign(root, config, { change, stage, agent, assigned = 'n/a', files = undefined }) {
  checkStage(config, { change, stage, agent });
  if (stage === 'build' && assigned === 'n/a') throw Error('Build requires assigned tasks or issues');
  if (parkedChanges(root, config.paths).has(change)) throw Error(`${change} is parked. Run \`park --resume ${change}\` first`);
  const checkout = featureCheckout(root, change);
  // Acceptance needs these receipts. Fail now rather than after the agent ran.
  const parents = {};
  if (!['brief', 'scope', 'intake', 'requirements', 'validate-spec'].includes(stage)) {
    const { key } = requireValidation(checkout, config, change);
    if (stage === 'test') parents.validationRun = key;
    // A deployment may run without a person, so its evidence is checked here.
    if (stage === 'deploy') requireEvidence(checkout, config, change);
    if (stage.startsWith('review-')) Object.assign(parents, requireTest(checkout, config, change));
  }
  const tasks = assignedTasks(checkout, config, { change, stage, agent, assigned });
  // Tests and docs run again after a fix, so their ticked tasks stay assignable.
  // Completed build work changes only through an issue ID.
  const done = ['test', 'docs'].includes(stage) ? [] : tasks.filter((t) => t.done);
  if (done.length) throw Error('Already completed: ' + done.map((t) => t.id).join(', '));

  const fixes = WRITERS.includes(stage) && issueIds(assigned).length > 0;
  if (fixes && !files) throw Error('Declare the files each fix may change with --files <a,b>, including its tests');
  if (files && !fixes) throw Error('Use --files only for issue IDs in build, test or docs. Tasks take their files from the plan');
  const declared = fixes
    ? fixTargets(files, config, featureWrites(checkout, config, change), {
      stage, agent, assigned, change, checkPath: (path) => recordPath(checkout, path),
    })
    : [];

  const ledger = openGate(root, config);
  try {
    const { runs, receipts } = ledger.snapshot();
    const own = runs.filter((r) => r.change === change);
    checkHolds(own, receipts);
    const held = WRITERS.includes(stage) ? siblings(checkout, config, own, work(checkout, config, { change, stage, agent, assigned, files: declared })) : [];
    const messages = await loadMessages(recordPath(checkout, config.paths.board));
    const threads = threadRows(messages, { open: true, to: agent, change })
      .filter((m) => !m.run)
      .map(({ id, kind, severity, subject }) => ({ id, kind, severity, subject }));
    const run = randomUUID();
    const limit = config.parallel.agents;
    // The checkout's own configuration decides a role's model.
    const local = checkout === root ? config : loadConfig(checkout);
    const model = assignedModel(local, checkout === root ? null : readLink(checkout, local), agent);
    ledger.signal(run, 'start', { change, stage, agent, assigned, files: declared, limit, model });
    const status = await postStatus(checkout, config, {
      change, run, stage, subject: `${change}: dispatched ${stage} to ${agent}`, body: `Assigned: ${assigned}`,
    });
    const targets = [...new Set([...tasks.flatMap((t) => t.targets), ...declared])];
    const handoff = [
      'FACTORY HANDOFF',
      `change: ${change}`,
      `run: ${run}`,
      'attempt: 1',
      `assigned: ${assigned}`,
      `stage: ${stage}`,
      `role: ${agent}`,
      ...(targets.length ? [`files: ${targets.join(', ')}`] : []),
      ...(held.length ? [`siblings: ${held.join('; ')}`] : []),
      ...Object.entries(parents).map(([key, value]) => `${key}: ${value}`),
      `board: ${threads.map((t) => t.id).join(', ') || 'none'}`,
      `workspace: ${checkout}`,
    ].join('\n');
    const free = Math.max(0, limit - ledger.snapshot().runs.filter(working).length);
    return { run, checkout, status: status.id, threads, free, handoff };
  } finally {
    ledger.close();
  }
}

// Threads sent to this run that its agent never answered in any way.
function unanswered(messages, { run, change, agent }) {
  return threadRows(messages, { open: true, to: agent, change, run }).filter(
    (m) => m.status === 'open' && m.author !== agent && addressedTo(m, agent) &&
      !messages.some((reply) => reply.thread === m.id && reply.author === agent),
  );
}

function tick(root, config, change, ids) {
  const file = recordPath(root, config.paths.changes, change, 'tasks.md');
  withLogLock(root, config.paths.state, change, () => {
    const text = readFileSync(file, 'utf8');
    const next = text.replace(/^- \[ \] (\d+\.\d+)(?= )/gm, (line, id) => (ids.includes(id) ? `- [x] ${id}` : line));
    if (next !== text) writeFileSync(file, next);
  });
}

/**
 * Validate and record a report the director has already judged. Nothing is
 * written unless every check passes. A later failure is reported by step, so
 * the director finishes those steps and never submits the same report twice.
 */
export async function recordHandoff(root, config, run, data, { decision = undefined } = {}) {
  const ledger = openGate(root, config);
  try {
    if (!ledger.lookup(run)) throw Error('No active, unheld assignment');
    if (ledger.lookup(run).state !== 'failed') await checkpoint(ledger, run);
    validateHandoff(ledger.lookup(run), data, config);
    const { change, stage, agent, status } = data;
    const checkout = featureCheckout(root, change);
    if (status === 'PASS') {
      const missing = unanswered(await loadMessages(recordPath(checkout, config.paths.board)), data);
      if (missing.length) throw Error('Unanswered threads for this run: ' + missing.map((m) => m.id).join(', '));
    }
    const summary = oneLine(data.summary);
    const entry = {
      change, stage, agent, status, summary, model: ledger.lookup(run).model,
      artifacts: data.artifacts.join(', ') || undefined,
      issues: data.issues.map((i) => oneLine(`${i.id} (${i.severity}, ${i.owner}): ${i.detail}`)).join('; ') || undefined,
      decision: decision && oneLine(decision),
    };
    // Scope and brief have no change to log to. Requirements may fail before creating it.
    const logged = change !== 'intake' && existsSync(recordPath(checkout, config.paths.changes, change));
    if (logged) checkEntry(entry);
    const ticked = status === 'PASS'
      ? assignedTasks(checkout, config, data).map((task) => task.id)
      : [];

    const receipt = acceptHandoff(root, config, run, data);
    const steps = {
      log: () => logged && recordEntry(checkout, config, entry),
      tasks: () => ticked.length && tick(checkout, config, change, ticked),
      board: () => postStatus(checkout, config, { change, run, stage, subject: `${change}: ${stage} ${status} from ${agent}`, body: summary }),
      complete: () => ledger.signal(run, 'complete'),
    };
    const incomplete = [];
    for (const [step, action] of Object.entries(steps)) {
      try {
        await action();
      } catch (e) {
        incomplete.push({ step, error: e.message });
      }
    }
    return { ...receipt, logged, ticked, ...(incomplete.length ? { incomplete } : {}) };
  } finally {
    ledger.close();
  }
}

export async function main(args) {
  const at = args.indexOf('--files');
  const files = at < 0 ? undefined : args[at + 1];
  const [change, stage, agent, assigned, ...extra] = at < 0 ? args : args.toSpliced(at, 2);
  if (!agent || extra.length || (at >= 0 && !files))
    throw Error('Usage: assign <change|intake> <stage> <agent> [assigned IDs] [--files <a,b>]');
  const { root, config } = coordinator();
  console.log(JSON.stringify(await assign(root, config, { change, stage, agent, assigned, files }), null, 2));
}
