import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { init } from '../src/cli/setup.mjs';
import { advance, markDone } from '../src/cli/advance.mjs';
import { assign } from '../src/cli/assign.mjs';
import { reservations } from '../src/cli/dispatch.mjs';
import { launch } from '../src/cli/launch.mjs';
import { recordEntry } from '../src/cli/log.mjs';
import { assignedModel, modelName, modelRef, requireModel, resetModel, setModel, status, unavailable, writeModel } from '../src/cli/model.mjs';
import { notify } from '../src/cli/notify.mjs';
import { background, classify, observe, stop, supervise, supervisor } from '../src/cli/supervise.mjs';
import { DEFAULTS, loadConfig, validate } from '../src/config.mjs';
import { readLink } from '../src/coordinator.mjs';

const FLASH = 'lab/deepseek-flash#high', BIG = 'anthropic/big/one';
const MODELS = [{ providerID: 'lab', id: 'deepseek-flash', variants: [{ id: 'high' }] }, { providerID: 'anthropic', id: 'big/one' }];

function setup(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sf-coordinator-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'main'), remote = join(dir, 'remote.git');
  mkdirSync(root);
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: 'pipe' }).trim();
  const write = (name, text) => {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  };
  const commit = (message = 'base') => {
    git('add', '.');
    git('commit', '-qm', message);
  };
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 't');
  git('config', 'user.email', 't@example.com');
  init(root, { name: 'Text Tools' });
  write('docs/architecture/brief.md', '# Brief');
  for (const name of ['openspec-propose', 'openspec-archive-change']) write(`.opencode/skills/${name}/SKILL.md`, '# Skill');
  mkdirSync(join(root, 'openspec/changes'), { recursive: true });
  write('docs/roadmap/launch.md', '| 1 | add-slugs | Slugs | slugs | - | Format | planned | src |\n| 2 | add-words | Words | words | 1 | Count | planned | lib |\n');
  const publish = () => {
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote]);
    git('remote', 'add', 'origin', remote);
    git('push', '-qu', 'origin', 'main');
  };
  // Stands in for the OpenCode server used by `launch`.
  const sent = [];
  let next = 0;
  const run = (bin, args) => {
    if (args[1] === 'post') sent.push([args[2], JSON.parse(args.at(-1))]);
    const data = args[2].startsWith('/api/model') ? MODELS : args[2].startsWith('/api/session?') ? [] : { id: `ses_${++next}` };
    return { status: 0, stdout: JSON.stringify({ data }) };
  };
  return { root, remote, git, write, commit, publish, run, sent, config: () => loadConfig(root) };
}

// Stands in for the OpenCode server used by `model`.
function server({ answer = true } = {}) {
  const calls = [];
  const api = async (method, path, body) => {
    calls.push([method, path, body]);
    if (path.startsWith('/api/model')) return MODELS;
    if (path === '/api/session') return { id: 'ses_probe' };
    if (path.endsWith('/generate')) {
      if (!answer) throw Error('401 invalid key');
      return { text: 'ready' };
    }
    return { model: { providerID: 'lab', id: 'deepseek-flash', variant: 'high' } };
  };
  return { api, calls };
}

test('model names map to OpenCode references and unknown ones are refused', () => {
  assert.deepEqual(modelRef(FLASH), { providerID: 'lab', id: 'deepseek-flash', variant: 'high' });
  assert.deepEqual(modelRef(BIG), { providerID: 'anthropic', id: 'big/one' });
  for (const name of [FLASH, BIG]) assert.equal(modelName(modelRef(name)), name);
  assert.equal(unavailable(FLASH, MODELS), null);
  assert.match(unavailable('lab/other', MODELS), /not available/);
  assert.match(unavailable('lab/deepseek-flash#max', MODELS), /no variant max. Choose one of: high/);
  for (const bad of ['flash', 'a/b; rm', '', 7]) assert.throws(() => validate({ ...DEFAULTS, model: bad }), /model/);
});

