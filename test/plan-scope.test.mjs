import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULTS } from '../src/config.mjs';
import { buildTasks, features, validateTasks } from '../src/dispatch.mjs';
import { rows } from '../src/dashboard/plan.mjs';

const change = 'add-search';
const report = (stage) => 'openspec/changes/' + change + '/factory/' + stage + '-report.md';
const config = {
  ...DEFAULTS,
  stages: { ...DEFAULTS.stages, deploy: true },
  deployment: { target: 'demo', deploy: 'example-install demo', teardown: 'example-remove demo' },
};
const scope = 'src, tests/search, docs/demo/add-search.md, infra';
const plan = [
  '## 1. Implementation',
  '- [ ] 1.1 [backend-developer] [files: src/index.js] Index — verify: unit test',
  '## 2. Tests',
  '- [ ] 2.1 [test-engineer] [files: tests/search/run.js, ' + report('test') + '] Verify scenarios — verify: report',
  '## 3. Docs',
  '- [ ] 3.1 [tech-writer] [files: docs/demo/add-search.md] Demo — verify: follow steps',
  '## 4. Deploy',
  '- [ ] 4.1 [devops-engineer] [files: ' + report('deploy') + '] Release — verify: smoke tests',
].join('\n');

function select(text = plan, project = config) {
  return buildTasks(text, project, scope, 1, { change });
}

test('validate every target, including completed work, but launch only build assignments', () => {
  const checked = [];
  const groups = validateTasks(plan, config, scope, { change, checkPath: (path) => checked.push(path) });
  assert.deepEqual(groups.flatMap((g) => g.tasks.map((t) => t.stage)), ['build', 'test', 'docs', 'deploy']);
  assert.deepEqual(checked, ['src/index.js', 'tests/search/run.js', report('test'), 'docs/demo/add-search.md', report('deploy')]);
  assert.deepEqual(select().ready, [{ id: '1.1', owner: 'backend-developer', targets: ['src/index.js'] }]);
  assert.deepEqual(select(plan.replace('[ ] 1.1', '[x] 1.1')).ready, []);
  assert.throws(() => select(plan.replace('[ ] 3.1', '[x] 3.1').replace('docs/demo/add-search.md', 'docs/other.md')), /feature scope/);
});

test('out-of-scope later tasks fail before even the first build task can run', () => {
  const cases = [
    ['tests/search/run.js', 'src/production.js', /test-engineer scope/],
    ['tests/search/run.js', 'tests/another/run.js', /feature scope/],
    ['docs/demo/add-search.md', 'src/unrelated.js', /tech-writer scope/],
    ['docs/demo/add-search.md', 'docs/another-page.md', /feature scope/],
    [report('deploy'), 'src/app.js', /devops-engineer scope/],
    [report('deploy'), 'scripts/outside.sh', /feature scope/],
    ['[devops-engineer]', '[backend-developer]', /deployment task/],
    ['[files: docs/demo/add-search.md] ', '', /Missing files/],
    ['verify: report', 'report', /verification/],
    ['verify: smoke tests', 'smoke tests', /verification/],
  ];
  for (const [from, to, error] of cases) assert.throws(() => select(plan.replace(from, to)), error);
  assert.throws(() => select(plan, DEFAULTS), /deployment task/);
  assert.throws(() => select(plan, { ...config, stages: { ...config.stages, docs: false } }), /owner/);
});

test('only an exact own-change report can be declared outside the feature reservation', () => {
  for (const path of [report('deploy'), report('test').replace(change, 'add-orders'), report('test').replace('test-report', 'log')])
    assert.throws(() => select(plan.replace(report('test'), path)), /Reserved record/);
  const blocked = plan.replace('docs/demo/add-search.md', 'docs/roadmap/launch.md');
  assert.throws(() => buildTasks(blocked, config, '-', 4, { change }), /Reserved record/);
  assert.throws(() => buildTasks(plan, config, scope, 4, {
    change,
    checkPath: (file) => {
      if (file === report('deploy')) throw Error('Linked record path');
    },
  }), /Linked record/);
});

test('the shared changelog requires one explicit integration task while the architecture brief stays protected', () => {
  const release = '## 1. Docs\n- [ ] 1.1 [tech-writer] [files: CHANGELOG.md] Release notes — verify: one entry';
  assert.deepEqual(buildTasks(release, config, 'CHANGELOG.md').ready, []);
  const duplicate = release + '\n' + release.split('\n')[1].replace('1.1', '1.2');
  assert.throws(() => buildTasks(duplicate, config, 'CHANGELOG.md'), /one integration writer/);
  assert.throws(() => buildTasks(release, config, '-'), /one integration writer/);
  const brief = release.replace('CHANGELOG.md', 'docs/architecture/brief.md');
  assert.throws(() => buildTasks(brief, config, 'docs'), /Reserved record/);
});

test('per-feature docs run together, shared release notes cannot be claimed twice', () => {
  const plan = (first, second) => [
    '| 1 | add-orders | Orders | orders | - | Buy | planned | ' + first + ' |',
    '| 2 | add-search | Search | search | - | Find | planned | ' + second + ' |',
  ].join('\n');
  const preview = (text, claims = []) => features([{ name: 'launch', changes: rows(text, 'launch') }], 'launch', { claims });
  const a = 'docs/demo/add-orders.md', b = 'docs/demo/add-search.md';
  assert.equal(preview(plan(a, b)).ready.length, 2);
  const shared = plan(a + ', CHANGELOG.md', b + ', CHANGELOG.md');
  const batch = preview(shared);
  assert.equal(batch.ready.length, 1);
  assert.match(batch.waiting[0].reason, /Shared/);
  assert.equal(preview(shared, batch.ready).ready.length, 0);
});
