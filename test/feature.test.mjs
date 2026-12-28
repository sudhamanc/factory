import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { init } from '../src/cli/setup.mjs';
import { dispatch } from '../src/cli/dispatch.mjs';
import { openFeature, prepareFeature, startDirector } from '../src/cli/feature.mjs';
import { launch } from '../src/cli/launch.mjs';
import { park, parkedList, resume } from '../src/cli/park.mjs';
import { classify, observe, plan, supervise } from '../src/cli/supervise.mjs';
import { gate } from '../src/dashboard/control.mjs';
import { loadConfig } from '../src/config.mjs';
import { coordinator, readLink, writeLink } from '../src/coordinator.mjs';

const change = 'add-slugs';
const cli = join(import.meta.dirname, '../bin/software-factory.mjs');
const run = '38a2c54e-b2a6-436f-bcdf-4116756d4e17';

function setup(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sf-feature-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'main');
  mkdirSync(root);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: root, encoding: 'utf8', stdio: 'pipe' });
  const write = (name, text) => {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  };
  const commit = () => {
    git('add', '.');
    git('commit', '-qm', 'base');
  };
  const command = (cwd, ...args) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  init(root, { name: 'Text Tools' });
  write('docs/architecture/brief.md', '# Brief');
  for (const name of ['openspec-propose', 'openspec-archive-change']) write(`.opencode/skills/${name}/SKILL.md`, '# Skill');
  mkdirSync(join(root, 'openspec/changes'), { recursive: true });
  write('docs/roadmap/launch.md', `| 1 | ${change} | Slugs | slugs | - | Format | planned | src |\n| 2 | add-words | Words | words | - | Count | planned | lib |`);
  return { dir, root, git, write, commit, command, config: loadConfig(root) };
}

test('a reserved feature gets a linked worktree that shares the coordinator ledger', (t) => {
  const { dir, root, git, write, commit, command, config } = setup(t);
  assert.throws(() => prepareFeature(root, config, change), /not reserved/);
  dispatch(root, config, 'launch', { claim: true });
  assert.throws(() => prepareFeature(root, config, change), /Commit these files/);
  commit();
  write('AGENTS.md', '# Edited');
  assert.throws(() => prepareFeature(root, config, change), /AGENTS\.md/);
  commit();
  assert.throws(() => prepareFeature(root, config, change, { path: 'inside' }), /outside every existing checkout/);
  assert.throws(() => prepareFeature(root, config, '../escape'), /Usage/);
  assert.equal(git('worktree', 'list').trim().split('\n').length, 1);

  const made = prepareFeature(root, config, change);
  assert.equal(made.checkout, join(dir, 'main-worktrees', change));
  assert.equal(made.created, true);
  assert.equal(prepareFeature(root, config, change).created, false);
  assert.throws(() => prepareFeature(made.checkout, loadConfig(made.checkout), 'add-words'), /in the coordinator checkout/);
  assert.match(readFileSync(join(made.checkout, '.opencode/agents/code-reviewer.md'), 'utf8'), /changes\/add-slugs\/factory\/review-code\.md/);
  assert.doesNotMatch(execFileSync('git', ['status', '--porcelain'], { cwd: made.checkout, encoding: 'utf8' }), /state|openspec/);

  // Gate commands from the feature reach the coordinator. Reservations stay there.
  assert.equal(coordinator(made.checkout).root, root);
  assert.equal(command(made.checkout, 'gate', 'start', run, change, 'hld', 'solution-architect').status, 0);
  assert.equal(JSON.parse(command(root, 'gate', 'checkpoint', run).stdout).change, change);
  assert.equal(existsSync(join(made.checkout, config.paths.state, 'controls.sqlite')), false);
  assert.equal(JSON.parse(command(made.checkout, 'dispatch', 'launch').stdout).current.length, 2);
  for (const args of [['--claim'], ['--release', run]])
    assert.match(command(made.checkout, 'dispatch', 'launch', ...args).stderr, /in the coordinator checkout/);

  const ready = command(root, 'feature', 'start', 'add-words', '--no-open');
  assert.equal(ready.status, 0, ready.stderr);
  assert.match(ready.stdout, /Created .*add-words on change\/add-words/);
});

