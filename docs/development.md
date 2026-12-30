# Development

## Layout

```text
bin/software-factory.mjs   CLI entry; run `software-factory help` for every command
src/config.mjs             config defaults (practices, evidence), loading, validation, project discovery
src/render.mjs             template engine, permission rendering and bundled skills
src/diagnose.mjs           read-only run diagnosis with cited records
src/intake.mjs             human confirmation receipts for requirements documents
src/roadmaps.mjs           roadmap files and their feature rows
src/dispatch.mjs           reservations, plan checks and build batches
src/evidence.mjs           test receipts bound to the whole checkout, review receipts to the feature's files
src/spec-validation.mjs    independent spec validation decisions and a person's acceptance
src/rules.mjs              project rules that contradict the deployment setting, for doctor
src/standards.mjs          offline readiness check
src/lessons.mjs            review lessons and their provenance
src/identity.mjs           change, run and agent identifiers
src/coordinator.mjs        link from a feature checkout to the coordinator's ledger
src/cli/                   one file per command group: setup (init/sync/doctor), model, launch, feature, supervise,
                           advance (supervise --continue), notify, park,
                           dispatch, assign, handoff, gate, records, lessons, board, log
src/dashboard/             local HTTP server and browser app (no build step)
src/telemetry/             Langfuse credential resolution (plugin + dashboard)
templates/agents/          agent prompts; coordinator.md talks to the person, factory.md directs a feature, developer.md is shared by every developer role
templates/commands/        /factory, /factory-status, /factory-resume, /factory-intake, /factory-diagnose
templates/partials/        context, handoff protocol, board protocol
templates/skills/          architecture-brief plus the factory-* skills adapted from Superpowers (MIT)
evals/                     opt-in behavior evals: pressure scenarios run through `opencode run`
plugin/                    opencode server plugin (Langfuse tracing), loaded via the package's "." export
test/                      node:test suites (CLI, rendering, dashboard, Chromium e2e)
plugin/tests/              vitest suites for the plugin
.github/workflows/ci.yml   lint, type check, CLI and plugin tests on every push
```

## Templates

Agent and skill templates use a tiny syntax: `{{var}}`, `{{a.b}}`, `{{> partial}}`, `{{#if flag}}…{{/if}}` and `{{^if flag}}…{{/if}}`. Conditional blocks may nest; the innermost resolves first. Role prompts can test `practice.tdd`, `practice.debugging`, `practice.verification`, `practice.review`, `builds` and `evidence.tdd` or `evidence.rootCause`. Unknown variables fail the render, so a typo can't ship. Frontmatter permissions are generated from the config, not written in templates. Keep templates free of project-specific technology; that belongs in a project's `AGENTS.md` or role overlays.

## Bundled skills

Each `templates/skills/factory-*/SKILL.md` renders to `.opencode/skills/` with a `NOTICE.md` from `templates/skills/SUPERPOWERS-NOTICE.md`. Keep the description starting with "Use when", keep each skill under 12 kB, and keep Superpowers' own workflow out: no commits, worktrees, plan files or subagent dispatch. [`test/practices.test.mjs`](../test/practices.test.mjs) enforces these rules. When you change a practice, run the matching [eval scenarios](../evals/README.md) against the baseline before and after the change.

## Checks

```bash
npm test             # node:test (CLI, server, state, browser) + vitest (plugin)
npm run test:cli     # only the node:test suites
npm run test:plugin  # only the vitest suites
npm run lint
npm run coverage
npm run typecheck
npm run format       # rewrite files with Prettier
npm run eval -- --dry-run   # plan the opt-in behavior evals without calling a model
```

CI runs lint, the type check and both test suites on every push. A newer push to the same branch cancels the older run.

The browser test drives headless Chromium. It uses Playwright's cached Chromium shell on macOS. On Linux, set `CHROME_BIN` to a Chrome or Chromium binary.

A test limits each rendered agent prompt to 28,672 bytes with the default configuration, with and without deployment and `autoApprove`. The director is close to that limit, so new director text needs cuts elsewhere.

## Releasing

1. Update `version` in `package.json` and `CHANGELOG.md`.
2. `npm run lint && npm run typecheck && npm test`.
3. Tag `vX.Y.Z` and push. No release is tagged yet, so `npm install -g github:sudhamanc/factory` installs the latest `main`. After a tag exists, projects upgrade with `npm install -g github:sudhamanc/factory#vX.Y.Z` and `software-factory sync`.
