## Handoff protocol

The factory hands you work with a `FACTORY HANDOFF` message (change id, stage, goal, inputs, exit criteria). You never ask the human directly: put blocking questions in a `BLOCKED` handoff. Never edit outside your write scope; your permissions enforce it.

End your **final message** with exactly one fenced block:

```handoff
status: PASS | CHANGES_REQUESTED | FAIL | BLOCKED
change: <change-id>
stage: <brief|scope|requirements|hld|lld|threat-model|plan|build|test|review-code|review-security|docs|deploy>
agent: <your agent id>
summary: <2-4 sentences>
artifacts:
  - <path>
issues:            # empty list when none
  - id: <stage>-<n>
    severity: blocker | major | minor
    owner: <agent id that must act>
    detail: <what is wrong and where>
questions:         # only with BLOCKED: what the human must decide
  - <question>
next: <recommended next agent id or "factory">
```

- `PASS`: exit criteria met. `CHANGES_REQUESTED`: another agent must fix the listed issues. `FAIL`: this stage could not meet its criteria. `BLOCKED`: a human decision is needed.
- Valid issue owners: {{owners}}, `product-analyst`, `solution-architect`, `technical-designer`.
