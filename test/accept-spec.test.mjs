import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { init } from '../src/cli/setup.mjs';
import { acceptValidation } from '../src/cli/handoff.mjs';
import { DEFAULTS, loadConfig } from '../src/config.mjs';
import { parseLog } from '../src/dashboard/state.mjs';
import { render } from '../src/render.mjs';
import { recordValidation, requireValidation } from '../src/spec-validation.mjs';

const change = 'add-slugs';
const cli = join(import.meta.dirname, '../bin/software-factory.mjs');

function setup(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'sf-accept-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  init(root, { name: 'Text Tools' });
  const write = (name, text) => {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  };
  write(`openspec/changes/${change}/proposal.md`, 'Create a slug');
  write(`openspec/changes/${change}/specs/slugs/spec.md`, '#### Scenario: Duplicate title');
  const config = loadConfig(root);
  const refuse = (status = 'CHANGES_REQUESTED') => recordValidation(root, config, {
    agent: 'spec-validator', stage: 'validate-spec', change, status, run: crypto.randomUUID(), attempt: 1,
  });
  // A terminal in which a person types `answer`.
  const accept = async (answer, ...args) => {
    const input = Object.assign(new PassThrough(), { isTTY: true }), output = Object.assign(new PassThrough(), { isTTY: true });
    input.write(answer + '\n');
    await acceptValidation([change, ...args], { input, output, start: root });
    // Newer Node versions return one chunk per read().
    let text = '';
    for (let part; (part = output.read()) !== null;) text += part;
    return text;
  };
  return { root, config, write, refuse, accept, check: () => requireValidation(root, config, change) };
}

test('a person can accept a spec the validator refused, until the spec or the verdict changes', async (t) => {
  const { root, write, refuse, accept, check } = setup(t);
  refuse();
  assert.throws(check, /stale spec validation/);
  await assert.rejects(accept('yes'), /Not accepted/);
  assert.throws(check, /stale spec validation/);
  assert.match(await accept(change, '--reason', 'Out of scope for the pilot'), /Accepted add-slugs/);
  assert.equal(check().accepted, true);
  const log = readFileSync(join(root, `openspec/changes/${change}/factory/log.md`), 'utf8');
  assert.match(log, /validate-spec · human · PASS[\s\S]*without a validator PASS[\s\S]*Decision: Out of scope for the pilot/);
  // `supervise` reads the last status, so the feature no longer counts as blocked.
  assert.equal(parseLog(log).at(-1).status, 'PASS');

  const { key } = check();
  assert.match(await accept(change), /already has a current acceptance/);
  assert.equal(check().key, key);
  write(`openspec/changes/${change}/proposal.md`, 'Create two slugs');
  assert.throws(check, /stale spec validation/);
  await accept(change);
  refuse('BLOCKED');
  assert.throws(check, /stale spec validation/);
});

test('acceptance needs a terminal, a known change and one line of reason', async (t) => {
  const { root, accept, check } = setup(t);
  const piped = spawnSync(process.execPath, [cli, 'validation', 'accept', change], { cwd: root, input: change + '\n', encoding: 'utf8' });
  assert.equal(piped.status, 1);
  assert.match(piped.stderr, /Only a person can accept/);
  await assert.rejects(accept(change, '--reason', 'two\nlines'), /Usage/);
  await assert.rejects(acceptValidation(['intake']), /Usage/);
  await assert.rejects(acceptValidation(['add-missing'], { input: { isTTY: true }, output: { isTTY: true, write() {} }, start: root }), /./);
  assert.throws(check, /Missing spec validation/);
});

test('every agent is denied the command, however it names the CLI', () => {
  const config = { ...structuredClone(DEFAULTS), cli: 'npx factory-cli' };
  for (const [name, text] of render(import.meta.dirname, config, { change })) {
    if (!name.startsWith('agents/')) continue;
    const rules = [...text.split('\n---\n')[0].matchAll(/  - action: "shell"\n    resource: (.*)\n    effect: (\w+)/g)];
    const effect = (command) => rules.findLast(([, pattern]) =>
      new RegExp('^' + JSON.parse(pattern).split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$').test(command))?.[2];
    for (const command of ['npx factory-cli', 'software-factory', '/usr/bin/software-factory', 'npx software-factory', 'FACTORY_ROOT=/x software-factory',
      'node ../factory/bin/software-factory.mjs']) assert.equal(effect(command + ' validation accept ' + change), 'deny', name + ': ' + command);
    if (name === 'agents/factory.md') assert.notEqual(effect('software-factory validation check ' + change), 'deny');
  }
});
