import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const VERSION = JSON.parse(readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8')).version;
export const CONFIG_FILE = '.factory/config.json';

// Roles every factory needs. Developer roles are configured per project.
export const CORE_ROLES = [
  'product-analyst',
  'spec-validator',
  'solution-architect',
  'technical-designer',
  'security-reviewer',
  'delivery-planner',
  'test-engineer',
  'code-reviewer',
  'tech-writer',
  'devops-engineer',
];

// Bundled engineering practice skills, adapted from Superpowers (MIT). Sync
// renders them into .opencode/skills/ and `practices` assigns them to roles.
export const PRACTICES = [
  'factory-test-driven-development',
  'factory-systematic-debugging',
  'factory-verification-before-completion',
  'factory-receiving-review',
];
const [TDD, DEBUGGING, VERIFICATION, REVIEW] = PRACTICES;

export const DEFAULTS = {
  factoryVersion: VERSION,
  project: { name: 'Project', context: [] },
  cli: 'software-factory',
  // The model every feature runs on, as provider/model#variant. `model set`
  // checks and writes it. Null leaves the choice to OpenCode's default.
  model: null,
  openspec: 'npx -y @fission-ai/openspec@latest',
  paths: {
    changes: 'openspec/changes',
    roadmaps: 'docs/roadmap',
    board: '.factory/board/messages',
    state: '.factory/state',
    docs: 'docs',
    tests: 'tests',
    contracts: 'contracts',
  },
  stages: { threatModel: true, docs: true, deploy: false },
  loops: { test: 3, review: 2, design: 2 },
  // Upper bounds on simultaneous work: features in progress, and specialist
  // sessions across all of them. Two reviewers per feature need two sessions.
  parallel: { features: 4, agents: 8 },
  coverage: 80,
  // Commits, pushes, pull requests, merges and the configured deploy command run
  // without a prompt once their gates pass, and commands that delete are refused.
  // Set to false to ask a person for each of them instead.
  autoApprove: true,
  approvals: ['git push *', 'git reset --hard *', 'git clean *', 'rm -rf *'],
  deny: ['sudo *'],
  // Folders outside the project that unattended agents may enter. OpenCode's own
  // output folders are always open. Everything else is refused under `autoApprove`.
  externalDirectories: [],
  developers: {
    'backend-developer': {
      title: 'Senior Backend Engineer',
      description: 'Implements assigned backend tasks (APIs, domain logic, data access, integrations) with unit tests.',
      writes: ['src/**', 'lib/**', 'package.json', 'package-lock.json'],
      checks: [],
      skills: [],
    },
    'frontend-developer': {
      title: 'Senior Frontend Engineer',
      description: 'Implements assigned UI tasks with component tests, accessible states and test hooks.',
      writes: ['web/**', 'app/**', 'public/**', 'package.json', 'package-lock.json'],
      checks: [],
      skills: [],
    },
  },
  // Report permissions are granted separately for one assigned feature.
  roles: {
    'product-analyst': { writes: [], skills: [] },
    'spec-validator': { writes: [], skills: [] },
    'solution-architect': { writes: ['docs/adr/**', 'docs/architecture/**'], skills: [] },
    'technical-designer': { writes: ['contracts/**'], skills: [] },
    'security-reviewer': { writes: [], skills: [] },
    'delivery-planner': { writes: [], skills: [] },
    'test-engineer': {
      writes: ['tests/**', '**/tests/**', '**/*.test.*', '**/*.spec.*', 'playwright.config.*'],
      skills: [],
      checks: [],
    },
    'code-reviewer': { writes: [], skills: [] },
    'tech-writer': { writes: ['docs/**', '**/README.md', 'CHANGELOG.md'], skills: [] },
    'devops-engineer': {
      writes: ['infra/**', '.github/**', 'scripts/**', 'Dockerfile*', 'docker-compose*.yml', 'docs/runbooks/**'],
      skills: [],
      checks: [],
    },
  },
  // Practice skills each role loads before it starts. `developers` applies to
  // every developer role without its own key. Set `practices` to false to
  // render the skills without assigning them.
  practices: {
    factory: [VERIFICATION],
    coordinator: [DEBUGGING, VERIFICATION],
    developers: [TDD, DEBUGGING, VERIFICATION, REVIEW],
    'devops-engineer': [DEBUGGING, VERIFICATION, REVIEW],
    'test-engineer': [DEBUGGING, VERIFICATION, REVIEW],
    'tech-writer': [VERIFICATION, REVIEW],
    'code-reviewer': [VERIFICATION],
    'security-reviewer': [VERIFICATION],
    'spec-validator': [VERIFICATION],
    'product-analyst': [REVIEW],
    'solution-architect': [REVIEW],
    'technical-designer': [REVIEW],
    'delivery-planner': [REVIEW],
  },
  // Handoff evidence the director's `handoff` check requires on a build PASS.
  evidence: { tdd: true, rootCause: true },
  telemetry: {
    langfuse: {
      enabled: false,
      baseUrl: 'https://us.cloud.langfuse.com',
      environment: 'dev',
      credentials: { source: 'env' },
    },
  },
};

const isObject = (v) => v && typeof v === 'object' && !Array.isArray(v);
export function merge(base, override) {
  if (!isObject(base) || !isObject(override)) return override === undefined ? base : override;
  const out = { ...base };
  for (const [k, v] of Object.entries(override)) {
    if (k === '__proto__') throw Error('Invalid configuration key');
    out[k] = merge(base[k], v);
  }
  return out;
}

/** Walk up from `start` to the directory holding .factory/config.json. */
export function findRoot(start = process.cwd()) {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, CONFIG_FILE))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function loadConfig(root) {
  const file = join(root, CONFIG_FILE);
  const raw = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  // Developer roles replace (not merge with) the defaults so a project can drop them.
  const config = merge(DEFAULTS, { ...raw, developers: undefined });
  config.developers = raw.developers ?? DEFAULTS.developers;
  validate(config);
  config.roles = Object.fromEntries(
    CORE_ROLES.map((id) => [id, { ...config.roles[id], writes: roleWrites(config, id) }]),
  );
  return config;
}

