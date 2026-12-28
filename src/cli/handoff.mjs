import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { validRun } from '../identity.mjs';
import { project, roleIds } from '../config.mjs';
import { coordinator, worktrees } from '../coordinator.mjs';
import { gate } from '../dashboard/control.mjs';
import { validateTasks } from '../dispatch.mjs';
import { checkChange, implementationDigest, recordResult, reports, requireEvidence } from '../evidence.mjs';
import { acceptSpec, recordValidation, requireValidation, validationInputs } from '../spec-validation.mjs';
import { roadmaps } from '../roadmaps.mjs';
import { recordEntry } from './log.mjs';
import { recordPath } from './records.mjs';
import { requirementsDir } from '../intake.mjs';

const verdicts = ['PASS', 'CHANGES_REQUESTED', 'FAIL', 'BLOCKED'];
const text = (s) => typeof s === 'string' && s.trim().length > 0;
const paths = (items) =>
  Array.isArray(items) && items.every((p) => text(p) && !/[\x00-\x1f\\:]/.test(p) &&
    !posix.isAbsolute(p) && posix.normalize(p) === p && !p.split('/').some((s) => ['.', '..', '.git', ''].includes(s)));
// Evidence strings are short summaries, never pasted logs.
const line = (s) => text(s) && s.length <= 500 && !/[\x00-\x1f\u2028\u2029]/u.test(s);
const isTask = (id) => /^\d+\.\d+$/.test(id);
const only = (entry, keys) => entry && typeof entry === 'object' && !Array.isArray(entry) &&
  Object.keys(entry).every((key) => keys.includes(key));

// A build PASS proves each assigned ID with an observed red-green cycle of a
// changed test, or a stated exemption, and each fixed issue with a root cause.
// The director still judges the claims; this check makes them explicit.
export function checkPracticeEvidence(data, config) {
  if (data.stage !== 'build') return; // Other stages carry no practice evidence.
  const ids = data.assigned === 'n/a' ? [] : data.assigned.split(',');
  const build = data.status === 'PASS';
  const needTdd = build && config.evidence?.tdd;
  if (needTdd || data.tdd !== undefined) {
    if (!Array.isArray(data.tdd) || data.tdd.length > 100) throw Error('Invalid TDD evidence');
    for (const entry of data.tdd) {
      const valid = only(entry, ['id', 'test', 'command', 'red', 'failure', 'green', 'exempt']) && ids.includes(entry.id) && (
        Object.hasOwn(entry, 'exempt')
          ? line(entry.exempt) && Object.keys(entry).length === 2
          : paths([entry.test]) && data.changed.includes(entry.test) && line(entry.command) &&
            entry.red === 'FAIL' && line(entry.failure) && entry.green === 'PASS');
      if (!valid) throw Error('Invalid TDD evidence: each entry names an assigned ID with a red-green cycle of a changed test or an exemption');
    }
    if (needTdd && ids.some((id) => !data.tdd.some((entry) => entry.id === id)))
      throw Error('Build PASS requires TDD evidence for every assigned ID');
  }
  const issues = ids.filter((id) => !isTask(id));
  const needCause = build && config.evidence?.rootCause && issues.length > 0;
  if (needCause || data.rootCause !== undefined) {
    if (!Array.isArray(data.rootCause) || data.rootCause.length > 100) throw Error('Invalid root cause');
    for (const entry of data.rootCause) {
      if (!only(entry, ['id', 'cause', 'file', 'line']) || !issues.includes(entry.id) || !line(entry.cause) ||
          !paths([entry.file]) || (entry.line !== undefined && !(Number.isSafeInteger(entry.line) && entry.line > 0)))
        throw Error('Invalid root cause: each entry names an assigned issue, its cause and a project file');
    }
    if (needCause && issues.some((id) => !data.rootCause.some((entry) => entry.id === id)))
      throw Error('Fix PASS requires a root cause for every assigned issue');
  }
}

