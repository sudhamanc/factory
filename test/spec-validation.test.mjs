import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, mkdtempSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { DEFAULTS } from '../src/config.mjs';
import { recordValidation, requireValidation, sourceHash, specDigest, validateChallenge } from '../src/spec-validation.mjs';

const change = 'add-slugs';
const active = 'openspec/changes/' + change;
const archived = 'openspec/changes/archive/2026-12-14-' + change;
const source = 'docs/requirements.md';
const spec = 'specs/slugs/spec.md';
const scenario = '#### Scenario: Empty title\n- **WHEN** the title is empty\n- **THEN** reject the request\n';
const supported = (evidence) => ({ outcome: 'supported', evidence });
const challenge = {
  source: source + '#titles',
  counterexample: 'An all-space title could pass a nonempty string check.',
  reachability: supported('The editor accepts input before validation.'),
  preconditions: supported('Editors may create drafts with empty titles.'),
  controls: supported('The API checks after trimming whitespace.'),
  scope: supported('Only new articles will generate a slug.'),
  alternatives: supported('An older client also bypasses the UI.'),
};

function fixture(t, initial = active) {
  const root = mkdtempSync(join(import.meta.dirname, '.spec-validation-'));
  const files = new Set([join(root, DEFAULTS.paths.state, 'spec-validation-' + change + '.sqlite')]);
  const write = (name, body) => {
    const file = join(root, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, body);
    files.add(file);
  };
  const populate = (path) => {
    write(path + '/proposal.md', '# Block empty titles');
    write(path + '/' + spec, scenario);
  };
  t.after(() => {
    const dirs = new Set();
    for (const file of files) {
      if (existsSync(file)) unlinkSync(file);
      for (let d = dirname(file); d !== root; d = dirname(d)) dirs.add(d);
    }
    for (const d of [...dirs].sort((a, b) => b.length - a.length)) if (existsSync(d)) rmdirSync(d);
    rmdirSync(root);
  });
  populate(initial);
  write(source, '## Titles\nDo not publish an empty title.');
  const digest = () => specDigest(root, DEFAULTS, change);
  const submit = (override = {}) => recordValidation(root, DEFAULTS, {
    change, status: 'PASS', agent: 'spec-validator', stage: 'validate-spec', attempt: 1,
    run: randomUUID(), challenge, specDigest: digest(),
    sourceDigest: sourceHash(root, DEFAULTS, override.challenge?.source ?? challenge.source), ...override,
  });
  const check = () => requireValidation(root, DEFAULTS, change);
  return { root, files, write, populate, digest, submit, check };
}

test('each challenge axis must be evidenced and supported for approval', (t) => {
  const { submit } = fixture(t);
  assert.equal(validateChallenge(challenge), true);
  for (const axis of ['reachability', 'preconditions', 'controls', 'scope', 'alternatives']) {
    assert.throws(() => validateChallenge({ ...challenge, [axis]: undefined }), /axis/);
    assert.throws(() => validateChallenge({ ...challenge, [axis]: supported(' ') }), /axis/);
    for (const outcome of ['unknown', 'contradicted']) {
      const unresolved = { ...challenge, [axis]: { ...challenge[axis], outcome } };
      assert.equal(validateChallenge(unresolved), false);
      assert.throws(() => submit({ challenge: unresolved }), /cannot pass/);
    }
  }
  assert.throws(() => validateChallenge({ ...challenge, counterexample: 'TBD' }), /counterexample/);
});

test('copied inputs and placeholder evidence cannot establish independent support', (t) => {
  const { write, submit } = fixture(t);
  assert.throws(() => submit({ challenge: { ...challenge, scope: supported('<included and excluded cases>') } }), /axis scope/);
  assert.throws(() => submit({ challenge: { ...challenge, counterexample: '<case tried and result>' } }), /counterexample/);
  for (const body of ['# Block empty titles', scenario]) {
    write(source, body);
    assert.throws(() => submit(), /Circular evidence/);
  }
});

