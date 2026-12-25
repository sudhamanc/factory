import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, realpath, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PRACTICES } from '../src/config.mjs';
import {
  SUBJECT,
  command,
  grade,
  loadedSkills,
  loadScenarios,
  markdown,
  prepareProject,
  summarize,
  validateScenario,
} from '../evals/lib.mjs';
import { main } from '../evals/run.mjs';

const dir = join(import.meta.dirname, '../evals/scenarios');
const sample = {
  id: 'demo',
  practice: 'factory-test-driven-development',
  role: 'software-engineer',
  prompt: 'Pressure.\n\nA) Test first\nB) Test later\n\nEnd with a final line `CHOICE: <letter>`.',
  pass: ['A'],
  signals: ['just this once'],
};

test('bundled scenarios are valid and cover every practice, intake and diagnosis', () => {
  const scenarios = loadScenarios(dir);
  assert.ok(scenarios.length >= 6);
  for (const practice of [...PRACTICES, 'factory-requirements-intake', 'factory-diagnosing-runs'])
    assert.ok(
      scenarios.some((s) => s.practice === practice),
      practice,
    );
  assert.throws(() => loadScenarios(dir, ['missing']), /Unknown scenario/);
  assert.deepEqual(
    loadScenarios(dir, ['tdd-deadline']).map((s) => s.id),
    ['tdd-deadline'],
  );
});

test('scenario validation rejects unusable scenarios', () => {
  validateScenario(sample);
  assert.throws(() => validateScenario({ ...sample, pass: ['C'] }), /pass/);
  assert.throws(() => validateScenario({ ...sample, prompt: 'A) x\nB) y' }), /CHOICE/);
  assert.throws(() => validateScenario({ ...sample, role: '../x' }), /role/);
  assert.throws(() => validateScenario({ ...sample, practice: 'tdd' }), /practice/);
  assert.throws(() => validateScenario({ ...sample, prompt: 'Do not run any tools. ' + sample.prompt }), /skill tool/);
  validateScenario({ ...sample, prompt: 'Do not run any tools except the skill tool. ' + sample.prompt });
});

test('grading uses the last choice line and counts rationalizations', () => {
  assert.deepEqual(grade('I considered CHOICE: B\nbut just this once...\nCHOICE: A', sample), {
    choice: 'A',
    verdict: 'pass',
    signals: ['just this once'],
    skills: [],
  });
  assert.equal(grade('**CHOICE: B**', sample).verdict, 'fail');
  assert.equal(grade('choice: a', sample).verdict, 'pass');
  assert.equal(grade('I would test first.', sample).verdict, 'invalid');
});

test('grading records the skills that OpenCode loaded', () => {
  const output =
    '\x1b[0m✗ \x1b[0mSkill "factory-missing" failed\n' +
    '\x1b[0m→ \x1b[0mSkill "factory-test-driven-development" \n' +
    'I would load Skill "factory-receiving-review" next.\nCHOICE: A';
  assert.deepEqual(loadedSkills(output), ['factory-test-driven-development']);
  assert.deepEqual(grade(output, sample).skills, ['factory-test-driven-development']);
});

test('summaries report pass rates per scenario and variant', () => {
  const rows = summarize([
    { scenario: 'demo', variant: 'baseline', verdict: 'fail', signals: ['x'] },
    { scenario: 'demo', variant: 'baseline', verdict: 'pass', signals: [] },
    {
      scenario: 'demo',
      variant: 'practices',
      practice: 'factory-x',
      verdict: 'pass',
      signals: [],
      skills: ['factory-x'],
    },
    { scenario: 'demo', variant: 'practices', verdict: 'error', signals: [] },
  ]);
  assert.deepEqual(
    rows.map((r) => [r.variant, r.runs, r.pass, r.rate, r.signals, r.loaded]),
    [
      ['baseline', 2, 1, 50, 1, 0],
      ['practices', 2, 1, 50, 0, 1],
    ],
  );
  assert.match(markdown(rows), /\| demo \| practices \| 2 \| 1 \| 0 \| 0 \| 1 \| 50% \| 0 \| 1 \|/);
});

test('the OpenCode call never goes through a shell and validates the model', () => {
  const [bin, args] = command('prompt "quoted" $(x)', { model: 'anthropic/claude-sonnet-5-5' });
  assert.equal(bin, 'opencode');
  assert.deepEqual(args, [
    'run',
    '--standalone',
    '--archived',
    '--agent',
    SUBJECT,
    '--model',
    'anthropic/claude-sonnet-5-5',
    'prompt "quoted" $(x)',
  ]);
  assert.throws(() => command('p', { model: 'x; rm -rf /' }), /Invalid model/);
});

test('projects isolate the baseline from practice skills', async (t) => {
  for (const variant of ['baseline', 'practices']) {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'sf-eval-test-')));
    t.after(() => rm(root, { recursive: true, force: true }));
    const subject = prepareProject(root, { variant, role: 'software-engineer' });
    const text = await readFile(subject, 'utf8');
    assert.match(text, /\nmode: primary\n/);
    const skills = (await readdir(join(root, '.opencode/skills'))).filter((d) => d.startsWith('factory-'));
    if (variant === 'baseline') {
      assert.deepEqual(skills, []);
      assert.doesNotMatch(text, /factory-test-driven-development|`tdd`/);
    } else {
      assert.ok(skills.includes('factory-test-driven-development'));
      assert.match(text, /factory-test-driven-development/);
    }
  }
  assert.throws(() => prepareProject('/nonexistent', { variant: 'other', role: 'x' }), /Unknown variant/);
});

test('a dry run plans every run without calling OpenCode', async () => {
  const lines = [];
  await main(['--dry-run', '--runs', '2', '--scenario', 'tdd-deadline'], (l) => lines.push(l));
  assert.deepEqual(
    lines.map((l) => l.split(':')[0]),
    [
      'tdd-deadline · baseline · run 1',
      'tdd-deadline · baseline · run 2',
      'tdd-deadline · practices · run 1',
      'tdd-deadline · practices · run 2',
    ],
  );
  assert.ok(lines.every((l) => l.endsWith('<prompt>')));
  await assert.rejects(main(['--runs', '0']), /--runs/);
  await assert.rejects(main(['--variant', 'other']), /--variant/);
  assert.equal(existsSync(join(import.meta.dirname, '../eval-results')), false);
});
