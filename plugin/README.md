# software-factory tracing plugin

opencode server plugin that sends factory runs to [Langfuse](https://langfuse.com). It is the package's `.` export, so installing the package as an opencode plugin loads it:

```bash
opencode plugin add github:<owner>/software-factory     # or "plugins": ["/path/to/factory"] in opencode.jsonc
```

The plugin is **inert** unless the session's project has `.factory/config.json` with `telemetry.langfuse.enabled: true`. Setup, credentials and what is traced are described in [docs/telemetry.md](../docs/telemetry.md).

| File | Role |
|---|---|
| `index.ts` | Entry: project gating, credential resolution, SDK setup, hook and event wiring, fail-open guards |
| `runs.ts` | Stage segments, agent/tool/generation observations, truncation |
| `handoff.ts` | `FACTORY HANDOFF` parser (change, stage, role) with identifier validation |
| `masking.ts` | Fail-closed secret and PII masking applied at export |
| `log.ts` | Value-free `[software-factory]` log lines |

Credential resolution is shared with the dashboard in `src/telemetry/credentials.mjs`.

## Guarantees

- **Fail-open:** missing dependencies, bad credentials, SDK init errors or a throwing hook never break opencode or the factory; tracing disables itself with one warning.
- **Fail-closed masking:** a masking error replaces the value with `<fully masked due to failed mask function>`; it is never exported unmasked.
- **Strip-only TypeScript:** opencode loads `.ts` with type stripping only, so no enums, namespaces, decorators or parameter properties. `tests/load-smoke.test.ts` enforces this.

## Switches

| Setting | Effect |
|---|---|
| `SOFTWARE_FACTORY_TRACING_DISABLED=1` | Off on this machine |
| plugin option `{ "enabled": false }` | Off for one opencode config |
| `SOFTWARE_FACTORY_TRACING_ENV` | Overrides `telemetry.langfuse.environment` |
| `SOFTWARE_FACTORY_TRACING_MAX_OBSERVATION_CHARS` | Input/output cap (default 8000) |

## Tests

```bash
npm run test:plugin
npx tsc -p plugin --noEmit
```
