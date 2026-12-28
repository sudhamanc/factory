// Watch every reserved feature from one terminal. A director stops silently when
// a prompt waits in a session nobody has open, or when it ended its turn because
// no agent slot was free. This shows the first and resumes the second.
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { posix } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { loadConfig, project } from '../config.mjs';
import { readLink, worktrees } from '../coordinator.mjs';
import { gate, working } from '../dashboard/control.mjs';
import { parseLog } from '../dashboard/state.mjs';
import { reservations } from './dispatch.mjs';
import { directors, sessionList } from './feature.mjs';
import { parkedChanges } from './park.mjs';
import { recordPath } from './records.mjs';

const exec = promisify(execFile);
const USAGE = 'Usage: supervise [--once [--json]] [--interval <seconds>]';
const NUDGES = 3;
// Longer than one `gate watch`. A slow test suite can also take this long, so it is only shown.
const LONG = 20 * 60000;
// These states wait for a person, so they ring the terminal bell once.
const ATTENTION = new Set(['needs approval', 'needs an answer', 'held', 'blocked', 'needs you', 'not started', 'not linked', 'long command']);

/** One request to the OpenCode background server. Throws when it is unreachable or refuses. */
export async function opencode(method, path, body) {
  const args = ['api', method, path, ...(body ? ['--data', JSON.stringify(body)] : [])];
  const { stdout } = await exec('opencode', args, { timeout: 30000, maxBuffer: 16 * 1024 * 1024 });
  return stdout.trim() ? JSON.parse(stdout).data : null;
}

async function git(cwd, ...args) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  return (await exec('git', args, { cwd, timeout: 30000, env })).stdout.trim();
}

const archivedId = (dir) => dir.replace(/^\d{4}-\d{2}-\d{2}-/, '');

// Archiving happens on the feature branch, so the archive reaches the integration
// branch only through the merge. This also holds for squash merges.
async function merged(root, paths, id) {
  await git(root, 'fetch', '--quiet').catch(() => '');
  for (const ref of ['HEAD', '@{upstream}']) {
    const names = await git(root, 'ls-tree', '--name-only', ref, posix.join(paths.changes, 'archive') + '/').catch(() => '');
    if (names.split('\n').some((name) => archivedId(posix.basename(name)) === id)) return true;
  }
  return false;
}

function logFile(checkout, paths, id) {
  const archive = recordPath(checkout, paths.changes, 'archive');
  const done = existsSync(archive) ? readdirSync(archive).find((dir) => archivedId(dir) === id) : undefined;
  return { archived: Boolean(done), file: recordPath(checkout, paths.changes, ...(done ? ['archive', done] : [id]), 'factory/log.md') };
}

/** Decide one feature's state from what was observed. The first match wins. */
export function classify(f) {
  if (f.parked) return { state: 'parked' };
  if (f.merged) return { state: 'merged', detail: 'mark it done and release it in the coordinator' };
  if (f.checkout && !f.linked)
    return { state: 'not linked', detail: `it keeps its own run ledger. Once its agents finish, run \`feature start ${f.id}\`` };
  if (f.choices) return { state: 'needs you', detail: `several directors: ${f.choices.join(', ')}. Choose one with \`feature start ${f.id} --session <id>\`` };
  if (!f.session) return { state: 'not started', detail: `run \`feature start ${f.id}\`` };
  if (f.approvals.length)
    return { state: 'needs approval', detail: f.approvals.map((p) => `${p.action}: ${(p.resources || []).join(' && ')}`).join('; ') };
  if (f.questions) return { state: 'needs an answer', detail: 'open the session to answer its question' };
  if (f.held) return { state: 'held', detail: `paused run ${f.held}` };
  if ((f.active || f.agents) && f.long)
    return { state: 'long command', detail: `${f.long.minutes} min: ${f.long.command}. Open the session and stop it if it hangs` };
  if (f.active || f.agents) return { state: 'working', detail: f.agents ? `${f.agents} agent${f.agents > 1 ? 's' : ''}` : 'director' };
  if (f.logStatus === 'BLOCKED') return { state: 'blocked', detail: 'its last report asks for a decision' };
  return { state: 'idle' };
}

