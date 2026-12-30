import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, mkdtempSync, writeFileSync, rmdirSync, unlinkSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { features, buildTasks, checkRoadmap } from '../src/dispatch.mjs';
import { dispatch, reservations, verifyBranch } from '../src/cli/dispatch.mjs';
import { rows } from '../src/dashboard/plan.mjs';
import { project } from '../src/dashboard/state.mjs';
import { DEFAULTS, PRACTICES } from '../src/config.mjs';
import { render } from '../src/render.mjs';

const roadmap = [
  '| 1 | add-api | API | api | - | demo | planned | src/api, package.json |',
  '| 2 | add-ui | UI | ui | - | demo | planned | web |',
  '| 3 | add-app | App | app | - | demo | planned | src/API/other.js |',
  '| 4 | add-other | Other | api | - | demo | planned | src/other |',
  '| 5 | add-search | Search | search | 1, 2 | demo | planned | src/search |',
].join('\n');
const track = (text = roadmap) => ({ name: 'launch', changes: rows(text, 'launch') });
const plan = (text, options) => features([track(text)], 'launch', options);

test('ready work excludes path and capability collisions, dependencies and overflow', () => {
  const result = plan();
  assert.deepEqual(result.ready.map((c) => c.id), ['add-api', 'add-ui']);
  assert.deepEqual(result.waiting.map((c) => c.id), ['add-app', 'add-other', 'add-search']);
  assert.equal(plan(roadmap, { limit: 1 }).ready.length, 1);
  assert.equal(plan(roadmap, { claims: result.ready }).ready.length, 0);
  assert.equal(plan(roadmap.replace('src/api, package.json', '-')).ready.length, 1);
  assert.throws(() => plan(roadmap, { limit: Infinity }), /limit/);
});

test('require integration and archive evidence and reject invalid dependencies', () => {
  const text = roadmap.replace('planned', 'done').replace('planned', 'done');
  const archived = new Set(['add-api', 'add-ui']);
  assert.ok(plan(text).waiting.some((r) => r.id === 'add-search'));
  assert.ok(plan(text, { archived }).ready.some((r) => r.id === 'add-search'));
  for (const dep of ['5', '99999999999999999-99999999999999999', 'missing', '9 (independent)']) {
    const result = plan(roadmap.replace('1, 2', dep));
    assert.match(result.waiting.at(-1).reason, /cycle|range|reference/);
  }
  assert.match(plan(roadmap.replace('src/api', '../outside')).waiting[0].reason, /Invalid/);
});

test('the roadmap check names every row that limits parallel work', () => {
  const check = (text, options) => checkRoadmap([track(text)], 'launch', options);
  const clean = check(roadmap);
  assert.equal(clean.ok, true);
  assert.deepEqual(clean.conflicts, [
    { on: 'src/api', features: ['add-api', 'add-app'] },
    { on: 'capability api', features: ['add-api', 'add-other'] },
  ]);
  const problem = (text, options) => check(text, options).problems.map((p) => [p.id, p.problem]);
  assert.match(problem(roadmap.replace('| web |', '| - |'))[0].join(), /add-ui,No Writes/);
  assert.match(problem(roadmap.replace('| web |', '| web/** |'))[0].join(), /add-ui,Invalid Writes/);
  assert.match(problem(roadmap.replace('| ui |', '| User Login |'))[0].join(), /add-ui,Capabilities/);
  assert.match(problem(roadmap, { active: new Set(['old']) })[0].join(), /old,Active change in no roadmap/);
  assert.deepEqual(problem(roadmap, { active: new Set(['old']), parked: new Set(['old']) }), []);
  assert.deepEqual(check(roadmap.replace('| web |', '| exclusive |')).exclusive, ['add-ui']);
});

