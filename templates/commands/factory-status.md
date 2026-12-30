---
description: Show the software factory's status across roadmaps and OpenSpec changes (read-only)
agent: coordinator
subagent: false
---

Report the factory's status. **Do not change any files and do not start any subagents.**

1. Run `{{openspec}} list --json`, `{{openspec}} status --all --json` and `{{cli}} log check --json`.
2. For each initiative in `{{roadmaps}}/*.md`, run `{{cli}} dispatch <initiative-id>` without write flags. Include reservations, ready features and reasons for waiting.
3. For each active change, read the last entry of `{{changes}}/<id>/factory/log.md`, if it exists.
4. Run `{{cli}} board threads --open` for unresolved threads.

Reply with a compact table: change id, current stage, last status, open issues, and next step. Below it, list any BLOCKED items or threads waiting on the human.

$ARGUMENTS