test('the project model is checked, saved once and leaves the rest of the file as it was', async (t) => {
  const { root, config } = setup(t);
  const file = join(root, '.factory/config.json');
  const before = readFileSync(file, 'utf8');
  const down = server({ answer: false });
  await assert.rejects(setModel(root, config(), FLASH, { api: down.api }), /did not answer: 401 invalid key.*unchanged/);
  assert.equal(readFileSync(file, 'utf8'), before);
  assert.ok(down.calls.some(([method, path]) => method === 'delete' && path === '/api/session/ses_probe'), 'the check removes its own session');
  await assert.rejects(setModel(root, config(), 'lab/none', { api: down.api, wait: async () => {} }), /not available/);

  await setModel(root, config(), FLASH, { api: server().api });
  assert.equal(config().model, FLASH);
  await setModel(root, config(), BIG, { api: server().api });
  assert.equal(config().model, BIG);
  const lines = readFileSync(file, 'utf8').split('\n');
  assert.deepEqual(lines.filter((line) => !line.includes('"model"')), before.split('\n'));

  // A role's own model has the same key further down and must survive.
  writeFileSync(file, '{ "roles": { "code-reviewer": {\n  "model": "a/b" } } }');
  writeModel(root, FLASH);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { roles: { 'code-reviewer': { model: 'a/b' } }, model: FLASH });
});

test('features start on the saved model, never on a fallback, and changes reach only what was asked', async (t) => {
  const { root, commit, run, sent, config } = setup(t);
  writeModel(root, 'lab/gone');
  commit();
  assert.throws(() => launch(root, config(), 'launch', { run, print() {} }), /not available.*no other model was used/);
  assert.equal(reservations(root, config().paths).length, 0);
  assert.equal(sent.length, 0);

  writeModel(root, FLASH);
  commit('model');
  assert.deepEqual(launch(root, config(), 'launch', { run, print() {} }).started, ['add-slugs']);
  assert.deepEqual(sent[0][1].model, { providerID: 'lab', id: 'deepseek-flash', variant: 'high' });
  const checkout = join(root, '../main-worktrees/add-slugs');
  const link = () => readLink(checkout, loadConfig(checkout));

  const changed = async (name, options) => {
    const { api, calls } = server();
    await setModel(root, config(), name, { ...options, api });
    return calls.filter(([, path]) => path.endsWith('/model')).map(([, path]) => path);
  };
  const session = `/api/session/${link().session}/model`;
  assert.deepEqual(await changed(BIG), []);
  assert.deepEqual(await changed(BIG, { running: true }), [session]);
  assert.deepEqual(await changed(FLASH, { feature: 'add-slugs' }), [session]);
  assert.equal(config().model, BIG);
  assert.equal(link().model, FLASH);
  assert.deepEqual(await changed(BIG, { running: true }), [], 'its own model outranks the project');
  assert.deepEqual((await status(root, config(), server().api)).features, [{ id: 'add-slugs', current: FLASH, override: FLASH }]);
  await resetModel(root, config(), 'add-slugs', server().api);
  assert.equal(link().model, undefined);
  await assert.rejects(setModel(root, config(), FLASH, { feature: 'add-words', api: server().api }), /no feature session/);
});

