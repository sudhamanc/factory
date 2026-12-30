import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { CONFIG_FILE, DEFAULTS, VERSION, PACKAGE_ROOT, loadConfig, project } from '../config.mjs';
import { GENERATED, isGenerated, render } from '../render.mjs';
import { deployRules } from '../rules.mjs';
import { seedStandards, standards } from '../standards.mjs';

const OUTPUT = '.opencode';

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};
const has = (cmd, args = ['--version']) => spawnSync(cmd, args, { stdio: 'ignore' }).status === 0;

/** Best-effort detection of the project's own check commands. */
export function detect(root) {
  const pkg = readJson(join(root, 'package.json'));
  const scripts = pkg?.scripts || {};
  const npm = ['lint', 'typecheck', 'test', 'build'].filter((s) => scripts[s]).map((s) => `npm run ${s}`);
  const py = existsSync(join(root, 'pyproject.toml'))
    ? existsSync(join(root, 'uv.lock'))
      ? ['uv run ruff check', 'uv run pytest']
      : ['python -m pytest']
    : [];
  const go = existsSync(join(root, 'go.mod')) ? ['go vet ./...', 'go test ./...'] : [];
  const rust = existsSync(join(root, 'Cargo.toml')) ? ['cargo clippy', 'cargo test'] : [];
  return {
    name: pkg?.name?.replace(/^@[^/]+\//, '') || basename(root),
    checks: [...npm, ...py, ...go, ...rust],
    openspec: DEFAULTS.openspec,
  };
}

const PRESETS = {
  fullstack: () => structuredClone(DEFAULTS.developers),
  single: () => ({
    'software-engineer': {
      title: 'Senior Software Engineer',
      description: 'Implements assigned tasks across the codebase with unit tests.',
      writes: ['src/**', 'lib/**', 'app/**', 'package.json', 'package-lock.json', 'pyproject.toml', 'uv.lock'],
      checks: [],
      skills: [],
    },
  }),
};

const AGENTS_STARTER = (config) => `# ${config.project.name} agent guide

Read [README.md](README.md) for local commands and project context.
Use [the architecture brief](${config.paths.docs}/architecture/brief.md) for design
constraints. The solution architect establishes it with the OpenCode
\`architecture-brief\` skill before implementation.

## Delivery

- Plan independently testable features and record dependencies before dispatch.
- Keep one OpenSpec change per feature in \`${config.paths.changes}\`.
- Respect assigned paths and coordinate a single owner for shared contracts.
- Report blockers before editing another agent's work.

## Verification

Validate inputs and permissions. Keep credentials and sensitive data out of
source, logs and test fixtures. Test normal and failure paths. Bound retries
and timeouts for external calls. Check latency and throughput on critical
paths. Report measured results, skipped checks and remaining risks.
`;

const ROLES_README = `# Role overlays

Add \`<role-id>.md\` here to append project-specific guidance to that agent's prompt,
for example domain rules for \`product-analyst\` or framework conventions for
\`backend-developer\`. Run \`software-factory sync\` after editing.
`;

function writeIfAbsent(file, text) {
  if (existsSync(file)) return false;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return true;
}

export function init(root, options = {}) {
  const file = join(root, CONFIG_FILE);
  if (existsSync(file) && !options.force)
    throw Error(`${CONFIG_FILE} already exists. Use \`software-factory sync\` to regenerate agents.`);
  const found = detect(root);
  const developers = (PRESETS[options.preset || 'fullstack'] || PRESETS.fullstack)();
  for (const d of Object.values(developers)) d.checks = found.checks;
  const config = {
    factoryVersion: VERSION,
    project: { name: options.name || found.name, context: [] },
    cli: DEFAULTS.cli,
    openspec: found.openspec,
    paths: DEFAULTS.paths,
    stages: DEFAULTS.stages,
    loops: DEFAULTS.loops,
    parallel: DEFAULTS.parallel,
    coverage: DEFAULTS.coverage,
    autoApprove: DEFAULTS.autoApprove,
    approvals: DEFAULTS.approvals,
    deny: DEFAULTS.deny,
    developers,
    roles: {
      'test-engineer': { checks: found.checks },
      'devops-engineer': { checks: [] },
    },
    telemetry: DEFAULTS.telemetry,
  };
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(config, null, 2) + '\n');
  writeIfAbsent(join(root, '.factory', '.gitignore'), 'state/\n');
  writeIfAbsent(join(root, '.factory', 'roles', 'README.md'), ROLES_README);
  const result = sync(root, { force: options.force });
  return { ...result, created: [CONFIG_FILE, ...result.created] };
}