// Shared by dispatch and acceptance, so a wrong stage or role fails before the
// agent runs instead of after it reports.
export function checkStage(config, { change, stage, agent }) {
  checkChange(change);
  if ((change === 'intake') !== ['brief', 'scope', 'intake'].includes(stage)) throw Error('Wrong intake stage');
  /** @type {Map<string, string | false>} */
  const stageOwners = new Map(/** @type {[string, string | false][]} */ ([
    ['brief', 'solution-architect'], ['scope', 'product-analyst'], ['intake', 'product-analyst'], ['requirements', 'product-analyst'],
    ['validate-spec', 'spec-validator'], ['hld', 'solution-architect'], ['lld', 'technical-designer'], ['plan', 'delivery-planner'],
    ['threat-model', config.stages.threatModel && 'security-reviewer'],
    ['docs', config.stages.docs && 'tech-writer'], ['deploy', config.stages.deploy && 'devops-engineer'],
    ...Array.from(reports, ([name, [owner]]) => [name, owner]),
  ]));
  if (stage === 'build'
    ? agent !== 'devops-engineer' && !Object.hasOwn(config.developers, agent)
    : stageOwners.get(stage) !== agent) throw Error('Wrong evidence owner or disabled stage');
}

export function validateHandoff(run, data, config) {
  if (!run || run.state !== 'running' || run.pending || run.dispatch) throw Error('No active, unheld assignment');
  if (!data || !validRun(run.run) ||
      ['run', 'change', 'stage', 'agent', 'attempt', 'assigned'].some((field) => data[field] !== run[field]))
    throw Error('Handoff does not match run, attempt, change, stage, agent or assigned IDs');
  checkStage(config, data);
  const owners = new Set(roleIds(config));
  if (!config.stages.docs) owners.delete('tech-writer');
  if (!owners.has(data.agent) || !verdicts.includes(data.status) || !text(data.summary) ||
      data.next !== 'factory' || !Array.isArray(data.threads) ||
      !data.threads.every((id) => typeof id === 'string' && /^m-\d{4,}$/.test(id)) ||
      !paths(data.changed) || !paths(data.artifacts) || !Array.isArray(data.checks) ||
      !data.checks.every((c) => text(c?.name) && ['PASS', 'FAIL', 'SKIP'].includes(c.result)) ||
      !Array.isArray(data.questions) || !data.questions.every(text) || !Array.isArray(data.issues))
    throw Error('Invalid handoff fields or evidence');
  if (data.stage === 'validate-spec' && (data.changed.length || data.artifacts.length || data.assigned !== 'n/a'))
    throw Error('Spec validation is read-only and requires an unassigned review');
  if (data.issues.some((issue) => !text(issue?.id) || !text(issue.detail) || !owners.has(issue.owner) ||
      !['blocker', 'major', 'minor', 'nit'].includes(issue.severity))) throw Error('Invalid finding or owner');
  if (data.status === 'PASS') {
    if (!data.checks.some((c) => c.result === 'PASS') || data.checks.some((c) => c.result === 'FAIL') ||
        data.issues.some((i) => ['major', 'blocker'].includes(i.severity) || i.disposition !== 'advisory'))
      throw Error('PASS requires verification and only advisory minor findings');
    const report = reports.get(data.stage)?.[1];
    if (report && !data.artifacts.includes(posix.join(config.paths.changes, data.change, 'factory', report)))
      throw Error('Required report missing from handoff');
  }
  if (data.status === 'BLOCKED' && !data.questions.length) throw Error('BLOCKED requires a question');
  if (['CHANGES_REQUESTED', 'FAIL'].includes(data.status) && !data.issues.length)
    throw Error('Provide findings and owners');
  checkPracticeEvidence(data, config);
  return data;
}

// The one worktree on branch change/<id>, or the root without Git.
export function featureCheckout(root, change) {
  if (change === 'intake' || !existsSync(join(root, '.git'))) return root;
  const matches = worktrees(root).filter((tree) => tree.branch === 'change/' + change);
  if (matches.length !== 1) throw Error('Expected one feature checkout');
  return matches[0].path;
}