test('exclusive rows wait for independent work and parked changes block nothing', () => {
  const alone = roadmap.replace('src/api, package.json', 'exclusive');
  assert.deepEqual(plan(alone).ready.map((c) => c.id), ['add-ui', 'add-app', 'add-other']);
  assert.match(plan(alone).waiting.find((c) => c.id === 'add-api').reason, /Runs alone, after add-ui/);
  const active = new Set(['old']);
  assert.equal(plan(roadmap, { active }).ready.length, 0);
  assert.match(plan(roadmap, { active }).waiting[0].reason, /old: active, but in no roadmap/);
  assert.equal(plan(roadmap, { active, parked: active }).ready.length, 2);
  // A parked claim frees its files as well as its slot.
  const parked = new Set(['add-api']);
  const next = plan(roadmap, { claims: plan().ready, parked });
  assert.deepEqual(next.ready.map((c) => c.id), ['add-app', 'add-other']);
  assert.equal(next.waiting.find((c) => c.id === 'add-api').reason, 'Parked');
});

const tasks = [
  '## 1. Domain (parallel)',
  '- [ ] 1.1 [backend-developer] [files: src/a.js] A — verify: unit',
  '- [ ] 1.2 [backend-developer] [files: src/b.js] B — verify: unit',
  '- [ ] 1.3 [backend-developer] [files: src/a.js] C — verify: unit',
  '## 2. UI (parallel)',
  '- [ ] 2.1 [frontend-developer] [files: web/ui.js] UI — verify: unit',
  '## 3. Integration',
  '- [ ] 3.1 [backend-developer] [files: src/int.js] Join — verify: integration',
  '## 4. Tests',
  '- [ ] 4.1 [test-engineer] [files: src/a.test.js] Final tests — verify: suite',
].join('\n');

test('build batches split one role, defer conflicts and enforce group barriers', () => {
  const result = buildTasks(tasks, DEFAULTS, 'src, web');
  assert.deepEqual(result.ready.map((r) => r.id), ['1.1', '1.2', '2.1']);
  assert.deepEqual(result.deferred, ['1.3']);
  assert.equal(buildTasks(tasks, DEFAULTS, 'src, web', 1).ready.length, 1);
  assert.equal(buildTasks(tasks.replaceAll('[ ]', '[x]'), DEFAULTS).ready.length, 0);
  assert.throws(() => buildTasks(tasks.replace('src/a.js', 'web/a.js'), DEFAULTS), /owner|backend/);
  assert.throws(() => buildTasks(tasks, DEFAULTS, 'src'), /feature scope/);
  assert.throws(() => buildTasks(tasks.replace('1.2', '1.1'), DEFAULTS), /Duplicate/);
  assert.throws(() => buildTasks(tasks.replace('backend-developer', 'factory'), DEFAULTS), /owner/);
  assert.throws(() => buildTasks(tasks.replace('src/a.js', 'src/../a.js'), DEFAULTS), /relative/);
});

test('rolling selection refills around running work without breaking order or file ownership', () => {
  const next = (text, running, limit) => buildTasks(text, DEFAULTS, 'src, web', limit, { running });
  // 1.2 finished first: refill now, while 1.1 still holds its file and group.
  const text = tasks.replace('[ ] 1.2', '[x] 1.2');
  assert.deepEqual(next(text, ['1.1']), { ready: [{ id: '2.1', owner: 'frontend-developer', targets: ['web/ui.js'] }], deferred: ['1.3'] });
  assert.deepEqual(next(text, ['1.1', '2.1']).ready, []);
  assert.deepEqual(next(text.replace('[ ] 1.1', '[x] 1.1'), ['2.1']).ready.map((r) => r.id), ['1.3']);
  // A running task that was just checked off no longer holds anything.
  assert.deepEqual(next(text.replace('[ ] 1.1', '[x] 1.1'), ['1.1', '2.1']).ready.map((r) => r.id), ['1.3']);
  assert.throws(() => next(text, ['9.9']), /Unknown running/);
  assert.throws(() => next(text, ['4.1']), /Unknown running/);
});

