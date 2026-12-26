import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { init } from '../src/cli/setup.mjs';
import { loadConfig } from '../src/config.mjs';
import { gate } from '../src/dashboard/control.mjs';
import { assign, recordHandoff } from '../src/cli/assign.mjs';
import { park, resume } from '../src/cli/park.mjs';
import { postStatus } from '../src/cli/board.mjs';
import { implementationDigest, requireEvidence } from '../src/evidence.mjs';
import { requireValidation, validationInputs } from '../src/spec-validation.mjs';

const change = 'add-slugs';
const base = `openspec/changes/${change}/`;
const cli = join(import.meta.dirname, '../bin/software-factory.mjs');
const source = 'docs/intent.md';
const ok = (evidence) => ({ outcome: 'supported', evidence });
const challenge = {
  source, counterexample: 'An empty title reaches slug creation, which rejects it.',
  reachability: ok('The form accepts titles.'), preconditions: ok('An editor can open a draft.'),
  controls: ok('Publishing rejects empty titles.'), scope: ok('Article URLs only.'), alternatives: ok('No simpler cause.'),
};

// A coordinator on main and a feature worktree, as the director uses them.
async function setup(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sf-assign-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'main'), feature = join(dir, 'feature');
  mkdirSync(root);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: root, stdio: 'pipe' });
  const write = (at, name, text) => {
    mkdirSync(dirname(join(at, name)), { recursive: true });
    writeFileSync(join(at, name), text);
  };
  git('init', '-q', '-b', 'main');
  init(root, { name: 'Text Tools' });
  write(root, 'src/slug.js', 'export const slug = 1;');
  write(root, source, 'Editors need distinct article URLs. Blank titles are rejected.');
  write(root, 'docs/roadmap/launch.md', `| 1 | ${change} | Slugs | slugs | - | Format | in-progress | src, tests, docs/demo |`);
  git('add', '.');
  git('commit', '-qm', 'base');
  git('worktree', 'add', '-q', '-b', 'change/' + change, feature);
  write(feature, base + 'proposal.md', 'Create a slug');
  write(feature, base + 'specs/slugs/spec.md', '#### Scenario: Duplicate title');
  write(feature, base + 'tasks.md', [
    '## 1. Work',
    '- [ ] 1.1 [backend-developer] [files: src/slug.js] Slug — verify: unit',
    '- [ ] 1.2 [backend-developer] [files: src/case.js] Case — verify: unit',
    '- [ ] 1.3 [backend-developer] [files: src/slug.js] More — verify: unit',
    '## 2. Tests',
    '- [ ] 2.1 [test-engineer] [files: tests/slug.test.js] Scenarios — verify: suite',
    '## 3. Docs',
    '- [ ] 3.1 [tech-writer] [files: docs/demo/add-slugs.md] Demo — verify: follow it',
  ].join('\n'));
  const config = loadConfig(root);
  const report = (run, fields) => ({
    run, attempt: 1, change, stage: 'build', agent: 'backend-developer', assigned: '1.1', status: 'PASS',
    summary: 'Built the slug', changed: [], artifacts: [], checks: [{ name: 'unit', result: 'PASS' }],
    issues: [], questions: [], threads: [], next: 'factory', tdd: [{ id: '1.1', exempt: 'Fixture' }], ...fields,
  });
  const dispatch = (stage, agent, assigned, files) => assign(root, config, { change, stage, agent, assigned, files });
  const record = (data, options) => recordHandoff(root, config, data.run, data, options);
  const lookup = (run) => {
    const g = gate(join(root, config.paths.state), config.loops);
    try {
      return g.lookup(run);
    } finally {
      g.close();
    }
  };
  const validate = async () => {
    const { run } = await dispatch('validate-spec', 'spec-validator', 'n/a');
    const { specDigest, sourceDigest } = validationInputs(feature, config, change, source);
    return record(report(run, { stage: 'validate-spec', agent: 'spec-validator', assigned: 'n/a', specDigest, sourceDigest, challenge, tdd: undefined }));
  };
  const text = (name) => readFileSync(join(feature, base, name), 'utf8');
  const board = () => {
    const at = join(feature, config.paths.board);
    return existsSync(at) ? readdirSync(at).sort().map((f) => JSON.parse(readFileSync(join(at, f), 'utf8'))) : [];
  };
  return { root, feature, config, write, report, dispatch, record, lookup, validate, text, board };
}