/** The write scope the roadmap reserves for one feature. */
export function featureWrites(root, config, change) {
  const features = roadmaps(root, config.paths).flatMap((t) => t.changes).filter((f) => f.id === change);
  if (features.length !== 1) throw Error('Expected one feature in the roadmap');
  return features[0].writes;
}

export const issueIds = (assigned) => (assigned === 'n/a' ? [] : assigned.split(',').filter((id) => !isTask(id)));

/** The plan entries for the assigned task IDs. Issue IDs have no plan entry. */
export function assignedTasks(root, config, { change, stage, agent, assigned }) {
  const ids = assigned.split(',').filter(isTask);
  if (!ids.length) return [];
  const file = recordPath(root, config.paths.changes, change, 'tasks.md');
  const tasks = validateTasks(readFileSync(file, 'utf8'), config, featureWrites(root, config, change), {
    change,
    checkPath: (path) => recordPath(root, path),
  }).flatMap((group) => group.tasks);
  return ids.map((id) => {
    const task = tasks.find((t) => t.id === id);
    if (!task || task.owner !== agent || task.stage !== stage) throw Error('Task owner or stage mismatch');
    return task;
  });
}

function checkTargets(root, config, data, files = []) {
  for (const file of [...data.changed, ...data.artifacts]) recordPath(root, file);
  for (const { file } of data.rootCause || [])
    if (!lstatSync(recordPath(root, file), { throwIfNoEntry: false })?.isFile()) throw Error('Root cause file not found');
  const records = config.paths.changes + '/';
  const allowedReports = new Map(/** @type {[string, string][]} */ ([
    ['threat-model', 'threat-model.md'], ['deploy', 'deploy-report.md'],
    ...Array.from(reports, ([stage, [, file]]) => [stage, file]),
  ]));
  const own = allowedReports.get(data.stage);
  const reportPath = own && posix.join(records, data.change, 'factory', own);
  for (const file of data.changed) {
    if (!file.startsWith(records)) continue;
    const prefix = records + data.change + '/';
    if (data.change === 'intake' || !file.startsWith(prefix)) throw Error('Cross-feature write in handoff');
    if (file.startsWith(prefix + 'factory/') && file !== reportPath) throw Error('Report belongs to another role');
  }
  if (data.stage === 'intake') {
    // Intake writes only the requirements document a human will confirm.
    const dir = requirementsDir(config) + '/';
    if (data.changed.some((file) => !file.startsWith(dir) || !file.endsWith('.md')))
      throw Error('Intake writes only requirements documents');
    if (data.status === 'PASS' && data.changed.length !== 1) throw Error('Intake PASS writes exactly one requirements document');
  }
  if (data.status !== 'PASS') return;
  if (data.stage === 'build' && data.assigned === 'n/a') throw Error('Build requires assigned tasks or issues');
  if (['review-security', 'review-code'].includes(data.stage)) {
    const ownReport = posix.join(config.paths.changes, data.change, 'factory', reports.get(data.stage)[1]);
    if (data.changed.some((file) => file !== ownReport)) throw Error('Reviewer must change only its own report');
    return;
  }
  if (!['build', 'test', 'docs', 'deploy'].includes(data.stage)) return;
  const tasks = assignedTasks(root, config, data);
  if (!tasks.length && !files.length) return;
  const allowed = new Set([...tasks.flatMap((task) => task.targets), ...files]);
  if (reportPath) allowed.add(reportPath);
  if (data.changed.some((f) => !allowed.has(f))) throw Error('Undeclared changes in handoff');
}

// The expected run comes from the director's dispatch record, never from
// the returned JSON. Read the assigned worktree from Git, not the payload.
export function acceptHandoff(root, config, expected, data) {
  const dir = recordPath(root, config.paths.state);
  recordPath(root, config.paths.state, 'controls.sqlite');
  const ledger = gate(dir, config.loops);
  try {
    const run = ledger.lookup(expected);
    const result = validateHandoff(run, data, config);
    const target = featureCheckout(root, result.change);
    checkTargets(target, config, result, run.files);
    if (result.stage === 'validate-spec') return recordValidation(target, config, result);
    return recordResult(target, config, result);
  } finally {
    ledger.close();
  }
}

