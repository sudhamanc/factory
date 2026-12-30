// Claim every ready feature, prepare its worktree, start its director without a
// terminal and keep watch. A person runs this once instead of one terminal each.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { project } from '../config.mjs';
import { readLink } from '../coordinator.mjs';
import { validName } from '../identity.mjs';
import { dispatch } from './dispatch.mjs';
import { checkBase, prepareFeature, startDirector } from './feature.mjs';
import { requireModel } from './model.mjs';
import { parkedChanges } from './park.mjs';
import { background, main as supervise, supervisor } from './supervise.mjs';

const USAGE = 'Usage: launch <roadmap> [--limit 1..16] [--checkpoint plan] [--continue] [--background | --no-watch]';

export function launch(root, config, name, { limit = undefined, checkpoint = undefined, run = undefined, print = console.log } = {}) {
  if (!existsSync(join(root, '.git'))) throw Error('Feature sessions need a Git repository');
  if (readLink(root, config)) throw Error('Run `launch` in the coordinator checkout');
  // Look for uncommitted setup before reserving anything.
  const next = dispatch(root, config, name, { limit }).ready;
  for (const { id } of next) checkBase(root, config, { id, track: name });
  if (next.length && config.model) requireModel(config.model, root, (...args) => (run ?? spawnSync)('opencode', args, { cwd: root, encoding: 'utf8', timeout: 60000 }));
  const { ready, waiting, current } = dispatch(root, config, name, { limit, claim: true });
  const parked = parkedChanges(root, config.paths);
  const started = [], failed = [];
  // An earlier launch may have been interrupted, so existing claims are covered too.
  for (const { id } of [...current, ...ready].filter((c) => !parked.has(c.id))) {
    try {
      const feature = prepareFeature(root, config, id, { checkpoint });
      const { resumed } = startDirector(root, feature, run);
      started.push(id);
      print(`${resumed ? 'Already open' : 'Started'}  ${id}  ${feature.checkout}`);
    } catch (e) {
      failed.push(id);
      print(`Not started  ${id}  ${e.message}`);
    }
  }
  for (const { id, reason } of waiting) if (!started.includes(id) && !failed.includes(id)) print(`Waiting  ${id}  ${reason}`);
  if (started.length > config.parallel.agents)
    print(`${started.length} directors share ${config.parallel.agents} agents (parallel.agents). The others wait for a free slot.`);
  return { started, failed, waiting };
}

export async function main([name, ...args]) {
  let limit, checkpoint, watch = true, detach = false, more = false;
  while (args.length) {
    const key = args.shift();
    if (key === '--no-watch') watch = false;
    else if (key === '--background') detach = true;
    else if (key === '--continue') more = true;
    else if (key === '--checkpoint' && args[0] === 'plan') checkpoint = args.shift();
    else if (key === '--limit') limit = Number(args.shift());
    else throw Error(USAGE);
  }
  if (!validName(name) || (!watch && (detach || more))) throw Error(USAGE);
  const { root, config } = project();
  if (more && !config.autoApprove) throw Error('`--continue` commits and pushes the roadmap, so it needs `autoApprove`');
  const { started, failed } = launch(root, config, name, { limit, checkpoint });
  if (failed.length) process.exitCode = 1;
  if (!watch || !started.length) return;
  const options = more ? ['--continue', name, ...(limit ? ['--limit', String(limit)] : []), ...(checkpoint ? ['--checkpoint', checkpoint] : [])] : [];
  if (!detach) return supervise(options);
  const running = supervisor(root, config.paths);
  if (running) return console.log(`The running supervisor (process ${running}) also watches these features.` + (more ? ' Restart it with `supervise --stop` to use `--continue`.' : ''));
  const { pid, log } = background(root, config, options);
  console.log(`Supervising in the background (process ${pid}). Output: ${log}`);
}
