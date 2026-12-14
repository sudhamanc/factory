import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync, rmdirSync, unlinkSync } from 'node:fs';
import { gate } from '../src/dashboard/control.mjs';
import { DEFAULTS } from '../src/config.mjs';
import { implementationDigest, reports, requireEvidence } from '../src/evidence.mjs';
import { acceptHandoff, validateHandoff } from '../src/cli/handoff.mjs';

const change = 'add-slugs';
const base = 'openspec/changes/' + change + '/';
const data = (run, fields) => ({
  run, attempt: 1, stage: 'build', change, assigned: '1.1', agent: 'backend-developer', status: 'PASS',
  summary: 'Verified task', checks: [{ name: 'unit suite', result: 'PASS' }],
  issues: [], questions: [], threads: [], next: 'factory', artifacts: [], changed: ['src/slug.js'], ...fields,
});

function fixture(t, active = true) {
  const root = mkdtempSync(join(import.meta.dirname, '.evidence-'));
  const files = new Set();
  const write = (name, text) => {
    const dest = join(root, name);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, text);
    files.add(dest);
  };
  const directory = join(root, DEFAULTS.paths.state);
  const ledger = gate(directory, DEFAULTS.loops);
  t.after(() => {
    ledger.close();
    files.add(join(directory, 'controls.sqlite'));
    files.add(join(directory, 'evidence-' + change + '.sqlite'));
    const dirs = new Set();
    for (const file of files) {
      if (existsSync(file)) unlinkSync(file);
      for (let dir = dirname(file); dir !== root; dir = dirname(dir)) dirs.add(dir);
    }
    for (const dir of [...dirs].sort((a, b) => b.length - a.length)) rmdirSync(dir);
    rmdirSync(root);
  });
  write('src/slug.js', 'export const format = () => 1;');
  write('docs/roadmap/launch.md', '| 1 | add-slugs | Slugs | slugs | - | Format | planned | src, CHANGELOG.md |');
  if (active) write(base + 'tasks.md', '## 1. Work\n- [ ] 1.1 [backend-developer] [files: src/slug.js] Slug — verify: unit');
  const digest = () => implementationDigest(root, DEFAULTS);
  const check = () => requireEvidence(root, DEFAULTS, change);
  const start = (fields = {}) => {
    const result = data(randomUUID(), fields);
    ledger.signal(result.run, 'start', result);
    return result;
  };
  const accept = (result) => acceptHandoff(root, DEFAULTS, result.run, result);
  function submit(stage, testRun, override = {}) {
    const [agent, file] = reports.get(stage);
    const path = base + 'factory/' + file;
    write(path, 'PASS ' + stage);
    const report = start({ agent, stage, assigned: 'n/a', digest: digest(), testRun, changed: [path], artifacts: [path], ...override });
    const receipt = accept(report);
    ledger.signal(report.run, 'complete');
    return receipt;
  }
  return { root, write, check, submit, start, accept, ledger, digest };
}

test('a security approval becomes stale after a fix and both reviewers must reapprove', (t) => {
  const { check, submit, write } = fixture(t);
  assert.throws(check, /No test/);
  const first = submit('test');
  submit('review-security', first.key);
  submit('review-code', first.key);
  assert.equal(check().digest, first.digest);
  write('src/slug.js', 'export const format = () => 2;');
  assert.throws(check, /stale test/);
  assert.throws(() => submit('review-code', first.key), /stale test/);
  const second = submit('test');
  assert.throws(() => submit('review-code', first.key), /current test run/);
  submit('review-code', second.key);
  assert.throws(check, /stale review-security/);
  submit('review-security', second.key);
  assert.equal(check().digest, second.digest);
  write(base + 'factory/review-code.md', 'modified');
  assert.throws(check, /Changed review-code/);
});

test('the same receipts verify after archiving only when the archived reports match uniquely', (t) => {
  const active = fixture(t);
  const receipt = active.submit('test');
  active.submit('review-code', receipt.key);
  active.submit('review-security', receipt.key);
  const archived = fixture(t, false);
  const state = DEFAULTS.paths.state + '/evidence-' + change + '.sqlite';
  archived.write(state, readFileSync(join(active.root, state)));
  const prefix = 'openspec/changes/archive/2026-12-13-' + change + '/factory/';
  for (const [stage, [, file]] of reports) archived.write(prefix + file, 'PASS ' + stage);
  assert.equal(archived.check().testRun, receipt.key);
  archived.write(prefix + 'review-security.md', 'replaced');
  assert.throws(archived.check, /Changed review-security/);
  archived.write(prefix.replace('12-13', '12-12') + 'test-report.md', 'duplicate');
  assert.throws(archived.check, /Expected one archive/);
});

