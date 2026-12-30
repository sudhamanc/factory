# Proposal: one place to talk to, and features that keep running

**Status:** accepted and built, 2026-12-29. The user guides are [How it works](../how-it-works.md) and [Configuration](../configuration.md). This page records why.

## Problem

The `factory` agent did two jobs. In the main checkout it talked to you, scoped work and kept the roadmap. In a feature checkout it directed one feature without you. Its instructions served the second job: speak only when required, read little, delegate everything. So questions, bug reports and priorities went elsewhere.

Unattended features also stopped for reasons that needed no person. In one project, on 2026-12-29:

| What happened | Cost | Cause |
|---|---|---|
| Two agents ran `cd <folder> && … && cd ../..` | Over an hour | OpenCode resolves `../..` from the project root, reads it as leaving the project, and asks. Nobody was there to answer |
| A director waited for agents that never reported | The same hour | A director wakes only when an agent reports |
| A feature merged | Until someone looked | Nothing released it or started the next one |
| New sessions used the wrong model | Set by hand each time | `launch` did not choose a model |

`supervise` could see the first two, but only printed them in a terminal.

## Decision

Split the work by the kind of thinking it needs.

| Part | Kind | Job |
|---|---|---|
| **`coordinator`** (new agent) | Judgment, with you present | Answers questions, investigates problems, turns requests into roadmap rows, starts features |
| **`supervise`** (code) | Fixed rules, always on | Finds stalls, resumes directors, alerts you, and can release and start features |
| **`factory`** (existing agent) | Runs one feature unattended | Requirements to merge, as before |

An agent as supervisor was rejected. It would cost tokens every 30 seconds and could stall like the agents it watches.

One agent for both conversations was rejected too. "Talk freely and read widely" contradicts "stay silent and lean", and the two jobs suit different models.

### The coordinator

- Runs in the main checkout, on whatever model you choose for that conversation.
- Takes over intake, scope, the architecture brief, diagnosis, status, and releasing merged features from `factory`.
- Sorts each request first: a question, a bug against a spec, work already planned, or something new.
- Edits roadmaps only. It cannot write product code or specs, merge, accept a spec, confirm intake, direct a feature or deploy.
- Starting features, changing the model and parking a change each show you a prompt.

### One factory model

- `model` in `.factory/config.json` holds one model for every feature. Agent files still name none.
- The coordinator asks for it once, before it starts the first feature, and never again.
- `model set` asks the model for a short reply before it saves. An expired key fails there instead of stalling a feature.
- A change applies to **new features** by default, to **running** ones with `--running`, or to **one** with `--feature <id>`.
- If the model is missing when a feature starts, the start fails and says so. Nothing falls back to another model.
- Each log entry names the model that was assigned, so quality and cost can be compared.

### The supervisor

- **Outside folders are refused, not asked**, when `autoApprove` is on. This follows the existing rule for deletions. OpenCode's own output folders stay open, and `externalDirectories` adds more. Agents are told to run commands from the checkout root.
- **Alerts** reach the desktop as well as the terminal.
- **`quiet`** is a new state: agents are running but nothing has changed for 20 minutes.
- **`--background`** runs it without a terminal, so the coordinator can start it.
- **`--continue <roadmap>`** releases each merged feature and starts the next. It is off by default. It fast-forwards the coordinator's branch, marks the row `done`, commits and pushes that one file, releases the reservation and launches within `parallel.features`. It stops and tells you if the checkout has other changes or unpushed commits.

## Limits

- The refusal covers the folder changes OpenCode detects. It is not a sandbox: a command can still name an outside path.
- `model set --running` changes a director's next model call. Agents already working finish on the old model.
- A role with its own `model` keeps it.
- Without Git there are no feature sessions. Scope with the coordinator, then switch to `factory` in the same checkout.

## Not included

- **Checking the live app after a release as a user would.** It changes the deploy stage and needs its own design.
- **A different model for reviewers by default.** `roles.<id>.model` already allows it.

## How we will know it worked

On the next real feature, compare with the last one: stalls that needed a person, times you had to step in, and test and review rounds.
