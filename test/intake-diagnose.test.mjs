import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { init } from '../src/cli/setup.mjs';
import { DEFAULTS, loadConfig } from '../src/config.mjs';
import { checkIntake, confirmIntake } from '../src/intake.mjs';
import { diagnose, format, timing } from '../src/diagnose.mjs';
import { render } from '../src/render.mjs';

const BIN = join(import.meta.dirname, '../bin/software-factory.mjs');
const git = (cwd, ...args) =>
  execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@localhost', ...args], { cwd, stdio: 'pipe' });
const cli = (cwd, ...args) =>
  spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: 'utf8', env: { ...process.env, FACTORY_ROOT: '' } });

async function project(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'sf-intake-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  git(root, 'init', '-q');
  init(root, { preset: 'single', name: 'Text Tools' });
  return root;
}

test('intake receipts bind a human confirmation to exact bytes and reach feature worktrees', async (t) => {
  const root = await project(t);
  const doc = 'docs/requirements/text-tools.md';
  await mkdir(join(root, 'docs/requirements'), { recursive: true });
  await writeFile(join(root, doc), '# Text tools\n\nA title of "North   Star" produces "north-star".\n');
  const config = loadConfig(root);
  assert.deepEqual(
    { confirmed: checkIntake(root, config, doc).confirmed, stale: checkIntake(root, config, doc).stale },
    { confirmed: false, stale: false },
  );
  const receipt = confirmIntake(root, config, doc, new Date('2026-12-16T10:00:00Z'));
  assert.equal(receipt.confirmedAt, '2026-12-16T10:00:00.000Z');
  assert.equal(checkIntake(root, config, doc).confirmed, true);

  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'base');
  const feature = join(root, '..', 'feature-' + Date.now());
  t.after(() => rm(feature, { recursive: true, force: true }));
  git(root, 'worktree', 'add', '-q', '-b', 'change/add-slugs', feature);
  assert.equal(checkIntake(feature, config, doc).confirmed, true);

  await writeFile(join(root, doc), '# Text tools\n\nEdited after confirmation.\n');
  assert.deepEqual(
    { confirmed: checkIntake(root, config, doc).confirmed, stale: checkIntake(root, config, doc).stale },
    { confirmed: false, stale: true },
  );
  for (const bad of ['docs/other.md', 'docs/requirements/../x.md', 'docs/requirements/x.txt', '/etc/passwd'])
    assert.throws(() => checkIntake(root, config, bad), /Markdown files under docs\/requirements/);
  await symlink(join(root, 'README.md'), join(root, 'docs/requirements/link.md'));
  assert.throws(() => confirmIntake(root, config, 'docs/requirements/link.md'));

  assert.equal(cli(root, 'intake', 'check', doc).status, 1);
  const confirmed = cli(root, 'intake', 'confirm', doc);
  assert.equal(confirmed.status, 0, confirmed.stderr);
  assert.equal(JSON.parse(cli(root, 'intake', 'check', doc).stdout).confirmed, true);
  assert.equal(cli(root, 'intake', 'approve', doc).status, 1);
});

