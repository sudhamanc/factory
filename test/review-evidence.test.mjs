import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync, rmdirSync, unlinkSync } from 'node:fs';
import { gate } from '../src/dashboard/control.mjs';
import { DEFAULTS, PRACTICES, merge } from '../src/config.mjs';
import { DatabaseSync } from 'node:sqlite';
import { implementationDigest, reports, requireEvidence } from '../src/evidence.mjs';
import { acceptHandoff, checkPracticeEvidence, validateHandoff } from '../src/cli/handoff.mjs';
import { dispatch } from '../src/cli/dispatch.mjs';
import { specDigest, sourceHash } from '../src/spec-validation.mjs';

const change = 'add-slugs';
const base = 'openspec/changes/' + change + '/';
const data = (run, fields) => ({
  run, attempt: 1, stage: 'build', change, assigned: '1.1', agent: 'backend-developer', status: 'PASS',
  summary: 'Verified task', checks: [{ name: 'unit suite', result: 'PASS' }],
  issues: [], questions: [], threads: [], next: 'factory', artifacts: [], changed: ['src/slug.js'],
  tdd: [{ id: '1.1', exempt: 'Fixture task without behavior' }], ...fields,
});

const source = 'docs/requirements.md';
const supported = (evidence) => ({ outcome: 'supported', evidence });
const challenge = {
  source, counterexample: 'An empty title reaches slug creation, which must reject it.',
  reachability: supported('The create form accepts titles.'),
  preconditions: supported('An editor can submit a new draft.'),
  controls: supported('Publish rejects empty titles.'),
  scope: supported('This applies only to article URLs.'),
  alternatives: supported('Normalization cannot preserve uniqueness by itself.'),
};

function fixture(t, active = true, approve = true) {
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
    files.add(join(directory, 'spec-validation-' + change + '.sqlite'));
    files.add(join(directory, 'evidence-' + change + '.sqlite'));
    files.add(join(directory, 'evidence-intake.sqlite'));
    const dirs = new Set();
    for (const file of files) {
      if (existsSync(file)) unlinkSync(file);
      for (let dir = dirname(file); dir !== root; dir = dirname(dir)) dirs.add(dir);
    }
    for (const dir of [...dirs].sort((a, b) => b.length - a.length)) rmdirSync(dir);
    rmdirSync(root);
  });
  write('src/slug.js', 'export const format = () => 1;');
  write(source, 'Editors need distinct article URLs. Blank titles are rejected.');
  for (const name of ['README.md', 'AGENTS.md', 'docs/architecture/brief.md']) write(name, '# Demo');
  for (const skill of ['openspec-propose', 'openspec-archive-change', 'architecture-brief', ...PRACTICES])
    write('.opencode/skills/' + skill + '/SKILL.md', '# Demo');
  const records = active ? base : 'openspec/changes/archive/2026-12-13-' + change + '/';
  write(records + 'proposal.md', 'Create a slug');
  write(records + 'specs/slugs/spec.md', '#### Scenario: Duplicate title');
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
  let validationRun;
  function submit(stage, testRun, override = {}) {
    const [agent, file] = reports.get(stage);
    const path = base + 'factory/' + file;
    write(path, 'PASS ' + stage);
    const report = start({ agent, stage, assigned: 'n/a', digest: digest(), testRun, validationRun, changed: [path], artifacts: [path], ...override });
    const receipt = accept(report);
    ledger.signal(report.run, 'complete');
    return receipt;
  }
  const validate = (overrides = {}) => {
    const report = start({
      stage: 'validate-spec', agent: 'spec-validator', assigned: 'n/a', changed: [], challenge,
      specDigest: specDigest(root, DEFAULTS, change), sourceDigest: sourceHash(root, DEFAULTS, source), ...overrides,
    });
    const result = accept(report);
    ledger.signal(report.run, 'complete');
    validationRun = result.key;
    return result;
  };
  if (active && approve) validate();
  return { root, write, check, submit, start, accept, ledger, digest, validate };
}

