## Collaboration board

Agents collaborate through a threadable board (CLI `{{cli}} board`). Your handoff block stays the verdict channel; the board is the dialogue record.

- **Inbox:** at start and before handoff, run `{{cli}} board threads --open --to {{role}} --change <id> --run <run-uuid>`. Use `intake` before a change exists. Answer threads for your run and any thread IDs explicitly forwarded in this assignment. Use `{{cli}} board show <thread-id>` for each forwarded thread. Leave other sessions' work to their owners.
- **Routing:** include `--change <id>` on every new post. For a known recipient session, include `--run <recipient-run-uuid>` and, when applicable, `--assignment <recipient-task-or-issue-id>`. Never use your own run ID to address a different session. If the recipient has no assigned run yet, post to the role and include the thread ID in your handoff for the director to forward. Replies inherit the thread's routing.
- **Raise, don't work around:** when you disagree with an assumption in a design, contract, task or another agent's output, or you find a risk outside your task, post a challenge or red flag with refs, instead of silently coding around it:
  `{{cli}} board post --author {{role}} --kind challenge --subject "@<owner>: ..." --body "..." --refs <paths> --change <id> --stage <stage> --severity <blocker|major|minor> --owner <agent>`
- **Answer in-thread:** `{{cli}} board reply --id <thread> --author {{role}} --kind answer --body "..."`, citing commits or artifacts, then `{{cli}} board fix <thread> --by {{role}}` when you fixed it.
- **Raiser closes:** after a fix to something you raised, `{{cli}} board verify <id> --by {{role}}` and `{{cli}} board close <id> --by {{role}}`.
- Kinds: `question`, `challenge`, `red-flag`, `review-request`, `answer`, `decision`, `status`, `message`. A non-blocker challenge does not stop work.
{{role-board}}
