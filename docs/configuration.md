# Configuration

Everything project-specific lives in `.factory/config.json` (plus optional `.factory/roles/*.md`). Run `software-factory sync` after any change; generated agents are never edited by hand.

```jsonc
{
  "factoryVersion": "0.1.0",                // written by init; informational
  "project": {
    "name": "Acme Shop",                    // shown in prompts and the dashboard
    "context": ["docs/architecture.md"]     // extra documents every agent reads (AGENTS.md is automatic)
  },
  "cli": "software-factory",                // how agents call the factory CLI
  "model": "openrouter/deepseek/deepseek-chat#high", // what features run on; set it with `model set`
  "openspec": "npx -y @fission-ai/openspec@latest",
  "paths": {
    "changes": "openspec/changes",
    "roadmaps": "docs/roadmap",
    "board": ".factory/board/messages",
    "state": ".factory/state",               // local run ledger; keep git-ignored
    "docs": "docs",
    "tests": "tests",
    "contracts": "contracts"
  },
  "stages": { "threatModel": true, "docs": true, "deploy": false },
  "loops": { "test": 3, "review": 2, "design": 2 },
  "parallel": { "features": 4, "agents": 8 },  // simultaneous features, and specialist sessions across them
  "coverage": 80,
  "autoApprove": true,                     // integrate without prompts; refuse deleting commands
  "approvals": ["git push *", "git reset --hard *", "git clean *", "rm -rf *"],
  "deny": ["sudo *"],
  "externalDirectories": [],               // folders outside the project that unattended agents may open
  "developers": {
    "backend-developer": {
      "title": "Senior Backend Engineer",
      "description": "Implements assigned backend tasks with unit tests.",
      "writes": ["src/**", "package.json", "package-lock.json"],
      "checks": ["npm run lint", "npm run test"],
      "skills": [],
      "color": "#16a34a"
    }
  },
  "roles": {
    "test-engineer":   { "writes": ["tests/**", "**/*.test.*"], "checks": ["npm test -- --coverage"] },
    "devops-engineer": { "writes": ["infra/**", ".github/**"], "checks": ["npx cdk synth"] },
    "code-reviewer":   { "model": "anthropic/claude-opus-5-5" } // optional OpenCode model per role
  },
  "practices": {                            // bundled practice skills per role; false turns assignment off
    "developers": ["factory-test-driven-development", "factory-systematic-debugging",
                   "factory-verification-before-completion", "factory-receiving-review"]
  },
  "evidence": { "tdd": true, "rootCause": true },  // handoff checks on build PASS
  "telemetry": {
    "langfuse": {
      "enabled": false,
      "baseUrl": "https://us.cloud.langfuse.com",
      "environment": "dev",
      "project": "acme-shop",                // trace tag; defaults to a slug of project.name
      "credentials": { "source": "env" }
    }
  }
}
```

This example shows most fields. `init` writes fewer of them, and omitted fields take the defaults in `src/config.mjs`. Objects merge with the defaults; arrays replace them. `developers` replaces the default developer roles entirely. `paths` values are literal relative directories without wildcards.

## Other settings

| Setting | Effect |
|---|---|
| `loops.test`, `loops.review` | How many test and review cycles the director allows before it escalates to you. |
| `loops.design` | The same limit for threat-model and spec validation cycles. |
| `coverage` | Line coverage target, in percent, that the test engineer applies to changed code. |

## The factory's model

`model` names the OpenCode model that every feature runs on, as `provider/model` or `provider/model#variant`. Agent files name none. The coordinator asks for it once, before the first feature. Your conversation with the coordinator uses whatever model you choose in OpenCode.

```bash
software-factory model                                    # the setting, and what each feature runs on
software-factory model list                               # models and variants that OpenCode offers
software-factory model set openrouter/deepseek/deepseek-chat#high   # new features
software-factory model set <model> --running              # running features too
software-factory model set <model> --feature add-export   # one feature only
software-factory model reset add-export                   # back to the project's model
```

