import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { init } from '../src/cli/setup.mjs';
import { loadConfig } from '../src/config.mjs';
import { writeLink } from '../src/coordinator.mjs';
import { assign, recordHandoff } from '../src/cli/assign.mjs';
import { implementationDigest, reports, requireEvidence } from '../src/evidence.mjs';
import { acceptSpec } from '../src/spec-validation.mjs';

const change = 'add-slugs';
const base = `openspec/changes/${change}/`;
const roadmap = (writes, status = 'in-progress') => `| 1 | ${change} | Slugs | slugs | - | Format | ${status} | ${writes} |`;

// A coordinator on main and one tested and reviewed feature branch.
async function setup(t, { writes = 'src/slug, tests/slug.test.js', reviewed = true } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sf-merge-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'main'), feature = join(dir, 'feature');
  mkdirSync(root);
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8', stdio: 'pipe' });
  const write = (at, name, text) => {
    mkdirSync(dirname(join(at, name)), { recursive: true });
    writeFileSync(join(at, name), text);
  };
  const commit = (at) => {
    git(at, 'add', '.');
    git(at, 'commit', '-qm', 'work');
  };
  git(root, 'init', '-q', '-b', 'main');
  init(root, { name: 'Text Tools' });
  write(root, 'src/slug/index.js', 'export const slug = 1;');
  write(root, 'src/slug/words.js', 'export const words = 1;');
  write(root, 'src/other.js', 'export const other = 1;');
  write(root, 'docs/roadmap/launch.md', roadmap(writes));
  commit(root);
  git(root, 'worktree', 'add', '-q', '-b', 'change/' + change, feature);
  const config = loadConfig(root);
  writeLink(feature, config, { root });
  write(feature, base + 'proposal.md', 'Create a slug');
  write(feature, base + 'specs/slugs/spec.md', '#### Scenario: Duplicate title');
  const validationRun = acceptSpec(feature, config, change).key;
  let count = 0;
  const submit = async (stage, testRun = null, files = true) => {
    const [agent, file] = reports.get(stage);
    const { run } = await assign(root, config, { change, stage, agent });
    const path = `${base}factory/${file}`;
    if (files) write(feature, path, `PASS ${++count}`);
    return recordHandoff(root, config, run, {
      run, attempt: 1, change, stage, agent, assigned: 'n/a', status: 'PASS', summary: 'Checked', changed: [], artifacts: [path],
      checks: [{ name: 'suite', result: 'PASS' }], issues: [], questions: [], threads: [], next: 'factory',
      digest: implementationDigest(feature, config), validationRun, testRun,
    });
  };
  const review = async (testRun) => {
    for (const stage of ['review-code', 'review-security']) await submit(stage, testRun);
  };
  const check = () => requireEvidence(feature, config, change);
  // Land another feature's work on main and bring it into this branch.
  const merge = (files) => {
    for (const [name, text] of Object.entries(files)) write(root, name, text);
    commit(root);
    git(feature, 'merge', '-q', '--no-edit', 'main');
  };
  write(feature, 'src/slug/index.js', 'export const slug = 2;');
  write(feature, 'tests/slug.test.js', 'test');
  if (reviewed) {
    await review((await submit('test')).key);
    assert.deepEqual(check().kept, []);
    commit(feature);
    check();
  }
  return { root, feature, config, git, write, commit, submit, review, check, merge };
}

test('a merge that leaves the feature files alone needs new tests but keeps both reviews', async (t) => {
  const { check, merge, submit } = await setup(t);
  merge({ 'src/other.js': 'export const other = 2;', 'docs/roadmap/launch.md': roadmap('src/slug, tests/slug.test.js', 'review') });
  assert.throws(check, /stale test/);
  const tested = await submit('test');
  assert.deepEqual(check().kept, ['review-code', 'review-security']);
  assert.equal(check().testRun, tested.key);
  // The next merge is judged the same way, and a failed test still blocks.
  merge({ 'src/new.js': 'new' });
  assert.throws(check, /stale test/);
  await submit('test');
  assert.equal(check().kept.length, 2);
});

test('a merge into the declared Writes repeats both reviews, even for a file the feature never edited', async (t) => {
  const { check, merge, submit, review } = await setup(t);
  merge({ 'src/slug/words.js': 'export const words = 2;' });
  const tested = await submit('test');
  assert.throws(check, /stale review-code and review-security evidence\. Repeat both reviews/);
  await review(tested.key);
  assert.deepEqual(check().kept, []);
});

