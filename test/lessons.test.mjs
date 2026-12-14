import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { DEFAULTS } from '../src/config.mjs';
import { lessons } from '../src/cli/lessons.mjs';
import { listLessons, retractLesson, saveLesson } from '../src/lessons.mjs';

const input = {
  change: 'add-export', role: 'backend-developer', thread: 'm-0003',
  cue: 'A list endpoint reads unbounded results', action: 'Test pagination at the boundary', evidence: 'src/export.mjs',
};
const reviewer = 'code-reviewer';
const message = {
  id: input.thread, change: input.change, to: [input.role], kind: 'challenge', author: reviewer,
  body: 'private discussion omitted', refs: [input.evidence + ':24'], status: 'closed', resolved: true,
  verifiedBy: reviewer, resolvedBy: reviewer, verifiedTs: '2026-01-01T10:00:00Z', closedTs: '2026-01-01T10:01:00Z',
};

function fixture(t) {
  const root = mkdtempSync(join(import.meta.dirname, '.lessons-'));
  const config = structuredClone(DEFAULTS);
  config.paths.board = '.opencode/board/messages';
  config.paths.state = '.factory/state';
  const thread = join(config.paths.board, input.thread + '.json');
  const db = join(config.paths.state, 'lessons.sqlite');
  const files = new Set([db]);
  const write = (name, value) => {
    files.add(name);
    const file = join(root, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, value);
  };
  const post = (fields = {}) => write(thread, JSON.stringify({ ...message, ...fields }));
  t.after(() => {
    const dirs = new Set();
    for (const name of [...files].reverse()) {
      const file = join(root, name);
      if (existsSync(file)) unlinkSync(file);
      for (let d = dirname(file); d !== root; d = dirname(d)) dirs.add(d);
    }
    for (const dir of [...dirs].sort((a, b) => b.length - a.length)) if (existsSync(dir)) rmdirSync(dir);
    rmdirSync(root);
  });
  post();
  write(input.evidence, 'private code omitted');
  return {
    root, config, write, post, thread, files,
    save: (overrides) => saveLesson(root, config, { ...input, ...overrides }),
    list: (filters) => listLessons(root, config, filters),
    retract: (id, why) => retractLesson(root, config, id, why),
    db: join(root, db),
  };
}

test('lesson CLI limits JSON input and never returns lesson text to the saving agent', async (t) => {
  const { root, config } = fixture(t);
  const run = (args, raw = '') => lessons(root, config, args, Readable.from([raw]));
  await assert.rejects(run(['save'], 'bad input'), /JSON/);
  await assert.rejects(run(['save'], 'x'.repeat(8193)), /8 KiB/);
  await assert.rejects(run(['save'], JSON.stringify({ ...input, status: 'adopted' })), /fields/);
  const saved = await run(['save'], JSON.stringify(input));
  assert.deepEqual(Object.keys(saved).sort(), ['id', 'status']);
  assert.equal(saved.status, 'shadow');
  const listed = await run(['list', '--role', input.role, '--change', input.change]);
  assert.equal(listed.length, 1);
  assert.equal(listed[0].id, saved.id);
  await assert.rejects(run(['list', '--role', input.role, '--role', input.role]), /Usage/);
  await assert.rejects(run(['list', '--role', 'missing']), /role/);
  const result = await run(['retract', saved.id], JSON.stringify({ reason: 'The behavior was intentional' }));
  assert.equal(result.status, 'retracted');
  assert.equal((await run(['list']))[0].status, 'retracted');
});

test('lesson admission is project-local, evidence-bound, deduplicated and display-only', (t) => {
  const { list, save, db, write } = fixture(t);
  assert.deepEqual(list(), []);
  assert.equal(existsSync(db), false);
  const item = save();
  assert.match(item.id, /^[0-9a-f]{64}$/);
  assert.equal(item.status, 'shadow');
  assert.equal(item.reviewer, reviewer);
  assert.equal(item.evidenceHash, createHash('sha256').update('private code omitted').digest('hex'));
  assert.equal(readFileSync(db).includes('private discussion omitted'), false);
  assert.equal(readFileSync(db).includes('private code omitted'), false);
  write(input.evidence, 'later revision');
  assert.deepEqual(save(), item);
  assert.throws(() => save({ cue: 'different lesson' }), /Conflicting/);
  assert.deepEqual(list({ change: input.change, role: input.role }), [item]);
  assert.deepEqual(list({ change: 'add-other' }), []);
  assert.deepEqual(list({ role: 'frontend-developer' }), []);
  assert.deepEqual(fixture(t).list(), []);
});