test('[after: ...] replaces the group barrier for one task and validates its references', () => {
  const plan = [
    '## 1. Contracts',
    '- [ ] 1.1 [backend-developer] [files: src/contract.js] Contract — verify: unit',
    '- [ ] 1.2 [backend-developer] [files: src/slow.js] Slow — verify: unit',
    '## 2. Domain',
    '- [ ] 2.1 [backend-developer] [files: src/domain.js] [after: 1.1] Domain — verify: unit',
    '- [ ] 2.2 [backend-developer] [files: src/plain.js] Plain — verify: unit',
    '## 3. UI',
    '- [ ] 3.1 [frontend-developer] [files: web/ui.js] [after: -] UI — verify: unit',
    '- [ ] 3.2 [backend-developer] [files: src/plain.js] [after: -] Same file — verify: unit',
    '## 4. Tests',
    '- [ ] 4.1 [test-engineer] [files: src/a.test.js] Tests — verify: suite',
  ].join('\n');
  const ids = (text, running) => {
    const { ready, deferred } = buildTasks(text, DEFAULTS, 'src, web', 8, { running });
    return [ready.map((r) => r.id), deferred];
  };
  // 3.2 shares a file with the earlier 2.2, so it waits even with [after: -].
  assert.deepEqual(ids(plan), [['1.1', '1.2', '3.1'], ['2.1', '3.2']]);
  // 2.1 starts once 1.1 is done, while 1.2 still blocks the unannotated 2.2.
  assert.deepEqual(ids(plan.replace('[ ] 1.1', '[x] 1.1'), ['1.2', '3.1']), [['2.1'], ['3.2']]);
  for (const bad of ['[after: 2.2]', '[after: 2.1]', '[after: 9.9]', '[after: ]', '[after:1.1]'])
    assert.throws(() => buildTasks(plan.replace('[after: 1.1]', bad), DEFAULTS), /after/);
  assert.throws(() => buildTasks(plan.replace('src/a.test.js]', 'src/a.test.js] [after: 1.1]'), DEFAULTS), /after/);
});

test('features waiting for a person keep their files but free their slot', () => {
  const at = (status) => plan(roadmap.replace('planned', status), { limit: 1 });
  for (const status of ['review', 'blocked', 'integrating']) {
    assert.deepEqual(at(status).ready.map((c) => c.id), ['add-ui'], status);
    assert.match(at(status).waiting.find((c) => c.id === 'add-app').reason, /scope with add-api/);
  }
  assert.deepEqual(at('in-progress').ready, []);
});

test('claims persist across retries, surface on the dashboard and release exactly once', (t) => {
  const root = mkdtempSync(join(import.meta.dirname, '.dispatch-'));
  const dirs = new Set(), files = [];
  const dir = (path) => {
    if (path === root || dirs.has(path)) return;
    dir(dirname(path));
    mkdirSync(path);
    dirs.add(path);
  };
  function put(rel, content) {
    const file = join(root, rel);
    dir(dirname(file));
    writeFileSync(file, content, { flag: 'wx' });
    files.push(file);
  }
  const config = { ...DEFAULTS, openspec: 'openspec' };
  t.after(() => {
    const db = join(root, config.paths.state, 'dispatch.sqlite');
    if (existsSync(db)) unlinkSync(db);
    for (const file of files) unlinkSync(file);
    for (const path of [...dirs].reverse()) rmdirSync(path);
    rmdirSync(root);
  });
  dir(join(root, config.paths.state));
  dir(join(root, config.paths.changes));
  put('docs/roadmap/launch.md', roadmap);
  const run = (opts) => dispatch(root, config, 'launch', opts);
  assert.equal(run().ready.length, 2);
  assert.throws(() => run({ claim: true }), /standards/);
  for (const doc of ['README.md', 'AGENTS.md', 'docs/architecture/brief.md']) put(doc, '# Demo');
  for (const skill of ['architecture-brief', 'openspec-propose', 'openspec-archive-change', ...PRACTICES])
    put('.opencode/skills/' + skill + '/SKILL.md', '# Demo');
  const { ready } = run({ claim: true });
  assert.equal(ready.length, 2);
  assert.equal(run({ claim: true }).ready.length, 0);
  const claims = reservations(root, config.paths);
  const view = project([{ key: 'main', tracks: [track()], messages: [], logs: [] }], [], claims);
  assert.equal(view.cards.filter((c) => c.state === 'In progress').length, 2);
  assert.ok(!JSON.stringify(view).includes(ready[0].claim));
  assert.deepEqual(run({ release: ready[0].claim }), { released: ready[0].id });
  assert.throws(() => run({ release: ready[0].claim }), /released/);
  assert.equal(run().ready[0].id, ready[0].id);
});

