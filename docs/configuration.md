# Configuration

Everything project-specific lives in `.factory/config.json` (plus optional `.factory/roles/*.md`). Run `software-factory sync` after any change; generated agents are never edited by hand.

```jsonc
{
  "factoryVersion": "0.1.0",
  "project": {
    "name": "Acme Shop",                    // shown in prompts and the dashboard
    "context": ["docs/architecture.md"]     // extra documents every agent reads (AGENTS.md is automatic)
  },
  "cli": "software-factory",                // how agents call the factory CLI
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
  "coverage": 80,
  "approvals": ["git push *", "git reset --hard *", "git clean *", "rm -rf *"],
  "deny": ["sudo *"],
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
    "devops-engineer": { "writes": ["infra/**", ".github/**"], "checks": ["npx cdk synth"] }
  },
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

Omitted fields take the defaults shown in `src/config.mjs`. Objects merge with the defaults; arrays replace them. `developers` replaces the default developer roles entirely.

## Developer roles

Each key under `developers` becomes an agent rendered from one shared developer template. Add as many as the project needs (`mobile-developer`, `data-engineer`, `ml-engineer` …). IDs use lowercase kebab-case. Factory and core role IDs are reserved, as are the OpenCode built-ins `build`, `plan`, `general`, `explore`, `compaction`, `title` and `summary`.

| Field | Effect |
|---|---|
| `writes` | Path globs the agent may edit. Everything else is denied. `**` and `*` both match across `/`; a leading `**/` also matches at the root. |
| `checks` | Commands the agent must pass before reporting completion. Empty means "the commands documented in AGENTS.md". |
| `skills` | opencode skills the agent loads first. |
| `title`, `description`, `color` | Single-line text for the persona and description. Use a six-digit hex color such as `#16a34a`. |

The planner assigns each task to the role whose write scope covers its files, so keep scopes disjoint where you can.

## Core roles

`product-analyst`, `spec-validator`, `solution-architect`, `technical-designer`, `security-reviewer`, `delivery-planner`, `test-engineer`, `code-reviewer`, `tech-writer` and `devops-engineer` always exist (tech-writer only while `stages.docs` is on). Set `roles.<id>.skills` for role-specific skills. The tester and DevOps engineer also consume `checks`. Default scopes follow `paths.docs`, `paths.contracts` and `paths.tests`. A custom `writes` array replaces a role's defaults. Code and security reviewers may edit only their assigned reports. The spec validator cannot have write scopes. If an existing custom developer uses the reserved name `spec-validator`, rename that role and update its assignments before running `software-factory sync`.

## Feature permissions

1. Keep neutral prompts in the coordinator checkout. The analyst can edit roadmaps and the architect can establish the project brief.
2. In the dedicated feature checkout, run `software-factory sync --change add-export` before launching specialists. Use the actual change ID. In Git, this requires branch `change/add-export`. Load a fresh OpenCode session in that checkout so it reads the scoped permissions.
3. After all feature writers have stopped, restore neutral prompts with `software-factory sync` before staging. Keep feature-specific generated permissions out of commits.

The planner creates the assigned task file and the director updates it. The security reviewer owns the threat model and security report. The code reviewer owns the code report, the tester owns the test report and the DevOps engineer owns the deployment report. The director records the log through the CLI. Generic source globs do not authorize edits to other changes, runtime state, generated agent files or the board.

## Role overlays

`.factory/roles/<role-id>.md` is appended to that agent's prompt under "Project-specific guidance". Use it for domain rules (`product-analyst`), API conventions (`technical-designer`), framework idioms (developers) or the deploy procedure (`devops-engineer`).

## Stages

| Flag | When off |
|---|---|
| `threatModel` | No threat-model stage; the security reviewer still reviews code. |
| `docs` | No tech-writer agent or docs stage. |
| `deploy` | No deploy stage or destroy mode (default). Enabling it requires an explicit deployment policy. |

## Approvals and denials

The director can dispatch configured specialists and Explore. Direct edits are limited to task checklists, roadmap status and archived spec updates. Generated permissions deny direct reads and edits of common environment and private key files. Git commits, pushes, merges, rebases, worktree creation and PR mutations use approval rules for the director and deny rules for specialists. These [OpenCode permissions](https://opencode.ai/docs/permissions/) govern matching tool calls. Keep branch protection, CI checks and credential isolation in place.

`approvals` become `ask` rules and `deny` become `deny` rules on every agent's shell permissions, so these commands always need a human or never run.

### Deployment policy

Leave `stages.deploy` false unless the project has reviewed both deployment and teardown procedures. To enable them, declare a top-level `deployment` object in `.factory/config.json` and set `stages.deploy` to `true`. This example uses an illustrative command named `release`.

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

Generated rules deny variants of the declared operations and ask for separate approval of the exact deployment and teardown commands for the DevOps engineer. A matching project denial takes precedence. Reject a command if the action or target differs. Approve only once and avoid saving persistent approvals. Confirm the tool policy in the target project. Shell permissions cannot isolate arbitrary code or enforce permissions at the cloud provider.

## Telemetry

See [Telemetry](telemetry.md). Credentials come from the environment (`LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`) or from AWS Secrets Manager:

```json
{ "source": "aws-secrets-manager", "secretId": "acme/langfuse", "region": "us-east-2", "profile": "my-profile" }
```