test('each assignment and log entry names the model it ran on', async (t) => {
  const { root, config } = setup(t);
  const base = config();
  const read = () => JSON.stringify({ data: { model: modelRef(FLASH) } });
  assert.equal(assignedModel(base, { session: 'ses_1' }, 'code-reviewer', read), FLASH);
  base.roles['code-reviewer'].model = BIG;
  assert.equal(assignedModel(base, { session: 'ses_1' }, 'code-reviewer', read), BIG);
  assert.equal(assignedModel(base, null, 'backend-developer', read), undefined);
  assert.equal(assignedModel(base, { session: 'ses_1' }, 'backend-developer', () => { throw Error('offline'); }), undefined);

  const log = (model) => {
    const { file } = recordEntry(root, base, { change: 'add-slugs', stage: 'hld', agent: 'solution-architect', status: 'PASS', summary: 'Done', model });
    return readFileSync(file, 'utf8');
  };
  assert.match(log(FLASH), /- Decision: —\n- Model: lab\/deepseek-flash#high\n/);
  assert.doesNotMatch(log('x\n## 9. forged').split('## 2.')[1], /Model|forged/);
  assert.match((await assign(root, base, { change: 'intake', stage: 'scope', agent: 'product-analyst' })).handoff, /change: intake/);
});

test('--continue marks the merged feature done, pushes only the roadmap and starts the next one', (t) => {
  const { root, remote, git, write, commit, publish, run, config } = setup(t);
  commit();
  publish();
  const go = (merged = ['add-slugs']) => advance(root, config(), 'launch', merged, { run, print() {} });
  assert.deepEqual(go([]).started, ['add-slugs']);
  assert.equal(go(['other-work']), null);
  assert.equal(go(), null, 'nothing is released before the archive is here');

  // The merge arrives from the remote.
  const other = join(root, '../other');
  execFileSync('git', ['clone', '-q', remote, other]);
  const there = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: other });
  mkdirSync(join(other, 'openspec/changes/archive/2026-01-01-add-slugs'), { recursive: true });
  writeFileSync(join(other, 'openspec/changes/archive/2026-01-01-add-slugs/tasks.md'), 'done');
  there('add', '.');
  there('commit', '-qm', 'merge');
  there('push', '-q');

  write('AGENTS.md', '# Mine');
  assert.throws(go, /uncommitted changes/);
  assert.equal(readFileSync(join(root, 'AGENTS.md'), 'utf8'), '# Mine');
  git('commit', '-qam', 'mine');
  assert.throws(go, /not on origin\/main/);
  git('pull', '-q', '--rebase');
  git('push', '-q');
  assert.deepEqual(reservations(root, config().paths).map((c) => c.id), ['add-slugs']);

  assert.deepEqual(go().started, ['add-words']);
  assert.match(readFileSync(join(root, 'docs/roadmap/launch.md'), 'utf8'), /add-slugs .*\| done \| src \|\n.*add-words .*\| planned \|/);
  assert.equal(git('show', '--name-only', '--format=', 'HEAD'), 'docs/roadmap/launch.md');
  assert.equal(git('rev-parse', 'HEAD'), execFileSync('git', ['rev-parse', 'main'], { cwd: remote, encoding: 'utf8' }).trim());
  assert.deepEqual(reservations(root, config().paths).map((c) => c.id), ['add-words']);
  assert.ok(existsSync(join(root, '../main-worktrees/add-words/openspec/changes/archive/2026-01-01-add-slugs')), 'the next feature builds on the merge');
});

test('markDone changes only the status cell of known rows', () => {
  const text = 'Intro | add-a | x\n| 1 | add-a | A | a | - | d | in-progress | src |\r\n| 2 | add-b | B | b | 1 | d | planned | lib |';
  assert.equal(markDone(text, 'x', ['add-a']), text.replace(' in-progress ', ' done '));
  assert.equal(markDone(text, 'x', ['add-c']), text);
});

test('the supervisor reports quiet agents and failed turns, alerts once and continues on request', async (t) => {
  const { root, commit, run, config } = setup(t);
  commit();
  launch(root, config(), 'launch', { run, print() {} });
  const old = Date.now() - 30 * 60000;
  let updated = Date.now(), active = { ses_child: {} }, outcome = 'succeeded';
  const session = readLink(join(root, '../main-worktrees/add-slugs'), config()).session;
  const api = async (method, path) => {
    if (path === '/api/session/active') return active;
    if (path === '/api/session/ses_child') return { parentID: session, time: { updated } };
    if (path === '/api/session/' + session) return { outcome, time: { updated: old, busy: old } };
    return [];
  };
  active[session] = {};
  const state = async () => (await observe(root, config(), api)).features[0];
  assert.equal((await state()).state, 'working', "a busy agent's activity counts for its director");
  updated = old;
  assert.match((await state()).detail, /no activity for 30 min/);
  assert.equal((await state()).state, 'quiet');

  const alerts = [];
  await supervise(root, config(), { api, print() {}, wait: async () => {}, rounds: 3, alert: (...args) => alerts.push(args) });
  assert.deepEqual(alerts.map(([title]) => title), ['add-slugs: quiet']);
  active = {};
  outcome = 'failed';
  assert.match((await state()).detail, /last turn failed/);
  assert.equal(classify({ linked: true, session: 's', approvals: [], active: true, quiet: 25, long: { minutes: 30, command: 'npm test' } }).state, 'long command');

  // `--continue` hands merged features over, and a refusal is shown rather than fatal.
  mkdirSync(join(root, '../main-worktrees/add-slugs/openspec/changes/archive/2026-01-01-add-slugs'), { recursive: true });
  mkdirSync(join(root, 'openspec/changes/archive/2026-01-01-add-slugs'), { recursive: true });
  writeFileSync(join(root, 'openspec/changes/archive/2026-01-01-add-slugs/tasks.md'), 'done');
  commit('merge');
  const asked = [], printed = [], told = [];
  const next = (...args) => {
    asked.push([...args.slice(2, 4), args[4].checkpoint]);
    throw Error('the coordinator checkout has uncommitted changes');
  };
  await supervise(root, config(), { api, track: 'launch', checkpoint: 'plan', next, print: (text) => printed.push(text), wait: async () => {}, rounds: 2, alert: (...args) => told.push(args) });
  assert.deepEqual(asked[0], ['launch', ['add-slugs'], 'plan'], 'later features keep the plan approval');
  assert.match(printed.join('\n'), /Cannot continue launch: the coordinator checkout has uncommitted changes/);
  assert.equal(told.length, 1);
});

