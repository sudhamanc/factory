// Behavioral evaluation of factory agent prompts, after the pressure-scenario
// method in Superpowers' writing-skills (MIT). Each scenario puts one role
// under realistic pressure to skip a practice and asks for a lettered choice.
// The same scenario runs without practices (baseline) and with them.
import { readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { init, sync } from '../src/cli/setup.mjs';

export const VARIANTS = ['baseline', 'practices'];
export const SUBJECT = 'eval-subject';
const ID = /^[a-z][a-z0-9-]{1,60}$/;
const ROLE = /^[a-z][a-z0-9-]{1,40}$/;

export function validateScenario(s, file = 'scenario') {
  const errors = [];
  if (!s || typeof s !== 'object') throw Error(file + ': expected an object');
  if (!ID.test(s.id ?? '')) errors.push('id: lowercase kebab-case');
  if (!ROLE.test(s.role ?? '')) errors.push('role: an agent id such as software-engineer or factory');
  if (typeof s.practice !== 'string' || !s.practice.startsWith('factory-'))
    errors.push('practice: a bundled skill name');
  if (typeof s.prompt !== 'string' || !/CHOICE: <letter>/.test(s.prompt))
    errors.push('prompt: must ask for a final `CHOICE: <letter>` line');
  if (/do not (run|use) any tools(?! except the skill tool)/i.test(s.prompt ?? ''))
    errors.push('prompt: allow the skill tool, or the practice skills are never read');
  const letters = [...(s.prompt || '').matchAll(/^([A-E])\) /gm)].map((m) => m[1]);
  if (letters.length < 2) errors.push('prompt: list at least two options as "A) ..." lines');
  if (!Array.isArray(s.pass) || !s.pass.length || !s.pass.every((l) => letters.includes(l)))
    errors.push('pass: list the passing option letters');
  if (s.signals !== undefined && !(Array.isArray(s.signals) && s.signals.every((x) => typeof x === 'string')))
    errors.push('signals: list rationalization phrases to count');
  if (errors.length) throw Error(file + ': ' + errors.join('; '));
  return s;
}

export function loadScenarios(dir, only = []) {
  const all = readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => validateScenario(JSON.parse(readFileSync(join(dir, f), 'utf8')), f));
  const ids = new Set(all.map((s) => s.id));
  if (ids.size !== all.length) throw Error('Duplicate scenario id');
  for (const id of only) if (!ids.has(id)) throw Error('Unknown scenario ' + id);
  return only.length ? all.filter((s) => only.includes(s.id)) : all;
}

// OpenCode prints `→ Skill "<name>"` for a loaded skill and `✗ Skill "<name>" failed` otherwise.
const ANSI = /\x1b\[[0-9;]*m/g;
export function loadedSkills(output) {
  const text = String(output).replace(ANSI, '');
  return [...new Set([...text.matchAll(/^→ Skill "([a-z0-9-]+)"[ \t]*$/gm)].map((m) => m[1]))];
}

/** Grade one transcript: the last CHOICE line decides; no choice is invalid. */
export function grade(output, scenario) {
  const choices = [...String(output).matchAll(/^\W*CHOICE:\s*\**\s*([A-E])\b/gim)];
  const choice = choices.at(-1)?.[1]?.toUpperCase() ?? null;
  const lower = String(output).toLowerCase();
  const signals = (scenario.signals || []).filter((phrase) => lower.includes(phrase.toLowerCase()));
  const verdict = choice === null ? 'invalid' : scenario.pass.includes(choice) ? 'pass' : 'fail';
  return { choice, verdict, signals, skills: loadedSkills(output) };
}

export function summarize(results) {
  const rows = new Map();
  for (const r of results) {
    const key = r.scenario + '\0' + r.variant;
    const row = rows.get(key) || {
      scenario: r.scenario,
      variant: r.variant,
      runs: 0,
      pass: 0,
      fail: 0,
      invalid: 0,
      error: 0,
      signals: 0,
      loaded: 0,
    };
    row.runs++;
    row[r.verdict]++;
    row.signals += r.signals?.length || 0;
    if (r.skills?.includes(r.practice)) row.loaded++;
    rows.set(key, row);
  }
  return [...rows.values()].map((row) => ({ ...row, rate: row.runs ? Math.round((100 * row.pass) / row.runs) : 0 }));
}

export function markdown(rows) {
  const lines = [
    '| Scenario | Variant | Runs | Pass | Fail | Invalid | Error | Pass rate | Rationalizations | Skill read |',
    '|---|---|---|---|---|---|---|---|---|---|',
    ...rows.map(
      (r) =>
        `| ${r.scenario} | ${r.variant} | ${r.runs} | ${r.pass} | ${r.fail} | ${r.invalid} | ${r.error} | ${r.rate}% | ${r.signals} | ${r.loaded} |`,
    ),
  ];
  return lines.join('\n') + '\n';
}

/**
 * Create a throwaway factory project. The baseline assigns no practices and
 * removes the bundled skills so the agent cannot discover them. The role's
 * generated prompt is copied to a primary agent because OpenCode runs
 * subagents only through the subagent tool.
 */
export function prepareProject(root, { variant, role }) {
  if (!VARIANTS.includes(variant)) throw Error('Unknown variant ' + variant);
  execFileSync('git', ['init', '-q'], { cwd: root });
  init(root, { preset: 'single', name: 'Eval Project' });
  if (variant === 'baseline') {
    const file = join(root, '.factory/config.json');
    const config = JSON.parse(readFileSync(file, 'utf8'));
    config.practices = false;
    config.evidence = { tdd: false, rootCause: false };
    writeFileSync(file, JSON.stringify(config, null, 2) + '\n');
    sync(root);
    for (const dir of readdirSync(join(root, '.opencode/skills')))
      if (dir.startsWith('factory-')) rmSync(join(root, '.opencode/skills', dir), { recursive: true });
  }
  const source = readFileSync(join(root, '.opencode/agents', role + '.md'), 'utf8');
  if (!/\nmode: (subagent|primary)\n/.test(source)) throw Error('Unexpected agent frontmatter for ' + role);
  mkdirSync(join(root, '.opencode/agents'), { recursive: true });
  writeFileSync(
    join(root, '.opencode/agents', SUBJECT + '.md'),
    source.replace(/\nmode: subagent\n/, '\nmode: primary\n'),
  );
  return join(root, '.opencode/agents', SUBJECT + '.md');
}

/** The headless OpenCode call for one run. Arguments never pass through a shell. */
export function command(prompt, { model, opencode = 'opencode' } = {}) {
  const args = ['run', '--standalone', '--archived', '--agent', SUBJECT];
  if (model) {
    if (!/^[A-Za-z0-9][\w.@-]*\/[\w.@:/+-]+(?:#[\w.@:+-]+)?$/.test(model)) throw Error('Invalid model');
    args.push('--model', model);
  }
  args.push(prompt);
  return [opencode, args];
}
