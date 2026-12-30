#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { VERSION, loadConfig, project } from '../src/config.mjs';
import { openSpecArgs, standards } from '../src/standards.mjs';

const HELP = `software-factory ${VERSION}: an OpenSpec-driven software factory for opencode

Setup
  init [--name <name>] [--preset fullstack|single] [--no-openspec] [--force]
                       Add the factory to the current project
  sync [--check] [--force] [--change <id>]
                       Regenerate .opencode/agents and commands from .factory/
  doctor               Check prerequisites and configuration
  standards [--before-brief]       Verify project documents and required skills offline

Daily use
  dispatch <roadmap-id> [--limit <n>]  Show eligible features and blocked work
    [--check | --claim | --release <uuid> | --build <change> [--running <ids>] | --verify <change> <target-sha>]
  dashboard [--port 4711]          Mission control for this project
  board <command> …                Collaboration board (post, reply, threads, show, ack, fix, verify, close, reopen)
  log --change <id> …              Append a factory log entry; \`log check\` audits logs
  model [--json] | model list      Show the model features run on, or the models available
  model set <provider/model[#variant]> [--running | --feature <change>]
                       Check a model and save it for new features, running ones too, or one feature
  model reset <change>             Return a feature to the project's model
  launch <roadmap-id> [--limit <n>] [--checkpoint plan] [--continue] [--background | --no-watch]
                       Claim ready features, start their directors and supervise them
  supervise [--once [--json]] [--interval <seconds>] [--no-notify] [--background]
    [--continue <roadmap-id> [--limit <n>] [--checkpoint plan]] | supervise --stop
                       Show stalled features and resume idle directors. --continue releases
                       merged features and starts the next ones
  park <change> [--reason <text>] | park --resume <change> | park --list
                       Set an old change aside so it stops blocking claims
  feature start <change> [--path <dir>] [--session <id>] [--checkpoint plan] [--no-open]
                       Create a reserved feature's worktree and open its own director
  assign <change> <stage> <agent> [ids] [--files <a,b>]
                       Check and register one dispatch and print its handoff block
  handoff <run-uuid>               Validate one JSON report from stdin in the coordinator
    [--record [--decision <text>]]   and log it, tick its tasks, post its status and complete the run
  validation digest <change> <source.md>  Hash proposal, scenarios and independent source
  validation check <change>        Require a current independent spec review or your acceptance
  validation accept <change> [--reason <text>]
                       Accept the current spec without a validator PASS (run it yourself; agents are denied)
  evidence digest|check <change>   Hash the feature checkout or verify test and review evidence
  lessons save                     Record a shadow lesson from JSON on stdin after a confirmed review
  lessons list [--role <id>] [--change <id>]  Inspect lessons in the coordinator
  lessons retract <id>              Withdraw a lesson using {"reason":"…"} on stdin
  gate <operation> <run> …         Cooperative pause/resume/retry checkpoints
  diagnose <change> [--json]       Read-only run diagnosis with cited log, board, gate and evidence records
  intake check <docs/requirements/x.md>    Show whether a human confirmed the document's current content
  intake confirm <docs/requirements/x.md>  Record your confirmation (run it yourself; agents are denied)
  telemetry check                  Verify Langfuse credentials and connectivity

Then, in opencode, talk to the coordinator agent, or use:
                    /factory-intake <idea>   /factory <requirement>   /factory-status
                    /factory-resume <change-id>   /factory-diagnose <change-id> <what went wrong>
`;

const flag = (args, name) => args.includes(`--${name}`);
const option = (args, name) => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? undefined : args[i + 1];
};

function report({ written = [], unchanged = [], conflicts = [], removed = [], created = [] }, check) {
  for (const f of created) console.log(`  ${check ? 'missing' : 'created'}  ${f}`);
  for (const f of written) console.log(`  ${check ? 'outdated' : 'wrote   '} .opencode/${f}`);
  for (const f of removed) console.log(`  ${check ? 'stale   ' : 'removed '} .opencode/${f}`);
  for (const f of conflicts) console.log(`  skipped  .opencode/${f} (hand-written or edited; use --force to replace)`);
  if (!created.length && !written.length && !removed.length && !conflicts.length)
    console.log(`  ${unchanged.length} files up to date`);
}