test('new test receipts invalidate old reviews and a failed review supersedes its PASS', (t) => {
  const { check, submit, write } = fixture(t);
  const first = submit('test');
  submit('review-security', first.key);
  submit('review-code', first.key);
  write(base + 'factory/log.md', 'stage log');
  write('.factory/board/messages/m-0001.json', '{}');
  write('.opencode/agents/factory.md', 'restored neutral prompt');
  assert.equal(check().digest, first.digest);
  const next = submit('test');
  assert.throws(check, /stale review/);
  submit('review-security', next.key);
  submit('review-code', next.key);
  submit('review-code', next.key, {
    status: 'CHANGES_REQUESTED',
    issues: [{ id: 'review-1', severity: 'major', owner: 'backend-developer', detail: 'Missing guard' }],
  });
  assert.throws(check, /stale review-code/);
});

test('parallel reports cannot cross runs, assignments or scopes, replay or pass a hold', (t) => {
  const { ledger, start, accept } = fixture(t);
  const first = start();
  const second = start();
  assert.throws(() => accept({ ...first, assigned: '1.2' }), /does not match/);
  assert.throws(() => accept({ ...first, attempt: 2 }), /does not match/);
  assert.throws(() => accept({ ...first, change: 'add-other' }), /does not match/);
  assert.throws(() => accept({ ...first, agent: 'frontend-developer' }), /does not match/);
  assert.throws(() => accept({ ...first, changed: ['src/other.js'] }), /Undeclared/);
  assert.throws(() => accept({ ...first, changed: ['../other.js'] }), /Invalid/);
  assert.throws(() => validateHandoff(ledger.lookup(first.run), second, DEFAULTS), /does not match/);
  accept(second);
  assert.throws(() => accept(second), /Duplicate/);
  ledger.request({ ...ledger.lookup(first.run), requestId: randomUUID(), action: 'pause' });
  assert.throws(() => accept(first), /unheld/);
});

test('handoff validation keeps feature scope when a later task owns shared release notes', (t) => {
  const { write, start, accept } = fixture(t);
  write(base + 'tasks.md', [
    '## 1. Work',
    '- [ ] 1.1 [backend-developer] [files: src/slug.js] Slug — verify: unit',
    '## 2. Docs',
    '- [ ] 2.1 [tech-writer] [files: CHANGELOG.md] Shared notes — verify: entry',
  ].join('\n'));
  assert.equal(accept(start()).status, 'PASS');
  write('docs/roadmap/launch.md', '| 1 | add-slugs | Slugs | slugs | - | Format | planned | src |');
  assert.throws(() => accept(start()), /Outside feature scope/);
});

test('rejects misrouted stages, malformed threads and cross-role report writes even for fixes', (t) => {
  const { start, accept } = fixture(t);
  const report = start({ assigned: 'FIX-1' });
  assert.throws(() => accept({ ...report, next: 'code-reviewer' }), /Invalid/);
  assert.throws(() => accept({ ...report, threads: ['../other'] }), /Invalid/);
  assert.throws(() => accept({ ...report, changed: [base + 'factory/log.md'] }), /another role/);
  assert.throws(() => accept({ ...report, changed: ['openspec/changes/other/tasks.md'] }), /Cross-feature/);
  assert.throws(() => accept(start({ stage: 'scope', change: 'intake' })), /Wrong evidence owner/);
  assert.throws(() => accept(start({ stage: 'deploy', agent: 'devops-engineer' })), /disabled stage/);
  assert.equal(accept({ ...report, threads: ['m-0001'] }).status, 'PASS');
});

test('only explicitly advisory minor findings may accompany passing checks', (t) => {
  const { start, accept } = fixture(t);
  const report = start();
  const finding = { id: 'SEC-1', severity: 'minor', owner: 'test-engineer', detail: 'Add a case' };
  assert.throws(() => accept({ ...report, issues: [finding] }), /advisory/);
  assert.throws(() => accept({ ...report, issues: [{ ...finding, severity: 'major', disposition: 'advisory' }] }), /advisory/);
  assert.throws(() => accept({ ...report, checks: [] }), /verification/);
  assert.equal(accept({ ...report, issues: [{ ...finding, disposition: 'advisory' }] }).status, 'PASS');
});

test('evidence covers new, changed and deleted implementation files', (t) => {
  const { root, digest, write, submit } = fixture(t);
  const before = digest();
  write('src/addition.js', 'content');
  assert.notEqual(digest(), before);
  unlinkSync(join(root, 'src/addition.js'));
  assert.equal(digest(), before);
  write('src/addition.js', 'updated');
  assert.throws(() => submit('test', null, { digest: before }), /Implementation changed/);
  assert.throws(() => submit('test', null, { agent: 'code-reviewer' }), /Wrong evidence owner/);
  assert.throws(() => submit('test', null, { artifacts: [] }), /Required report/);
});
