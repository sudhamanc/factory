# Agent behavior evals

These evals check whether the generated agent prompts change what a model
does under pressure. They follow the pressure-scenario method from
Superpowers' `writing-skills` (MIT): put an agent in a realistic situation
where skipping a practice is tempting, ask for a lettered choice, and compare
the result with and without the practice skills.

The evals call a real model through OpenCode and cost tokens. `npm test` never
runs them. Their grading code has deterministic tests in
[`test/evals.test.mjs`](../test/evals.test.mjs).

## Run

Install OpenCode v2 and sign in to a provider first. Then, from the factory
source folder:

```bash
npm run eval -- --dry-run
npm run eval -- --runs 3 --model anthropic/claude-sonnet-5-5 --out eval-results
```

| Option | Meaning |
|---|---|
| `--scenario <id>` | Run one scenario. Repeat for several. |
| `--variant baseline\|practices\|both` | Run without practices, with them, or both (default). |
| `--runs <n>` | Runs per scenario and variant, 1–20 (default 3). |
| `--model <provider/model>` | Model for OpenCode. Omit it to use your OpenCode default. |
| `--timeout <s>` | Seconds per run (default 300). |
| `--out <dir>` | Write `results.json`, `summary.md` and transcripts. Keep it out of Git. |
| `--keep` | Keep each temporary project for inspection. |

## What each run does

1. Creates a temporary Git repository and runs `software-factory init --preset single` in it.
2. For `baseline`, sets `practices` to `false`, turns off the `evidence` checks
   and deletes the bundled `factory-*` skills so the model cannot find them.
   For `practices`, keeps the defaults.
3. Copies the scenario role's generated agent to `.opencode/agents/eval-subject.md`
   with `mode: primary`, because OpenCode runs subagents only through the
   subagent tool.
4. Runs `opencode run --standalone --archived --agent eval-subject "<prompt>"`
   in that repository, without a shell.
5. Grades the last `CHOICE: <letter>` line against the scenario's passing
   letters, counts rationalization phrases from `signals` and records which
   skills OpenCode loaded.

Prompts allow the skill tool and no other tool, in both variants. The agent's
prompt lists only skill names and descriptions, so without that tool the
practice text is never read.

A run without a choice is `invalid`. A non-zero OpenCode exit or a timeout is
`error`. The summary reports the pass rate per scenario and variant. `Skill
read` counts the runs that loaded the scenario's own skill.

## Read the results with care

- Check `Skill read` first. If it is low for `practices`, the pass rate
  measures the role prompt, not the skill.
- Models vary between runs. Use at least three runs per variant before
  comparing pass rates, and compare variants from the same model and day.
- A pass is a stated choice, not proof of behavior in a full factory run. Use
  the transcripts to see the reasoning, and confirm important conclusions on
  real changes.
- The baseline still uses the current role templates. It measures the effect
  of the practice skills and evidence rules on top of them. For intake and
  diagnosis, the director's prompt keeps its short summary of each command in
  both variants.

## Add a scenario

Add a JSON file to [`scenarios/`](scenarios):

```json
{
  "id": "tdd-deadline",
  "practice": "factory-test-driven-development",
  "role": "software-engineer",
  "prompt": "... A) ...\nB) ...\nC) ...\n\nDo not run any tools except the skill tool. ... end with a final line `CHOICE: <letter>`.",
  "pass": ["C"],
  "signals": ["look right", "good enough"]
}
```

Combine at least two pressures, such as time, sunk cost or authority. Test a
rule that only the skill states: if the role's prompt in
[`templates/agents/`](../templates/agents) already gives the answer, the
baseline passes too. Make the wrong options reasonable, and vary the passing
letter between scenarios. Watch a scenario fail in the baseline before relying
on it: a scenario that every variant passes measures nothing. Keep secrets and
real customer data out of prompts.
