# Changelog

## 0.1.0

Initial standalone release, extracted from the Galaxy 2.0 factory and made project-agnostic.

- `software-factory` CLI: `init`, `sync`, `doctor`, `dashboard`, `board`, `log`, `gate`, `telemetry check`.
- Agent and command templates rendered from `.factory/config.json`, with configurable developer roles, write scopes, checks, skills, stages, approvals and per-role overlays.
- One shared developer template replaces the per-language developer prompts.
- Dashboard: Overview, Kanban, Project plan, Threads, Agents and Insights, with project-agnostic roadmap dependency parsing.
- Langfuse tracing plugin, inert outside enabled projects, with environment or AWS Secrets Manager credentials and per-project trace tags.