test('the background supervisor is single, logged and can be stopped', (t) => {
  const { root, config } = setup(t);
  const pids = join(root, '.factory/state/supervisor.pid');
  const spawned = [];
  const start = (bin, args, options) => {
    spawned.push([args.slice(1), options.detached, options.cwd]);
    return { pid: 4242, unref() {} };
  };
  assert.equal(stop(root, config()), false);
  const { log } = background(root, config(), ['--continue', 'launch'], start);
  assert.deepEqual(spawned, [[['supervise', '--continue', 'launch'], true, root]]);
  assert.ok(existsSync(log));
  writeFileSync(pids, String(process.pid));
  assert.equal(supervisor(root, config().paths), process.pid);
  assert.throws(() => background(root, config(), [], start), /already running/);
  writeFileSync(pids, '999999999');
  assert.equal(supervisor(root, config().paths), 0);
});

test('alerts pass text as data and do nothing on unsupported systems', () => {
  const calls = [];
  const run = (bin, args) => calls.push([bin, args]);
  notify('--evil', 'a"; do shell script "x"\nb', { platform: 'darwin', run });
  assert.equal(calls[0][0], 'osascript');
  assert.deepEqual(calls[0][1].slice(-2), ['evil', 'a"; do shell script "x" b']);
  assert.ok(!calls[0][1].slice(0, 6).join(' ').includes('evil'));
  notify('t', 'x', { platform: 'win32', run });
  assert.equal(calls.length, 1);
});

test('CLI: model and supervise options are wired, validated and refused in a feature checkout', (t) => {
  const { root, commit, run, config } = setup(t);
  const bin = join(import.meta.dirname, '../bin/software-factory.mjs');
  const cli = (cwd, ...args) => spawnSync(process.execPath, [bin, ...args], { cwd, encoding: 'utf8' });
  assert.match(cli(root, 'model').stdout, /^Project: not set/);
  assert.deepEqual(JSON.parse(cli(root, 'model', '--json').stdout), { model: null, features: [] });
  for (const args of [['model', 'pick'], ['model', 'set'], ['model', 'set', 'a/b', '--all'], ['supervise', '--limit', '2'], ['supervise', '--checkpoint', 'plan'], ['supervise', '--once', '--background'], ['supervise', '--stop', '--once'],
    ['supervise', '--continue'], ['launch', 'launch', '--no-watch', '--continue']])
    assert.match(cli(root, ...args).stderr, /^Usage: /, args.join(' '));
  assert.match(cli(root, 'supervise', '--stop').stdout, /No supervisor is running/);
  commit();
  launch(root, config(), 'launch', { run, print() {} });
  const checkout = join(root, '../main-worktrees/add-slugs');
  for (const args of [['model'], ['supervise', '--stop']]) assert.match(cli(checkout, ...args).stderr, /in the coordinator checkout/);
});

test('a model that OpenCode has not loaded yet is looked up again before it is refused', async (t) => {
  const { root, config } = setup(t);
  let calls = 0;
  const cold = () => (++calls < 3 ? [] : MODELS);
  const waits = [];
  requireModel(FLASH, root, () => ({ status: 0, stdout: JSON.stringify({ data: cold() }) }), (ms) => waits.push(ms));
  assert.equal(waits.length, 2);
  calls = 0;
  const { api } = server();
  await setModel(root, config(), FLASH, { api: async (...args) => (args[1].startsWith('/api/model') ? cold() : api(...args)), wait: async () => {} });
  assert.equal(config().model, FLASH);
  assert.throws(() => requireModel(FLASH, root, () => ({ status: 1 })), /did not list its models/);
});