export async function observe(root, config, api = opencode) {
  const { paths } = config;
  const claims = reservations(root, paths);
  const parked = parkedChanges(root, paths);
  const trees = worktrees(root);
  const running = Object.keys((await api('get', '/api/session/active')) || {});
  const children = new Map();
  for (const id of running) {
    // A session can end between the two requests.
    const parent = (await api('get', '/api/session/' + id).catch(() => null))?.parentID;
    if (parent) children.set(parent, (children.get(parent) || 0) + 1);
  }
  const ledger = gate(recordPath(root, paths.state), config.loops);
  try {
    const { runs } = ledger.snapshot();
    const free = Math.max(0, config.parallel.agents - runs.filter(working).length);
    const list = [];
    for (const { id } of claims) {
      const checkout = trees.find((tree) => tree.branch === 'change/' + id)?.path;
      const own = runs.filter((r) => r.change === id);
      const open = own.filter((r) => r.state === 'running');
      const f = { id, checkout, parked: parked.has(id), approvals: [], runs: open.map((r) => r.run) };
      if (checkout && !f.parked) {
        const link = readLink(checkout, loadConfig(checkout));
        f.linked = Boolean(link);
        f.session = link?.session;
        f.checkpoint = link?.checkpoint;
        if (link && !f.session) {
          const found = directors(await api('get', sessionList(checkout)), checkout);
          if (found.length > 1) f.choices = found;
          else [f.session] = found;
        }
        const { archived, file } = logFile(checkout, paths, id);
        f.merged = archived && (await merged(root, paths, id));
        const log = existsSync(file) ? readFileSync(file, 'utf8') : '';
        f.logStatus = parseLog(log).at(-1)?.status;
        f.held = own.find((r) => r.state === 'paused')?.run;
        // Heartbeats are left out: only a new record counts as progress.
        f.progress = JSON.stringify([log.length, archived, own.map((r) => [r.run, r.state, r.attempt])]);
      }
      if (f.session && !f.merged) {
        const at = '?location%5Bdirectory%5D=' + encodeURIComponent(checkout);
        f.approvals = (await api('get', '/api/permission/request' + at)) || [];
        f.questions = ((await api('get', '/api/form' + at)) || []).length;
        f.active = running.includes(f.session);
        f.agents = children.get(f.session) || 0;
        const shells = (await api('get', '/api/shell' + at)) || [];
        const slow = shells.filter((s) => s.status === 'running' && !/ gate watch /.test(s.command) && Date.now() - s.time.started > LONG)
          .sort((a, b) => a.time.started - b.time.started)[0];
        if (slow) f.long = { command: slow.command.replace(/\s+/g, ' ').slice(0, 100), minutes: Math.floor((Date.now() - slow.time.started) / 60000) };
      }
      Object.assign(f, classify(f));
      // Replaces `gate watch` while this runs. A run is renewed only when every
      // open run of the feature still has a live agent.
      if (['working', 'long command'].includes(f.state) && open.length && f.agents >= open.length) for (const r of open) ledger.signal(r.run, 'heartbeat');
      list.push(f);
    }
    return { features: list, free };
  } finally {
    ledger.close();
  }
}

const RESUME = (f) =>
  `Continue ${f.id}. You ended your turn with work left and no agent running. First process any agent result you have not recorded. Then follow "Resuming" and "Feature session" in your instructions, ` +
  'and start at the first stage whose gate is not met.' +
  (f.runs.length ? ` These runs have no live agent: ${f.runs.join(', ')}. Reconcile each with \`gate checkpoint\` before a new assignment.` : '') +
  (f.checkpoint ? ' The human asked for `--checkpoint plan`: start no build work until they have approved the plan.' : '') +
  ' If only the human can unblock this, ask with the question tool. Never pass a hold, a requested checkpoint or an open question on your own.';

