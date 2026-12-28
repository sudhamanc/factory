import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { init, sync } from '../src/cli/setup.mjs';
import { DEFAULTS, PACKAGE_ROOT, PRACTICES, merge, practicesFor, validate } from '../src/config.mjs';
import { BUNDLED_SKILLS, GENERATED, render } from '../src/render.mjs';
import { standards } from '../src/standards.mjs';

async function repo(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'sf-practices-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q'], { cwd: root });
  return root;
}
const read = (root, rel) => readFile(join(root, rel), 'utf8');
async function edit(root, fn) {
  const file = join(root, '.factory/config.json');
  const config = JSON.parse(await readFile(file, 'utf8'));
  fn(config);
  await writeFile(file, JSON.stringify(config));
}
const skillLine = (text) =>
  /Load these skills with the skill tool before you start and follow them: (.*)\./.exec(text)?.[1] ?? '';
const laterLine = (text) => /Load these skills only when they apply, and always before you act: (.*)\./.exec(text)?.[1] ?? '';

test('bundled skills stay small, self-contained and free of upstream workflow instructions', () => {
  for (const name of PRACTICES) assert.ok(BUNDLED_SKILLS.includes(name), name);
  for (const name of BUNDLED_SKILLS) {
    const file = join(PACKAGE_ROOT, 'templates/skills', name, 'SKILL.md');
    // OpenCode reloads skills after compaction; keep each well under the 20 kB cut-off.
    assert.ok(statSync(file).size < 12000, name + ' exceeds 12 kB');
    const text = readFileSync(file, 'utf8');
    assert.match(text, new RegExp('^---\\nname: ' + name + '\\ndescription: Use when '), name);
    assert.doesNotMatch(text, /superpowers:|human partner|git commit|git worktree|EnterPlanMode/i, name);
  }
});

