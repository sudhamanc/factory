import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { gate, checkpoint } from '../dashboard/control.mjs';
import { validChange, validRun } from '../identity.mjs';
import { coordinator } from '../coordinator.mjs';

const ERRORS = {
  invalid:
    'Invalid arguments. Use a UUID run, a change up to 80 characters (or intake), stage and agent up to 64, and comma-separated assigned IDs or n/a.',
  conflict:
    'Conflicting transition: the run already exists, or the requested transition is not allowed in its current state. Run `checkpoint <run>` to read it.',
  missing: 'Unknown run id. Start it first with `start <run> <change> <stage> <agent> [assigned]`.',
};

const USAGE = `usage: software-factory gate <operation> <run> [change stage agent assigned]
operations: start <run> <change> <stage> <agent> [assigned] | watch <run> | wait <run> | checkpoint <run>
            failed <run> | dispatched <run> <dispatch-uuid> | complete <run>`;

export async function main([op, run, change, stage, agent, assigned, ...extra]) {
  if (!op || !run) {
    console.log(USAGE);
    return;
  }
  const { root, config } = coordinator(process.cwd());
  const g = gate(join(root, config.paths.state), config.loops);
  try {
    if (op === 'start' && (extra.length || !validRun(run) || (change !== 'intake' && !validChange(change))))
      throw Error('invalid');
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
          : g.signal(run, op, { change, stage, agent, assigned, id: change });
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
