# Software Factory

Turn a requirement into a set of reviewed, tested features in [OpenCode](https://opencode.ai/docs/). The Factory director coordinates specialist agents, tracks each feature as an OpenSpec change, and shows current and past work on a local dashboard.

```mermaid
flowchart TD
    accTitle: Software Factory from requirement to delivery
    accDescr: The director checks project standards, plans features, and routes independent work to specialists. Each feature passes tests and review before approved integration.
    request(["Your requirement"]) --> director["Factory director<br/>OpenCode"]
    director --> standards["Project standards<br/>AGENTS.md · README · OpenSpec · Architecture brief"]
    standards --> roadmap["Feature roadmap<br/>Dependencies and write scopes"]
    roadmap --> words["Feature A<br/>Count words"]
    roadmap --> slugs["Feature B<br/>Create slugs"]
    words --> checks{"Tests and reviews<br/>pass for this feature?"}
    slugs --> checks
    checks -->|No| fix["Owner fixes findings"]
    fix --> checks
    checks -->|Yes| finish["Document and archive"]
    finish --> delivered(["Approved integration"])
    director -.-> dashboard["Local dashboard<br/>Live work and history"]
    classDef lead fill:#4338CA,stroke:#312E81,color:#FFFFFF,stroke-width:2px
    classDef plan fill:#E0E7FF,stroke:#6366F1,color:#1E1B4B
    classDef work fill:#CCFBF1,stroke:#0D9488,color:#134E4A
    classDef gate fill:#FEF3C7,stroke:#D97706,color:#78350F
    classDef monitor fill:#0F2544,stroke:#0284C7,color:#FFFFFF
    class request,director lead
    class standards,roadmap plan
    class words,slugs,finish,delivered work
    class checks,fix gate
    class dashboard monitor
```

**Start with two separate folders.** The Factory source supplies the CLI and agent templates. The target project owns its code, instructions, configuration and delivery records. Install the CLI once, then repeat steps 2–5 for each project.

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

Use your existing Factory source folder, or clone [sudhamanc/factory](https://github.com/sudhamanc/factory) into a new folder when the source is available on GitHub. Skip the clone if you already have the files.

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
| `openspec/` and project-local OpenSpec skills | Specifications, changes and the proposal and archive workflows |

If `openspec/` already exists, Factory checks for the required skills without rerunning OpenSpec initialization. See [setup fixes](#setup-fixes) if the check fails.

### Agent collaboration

The director sends each specialist the feature ID, assigned files and exit criteria. This is the default workflow for one feature. The test engineer checks performance and recovery against the design, and both reviewers must approve. Deployment is disabled by default.

```mermaid
flowchart TD
    accTitle: Specialist handoffs for one feature
    accDescr: After design and planning, developers implement the feature. Tests come before parallel code and security reviews. Findings go back to their owners.
    analyst["Product analyst<br/>Scope and requirements"] --> architect["Solution architect<br/>High-level design"]
    architect --> designer["Technical designer<br/>Contracts and detailed design"]
    designer --> threat["Security reviewer<br/>Threat model"]
    threat --> planner["Delivery planner<br/>Tasks and file owners"]
    planner --> build["Developers and DevOps<br/>Implementation and unit tests"]
    build --> test["Test engineer<br/>Scenario coverage and recovery"]
    test -->|Pass| code["Code reviewer"]
    test -->|Pass| security["Security reviewer"]
    test -->|Fail| build
    code --> verdict{"Both approve?"}
    security --> verdict
    verdict -->|Rework| build
    verdict -->|Yes| writer["Technical writer<br/>Documentation and demo"]
    classDef design fill:#E0E7FF,stroke:#6366F1,color:#1E1B4B
    classDef work fill:#CCFBF1,stroke:#0D9488,color:#134E4A
    classDef gate fill:#FEF3C7,stroke:#D97706,color:#78350F
    class analyst,architect,designer,planner design
    class build,writer work
    class threat,test,code,security,verdict gate
```

## 3. Configure and verify the project

Make the following edits in the **target project**. Keep secrets, API keys and tokens out of all three files.

1. **`README.md`** — Describe what the project does, how to run it locally and how to test it.
2. **`AGENTS.md`** — Record the stack, directory layout, exact verification commands, project constraints and operations that require human approval. Preserve existing guidance.
3. **`.factory/config.json`** — Review `developers`, their `writes` globs and `checks`, and `roles.test-engineer.checks`. Include unit tests in each developer's scope. Keep `stages.deploy` disabled for the first run.

For **Text Tools**, append this guidance to `AGENTS.md` and put the test command in the project README.

```markdown
## Text Tools
Build a Node.js library for formatting text. Use ES modules and no external dependencies.
Keep implementation files in src/ and colocate unit tests as *.test.mjs.
Use node:test and node:assert/strict. Check invalid inputs and empty strings.
Run node --test --experimental-test-coverage from the project root.
Require explicit approval for Git writes and any external action. Do not deploy.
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

## 4. Start the first run

Open two terminals in the same target repository. Keep this checkout as the coordinator for the run.

**Terminal 1 — Dashboard**

```bash
software-factory dashboard
```

Open [localhost:4711](http://localhost:4711). The dashboard is optional. Overview shows active agents, Kanban shows feature status, and History lets you search prior stage reports and runner activity.

**Terminal 2 — OpenCode**

```bash
opencode
```

Inside OpenCode, use `/connect` if a provider is not configured. Select a provider and follow its sign-in prompts. Enter the following request in OpenCode, replacing the example with your own requirement for an existing project.

```text
/factory Build two independent text utilities in separate modules. One counts words and returns zero for blank input. The other creates lowercase URL slugs and collapses repeated spaces into one hyphen. Include tests for each. --checkpoint plan
```

The command selects the Factory director. The first run proceeds through these checkpoints.

1. **Architecture.** The solution architect uses the `architecture-brief` skill to establish `docs/architecture/brief.md`. Review the assumptions and constraints.
2. **Scope.** The analyst writes a roadmap under `docs/roadmap/` with feature IDs, acceptance criteria, dependencies and expected write paths. The director reserves independent work and schedules up to four concurrent agent calls by default.
3. **Git approvals.** Review the proposed base and staged paths before authorizing a commit. A fresh repository needs its first commit before Git can create feature worktrees. Include the reviewed setup files, project-local skills, brief and roadmap. Exclude `.factory/state/`, secrets and unrelated edits. Approve each worktree only after checking its path and `change/<id>` branch.
4. **Plan review.** `--checkpoint plan` pauses before implementation. Planning files and Git approval requests can appear earlier. Review each feature's proposal, design, task owners, file scopes and checks in `openspec/changes/<id>/` before approving the build.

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

OpenCode launches the specialists. The CLI coordinates reservations and validates assignments. Overlapping files or capabilities can delay a feature even when agents are available. GitHub pushes, PR creation and merges require separate approval.

### GitHub integration

Each feature has its own branch, worktree and pull request. Before proposing a merge, the director checks the feature against the latest target commit. A failed check sends the work back to its owner. The diagram shows the GitHub path when a remote is configured.

```mermaid
flowchart TD
    accTitle: GitHub integration for one feature
    accDescr: One branch and worktree carry each feature. The director checks the committed diff and verifies integration before releasing the reservation.
    base["Approved base commit"] --> branch["One branch and worktree<br/>change/add-word-count"]
    branch --> archive["Pass checks, document and archive"]
    archive --> commit["Review files and approve commit"]
    commit --> verify{"Clean checkout,<br/>current base and allowed files?"}
    verify -->|No| fix["Reconcile with the owner<br/>and retest"]
    fix --> commit
    verify -->|Yes| pr["Approve push and open one PR"]
    pr --> ci["Required CI, reviews<br/>and merge approval"]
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

### Inspect or resume a run

| Action | Where to run it | Example |
|---|---|---|
| Inspect active changes and blockers | OpenCode | `/factory-status` |
| Preview dependencies, reservations and waiting reasons | Terminal | `software-factory dispatch text-tools` |
| Continue interrupted work | OpenCode | `/factory-resume text-tools` |

Replace `text-tools` with the actual roadmap filename without `.md`. Resume also accepts a change ID. Reservations survive interruptions. Resume the existing work before starting another run for the same requirement.

## Setup fixes

| Symptom | Action |
|---|---|
| `software-factory` is missing | Run `npm link` from the Factory source folder using the active Node installation. Ensure the `bin` directory under `npm prefix -g` is on your shell's `PATH`. Reopen the terminal and check `software-factory version`. |
| OpenSpec setup failed or proposal/archive skills are missing | From the target root, run the recovery commands below. If setup already created `.factory/config.json`, retain it. |
| `/factory` is missing or generated files are stale | Run `software-factory sync` in the target root, resolve any reported hand-written file conflicts, then restart OpenCode there. |
| `doctor` reports a missing brief or unignored state | Start with `standards --before-brief` and let the architect create the brief. For the default state path, ensure `.factory/.gitignore` contains `state/` and repeat the ignore check. |
| Dashboard port is occupied | Run `software-factory dashboard --port 4712` and open [localhost:4712](http://localhost:4712). |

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
