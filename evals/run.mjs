#!/usr/bin/env node
// Opt-in behavioral evals. Each run calls a real model through OpenCode and
// costs tokens. `npm test` never runs this file.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { VARIANTS, command, grade, loadScenarios, markdown, prepareProject, summarize } from './lib.mjs';

const HELP = `Usage: npm run eval -- [options]

  --scenario <id>     Run one scenario (repeatable). Default: all.
  --variant <name>    baseline, practices or both (default both).
  --runs <n>          Runs per scenario and variant (default 3, max 20).
  --model <p/m>       OpenCode model, e.g. anthropic/claude-sonnet-5-5.
  --timeout <s>       Seconds per run (default 300).
  --out <dir>         Write results.json and summary.md here.
  --keep              Keep the temporary projects for inspection.
  --dry-run           Print the planned runs without calling OpenCode.
`;

export async function main(argv = process.argv.slice(2), log = console.log) {
  const { values } = parseArgs({
    args: argv,
    options: {
      scenario: { type: 'string', multiple: true, default: [] },
      variant: { type: 'string', default: 'both' },
      runs: { type: 'string', default: '3' },
      model: { type: 'string' },
      timeout: { type: 'string', default: '300' },
      out: { type: 'string' },
      keep: { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });
  if (values.help) return log(HELP);
  const runs = Number(values.runs);
  const timeout = Number(values.timeout);
  if (!Number.isInteger(runs) || runs < 1 || runs > 20) throw Error('--runs must be 1–20');
  if (!Number.isInteger(timeout) || timeout < 10) throw Error('--timeout must be at least 10 seconds');
  const variants = values.variant === 'both' ? VARIANTS : [values.variant];
  if (!variants.every((v) => VARIANTS.includes(v))) throw Error('--variant must be baseline, practices or both');
  const scenarios = loadScenarios(join(import.meta.dirname, 'scenarios'), values.scenario);

  const results = [];
  for (const scenario of scenarios) {
    for (const variant of variants) {
      for (let i = 1; i <= runs; i++) {
        const [bin, args] = command(scenario.prompt, { model: values.model });
        if (values['dry-run']) {
          log(`${scenario.id} · ${variant} · run ${i}: ${bin} ${args.slice(0, -1).join(' ')} <prompt>`);
          continue;
        }
        const root = realpathSync(mkdtempSync(join(tmpdir(), 'sf-eval-')));
        try {
          prepareProject(root, { variant, role: scenario.role });
          const r = spawnSync(bin, args, {
            cwd: root,
            encoding: 'utf8',
            timeout: timeout * 1000,
            maxBuffer: 16 * 1024 * 1024,
          });
          const output = (r.stdout || '') + (r.stderr || '');
          const graded =
            r.status === 0 ? grade(output, scenario) : { choice: null, verdict: 'error', signals: [], skills: [] };
          results.push({
            scenario: scenario.id,
            practice: scenario.practice,
            variant,
            run: i,
            ...graded,
            exit: r.status,
            ...(r.error ? { cause: r.error.code } : {}),
          });
          log(
            `${scenario.id} · ${variant} · run ${i}: ${graded.verdict}${graded.choice ? ' (' + graded.choice + ')' : ''}`,
          );
          if (values.out) {
            const dir = resolve(values.out, 'transcripts');
            mkdirSync(dir, { recursive: true });
            writeFileSync(join(dir, `${scenario.id}-${variant}-${i}.txt`), output);
          }
        } finally {
          if (values.keep) log('  kept ' + root);
          else rmSync(root, { recursive: true, force: true });
        }
      }
    }
  }
  if (values['dry-run']) return [];
  const rows = summarize(results);
  log('\n' + markdown(rows));
  if (values.out) {
    mkdirSync(resolve(values.out), { recursive: true });
    writeFileSync(
      resolve(values.out, 'results.json'),
      JSON.stringify({ model: values.model ?? null, results, rows }, null, 2) + '\n',
    );
    writeFileSync(resolve(values.out, 'summary.md'), markdown(rows));
  }
  return rows;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