test('build selection and handoffs require a current, independent, read-only validation', (t) => {
  const { root, write, start, accept, validate } = fixture(t, true, false);
  const select = () => dispatch(root, DEFAULTS, 'launch', { build: change });
  assert.throws(select, /Missing spec validation/);
  assert.throws(() => accept(start()), /Missing spec validation/);
  assert.throws(() => validate({ agent: 'product-analyst' }), /Wrong evidence owner/);
  assert.throws(() => validate({ changed: [base + 'proposal.md'] }), /read-only/);
  assert.throws(() => validate({ challenge: { ...challenge, controls: { outcome: 'unknown', evidence: 'No rule' } } }), /cannot pass/);
  validate();
  assert.equal(select().ready[0].id, '1.1');
  write(source, 'Editors can use duplicate titles');
  assert.throws(select, /stale spec/);
  validate();
  write(base + 'specs/slugs/spec.md', '#### Scenario: Changed behavior');
  assert.throws(select, /stale spec/);
  validate();
  validate({ status: 'BLOCKED', questions: ['Which title is canonical?'] });
  assert.throws(() => accept(start()), /stale spec/);
});

test('a test in flight cannot inherit replacement validation or omit its parent', (t) => {
  const { submit, validate } = fixture(t);
  const earlier = validate();
  validate();
  for (const validationRun of [earlier.key, undefined])
    assert.throws(() => submit('test', null, { validationRun }), /current validation run/);
  assert.equal(submit('test').status, 'PASS');
});

test('new validation expires old tests and reviews even on unchanged implementation bytes', (t) => {
  const { check, submit, write, validate } = fixture(t);
  const first = submit('test');
  submit('review-code', first.key);
  submit('review-security', first.key);
  assert.equal(check().digest, first.digest);
  write(base + 'proposal.md', 'Reject duplicate slugs');
  assert.throws(check, /stale spec/);
  const next = validate();
  assert.throws(check, /stale test/);
  assert.throws(() => submit('review-code', first.key), /stale test/);
  const second = submit('test');
  assert.equal(second.digest, first.digest);
  submit('review-code', second.key);
  submit('review-security', second.key);
  assert.equal(check().validationRun, next.key);
});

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
  const proof = DEFAULTS.paths.state + '/spec-validation-' + change + '.sqlite';
  archived.write(proof, readFileSync(join(active.root, proof)));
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
  const report = start({
    assigned: 'FIX-1',
    tdd: [{ id: 'FIX-1', exempt: 'Fixture fix without behavior' }],
    rootCause: [{ id: 'FIX-1', cause: 'The fixture formatter ignored repeated spaces', file: 'src/slug.js' }],
  });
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

test('build PASS requires red-green evidence or an exemption for every assigned ID', () => {
  const build = (fields) => data('8e1f3a5c-0d7b-4c43-9a55-1e2f3a4b5c6d', { assigned: '1.1,1.2', changed: ['src/slug.js', 'src/slug.test.js'], ...fields });
  const cycle = {
    id: '1.1', test: 'src/slug.test.js', command: 'node --test src/slug.test.js', red: 'FAIL',
    failure: "expected 'north-star', received 'north---star'", green: 'PASS',
  };
  const exempt = { id: '1.2', exempt: 'Adds the test script to package.json' };
  const check = (fields, config = DEFAULTS) => checkPracticeEvidence(build(fields), config);
  check({ tdd: [cycle, exempt] });
  assert.throws(() => check({ tdd: undefined }), /Invalid TDD evidence/);
  assert.throws(() => check({ tdd: [cycle] }), /every assigned ID/);
  assert.throws(() => check({ tdd: [{ ...cycle, test: 'src/other.test.js' }, exempt] }), /changed test/);
  assert.throws(() => check({ tdd: [{ ...cycle, red: 'PASS' }, exempt] }), /red-green/);
  assert.throws(() => check({ tdd: [{ ...cycle, failure: 'line one\nline two' }, exempt] }), /red-green/);
  assert.throws(() => check({ tdd: [{ ...cycle, failure: 'x'.repeat(501) }, exempt] }), /red-green/);
  assert.throws(() => check({ tdd: [cycle, { ...exempt, red: 'FAIL' }] }), /red-green/);
  assert.throws(() => check({ tdd: [cycle, exempt, { ...exempt, id: '9.9' }] }), /assigned ID/);
  assert.throws(() => check({ tdd: [cycle, { ...exempt, exempt: ' ' }] }), /red-green/);
  // Non-passing verdicts and other stages need no practice evidence.
  check({ tdd: undefined, status: 'FAIL', issues: [{ id: 'T1', severity: 'major', owner: 'backend-developer', detail: 'x' }] });
  check({ tdd: undefined, stage: 'test' });
  check({ tdd: undefined }, merge(DEFAULTS, { evidence: { tdd: false } }));
});

