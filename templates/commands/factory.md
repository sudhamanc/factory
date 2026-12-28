---
description: Run the {{project}} software factory on a high-level requirement (scope → requirements → independent validation → design → plan → build → docs → test → review → archive)
agent: factory
subagent: false
---

New requirement for the software factory:

$ARGUMENTS

Run the full pipeline from your instructions, starting at Stage 0 (Intake). Work automatically through every stage and hand off to the specialist subagents. Stop only for BLOCKED escalations, a required approval, a `--checkpoint plan` request, the `{{cli}} launch` step that a person runs, or the final report.
