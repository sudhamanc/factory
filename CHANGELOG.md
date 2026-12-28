# Changelog

## Unreleased

Unattended features: no approval stalls, and roadmaps that claim in parallel.

- **Changed default:** `autoApprove` lets commits, pushes, merges and a configured deployment run without a prompt. Commands that delete files, branches or GitHub data, and force pushes, are refused. Teardown still asks. Set it to `false` for the earlier prompts.
- `assign` refuses a deployment without current test and review evidence.
- `launch <roadmap>` claims every ready feature, starts its director without a terminal and supervises them.
- `supervise` shows which features wait for an approval, an answer or a slot, renews the slots of live agents and prompts idle directors up to three times.
- `dispatch <roadmap> --check` names rows without usable `Writes`, shared paths and active changes outside the roadmaps. `--claim` refuses until they are fixed. `exclusive` marks a feature that must run alone.
- `park` sets an unfinished change aside so it stops blocking claims.
- `launch`, `feature start` and `supervise` adopt a director that is already open in a feature checkout. `--session` chooses one when there are several.
- `supervise` flags commands that run for more than 20 minutes (`long command`) and checkouts without a link to the coordinator (`not linked`).
- `launch` and `feature start` accept `--checkpoint plan`, so each feature's director pauses for your approval of the plan. Before, the option stopped at the coordinator.
- `launch` and `feature start` check that the last commit contains the required skills, including OpenSpec's in `.agents/skills/`, before they reserve a feature or create a worktree.
- The director prompt fits its size limit with deployment on, and the test covers that setup.
- Documentation checked against the code: approval rules, unattended runs and their limits, upgrading, removal and install commands.
- Upgrade: run `software-factory sync` and start a fresh OpenCode session. Replace `-` in the `Writes` column of unfinished rows.

Fewer repeated stages, guarded fix rounds and one director per feature.

- Docs are written before testing. Writing them after the reviews made the approvals stale, so every documented feature was tested and reviewed twice.
- `assign` accepts ticked `test` and `docs` tasks again, so a re-test after a fix no longer fails with `Already completed`.
- Fix assignments need `--files <a,b>`. `assign` refuses an issue or file that another agent holds, and `handoff` rejects a PASS that changed any other file.
- `feature start <change>` creates a reserved feature's worktree and opens its own director. Its `assign`, `handoff`, `gate` and `diagnose` calls share the coordinator's ledger.
- `assign` enforces `parallel.agents` across all features and returns the free slots.
- `log check` compares instants, so a commit with a local time offset no longer hides a stale log.
- `@opencode/plugin` 2.6.7, a clean type check, and a type check step in CI.
- Langfuse tracing records background subagents again. OpenCode returns from the dispatch before the subagent starts and reports the end as `session.execution.succeeded`, so no subagent was traced. Resumed sessions get their own observation.
- Upgrade: run `software-factory sync` and start a fresh OpenCode session.

Faster handoffs and more parallel work, with every existing check kept.

- `assign` and `handoff --record` replace eleven separate director steps per build task with two. `assign` also rejects a wrong owner, stale receipt, held change or second writer before the agent runs.
- Rolling build dispatch: `dispatch --build <change> --running <ids>` refills free slots after each report instead of after each batch. `[after: 1.1]` lets a task wait for named tasks instead of the whole preceding group.
- `parallel.features` (4) and `parallel.agents` (8, previously a fixed four calls). Features waiting for a person or a merge no longer use a slot.
- Debugging and receiving-review practices load when they apply instead of in every session. Both reviews finish before one combined fix round starts.
- `diagnose` reports minutes per stage, idle minutes and peak parallel runs.
- Upgrade: run `software-factory sync` and start a fresh OpenCode session. Existing plans and configuration keep working.

Engineering practices adapted from [Superpowers](https://github.com/obra/superpowers) v7.1.0 (MIT), bound to factory handoffs and evidence.

- Bundled skills rendered into `.opencode/skills/factory-*/` with a license notice: test-driven development, systematic debugging, verification before completion and receiving review, plus the requirements-intake and run-diagnosis workflows.
- `practices` assigns practice skills per role, with a shared `developers` default and `false` to opt out. Roles accept an optional OpenCode `model`.
- `evidence.tdd` and `evidence.rootCause`: a build PASS must carry a red-green cycle or exemption per assigned ID, and a fix PASS a root cause per issue naming an existing file. The evidence ledger records IDs and paths only.
- Prompts: test-first builds and fix assignments for developers, root-cause hypotheses in test defects, reports treated as claims by both reviewers with Missing, Extra and Misunderstood gaps, `## Global constraints` and `## Review focus` in `tasks.md`, and fix rounds that move to a fresh session on the last permitted round and to the designer after three failed attempts.
- `/factory-intake` interviews the human and has the analyst write one `docs/requirements/<id>.md`. `software-factory intake confirm|check` records and verifies the human's confirmation; agents are denied `confirm`, and requirements documents are protected from feature writers and build tasks.
- `/factory-diagnose` and `software-factory diagnose <change> [--json]` report a run's timeline and signals, each citing a log line, thread, run or evidence key.
- `npm run eval` runs opt-in pressure scenarios through `opencode run`, comparing a baseline without practices with the default configuration. Agents may load skills, the scenarios test rules found in the skills, and the report shows whether a skill was read.
- Dashboard: archived sessions stay Archived, and malformed agent names in old logs no longer appear in the role filter.
- CI runs lint and all tests on each push.
- Upgrade: run `software-factory sync`. Dispatch requires the practice skills, and build handoffs need the new evidence unless you turn it off.

## 0.1.0

Initial standalone release, extracted from the Galaxy 2.0 factory and made project-agnostic.

- `software-factory` CLI: `init`, `sync`, `doctor`, `dashboard`, `board`, `log`, `gate`, `telemetry check`.
- Agent and command templates rendered from `.factory/config.json`, with configurable developer roles, write scopes, checks, skills, stages, approvals and per-role overlays.
- One shared developer template replaces the per-language developer prompts.
- Dashboard: Overview, Kanban, Project plan, Threads, Agents and Insights, with project-agnostic roadmap dependency parsing.
- Langfuse tracing plugin, inert outside enabled projects, with environment or AWS Secrets Manager credentials and per-project trace tags.
