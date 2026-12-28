# Telemetry (Langfuse)

Tracing is optional. Without it the dashboard still shows sessions and token counters from opencode.

## What gets traced

One trace per change and stage (`factory-stage:<change>:<stage>`, deterministic trace id), tagged `source=factory`, `project=<slug>`, `change=`, `stage=` and `environment=`. Each dispatched agent is an `agent` observation named by its role (`#2`, `#3` for repeats), with its tool calls and model calls nested under it. Inputs and outputs are truncated (8000 characters, `SOFTWARE_FACTORY_TRACING_MAX_OBSERVATION_CHARS`) and masked for keys, AWS access keys, bearer tokens and other tokens, connection strings, private keys, emails and phone numbers before export. Tracing is fail-open: an outage never blocks or slows the factory.

## Enable it

1. Install the plugin into opencode once. It stays inert in projects that don't enable telemetry.

   ```bash
   opencode plugin add github:sudhamanc/factory
   # or, from a local clone, add the directory to ~/.config/opencode/opencode.jsonc:
   #   "plugins": ["/path/to/factory"]
   ```

2. Turn it on in the project's `.factory/config.json`:

   ```json
   "telemetry": {
     "langfuse": {
       "enabled": true,
       "baseUrl": "https://us.cloud.langfuse.com",
       "environment": "dev",
       "credentials": { "source": "env" }
     }
   }
   ```

3. Provide credentials:
   - `"source": "env"`: set `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` for the opencode service (`opencode service set env …`, then `opencode service restart`) and for the shell that runs the dashboard.
   - `"source": "aws-secrets-manager"`: store `{"publicKey","secretKey","baseUrl"}` as a secret and set `secretId`, `region` and optionally `profile`. Requires the optional `@aws-sdk/client-secrets-manager` dependency.

   The credentials' base URL must be on the same host as `telemetry.langfuse.baseUrl`.

4. Verify: `software-factory telemetry check`, then restart opencode so the plugin loads.

Set `SOFTWARE_FACTORY_TRACING_DISABLED=1` to switch tracing off for one machine.

## Several projects, one Langfuse project

Traces carry `project=<slug>` (from `telemetry.langfuse.project` or the project name), and the dashboard filters on it, so projects can share a Langfuse project.