export async function main([run, ...args]) {
  const record = args[0] === '--record';
  const decision = record && args[1] === '--decision' ? args[2] : undefined;
  if (args.length !== (decision ? 3 : record ? 1 : 0) || !validRun(run) || process.stdin.isTTY)
    throw Error('Usage: handoff <run-uuid> [--record [--decision "<text>"]] with JSON on stdin');
  let input = '';
  let bytes = 0;
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) {
    bytes += Buffer.byteLength(chunk);
    if (bytes > 65536) throw Error('Handoff exceeds 64 KiB');
    input += chunk;
  }
  let data;
  try {
    data = JSON.parse(input);
  } catch {
    throw Error('Expected one JSON handoff');
  }
  const { root, config } = coordinator();
  if (!record) return console.log(JSON.stringify(acceptHandoff(root, config, run, data)));
  const { recordHandoff } = await import('./assign.mjs');
  const result = await recordHandoff(root, config, run, data, { decision });
  console.log(JSON.stringify(result));
  if (result.incomplete) process.exitCode = 1;
}

/**
 * A person accepts the current spec. Agents are denied this command, and it
 * needs a terminal and a typed answer, so an agent's shell cannot complete it.
 */
export async function acceptValidation(args, { input = process.stdin, output = process.stdout, start = undefined } = {}) {
  const at = args.indexOf('--reason');
  const reason = at < 0 ? undefined : args[at + 1];
  const [change, ...extra] = at < 0 ? args : args.toSpliced(at, 2);
  if (!change || change === 'intake' || extra.length || (at >= 0 && !line(reason)))
    throw Error('Usage: validation accept <change> [--reason "<text>"]');
  checkChange(change);
  if (!input.isTTY || !output.isTTY) throw Error('Only a person can accept a spec. Run this yourself in a terminal');
  const { root, config } = coordinator(start);
  const checkout = featureCheckout(root, change);
  let current;
  try {
    current = requireValidation(checkout, config, change);
  } catch {
    /* nothing valid yet, which is why a person is here */
  }
  if (current) return output.write(`${change} already has a current ${current.accepted ? 'acceptance' : 'validation'}. Nothing to do.\n`);
  output.write(`You are accepting the current proposal and scenarios of ${change} without the validator's PASS.\n` +
    `Read them first: ${posix.join(checkout, config.paths.changes, change)}\nAny later edit to them cancels this.\n`);
  const prompt = createInterface({ input, output });
  try {
    if ((await prompt.question(`Type ${change} to accept: `)).trim() !== change) throw Error('Not accepted. Nothing was recorded');
  } finally {
    prompt.close();
  }
  const receipt = acceptSpec(checkout, config, change);
  recordEntry(checkout, config, {
    change, stage: 'validate-spec', agent: 'human', status: 'PASS',
    summary: 'A person accepted the current spec without a validator PASS.', decision: reason,
  });
  output.write(`Accepted ${change} (${receipt.key}). Its director can continue.\n`);
}

export async function validation([op, change, source, ...extra]) {
  if (op === 'accept') return acceptValidation([change, source, ...extra].filter((arg) => arg !== undefined));
  if (extra.length || !change || !(op === 'digest' && source || op === 'check' && source === undefined))
    throw Error('Usage: validation digest <change> <source.md> | check <change> | accept <change> [--reason "<text>"]');
  const { root, config } = project();
  const result = op === 'digest'
    ? validationInputs(root, config, change, source)
    : requireValidation(root, config, change);
  console.log(JSON.stringify(result));
}

export function evidence([op, change, ...extra]) {
  if (!['digest', 'check'].includes(op) || extra.length) throw Error('Usage: evidence digest|check <change>');
  checkChange(change);
  const { root, config } = project();
  console.log(JSON.stringify(op === 'digest' ? { change, digest: implementationDigest(root, config) }
    : requireEvidence(root, config, change)));
}
