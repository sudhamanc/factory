import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { practicesFor, roleIds } from './config.mjs';

const skillPath = (name) => `skills/${name}/SKILL.md`;
export const skillDirs = ['.opencode', '.agents', '.claude'];
const architecture = skillPath('architecture-brief');

export const openSpecArgs = ['init', '--tools', 'opencode', '--scope', 'project', '--no-animation'];

// Project files may come from an untrusted checkout. Never follow symlinked
// parents when seeding documentation or looking for local skills.
function inspect(root, rel) {
  let path = root;
  let stat;
  for (const part of rel.split(/[\\/]/)) {
    if (part === '..') throw Error(`Invalid project path: ${rel}`);
    path = join(path, part);
    stat = lstatSync(path, { throwIfNoEntry: false });
    if (stat?.isSymbolicLink()) throw Error(`Refusing symlink in project path: ${rel}`);
    if (!stat) return;
  }
  return stat;
}

const skillExists = (root, path) => skillDirs.some((dir) => inspect(root, join(dir, path))?.isFile());

export function seedStandards(root, config, { check = false, agents, skill }) {
  const brief = join(config.paths.docs, 'architecture', 'brief.md').split(sep).join('/');
  const checks = config.roles['test-engineer']?.checks || [];
  const readme = `# ${config.project.name}

## Development

Read [AGENTS.md](AGENTS.md) for project guidance and constraints.
${checks.length ? '\nProject checks\n\n' + checks.map((s) => '- `' + s + '`').join('\n') + '\n' : ''}
## Architecture and delivery

The [architecture brief](${brief}) describes components and design constraints.
The factory establishes it with the OpenCode \`architecture-brief\` skill.
Track proposed changes in \`${config.paths.changes}\` and feature plans in \`${config.paths.roadmaps}\`.
`;
  const missing = [];
  const required = [
    ['AGENTS.md', agents],
    ['README.md', readme],
  ];
  if (!skillExists(root, architecture)) required.push([`.opencode/${architecture}`, skill]);
  for (const [rel, body] of required) {
    if (inspect(root, rel)) continue;
    missing.push(rel);
    if (check) continue;
    const path = join(root, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, body, { flag: 'wx' });
  }
  return missing;
}

const openSpecSkills = ['openspec-propose', 'openspec-archive-change'];
const practiceSkills = (config) => [...new Set(['factory', 'coordinator', ...roleIds(config)].flatMap((role) => practicesFor(config, role)))];

/** Skills every feature checkout must contain. */
export const requiredSkills = (config) => [...openSpecSkills, 'architecture-brief', ...practiceSkills(config)];

/** Fast, offline checks. Never execute a command from an untrusted project. */
export function standards(root, config, { beforeBrief = false } = {}) {
  const results = [];
  const requireCheck = (name, pass, hint) => results.push({ name, pass: Boolean(pass), detail: pass ? '' : hint });
  const content = (path) => inspect(root, path)?.isFile() && Boolean(readFileSync(join(root, path), 'utf8').trim());
  const skill = (name) => skillDirs.some((dir) => content(join(dir, skillPath(name))));
  const repair = `run ${config.openspec} ${openSpecArgs.join(' ')}`;
  for (const file of ['AGENTS.md', 'README.md'])
    requireCheck(file, content(file), 'run software-factory sync and document the project');
  if (config.openspec.startsWith('npx -y @fission-ai/openspec@')) {
    const [major, minor] = process.versions.node.split('.').map(Number);
    requireCheck('Node.js ≥ 22.20 for OpenSpec', major > 22 || (major === 22 && minor >= 20), process.version);
    requireCheck(
      'OpenSpec latest channel',
      config.openspec.endsWith('@latest'),
      'set openspec to npx -y @fission-ai/openspec@latest in .factory/config.json and run software-factory sync',
    );
  }
  requireCheck('OpenSpec initialised', Boolean(inspect(root, config.paths.changes)?.isDirectory()), repair);
  requireCheck('OpenSpec skills', openSpecSkills.every(skill), repair);
  requireCheck('Architecture brief skill', skill('architecture-brief'), 'run software-factory sync');
  const practices = practiceSkills(config);
  if (practices.length)
    requireCheck('Practice skills', practices.every(skill), 'run software-factory sync');
  if (!beforeBrief) {
    const brief = join(config.paths.docs, 'architecture', 'brief.md');
    requireCheck('Architecture brief', content(brief), `run the solution architect in brief mode to write ${brief}`);
  }
  return results;
}
