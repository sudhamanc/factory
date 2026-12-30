# How the factory works

## Who does what

| Part | What it is | Job |
|---|---|---|
| `coordinator` | Agent you talk to, in the main checkout | Answers questions, investigates problems, plans features, starts them and explains what waits for you |
| `factory` | Agent, one per feature, in the feature's own checkout | Directs the feature from requirements to merge without you |
| Specialists | Agents the director starts | Write, build, test and review |
| `supervise` | Code, not an agent | Finds stalls, resumes directors, alerts you and can start the next features |

Use a strong model for the coordinator. Features run on [the factory's model](configuration.md#the-factorys-model), which can be cheaper, because every step is checked. The [proposal](proposals/coordinator.md) records why the work is split this way.

## Pipeline

```mermaid
flowchart LR
  I[Intake] --> F[Project standards and architecture brief] --> S[Feature roadmap] --> R[Requirements] --> C[Independent spec validation] --> H[HLD] --> L[LLD] --> T[Threat model] --> P[Plan]
  P --> B[Build] --> D[Docs] --> Q[Test] --> V[Code + security review] --> X[Deploy] --> A[Archive]
  C -- counterexample --> R
  Q -- defects --> B
  V -- findings --> B
```

| Stage | Agent | Output | Gate |
|---|---|---|---|
| Scope | product-analyst | one row per feature in `docs/roadmap/` | PASS |
| Requirements | product-analyst | `proposal.md`, `specs/**` | `openspec validate --strict` |
| `validate-spec` | spec-validator | Counterexample and five evidence checks | Independent PASS on the current proposal, scenarios and source, or [your acceptance](#accepting-a-spec-yourself) |
| HLD | solution-architect | `design.md` › High-level design, ADRs | PASS |
| LLD | technical-designer | `design.md` › Detailed design, contracts | contracts exist |
| Threat model* | security-reviewer | `factory/threat-model.md` | PASS (≤ 2 cycles) |
| Plan | delivery-planner | `tasks.md` with global constraints, review focus, and `[owner]`, `[files: ...]` and `verify:` per task | validate every stage and write scope |
| Build | developer roles, devops | code, unit tests, verified task ids, `tdd` and `rootCause` evidence | all build tasks ticked |
| Docs* | tech-writer | READMEs, runbooks, demo script, changelog for the assigned owner | PASS, before testing so the approvals cover it |
| Test | test-engineer | tests, `factory/test-report.md` | every scenario and review-focus item traced, coverage (≤ 3 cycles) |
| Review | code-reviewer + security-reviewer | `review-code.md`, `review-security.md` | both PASS (≤ 2 cycles) |
| Deploy* | devops-engineer | `factory/deploy-report.md` | current test and review evidence before it starts, then smoke green, or skip/decline recorded |
| Archive | factory, then coordinator or `supervise --continue` | archived and merged change, then roadmap `done` | Definition of Done |

\* configurable in `stages`. The cycle limits come from [`loops`](configuration.md#other-settings).

## Requirements intake

`/factory-intake <idea>` runs before the pipeline when no written statement of intent exists. The coordinator loads the `factory-requirements-intake` skill, interviews the human one question at a time, offers scope options and plays its understanding back in short sections. After approval it dispatches the product analyst in mode `intake` (change `intake`, stage `intake`), which writes exactly one `docs/requirements/<initiative-id>.md`. The handoff check rejects any other write.

The human reads the document and records a confirmation from their own terminal:

```bash
software-factory intake confirm docs/requirements/text-tools.md
software-factory intake check docs/requirements/text-tools.md
```

The receipt binds the document's exact bytes to the confirmation and lives in Git's common directory, so feature worktrees see it. Any later edit makes it stale. Generated permissions deny `intake confirm` to every agent, deny edits to `docs/requirements/` to every role except the analyst's neutral intake mode, and reserve the directory from build tasks. The spec validator runs `intake check` and treats only a confirmed, current document as independent intent. The receipt records who ran the command on this machine, not a verified identity.

## Engineering practices

Practice skills, adapted from [Superpowers](https://github.com/obra/superpowers) (MIT), describe how each role does its work. See [practice skills](configuration.md#practice-skills) for the role mapping.

```mermaid
flowchart LR
  plan["delivery-planner<br/>Global constraints + review focus"] --> build["developers<br/>red → green per task"]
  build --> test["test-engineer<br/>reproduce + hypothesis"]
  test -->|defects| fix["owner fix<br/>root cause first"]
  fix --> test
  test -->|PASS| review["code + security review<br/>reports are claims"]
  review -->|findings| recv["owner<br/>verify, answer or push back"]
  recv --> test
```

- **Plan.** `tasks.md` opens with `## Global constraints` (binding values copied verbatim) and `## Review focus` (up to five inputs the specs leave open, each pinned to a test). The test engineer traces both.
- **Build.** Developers write each test first and watch it fail. The build handoff carries a `tdd` entry per assigned ID. The director accepts an exemption only for a change with no behavior.
- **Fix rounds.** A fix assignment carries issue IDs and the exact files it may change, declared with `assign … --files <a,b>`. `assign` refuses an issue or file that another agent holds, and a PASS that changed any other file is rejected. The owner reproduces the defect, records the root cause in `rootCause` and writes a failing test before the fix. The director resumes the owner's session for early rounds and starts a fresh session on the last permitted round with the full finding history. A finding that survives three fix attempts goes to `technical-designer` as a design issue.
- **Review.** Reviewers treat summaries, exemptions and root causes as claims, classify spec gaps as Missing, Extra or Misunderstood, and never lower a severity because of a stated rationale. Owners verify each finding before acting and push back with evidence in its thread.

## Diagnosing a run

`/factory-diagnose <change-id> <what went wrong>` is read-only. The coordinator loads the `factory-diagnosing-runs` skill and starts from the CLI:

```bash
software-factory diagnose add-slugs
software-factory diagnose add-slugs --json
```

The command collects the factory log with `path:line` references, gate runs from the coordinator, evidence receipts and practice claims from the feature checkout, and board threads for the change. It shows minutes per stage, minutes with no run active and the peak number of parallel runs. It reports signals with citations: loop limits reached, repeated stage work, BLOCKED reports, retries, runs without a heartbeat for over 15 minutes, TDD exemptions, open major findings, long threads and missing or stale validation and evidence. The director reads the cited records, labels causes as hypotheses and suggests changes for the human to decide. It never applies them.

## Behavior evals

The [eval harness](../evals/README.md) checks whether prompts change what a model does under pressure. `npm run eval` runs each pressure scenario against a baseline without practices and against the default configuration through `opencode run`, and reports pass rates. It calls a real model, so `npm test` never runs it.

## Parallel delivery

The product analyst splits the requirement into demoable features before design. Even a single atomic outcome gets a roadmap row. Each feature is one OpenSpec change. The director dispatches OpenCode subagents. The CLI selects and reserves work locally. Only `launch` and `feature start` create a branch or open a session. You run them, or approve the coordinator's request to run `launch`. The only command that contacts the Git remote is `supervise`, which `launch` also starts. It runs `git fetch` to see whether a finished feature was merged, and with `--continue` it also pushes the roadmap.

1. Preview the [roadmap](dashboard.md) from one coordinator checkout with `software-factory dispatch launch` for `docs/roadmap/launch.md`. Use lowercase kebab-case ids, comma-separated capability names, explicit dependencies and a final `Writes` column of literal project-relative files or directory prefixes. Include shared contracts, tests and lockfiles. Write `exclusive` for a feature that must run alone. `software-factory dispatch launch --check` names every row that blocks others, each shared path and any active change outside the roadmaps.
2. After the standards gate, `software-factory dispatch launch --claim --limit 4` reserves independent features in one SQLite transaction. It refuses a roadmap that fails the check. Limits are 1–16, default [`parallel.features`](configuration.md#parallel-work). Only the new ready set may start. Active features and existing reservations consume slots, except features waiting for a person or a merge (`blocked`, `review`, `integrating`), which keep only their files. Missing archive evidence, dependency cycles, path overlaps and shared capabilities prevent unsafe dispatch. `assign` separately limits running agents across all features to `parallel.agents`.
3. Commit the plan and project standards, then run `software-factory launch launch`. It claims the ready features up to the limit (`--limit`, default `parallel.features`), starts each director and [supervises them](#supervising-features). `--no-watch` skips the supervision. Features you claimed earlier are started too, so you can run it again after an interruption. To open a single feature, use [`feature start`](#feature-sessions). Keep reservations and roadmap edits in the coordinator.
4. In the feature checkout, `software-factory dispatch launch --build add-export` validates the branch and task plan. A build task looks like `- [ ] 1.1 [backend-developer] [files: src/export.js, src/export.test.js] Export CSV (req: export) — verify: unit tests`. Use numbered groups. Consecutive groups marked `(parallel)` can share a batch. A task with `[after: 1.1, 2.3]` straight after its file list waits only for the build tasks it names, and `[after: -]` waits for none. Shared files always keep plan order. Even one specialist can take several independent assignments. Only the director checks off verified work. It recomputes after each accepted report and passes the tasks still in progress with `--running 1.2,2.1`, so one slow task does not hold back unrelated work.
5. Git writes and GitHub actions follow [`autoApprove`](configuration.md#automatic-approval). Use one reviewed PR per feature. After the final evidence check, use `software-factory sync` in the feature checkout to restore the neutral prompts before committing. Run `software-factory sync --check` to confirm. In its checkout, run `software-factory dispatch launch --verify add-export <target-sha>` with the latest full target commit SHA. This read-only check requires the feature branch, a clean checkout, an up-to-date base and a nonempty diff inside the declared scope. It returns the exact head for review. Verify the target and PR head again before integration. Run required checks against the latest integration base using the [GitHub merge queue](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/merging-a-pull-request-with-a-merge-queue) where configured. Otherwise integrate one PR at a time and retest when the base changes. Reviews are repeated only when [the merge touched the feature's files](#after-a-merge). Stop and replan if actual edits exceed declared scope.

Reservations persist in the coordinator's ignored state directory. All directors must use the same checkout. After interruption, preview the roadmap and reconcile each current claim against its worktree, session and gate. A timeout never authorizes a second writer. Once integrated, verify the archive in the coordinator, mark the row `done`, and run `software-factory dispatch launch --release <claim-uuid>`. For canceled work, stop all writers before releasing and reconcile any remaining active change. Releasing alone does not complete a feature.

### Feature sessions

An OpenCode subagent always works in its parent session's directory, so one director cannot run agents in several worktrees. `software-factory feature start <change>` gives each reserved feature its own director. `launch` does the same for every claimed feature without opening a terminal for each. Run either one in the coordinator checkout. The coordinator may run `launch` with your approval. No other agent may run them.

1. It requires a reservation from `dispatch --claim` and a commit that holds the setup files, the skills in `.opencode/skills/` and `.agents/skills/`, the architecture brief and the roadmap row. It creates a [Git worktree](https://git-scm.com/docs/git-worktree) on `change/<id>` from the current commit, by default at `../<project>-worktrees/<id>` (`--path` changes it).
2. It runs `sync --change <id>` and the standards check there, and links the worktree to the coordinator in its ignored state directory.
3. It starts a session there with the `factory` agent through OpenCode's background server and opens it in your terminal. Running the command again reopens the same session. `--no-open` only prepares the worktree. A new session uses [the factory's model](configuration.md#the-factorys-model).

Add `--checkpoint plan` to `launch` or `feature start` to approve each plan before its build. The new director does not see options you typed in the coordinator. The request is stored with the worktree, so later starts and `supervise` keep it. A director that is already open is told once. If its build has started, it tells you instead of pausing. With `--no-open`, the director hears of it when you open the feature. Repeat the option when you launch further features.

In a feature checkout, `assign`, `handoff`, `gate` and `diagnose` use the coordinator's ledger, so pauses, the agent limit and the dashboard cover every feature. Tests, evidence and the factory log stay with the feature. After integration, return to the main checkout. The coordinator marks the row `done` and releases the reservation. Remove the worktree yourself with `git worktree remove`.

### Supervising features

`software-factory supervise` runs in the coordinator and needs OpenCode's background server. `launch` starts it for you. It checks every 30 seconds (`--interval`, 5–3600), prints a table when something changes. When a feature starts to need you, it rings the terminal bell and shows a desktop notification on macOS or Linux (`--no-notify` turns that off). `--background` runs it without a terminal and writes to `supervisor.log` in the state directory. `--stop` ends it, and features keep running. Only one supervisor can run per coordinator. It stops when every feature is merged or parked. `--once` prints the current state and prompts nobody, and `--once --json` prints it as JSON.

| State | Meaning |
|---|---|
| `working` | The director or one of its agents is running. While each open run has a live agent, its slots are renewed, so `gate watch` is not needed. |
| `needs approval`, `needs an answer` | A prompt is open in that session. The table shows the command. |
| `long command` | One command has run for over 20 minutes. It may hang or only be slow, so nothing is stopped. |
| `quiet` | Agents are running, but nothing has changed for over 20 minutes. Open the session and check. |
| `not started` | The feature is reserved but has no director. Run `feature start` or `launch`. |
| `not linked` | The checkout was not opened with `feature start` or `launch`, so its runs are missing from the coordinator. |
| `held`, `blocked` | You paused a run, or the last report is BLOCKED. |
| `idle` | The director stopped with work left. It is prompted if it is still idle at the next check. |
| `waiting` | Idle until an agent slot is free. |
| `resumed` | The director had stopped with work left and was prompted again. |
| `needs you` | Three prompts in a row led to no new record, or the checkout has several director sessions. Open the session or choose one. |
| `parked` | You [set it aside](#parking-old-changes). |
| `merged` | The archived change is on the coordinator's branch or its upstream. Mark the row `done` and release it. |

It never answers a prompt for you, and it never prompts a director that is parked, held, blocked or waiting for a person.

`supervise`, `launch` and `feature start` adopt a director session that already runs in the feature's checkout. With several, choose one with `feature start <change> --session <id>`. To move running features to a new Factory version, let their agents finish, run `software-factory feature start <change> --no-open` for each one, then start `supervise`. OpenCode 2.6.7 applies the refreshed permissions and prompts to open sessions. With another version, reopen the sessions. After releasing merged features, run `launch` again to claim the next ones.

### Continuing between features

By default you, or the coordinator, release each merged feature and launch the next. `software-factory supervise --continue <roadmap>` does it for you, and so does `launch <roadmap> --continue`. It needs `autoApprove`. After a merge it:

1. fast-forwards the coordinator's branch and confirms that the change is archived there;
2. marks the row `done`, commits that one file and pushes it;
3. releases the reservation and launches what became ready, within `--limit` or `parallel.features`. With `--checkpoint plan`, those features also wait for you to approve their plans.

It stops at the first problem and tells you: uncommitted changes, unpushed commits, a branch that cannot fast-forward, or a roadmap that fails its check. It tries again at each check, so fixing the cause is enough. It ends when nothing is left to start.

### Limits of unattended runs

- **Deletes.** The rules that refuse deletions match command text. A script, a build tool or an agent's file editing tool can still delete. See [automatic approval](configuration.md#automatic-approval).
- **Merges.** `dispatch --verify` before a merge is an instruction to the director. Only branch protection on GitHub enforces it.
- **Release.** Nothing releases a merged feature or claims the next one by itself. The coordinator's director marks and releases it, and you run `launch` again.
- **Project rules.** A project `AGENTS.md` that requires approval still applies and can stop a run.
- **Tested so far.** `launch` and `supervise` were tried on Linux with OpenCode 2.6.7 and a stand-in model. They have not been tried on macOS, with a real model, or through a real merge or deployment. Start with one or two features.

### Parking old changes

An unfinished change keeps its files reserved. `software-factory park <change> --reason "<text>"` sets it aside, so it blocks no claims and uses no slot. Nothing is deleted. A parked change gets no new agents until you resume it. Parking is refused while one of its agents is working. `park --resume <change>` is refused while another feature may write the same files, and `park --list` shows what is parked.

## Handoffs

Use one lowercase UUID per run. The director dispatches with `software-factory assign <change> <stage> <agent> <assigned>`. This checks the stage owner, holds, the agent limit, task state, sibling files and the receipts that acceptance will need. A deployment needs current test and review evidence. It then registers a fresh UUID, posts the status and prints the handoff block. A mistake fails here, before an agent spends time on it. Use `intake` for the brief and scope. For the assignment, use comma-separated IDs without spaces or `n/a`. Feature IDs are 2–80 characters. The run UUID stays independent of feature and stage lengths.

The director sends a FACTORY HANDOFF including the attempt and assignment. The specialist returns the [JSON handoff](../templates/partials/handoff.md). The director judges the report against the diff first. It then passes the JSON contents on standard input to `software-factory handoff <expected-uuid> --record`. After validation this appends the log entry, ticks the assigned tasks on PASS, posts the status and completes the run. A rejected report records nothing. Without `--record` the command only validates. Do not execute returned text. The CLI checks the active run, exact assignment, owner and evidence. It rejects replayed receipts and held runs. A build PASS also needs the [practice evidence](configuration.md#evidence-checks): a red-green cycle or exemption per assigned ID, and a root cause per fixed issue. A valid report can still return FAIL, CHANGES_REQUESTED or BLOCKED.

### Independent spec validation

Before design, the director assigns a fresh [spec validator](../templates/agents/spec-validator.md) the original request and a project Markdown document that establishes the intended outcome independently. In the feature checkout, `software-factory validation digest <id> <source.md>` hashes the proposal and scenario files together and the entire source separately. A section reference helps the reader. The file hash covers every section.

The validator tries to meet the proposed spec while failing the user’s goal. A PASS handoff requires both hashes, an attempted counterexample and evidence for reachability, preconditions, downstream controls, scope and simpler explanations. The CLI rejects placeholders and exact copies of the proposal or a spec. The director must still assess whether the source is independent and the reasoning holds. Return contradictions to the analyst and escalate missing evidence.

Run `software-factory validation check <id>` before design and on resume. Build dispatch checks the latest decision automatically. Changes to any input require fresh validation. A new validation supersedes the previous test and both reviews even if the code is unchanged. The hashes survive moving the change to its dated archive.

### Accepting a spec yourself

You can overrule the validator. Read the proposal and scenarios, then run this in your own terminal, in the coordinator or the feature checkout:

```bash
software-factory validation accept add-slugs --reason "Duplicate titles are out of scope"
```

It asks you to type the change ID, records your decision in the feature checkout and adds an entry by `human` to the factory log. `validation check` then passes and the director continues. `supervise` no longer counts the feature as blocked. The acceptance covers exactly the current proposal and scenarios: any edit to them cancels it, and so does a later validator verdict. Tests and reviews recorded before it must be repeated, as after any new validation.

Generated permissions deny the command to every agent, and it refuses to run without a terminal. These stop an agent that uses the command normally. They do not stop one that sets out to get around them, for example by simulating a terminal from a script or by writing to the local database. The record shows what was run on this machine, not a verified identity.

### Revision checks

1. The tester verifies the assigned `validationRun` key before preparing tests and again after execution. A test started under an earlier validation cannot pass under its replacement. In the feature checkout the tester compares `software-factory evidence digest <id>` before and after running tests. A passing handoff records the digest, the test report hash and a test receipt key.
2. Both reviewers use that key as `testRun` and report the same digest. The director accepts each report through the coordinator. Major and blocker findings require fixes. Minor findings and nits may pass with an advisory disposition.
3. Run `software-factory evidence check <id>` before deployment, archiving and integration. If the feature changed any covered file, including documentation, repeat testing and both reviews. Testing the same files again also replaces both reviews. A [merge](#after-a-merge) is the exception.
4. `dispatch --verify` also enforces this check. Keep the feature checkout and ignored state available until integration. A missing ledger or a modified report requires fresh verification.

The implementation digest covers working files, including untracked files that Git does not ignore. It excludes board messages, runtime state, generated agents and OpenSpec changes and specs so that recording a decision or archiving a change does not invalidate the review.

#### After a merge

Bringing another feature's work into a branch always makes its test receipt stale, because tests cover the whole checkout. The reviews are bound to a second, narrower digest of the feature's own files. After a new test PASS, `evidence check` keeps a review if that digest and the spec validation are unchanged, and lists it under `kept`. Otherwise it names the reviews to repeat.

A feature's own files are:

- every file inside its `Writes` in the roadmap, even one it never edited, and
- every file that differs from the integration branch as last merged, wherever it is. This includes uncommitted and untracked files.

The second rule means the feature's own later edits always end its reviews, also outside `Writes`. A file outside both groups is identical to the integration branch, so it can only have changed through a merge. The integration branch is the coordinator's branch or its upstream, whichever the feature merged most recently.

Both reviews are repeated after every merge, as before, when the two cannot be told apart: without Git, with `exclusive` or missing `Writes`, or when the coordinator itself is on a `change/` branch.

**The tradeoff:** reviewers do not recheck how another feature's merged code affects this one. Only the tests can catch that, so cover shared behavior with integration tests.

The evidence ledger records identifiers, verdicts and hashes locally. It cannot replace independent CI or authenticate the operating-system user.

## Board

`software-factory board` is a file-backed, threaded message board (`.factory/board/messages/m-NNNN.json`, included in the feature review). Kinds: `question`, `challenge`, `red-flag`, `review-request`, `answer`, `decision`, `status`, `message`. Actionable kinds move `open → acked → fixed → verified → closed`, and only the raiser verifies and closes. `handoff --record` refuses a PASS while a thread sent to that run is unanswered.

```bash
software-factory board threads --open --to backend-developer --change add-x --run 38a2c54e-b2a6-436f-bcdf-4116756d4e17
software-factory board post --author code-reviewer --kind challenge --subject "@backend-developer: unbounded query" --refs src/orders.ts:42 --change add-x --run 38a2c54e-b2a6-436f-bcdf-4116756d4e17 --assignment 1.1 --severity major --owner backend-developer
software-factory board reply --id m-0012 --author backend-developer --kind answer --body "Paginated in a1b2c3d"
software-factory board fix m-0012 --by backend-developer
software-factory board verify m-0012 --by code-reviewer && software-factory board close m-0012 --by code-reviewer
```

## Lessons from completed reviews

After integration, save a reusable correction from a reviewer-confirmed, closed thread with `software-factory lessons save` in the coordinator. The [README](../README.md) includes a JSON example. The record pairs a cue and an action with the original thread and a hash of the referenced file. Use `software-factory lessons list` to check provenance and record retractions. These project-local suggestions remain available for human review across runs. They cannot change agent instructions, approvals or dispatch.

## Factory log

`openspec/changes/<id>/factory/log.md` records every stage transition (`## n. stage · agent · STATUS · timestamp`). The dashboard's Features board reads the last entry. Always write it through the CLI:

```bash
software-factory log --change add-x --stage test --agent test-engineer --status PASS --summary "12/12 scenarios traced"
software-factory log check           # flags changes whose log lags git or board activity
```

## Run controls (gates)

`assign` registers each dispatch in the coordinator's local SQLite ledger (`.factory/state/controls.sqlite`). `assign` and `handoff --record` check it for holds. From the dashboard you can pause a run (it stops at the next checkpoint), resume it, or retry a failed test or review within its loop budget. Retries carry a one-time dispatch id so a retry can't run twice. Deploys are never retried automatically.

The controls are available only while the run was heard from in the last minute. `gate watch <run>` sends that heartbeat for up to 15 minutes, and `supervise` sends it for features with live agents. A heartbeat keeps the run's agent slot. It does not show progress. A run that is silent for 15 minutes no longer holds a slot.

## Worktrees

Run several changes in parallel git worktrees. The board allocates message ids across all worktrees, the log checker scans them all, and the dashboard merges them into one view with a source label per worktree.
