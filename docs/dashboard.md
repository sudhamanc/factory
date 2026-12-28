# Dashboard

```bash
software-factory dashboard            # http://localhost:4711
software-factory dashboard --port 4791
```

Run it from anywhere inside a factory project. The server binds to `127.0.0.1` only, issues an eight-hour page session, rejects cross-origin writes and acts as `human` on the board. Don't proxy it.

## Views

| View | Shows | Source |
|---|---|---|
| Overview | requests, blockers, parallel runners, active changes and roadmap progress | gate ledger, logs, board, roadmaps |
| Kanban | every change by stage, readiness and assigned runners; [parked](how-it-works.md#parking-old-changes) changes are marked Parked | gate ledger, factory logs, Git and board activity |
| History | searchable records across active and archived changes | stage reports, thread summaries, runner checkpoints and operator requests |
| Project plan | roadmaps, timeline, critical path, what-if forecast | `docs/roadmap/*.md` `Depends on` column |
| Threads | conversations and reviews, reply and lifecycle actions | the board |
| Agents | live and historical sessions per role, tokens, run controls | opencode service, gate ledger, Langfuse |
| Insights | stage performance, tokens and cost estimates, trace waterfalls, review lessons | logs, opencode, Langfuse, local lesson records |

**Overview** lists each open runner, including simultaneous agents on one change. Only fresh runners reporting `running` count as active. A change without a fresh runner shows its last report. Use **Agents** for OpenCode sessions outside the gate.

**History** orders records newest first, 50 per page. Search by change ID, stage, agent or status and filter by record type or change. Each thread and runner contributes its latest snapshot. Open the row to inspect replies or controls. Individual stage reports and operator requests remain separate records.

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

The Agents view and the Tokens & cost section of Insights read your local opencode service (`opencode api …`) for sessions that belong to this repository: role, model, state, timestamps and input/output/reasoning/cache token counters. Prompts and titles are never read into the dashboard. Counters are session lifetime totals; they aren't invoices. A reported cost of `$0` usually means the provider has no price configured. Enter per-model rates (USD per million tokens) to see labeled estimates; rates stay in your browser.

## Operator controls

Pause, Resume and Retry work only on runs registered by a factory session that follows the gate protocol (all sessions started after `init`), and only while the run was heard from in the last minute. [`gate watch` and `supervise`](how-it-works.md#run-controls-gates) keep that heartbeat fresh. A requested action is acknowledged at the runner's next checkpoint. If an action looks stuck, check the run in `/factory-status` before intervening; don't delete the ledger.

## Troubleshooting

| Symptom | Check |
|---|---|
| A change shows in the wrong column | `software-factory log check` |
| Pause, Resume and Retry are missing | Run `software-factory supervise`, or have the director run `gate watch` for the run |
| Agents shows "OpenCode service unavailable" | `opencode service status` |
| Insights shows "Langfuse unavailable" | `software-factory telemetry check` |
| "Session expired" | reload the page |
