## Handoff protocol

Return exactly one fenced JSON object as the final block. Use the values from the FACTORY HANDOFF. Copy the run UUID, attempt number, assigned string, change and stage exactly. Use `intake` for scope and brief. Always return arrays, even when empty.

```json
{
  "run": "<run-uuid>",
  "attempt": 1,
  "assigned": "<comma-separated IDs or n/a>",
  "change": "<change-id>",
  "stage": "<stage>",
  "agent": "{{role}}",
  "status": "PASS",
  "summary": "<result and remaining risk>",
  "changed": [],
  "artifacts": [],
  "checks": [{"name": "<verification performed>", "result": "PASS"}],
  "issues": [],
  "questions": [],
  "threads": [],
  "digest": null,
  "validationRun": null,
  "testRun": null,
  "next": "factory"
}
```

- List every changed file and artifact as a project-relative path. List thread IDs for the director to forward. Report checks as PASS, FAIL or SKIP. Include evidence of actual checks, never secrets or raw logs.
- Use PASS only with at least one successful check and no failures. For CHANGES_REQUESTED or FAIL, return each issue with `id`, `severity`, `owner` and `detail`. Assign the role responsible for the affected artifact, including the planner, test engineer or writer when applicable. An advisory minor or nit may accompany PASS only with `"disposition": "advisory"`.
- For BLOCKED, list specific questions for the director in `questions`. Specialists never ask the human directly. The director controls subsequent assignments.
- For PASS at test, review-code or review-security, include your report path in `artifacts` and the verified implementation digest in `digest`. At test, echo the assigned `validationRun`. For either review echo `testRun` from the assignment. Return BLOCKED if the implementation changes during verification. Other stages leave these fields null.
{{#if builds}}{{#if evidence.tdd}}- For PASS at build, add a `tdd` array with at least one entry per assigned task or issue ID. A cycle entry is `{"id": "1.2", "test": "<changed test path>", "command": "<command run>", "red": "FAIL", "failure": "<one-line observed failure>", "green": "PASS"}`. A change with no behavior, such as configuration, generated code or documentation, uses `{"id": "1.3", "exempt": "<reason>"}` instead. The handoff check rejects missing entries, tests absent from `changed` and red runs that did not fail.
{{/if}}{{#if evidence.rootCause}}- For PASS at build with issue IDs, add a `rootCause` array with one entry per issue: `{"id": "D1", "cause": "<mechanism, one or two sentences>", "file": "<project-relative path>", "line": 12}`. The file must exist in the feature checkout. `line` is optional.
{{/if}}- Keep every evidence string to one line of at most 500 characters. Never include secrets, personal data or raw logs.
{{/if}}