- `model set` asks the model for a short reply and saves only if it answers. Commit `.factory/config.json` afterwards. No `sync` is needed.
- A running feature changes from its director's next model call. Agents already working finish on the old model.
- If the model is unavailable when a feature starts, the start fails. No other model is used instead.
- `null`, the default, leaves the choice to OpenCode.
- `roles.<id>.model` gives one role its own model and outranks this setting.
- Each factory log entry names the model that was assigned.

## Developer roles

Each key under `developers` becomes an agent rendered from one shared developer template. Add as many as the project needs (`mobile-developer`, `data-engineer`, `ml-engineer` …). IDs use lowercase kebab-case. Factory and core role IDs are reserved, as are the OpenCode built-ins `build`, `plan`, `general`, `explore`, `compaction`, `title` and `summary`.

| Field | Effect |
|---|---|
| `writes` | Path globs the agent may edit. Everything else is denied. `**` and `*` both match across `/`; a leading `**/` also matches at the root. |
| `checks` | Commands the agent must pass before reporting completion. Empty means "the commands documented in AGENTS.md". |
| `skills` | opencode skills the agent loads first, after its [practice skills](#practice-skills). |
| `model` | Optional OpenCode model for this agent as `provider/model`, optionally with `#variant`. Omit it to use the session's model. |
| `title`, `description`, `color` | Single-line text for the persona and description. Use a six-digit hex color such as `#16a34a`. |

The planner assigns each task to the role whose write scope covers its files, so keep scopes disjoint where you can.

## Core roles

`product-analyst`, `spec-validator`, `solution-architect`, `technical-designer`, `security-reviewer`, `delivery-planner`, `test-engineer`, `code-reviewer`, `tech-writer` and `devops-engineer` always exist (tech-writer only while `stages.docs` is on). Set `roles.<id>.skills` for role-specific skills and `roles.<id>.model` for a role-specific model. The tester and DevOps engineer also consume `checks`. Default scopes follow `paths.docs`, `paths.contracts` and `paths.tests`. The DevOps engineer's defaults also include `scripts/**`, `Dockerfile*`, `docker-compose*.yml` and the runbooks under `paths.docs`. A custom `writes` array replaces a role's defaults. Code and security reviewers may edit only their assigned reports. The spec validator cannot have write scopes. If an existing custom developer uses the reserved name `spec-validator`, rename that role and update its assignments before running `software-factory sync`.

## Feature permissions

`software-factory launch` and `software-factory feature start <id>` do step 2 for you. Follow the steps by hand only for a feature you run without them.

1. Keep neutral prompts in the coordinator checkout. The analyst can edit roadmaps and the architect can establish the project brief.
2. In the dedicated feature checkout, run `software-factory sync --change add-export` before launching specialists. Use the actual change ID. In Git, this requires branch `change/add-export`. Open the feature's session in that checkout.
3. After all feature writers have stopped, restore neutral prompts with `software-factory sync` before staging. Keep feature-specific generated permissions out of commits.

The planner creates the assigned task file and the director updates it. The security reviewer owns the threat model and security report. The code reviewer owns the code report, the tester owns the test report and the DevOps engineer owns the deployment report. The director records the log through the CLI. Generic source globs do not authorize edits to other changes, runtime state, generated agent files or the board.

## Role overlays

`.factory/roles/<role-id>.md` is appended to that agent's prompt under "Project-specific guidance". Use it for domain rules (`product-analyst`), API conventions (`technical-designer`), framework idioms (developers) or the deploy procedure (`devops-engineer`).

## Practice skills

`sync` renders six bundled skills into `.opencode/skills/factory-*/`, each with a `NOTICE.md` crediting [Superpowers](https://github.com/obra/superpowers) (MIT), from which they are adapted. Four are practices for the roles below. Test-driven development and verification load before a role starts. Debugging loads before a role investigates a failure, and receiving review loads when an assignment forwards findings. To load either one up front, list it in the role's own `skills`. Two are workflows for the [`/factory-intake` and `/factory-diagnose`](how-it-works.md#requirements-intake) commands.

| Practice skill | What it enforces | Default roles |
|---|---|---|
| `factory-test-driven-development` | Write a failing test, watch it fail, then write the least code that passes. Report each red-green cycle or an exemption. | developers |
| `factory-systematic-debugging` | Reproduce and find the root cause before any fix. Three failed fixes for one finding go to the designer. | developers, `devops-engineer`, `test-engineer` |
| `factory-verification-before-completion` | Run every check fresh before claiming it. Treat reports as claims. | director, developers, `devops-engineer`, `test-engineer`, `tech-writer`, both reviewers, `spec-validator` |
| `factory-receiving-review` | Verify a finding before acting on it, answer it in its thread and push back with evidence. | developers, `devops-engineer`, `test-engineer`, `tech-writer`, `product-analyst`, `solution-architect`, `technical-designer`, `delivery-planner` |

`practices` maps a role ID to its list. The `developers` key applies to every developer role that has no key of its own, `factory` is the director and `coordinator` is the agent you talk to. Keys you set replace the default list for that role only; other roles keep their defaults. A role's own `skills` follow its practices in the prompt.

```json
{
  "practices": {
    "data-engineer": ["factory-verification-before-completion"],
    "tech-writer": []
  }
}
```

Set `"practices": false` to stop assigning practices to any role. The skills stay in `.opencode/skills/` for people and commands to load. Sync overwrites agent and skill files that carry the `Generated by software-factory` line, including your edits to them. It reports a file without that line as a conflict. To customize a skill, copy it under a new name, list that name in the role's `skills` and remove the practice from the role.

## Evidence checks

`software-factory handoff` rejects a build PASS unless the handoff carries the evidence below. Both default to `true`.

| Setting | Requirement on a build PASS |
|---|---|
| `evidence.tdd` | A `tdd` entry for every assigned task or issue ID: a changed test with an observed red (`FAIL`) and green (`PASS`) run and the one-line failure message, or an exemption with its reason for a change with no behavior. |
| `evidence.rootCause` | For a fix (issue IDs instead of task IDs), a `rootCause` entry per issue naming the mechanism and an existing project file. |

These checks make the claims explicit and auditable. They cannot prove that a test failed before the code existed. The director reads each exemption and root cause, and the reviewers receive them as claims to verify. The evidence ledger stores only IDs and paths. Turn a setting off for projects that cannot follow it, such as generated-code repositories.

## Parallel work

| Setting | Effect |
|---|---|
| `parallel.features` | Default limit for `launch` and `dispatch --claim`. A feature whose roadmap status is `blocked`, `review` or `integrating` keeps its files reserved but uses no slot. |
| `parallel.agents` | How many agents may run at once across all features, and the default limit for `dispatch --build`. `assign` refuses the next one until a report is recorded. A run without a heartbeat for 15 minutes no longer counts. `supervise` and `gate watch` send heartbeats. |

Both accept 1–16. More sessions reach model rate limits sooner and run more test suites at once on your machine. Lower `agents` if you see either. Run `software-factory sync` after a change.

## Stages

| Flag | When off |
|---|---|
| `threatModel` | No threat-model stage; the security reviewer still reviews code. |
| `docs` | No tech-writer agent or docs stage. |
| `deploy` | No deploy stage or destroy mode (default). Enabling it requires an explicit deployment policy. |

## Approvals and denials

The director can dispatch configured specialists and Explore. Direct edits are limited to task checklists, roadmap status and archived spec updates. Generated permissions deny direct reads and edits of common environment and private key files. Git commits, pushes, merges, rebases, worktree creation and PR mutations belong to the director and are denied to specialists. These [OpenCode permissions](https://opencode.ai/docs/permissions/) govern matching tool calls. Keep branch protection, CI checks and credential isolation in place.

`approvals` become `ask` rules and `deny` become `deny` rules on every agent's shell permissions. Two groups of commands follow [`autoApprove`](#automatic-approval) instead of `approvals`:

- `git commit`, `git push`, `git merge`, `git rebase`, `git worktree add`, `gh pr create` and `gh pr merge`. The default entry `git push *` therefore does not cause a prompt while `autoApprove` is `true`.
- Commands that delete or force-push. While `autoApprove` is `true` they are refused, even when `approvals` lists them.

`deny` always wins. Every agent is denied `launch`, `supervise`, `feature`, `intake confirm` and [`validation accept`](how-it-works.md#accepting-a-spec-yourself), because a person runs them. Only the director may run `park`, after asking you.

### Automatic approval

`autoApprove` is `true` by default. Run `software-factory sync` after changing it. OpenCode 2.6.7 applies the refreshed agent files to open sessions within seconds. With another version, start a fresh session.

| Commands | `true` | `false` |
|---|---|---|
| Commit, push, rebase, merge, create a worktree, create or merge a PR (director) | Run | Ask |
| `deployment.deploy` (DevOps engineer, only with `stages.deploy`) | Run | Ask |
| `deployment.teardown` | Ask | Ask |
| Commit and push (coordinator, for roadmaps and the model setting) | Run | Ask |
| Start features, change the model, park a change, run or stop the supervisor (coordinator) | Ask | Ask |
| Leave the project folder (every agent except the coordinator) | Refused, except OpenCode's own output and `externalDirectories` | OpenCode's own setting |
| Force push, `git push --delete`, `gh pr merge --admin` or `--delete-branch` (director) | Refused | Ask |
| `rm -rf`, `git reset --hard`, `git clean` | Refused | Ask, through the default `approvals` |
| Other deletions: `rm`, `rmdir`, branches, tags, stashes, worktrees, GitHub data | Refused | No Factory rule, so OpenCode's own default applies. Add them to `approvals` to be asked. |
| Your own `approvals`, such as `npm publish *` | Ask | Ask |

**Outside folders.** Nobody watches an unattended agent, so a question about an outside folder would stop it. It is refused instead, and the agent carries on. OpenCode also reads `cd packages/app && cd ../..` as leaving the project, so agents are told to run commands from the checkout root. Add folders that agents need to `externalDirectories`, as absolute or `~/` paths, and run `sync`. This is not a sandbox: OpenCode checks folder changes and its file tools, not every path inside a command.

The checks stay in force. `assign` refuses a deployment without current test and review evidence. Before a merge the director runs `dispatch --verify`, which needs the same evidence, a clean checkout and an up-to-date base. That order is an instruction to the director, not a permission rule, so protect the integration branch on GitHub with required checks. A project `AGENTS.md` that requires approval for Git writes still applies: remove that line if you want automatic runs.

Refusals match the text of a command. They cannot see deletions made by a script, a build tool or an interpreter, by an agent's file editing tool inside its own write scope, or by GitHub's setting that deletes merged branches. Keep backups and limit the credentials the agents can reach.

### Deployment policy

Leave `stages.deploy` false unless the project has reviewed both deployment and teardown procedures. While it is off, `software-factory doctor` warns about rules that seem to require a deployment, such as "Every feature must be deployed to dev". It reads `AGENTS.md`, `project.context` and the role overlays, but no documents they link to. It matches plain English statements, so it can miss a rule or misread one. The warning never fails the check. To enable them, declare a top-level `deployment` object in `.factory/config.json` and set `stages.deploy` to `true`. This example uses an illustrative command named `release`.

```json
{
  "deployment": {
    "target": "staging",
    "deploy": "release deploy --target staging",
    "teardown": "release teardown --target staging"
  }
}
```

Commands must be distinct literal invocations. Put the exact target last, as a positional argument or as `--target=staging`. Wildcards, shell operators, substitutions and pipelines are rejected. Do not include credentials. Run `software-factory sync` after changing this policy.

Generated rules deny variants of the declared operations and allow the DevOps engineer only the exact deployment and teardown commands. Teardown always asks. Deployment asks when [`autoApprove`](#automatic-approval) is `false`. A matching project denial takes precedence. With `autoApprove` on, the final report keeps the environment and states its cost and cleanup command without asking. With it off, the director asks whether to keep or clean up. Reject a command if the action or target differs. Approve only once and avoid saving persistent approvals. Confirm the tool policy in the target project. Shell permissions cannot isolate arbitrary code or enforce permissions at the cloud provider.

## Telemetry

See [Telemetry](telemetry.md). Credentials come from the environment (`LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`) or from AWS Secrets Manager:

```json
{ "source": "aws-secrets-manager", "secretId": "acme/langfuse", "region": "us-east-2", "profile": "my-profile" }
```
