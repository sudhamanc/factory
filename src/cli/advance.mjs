// After a merge, release the feature and start the next one. A person turns this
// on with `supervise --continue`. It changes one file, the roadmap, and refuses
// to act on a checkout that holds anyone else's work.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { posix } from 'node:path';
import { rows } from '../dashboard/plan.mjs';
import { changeSets, dispatch, reservations } from './dispatch.mjs';
import { launch } from './launch.mjs';
import { recordPath } from './records.mjs';

const git = (root, ...args) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }).trim();

/** Set the status cell of the given rows, keeping every other character. */
export function markDone(text, track, ids) {
  const known = new Set(rows(text, track).map((row) => row.id));
  return text.split('\n').map((line) => {
    const cells = line.split('|');
    const id = cells[2]?.trim();
    if (!ids.includes(id) || !known.has(id) || cells[7] === undefined) return line;
    cells[7] = ' done ';
    return cells.join('|');
  }).join('\n');
}

function syncBase(root) {
  if (git(root, 'status', '--porcelain', '--untracked-files=no')) throw Error('the coordinator checkout has uncommitted changes');
  let upstream;
  try {
    upstream = git(root, 'rev-parse', '--abbrev-ref', '@{upstream}');
  } catch {
    return null; // A local-only branch has nothing to pull or push.
  }
  git(root, 'fetch', '--quiet');
  if (git(root, 'rev-list', '--count', '@{upstream}..HEAD') !== '0') throw Error(`the coordinator has commits that are not on ${upstream}`);
  git(root, 'merge', '--ff-only', '--quiet', '@{upstream}');
  return upstream;
}

/** Release this roadmap's merged features, then launch what became ready. */
export function advance(root, config, track, merged, { launcher = launch, ...options } = {}) {
  const claims = reservations(root, config.paths).filter((c) => c.track === track && merged.includes(c.id));
  if (merged.length && !claims.length) return null; // Another roadmap's features are not ours to release.
  if (claims.length) {
    const upstream = syncBase(root);
    // Only an archive on this branch proves the merge.
    const { archived } = changeSets(root, config.paths);
    const ready = claims.filter((c) => archived.has(c.id));
    if (!ready.length) return null;
    const file = posix.join(config.paths.roadmaps, track + '.md');
    const path = recordPath(root, file);
    const text = readFileSync(path, 'utf8');
    const next = markDone(text, track, ready.map((c) => c.id));
    if (next !== text) {
      writeFileSync(path, next);
      git(root, 'commit', '--quiet', '-m', `docs(roadmap): mark ${ready.map((c) => c.id).join(', ')} done`, '--', file);
      if (upstream) git(root, 'push', '--quiet');
    }
    // Last, so an interrupted round is repeated rather than lost.
    for (const c of ready) dispatch(root, config, track, { release: c.claim });
  }
  return launcher(root, config, track, options);
}