test('OpenSpec skills outside .opencode must be committed before a worktree is created', (t) => {
  const { root, git, write, commit, config } = setup(t);
  rmSync(join(root, '.opencode/skills/openspec-propose'), { recursive: true });
  commit();
  write('.agents/skills/openspec-propose/SKILL.md', '# Skill');
  const go = () => launch(root, config, 'launch', { run: server(), print() {} });
  assert.throws(go, /Commit these files.*\.agents\/skills\/openspec-propose\/SKILL\.md/);
  write('.gitignore', '.agents/\n');
  assert.throws(go, /last commit lacks these skills: openspec-propose/);
  assert.equal(dispatch(root, config, 'launch').current.length, 0);
  assert.equal(git('worktree', 'list').trim().split('\n').length, 1);
  write('.gitignore', '');
  // Unrelated skills do not hold a feature back.
  write('.agents/skills/mine/SKILL.md', '# Mine');
  git('add', '.agents/skills/openspec-propose');
  git('commit', '-qm', 'skills');
  assert.deepEqual(go().started, [change, 'add-words']);
});

test('--checkpoint plan reaches new, open and resumed directors, once per session', async (t) => {
  const { root, commit, config } = setup(t);
  commit();
  const sent = [];
  let open = [], fail = false;
  const run = (bin, args) => {
    if (args[1] === 'get') return args[2].startsWith('/api/session?') ? { status: 0, stdout: JSON.stringify({ data: open }) } : { status: 0 };
    if (args[2] === '/api/session') return { status: 0, stdout: '{"data":{"id":"ses_new"}}' };
    if (fail) return { status: 1 };
    sent.push([args[2], JSON.parse(args.at(-1)).text]);
    return { status: 0 };
  };
  const go = (options) => launch(root, config, 'launch', { limit: 1, run, print() {}, ...options });
  go();
  assert.doesNotMatch(sent[0][1], /checkpoint/);
  fail = true;
  assert.deepEqual(go({ checkpoint: 'plan' }).failed, [change]);
  fail = false;
  // The request is kept, so the retry delivers it without the option.
  go();
  assert.equal(sent.length, 2);
  assert.match(sent[1][1], /--checkpoint plan/);
  go({ checkpoint: 'plan' });
  assert.equal(sent.length, 2);

  dispatch(root, config, 'launch', { claim: true, limit: 2 });
  const second = prepareFeature(root, config, 'add-words', { checkpoint: 'plan' });
  startDirector(root, second, run);
  assert.match(sent[2][1], /Start at the first stage.*--checkpoint plan/);
  startDirector(root, prepareFeature(root, config, 'add-words'), run);
  assert.equal(sent.length, 3);
  open = [{ id: 'ses_raw', agent: 'factory', location: { directory: second.checkout } }];
  startDirector(root, { ...second, session: null }, run);
  assert.equal(sent[3][0], '/api/session/ses_raw/prompt');

  const prompts = [];
  const api = async (method, path, body) => (method === 'post' ? void prompts.push(body.text) : path === '/api/session/active' ? {} : []);
  await supervise(root, config, { api, print() {}, wait: async () => {}, rounds: 2 });
  assert.equal(prompts.length, 2);
  for (const text of prompts) assert.match(text, /no build work until they have approved the plan/);
});

test('a link to anything but a worktree of this repository is refused', (t) => {
  const { dir, root, commit, config } = setup(t);
  dispatch(root, config, 'launch', { claim: true });
  commit();
  const { checkout } = prepareFeature(root, config, change);
  assert.deepEqual(readLink(checkout, config), { root });
  for (const target of [dir, checkout, '/', 7]) {
    writeLink(checkout, config, { root: target });
    assert.throws(() => coordinator(checkout), /does not name a worktree/);
  }
  writeFileSync(join(checkout, config.paths.state, 'coordinator.json'), '{');
  assert.throws(() => coordinator(checkout), /Unreadable/);
});

test('opening a feature creates one director session and later reopens it', (t) => {
  const { root, commit, config } = setup(t);
  dispatch(root, config, 'launch', { claim: true });
  commit();
  const calls = [];
  const opencode = (known) => (bin, args) => {
    calls.push(args);
    if (args[0] !== 'api') return { status: 0 };
    if (args[2].startsWith('/api/session?')) return { status: 0, stdout: '{"data":[]}' };
    return args[1] === 'get' ? { status: known ? 0 : 1 } : { status: 0, stdout: '{"data":{"id":"ses_abc"}}' };
  };
  const first = prepareFeature(root, config, change);
  assert.equal(openFeature(root, first, opencode(false)).resumed, false);
  assert.deepEqual(JSON.parse(calls[1].at(-1)), { agent: 'factory', title: 'add-slugs: feature director', location: { directory: first.checkout } });
  assert.equal(calls[2][2], '/api/session/ses_abc/prompt');
  assert.match(JSON.parse(calls[2].at(-1)).text, /feature session for add-slugs/);
  assert.deepEqual(calls[3], [first.checkout, '--session', 'ses_abc']);

  calls.length = 0;
  const again = prepareFeature(root, config, change);
  assert.equal(again.session, 'ses_abc');
  assert.equal(openFeature(root, again, opencode(true)).resumed, true);
  assert.deepEqual(calls.at(-1), [first.checkout, '--session', 'ses_abc']);
  assert.throws(() => openFeature(root, { ...again, session: null }, () => ({ status: 1, stdout: '' })), /could not start a session/);
});