test('fix PASS requires a root cause per issue that names an existing file', (t) => {
  const fix = (fields) => data('2b6c7d8e-9f01-4a2b-8c3d-4e5f6a7b8c9d', {
    assigned: 'D1,D2', tdd: [{ id: 'D1', exempt: 'n/a fixture' }, { id: 'D2', exempt: 'n/a fixture' }], ...fields,
  });
  const cause = (id) => ({ id, cause: 'slugify replaced each space instead of each run of spaces', file: 'src/slug.js', line: 12 });
  checkPracticeEvidence(fix({ rootCause: [cause('D1'), cause('D2')] }), DEFAULTS);
  assert.throws(() => checkPracticeEvidence(fix({}), DEFAULTS), /Invalid root cause/);
  assert.throws(() => checkPracticeEvidence(fix({ rootCause: [cause('D1')] }), DEFAULTS), /every assigned issue/);
  assert.throws(() => checkPracticeEvidence(fix({ rootCause: [cause('D1'), { ...cause('D2'), file: '../x' }] }), DEFAULTS), /Invalid root cause/);
  assert.throws(() => checkPracticeEvidence(fix({ rootCause: [cause('D1'), { ...cause('D2'), line: 0 }] }), DEFAULTS), /Invalid root cause/);
  assert.throws(() => checkPracticeEvidence(fix({ rootCause: [cause('D1'), cause('D2'), cause('1.1')] }), DEFAULTS), /Invalid root cause/);
  checkPracticeEvidence(fix({}), merge(DEFAULTS, { evidence: { rootCause: false } }));

  const { root, start, accept } = fixture(t);
  const missing = start({
    assigned: 'D1', tdd: [{ id: 'D1', exempt: 'fixture' }], rootCause: [{ ...cause('D1'), file: 'src/gone.js' }],
  });
  assert.throws(() => accept(missing), /Root cause file not found/);
  const report = start({ assigned: 'D1', tdd: [{ id: 'D1', exempt: 'fixture' }], rootCause: [cause('D1')] });
  assert.equal(accept(report).practices, 2);
  const db = new DatabaseSync(join(root, DEFAULTS.paths.state, 'evidence-' + change + '.sqlite'), { readOnly: true });
  const rows = db.prepare('SELECT kind, item, path FROM practices ORDER BY kind').all().map((r) => ({ ...r }));
  db.close();
  assert.deepEqual(rows, [{ kind: 'exempt', item: 'D1', path: null }, { kind: 'root-cause', item: 'D1', path: 'src/slug.js' }]);
});

test('intake handoffs write exactly one requirements document and need no validation', (t) => {
  const { start, accept, write } = fixture(t);
  const doc = 'docs/requirements/slugs.md';
  write(doc, '# Slugs');
  const intake = (fields) => start({ change: 'intake', stage: 'intake', agent: 'product-analyst', assigned: 'n/a', changed: [doc], artifacts: [doc], ...fields });
  assert.throws(() => accept(intake({ changed: ['src/slug.js'] })), /only requirements documents/);
  assert.throws(() => accept(intake({ changed: [doc, 'docs/requirements/other.md'] })), /exactly one/);
  assert.throws(() => accept(intake({ change: 'add-slugs' })), /Wrong intake stage/);
  assert.throws(() => accept(intake({ agent: 'tech-writer' })), /Wrong evidence owner/);
  assert.equal(accept(intake()).status, 'PASS');
});