test('pre-merge check binds review to current target, exact head and approved diff', () => {
  const target = 'a'.repeat(40);
  const head = 'b'.repeat(40);
  const inputs = {
    'rev-parse': head,
    status: '',
    'merge-base': target,
    diff: [
      'src/api/report.js',
      '.factory/board/messages/m-0001.json',
      'openspec/changes/archive/2026-12-01-add-api/tasks.md',
      'openspec/specs/api/spec.md',
      '',
    ].join('\0'),
  };
  const check = (changes = {}) => verifyBranch('.', track().changes[0], DEFAULTS, target,
    (_, op) => ({ ...inputs, ...changes })[op]);
  assert.deepEqual(check(), { id: 'add-api', head, target, files: 4 });
  assert.throws(() => check({ status: '?? unknown' }), /outstanding/);
  assert.throws(() => check({ 'merge-base': head }), /behind/);
  assert.throws(() => check({ diff: 'web/ui.js' }), /scope/);
  assert.throws(() => check({ diff: 'openspec/specs/ui/spec.md' }), /capability/);
  assert.throws(() => check({ diff: 'openspec/changes/add-ui/tasks.md' }), /another change/);
  assert.throws(() => check({ diff: '.factory/config.json' }), /relative/);
});

test('dashboard and scheduler agree on ready features and waiting reasons', () => {
  const queue = plan();
  const view = project([{ key: 'one', tracks: [track()], messages: [], logs: [] }]);
  assert.deepEqual(view.cards.filter((c) => c.state === 'Ready to start').map((c) => c.id), queue.ready.map((c) => c.id));
  for (const item of queue.waiting) assert.equal(view.cards.find((c) => c.id === item.id).next, item.reason);
});

test('rendered roles require the standards gate, dispatch protocol and one checklist writer', () => {
  const prompts = render(import.meta.dirname, DEFAULTS);
  for (const body of prompts.values()) assert.doesNotMatch(body, /\{\{|\}\}/);
  const director = prompts.get('agents/factory.md');
  assert.doesNotMatch(director, /action: "\*"/);
  assert.match(director, /action: "subagent"\n    resource: "product-analyst"\n    effect: allow/);
  assert.match(director, /action: "read"\n    resource: "\*\.env"\n    effect: deny/);
  assert.doesNotMatch(director, /--before-brief|--claim --limit/);
  const lead = prompts.get('agents/coordinator.md');
  assert.match(lead, /standards --before-brief/);
  assert.match(lead, /dispatch <initiative-id> --check/);
  assert.match(lead, /dispatch <initiative-id> --claim --limit 1`/);
  assert.match(lead, /launch <initiative-id> --background/);
  assert.match(director, /--build <id>/);
  assert.match(director, /allows 8 running agents/);
  assert.match(director, /After \*\*each\*\* accepted report, repeat step 1/);
  assert.match(director, /handoff <expected-run-uuid> --record/);
  assert.match(prompts.get('agents/backend-developer.md'), /resource: "git push \*"\n    effect: deny/);
  assert.match(prompts.get('agents/solution-architect.md'), /architecture-brief/);
});
