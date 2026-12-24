# Changelog

## Unreleased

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
- `npm run eval` runs opt-in pressure scenarios through `opencode run`, comparing a baseline without practices with the default configuration.
- Upgrade: run `software-factory sync`. Dispatch requires the practice skills, and build handoffs need the new evidence unless you turn it off.

## 0.1.0

Initial standalone release, extracted from the Galaxy 2.0 factory and made project-agnostic.

- `software-factory` CLI: `init`, `sync`, `doctor`, `dashboard`, `board`, `log`, `gate`, `telemetry check`.
- Agent and command templates rendered from `.factory/config.json`, with configurable developer roles, write scopes, checks, skills, stages, approvals and per-role overlays.
- One shared developer template replaces the per-language developer prompts.
- Dashboard: Overview, Kanban, Project plan, Threads, Agents and Insights, with project-agnostic roadmap dependency parsing.
- Langfuse tracing plugin, inert outside enabled projects, with environment or AWS Secrets Manager credentials and per-project trace tags.