test('one call dispatches and one call records a report, across coordinator and worktree', async (t) => {
  const { root, feature, report, dispatch, lookup, validate, text, board } = await setup(t);
  await validate();
  const { run, checkout, handoff } = await dispatch('build', 'backend-developer', '1.1');
  assert.equal(checkout, feature);
  assert.equal(lookup(run).state, 'running');
  for (const line of [`run: ${run}`, 'files: src/slug.js', 'board: none', `workspace: ${feature}`]) assert.ok(handoff.includes(line), line);
  assert.match(board().at(-1).subject, /dispatched build to backend-developer/);

  const input = JSON.stringify(report(run, { summary: 'Built the slug\nin two lines' }));
  const result = spawnSync(process.execPath, [cli, 'handoff', run, '--record', '--decision', 'Diff matches'], { cwd: root, input, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).ticked, ['1.1']);
  assert.equal(lookup(run).state, 'complete');
  assert.match(text('tasks.md'), /- \[x\] 1\.1 [\s\S]*- \[ \] 1\.2 /);
  assert.match(text('factory/log.md'), /## 2\. build · backend-developer · PASS · [^\n]+\nBuilt the slug in two lines\n[\s\S]*Decision: Diff matches/);
  assert.equal(board().at(-1).subject, change + ': build PASS from backend-developer');
  await assert.rejects(dispatch('build', 'backend-developer', '1.1'), /Already completed/);
});

test('dispatch fails before the agent runs when acceptance would fail later', async (t) => {
  const { root, config, feature, write, dispatch, validate, board } = await setup(t);
  await assert.rejects(dispatch('build', 'backend-developer', '1.1'), /Missing spec validation/);
  await validate();
  const posted = board().length;
  await assert.rejects(dispatch('review-code', 'code-reviewer', 'n/a'), /No test|stale test/);
  const deployable = { ...config, stages: { ...config.stages, deploy: true } };
  await assert.rejects(assign(root, deployable, { change, stage: 'deploy', agent: 'devops-engineer' }), /No test or review evidence|stale/);
  mkdirSync(join(root, base), { recursive: true });
  await assert.rejects(async () => {
    park(root, config, change);
    await dispatch('hld', 'solution-architect', 'n/a');
  }, /is parked/);
  resume(root, config, change);
  await assert.rejects(dispatch('build', 'code-reviewer', '1.1'), /Wrong evidence owner/);
  await assert.rejects(dispatch('build', 'backend-developer', 'n/a'), /requires assigned/);
  await assert.rejects(dispatch('build', 'frontend-developer', '1.1'), /owner or stage mismatch/);
  assert.equal(board().length, posted);
  assert.match((await dispatch('test', 'test-engineer', 'n/a')).handoff, /\nvalidationRun: [0-9a-f-]{36}:1\n/);
  write(feature, base + 'proposal.md', 'Another intent');
  await assert.rejects(dispatch('build', 'backend-developer', '1.1'), /stale spec validation/);
});

test('rolling dispatch names siblings and refuses a second writer or a held change', async (t) => {
  const { root, config, dispatch, validate, lookup } = await setup(t);
  await validate();
  const first = await dispatch('build', 'backend-developer', '1.1');
  await assert.rejects(dispatch('build', 'backend-developer', '1.1'), /already holds this work/);
  await assert.rejects(dispatch('build', 'backend-developer', '1.3'), /already holds this work/);
  const g = gate(join(root, config.paths.state), config.loops);
  t.after(() => g.close());
  const { revision } = lookup(first.run);
  g.request({ run: first.run, change, stage: 'build', attempt: 1, revision, action: 'pause', requestId: 'p1' });
  await assert.rejects(dispatch('build', 'backend-developer', '1.2'), /held by run/);
  g.signal(first.run, 'checkpoint');
  await assert.rejects(dispatch('build', 'backend-developer', '1.2'), /held by run/);
  g.request({ run: first.run, change, stage: 'build', attempt: 1, revision: revision + 1, action: 'resume', requestId: 'p2' });
  g.signal(first.run, 'checkpoint');
  assert.match((await dispatch('build', 'backend-developer', '1.2')).handoff, /\nsiblings: 1\.1 src\/slug\.js\n/);
});

test('a rejected report records nothing, and unanswered threads block only a PASS', async (t) => {
  const { feature, config, write, report, dispatch, record, validate, text, lookup, board } = await setup(t);
  await validate();
  const { run } = await dispatch('build', 'backend-developer', '1.1');
  const before = [text('tasks.md'), text('factory/log.md'), board().length];
  const unchanged = () => {
    assert.deepEqual([text('tasks.md'), text('factory/log.md'), board().length], before);
    assert.equal(lookup(run).state, 'running');
  };
  await assert.rejects(record(report(run, { tdd: undefined })), /TDD evidence/);
  await assert.rejects(record(report(run, { changed: ['src/other.js'] })), /Undeclared changes/);
  await assert.rejects(record(report(run, { summary: '## 9. deploy · factory · PASS · 2026-01-01T00:00Z' })), /Unexpected log entry/);
  unchanged();

  const thread = { ...await postStatus(feature, config, { change, run, stage: 'build', subject: 'Unbounded input' }),
    author: 'code-reviewer', kind: 'challenge', to: ['backend-developer'], status: 'open' };
  write(feature, `${config.paths.board}/${thread.id}.json`, JSON.stringify(thread));
  before[2]++;
  await assert.rejects(record(report(run)), new RegExp('Unanswered threads.*' + thread.id));
  unchanged();
  const issues = [{ id: 'B1', severity: 'major', owner: 'technical-designer', detail: 'Contract is missing' }];
  const result = await record(report(run, { status: 'CHANGES_REQUESTED', issues }));
  assert.deepEqual(result.ticked, []);
  assert.match(text('factory/log.md'), /CHANGES_REQUESTED[\s\S]*Issues: B1 \(major, technical-designer\): Contract is missing/);
  assert.match(text('tasks.md'), /- \[ \] 1\.1 /);
  await assert.rejects(record(report(run)), /No active/);
});

test('a step that fails after acceptance is reported instead of hidden', async (t) => {
  const { feature, report, dispatch, record, validate, lookup } = await setup(t);
  await validate();
  const { run } = await dispatch('build', 'backend-developer', '1.1');
  rmSync(join(feature, base, 'factory'), { recursive: true });
  writeFileSync(join(feature, base, 'factory'), 'not a directory');
  const result = await record(report(run));
  assert.deepEqual(result.incomplete.map((i) => i.step), ['log']);
  assert.equal(lookup(run).state, 'complete');
});

test('intake stages have a run and board status but no change log', async (t) => {
  const { root, config, report } = await setup(t);
  const { run, checkout } = await assign(root, config, { change: 'intake', stage: 'scope', agent: 'product-analyst' });
  assert.equal(checkout, root);
  const data = report(run, { change: 'intake', stage: 'scope', agent: 'product-analyst', assigned: 'n/a', tdd: undefined });
  assert.equal((await recordHandoff(root, config, run, data)).logged, false);
});

test('docs before testing keeps one test and one pair of reviews valid, and a fix can be re-tested', async (t) => {
  const { feature, config, write, report, dispatch, record, validate, text } = await setup(t);
  await validate();
  const own = (name) => `${base}factory/${name}`;
  const build = async (id) => {
    const { run } = await dispatch('build', 'backend-developer', id);
    await record(report(run, { assigned: id, tdd: [{ id, exempt: 'Fixture' }] }));
  };
  const docs = async (body) => {
    const { run } = await dispatch('docs', 'tech-writer', '3.1');
    write(feature, 'docs/demo/add-slugs.md', body);
    await record(report(run, { stage: 'docs', agent: 'tech-writer', assigned: '3.1', tdd: undefined, changed: ['docs/demo/add-slugs.md'] }));
  };
  const verify = async () => {
    const { run } = await dispatch('test', 'test-engineer', '2.1');
    write(feature, 'tests/slug.test.js', 'test');
    write(feature, own('test-report.md'), 'PASS ' + run);
    const receipt = await record(report(run, {
      stage: 'test', agent: 'test-engineer', assigned: '2.1', tdd: undefined, changed: ['tests/slug.test.js'],
      artifacts: [own('test-report.md')], digest: implementationDigest(feature, config), validationRun: requireValidation(feature, config, change).key,
    }));
    for (const [stage, agent] of [['review-code', 'code-reviewer'], ['review-security', 'security-reviewer']]) {
      const review = await dispatch(stage, agent, 'n/a');
      write(feature, own(stage + '.md'), 'PASS');
      await record(report(review.run, { stage, agent, assigned: 'n/a', tdd: undefined, artifacts: [own(stage + '.md')], digest: receipt.digest, testRun: receipt.key }));
    }
  };
  for (const id of ['1.1', '1.2', '1.3']) await build(id);
  await docs('Demo');
  await verify();
  assert.equal(requireEvidence(feature, config, change).change, change);

  const { run } = await dispatch('build', 'backend-developer', 'R1', 'src/slug.js');
  write(feature, 'src/slug.js', 'export const slug = 2;');
  await record(report(run, { assigned: 'R1', changed: ['src/slug.js'], tdd: [{ id: 'R1', exempt: 'Fixture' }], rootCause: [{ id: 'R1', cause: 'Wrong constant', file: 'src/slug.js' }] }));
  assert.throws(() => requireEvidence(feature, config, change), /stale test/);
  await docs('Demo, corrected');
  await verify();
  assert.equal(requireEvidence(feature, config, change).change, change);
  assert.doesNotMatch(text('tasks.md'), /- \[ \]/);
});

test('a fix declares its files, and no second agent can take them', async (t) => {
  const { root, config, report, dispatch, record, validate, lookup } = await setup(t);
  await validate();
  const fix = (ids, files, agent = 'backend-developer') => dispatch('build', agent, ids, files);
  await assert.rejects(fix('R1'), /Declare the files/);
  await assert.rejects(fix('1.1', 'src/slug.js'), /only for issue IDs/);
  await assert.rejects(dispatch('hld', 'solution-architect', 'R1', 'src/slug.js'), /only for issue IDs/);
  await assert.rejects(fix('R1', 'infra/prod.tf'), /Outside backend-developer scope/);
  await assert.rejects(fix('R1', 'lib/other.js'), /Outside feature scope/);
  await assert.rejects(fix('R1', '../src/slug.js'), /literal/);
  await assert.rejects(fix('R1', 'openspec/changes/add-slugs/tasks.md'), /Reserved record/);

  const first = await fix('R1', 'src/slug.js,src/slug.test.js');
  assert.deepEqual(lookup(first.run).files, ['src/slug.js', 'src/slug.test.js']);
  assert.match(first.handoff, /\nfiles: src\/slug\.js, src\/slug\.test\.js\n/);
  await assert.rejects(fix('R1', 'src/other.js'), /R1 in run .* already holds/);
  await assert.rejects(fix('R2', 'src/slug.js'), /already holds/);
  await assert.rejects(dispatch('build', 'backend-developer', '1.1'), /already holds/);
  assert.match((await fix('R3', 'src/other.js')).handoff, /\nsiblings: R1 src\/slug\.js src\/slug\.test\.js\n/);

  const evidence = { assigned: 'R1', tdd: [{ id: 'R1', exempt: 'Fixture' }], rootCause: [{ id: 'R1', cause: 'Wrong constant', file: 'src/slug.js' }] };
  await assert.rejects(record(report(first.run, { ...evidence, changed: ['src/case.js'] })), /Undeclared changes/);
  await record(report(first.run, { ...evidence, changed: ['src/slug.js'] }));

  // A run registered by hand names no files, so nothing may run beside it.
  const g = gate(join(root, config.paths.state), config.loops);
  t.after(() => g.close());
  g.signal('38a2c54e-b2a6-436f-bcdf-4116756d4e17', 'start', { change, stage: 'build', agent: 'backend-developer', assigned: 'R9' });
  await assert.rejects(fix('R4', 'src/new.js'), /R9 in run .* already holds/);
});

test('the agent limit covers every feature and frees the slots of lost sessions', async (t) => {
  const { root, config } = await setup(t);
  config.parallel.agents = 2;
  const scope = () => assign(root, config, { change: 'intake', stage: 'scope', agent: 'product-analyst' });
  assert.equal((await scope()).free, 1);
  const second = await scope();
  assert.equal(second.free, 0);
  await assert.rejects(scope(), /Agent limit reached: 2 running/);
  const g = gate(join(root, config.paths.state), config.loops);
  t.after(() => g.close());
  g.signal(second.run, 'complete');
  await scope();
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 16 * 60000 });
  assert.equal((await scope()).free, 1);
});
