import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { init, sync, doctor, detect } from '../src/cli/setup.mjs';
import { loadConfig, validate, merge, DEFAULTS, slug } from '../src/config.mjs';
import { template } from '../src/render.mjs';

const BIN = join(import.meta.dirname, '../bin/software-factory.mjs');

async function repo(
  t,
  pkg = { name: '@acme/shop', scripts: { lint: 'eslint .', test: 'vitest', build: 'vite build' } },
) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'sf-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q'], { cwd: root });
  if (pkg) await writeFile(join(root, 'package.json'), JSON.stringify(pkg));
  return root;
}
const cli = (root, ...args) =>
  spawnSync(process.execPath, [BIN, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, FACTORY_ROOT: '' },
  });
const agents = async (root) => (await readdir(join(root, '.opencode/agents'))).sort();
const read = (root, rel) => readFile(join(root, rel), 'utf8');
async function edit(root, fn) {
  const file = join(root, '.factory/config.json');
  const config = JSON.parse(await readFile(file, 'utf8'));
  fn(config);
  await writeFile(file, JSON.stringify(config));
}

test('init adds a configured factory without unresolved placeholders', async (t) => {
  const root = await repo(t);
  const result = init(root);
  assert.deepEqual(result.created, [
    '.factory/config.json',
    'AGENTS.md',
    'README.md',
    '.opencode/skills/architecture-brief/SKILL.md',
  ]);
  assert.match(await read(root, 'README.md'), /npm run test/);
  assert.match(await read(root, '.opencode/agents/solution-architect.md'), /architecture-brief/);
  assert.deepEqual(await agents(root), [
    'backend-developer.md',
    'code-reviewer.md',
    'coordinator.md',
    'delivery-planner.md',
    'devops-engineer.md',
    'factory.md',
    'frontend-developer.md',
    'product-analyst.md',
    'security-reviewer.md',
    'solution-architect.md',
    'spec-validator.md',
    'tech-writer.md',
    'technical-designer.md',
    'test-engineer.md',
  ]);
  const config = loadConfig(root);
  assert.equal(config.project.name, 'shop');
  assert.deepEqual(config.developers['backend-developer'].checks, ['npm run lint', 'npm run test', 'npm run build']);
  assert.equal(config.openspec, 'npx -y @fission-ai/openspec@latest');
  for (const f of [...(await agents(root)).map((a) => `.opencode/agents/${a}`), '.opencode/commands/factory.md']) {
    const text = await read(root, f);
    assert.doesNotMatch(text, /\{\{|\}\}/, f);
    assert.doesNotMatch(text, /Galaxy|TMF|DSQL|aws-toolkit|us-east-2/i, f);
  }
  const backend = await read(root, '.opencode/agents/backend-developer.md');
  assert.match(backend, /resource: "src\/\*"\n    effect: allow/);
  // Every YAML scalar that may contain `*` is quoted (an unquoted `*` is a YAML alias and opencode skips the file).
  for (const a of await agents(root))
    assert.doesNotMatch(await read(root, `.opencode/agents/${a}`), /(action|resource): [^"\n]/, a);
  assert.match(
    await read(root, '.opencode/agents/factory.md'),
    /- action: "subagent"\n    resource: "product-analyst"\n    effect: allow/,
  );
  assert.match(backend, /resource: "git push \*"\n    effect: deny/);
  assert.doesNotMatch(backend, /resource: "git push \*"\n    effect: ask/);
  assert.match(await read(root, '.opencode/agents/factory.md'), /resource: "git push \*"\n    effect: allow/);
  assert.match(backend, /`npm run lint`/);
  assert.match(await read(root, '.factory/.gitignore'), /state\//);
  assert.throws(() => init(root), /already exists/);
  assert.deepEqual(sync(root).written, []);
});

test('standards preserve project guidance and require a real brief before dispatch', async (t) => {
  const root = await repo(t, { name: 'ledger', devDependencies: { '@fission-ai/openspec': '2.3.0' } });
  const existing = '.agents/skills/architecture-brief';
  await mkdir(join(root, existing), { recursive: true });
  await writeFile(join(root, existing, 'SKILL.md'), 'Existing project skill');
  await writeFile(join(root, 'README.md'), 'Existing readme');
  await writeFile(join(root, 'AGENTS.md'), 'Existing guidance');
  const result = init(root);
  assert.deepEqual(result.created, ['.factory/config.json']);
  assert.match(loadConfig(root).openspec, /@latest$/);
  assert.equal(cli(root, 'standards', '--before-brief').status, 1);
  await edit(root, (c) => {
    c.paths.docs = 'handbook';
    c.openspec = 'openspec';
  });
  await mkdir(join(root, 'openspec/changes'), { recursive: true });
  for (const name of ['openspec-propose', 'openspec-archive-change']) {
    const dir = join(root, '.agents/skills', name);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'SKILL.md'), name);
  }
  sync(root);
  assert.equal(await read(root, 'README.md'), 'Existing readme');
  assert.equal(await read(root, 'AGENTS.md'), 'Existing guidance');
  assert.equal(await read(root, existing + '/SKILL.md'), 'Existing project skill');
  assert.equal(existsSync(join(root, '.opencode/skills/architecture-brief')), false);
  assert.equal(cli(root, 'standards', '--before-brief').status, 0);
  assert.equal(cli(root, 'standards').status, 1);
  await mkdir(join(root, 'handbook/architecture'), { recursive: true });
  const brief = join(root, 'handbook/architecture/brief.md');
  await writeFile(brief, '   ');
  assert.equal(cli(root, 'standards').status, 1);
  await writeFile(brief, '# Ledger architecture\n\nRequests pass through the gateway.');
  assert.equal(cli(root, 'standards').status, 0);
});

test('sync check reports missing standards without writing them', async (t) => {
  const root = await repo(t);
  await mkdir(join(root, '.factory'));
  await writeFile(join(root, '.factory/config.json'), '{}');
  const expected = ['AGENTS.md', 'README.md', '.opencode/skills/architecture-brief/SKILL.md'];
  assert.deepEqual(sync(root, { check: true }).created, expected);
  for (const file of expected) assert.equal(existsSync(join(root, file)), false);
  assert.deepEqual(sync(root).created, expected);
  assert.deepEqual(sync(root).created, []);
});

test('sync follows configuration: roles, stages, overlays and hand-written files', async (t) => {
  const root = await repo(t, null);
  init(root, { preset: 'single', name: 'Ledger' });
  assert.ok((await agents(root)).includes('software-engineer.md'));
  await edit(root, (c) => {
    c.developers['data-engineer'] = { title: 'Data Engineer', writes: ['pipelines/**'], checks: ['make test'] };
    c.stages = { threatModel: false, docs: false, deploy: true };
    c.deployment = { target: 'staging', deploy: 'release deploy --target staging', teardown: 'release destroy --target staging' };
  });
  await mkdir(join(root, '.factory/roles'), { recursive: true });
  await writeFile(join(root, '.factory/roles/data-engineer.md'), 'Use dbt for every model.');
  await writeFile(join(root, '.opencode/agents/reviewer.md'), 'hand-written');
  assert.ok(sync(root, { check: true }).written.length > 0);
  const result = sync(root);
  assert.ok(result.removed.includes('agents/tech-writer.md'));
  const data = await read(root, '.opencode/agents/data-engineer.md');
  assert.match(data, /\*\*Data Engineer\*\* on Ledger/);
  assert.match(data, /## Project-specific guidance\n\nUse dbt for every model\./);
  assert.match(data, /resource: "pipelines\/\*"/);
  const factory = await read(root, '.opencode/agents/factory.md');
  assert.doesNotMatch(factory, /Threat model \(`security-reviewer`/);
  assert.doesNotMatch(factory, /Stage 8: Docs/);
  assert.match(factory, /Stage 11: Deploy/);
  assert.match(factory, /`\[data-engineer\]`/);
  assert.match(await read(root, '.opencode/agents/devops-engineer.md'), /## Mode `deploy`/);
  assert.match(await read(root, '.opencode/agents/technical-designer.md'), /next: factory/);
  assert.equal(await read(root, '.opencode/agents/reviewer.md'), 'hand-written');
  await writeFile(join(root, '.opencode/agents/factory.md'), 'mine');
  assert.deepEqual(sync(root).conflicts, ['agents/factory.md']);
  assert.equal(await read(root, '.opencode/agents/factory.md'), 'mine');
  sync(root, { force: true });
  assert.match(await read(root, '.opencode/agents/factory.md'), /Factory Director/);
});

test('sync refreshes generated command files from any version and keeps edited ones', async (t) => {
  const root = await repo(t, null);
  init(root, { name: 'Ledger $& Co' });
  const path = (name) => join(root, '.opencode/commands', name);
  const current = await read(root, '.opencode/commands/factory.md');
  assert.match(current, /^---\n# Generated by software-factory .*\ndescription: Run the Ledger \$& Co software factory/);

  // Files from versions without a marker, rendered with settings that have changed since.
  const old = { project: 'Old name', cli: 'npx software-factory', openspec: 'openspec', changes: 'specs/changes', roadmaps: 'plans', docs: 'documents' };
  const dir = join(import.meta.dirname, '../templates/commands-unmarked');
  for (const file of await readdir(dir)) {
    const name = file.replace(/\.\d+\.md$/, '.md');
    const text = template(await readFile(join(dir, file), 'utf8'), old);
    for (const generated of [text, text.replaceAll('\n', '\r\n')]) {
      await writeFile(path(name), generated);
      assert.deepEqual(sync(root).conflicts, [], file);
      assert.equal(sync(root, { check: true }).written.length, 0);
    }
    for (const edited of [text + '\nAlso notify me.\n', text.replace('agent: factory', 'agent: build'), text.replace('$ARGUMENTS', 'Mine'), 'mine']) {
      if (edited === text) continue;
      await writeFile(path(name), edited);
      assert.deepEqual(sync(root).conflicts, ['commands/' + name], file);
      assert.equal(await readFile(path(name), 'utf8'), edited);
    }
    sync(root, { force: true });
  }

  // A marked file is replaced after a configuration change, but not after an edit.
  await edit(root, (c) => (c.project.name = 'Renamed'));
  assert.deepEqual(sync(root).conflicts, []);
  const renamed = await read(root, '.opencode/commands/factory.md');
  assert.match(renamed, /Run the Renamed software factory/);
  await writeFile(path('factory.md'), renamed + 'Also notify me.\n');
  assert.deepEqual(sync(root).conflicts, ['commands/factory.md']);
});

test('configuration validation and helpers', () => {
  const bad = merge(DEFAULTS, { paths: { board: '/etc' } });
  assert.throws(() => validate(bad), /paths\.board/);
  assert.throws(() => validate({ ...DEFAULTS, developers: { Factory: { writes: [] } } }), /kebab-case[\s\S]*writes/);
  assert.throws(() => validate({ ...DEFAULTS, developers: { 'code-reviewer': { writes: ['x'] } } }), /reserved/);
  assert.throws(() => validate({ ...DEFAULTS, developers: {} }), /at least one/);
  assert.throws(
    () => validate(merge(DEFAULTS, { telemetry: { langfuse: { credentials: { source: 'vault' } } } })),
    /credentials.source/,
  );
  assert.equal(slug('Acme Shop!'), 'acme-shop');
  assert.equal(template('{{#if a}}A{{/if}}{{^if a}}B{{/if}}{{b.c}}', { a: false, b: { c: 1 } }), 'B1');
  assert.throws(() => template('{{missing}}', {}), /Unknown template variable/);
});

test('detects the stack of non-Node projects', async (t) => {
  const root = await repo(t, null);
  await writeFile(join(root, 'pyproject.toml'), '');
  await writeFile(join(root, 'uv.lock'), '');
  await writeFile(join(root, 'go.mod'), '');
  const found = detect(root);
  assert.deepEqual(found.checks, ['uv run ruff check', 'uv run pytest', 'go vet ./...', 'go test ./...']);
});

test('CLI: board, log, gate and doctor work from any subdirectory of the project', async (t) => {
  const root = await repo(t);
  assert.equal(cli(root, 'init', '--no-openspec').status, 0);
  await mkdir(join(root, 'src/deep'), { recursive: true });
  const sub = join(root, 'src/deep');
  let r = cli(
    sub,
    'board',
    'post',
    '--author',
    'test-engineer',
    '--kind',
    'question',
    '--subject',
    '@backend-developer: why?',
    '--to',
    'backend-developer',
    '--change',
    'add-x',
  );
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(root, '.factory/board/messages/m-0001.json')));
  r = cli(sub, 'board', 'threads', '--open', '--to', 'backend-developer', '--json');
  assert.equal(JSON.parse(r.stdout)[0].id, 'm-0001');
  await mkdir(join(root, 'openspec/changes/add-x'), { recursive: true });
  r = cli(
    sub,
    'log',
    '--change',
    'add-x',
    '--stage',
    'build',
    '--agent',
    'backend-developer',
    '--status',
    'PASS',
    '--summary',
    'Built',
  );
  assert.equal(r.status, 0, r.stderr);
  assert.match(await read(root, 'openspec/changes/add-x/factory/log.md'), /## 1\. build · backend-developer · PASS · /);
  assert.equal(cli(sub, 'log', 'check', '--json').status, 0);
  r = cli(sub, 'gate', 'start', 'fcee2d66-baef-4a51-a967-aec70a261b30', 'add-x', 'test', 'test-engineer');
  assert.equal(JSON.parse(r.stdout).state, 'running');
  assert.ok(existsSync(join(root, '.factory/state/controls.sqlite')));
  r = cli(sub, 'gate', 'start', 'fcee2d66-baef-4a51-a967-aec70a261b30', 'add-x', 'test', 'test-engineer');
  assert.equal(r.status, 1);
  assert.equal(JSON.parse(r.stdout).error, 'conflict');
  r = cli(sub, 'gate', 'start', '711044c8-c0c2-4591-89e0-06d80caf79be', '(new)', 'scope', 'product-analyst');
  assert.match(JSON.parse(r.stdout).message, /intake/);
  assert.equal(
    JSON.parse(cli(sub, 'gate', 'start', 'dd0a8763-8fb0-4f67-84da-8200cd2f5a67', 'intake', 'scope', 'product-analyst').stdout).state,
    'running',
  );
  r = cli(sub, 'doctor');
  assert.match(r.stdout, /✔ \.factory\/config\.json/);
  assert.match(r.stdout, /✔ Generated agents up to date/);
  assert.match(r.stdout, /✖ OpenSpec skills/);
  assert.equal(cli(sub, 'sync', '--check').status, 0);
  assert.match(cli(sub, 'help').stdout, /software-factory/);
  assert.equal(cli(sub, 'nope').status, 2);
  const outside = await realpath(await mkdtemp(join(tmpdir(), 'sf-none-')));
  t.after(() => rm(outside, { recursive: true, force: true }));
  r = cli(outside, 'board', 'threads');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /software-factory init/);
  assert.ok(doctor(outside).some((c) => !c.pass));
});
