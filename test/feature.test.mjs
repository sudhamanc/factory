import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { init } from '../src/cli/setup.mjs';
import { dispatch } from '../src/cli/dispatch.mjs';
import { openFeature, prepareFeature } from '../src/cli/feature.mjs';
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
    return args[1] === 'get' ? { status: known ? 0 : 1 } : { status: 0, stdout: '{"data":{"id":"ses_abc"}}' };
  };
  const first = prepareFeature(root, config, change);
  assert.equal(openFeature(root, first, opencode(false)).resumed, false);
  assert.deepEqual(JSON.parse(calls[0].at(-1)), { agent: 'factory', title: 'add-slugs: feature director', location: { directory: first.checkout } });
  assert.equal(calls[1][2], '/api/session/ses_abc/prompt');
  assert.match(JSON.parse(calls[1].at(-1)).text, /feature session for add-slugs/);
  assert.deepEqual(calls[2], [first.checkout, '--session', 'ses_abc']);

  calls.length = 0;
  const again = prepareFeature(root, config, change);
  assert.equal(again.session, 'ses_abc');
  assert.equal(openFeature(root, again, opencode(true)).resumed, true);
  assert.deepEqual(calls.at(-1), [first.checkout, '--session', 'ses_abc']);
  assert.throws(() => openFeature(root, { ...again, session: null }, () => ({ status: 1, stdout: '' })), /could not start a session/);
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