const server = () => {
  let next = 0;
  return (bin, args) => (args[2].startsWith('/api/session?') ? { status: 0, stdout: '{"data":[]}' } : args[1] === 'get' ? { status: 1 } : { status: 0, stdout: `{"data":{"id":"ses_${++next}"}}` });
};

test('launch starts every ready feature once, and only from a committed, valid roadmap', (t) => {
  const { root, write, commit, config } = setup(t);
  const run = server();
  const go = () => launch(root, config, 'launch', { run, print() {} });
  assert.throws(go, /Commit these files/);
  assert.equal(dispatch(root, config, 'launch').current.length, 0, 'nothing is reserved when setup is uncommitted');
  commit();
  mkdirSync(join(root, 'openspec/changes/old-thing'));
  assert.throws(go, /old-thing: Active change in no roadmap/);
  park(root, config, 'old-thing', 'later');
  assert.deepEqual(go().started, [change, 'add-words']);
  assert.deepEqual(go().started, [change, 'add-words']);
  write('docs/roadmap/launch.md', readFileSync(join(root, 'docs/roadmap/launch.md'), 'utf8').replace('| lib |', '| - |'));
  assert.throws(go, /add-words: No Writes/);
});

test('a director opened without feature start is adopted instead of duplicated', async (t) => {
  const { root, commit, config } = setup(t);
  commit();
  dispatch(root, config, 'launch', { claim: true, limit: 1 });
  const feature = prepareFeature(root, config, change);
  const session = (id, fields) => ({ id, agent: 'factory', location: { directory: feature.checkout }, ...fields });
  const raw = [session('ses_raw'), session('ses_child', { parentID: 'ses_raw' }), session('ses_build', { agent: 'build' }), session('ses_main', { location: { directory: root } })];
  const shell = { status: 'running', command: 'npm test', time: { started: Date.now() - 25 * 60000 } };
  let sessions = raw, active = {};
  const api = async (method, path) =>
    path.startsWith('/api/session?') ? sessions : path === '/api/session/active' ? active : path.startsWith('/api/shell') ? [shell] : path.startsWith('/api/session/') ? {} : [];
  const state = async () => (await observe(root, config, api)).features[0];
  assert.equal((await state()).state, 'idle');
  active = { ses_raw: {} };
  assert.match((await state()).detail, /25 min: npm test/);
  shell.command = 'software-factory gate watch x';
  assert.equal((await state()).state, 'working');
  sessions = [...raw, session('ses_other')];
  assert.match((await state()).detail, /ses_raw, ses_other/);

  const run = (bin, args) => {
    assert.notEqual(args[1], 'post');
    return args[2].startsWith('/api/session?') ? { status: 0, stdout: JSON.stringify({ data: sessions }) } : { status: 1 };
  };
  assert.throws(() => startDirector(root, feature, run), /several director sessions/);
  sessions = raw;
  assert.deepEqual(startDirector(root, feature, run), { session: 'ses_raw', resumed: true });
  assert.equal(readLink(feature.checkout, config).session, 'ses_raw');
  rmSync(join(feature.checkout, config.paths.state, 'coordinator.json'));
  assert.equal((await state()).state, 'not linked');
});

test('parking needs idle agents, and resuming refuses files that are now in use', (t) => {
  const { root, commit, config } = setup(t);
  commit();
  assert.throws(() => park(root, config, change), /neither active nor reserved/);
  dispatch(root, config, 'launch', { claim: true, limit: 1 });
  const ledger = gate(join(root, config.paths.state), config.loops);
  ledger.signal(run, 'start', { change, stage: 'hld', agent: 'solution-architect' });
  assert.throws(() => park(root, config, change), /still working/);
  ledger.signal(run, 'complete');
  ledger.close();
  park(root, config, change, 'waiting for a decision');
  assert.equal(parkedList(root, config.paths)[0].reason, 'waiting for a decision');
  assert.throws(() => prepareFeature(root, config, change), /is parked/);
  assert.deepEqual(resume(root, config, change), { resumed: change });
  assert.throws(() => resume(root, config, change), /not parked/);
  park(root, config, change);
  mkdirSync(join(root, 'openspec/changes/other-work'));
  assert.throws(() => resume(root, config, change), /same files as other-work/);
  assert.equal(parkedList(root, config.paths).length, 1);
});

