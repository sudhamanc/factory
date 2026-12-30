# Factory agent definition review

All eight findings from the [baseline review](https://github.com/sudhamanc/factory/tree/7cffc003ee64bea0bed52439c930e2c69d2d55b0) have implementation changes and regression coverage. The [README](../README.md#feature-permissions-and-review-evidence) describes the operator workflow.

## Controls and tests

| Finding | Implemented behavior | Regression coverage |
|---|---|---|
| 1. Deployment approval | [Configuration](../docs/configuration.md#deployment-policy) defaults to deployment off. Enabling it requires distinct deploy and teardown commands bound to a target. Teardown always requires approval. Deployment requires current test and review evidence, and approval only when [`autoApprove`](../docs/configuration.md#automatic-approval) is `false`. | [Generated permission decisions](../test/agent-permissions.test.mjs) |
| 2. Report ownership | [Scoped permissions](../src/render.mjs) grant each reviewer its own report in the assigned change. The director owns logging. [Handoff checks](../src/cli/handoff.mjs) reject reported edits to another feature or another role’s report. | [Permissions](../test/agent-permissions.test.mjs) and [handoffs](../test/review-evidence.test.mjs) |
| 3. Stale approvals | [Evidence checks](../src/evidence.mjs) bind tests to the whole checkout, both reviews to the feature's own files, and each to its report hash. A feature's own change requires fresh testing and both reviews. A [merge](how-it-works.md#after-a-merge) requires fresh testing, and reviews only if it touched the feature's files. | [Retests, changed reports and archived records](../test/review-evidence.test.mjs), [merges](../test/merge-evidence.test.mjs) |
| 4. Late scope failures | The [plan validator](../src/dispatch.mjs) checks every task before selecting a build batch, including later stages and completed tasks. Assign one writer to shared release notes. | [Plan and path checks](../test/plan-scope.test.mjs) |
| 5. Concurrent assignments | The [handoff](../templates/partials/handoff.md) echoes the run UUID, attempt, change, stage, agent and assigned IDs. [Board threads](../src/cli/board.mjs) can target a recipient run and assignment. | [Run and thread isolation](../test/run-identity.test.mjs) |
| 6. Advisory findings | [Reviewers](../templates/agents/security-reviewer.md) record minor findings and nits as advisory messages. A major or blocking finding prevents PASS and requires a verified fix. | [Verdict checks](../test/review-evidence.test.mjs) |
| 7. Role configuration | [Validation](../src/config.mjs) checks metadata and reserved names. The renderer quotes dynamic frontmatter and derives built-in write scopes from project paths. | [Custom layouts and metadata](../test/agent-permissions.test.mjs) |
| 8. Identifier limits | [Feature IDs](../src/identity.mjs) support 2–80 characters. The director uses a separate UUID for each run and reserves `intake` for the brief and scope. The [trace plugin](../plugin/handoff.ts) accepts the same 80-character maximum and preserves older trace labels. | [Long IDs and retry limits](../test/run-identity.test.mjs) |

## Independent validation and lessons

The [spec validator](../templates/agents/spec-validator.md) challenges the proposed scenarios against an independent statement of user intent. [Validation tests](../test/spec-validation.test.mjs) cover copied inputs, missing evidence and changes to the source. The [handoff tests](../test/review-evidence.test.mjs) verify that replacing a validation invalidates both completed tests and tests still in flight.

[Review lessons](../src/lessons.mjs) preserve a cue, proposed action and source references for human evaluation. [Provenance tests](../test/lessons.test.mjs) cover duplicates and withdrawals. [Dashboard tests](../test/lesson-view.test.mjs) check the read-only view.

## Engineering practices, intake and diagnosis

| Control | Implemented behavior | Regression coverage |
|---|---|---|
| Practice skills | [Bundled skills](../templates/skills) adapted from Superpowers (MIT) render with a license notice and are assigned per role through `practices`. Files without the generated marker are reported as conflicts and symlinked targets are refused. | [Rendering, overrides, conflicts and size limits](../test/practices.test.mjs) |
| TDD and root-cause evidence | The [handoff check](../src/cli/handoff.mjs) requires a red-green cycle of a changed test or an exemption per assigned ID, and a root cause naming an existing file per fixed issue. The ledger stores IDs and paths only. | [Evidence rules and persistence](../test/review-evidence.test.mjs) |
| Human-confirmed intake | [Intake receipts](../src/intake.mjs) bind exact bytes to a confirmation that agents are denied. Requirements documents are protected from feature writers and build tasks. | [Receipts, worktrees and permissions](../test/intake-diagnose.test.mjs), [intake handoffs](../test/review-evidence.test.mjs) |
| Human-accepted spec | [`validation accept`](how-it-works.md#accepting-a-spec-yourself) binds a person's decision to the exact proposal and scenarios. Agents are denied it, and it needs a terminal. | [Acceptance and permissions](../test/accept-spec.test.mjs) |
| Run diagnosis | [`diagnose`](../src/diagnose.mjs) reads the log, gate, evidence and board records and cites each signal. | [Signals and citations](../test/intake-diagnose.test.mjs) |
| Behavior evals | [Pressure scenarios](../evals/README.md) compare prompts with and without practices through `opencode run`. | [Grading and project isolation](../test/evals.test.mjs) |

These controls shape and record agent behavior. They cannot prove that a test failed before its code existed or that a person, rather than another process, ran `intake confirm` or `validation accept`. Read exemptions and root causes, and use the evals to measure whether a prompt change helps.

## Unattended features

| Control | Implemented behavior | Regression coverage |
|---|---|---|
| Automatic approval | With [`autoApprove`](configuration.md#automatic-approval), [generated rules](../src/render.mjs) allow the director's Git writes and refuse commands that delete or force-push. | [Permission decisions](../test/agent-permissions.test.mjs) |
| Deployment evidence | [`assign`](../src/cli/assign.mjs) refuses a deployment without current test and review evidence. | [Assignment checks](../test/assign.test.mjs) |
| Feature sessions | [`launch`](../src/cli/launch.mjs), [`feature start`](../src/cli/feature.mjs) and [`supervise`](../src/cli/supervise.mjs) start, adopt and prompt directors. The coordinator may run `launch` and the background supervisor after a prompt. Other agents are denied all three. | [Feature sessions](../test/feature.test.mjs) |
| Coordinator limits | [Its rules](../src/render.mjs) allow roadmap edits and three subagents, and deny building, accepting a spec, confirming intake, merging and deploying. | [Permission decisions](../test/agent-permissions.test.mjs) |
| Factory model | [`model`](../src/cli/model.mjs) checks a model before saving it, and a start fails rather than fall back. | [Coordinator](../test/coordinator.test.mjs) |
| Claims and parking | [`dispatch --check`](../src/dispatch.mjs) names rows that block parallel work, and [`park`](../src/cli/park.mjs) sets a change aside. | [Dispatch](../test/dispatch.test.mjs) and [parking](../test/feature.test.mjs) |

Refusals match command text and the evidence check before a merge is a prompt instruction. See the [limits of unattended runs](how-it-works.md#limits-of-unattended-runs).

## Updating an existing project

1. Keep deployment disabled until the project has reviewed both target-specific commands. Check existing tasks for an owner, a literal `[files: ...]` list and a `verify:` condition.
2. Run `software-factory sync` in the coordinator. Commit the result, then run `software-factory feature start <id> --no-open` in the coordinator for each running feature. See [Upgrading](getting-started.md#upgrading).
3. Start new runs with UUIDs. Obtain [independent validation](how-it-works.md#independent-spec-validation) for active changes before accepting downstream [structured handoffs](how-it-works.md#handoffs). Old Markdown reports alone cannot satisfy the new evidence check.
4. Before staging, restore neutral prompts with `software-factory sync`. Verify `software-factory sync --check` and `software-factory evidence check <id>` in the feature checkout. Keep the local evidence ledger out of Git.

## Verification boundary

The permission tests evaluate generated rules using inert commands. Confirm the teardown prompt, the deployment prompt if `autoApprove` is `false`, and the effect of declining them in the installed OpenCode version before enabling deployment. OpenCode rules govern its tools. A separate process with filesystem access can still change files. The director must compare actual diffs with the assignment, inspect test results and require repository checks before integration.
