import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const VERSION = JSON.parse(readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8')).version;
export const CONFIG_FILE = '.factory/config.json';

// Roles every factory needs. Developer roles are configured per project.
export const CORE_ROLES = [
  'product-analyst',
  'solution-architect',
  'technical-designer',
  'security-reviewer',
  'delivery-planner',
  'test-engineer',
  'code-reviewer',
  'tech-writer',
  'devops-engineer',
];

export const DEFAULTS = {
  factoryVersion: VERSION,
  project: { name: 'Project', context: [] },
  cli: 'software-factory',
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
  coverage: 80,
  approvals: ['git push *', 'git reset --hard *', 'git clean *', 'rm -rf *'],
  deny: ['sudo *'],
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
  // Core roles. Projects may add writes, skills, checks or a description; the
  // shared change-record paths are always granted where a role needs them.
  roles: {
    'product-analyst': { writes: [], skills: [] },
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
  for (const [k, v] of Object.entries(override)) out[k] = merge(base[k], v);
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
  return config;
}

const ID = /^[a-z][a-z0-9-]{1,40}$/;
export function validate(config) {
  const errors = [];
  for (const id of Object.keys(config.developers)) {
    if (!ID.test(id)) errors.push(`developers.${id}: role ids are lowercase kebab-case`);
    if (CORE_ROLES.includes(id) || id === 'factory') errors.push(`developers.${id}: reserved role id`);
    const d = config.developers[id];
    if (!Array.isArray(d.writes) || !d.writes.length)
      errors.push(`developers.${id}.writes: list at least one path glob`);
  }
  for (const [k, v] of Object.entries(config.paths))
    if (typeof v !== 'string' || v.startsWith('/') || v.includes('..'))
      errors.push(`paths.${k}: use a relative path inside the project`);
  if (!Object.keys(config.developers).length) errors.push('developers: configure at least one developer role');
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
export const pathOf = (root, config, key) => join(root, config.paths[key]);

export const slug = (name) =>
  String(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60) || 'project';
