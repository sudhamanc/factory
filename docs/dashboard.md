# Dashboard

```bash
software-factory dashboard            # http://localhost:4711
software-factory dashboard --port 4791
```

Run it from anywhere inside a factory project. The server binds to `127.0.0.1` only, issues an eight-hour page session, rejects cross-origin writes and acts as `human` on the board. Don't proxy it.

## Views

| View | Shows | Source |
|---|---|---|
| Home | what runs now, what needs you, work under way, cost and roadmap progress | gate ledger, logs, board, opencode, roadmaps |
| Features | every change by stage, readiness and assigned agents; [parked](how-it-works.md#parking-old-changes) changes are marked Parked | gate ledger, factory logs, Git and board activity |
| Agents | live and historical sessions per role, tokens, estimated cost, run controls | opencode service, gate ledger, Langfuse |
| Threads | a channel per feature, its steps, and the discussions; reply and lifecycle actions | the board |
| Costs | estimates at OpenRouter prices by agent, feature and model; cost OpenCode and Langfuse report | opencode service, OpenRouter price list, Langfuse |
| Plan | roadmaps, timeline, critical path, what-if forecast | `docs/roadmap/*.md` `Depends on` column |
| History | searchable records across active and archived changes | stage reports, thread summaries, runner checkpoints and operator requests |
| Insights | stage performance, the Costs view, trace waterfalls, review lessons | logs, opencode, Langfuse, local lesson records |

**Home** answers three questions in order: which agents are working, what needs you, and how far each started feature is. A failed run that offers Retry and every paused run appear under **Needs you** with their buttons.

**Threads** lists one channel per feature on the left. Below each channel are the steps its threads were posted for (`plan`, `build`, `test` and so on), or `general` when a thread names no step. Threads without a feature are in `# project`. The discussion shows who wrote each message, for whom, when, and for which step, task or files. Open a thread to reply or change its status.

**History** orders records newest first, 50 per page. Search by change ID, stage, agent or status and filter by record type or change. Each thread and runner contributes its latest snapshot. Open the row to inspect replies or controls. Individual stage reports and operator requests remain separate records.

## Current or stale

Every feature, agent, run, session and thread shows its last recorded activity. Stale items fold away below the current ones.

| Label | Rule |
|---|---|
| Working now | The run reported in within the last minute, or OpenCode shows its session running. A long task stays here. |
| Waiting for you | Paused, `BLOCKED`, offering Retry, waiting for integration, or an open thread you can act on. Never counted as stale. |
| Active | Quiet, but within the limits below. |
| Stale | Nothing running, and no contact for over 15 minutes (runs) or no activity for over 24 hours (features, threads and sessions). |
| Unknown | No time was recorded, or a running session may belong to a silent run but names no feature. |

A feature's last activity is the newest of its stage reports, director status, runs, sessions, threads, reservation and the last commit in its own checkout. Parked and unstarted features are listed separately. While OpenCode is unavailable, a run that stopped reporting can look stale although its session still works.

## Review lessons

Open **Insights → Lessons** in the coordinator dashboard. Filter by role or status and follow the thread link to inspect the original review. Each record shows the cue, proposed action and evidence path. The count shows how many records match the filters.

Use **Refresh lessons** to recheck the source threads. A changed, missing or reopened thread marks its lesson as retracted. The dashboard reads the current state on demand. Run `software-factory lessons list` to persist detected retractions. Shadow lessons never change live prompts or approvals.

## Roadmap format

The Project plan parses roadmap tables written by the product analyst:

```markdown
| # | Change id | Title | Capabilities | Depends on | Demo value | Status | Writes |
|---|-----------|-------|--------------|------------|------------|--------|--------|
| 1 | add-foundations | Foundation | core | - | Start | planned | src/core |
| 2 | add-orders-api | Orders | orders | 1 | Create | planned | src/orders |
| 3 | add-portal | Portal | portal | 2, payments 4 | View | planned | web |
```

The optional `Writes` column lists comma-separated relative files or directory prefixes. A missing scope is shown as reserving the whole project, and `dispatch --claim` refuses the roadmap until you fix the row. Write `exclusive` for a feature that must run alone. The dashboard previews the configured queue (four features by default) across roadmaps. The director selects one initiative per dispatch and can use a lower limit.

`Depends on` accepts `-`, row numbers (`3`, `8b`), ranges (`2-4`), change ids, `<roadmap> 3`, `<roadmap> (1, 2)`, or a roadmap name for all of its changes. Ambiguous or cyclic references are flagged and excluded from forecasts rather than guessed.

## Agents and token usage

The Home, Agents and Costs views read your local opencode service (`opencode api …`) for sessions that belong to this repository: role, model, state, timestamps and input/output/reasoning/cache token counters. Prompts and titles are never read into the dashboard. Counters are session lifetime totals; they aren't invoices. A reported cost of `$0` usually means the provider has no price configured.

### Estimated cost

Estimates multiply each session's tokens by the price OpenRouter lists for its model. Input, output, reasoning, cache read and cache write are priced separately.

- A model gets a price only when its name matches exactly one OpenRouter model. Otherwise it shows **No price** and is left out of the total, which then ends in `+`. The same applies when OpenRouter lists no price for a token type the session used.
- Under **Costs → By model → Use my own prices** you can enter other prices. They replace OpenRouter's for that model and stay in your browser.
- Estimates are not invoices. They leave out web searches, discounts, subscriptions and the higher prices some models charge for very long prompts.

The dashboard server downloads the public list from `https://openrouter.ai/api/v1/models` at most once a day, when a view that shows costs is open. The request carries no key and no project data. The last list is kept in `.factory/state/openrouter-prices.json`, so estimates also work offline.

## Operator controls

Pause, Resume and Retry work only on runs registered by a factory session that follows the gate protocol (all sessions started after `init`), and only while the run was heard from in the last minute. [`gate watch` and `supervise`](how-it-works.md#run-controls-gates) keep that heartbeat fresh. A requested action is acknowledged at the runner's next checkpoint. If an action looks stuck, check the run in `/factory-status` before intervening; don't delete the ledger.

## Troubleshooting

| Symptom | Check |
|---|---|
| A change shows in the wrong column | `software-factory log check` |
| Pause, Resume and Retry are missing | Run `software-factory supervise`, or have the director run `gate watch` for the run |
| Agents shows "OpenCode service unavailable" | `opencode service status` |
| Insights shows "Langfuse unavailable" | `software-factory telemetry check` |
| Costs shows "No price" for every model | allow this computer to reach `openrouter.ai`, or enter your own prices |
| "Session expired" | reload the page |
