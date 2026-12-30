# Software Factory

Turn a requirement into a set of reviewed, tested features in [OpenCode](https://opencode.ai/docs/). You talk to one agent, the coordinator, about questions, problems and ideas. It plans the work, and a Factory director then runs each feature unattended: it coordinates specialist agents, tracks the feature as an OpenSpec change, and shows current and past work on a local dashboard. Every role works under bundled engineering practices: test-first builds, root-cause debugging, verification before any claim and evidence-based responses to review. The handoff check requires test-first and root-cause evidence on every build.

```mermaid
flowchart TD
    accTitle: Software Factory from requirement to delivery
    accDescr: An optional intake turns an idea into a human-confirmed requirements document. The director checks project standards, plans features, and routes independent work to specialists. Each feature is built test-first and passes tests and review before integration.
    request(["Your requirement"]) --> director["Factory director<br/>OpenCode"]
    request -.->|No written intent yet| intake["/factory-intake<br/>Human-confirmed requirements"] -.-> director
    director --> standards["Project standards<br/>AGENTS.md · README · OpenSpec · Architecture brief"]
    standards --> roadmap["Feature roadmap<br/>Dependencies and write scopes"]
    roadmap --> intent{"Does each spec match<br/>the requested outcome?"}
    intent -->|Revise| analyst["Clarify the requirement"] --> intent
    intent -->|Validated A| words["Feature A<br/>Count words, test-first"]
    intent -->|Validated B| slugs["Feature B<br/>Create slugs, test-first"]
    words --> checks{"Tests and reviews<br/>pass for this feature?"}
    slugs --> checks
    checks -->|No| fix["Owner finds the root cause<br/>and fixes the finding"]
    fix --> checks
    checks -->|Yes| finish["Archive"]
    finish --> delivered(["Integration"])
    delivered -.-> learning["Verified fixes<br/>Lessons for human review"]
    learning -.-> dashboard
    director -.-> dashboard["Local dashboard<br/>Live work and history"]
    dashboard -.-> diagnose["/factory-diagnose<br/>Cited run diagnosis"]
    classDef lead fill:#4338CA,stroke:#312E81,color:#FFFFFF,stroke-width:2px
    classDef plan fill:#E0E7FF,stroke:#6366F1,color:#1E1B4B
    classDef work fill:#CCFBF1,stroke:#0D9488,color:#134E4A
    classDef gate fill:#FEF3C7,stroke:#D97706,color:#78350F
    classDef monitor fill:#0F2544,stroke:#0284C7,color:#FFFFFF
    class request,director lead
    class standards,roadmap,analyst,learning,intake plan
    class words,slugs,finish,delivered work
    class intent,checks,fix gate
    class dashboard,diagnose monitor
```

[Follow the workflow](#agent-workflow) · [See the architecture](#architecture) · [Set up the Factory](#1-install-the-tools) · [Meet the agents](#agent-collaboration) · [Define a role](#how-agents-are-defined) · [Follow a task](#how-a-task-changes-hands) · [Engineering practices](#engineering-practices) · [Diagnose a run](#diagnose-a-run)

**Start with two separate folders.** The Factory source supplies the CLI and agent templates. The target project owns its code, instructions, configuration and delivery records. Install the CLI once, then repeat steps 2–5 for each project.

## Agent workflow

This is the path from your requirement to merged code. **Yellow boxes marked YOU are the points where a human is needed.** A dashed border means the stop is optional. Agents do everything else. After each step the agent reports to the director, which checks the report and hands the work to the next agent.

```mermaid
flowchart TD
    accTitle: Agent handoff workflow and human stops
    accDescr: You give the coordinator a requirement. The analyst splits it into features and you approve starting them. For each feature the analyst writes a spec, the validator checks it, the architect and designer design it, the planner writes tasks, you optionally approve the plan, developers build, the writer documents, the tester tests, and two reviewers review. Failures return to the owner until the fix limit, when you decide. You optionally approve the merge, then the director merges. If features remain, the next ones are launched.
    begin(["START"]) --> ask[/"<b>YOU</b><br/>Tell the coordinator what you need"/]
    ask --> scope["<b>Analyst</b><br/>Split it into features"]
    scope --> launch[/"<b>YOU</b><br/>Approve the launch"/]
    launch -->|"for each ready feature"| spec["<b>Analyst</b><br/>Write the spec"]
    spec --> valid{"<b>Validator</b><br/>Does it match<br/>your intent?"}
    valid -->|No| spec
    valid -->|Yes| design["<b>Architect, designer, security</b><br/>Design it and check for threats"]
    design --> plan["<b>Planner</b><br/>Write tasks with owners and files"]
    plan --> approve[/"<b>YOU · optional</b><br/>Approve the plan"/]
    approve --> build["<b>Developers</b><br/>Build test-first"]
    build --> docs["<b>Writer</b><br/>Update the docs"]
    docs --> test{"<b>Tester</b><br/>Do tests pass?"}
    test -->|Yes| review{"<b>Code and security<br/>reviewers</b><br/>Both approve?"}
    test -->|No| limit{"<b>Director</b><br/>Fix rounds left?"}
    review -->|No| limit
    limit -->|Yes| fix["<b>Owner</b><br/>Fix the root cause"]
    limit -->|No| decide[/"<b>YOU</b><br/>Decide how to proceed"/]
    decide --> fix
    fix -->|retest| test
    review -->|Yes| merge[/"<b>YOU · optional</b><br/>Approve commit and merge"/]
    merge --> integrate["<b>Director</b><br/>Archive and merge"]
    integrate --> more{"<b>Director</b><br/>Features left?"}
    more -->|Yes| launch
    more -->|No| done(["END · final report"])

    classDef human fill:#FDE047,stroke:#A16207,color:#422006,stroke-width:3px
    classDef optional fill:#FEF9C3,stroke:#A16207,color:#422006,stroke-width:2px,stroke-dasharray:6 4
    classDef agent fill:#DBEAFE,stroke:#2563EB,color:#172554
    classDef gate fill:#E0E7FF,stroke:#6366F1,color:#1E1B4B
    classDef terminal fill:#334155,stroke:#0F172A,color:#FFFFFF
    class ask,launch,decide human
    class approve,merge optional
    class scope,spec,design,plan,build,docs,fix,integrate agent
    class valid,test,review,limit,more gate
    class begin,done terminal
```

| Where you are needed | When it applies |
|---|---|
| Tell the coordinator what you need | Always, in your own words. [`/factory`](#4-start-the-first-run) does the same. [`/factory-intake`](#requirements-intake) can interview you and draft it, and you then confirm the document. |
| Choose the factory's model | Once per project. The coordinator asks before the first feature starts. [Change it](docs/configuration.md#the-factorys-model) at any time. |
| Approve the launch | In a Git project, when the coordinator asks to run `software-factory launch`, and again when merged work unblocks more features. With [`--continue`](docs/how-it-works.md#continuing-between-features) you approve it once. Without Git, you work on one feature at a time and skip this step. |
| Answer a blocking question | Whenever any agent is blocked or a [fix limit](docs/configuration.md#other-settings) is reached. Work resumes from the same step with your answer. |
| Accept a spec the validator refused | Only if you disagree with the validator. Run [`software-factory validation accept <id>`](docs/how-it-works.md#accepting-a-spec-yourself) in your terminal, or let the analyst correct the spec. |
| Approve the plan | Only with `--checkpoint plan`. |
| Approve commits, pushes and merges | Only when [`autoApprove`](docs/configuration.md#automatic-approval) is `false`. It is `true` by default. Commands you add to [`approvals`](docs/configuration.md#approvals-and-denials), such as `npm publish *`, always ask. |
| Approve a deployment or teardown | Only if you enable [deployment](docs/configuration.md#deployment-policy), which is off by default. Teardown always asks. Deployment asks when `autoApprove` is `false`. |

## Architecture

The CLI starts director sessions in OpenCode, and agents call the same CLI to claim work, record reports and post messages. Every record stays in your project, where the local dashboard reads it. Solid arrows show the main flow of work. Dotted arrows show monitoring. The [source layout](docs/development.md#layout) lists every module.

```mermaid
flowchart TD
    accTitle: Software Factory architecture
    accDescr: You run the software-factory CLI and talk to the coordinator agent in OpenCode. The coordinator plans features and launches them. The CLI generates agents and skills, claims features and starts one director session per feature. The director hands work to specialists and uses the CLI to claim work, register assignments and record reports. The CLI checks the evidence and keeps records in the target project. The local dashboard reads those records, OpenCode sessions and optional Langfuse traces, and saves replies and run controls.
    you(["You"])

    subgraph start["CLI · set up and start"]
        setup["<b>Setup and sync</b><br/>setup.mjs"]
        launch["<b>Launch and supervise</b><br/>launch.mjs · supervise.mjs"]
    end

    subgraph opencode["OpenCode"]
        lead["<b>Coordinator</b><br/>coordinator.md"]
        director["<b>Factory director</b><br/>factory.md"]
        specialists["<b>Specialist agents</b><br/>templates/agents"]
        plugin["<b>Tracing plugin</b><br/>plugin/index.ts"]
    end

    subgraph control["CLI · control the work"]
        dispatch["<b>Claims and batches</b><br/>dispatch.mjs"]
        handoff["<b>Assignments and reports</b><br/>assign.mjs · handoff.mjs"]
        checks["<b>Evidence checks</b><br/>evidence.mjs"]
        board["<b>Message board</b><br/>board.mjs"]
    end

    subgraph project["Your project"]
        prompts[("<b>Agents, skills</b><br/>.opencode")]
        ledgers[("<b>Local ledgers</b><br/>.factory/state")]
        plans[("<b>Specs, tasks, logs</b><br/>openspec/changes")]
        threads[("<b>Threads</b><br/>.factory/board")]
    end

    dashboard["<b>Local dashboard</b><br/>server.mjs · app.mjs"]
    langfuse{{"<b>Langfuse</b><br/>optional"}}

    you -->|"init, sync"| setup
    you -->|"questions, ideas, /factory"| lead
    lead -->|"launch, with your approval"| launch
    setup -->|generates| prompts
    launch -->|claims| dispatch
    launch -->|"starts one per feature"| director
    director <--->|"handoff, report"| specialists
    director -->|runs| control
    specialists --> board
    specialists -->|write| plans
    handoff --> checks
    handoff --> board
    handoff --> ledgers
    handoff --> plans
    dispatch --> ledgers
    checks --> ledgers
    board --> threads
    ledgers <-.-> dashboard
    plans -.-> dashboard
    threads <-.-> dashboard
    opencode -.->|sessions| dashboard
    plugin -.->|traces| langfuse
    langfuse -.-> dashboard

    click setup "https://github.com/sudhamanc/factory/blob/main/src/cli/setup.mjs"
    click launch "https://github.com/sudhamanc/factory/blob/main/src/cli/launch.mjs"
    click dispatch "https://github.com/sudhamanc/factory/blob/main/src/cli/dispatch.mjs"
    click handoff "https://github.com/sudhamanc/factory/blob/main/src/cli/assign.mjs"
    click checks "https://github.com/sudhamanc/factory/blob/main/src/evidence.mjs"
    click board "https://github.com/sudhamanc/factory/blob/main/src/cli/board.mjs"
    click director "https://github.com/sudhamanc/factory/blob/main/templates/agents/factory.md"
    click plugin "https://github.com/sudhamanc/factory/blob/main/plugin/index.ts"
    click dashboard "https://github.com/sudhamanc/factory/blob/main/src/dashboard/server.mjs"
    click specialists "https://github.com/sudhamanc/factory/tree/main/templates/agents"

    classDef person fill:#4338CA,stroke:#312E81,color:#FFFFFF,stroke-width:2px
    classDef blue fill:#DBEAFE,stroke:#2563EB,color:#172554
    classDef amber fill:#FEF3C7,stroke:#D97706,color:#78350F
    classDef mint fill:#CCFBF1,stroke:#0D9488,color:#134E4A
    classDef rose fill:#FFE4E6,stroke:#E11D48,color:#881337
    classDef gray fill:#F1F5F9,stroke:#475569,color:#0F172A
    class you person
    class setup,launch,dispatch,handoff,checks,board blue
    class director,specialists,plugin amber
    class prompts,ledgers,plans,threads mint
    class dashboard rose
    class langfuse gray
    style start fill:#2563EB1A,stroke:#2563EB
    style control fill:#2563EB1A,stroke:#2563EB
    style opencode fill:#D977061A,stroke:#D97706
    style project fill:#0D94881A,stroke:#0D9488
```

## 1. Install the tools

These examples use Bash or Zsh on macOS or Linux. Install [Node.js](https://nodejs.org/en/download) **22.20 or newer** with npm and [Git](https://git-scm.com/downloads). Check your terminal before continuing.

```bash
node --version
npm --version
git --version
```

Install [OpenCode v2](https://opencode.ai/docs/) if needed. Skip the install command if `opencode --version` already reports 2.x.

```bash
npm install -g @opencode/cli
opencode --version
```

Use your existing Factory source folder, or clone [sudhamanc/factory](https://github.com/sudhamanc/factory) into a new folder. Skip the clone if you already have the files.

```bash
git clone https://github.com/sudhamanc/factory.git "$HOME/Factory"
```

The example assumes the source lives at `~/Factory`. Substitute its actual path if different. Confirm that the package name is `software-factory` and the CLI entry is `bin/software-factory.mjs`.

```bash
cd "$HOME/Factory"
npm pkg get name bin
```

Install the dependencies in that folder and link the CLI to your shell.

```bash
npm install
npm link
software-factory version
```

A version number confirms the link works. Keep the Factory folder in place because [npm link](https://docs.npmjs.com/cli/v11/commands/npm-link/) points to it. The target project does not need Factory as a dependency. New projects use `npx -y @fission-ai/openspec@latest`, so allow network access for npm and OpenSpec setup. OpenCode also needs access to a model provider.

## 2. Choose a target project

### New project

From a directory where you keep projects, create a fresh repository. This example builds a small Node.js library using only built-in modules.

```bash
mkdir text-tools
cd text-tools
git init
software-factory init --name "Text Tools" --preset single
```

The `single` preset provides one general developer role alongside the planning, architecture, testing, review and documentation specialists. Factory creates its own setup files. It leaves application scaffolding to the project or the first feature.

### Existing project

Open a terminal at the repository root. Check for unrelated changes and review the project's existing agent instructions and build commands before proceeding.

```bash
git status --short
software-factory version
```

Choose **one** setup command based on the project.

| Project state | Command |
|---|---|
| No `.factory/config.json`, separate backend and frontend roles | `software-factory init` |
| No `.factory/config.json`, one general developer role | `software-factory init --preset single` |
| Already has `.factory/config.json` | `software-factory sync` |

The default `fullstack` preset assigns backend work to `src/` and `lib/`, and frontend work to `web/`, `app/` and `public/`. Adjust the scopes in step 3 if your layout differs. Existing project documents are preserved. Review reported conflicts with hand-written agents or commands before proceeding. Avoid `--force` during onboarding because it can overwrite existing files.

### What setup creates

| Location in the target | Purpose |
|---|---|
| `AGENTS.md` and `README.md` | Starter guidance and project documentation, created only when absent |
| `.factory/config.json` and `.factory/roles/` | Project settings and optional instructions for individual roles |
| `.opencode/agents/` and `.opencode/commands/` | Generated agents and slash commands, refreshed by `sync` |
| `.opencode/skills/architecture-brief/SKILL.md` | Project architecture skill, added if no supported local copy exists |
| `.opencode/skills/factory-*/` | Bundled [practice and workflow skills](#engineering-practices) with a license notice, refreshed by `sync` |
| `openspec/` and the OpenSpec skills in `.agents/skills/` | Specifications, changes and the proposal and archive workflows. Factory also accepts these skills in `.opencode/skills/` or `.claude/skills/`. |

If `openspec/` already exists, Factory checks for the required skills without rerunning OpenSpec initialization. See [setup fixes](#setup-fixes) if the check fails.

### Agent collaboration

**You talk to the [`coordinator`](templates/agents/coordinator.md).** It answers questions, investigates problems, keeps the roadmap and starts features. It cannot write product code or specs, merge or deploy.

**Each feature has its own director, [`factory`](templates/agents/factory.md).** It launches specialists, checks their work, updates completed tasks and asks the human for blocking decisions and any approval the project requires. Specialists report back to the director. They use board threads to resolve questions with each other. The arrows below show the order of work for one feature.

```mermaid
flowchart TD
    accTitle: How the director coordinates one feature
    accDescr: The director assigns roles. The analyst, architect, designer and planner prepare the work. Developers and DevOps implement it. The writer documents it before testing, and two independent reviews follow. The director routes findings back to the owner.
    director["factory<br/>Assign work and verify each handoff"] --> analyst["product-analyst<br/>Roadmap and acceptance scenarios"]
    analyst --> validator{"spec-validator<br/>Does the spec hold up?"}
    validator -->|Contradiction| analyst
    validator -->|Supported| architect["solution-architect<br/>Feature design"]
    architect --> designer["technical-designer<br/>Contracts and interfaces"]
    designer --> threat["security-reviewer<br/>Threat model"]
    threat --> planner["delivery-planner<br/>Name owners and files"]
    planner --> backend["backend-developer<br/>APIs and domain logic"]
    planner --> frontend["frontend-developer<br/>UI and accessibility"]
    planner --> ops["devops-engineer<br/>Infrastructure and CI"]
    backend --> writer["tech-writer<br/>Documentation and demo"]
    frontend --> writer
    ops --> writer
    writer --> test["test-engineer<br/>Verify scenarios and recovery"]
    test -->|Pass| code["code-reviewer"]
    test -->|Pass| security["security-reviewer"]
    test -->|Fail| repair["Director routes fixes<br/>to the responsible owner"]
    code --> verdict{"Both approve?"}
    security --> verdict
    verdict -->|Rework| repair
    repair -->|Retest| test
    verdict -->|Yes| archive(["factory<br/>Archive and coordinate integration"])
    classDef lead fill:#4338CA,stroke:#312E81,color:#FFFFFF,stroke-width:2px
    classDef design fill:#E0E7FF,stroke:#6366F1,color:#1E1B4B
    classDef work fill:#CCFBF1,stroke:#0D9488,color:#134E4A
    classDef gate fill:#FEF3C7,stroke:#D97706,color:#78350F
    class director,archive lead
    class analyst,architect,designer,planner design
    class backend,frontend,ops,writer work
    class validator,threat,test,code,security,verdict,repair gate
```

The default `fullstack` preset generates **14 agent definitions**: the coordinator, the director and twelve specialists. The director selects from ten core specialists and two developer roles. The `single` preset generates **13** by replacing the two developers with `software-engineer`. These counts describe the available roles. The director launches only the roles a feature needs and can run separate sessions of the same role on independent tasks.

#### Who owns each decision

The role links open the source templates. Paths below use the default project layout. Feature records live under `openspec/changes/<id>/`.

| Planning role | Responsibility | Who uses the result |
|---|---|---|
| [`product-analyst`](templates/agents/product-analyst.md) | Splits the request into features, dependencies and write paths. Writes `proposal.md` and acceptance scenarios in `specs/`. | The director schedules the roadmap. The validator challenges the scenarios. |
| [`spec-validator`](templates/agents/spec-validator.md) | Compares the proposed scenarios with independent project evidence. Reports a counterexample and five checks. Cannot edit the proposal. | The analyst corrects contradictions. The director escalates missing evidence and releases validated specs for design. |
| [`solution-architect`](templates/agents/solution-architect.md) | Establishes the project brief before scope. Defines component boundaries, trade-offs and measurable budgets in `design.md`. | The designer refines the design. The tester checks its budgets. |
| [`technical-designer`](templates/agents/technical-designer.md) | Adds detailed behavior to `design.md` and specifies interfaces in `contracts/`. | Security reviews the design. Developers implement the contracts. |
| [`delivery-planner`](templates/agents/delivery-planner.md) | Writes `tasks.md` with owner IDs, files, ordering and a verification step per task. | The director dispatches the named owners and checks off accepted work. |

| Implementation role | Assigned work | Typical write scope |
|---|---|---|
| [`backend-developer`](templates/agents/developer.md) | APIs, domain logic, data access and unit tests | `src/**`, `lib/**` |
| [`frontend-developer`](templates/agents/developer.md) | UI, accessibility and component tests | `web/**`, `app/**`, `public/**` |
| [`software-engineer`](templates/agents/developer.md) | General implementation and tests in the `single` preset | `src/**`, `lib/**`, `app/**` |
| [`devops-engineer`](templates/agents/devops-engineer.md) | Infrastructure, CI and release tooling. Deployment is off by default. Enabling it requires a [target and separate deploy and teardown commands](docs/configuration.md#deployment-policy). | `infra/**`, `.github/**`, `scripts/**` |

| Verification and delivery role | Evidence returned to the director |
|---|---|
| [`test-engineer`](templates/agents/test-engineer.md) | Independent tests, coverage, recovery checks and a scenario-to-test matrix in `factory/test-report.md` |
| [`code-reviewer`](templates/agents/code-reviewer.md) | Correctness, design and maintainability findings with owners in `factory/review-code.md` |
| [`security-reviewer`](templates/agents/security-reviewer.md) | A design-stage threat model in `factory/threat-model.md` and a separate implementation verdict in `factory/review-security.md` |
| [`tech-writer`](templates/agents/tech-writer.md) | Component documentation, shared release notes only when assigned, and a walkthrough in `docs/demo/<id>.md` |

Setting `stages.docs` to `false` removes the writer. Turning off `stages.threatModel` skips the design-stage assessment while retaining the security review. OpenCode's built-in `explore` helper is available for read-only investigation and is outside the generated roster.

#### How a task changes hands

Within a single Text Tools feature, the planner could assign two independent slug helpers to separate `software-engineer` sessions. A later task would combine them.

```markdown
## Global constraints
- Use ES modules and no external dependencies.

## Review focus
- A title of only spaces returns an empty slug, not "-" (pinned in 1.2).

## 1. Slug helpers
- [ ] 1.1 [software-engineer] [files: src/case.mjs, src/case.test.mjs] Normalize case (req: slugs › Letter case) — verify: uppercase letters become lowercase
- [ ] 1.2 [software-engineer] [files: src/slug.mjs, src/slug.test.mjs] Collapse spaces (req: slugs › Whitespace) — verify: repeated spaces produce one hyphen
```

1. **Assign.** The planner chooses the owner. `dispatch --build` validates every task, including test, documentation and deployment targets, before selecting a build batch. The director sends each session its task ID, checkout, inputs, allowed files and acceptance criteria.
2. **Report.** Each specialist returns a [structured handoff](templates/partials/handoff.md) as JSON with a run UUID, attempt, assigned IDs, changed paths, checks and a verdict. The director validates those fields, including the stage, feature and role, against the recorded assignment. A build `PASS` also carries a `tdd` entry per task: the test's observed red and green runs, or an exemption for a change with no behavior. `PASS` sends the work to the director for verification. `CHANGES_REQUESTED` routes a correction to its owner. `FAIL` reports an unmet check. `BLOCKED` sends a decision to the human through the director.
3. **Resolve.** If a reviewer finds an error in `src/slug.mjs`, the director routes the fix to the slug implementation owner. The owner verifies the finding, reproduces it, records its root cause and writes a failing test before fixing it. The test engineer reruns the suite. Both reviewers must approve the retested implementation. The reviewer who raised the finding verifies the fix and closes the [board thread](templates/partials/board.md). Minor findings marked advisory remain visible for follow-up.

### How agents are defined

[OpenCode agent files](https://opencode.ai/docs/agents/) combine metadata and permissions with Markdown instructions. Factory generates them from three sources.

| Source | What to change |
|---|---|
| [Role templates](templates/agents) and [shared instructions](templates/partials) in Factory | The role's reusable workflow, expected outputs, handoff format and board rules |
| `.factory/config.json` in your project | `developers` defines the complete developer roster. `roles` customizes existing core specialists. `writes` sets file globs, `skills` names skills to load and `model` optionally selects an OpenCode model. `practices` assigns the bundled practice skills per role and `evidence` sets the handoff checks. Developers, the tester and DevOps also consume `checks`. |
| `AGENTS.md` and `.factory/roles/<agent-id>.md` in your project | Project-wide conventions and extra guidance for one role. Role guidance is appended to the prompt. Change permissions in the configuration. |

For example, add the following **entry inside the existing `developers` object** to give a mobile specialist its own scope. Keep the other developer entries you still need. This example assumes a `mobile/` package with a test script.

```json
{
  "mobile-developer": {
    "title": "Mobile Engineer",
    "description": "Implements mobile screens and their component tests.",
    "writes": ["mobile/**"],
    "checks": ["npm --prefix mobile test"],
    "skills": []
  }
}
```

Use a lowercase kebab-case ID. For example, put “Test each screen with a screen reader and report any inaccessible controls” in `.factory/roles/mobile-developer.md`. Run `software-factory sync` and inspect `.opencode/agents/mobile-developer.md`. The [renderer](src/render.mjs) builds it from the [developer template](templates/agents/developer.md) and includes the new role in the planner's and director's instructions. Edit the inputs above to make lasting changes. A later sync can replace edits to generated files.

## 3. Configure and verify the project

Make the following edits in the **target project**. Keep secrets, API keys and tokens out of all three files.

1. **`README.md`** — Describe what the project does, how to run it locally and how to test it.
2. **`AGENTS.md`** — Record the stack, directory layout, exact verification commands, project constraints and operations that require human approval. Preserve existing guidance. A rule here that requires approval for commits, pushes or merges still applies when `autoApprove` is on, so remove it if you want unattended runs.
3. **`.factory/config.json`** — Review `developers`, their `writes` globs and `checks`, and `roles.test-engineer.checks`. Include unit tests in each developer's scope. Keep `stages.deploy` disabled for the first run.

**Record the intended outcome before drafting a proposal.** Use a project Markdown file such as `docs/requirements.md` or a section of the project README. Include a real user, an example and a boundary case. The validator needs a source independent of the proposal. A generated setup stub alone provides no product evidence. To have the Factory interview you instead, use [requirements intake](#requirements-intake).

For **Text Tools**, add the following user-approved behavior to the project README.

```markdown
## Expected behavior
Editors need stable URL slugs and accurate word counts.
A title of "North   Star" produces "north-star".
Whitespace-only input contains zero words.
```

Append this guidance to `AGENTS.md` and put the test command in the project README.

```markdown
## Text Tools
Build a Node.js library for formatting text. Use ES modules and no external dependencies.
Keep implementation files in src/ and colocate unit tests as *.test.mjs.
Use node:test and node:assert/strict. Check invalid inputs and empty strings.
Run node --test --experimental-test-coverage from the project root.
Do not deploy.
```

An empty repository has no test scripts to detect. For this example set `developers.software-engineer.checks` and `roles.test-engineer.checks` to the following JSON array. Keep the surrounding configuration intact.

```json
["node --test --experimental-test-coverage"]
```

For an existing project, use its actual commands. Factory detects common commands during `init`. If they change later, update the configuration yourself. `sync` regenerates prompts from the saved settings.

```bash
software-factory sync
software-factory sync --check
software-factory standards --before-brief
git check-ignore .factory/state/probe
```

Expect an up-to-date report, passing standards checks and the ignored path `.factory/state/probe`. Resolve failures before starting work. The architecture brief is created during the first run, so the preflight deliberately skips that file.

### Requirements intake

`/factory-intake <idea>` turns a rough idea into a requirements document you confirm before any planning. The director interviews you one question at a time, offers scope options with a recommendation and plays its understanding back in short sections. After you approve the playback, the product analyst writes exactly one `docs/requirements/<initiative-id>.md` with your problem, users, outcomes, examples, constraints, exclusions and open questions. It contains no design.

```text
/factory-intake Editors need stable URL slugs and accurate word counts
```

Read the document. If it matches what you want, confirm it from your own terminal. Agents are not permitted to run `confirm`.

```bash
software-factory intake confirm docs/requirements/text-tools.md
software-factory intake check docs/requirements/text-tools.md
```

The receipt binds the confirmation to the file's exact bytes and is visible from every feature worktree. Any later edit makes it stale until you confirm again. The spec validator accepts only a confirmed, current intake document as independent intent. Feature writers and build tasks cannot edit `docs/requirements/`. Start delivery with `/factory Use docs/requirements/text-tools.md …`.

## 4. Start the first run

Open two terminals in the same target repository. Keep this checkout as the coordinator for the run.

**Terminal 1 — Dashboard**

```bash
software-factory dashboard
```

Open [localhost:4711](http://localhost:4711). The dashboard is optional. Home shows which agents are working and what needs you, Features shows each feature's status, Threads holds the agents' discussions, and Costs estimates spending at OpenRouter prices. Items without recent activity are marked stale and folded away.

**Terminal 2 — OpenCode**

```bash
opencode
```

Inside OpenCode, use `/connect` if a provider is not configured. Select a provider and follow its sign-in prompts. Choose the `coordinator` agent and a strong model for this conversation. The factory's own model is separate and can be cheaper. Then ask anything, or enter the following request in OpenCode, replacing the example with your own requirement for an existing project.

```text
/factory Use the Expected behavior section of README.md. Build two independent text utilities in separate modules. One counts words and returns zero for blank input. The other creates lowercase URL slugs and collapses repeated spaces into one hyphen. Include tests for each. --checkpoint plan
```

The command selects the coordinator. The first run proceeds through these checkpoints.

1. **Architecture.** The solution architect uses the `architecture-brief` skill to establish `docs/architecture/brief.md`. Review the assumptions and constraints.
2. **Scope.** The analyst writes a roadmap under `docs/roadmap/` with feature IDs, acceptance criteria, dependencies and expected write paths. Up to eight agents run at once by default. Before the first feature, the coordinator asks which model the factory should use and saves it.
3. **Git.** Commits, pushes, merges and a configured deployment run without prompts once their gates pass, and deleting commands are refused. Set [`autoApprove`](docs/configuration.md#automatic-approval) to `false` to review each one. A fresh repository needs its first commit before Git can create feature worktrees. Include the reviewed setup files, the skills in `.opencode/skills/` and `.agents/skills/`, the brief and the roadmap. Exclude `.factory/state/`, secrets and unrelated edits. The coordinator then asks to run `software-factory launch <roadmap> --background`. You can also run it in a terminal. It claims the ready features, starts a director for each in its own worktree and [shows which ones need you](docs/how-it-works.md#supervising-features). After a merge the coordinator releases the feature and launches again, or [`--continue`](docs/how-it-works.md#continuing-between-features) does both.
4. **Independent validation.** The validator looks for a case that satisfies the proposal but fails the intended outcome. Insufficient evidence pauses that feature. Other independent features can proceed.
5. **Plan review.** `--checkpoint plan` pauses before implementation. In a Git project, add it to `software-factory launch <roadmap>` or `feature start <id>` too, because each feature has its own director. The director then asks you to approve its plan. Review the proposal, design, task owners, file scopes and checks in `openspec/changes/<id>/` of that worktree.

### Validate the spec before building

A proposal could require replacing every space with a hyphen. That passes a test for “North Star” but produces three hyphens for `North   Star`. The validator checks the original example, reports the contradiction and returns the proposal to the analyst.

For each feature the validator examines **reachability**, **preconditions**, **downstream controls**, **scope** and **simpler explanations**. A passing handoff includes one attempted counterexample, evidence for every answer and hashes of the proposal, scenarios and source document. A contradiction requires revision. An unknown requires clarification. The director checks the reasoning, since a file hash alone cannot establish that a claim is true.

Inspect the hashes and the current decision in the feature checkout. Replace the example ID and source with the actual assignment.

```bash
software-factory validation digest add-slugs README.md
software-factory validation check add-slugs
```

The digest command only reads inputs. The independent validator's accepted handoff creates the receipt. A changed proposal, scenario or source document blocks build dispatch. If you accept a spec the validator refused, run `software-factory validation accept <id>` [yourself](docs/how-it-works.md#accepting-a-spec-yourself). Either decision requires new test and review receipts. When upgrading, follow the [upgrade steps](docs/getting-started.md#upgrading). Archived records stay intact.

### Feature permissions and review evidence

`software-factory launch` and `software-factory feature start <id>` render the feature's permissions in its own checkout and start its director there. Each reviewer can edit its own report for that change. Shared board threads carry the recipient run ID so two sessions of the same role can work independently.

The test engineer checks the assigned validation receipt (`validationRun`) before preparing tests and after running them. If the spec is revalidated during testing, the director must start a fresh test run. Both reviewers reference that test receipt (`testRun`) and the same implementation digest. Run `software-factory evidence check <id>` in the feature checkout to verify the recorded results against the current files. A change to the feature requires fresh tests and both reviews. After merging other work, tests always run again, and reviews only if the merge [touched the feature's files](docs/how-it-works.md#after-a-merge). If the checkout or its ignored evidence ledger is lost, repeat verification.

Before staging a feature, the director runs `software-factory sync` followed by `software-factory sync --check` to restore the shared agent files. Keep feature-specific permissions and `.factory/state/` out of commits. See the [agent review](docs/agent-review.md) for the controls and their regression tests.

### Engineering practices

Practice skills shape how each role works. `sync` renders them into `.opencode/skills/factory-*/`. Assigned roles load test-driven development and verification before they start. They load debugging and receiving review only when a failure or a finding calls for it. They are adapted from [Superpowers](https://github.com/obra/superpowers) v7.1.0 (MIT) with its own workflow removed, and each skill directory carries the license in `NOTICE.md`.

| Skill | Rule | Default roles |
|---|---|---|
| `factory-test-driven-development` | No production code without a failing test first. Watch it fail, write the least code that passes, then run the full checks. | Developers |
| `factory-systematic-debugging` | No fix without a root cause. Reproduce, trace, test one hypothesis at a time. After three failed fixes, question the design. | Developers, DevOps, test engineer |
| `factory-verification-before-completion` | No PASS without fresh evidence from this assignment. Reports are claims until checked. | Director, developers, DevOps, tester, writer, reviewers, validator |
| `factory-receiving-review` | Verify a finding before acting on it. Answer it in its thread and push back with evidence when it is wrong. | Developers, DevOps, tester, writer, planning roles |

Change the assignment with `practices` in `.factory/config.json`, or set it to `false`. See [practice skills](docs/configuration.md#practice-skills).

**Evidence the handoff check enforces.** A build `PASS` is rejected unless every assigned ID has a red-green cycle of a changed test or an exemption, and every fixed issue has a root cause that names an existing file:

```json
"tdd": [
  {"id": "1.2", "test": "src/slug.test.mjs", "command": "node --test src/slug.test.mjs", "red": "FAIL", "failure": "expected 'north-star', received 'north---star'", "green": "PASS"}
],
"rootCause": [
  {"id": "D1", "cause": "slugify replaced each space instead of each run of spaces", "file": "src/slug.mjs", "line": 12}
]
```

Exemptions are only for changes with no behavior, such as configuration or generated code. The director reads each exemption and root cause, and both reviewers receive them as claims to verify. These checks make claims explicit; they cannot prove the order in which work happened. Turn them off with `evidence.tdd` and `evidence.rootCause`.

**Planning and review.** The planner opens `tasks.md` with `## Global constraints` and up to five `## Review focus` inputs the specs leave open, each pinned to a test. Reviewers classify spec gaps as Missing, Extra or Misunderstood and never lower a severity because of a stated rationale. The test engineer reports each defect with a repro command and a root-cause hypothesis.

**Fix rounds.** Each fix assignment names the issues and the exact files it may change, and a report that changed another file is rejected. The director resumes the owner's session for early fix rounds and starts a fresh session on the last permitted round, with each earlier root cause and attempt. A finding that survives three fix attempts goes to the technical designer as a design issue instead of a fourth fix. Optionally give a role a stronger model with `roles.<id>.model` or `developers.<id>.model`.

### Parallel execution

```mermaid
flowchart TD
    accTitle: Dependency-aware dispatch for Text Tools
    accDescr: Counting words and creating slugs can run separately. A hypothetical shared formatter waits for both to integrate.
    queue["Coordinator checkout<br/>Read roadmap and active reservations"] --> check{"Dependencies met,<br/>scope free and slot available?"}
    check -->|No| wait["Waiting<br/>Record the reason"]
    wait -.->|Recheck when work changes| queue
    check -->|Yes| claim["Reserve eligible features<br/>in one transaction"]
    claim --> a["Worktree A<br/>src/words.mjs"]
    claim --> b["Worktree B<br/>src/slug.mjs"]
    a --> ai["Integrate A and release"]
    b --> bi["Integrate B and release"]
    ai --> next["A dependent feature can start<br/>once both are integrated"]
    bi --> next
    classDef lead fill:#4338CA,stroke:#312E81,color:#FFFFFF
    classDef gate fill:#FEF3C7,stroke:#D97706,color:#78350F
    classDef work fill:#CCFBF1,stroke:#0D9488,color:#134E4A
    class queue,claim,next lead
    class check,wait gate
    class a,b,ai,bi work
```

Each worktree has [its own director session](docs/how-it-works.md#feature-sessions). `software-factory launch <roadmap>` starts one for every ready feature, and `software-factory feature start <id>` opens a single one. OpenCode launches the specialists. The CLI coordinates reservations and validates assignments. Overlapping files or capabilities can delay a feature even when agents are available. GitHub pushes, PR creation and merges follow [`autoApprove`](docs/configuration.md#automatic-approval). Read the [limits of unattended runs](docs/how-it-works.md#limits-of-unattended-runs) before you leave features running.

### GitHub integration

Each feature has its own branch, worktree and pull request. Before proposing a merge, the director checks the feature against the latest target commit. A failed check sends the work back to its owner. This check is an instruction to the director, so protect the integration branch on GitHub to enforce it. The diagram shows the GitHub path when a remote is configured.

```mermaid
flowchart TD
    accTitle: GitHub integration for one feature
    accDescr: One branch and worktree carry each feature. The director checks the committed diff and verifies integration before releasing the reservation.
    base["Approved base commit"] --> branch["One branch and worktree<br/>change/add-word-count"]
    branch --> archive["Document, pass checks and archive"]
    archive --> commit["Review files and commit"]
    commit --> verify{"Clean checkout,<br/>current base and allowed files?"}
    verify -->|No| fix["Reconcile with the owner<br/>and retest"]
    fix --> commit
    verify -->|Yes| pr["Push and open one PR"]
    pr --> ci["Required CI<br/>and reviews"]
    ci --> queued{"Merge queue enabled?"}
    queued -->|Yes| merge["Use protected queue"]
    queued -->|No| serial["Integrate one at a time<br/>Retest on base changes"]
    merge --> done(["Verify archive on target<br/>Mark done and release"])
    serial --> done
    classDef plan fill:#E0E7FF,stroke:#6366F1,color:#1E1B4B
    classDef gate fill:#FEF3C7,stroke:#D97706,color:#78350F
    classDef work fill:#CCFBF1,stroke:#0D9488,color:#134E4A
    class base,branch,archive,pr plan
    class commit,verify,fix,ci,queued gate
    class merge,serial,done work
```

## 5. Verify and resume

Once the brief exists, run these checks from the coordinator checkout in a separate shell.

```bash
software-factory standards
software-factory doctor
```

All required checks should pass. The default-agent check is optional because `/factory` selects the director. These commands verify the environment. Confirm the feature itself in the dashboard by checking its test report, code review and security review. A feature awaiting integration is still pending.

### Dashboard and observability

Open the coordinator's dashboard to follow work across feature checkouts. History includes stage reports, operator requests and the latest update per runner and thread. Open a thread to see individual replies. The dashboard works without Langfuse.

```mermaid
flowchart TD
    accTitle: What feeds the local dashboard
    accDescr: Roadmaps, logs, threads and gate records feed the local dashboard. Optional telemetry adds traces. Operator requests take effect at runner checkpoints.
    plans["Roadmaps and<br/>reservations"] --> view["Local dashboard<br/>localhost:4711"]
    reports["Change logs and<br/>board threads"] --> view
    gates["Runner checkpoints<br/>and operator receipts"] --> view
    traces["Optional Langfuse traces"] -.-> view
    view --> live["Overview and Kanban<br/>Active agents and blockers"]
    view --> history["History and threads<br/>Reports and decisions"]
    view --> controls["Run controls<br/>Pause, resume or eligible retry"]
    controls -.->|Runner acknowledges| gates
    classDef monitor fill:#0F2544,stroke:#0284C7,color:#FFFFFF,stroke-width:2px
    classDef source fill:#E0E7FF,stroke:#6366F1,color:#1E1B4B
    classDef screen fill:#CCFBF1,stroke:#0D9488,color:#134E4A
    classDef gate fill:#FEF3C7,stroke:#D97706,color:#78350F
    class view monitor
    class plans,reports,gates,traces source
    class live,history screen
    class controls gate
```

### Learn from verified fixes

Open **Insights → Lessons** in the coordinator dashboard. A shadow lesson is a suggestion for a human to evaluate. It never changes prompts, permissions, assignments or approval criteria. Filter by role or status, follow the review thread, and expand the record to inspect its ID and evidence hash.

After integration the director can record a lesson from a challenge or red flag that the original code or security reviewer verified and closed. The board record must identify the change, recipient and cited file. Run the following from the coordinator only after replacing the example with your actual confirmed finding.

```bash
software-factory lessons save <<'JSON'
{
  "change": "add-slugs",
  "role": "software-engineer",
  "thread": "m-0042",
  "cue": "A title contains adjacent whitespace",
  "action": "Test a run of three spaces as well as a single space",
  "evidence": "src/slug.mjs"
}
JSON
software-factory lessons list --role software-engineer
```

Each closure counts once. The project stores the cue, action, file reference, hashes and review metadata in the coordinator's ignored state directory. Exclude secrets, personal data and raw logs. A missing, edited or reopened source thread withdraws its lesson on the next check. Dashboard refreshes are read-only. The CLI list command records detected withdrawals. To withdraw a lesson manually, substitute its full ID below.

```bash
printf '%s\n' '{"reason":"The original conclusion was reversed"}' | software-factory lessons retract "FULL_LESSON_ID"
```

### Inspect or resume a run

| Action | Where to run it | Example |
|---|---|---|
| Inspect active changes and blockers | OpenCode | `/factory-status` |
| Preview dependencies, reservations and waiting reasons | Terminal | `software-factory dispatch text-tools` |
| Find rows that keep features from running in parallel | Terminal | `software-factory dispatch text-tools --check` |
| Ask how things are going | OpenCode, `coordinator` agent | “What is waiting for me?” |
| Continue one interrupted feature | OpenCode, in its checkout | `/factory-resume add-slugs` |
| Claim and start every ready feature | Terminal | `software-factory launch text-tools` |
| Watch features and resume idle directors | Terminal | `software-factory supervise` |
| Watch without a terminal, and stop | Terminal | `software-factory supervise --background`, `supervise --stop` |
| Release merged features and start the next ones | Terminal | `software-factory supervise --continue text-tools` |
| Show or change the factory's model | Terminal | `software-factory model`, `model set <provider/model#variant>` |
| See once what each feature waits for | Terminal | `software-factory supervise --once` |
| Set an old change aside | Terminal | `software-factory park add-slugs` |
| Start or reopen one reserved feature | Terminal | `software-factory feature start add-slugs` |
| Find out why a change looped, stalled or took long | OpenCode | `/factory-diagnose add-slugs The test stage failed three times` |

Replace `text-tools` with the actual roadmap filename without `.md`. Reservations survive interruptions. Resume the existing work before starting another run for the same requirement.

### Diagnose a run

`/factory-diagnose <change-id> <what went wrong>` is read-only. The director restates your complaint as a problem statement, collects the run's records and reports a timeline, findings, labeled hypotheses and changes for you to consider. It never applies them. Every finding cites a log line, board thread, gate run or evidence key. The same records are available in a terminal:

```bash
software-factory diagnose add-slugs
software-factory diagnose add-slugs --json
```

The command shows minutes per stage, minutes with no run active and the peak number of parallel runs. It reads the factory log, the coordinator's gate runs, the feature checkout's evidence receipts and TDD claims, and the change's board threads. It flags reached loop limits, repeated stage work, BLOCKED reports, retries, runs without a heartbeat for over 15 minutes, TDD exemptions, open major findings, long threads and missing or stale validation and evidence.

### Measure prompt changes

The [behavior evals](evals/README.md) check whether the prompts change what a model does under pressure. Each scenario tempts a role to skip a practice, for example to test after the code under a deadline, and asks for a lettered choice. `npm run eval` runs every scenario without practices and with them through `opencode run` and reports pass rates. It calls a real model and costs tokens, so `npm test` never runs it.

```bash
npm run eval -- --dry-run
npm run eval -- --runs 3 --model anthropic/claude-sonnet-5-5 --out eval-results
```

## Setup fixes

| Symptom | Action |
|---|---|
| `software-factory` is missing | Run `npm link` from the Factory source folder using the active Node installation. Ensure the `bin` directory under `npm prefix -g` is on your shell's `PATH`. Reopen the terminal and check `software-factory version`. |
| OpenSpec setup failed or proposal/archive skills are missing | From the target root, run the recovery commands below. If setup already created `.factory/config.json`, retain it. |
| `/factory` is missing or generated files are stale | Run `software-factory sync` in the target root, resolve any reported hand-written file conflicts, then restart OpenCode there. |
| `doctor` reports a missing brief or unignored state | Start with `standards --before-brief` and let the architect create the brief. For the default state path, ensure `.factory/.gitignore` contains `state/` and repeat the ignore check. |
| `Commit these files before starting a feature` | Each worktree starts from the last commit. Commit the listed setup files, brief and roadmap in the coordinator. |
| `The last commit lacks these skills` | Git ignores the named skills, or they were never committed. Remove the ignore rule and commit them. |
| `Standards missing in <worktree>` | The feature branch lacks a required file or skill. Commit it in the coordinator, bring it into the feature branch and run the command again. |
| `Fix the roadmap before claiming` | Correct each row it names. Run `software-factory dispatch <roadmap> --check` to confirm. |
| `Agent limit reached` | Wait for a running agent to report, or raise [`parallel.agents`](docs/configuration.md#parallel-work). |
| `Project rules ask for deployments, but stages.deploy is off` | A warning. Turn on [deployment](docs/configuration.md#deployment-policy) or change the quoted rule. Ignore it if the rule was misread. |
| Dashboard port is occupied | Run `software-factory dashboard --port 4712` and open [localhost:4712](http://localhost:4712). |
| `Project standards missing: Practice skills` | Run `software-factory sync` to render the bundled skills, or set `"practices": false`. |
| `Build PASS requires TDD evidence for every assigned ID` | Ask the specialist for the `tdd` entries or a justified exemption. Older sessions predate the rule: restart OpenCode after `sync`. |
| `intake check` reports `"stale": true` | The document changed after confirmation. Read it again and rerun `software-factory intake confirm <path>`. |

For the default [OpenSpec installation](https://github.com/Fission-AI/OpenSpec/blob/main/docs/installation.md), confirm Node.js 22.20+ and network access. Run these commands in the target project.

```bash
npx -y @fission-ai/openspec@latest init --tools opencode --scope project --no-animation
software-factory sync
software-factory standards --before-brief
```

If an older Factory configuration pins a generated OpenSpec version, update its `openspec` field to `npx -y @fission-ai/openspec@latest` before syncing. For a custom OpenSpec command, verify its version separately.

## Further reference

- [Getting started](docs/getting-started.md) covers upgrades and removal.
- [Configuration](docs/configuration.md) describes roles, overrides and stages.
- [How the factory works](docs/how-it-works.md) explains the board, logs, dispatch and Git integration.
- [Dashboard](docs/dashboard.md) and [telemetry](docs/telemetry.md) cover run controls and optional Langfuse tracing.
- [Development](docs/development.md) covers the Factory source layout and tests.
- [Behavior evals](evals/README.md) explain the pressure scenarios and how to read their results.

## Acknowledgements

The practice skills, the pressure-scenario evals and the diagnosis method adapt ideas and text from [Superpowers](https://github.com/obra/superpowers) by Jesse Vincent, used under the MIT License. See [`templates/skills/SUPERPOWERS-NOTICE.md`](templates/skills/SUPERPOWERS-NOTICE.md).
