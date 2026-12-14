# Development

## Layout

```text
bin/software-factory.mjs   CLI entry (init, sync, doctor, dashboard, board, log, gate, telemetry)
src/config.mjs             config defaults, loading, validation, project discovery
src/render.mjs             template engine and permission rendering
src/cli/                   setup (init/sync/doctor), board, log, gate
src/dashboard/             local HTTP server and browser app (no build step)
src/telemetry/             Langfuse credential resolution (plugin + dashboard)
templates/agents/          agent prompts; developer.md is shared by every developer role
templates/commands/        /factory, /factory-status, /factory-resume
templates/partials/        context, handoff protocol, board protocol
plugin/                    opencode server plugin (Langfuse tracing), loaded via the package's "." export
test/                      node:test suites (CLI, rendering, dashboard, Chromium e2e)
plugin/tests/              vitest suites for the plugin
```

## Templates

Agent templates use a tiny syntax: `{{var}}`, `{{a.b}}`, `{{> partial}}`, `{{#if flag}}…{{/if}}` and `{{^if flag}}…{{/if}}` (no nesting). Unknown variables fail the render, so a typo can't ship. Frontmatter permissions are generated from the config, not written in templates. Keep templates free of project-specific technology; that belongs in a project's `AGENTS.md` or role overlays.

## Checks

```bash
npm test             # node:test (CLI, server, state, browser) + vitest (plugin)
npm run coverage
npm run typecheck
```

The browser test drives headless Chromium. It uses Playwright's cached Chromium shell on macOS or `CHROME_BIN`.

## Releasing

1. Update `version` in `package.json` and `CHANGELOG.md`.
2. `npm test && npm run typecheck`.
3. Tag `vX.Y.Z` and push. Projects upgrade with `npm install -g github:<owner>/software-factory#vX.Y.Z` and `software-factory sync`.