// Rebase the built-in globs on the project's directories. Keep project-supplied
// write scopes intact, including custom test and documentation layouts.
export function roleWrites(config, id) {
  if (Object.hasOwn(config.developers, id)) return config.developers[id].writes;
  const writes = config.roles[id]?.writes || [];
  if (writes !== DEFAULTS.roles[id]?.writes && JSON.stringify(writes) !== JSON.stringify(DEFAULTS.roles[id]?.writes))
    return writes;
  const { docs, contracts, tests } = config.paths;
  return writes.map((glob) =>
    glob.replace(/^docs\//, () => docs + '/')
      .replace(/^contracts\//, () => contracts + '/')
      .replace(/^(\*\*\/)?tests\//, (_, prefix = '') => prefix + tests + '/'),
  );
}

const ID = /^[a-z][a-z0-9-]{1,40}$/;
const RESERVED = new Set([
  ...CORE_ROLES, 'factory', 'coordinator', 'build', 'plan', 'general', 'explore', 'compaction', 'title', 'summary', 'constructor',
]);
// OpenCode's short model form: provider/model with an optional #variant.
export const MODEL = /^[A-Za-z0-9][\w.@-]*\/[\w.@:/+-]+(?:#[\w.@:+-]+)?$/;
const singleLine = (v) => typeof v === 'string' && !!v.trim() && !/[\p{Cc}\u2028\u2029]/u.test(v);
const strings = (v) => Array.isArray(v) && v.every(singleLine);
const literalCommand = (v) => singleLine(v) && /^[a-zA-Z0-9_./@][a-zA-Z0-9_./@+-]*(?: [a-zA-Z0-9_./:@=+-]+)*$/.test(v);
const relative = (v) =>
  singleLine(v) && !/[\\:]/.test(v) && v.split('/').every((part) => part && part !== '.' && part !== '..');

function validateRole(errors, key, spec, developer) {
  if (!isObject(spec)) return errors.push(key + ': expected a role object');
  if (!Array.isArray(spec.writes) || (developer && !spec.writes.length) || !spec.writes.every(relative))
    errors.push(key + '.writes: list project-relative path globs');
  if (spec.skills !== undefined && !strings(spec.skills)) errors.push(key + '.skills: expected an array of skill names');
  if (spec.checks !== undefined && !strings(spec.checks)) errors.push(key + '.checks: expected an array of commands');
  for (const field of ['title', 'description']) {
    if (spec[field] !== undefined && !singleLine(spec[field])) errors.push(key + '.' + field + ': expected one line of text');
  }
  if (spec.color !== undefined && (typeof spec.color !== 'string' || !/^#[a-fA-F0-9]{6}$/.test(spec.color)))
    errors.push(key + '.color: expected a six-digit hex color such as #16a34a');
  if (spec.model !== undefined && (typeof spec.model !== 'string' || !MODEL.test(spec.model)))
    errors.push(key + '.model: expected provider/model, optionally with #variant');
}

function validatePractices(errors, config) {
  const { practices } = config;
  if (practices === false) return;
  if (!isObject(practices)) return errors.push('practices: expected false or a map of role ids to practice skills');
  const roles = new Set(['factory', 'coordinator', 'developers', ...CORE_ROLES, ...Object.keys(config.developers || {})]);
  for (const [id, list] of Object.entries(practices)) {
    if (!roles.has(id)) errors.push('practices.' + id + ': unknown role');
    if (!Array.isArray(list) || !list.every((name) => PRACTICES.includes(name)) || new Set(list).size !== list.length)
      errors.push('practices.' + id + ': list distinct bundled practices: ' + PRACTICES.join(', '));
  }
}

// Exact, non-interpolated commands. A mandatory final target argument prevents
// an approval for one environment being reused for a different environment.
function validateDeployment(errors, spec) {
  const { target, deploy, teardown } = spec || {};
  if (typeof target !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(target))
    errors.push('deployment.target: declare one environment name');
  for (const field of ['deploy', 'teardown']) {
    const command = spec?.[field];
    if (
      !literalCommand(command) || !command.includes(' ') ||
      command.split(' ').at(-1).replace(/^--[\w-]+=/, '') !== target
    )
      errors.push('deployment.' + field + ': provide a literal command ending in the declared target');
  }
  if (deploy === teardown) errors.push('deployment: deploy and teardown commands must differ');
}

export function validate(config) {
  const errors = [];
  if (!isObject(config.developers) || !Object.keys(config.developers).length)
    errors.push('developers: configure at least one developer role');
  for (const [id, d] of Object.entries(config.developers || {})) {
    if (!ID.test(id)) errors.push(`developers.${id}: role ids are lowercase kebab-case`);
    if (RESERVED.has(id)) errors.push(`developers.${id}: reserved role id`);
    validateRole(errors, 'developers.' + id, d, true);
  }
  if (!isObject(config.roles)) errors.push('roles: expected a core role map');
  for (const [id, role] of Object.entries(config.roles || {})) {
    if (!CORE_ROLES.includes(id)) errors.push('roles.' + id + ': unknown core role');
    validateRole(errors, 'roles.' + id, role, false);
    if (id === 'spec-validator' && role?.writes?.length)
      errors.push('roles.spec-validator.writes: independent validation is read-only');
    if (['security-reviewer', 'code-reviewer'].includes(id) && role?.writes?.length)
      errors.push('roles.' + id + '.writes: reviewers may edit only assigned reports');
  }
  for (const key of Object.keys(DEFAULTS.paths)) {
    const dir = config.paths?.[key];
    if (!relative(dir) || !/^[a-zA-Z0-9_.@][a-zA-Z0-9_.@+/-]*$/.test(dir))
      errors.push('paths.' + key + ': use a literal relative directory inside the project');
  }
  for (const key of Object.keys(DEFAULTS.stages))
    if (typeof config.stages?.[key] !== 'boolean') errors.push('stages.' + key + ': expected a boolean');
  for (const key of Object.keys(DEFAULTS.parallel)) {
    const n = config.parallel?.[key];
    if (!Number.isInteger(n) || n < 1 || n > 16) errors.push('parallel.' + key + ': expected an integer from 1 through 16');
  }
  if (config.stages?.deploy || config.deployment !== undefined) validateDeployment(errors, config.deployment);
  if (!strings(config.approvals) || !strings(config.deny)) errors.push('approvals and deny must be lists of commands');
  if (typeof config.autoApprove !== 'boolean') errors.push('autoApprove: expected a boolean');
  if (config.model !== null && (typeof config.model !== 'string' || !MODEL.test(config.model)))
    errors.push('model: expected provider/model, optionally with #variant');
  if (!strings(config.externalDirectories) || !config.externalDirectories.every((dir) => /^(?:\/|~\/|[A-Za-z]:[\\/])./.test(dir) && !/^[/~*]+$/.test(dir)))
    errors.push('externalDirectories: list absolute folders, such as /srv/shared');
  if (!literalCommand(config.cli)) errors.push('cli: expected a literal command');
  validatePractices(errors, config);
  for (const key of Object.keys(DEFAULTS.evidence))
    if (typeof config.evidence?.[key] !== 'boolean') errors.push('evidence.' + key + ': expected a boolean');
  const source = config.telemetry?.langfuse?.credentials?.source;
  if (!['env', 'aws-secrets-manager'].includes(source))
    errors.push('telemetry.langfuse.credentials.source: env or aws-secrets-manager');
  if (errors.length) throw Error('Invalid .factory/config.json\n  ' + errors.join('\n  '));
}

/** Resolve the project root and configuration, or fail with a helpful message. */
export function project(start) {
  // FACTORY_ROOT pins an exact worktree (used by the dashboard), never a parent.
  if (process.env.FACTORY_ROOT) {
    const root = resolve(process.env.FACTORY_ROOT);
    return { root, config: loadConfig(root) };
  }
  const root = findRoot(start);
  if (!root) throw Error('No .factory/config.json found. Run `software-factory init` in your project first.');
  return { root, config: loadConfig(root) };
}

export const roleIds = (config) => [...Object.keys(config.developers), ...CORE_ROLES];

/** Practice skills a role loads: its own key first, then the shared developer list. */
export function practicesFor(config, role) {
  const practices = config.practices;
  if (!isObject(practices)) return [];
  if (Object.hasOwn(practices, role)) return practices[role];
  return Object.hasOwn(config.developers, role) ? practices.developers || [] : [];
}
export const pathOf = (root, config, key) => join(root, config.paths[key]);

export const slug = (name) =>
  String(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60) || 'project';