test('the supervisor reports what each director waits for and resumes only idle ones', async (t) => {
  const { root, git, commit, config } = setup(t);
  commit();
  launch(root, config, 'launch', { run: server(), print() {} });
  const ledger = gate(join(root, config.paths.state), config.loops);
  t.after(() => ledger.close());
  ledger.signal(run, 'start', { change, stage: 'hld', agent: 'solution-architect' });
  const beat = ledger.lookup(run).time;
  const prompts = [];
  let active = { ses_1: {}, ses_child: {} }, asks = [];
  const api = async (method, path, body) => {
    if (method === 'post') return void prompts.push([path, body.text]);
    if (path === '/api/session/active') return active;
    if (path.startsWith('/api/session/')) return { parentID: path.endsWith('child') ? 'ses_1' : undefined };
    if (path.startsWith('/api/permission/request')) return path.includes('add-words') ? asks : [];
    return [];
  };
  await new Promise((done) => setTimeout(done, 5));
  let view = await observe(root, config, api);
  assert.deepEqual(view.features.map((f) => [f.id, f.state]), [[change, 'working'], ['add-words', 'idle']]);
  assert.ok(ledger.lookup(run).time > beat, 'a live agent keeps its slot without `gate watch`');
  asks = [{ action: 'shell', resources: ['custom-publish now'] }];
  view = await observe(root, config, api);
  assert.match(view.features[1].detail, /custom-publish now/);
  asks = [];
  active = {};
  await supervise(root, config, { api, print() {}, wait: async () => {}, rounds: 2 });
  assert.deepEqual(prompts.map(([path]) => path), ['/api/session/ses_1/prompt', '/api/session/ses_3/prompt']);
  assert.match(prompts[0][1], new RegExp(`no live agent: ${run}`));

  // The archive reaching the integration branch ends the feature.
  for (const cwd of [root, join(root, '../main-worktrees/add-words')])
    mkdirSync(join(cwd, 'openspec/changes/archive/2026-01-01-add-words/factory'), { recursive: true });
  assert.equal((await observe(root, config, api)).features[1].state, 'idle');
  writeFileSync(join(root, 'openspec/changes/archive/2026-01-01-add-words/tasks.md'), 'done');
  git('add', '.');
  git('commit', '-qm', 'merge');
  assert.equal((await observe(root, config, api)).features[1].state, 'merged');
});

test('resuming respects free agent slots, stops without progress and leaves blocked work alone', () => {
  const memory = new Map();
  const round = (free, progress = 'a') => {
    const features = ['one', 'two'].map((id) => ({ id, state: 'idle', progress, runs: [] }));
    return [plan({ features, free }, memory).map((f) => f.id), features.map((f) => f.state)];
  };
  assert.deepEqual(round(0), [[], ['waiting', 'waiting']]);
  assert.deepEqual(round(1), [['one'], ['resumed', 'waiting']]);
  for (let i = 0; i < 6; i++) round(8);
  assert.deepEqual(round(8), [[], ['needs you', 'needs you']]);
  assert.deepEqual(round(8, 'b')[1], ['resumed', 'resumed']);
  const base = { id: 'x', linked: true, session: 's', approvals: [], questions: 0, active: false, agents: 0 };
  assert.equal(classify({ ...base, logStatus: 'BLOCKED' }).state, 'blocked');
  assert.equal(classify({ ...base, questions: 1, active: true }).state, 'needs an answer');
  assert.equal(classify({ ...base, session: undefined }).state, 'not started');
});

test('log check compares instants, so a local commit offset cannot hide a stale log', (t) => {
  const { root, git, write, command } = setup(t);
  write(`openspec/changes/${change}/factory/log.md`, '## 1. hld · solution-architect · PASS · 2026-01-01T16:00:00Z\n');
  git('add', '.');
  // 17:30Z, although its text sorts before 16:00Z.
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'late'], {
    cwd: root, env: { ...process.env, GIT_COMMITTER_DATE: '2026-01-01T12:30:00-05:00' },
  });
  const stale = command(root, 'log', 'check');
  assert.equal(stale.status, 1);
  assert.match(stale.stdout, /2h behind activity/);
  appendFileSync(join(root, `openspec/changes/${change}/factory/log.md`), '## 2. lld · technical-designer · PASS · 2026-01-01T12:31:00-05:00\n');
  assert.equal(command(root, 'log', 'check').status, 0);
});
