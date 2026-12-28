---
description: Resume the software factory on an existing OpenSpec change (or roadmap) from its last completed stage
agent: factory
subagent: false
---

Resume factory work on: $ARGUMENTS

If that is a change id, follow "Resuming" in your instructions: read `{{changes}}/$1/factory/log.md` and run `{{openspec}} status --change $1 --json`, then continue from the first stage whose gate is not met. Check `{{cli}} validation check $1` in the feature checkout before resuming design or later stages. A missing or stale validation requires stage `validate-spec`, or the human's `{{cli}} validation accept $1`, and fresh test and review receipts.

If it is a roadmap path or initiative id, run `{{cli}} dispatch <initiative-id>` in the coordinator checkout. Reconcile every current reservation, worktree and gate before claiming additional ready features. Never replay an uncertain dispatch.
