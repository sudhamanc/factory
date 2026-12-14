import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { gate, checkpoint } from '../dashboard/control.mjs';
import { project } from '../config.mjs';

const ERRORS = {
  invalid:
    'Invalid arguments: run, change, stage and agent must match ^[a-z0-9][a-z0-9_-]{0,119}$ (use "intake" as the change before a change id exists)',
  conflict:
    'Conflicting transition: the run already exists, or the requested transition is not allowed in its current state. Run `checkpoint <run>` to read it.',
  missing: 'Unknown run id. Start it first with `start <run> <change> <stage> <agent>`.',
};

const USAGE = `usage: software-factory gate <operation> <run> [change stage agent]
operations: start <run> <change> <stage> <agent> | watch <run> | wait <run> | checkpoint <run>
            failed <run> | dispatched <run> <dispatch-uuid> | complete <run>`;

export async function main([op, run, change, stage, agent]) {
  if (!op || !run) {
    console.log(USAGE);
    return;
  }
  const { root, config } = project(process.cwd());
  const g = gate(join(root, config.paths.state));
  try {
    if (op === 'watch') {
      // Bounded lease: a lost factory session cannot advertise availability forever.
      const deadline = Date.now() + 15 * 60000;
      while (Date.now() < deadline) {
        const current = g.signal(run, 'heartbeat');
        if (current.state !== 'running') break;
        await sleep(15000);
      }
    }
    const result =
      op === 'wait'
        ? await checkpoint(g, run)
        : op === 'watch'
          ? { run, watch: 'ended' }
          : g.signal(run, op, { change, stage, agent, id: change });
    console.log(JSON.stringify(result));
  } catch (e) {
    const message = ERRORS[e.message];
    if (!message) throw e;
    console.log(JSON.stringify({ run, error: e.message, message }));
    process.exitCode = 1;
  } finally {
    g.close();
  }
}