test('init renders practice skills with notices and assigns them to roles', async (t) => {
  const root = await repo(t);
  init(root, { preset: 'single', name: 'Text Tools' });
  for (const name of BUNDLED_SKILLS) {
    const text = await read(root, `.opencode/skills/${name}/SKILL.md`);
    assert.match(text, new RegExp(`^---\\n# ${GENERATED} [^\\n]+\\nname: ${name}\\n`), name);
    assert.doesNotMatch(text, /\{\{|\}\}/, name);
    const notice = await read(root, `.opencode/skills/${name}/NOTICE.md`);
    assert.match(notice, /Copyright \(c\) 2025 Jesse Vincent/);
    assert.match(notice, /522986dabe61efd8bee711a6ffe30df679cf6195/);
  }
  assert.match(await read(root, '.opencode/skills/factory-test-driven-development/SKILL.md'), /"tdd": \[/);
  assert.match(await read(root, '.opencode/skills/factory-systematic-debugging/SKILL.md'), /"rootCause": \[/);
  const developer = skillLine(await read(root, '.opencode/agents/software-engineer.md'));
  assert.equal(developer, '`factory-test-driven-development`, `factory-verification-before-completion`');
  // Fix-only practices stay assigned, but load on their trigger.
  const later = laterLine(await read(root, '.opencode/agents/software-engineer.md'));
  assert.match(later, /`factory-systematic-debugging` before you investigate or fix/);
  assert.match(later, /`factory-receiving-review` when the assignment forwards findings/);
  assert.equal(
    skillLine(await read(root, '.opencode/agents/code-reviewer.md')),
    '`factory-verification-before-completion`',
  );
  assert.match(skillLine(await read(root, '.opencode/agents/factory.md')), /factory-verification-before-completion/);
  const analyst = await read(root, '.opencode/agents/product-analyst.md');
  assert.equal(skillLine(analyst), '');
  assert.match(laterLine(analyst), /factory-receiving-review/);
  assert.ok(standards(root, DEFAULTS).find((c) => c.name === 'Practice skills').pass);
  assert.deepEqual(sync(root).written, []);
});

test('practices configuration: per-role overrides, project skills and opt-out', async (t) => {
  const root = await repo(t);
  init(root, { preset: 'single' });
  await edit(root, (c) => {
    c.developers['data-engineer'] = { writes: ['pipelines/**'], skills: ['dbt-style'] };
    c.practices = { 'data-engineer': ['factory-verification-before-completion'] };
  });
  sync(root);
  assert.equal(
    skillLine(await read(root, '.opencode/agents/data-engineer.md')),
    '`factory-verification-before-completion`, `dbt-style`',
  );
  // Roles without their own key keep the defaults.
  assert.match(skillLine(await read(root, '.opencode/agents/software-engineer.md')), /factory-test-driven-development/);
  // Listing a practice in the role's own skills loads it up front.
  await edit(root, (c) => {
    c.developers['software-engineer'].skills = ['factory-systematic-debugging'];
  });
  sync(root);
  assert.match(skillLine(await read(root, '.opencode/agents/software-engineer.md')), /factory-systematic-debugging/);
  await edit(root, (c) => {
    c.developers['software-engineer'].skills = [];
    c.practices = false;
  });
  const result = sync(root);
  assert.deepEqual(result.removed, []);
  assert.equal(skillLine(await read(root, '.opencode/agents/software-engineer.md')), '');
  assert.equal(skillLine(await read(root, '.opencode/agents/data-engineer.md')), '`dbt-style`');
  // Skills stay available to commands and humans even when no role must load them.
  assert.ok(existsSync(join(root, '.opencode/skills/factory-test-driven-development/SKILL.md')));
});

test('practices, evidence and model settings are validated', () => {
  const config = (override) => merge(DEFAULTS, override);
  assert.throws(() => validate(config({ practices: { developers: ['tdd'] } })), /practices\.developers/);
  assert.throws(() => validate(config({ practices: { 'qa-lead': [] } })), /practices\.qa-lead: unknown role/);
  assert.throws(
    () => validate(config({ practices: { factory: [PRACTICES[2], PRACTICES[2]] } })),
    /practices\.factory: list distinct/,
  );
  assert.throws(() => validate(config({ practices: 'all' })), /practices: expected false/);
  assert.throws(() => validate(config({ evidence: { tdd: 'yes' } })), /evidence\.tdd/);
  for (const agents of [0, 17, '8']) assert.throws(() => validate(config({ parallel: { agents } })), /parallel\.agents/);
  assert.throws(() => validate(config({ roles: { 'code-reviewer': { writes: [], model: 'gpt' } } })), /model/);
  assert.throws(
    () => validate(config({ roles: { 'code-reviewer': { writes: [], model: 'a/b"\nmode: primary' } } })),
    /model/,
  );
  validate(config({ practices: false, evidence: { tdd: false, rootCause: true } }));
  assert.deepEqual(practicesFor(config({ practices: false }), 'backend-developer'), []);
  assert.deepEqual(practicesFor(DEFAULTS, 'backend-developer'), PRACTICES);
  assert.deepEqual(practicesFor(DEFAULTS, 'spec-validator'), ['factory-verification-before-completion']);
});

test('a configured model is written into the agent frontmatter', () => {
  const config = merge(DEFAULTS, {
    roles: { 'code-reviewer': { model: 'anthropic/claude-opus-5-5#high' } },
  });
  config.developers = {
    ...DEFAULTS.developers,
    'backend-developer': { ...DEFAULTS.developers['backend-developer'], model: 'openrouter/vendor/model-1' },
  };
  const files = render(import.meta.dirname, config);
  assert.match(
    files.get('agents/code-reviewer.md'),
    /\ncolor: "#475569"\nmodel: "anthropic\/claude-opus-5-5#high"\npermissions:/,
  );
  assert.match(files.get('agents/backend-developer.md'), /\nmodel: "openrouter\/vendor\/model-1"\n/);
  assert.doesNotMatch(files.get('agents/test-engineer.md'), /\nmodel:/);
});

test('sync refreshes generated skills, keeps hand edits and removes retired ones', async (t) => {
  const root = await repo(t);
  init(root, { preset: 'single' });
  const tdd = '.opencode/skills/factory-test-driven-development/SKILL.md';
  await writeFile(join(root, tdd), 'my own TDD rules');
  assert.deepEqual(sync(root).conflicts, ['skills/factory-test-driven-development/SKILL.md']);
  assert.equal(await read(root, tdd), 'my own TDD rules');
  sync(root, { force: true });
  assert.match(await read(root, tdd), /NO PRODUCTION CODE WITHOUT A FAILING TEST FIRST/);
  await mkdir(join(root, '.opencode/skills/factory-retired'), { recursive: true });
  await writeFile(join(root, '.opencode/skills/factory-retired/SKILL.md'), `---\n# ${GENERATED} 0.0.1\n---\n`);
  await mkdir(join(root, '.opencode/skills/factory-mine'), { recursive: true });
  await writeFile(join(root, '.opencode/skills/factory-mine/SKILL.md'), 'project skill');
  assert.deepEqual(sync(root, { check: true }).removed, ['skills/factory-retired/SKILL.md']);
  assert.ok(existsSync(join(root, '.opencode/skills/factory-retired')));
  assert.deepEqual(sync(root).removed, ['skills/factory-retired/SKILL.md']);
  assert.equal(existsSync(join(root, '.opencode/skills/factory-retired')), false);
  assert.equal(await read(root, '.opencode/skills/factory-mine/SKILL.md'), 'project skill');
  assert.ok((await readdir(join(root, '.opencode/skills'))).includes('factory-receiving-review'));
});

test('sync refuses to write a generated skill through a symlink', async (t) => {
  const root = await repo(t);
  init(root, { preset: 'single' });
  const outside = await realpath(await mkdtemp(join(tmpdir(), 'sf-outside-')));
  t.after(() => rm(outside, { recursive: true, force: true }));
  const dir = join(root, '.opencode/skills/factory-receiving-review');
  await rm(dir, { recursive: true });
  await symlink(outside, dir);
  assert.throws(() => sync(root), /Refusing symlink/);
  assert.deepEqual(await readdir(outside), []);
});

test('standards report missing practice skills until sync renders them', async (t) => {
  const root = await repo(t);
  init(root, { preset: 'single' });
  await rm(join(root, '.opencode/skills/factory-systematic-debugging'), { recursive: true });
  assert.equal(standards(root, DEFAULTS).find((c) => c.name === 'Practice skills').pass, false);
  assert.equal(
    standards(root, merge(DEFAULTS, { practices: false })).find((c) => c.name === 'Practice skills'),
    undefined,
  );
  sync(root);
  assert.ok(standards(root, DEFAULTS).find((c) => c.name === 'Practice skills').pass);
});

test('prompts carry review focus, fix rounds and evidence rules that follow configuration', () => {
  const files = render(import.meta.dirname, DEFAULTS);
  const developer = files.get('agents/backend-developer.md');
  assert.match(developer, /## Fix assignments/);
  assert.match(developer, /three fixes for the same finding have failed/);
  assert.match(developer, /add a `tdd` array/);
  assert.match(developer, /add a `rootCause` array/);
  assert.doesNotMatch(files.get('agents/code-reviewer.md'), /add a `tdd` array/);
  assert.match(files.get('agents/devops-engineer.md'), /add a `tdd` array/);
  assert.match(files.get('agents/delivery-planner.md'), /## Global constraints[\s\S]*## Review focus/);
  assert.match(files.get('agents/code-reviewer.md'), /\*\*Missing\*\*[\s\S]*\*\*Extra\*\*[\s\S]*\*\*Misunderstood\*\*/);
  assert.match(files.get('agents/test-engineer.md'), /Root-cause hypothesis/);
  const factory = files.get('agents/factory.md');
  assert.match(factory, /#### Fix rounds[\s\S]*\*\*fresh\*\* session/);
  assert.match(factory, /Read each exemption and root cause yourself/);
  const deployment = { target: 'staging', deploy: 'release deploy --target staging', teardown: 'release teardown --target staging' };
  for (const deploy of [false, true])
    for (const autoApprove of [true, false]) {
      const config = merge(DEFAULTS, { autoApprove, stages: { deploy }, ...(deploy && { deployment }) });
      for (const [name, text] of render(import.meta.dirname, config))
        // Frontmatter holds permission rules, which never reach the model.
        if (name.startsWith('agents/'))
          assert.ok(
            Buffer.byteLength(text.slice(text.indexOf('\n---\n') + 5)) < 28672,
            `${name} exceeds the prompt budget with deploy ${deploy} and autoApprove ${autoApprove}`,
          );
    }

  const relaxed = render(
    import.meta.dirname,
    merge(DEFAULTS, { evidence: { tdd: false, rootCause: false }, practices: false }),
  );
  const plain = relaxed.get('agents/backend-developer.md');
  assert.doesNotMatch(plain, /`tdd`|`rootCause`|factory-test-driven-development/);
  assert.match(plain, /Write each unit test before the code it proves/);
  assert.doesNotMatch(relaxed.get('agents/factory.md'), /`tdd` entry/);
});