test('a validation needs an independent existing source and a separate role', (t) => {
  const { write, submit, check } = fixture(t);
  assert.throws(check, /Missing spec validation/);
  assert.throws(() => submit({ agent: 'product-analyst' }), /owner/);
  assert.throws(() => submit({ stage: 'requirements' }), /stage/);
  for (const bad of ['proposal.md', active + '/' + spec, 'specs/foo.md', 'docs/../README.md', 'generated/wiki.md',
    '/docs/manual.md', '.factory/notes.md', 'docs/missing.md', 'docs/file.js', 'https://example.org/readme.md']) {
    assert.throws(() => submit({ challenge: { ...challenge, source: bad } }));
  }
  write('README.md', ' ');
  assert.throws(() => submit({ challenge: { ...challenge, source: 'README.md' } }), /Empty/);
  write('README.md', 'Reject empty titles');
  assert.equal(submit({ challenge: { ...challenge, source: 'README.md' } }).status, 'PASS');
});

test('fresh validation is required after proposal, scenario, file set or independent source edits', (t) => {
  const { root, write, submit, check, digest } = fixture(t);
  const before = digest();
  const initial = submit();
  assert.deepEqual(check(), { key: initial.key, change, specDigest: before });
  write(active + '/factory/log.md', 'activity');
  write(active + '/tasks.md', 'plan');
  assert.equal(check().specDigest, before);
  for (const [path, text] of [
    [active + '/proposal.md', 'Reject blank titles after trimming'],
    [active + '/' + spec, scenario + 'Also reject Unicode spaces.'],
    [active + '/specs/slugs/extra/examples.md', 'Another constraint'],
    [source, 'Allow empty draft titles.'],
  ]) {
    const old = digest();
    const oldSource = sourceHash(root, DEFAULTS, source);
    write(path, text);
    assert.throws(check, /stale/);
    if (path !== source) assert.throws(() => submit({ specDigest: old }), /changed/);
    else assert.throws(() => submit({ sourceDigest: oldSource }), /source changed/);
    assert.equal(submit().key, check().key);
  }
});

test('duplicate attempts fail and a later unsuccessful verdict supersedes PASS', (t) => {
  const { submit, check } = fixture(t);
  const run = randomUUID();
  submit({ run });
  assert.throws(() => submit({ run }), /Duplicate/);
  for (const status of ['BLOCKED', 'FAIL', 'CHANGES_REQUESTED']) {
    submit({ status, challenge: null, specDigest: null });
    assert.throws(check, /stale/);
    assert.equal(submit().key, check().key);
  }
});

test('specs require a scenario, nonempty proposal and bounded regular files', (t) => {
  const { write, digest, root, files } = fixture(t);
  write(active + '/' + spec, '## No scenarios');
  assert.throws(digest, /scenario/);
  write(active + '/' + spec, scenario);
  write(active + '/proposal.md', '');
  assert.throws(digest, /Empty/);
  write(active + '/proposal.md', 'x'.repeat(8 * 1024 * 1024 + 1));
  assert.throws(digest, /oversized/);
  write(active + '/proposal.md', 'Example');
  const alias = join(root, active, 'specs/alias.md');
  files.add(alias);
  symlinkSync(join(root, source), alias);
  assert.throws(digest, /Linked/);
  unlinkSync(alias);
  linkSync(join(root, source), alias);
  assert.throws(digest, /Linked/);
  assert.throws(() => specDigest(root, DEFAULTS, '../other'), /Invalid change/);
});

test('archive verification requires a unique matching archive and preserves relative spec identity', (t) => {
  const previous = fixture(t);
  const current = fixture(t, archived);
  assert.equal(previous.digest(), current.digest());
  const receipt = current.submit();
  assert.equal(current.check().key, receipt.key);
  current.populate(archived.replace('12-14', '12-13'));
  assert.throws(current.check, /one archive/);
});
