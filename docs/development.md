# Development

## Layout

```text
bin/software-factory.mjs   CLI entry (init, sync, doctor, dashboard, board, log, gate, diagnose, intake, telemetry)
src/config.mjs             config defaults (practices, evidence), loading, validation, project discovery
src/render.mjs             template engine, permission rendering and bundled skills
src/diagnose.mjs           read-only run diagnosis with cited records
src/intake.mjs             human confirmation receipts for requirements documents
src/coordinator.mjs        link from a feature checkout to the coordinator's ledger
src/cli/                   feature sessions, setup (init/sync/doctor), board, log, gate, assign and handoff (dispatch, practice evidence, recording)
src/dashboard/             local HTTP server and browser app (no build step)
src/telemetry/             Langfuse credential resolution (plugin + dashboard)
templates/agents/          agent prompts; developer.md is shared by every developer role
templates/commands/        /factory, /factory-status, /factory-resume, /factory-intake, /factory-diagnose
templates/partials/        context, handoff protocol, board protocol
templates/skills/          architecture-brief plus the factory-* skills adapted from Superpowers (MIT)
evals/                     opt-in behavior evals: pressure scenarios run through `opencode run`
plugin/                    opencode server plugin (Langfuse tracing), loaded via the package's "." export
test/                      node:test suites (CLI, rendering, dashboard, Chromium e2e)
plugin/tests/              vitest suites for the plugin
```

## Templates

Agent and skill templates use a tiny syntax: `{{var}}`, `{{a.b}}`, `{{> partial}}`, `{{#if flag}}…{{/if}}` and `{{^if flag}}…{{/if}}`. Conditional blocks may nest; the innermost resolves first. Role prompts can test `practice.tdd`, `practice.debugging`, `practice.verification`, `practice.review`, `builds` and `evidence.tdd` or `evidence.rootCause`. Unknown variables fail the render, so a typo can't ship. Frontmatter permissions are generated from the config, not written in templates. Keep templates free of project-specific technology; that belongs in a project's `AGENTS.md` or role overlays.

## Bundled skills

Each `templates/skills/factory-*/SKILL.md` renders to `.opencode/skills/` with a `NOTICE.md` from `templates/skills/SUPERPOWERS-NOTICE.md`. Keep the description starting with "Use when", keep each skill under 12 kB, and keep Superpowers' own workflow out: no commits, worktrees, plan files or subagent dispatch. [`test/practices.test.mjs`](../test/practices.test.mjs) enforces these rules. When you change a practice, run the matching [eval scenarios](../evals/README.md) against the baseline before and after the change.

## Checks

```bash
npm test             # node:test (CLI, server, state, browser) + vitest (plugin)
npm run coverage
npm run typecheck
npm run eval -- --dry-run   # plan the opt-in behavior evals without calling a model
```

The browser test drives headless Chromium. It uses Playwright's cached Chromium shell on macOS or `CHROME_BIN`.

## Releasing

1. Update `version` in `package.json` and `CHANGELOG.md`.
2. `npm test && npm run typecheck`.
3. Tag `vX.Y.Z` and push. Projects upgrade with `npm install -g github:<owner>/software-factory#vX.Y.Z` and `software-factory sync`.