test('the feature\'s own later changes always end its reviews, inside or outside its Writes', async (t) => {
  for (const [file, committed] of [['src/slug/index.js', true], ['src/other.js', true], ['src/other.js', false], ['README.md', false], ['src/extra.js', false]]) {
    const { feature, check, merge, submit, write, commit } = await setup(t);
    merge({ 'src/new.js': 'new' });
    write(feature, file, 'changed after the review');
    if (committed) commit(feature);
    await submit('test');
    assert.throws(check, /stale review-code and review-security/, file);
  }
});

test('an edit made while merging counts as the feature\'s own change', async (t) => {
  const { feature, git, check, submit, write, merge } = await setup(t);
  merge({ 'src/other.js': 'export const other = 2;' });
  write(feature, 'src/other.js', 'export const other = 1;'); // drops the merged work
  git(feature, 'commit', '-qa', '--amend', '--no-edit');
  await submit('test');
  assert.throws(check, /stale review/);
});

test('reviews need a repeat after a narrower scope or a new decision on the spec', async (t) => {
  const { feature, config, check, merge, submit, write } = await setup(t);
  merge({ 'src/new.js': 'new' });
  await submit('test');
  check();
  write(feature, 'docs/roadmap/launch.md', roadmap('src/slug/index.js, tests/slug.test.js'));
  await submit('test');
  assert.throws(check, /stale review/);
  write(feature, 'docs/roadmap/launch.md', roadmap('src/slug, tests/slug.test.js'));
  await submit('test');
  check();
  write(feature, base + 'proposal.md', 'Another intent');
  acceptSpec(feature, config, change);
  assert.throws(check, /stale test/);
});

test('without declared Writes or an integration branch, reviews still cover the whole checkout', async (t) => {
  const exclusive = await setup(t, { writes: 'exclusive' });
  exclusive.merge({ 'src/new.js': 'new' });
  await exclusive.submit('test');
  assert.throws(exclusive.check, /stale review-code/);

  const moved = await setup(t);
  moved.git(moved.root, 'checkout', '-q', '-b', 'change/add-words');
  moved.merge({ 'src/new.js': 'new' });
  moved.git(moved.feature, 'merge', '-q', '--no-edit', 'change/add-words');
  await moved.submit('test');
  assert.throws(moved.check, /stale review-code/);
});

test('an upstream ahead of the local integration branch is recognized', async (t) => {
  const { root, feature, git, write, commit, check, submit } = await setup(t);
  const remote = join(dirname(root), 'remote.git');
  git(root, 'clone', '-q', '--bare', root, remote);
  git(root, 'remote', 'add', 'origin', remote);
  git(root, 'fetch', '-q');
  git(root, 'branch', '-q', '-u', 'origin/main');
  const other = join(dirname(root), 'other');
  git(root, 'clone', '-q', '-b', 'main', remote, other);
  write(other, 'src/other.js', 'export const other = 3;');
  commit(other);
  git(other, 'push', '-q', 'origin', 'main');
  git(feature, 'fetch', '-q', 'origin');
  git(feature, 'merge', '-q', '--no-edit', 'origin/main');
  await submit('test');
  assert.equal(check().kept.length, 2);
});

test('an archived feature can be retested after a merge without recreating its change', async (t) => {
  const { feature, check, merge, submit, commit } = await setup(t);
  mkdirSync(join(feature, 'openspec/changes/archive'), { recursive: true });
  renameSync(join(feature, base), join(feature, `openspec/changes/archive/2026-12-28-${change}`));
  commit(feature);
  check();
  merge({ 'src/new.js': 'new' });
  assert.throws(check, /stale test/);
  await submit('test', null, false);
  assert.equal(check().kept.length, 2);
});

test('receipts from an earlier version stay valid until the next merge', async (t) => {
  const { feature, config, check, merge, submit } = await setup(t);
  const db = new DatabaseSync(join(feature, config.paths.state, `evidence-${change}.sqlite`));
  db.exec('ALTER TABLE results DROP COLUMN feature');
  db.close();
  assert.deepEqual(check().kept, []);
  merge({ 'src/new.js': 'new' });
  await submit('test');
  assert.throws(check, /stale review/);
});