async function main(argv) {
  const [cmd, ...args] = argv;
  switch (cmd) {
    case undefined:
    case 'help':
    case '--help':
    case '-h':
      console.log(HELP);
      return;
    case 'version':
    case '--version':
    case '-v':
      console.log(VERSION);
      return;
    case 'init': {
      const { init } = await import('../src/cli/setup.mjs');
      const root = resolve(option(args, 'dir') || process.cwd());
      const result = init(root, {
        name: option(args, 'name'),
        preset: option(args, 'preset'),
        force: flag(args, 'force'),
      });
      console.log(`Software factory added to ${root}`);
      report(result);
      const config = loadConfig(root);
      if (!existsSync(join(root, 'openspec')) && !flag(args, 'no-openspec')) {
        console.log(`\nInitialising OpenSpec (${config.openspec} init)…`);
        const [bin, ...rest] = config.openspec.split(' ');
        const r = spawnSync(bin, [...rest, ...openSpecArgs], {
          cwd: root,
          stdio: ['ignore', 'inherit', 'inherit'],
          timeout: 120_000,
        });
        if (r.status !== 0)
          throw Error(`OpenSpec setup failed. Retry with ${config.openspec} ${openSpecArgs.join(' ')}`);
      }
      if (!flag(args, 'no-openspec')) {
        const failed = standards(root, config, { beforeBrief: true }).filter((c) => !c.pass);
        if (failed.length) throw Error(failed.map((c) => `${c.name}: ${c.detail}`).join('\n'));
      }
      console.log(`
Next steps
  1. Review README.md and AGENTS.md (purpose, stack, commands, constraints).
  2. Review .factory/config.json: developer roles, their write scopes and check commands.
     Optional: add role guidance in .factory/roles/<role>.md. Then run \`software-factory sync\`.
  3. Run \`software-factory standards --before-brief\`.
  4. In OpenCode, /factory <your requirement> establishes the architecture brief before implementation.
  5. Run \`software-factory doctor\` and watch progress with \`software-factory dashboard\`.`);
      return;
    }
    case 'sync': {
      const { sync } = await import('../src/cli/setup.mjs');
      const { root } = project();
      const check = flag(args, 'check');
      const change = option(args, 'change');
      if (flag(args, 'change') && !change) throw Error('Expected --change <id>');
      const result = sync(root, { check, change, force: flag(args, 'force') });
      report(result, check);
      if (check && (result.created.length || result.written.length || result.removed.length)) process.exitCode = 1;
      if (result.conflicts.length) process.exitCode = 1;
      return;
    }
    case 'standards': {
      const { root, config } = project();
      const checks = standards(root, config, { beforeBrief: flag(args, 'before-brief') });
      const failed = checks.filter((c) => !c.pass);
      if (failed.length) throw Error(failed.map((c) => `${c.name}: ${c.detail}`).join('\n'));
      console.log(`Passed ${checks.length} project standards checks.`);
      return;
    }
    case 'doctor': {
      const { doctor } = await import('../src/cli/setup.mjs');
      const results = doctor(process.cwd());
      for (const c of results) console.log(`${c.pass ? '✔' : c.warn ? '⚠' : '✖'} ${c.name}${c.detail ? `  · ${c.detail}` : ''}`);
      const required = results.filter((c) => !c.warn && !c.name.includes('(optional)'));
      if (required.some((c) => !c.pass)) process.exitCode = 1;
      return;
    }
    case 'dashboard':
    case 'ui': {
      const { serve } = await import('../src/dashboard/server.mjs');
      const { root } = project();
      await serve(root, Number(option(args, 'port') || 4711));
      return;
    }
    case 'dispatch':
      return (await import('../src/cli/dispatch.mjs')).main(args);
    case 'board':
      return (await import('../src/cli/board.mjs')).main(args);
    case 'log':
      return (await import('../src/cli/log.mjs')).main(args);
    case 'launch':
      return (await import('../src/cli/launch.mjs')).main(args);
    case 'supervise':
      return (await import('../src/cli/supervise.mjs')).main(args);
    case 'model':
      return (await import('../src/cli/model.mjs')).main(args);
    case 'park':
      return (await import('../src/cli/park.mjs')).main(args);
    case 'feature':
      return (await import('../src/cli/feature.mjs')).main(args);
    case 'assign':
      return (await import('../src/cli/assign.mjs')).main(args);
    case 'handoff':
      return (await import('../src/cli/handoff.mjs')).main(args);
    case 'validation':
      return (await import('../src/cli/handoff.mjs')).validation(args);
    case 'lessons':
      return (await import('../src/cli/lessons.mjs')).main(args);
    case 'evidence':
      return (await import('../src/cli/handoff.mjs')).evidence(args);
    case 'gate':
      return (await import('../src/cli/gate.mjs')).main(args);
    case 'diagnose': {
      const { featureCheckout } = await import('../src/cli/handoff.mjs');
      const { coordinator } = await import('../src/coordinator.mjs');
      return (await import('../src/diagnose.mjs')).main(args, { project: coordinator, featureCheckout });
    }
    case 'intake':
      return (await import('../src/intake.mjs')).main(args, { project });
    case 'telemetry': {
      const { root, config } = project();
      const { provider } = await import('../src/dashboard/telemetry.mjs');
      if (!config.telemetry.langfuse.enabled)
        throw Error('Set telemetry.langfuse.enabled to true in .factory/config.json first.');
      const r = await provider(config)(1, null);
      console.log(`Langfuse reachable for ${root}: ${r.observations.length} factory observations in the last day.`);
      return;
    }
    default:
      console.error(`Unknown command: ${cmd}\n\n${HELP}`);
      process.exitCode = 2;
  }
}

main(process.argv.slice(2)).catch((e) => {
  console.error(e.message || e);
  process.exit(1);
});
