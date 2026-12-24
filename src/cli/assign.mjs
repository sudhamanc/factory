// One coordinator call per side of a handoff. `assign` replaces the separate
// gate, inbox and board commands before a dispatch, and `handoff --record`
// replaces those after a report. Each step keeps its own check.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { project } from '../config.mjs';
import { checkpoint, gate } from '../dashboard/control.mjs';
import { requireTest } from '../evidence.mjs';
import { requireValidation } from '../spec-validation.mjs';
import { addressedTo, loadMessages, postStatus, threadRows } from './board.mjs';
import { acceptHandoff, assignedTasks, checkStage, featureCheckout, validateHandoff } from './handoff.mjs';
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

// Rolling dispatch starts writers while others still work in the checkout.
// Refuse a second writer for a task or file that a registered run holds.
function siblings(checkout, config, runs, tasks) {
  const held = [];
  for (const r of runs.filter((r) => r.state === 'running' && r.stage === 'build')) {
    for (const task of assignedTasks(checkout, config, r)) {
      if (tasks.some((t) => t.id === task.id || t.targets.some((a) => task.targets.some((b) => collide(a, b)))))
        throw Error(`Task ${task.id} in run ${r.run} already holds this work. Reconcile that run first`);
      held.push(`${task.id} ${task.targets.join(' ')}`);
    }
  }
  return held;
}

export async function assign(root, config, { change, stage, agent, assigned = 'n/a' }) {
  checkStage(config, { change, stage, agent });
  if (stage === 'build' && assigned === 'n/a') throw Error('Build requires assigned tasks or issues');
  const checkout = featureCheckout(root, change);
  // Acceptance needs these receipts. Fail now rather than after the agent ran.
  const parents = {};
  if (!['brief', 'scope', 'intake', 'requirements', 'validate-spec'].includes(stage)) {
    const { key } = requireValidation(checkout, config, change);
    if (stage === 'test') parents.validationRun = key;
    if (stage.startsWith('review-')) Object.assign(parents, requireTest(checkout, config, change));
  }
  const tasks = assignedTasks(checkout, config, { change, stage, agent, assigned });
  const done = tasks.filter((t) => t.done);
  if (done.length) throw Error('Already completed: ' + done.map((t) => t.id).join(', '));

  const ledger = openGate(root, config);
  try {
    const { runs, receipts } = ledger.snapshot();
    const own = runs.filter((r) => r.change === change);
    checkHolds(own, receipts);
    const held = stage === 'build' ? siblings(checkout, config, own, tasks) : [];
    const messages = await loadMessages(recordPath(checkout, config.paths.board));
    const threads = threadRows(messages, { open: true, to: agent, change })
      .filter((m) => !m.run)
      .map(({ id, kind, severity, subject }) => ({ id, kind, severity, subject }));
    const run = randomUUID();
    ledger.signal(run, 'start', { change, stage, agent, assigned });
    const status = await postStatus(checkout, config, {
      change, run, stage, subject: `${change}: dispatched ${stage} to ${agent}`, body: `Assigned: ${assigned}`,
    });
    const handoff = [
      'FACTORY HANDOFF',
      `change: ${change}`,
      `run: ${run}`,
      'attempt: 1',
      `assigned: ${assigned}`,
      `stage: ${stage}`,
      `role: ${agent}`,
      ...(tasks.length ? [`files: ${[...new Set(tasks.flatMap((t) => t.targets))].join(', ')}`] : []),
      ...(held.length ? [`siblings: ${held.join('; ')}`] : []),
      ...Object.entries(parents).map(([key, value]) => `${key}: ${value}`),
      `board: ${threads.map((t) => t.id).join(', ') || 'none'}`,
      `workspace: ${checkout}`,
    ].join('\n');
    return { run, checkout, status: status.id, threads, handoff };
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
      change, stage, agent, status, summary,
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

export async function main([change, stage, agent, assigned, ...extra]) {
  if (!agent || extra.length) throw Error('Usage: assign <change|intake> <stage> <agent> [assigned IDs]');
  const { root, config } = project();
  console.log(JSON.stringify(await assign(root, config, { change, stage, agent, assigned }), null, 2));
}