/** Render agents and commands into .opencode/. Never overwrites hand-written files. */
export function sync(root, options = {}) {
  const config = loadConfig(root);
  const files = render(root, config, { change: options.change });
  const created = seedStandards(root, config, {
    check: options.check,
    agents: AGENTS_STARTER(config),
    skill: readFileSync(join(PACKAGE_ROOT, 'templates/skills/architecture-brief/SKILL.md'), 'utf8'),
  });
  const out = join(root, OUTPUT);
  const written = [],
    unchanged = [],
    conflicts = [],
    removed = [];
  for (const [rel, text] of files) {
    const target = join(out, rel);
    if (rel.startsWith('skills/')) refuseSymlinks(out, rel);
    const current = existsSync(target) ? readFileSync(target, 'utf8') : null;
    if (current === text) {
      unchanged.push(rel);
      continue;
    }
    if (current !== null && !isGenerated(rel, current) && !options.force) {
      conflicts.push(rel);
      continue;
    }
    if (!options.check) {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, text);
    }
    written.push(rel);
  }
  // Remove generated files whose role no longer exists.
  for (const kind of ['agents', 'commands']) {
    const dir = join(out, kind);
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) {
      const rel = `${kind}/${f}`;
      if (files.has(rel) || !f.endsWith('.md')) continue;
      if (isGenerated(rel, readFileSync(join(dir, f), 'utf8'))) {
        if (!options.check) rmSync(join(dir, f));
        removed.push(rel);
      }
    }
  }
  // Remove generated files of bundled skills the factory no longer ships.
  // Project-owned skills never carry the marker and stay untouched.
  const skills = join(out, 'skills');
  if (existsSync(skills) && !lstatSync(skills).isSymbolicLink()) {
    for (const entry of readdirSync(skills, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith('factory-')) continue;
      const dir = join(skills, entry.name);
      for (const item of readdirSync(dir, { withFileTypes: true })) {
        const rel = `skills/${entry.name}/${item.name}`;
        if (files.has(rel) || !item.isFile() || !readFileSync(join(dir, item.name), 'utf8').includes(GENERATED)) continue;
        if (!options.check) rmSync(join(dir, item.name));
        removed.push(rel);
      }
      if (!options.check && !readdirSync(dir).length) rmdirSync(dir);
    }
  }
  return { created, written, unchanged, conflicts, removed };
}

// Generated skills live in nested directories. Never write through a symlink
// planted in an untrusted checkout.
function refuseSymlinks(out, rel) {
  let path = out;
  for (const part of rel.split('/')) {
    path = join(path, part);
    if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink())
      throw Error(`Refusing symlink in generated path: .opencode/${rel}`);
  }
}

export function doctor(start) {
  const checks = [];
  const ok = (name, pass, hint = '', info = '') => checks.push({ name, pass, detail: pass ? info : hint });
  const [major, minor] = process.versions.node.split('.').map(Number);
  ok('Node.js ≥ 22.13 (node:sqlite)', major > 22 || (major === 22 && minor >= 13), process.version, process.version);
  ok('git', has('git'));
  ok('opencode CLI', has('opencode'), 'install opencode: the factory runs inside it');
  let root, config;
  try {
    ({ root, config } = project(start));
    ok('.factory/config.json', true, '', root);
  } catch (e) {
    ok('.factory/config.json', false, e.message);
    return checks;
  }
  checks.push(...standards(root, config));
  const drift = sync(root, { check: true });
  ok(
    'Generated agents up to date',
    !drift.written.length && !drift.removed.length,
    drift.written.length || drift.removed.length ? 'run `software-factory sync`' : '',
  );
  ok('No hand-written agent or skill conflicts', !drift.conflicts.length, drift.conflicts.join(', '));
  const cli = config.cli.split(' ')[0];
  ok(
    `Factory CLI on PATH (${cli})`,
    has(cli, cli === 'npx' ? ['--version'] : ['version']),
    'agents call it: run `npm link` in the factory repo, or `npm i -g <factory>`',
  );
  const ignored = (() => {
    try {
      execFileSync('git', ['check-ignore', '-q', join(config.paths.state, 'x')], { cwd: root });
      return true;
    } catch {
      return false;
    }
  })();
  ok('Runtime state is git-ignored', ignored, `${config.paths.state}/`);
  const opencodeConfig = ['opencode.jsonc', 'opencode.json', '.opencode/opencode.jsonc', '.opencode/opencode.json']
    .map((f) => join(root, f))
    .find(existsSync);
  const defaultAgent = opencodeConfig && /"default_agent"\s*:\s*"(?:coordinator|factory)"/.test(readFileSync(opencodeConfig, 'utf8'));
  ok('coordinator is the default agent (optional)', !!defaultAgent, 'add "default_agent": "coordinator" to opencode.jsonc');
  // Free text can be misread, so this only warns.
  const required = config.stages.deploy ? [] : deployRules(root, config);
  if (required.length)
    checks.push({
      name: 'Project rules ask for deployments, but stages.deploy is off', pass: false, warn: true,
      detail: required.slice(0, 3).map((r) => `${r.file}:${r.line} "${r.text}"`).join('; ') + (required.length > 3 ? ` and ${required.length - 3} more` : '') +
        '. No agent will deploy: turn on stages.deploy with a deployment policy in .factory/config.json, or change the rule',
    });
  if (config.telemetry.langfuse.enabled)
    ok('Langfuse tracing enabled', true, '', 'verify with `software-factory telemetry check`');
  return checks;
}

export const packageRoot = PACKAGE_ROOT;