/** Choose which idle directors to resume. `memory` persists between rounds. */
export function plan({ features, free }, memory) {
  // A director at work without an agent is about to ask for a slot.
  let slots = free - features.filter((f) => f.state === 'working' && !f.agents).length;
  const resume = [];
  for (const f of features) {
    const seen = memory.get(f.id) || { idle: 0, nudges: 0 };
    if (seen.progress !== f.progress) seen.nudges = 0;
    seen.progress = f.progress;
    seen.idle = f.state === 'idle' ? seen.idle + 1 : 0;
    memory.set(f.id, seen);
    if (f.state !== 'idle') continue;
    if (seen.nudges >= NUDGES) Object.assign(f, { state: 'needs you', detail: `no progress after ${NUDGES} prompts` });
    else if (slots <= 0) Object.assign(f, { state: 'waiting', detail: 'for a free agent slot' });
    else if (seen.idle >= 2) {
      // Two rounds in a row: a finished agent may be about to wake it.
      slots--;
      seen.nudges++;
      seen.idle = 0;
      resume.push(f);
      Object.assign(f, { state: 'resumed', detail: `prompt ${seen.nudges} of ${NUDGES}` });
    }
  }
  return resume;
}

function table({ features, free }) {
  const width = Math.max(...features.map((f) => f.id.length));
  return [...features.map((f) => `  ${f.id.padEnd(width)}  ${f.state}${f.detail ? ' · ' + f.detail : ''}`), `  ${free} agent slots free`].join('\n');
}

// Two supervisors would prompt the same director twice.
function lock(root, paths) {
  const file = recordPath(root, paths.state, 'supervisor.pid');
  const pid = existsSync(file) ? Number(readFileSync(file, 'utf8')) : 0;
  if (Number.isInteger(pid) && pid > 0 && pid !== process.pid) {
    let alive = true;
    try {
      process.kill(pid, 0);
    } catch (e) {
      alive = e.code === 'EPERM';
    }
    // A leftover file can name a reused process ID, so an old one does not count.
    if (alive && Date.now() - statSync(file).mtimeMs < 10 * 60000) throw Error(`A supervisor is already running (process ${pid})`);
  }
  const renew = () => writeFileSync(file, String(process.pid), { mode: 0o600 });
  renew();
  return renew;
}

export async function supervise(root, config, options = {}) {
  const { interval = 30, api = opencode, print = console.log, wait = sleep, rounds = Infinity } = options;
  const renew = lock(root, config.paths);
  const memory = new Map(), alerted = new Map();
  let last;
  for (let round = 0; round < rounds; round++) {
    if (round) await wait(interval * 1000);
    renew();
    let view;
    try {
      view = await observe(root, config, api);
    } catch (e) {
      const text = `Cannot read the current state: ${String(e.message).split('\n')[0]}`;
      if (text !== last) print(text);
      last = text;
      continue;
    }
    if (!view.features.length) return print('No reserved features. Run `launch <roadmap>` to start some.');
    for (const f of plan(view, memory)) {
      await api('post', `/api/session/${f.session}/prompt`, { text: RESUME(f) }).catch((e) =>
        Object.assign(f, { detail: 'could not be prompted: ' + String(e.message).split('\n')[0] }));
    }
    const text = table(view);
    const alert = view.features.some((f) => ATTENTION.has(f.state) && alerted.get(f.id) !== f.state);
    for (const f of view.features) alerted.set(f.id, f.state);
    if (text !== last) print(`${new Date().toLocaleTimeString()}${alert ? '\x07' : ''}\n${text}`);
    last = text;
    if (view.features.every((f) => ['merged', 'parked'].includes(f.state)))
      return print('Every feature is merged or parked. Return to the coordinator to release them and claim more.');
  }
}

export async function main(args) {
  const options = {};
  while (args.length) {
    const key = args.shift();
    if (key === '--once') options.once = true;
    else if (key === '--json') options.json = true;
    else if (key === '--interval') options.interval = Number(args.shift());
    else throw Error(USAGE);
  }
  if ((options.json && !options.once) ||
      (options.interval !== undefined && !(Number.isInteger(options.interval) && options.interval >= 5 && options.interval <= 3600)))
    throw Error(USAGE);
  const { root, config } = project();
  if (readLink(root, config)) throw Error('Run `supervise` in the coordinator checkout');
  if (!options.once) return supervise(root, config, options);
  const view = await observe(root, config);
  if (options.json) console.log(JSON.stringify(view, null, 2));
  else console.log(view.features.length ? table(view) : 'No reserved features.');
}
