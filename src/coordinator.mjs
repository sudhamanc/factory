// A feature session works in its own worktree but shares the coordinator's
// gate ledger, so holds, agent limits and the dashboard see every feature.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadConfig, project } from './config.mjs';
import { recordPath } from './cli/records.mjs';

/** Registered worktrees with their branch, from Git rather than any payload. */
export function worktrees(root) {
  const text = execFileSync('git', ['worktree', 'list', '--porcelain', '-z'], {
    cwd: root, encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'],
  });
  return text.split('\0\0').map((row) => row.split('\0')).filter((fields) => fields[0].startsWith('worktree ')).map((fields) => ({
    path: fields[0].slice(9),
    branch: fields.find((f) => f.startsWith('branch refs/heads/'))?.slice(18) ?? null,
  }));
}

const linkFile = (root, config) => recordPath(root, config.paths.state, 'coordinator.json');

/** The feature checkout's link, or null in a coordinator. */
export function readLink(root, config) {
  const file = linkFile(root, config);
  if (!existsSync(file)) return null;
  let link;
  try {
    link = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw Error('Unreadable coordinator link. Run `feature start` again in the coordinator');
  }
  // The file is local state. Trust it only when it names another worktree of this repository.
  if (typeof link?.root !== 'string' || resolve(link.root) === resolve(root) ||
      !worktrees(root).some((tree) => tree.path === link.root))
    throw Error('Coordinator link does not name a worktree of this repository. Run `feature start` again in the coordinator');
  return link;
}

export function writeLink(root, config, link) {
  mkdirSync(recordPath(root, config.paths.state), { recursive: true, mode: 0o700 });
  writeFileSync(linkFile(root, config), JSON.stringify(link) + '\n', { mode: 0o600 });
}

/** Like project(), but resolves a feature checkout to its coordinator. */
export function coordinator(start) {
  const { root, config } = project(start);
  if (!existsSync(join(root, '.git'))) return { root, config };
  const link = readLink(root, config);
  return link ? { root: link.root, config: loadConfig(link.root) } : { root, config };
}