test('unverified, misrouted and unrelated evidence cannot support lessons', (t) => {
  const { post, save, db } = fixture(t);
  for (const patch of [
    { thread: 'm-0001' }, { change: 'add-other' }, { id: 'm-0004' }, { to: ['frontend-developer'] },
    { owner: 'frontend-developer' }, { author: input.role }, { kind: 'message' }, { verifiedBy: 'factory' },
    { resolvedBy: 'factory' }, { status: 'verified' }, { resolved: false }, { verifiedTs: undefined },
    { closedTs: '2025-01-01T10:00:00Z' }, { refs: [] }, { refs: ['src/other.mjs'] },
  ]) {
    post(patch);
    assert.throws(() => save(), /review finding|Reviewer must/);
  }
  assert.equal(existsSync(db), false);
});

test('changed or reopened closures invalidate lessons, with no writes from read-only views', (t) => {
  const { post, list, save, db } = fixture(t);
  const receipt = save();
  const before = readFileSync(db);
  post({ status: 'open', resolved: false });
  assert.equal(list({ readOnly: true })[0].status, 'retracted');
  assert.ok(before.equals(readFileSync(db)));
  assert.ok(list()[0].retractedAt);
  post();
  assert.equal(save().status, 'retracted');
  post({ closedTs: '2026-01-02T08:00:00Z' });
  const fresh = save();
  assert.notEqual(fresh.id, receipt.id);
  assert.equal(fresh.status, 'shadow');
  post({ closedTs: '2026-01-02T08:00:00Z', subject: 'changed observation' });
  assert.ok(list().every((item) => item.status === 'retracted'));
});

test('explicit reversal is append-only and missing threads are withdrawn', (t) => {
  const { root, thread, list, retract, save, post } = fixture(t);
  const first = save();
  assert.throws(() => retract(first.id, '  '), /reason/);
  const reversed = retract(first.id, 'Incorrect diagnosis');
  assert.equal(reversed.status, 'retracted');
  assert.deepEqual(retract(first.id, 'New reason'), reversed);
  assert.throws(() => retract('0'.repeat(64), 'Unknown'), /Unknown/);
  post({ closedTs: '2026-01-02T08:00:00Z' });
  save();
  unlinkSync(join(root, thread));
  assert.equal(list()[0].status, 'retracted');
  assert.deepEqual(list()[1], reversed);
});

test('review artifacts resolve to a unique archive and keep the same logical identity', (t) => {
  const { write, save, post } = fixture(t);
  const evidence = 'openspec/changes/add-export/factory/review-security.md';
  const archived = evidence.replace('add-export', 'archive/2026-01-02-add-export');
  const author = 'security-reviewer';
  post({ author, resolvedBy: author, verifiedBy: author, owner: input.role, to: [], kind: 'red-flag', refs: [evidence] });
  write(archived, 'review evidence');
  const item = save({ evidence });
  assert.deepEqual(save({ evidence: archived }), item);
  write(archived.replace('01-02', '01-03'), 'duplicate');
  assert.throws(() => save({ evidence }), /unique/);
});

test('rejects unsafe paths, injected metadata, linked files and sensitive strings', (t) => {
  const { save, list, root, files, post, db, write } = fixture(t);
  write(input.evidence, '-----BEGIN ' + 'PRIVATE KEY-----');
  assert.throws(() => save(), /nonsensitive/);
  for (const bad of [
    { cue: ' ' }, { cue: 'a'.repeat(501) }, { action: 'one\ntwo' }, { action: 'Authorization: placeholder' },
    { role: 'other' }, { change: 'intake' }, { thread: '../../outside' },
  ]) assert.throws(() => save(bad));
  for (const evidence of ['../escape', '/absolute', '.env.local', 'src/private.pem', 'a\\b', 'a//b',
    '.factory/state/lessons.sqlite', 'openspec/changes/other/design.md']) assert.throws(() => save({ evidence }));
  assert.throws(() => list({ change: '../bad' }));
  assert.throws(() => list({ role: 'unknown' }));
  const evidence = 'src/alias.mjs';
  files.add(evidence);
  symlinkSync('export.mjs', join(root, evidence));
  post({ refs: [evidence] });
  assert.throws(() => save({ evidence }), /Linked/);
  assert.equal(existsSync(db), false);
});
