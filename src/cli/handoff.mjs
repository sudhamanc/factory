import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { execFileSync } from 'node:child_process';
import { validRun } from '../identity.mjs';
import { project, roleIds } from '../config.mjs';
import { gate } from '../dashboard/control.mjs';
import { validateTasks } from '../dispatch.mjs';
import { checkChange, implementationDigest, recordResult, reports, requireEvidence } from '../evidence.mjs';
import { recordValidation, requireValidation, validationInputs } from '../spec-validation.mjs';
import { roadmaps } from './dispatch.mjs';
import { recordPath } from './records.mjs';

const verdicts = ['PASS', 'CHANGES_REQUESTED', 'FAIL', 'BLOCKED'];
const text = (s) => typeof s === 'string' && s.trim().length > 0;
const paths = (items) =>
  Array.isArray(items) && items.every((p) => text(p) && !/[\x00-\x1f\\:]/.test(p) &&
    !posix.isAbsolute(p) && posix.normalize(p) === p && !p.split('/').some((s) => ['.', '..', '.git', ''].includes(s)));

export function validateHandoff(run, data, config) {
  if (!run || run.state !== 'running' || run.pending || run.dispatch) throw Error('No active, unheld assignment');
  if (!data || !validRun(run.run) ||
      ['run', 'change', 'stage', 'agent', 'attempt', 'assigned'].some((field) => data[field] !== run[field]))
    throw Error('Handoff does not match run, attempt, change, stage, agent or assigned IDs');
  checkChange(data.change);
  if ((data.change === 'intake') !== ['brief', 'scope'].includes(data.stage)) throw Error('Wrong intake stage');
  const stageOwners = new Map([
    ['brief', 'solution-architect'], ['scope', 'product-analyst'], ['requirements', 'product-analyst'],
    ['validate-spec', 'spec-validator'], ['hld', 'solution-architect'], ['lld', 'technical-designer'], ['plan', 'delivery-planner'],
    ['threat-model', config.stages.threatModel && 'security-reviewer'],
    ['docs', config.stages.docs && 'tech-writer'], ['deploy', config.stages.deploy && 'devops-engineer'],
    ...Array.from(reports, ([stage, [owner]]) => [stage, owner]),
  ]);
  if (data.stage === 'build'
    ? data.agent !== 'devops-engineer' && !Object.hasOwn(config.developers, data.agent)
    : stageOwners.get(data.stage) !== data.agent) throw Error('Wrong evidence owner or disabled stage');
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
  return data;
}

function checkout(root, change) {
  if (change === 'intake' || !existsSync(join(root, '.git'))) return root;
  const trees = execFileSync('git', ['worktree', 'list', '--porcelain', '-z'], {
    cwd: root, encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const matches = trees.split('\0\0').map((row) => row.split('\0'))
    .filter((fields) => fields.includes('branch refs/heads/change/' + change));
  if (matches.length !== 1 || !matches[0][0].startsWith('worktree ')) throw Error('Expected one feature checkout');
  return matches[0][0].slice(9);
}

function checkTargets(root, config, data) {
  for (const file of [...data.changed, ...data.artifacts]) recordPath(root, file);
  const records = config.paths.changes + '/';
  const allowedReports = new Map([
    ['threat-model', 'threat-model.md'], ['deploy', 'deploy-report.md'],
    ...Array.from(reports, ([stage, [, file]]) => [stage, file]),
  ]);
  const own = allowedReports.get(data.stage);
  const reportPath = own && posix.join(records, data.change, 'factory', own);
  for (const file of data.changed) {
    if (!file.startsWith(records)) continue;
    const prefix = records + data.change + '/';
    if (data.change === 'intake' || !file.startsWith(prefix)) throw Error('Cross-feature write in handoff');
    if (file.startsWith(prefix + 'factory/') && file !== reportPath) throw Error('Report belongs to another role');
  }
  if (data.status !== 'PASS') return;
  if (data.stage === 'build' && data.assigned === 'n/a') throw Error('Build requires assigned tasks or issues');
  if (['review-security', 'review-code'].includes(data.stage)) {
    const ownReport = posix.join(config.paths.changes, data.change, 'factory', reports.get(data.stage)[1]);
    if (data.changed.some((file) => file !== ownReport)) throw Error('Reviewer must change only its own report');
    return;
  }
  if (!['build', 'test', 'docs', 'deploy'].includes(data.stage)) return;
  const ids = data.assigned.split(',').filter((id) => /^\d+\.\d+$/.test(id));
  if (!ids.length) return;
  const file = recordPath(root, config.paths.changes, data.change, 'tasks.md');
  const features = roadmaps(root, config.paths).flatMap((t) => t.changes).filter((f) => f.id === data.change);
  if (features.length !== 1) throw Error('Expected one feature in the roadmap');
  const tasks = validateTasks(readFileSync(file, 'utf8'), config, features[0].writes, {
    change: data.change,
    checkPath: (path) => recordPath(root, path),
  }).flatMap((group) => group.tasks);
  const allowed = new Set();
  for (const id of ids) {
    const task = tasks.find((t) => t.id === id);
    if (!task || task.owner !== data.agent || task.stage !== data.stage) throw Error('Task owner or stage mismatch');
    for (const target of task.targets) allowed.add(target);
  }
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
    const result = validateHandoff(ledger.lookup(expected), data, config);
    const target = checkout(root, result.change);
    checkTargets(target, config, result);
    if (result.stage === 'validate-spec') return recordValidation(target, config, result);
    return recordResult(target, config, result);
  } finally {
    ledger.close();
  }
}

export async function main([run, ...extra]) {
  if (extra.length || !validRun(run) || process.stdin.isTTY) throw Error('Usage: handoff <run-uuid> with JSON on stdin');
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
  const { root, config } = project();
  console.log(JSON.stringify(acceptHandoff(root, config, run, data)));
}

export function validation([op, change, source, ...extra]) {
  if (extra.length || !change || !(op === 'digest' && source || op === 'check' && source === undefined))
    throw Error('Usage: validation digest <change> <source.md> or validation check <change>');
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