test('only a person can confirm intake, and requirements stay out of feature writers reach', () => {
  const files = render(import.meta.dirname, DEFAULTS);
  const rule = (resource, effect) =>
    new RegExp(`resource: ${JSON.stringify(resource).replace(/[*]/g, '\\*')}\\n    effect: ${effect}`);
  const factory = files.get('agents/factory.md');
  assert.match(factory, rule('software-factory intake confirm *', 'deny'));
  const lead = files.get('agents/coordinator.md');
  assert.match(lead, rule('software-factory intake confirm *', 'deny'));
  assert.match(lead, /## Requirements intake/);
  assert.match(lead, /## Diagnosing a run/);
  assert.match(files.get('agents/spec-validator.md'), rule('software-factory intake check *', 'allow'));
  assert.match(files.get('agents/spec-validator.md'), /intake check <source>/);
  const developer = files.get('agents/backend-developer.md');
  assert.match(developer, rule('software-factory intake *', 'deny'));
  assert.match(developer, rule('software-factory diagnose *', 'deny'));
  const writer = files.get('agents/tech-writer.md');
  assert.ok(
    writer.indexOf('resource: "docs/requirements/*"\n    effect: deny') >
      writer.indexOf('resource: "docs/*"\n    effect: allow'),
  );
  const analyst = files.get('agents/product-analyst.md');
  assert.ok(
    analyst.indexOf('resource: "docs/requirements/*.md"\n    effect: allow') >
      analyst.indexOf('resource: "docs/requirements/*"\n    effect: deny'),
  );
  assert.match(analyst, /## Mode `intake`/);
  for (const name of ['commands/factory-intake.md', 'commands/factory-diagnose.md']) assert.match(files.get(name), /^agent: coordinator$/m, name);
  assert.match(files.get('commands/factory-intake.md'), /Never run `software-factory intake confirm` yourself/);
});

async function runRecords(root) {
  const base = join(root, 'openspec/changes/add-slugs/factory');
  await mkdir(base, { recursive: true });
  const entry = (n, stage, agent, status) =>
    `## ${n}. ${stage} · ${agent} · ${status} · 2026-12-16T10:0${n}Z\n\n- summary\n`;
  await writeFile(
    join(base, 'log.md'),
    '# Factory log\n\n' +
      [
        entry(1, 'build', 'software-engineer', 'PASS'),
        entry(2, 'test', 'test-engineer', 'FAIL'),
        entry(3, 'test', 'test-engineer', 'FAIL'),
        entry(4, 'test', 'test-engineer', 'FAIL'),
        entry(5, 'review-code', 'code-reviewer', 'BLOCKED'),
      ].join('\n'),
  );
  const board = join(root, '.factory/board/messages');
  await mkdir(board, { recursive: true });
  const message = (id, fields) =>
    writeFile(join(board, id + '.json'), JSON.stringify({ id, change: 'add-slugs', thread: null, ...fields }));
  await message('m-0001', { kind: 'challenge', severity: 'major', owner: 'software-engineer', status: 'open' });
  for (const id of ['m-0002', 'm-0003', 'm-0004', 'm-0005'])
    await message(id, { kind: 'answer', thread: 'm-0001', status: 'n/a' });
  await message('m-0006', { kind: 'status', change: 'other-change', status: 'n/a' });
  const state = join(root, '.factory/state');
  await mkdir(state, { recursive: true });
  const controls = new DatabaseSync(join(state, 'controls.sqlite'));
  controls.exec('CREATE TABLE runs(id TEXT PRIMARY KEY,data TEXT)');
  const run = {
    run: 'fcee2d66-baef-4a51-a967-aec70a261b30',
    change: 'add-slugs',
    stage: 'test',
    agent: 'test-engineer',
    attempt: 2,
    state: 'running',
    assigned: 'n/a',
    time: Date.parse('2026-12-16T10:00:00Z'),
  };
  controls.prepare('INSERT INTO runs VALUES(?,?)').run(run.run, JSON.stringify(run));
  controls.close();
  const evidence = new DatabaseSync(join(state, 'evidence-add-slugs.sqlite'));
  evidence.exec(
    'CREATE TABLE results (key TEXT PRIMARY KEY, stage TEXT, status TEXT, digest TEXT, report TEXT, testRun TEXT)',
  );
  evidence.exec('CREATE TABLE practices (key TEXT, kind TEXT, item TEXT, path TEXT)');
  evidence.prepare('INSERT INTO results VALUES (?,?,?,?,?,?)').run('r1:1', 'build', 'PASS', null, null, null);
  evidence.prepare('INSERT INTO practices VALUES (?,?,?,?)').run('r1:1', 'exempt', '1.1', null);
  evidence.close();
}

test('timing separates run time, idle time and parallelism', () => {
  const at = (stage, started, time, state = 'complete') => ({ stage, state, started: started * 60000, time: time * 60000 });
  const runs = [at('plan', 0, 10), at('build', 14, 34), at('build', 15, 20), at('test', 34, 40), at('docs', 40, 90, 'running')];
  assert.deepEqual(timing(runs), {
    runs: 4, elapsedMinutes: 40, runMinutes: 41, idleMinutes: 4, peakParallel: 2,
    stageMinutes: { plan: 10, build: 25, test: 6 },
  });
  assert.equal(timing([at('docs', 0, 5, 'running')]), null);
});

test('diagnosis cites the records behind every signal', async (t) => {
  const root = await project(t);
  await runRecords(root);
  const config = loadConfig(root);
  const report = diagnose(root, config, 'add-slugs', { now: Date.parse('2026-12-16T11:00:00Z') });
  assert.deepEqual(
    report.timeline.map((e) => [e.n, e.status, e.ref]),
    [
      [1, 'PASS', 'openspec/changes/add-slugs/factory/log.md:3'],
      [2, 'FAIL', 'openspec/changes/add-slugs/factory/log.md:7'],
      [3, 'FAIL', 'openspec/changes/add-slugs/factory/log.md:11'],
      [4, 'FAIL', 'openspec/changes/add-slugs/factory/log.md:15'],
      [5, 'BLOCKED', 'openspec/changes/add-slugs/factory/log.md:19'],
    ],
  );
  const kinds = report.signals.map((s) => s.kind);
  for (const kind of [
    'loop-limit',
    'repeated-work',
    'blocked',
    'retry',
    'stale-run',
    'exemption',
    'exemption-heavy',
    'open-finding',
    'long-thread',
    'validation',
    'evidence',
  ])
    assert.ok(kinds.includes(kind), kind);
  const loop = report.signals.find((s) => s.kind === 'loop-limit');
  assert.equal(loop.detail, '3 build⇄test rework cycles reached the test limit of 3');
  assert.equal(loop.refs.length, 3);
  assert.deepEqual(report.signals.find((s) => s.kind === 'open-finding').refs, ['board:m-0001']);
  assert.match(report.signals.find((s) => s.kind === 'stale-run').detail, /without a heartbeat for 60 minutes/);
  assert.deepEqual(report.counts, { log: 5, runs: 1, results: 1, threads: 1, tdd: 0, exemptions: 1, rootCauses: 0 });
  for (const s of report.signals.filter((s) => !['validation', 'evidence', 'exemption-heavy'].includes(s.kind)))
    assert.ok(s.refs.length, s.kind + ' lacks a citation');
  const text = format(report);
  assert.match(text, /Diagnosis for add-slugs/);
  assert.match(text, /\[loop-limit\] .*log\.md:7/);

  const r = cli(root, 'diagnose', 'add-slugs', '--json');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).change, 'add-slugs');
  assert.equal(cli(root, 'diagnose', 'intake').status, 1);
  assert.equal(cli(root, 'diagnose').status, 1);
  const empty = diagnose(root, config, 'never-started');
  assert.deepEqual([empty.timeline, empty.sources], [[], []]);
});
