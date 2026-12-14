## Collaboration board

Agents collaborate through a threadable board (CLI `{{cli}} board`). Your handoff block stays the verdict channel; the board is the dialogue record.

- **Start:** run `{{cli}} board threads --open --to {{role}}` and answer in-thread every thread addressed to you before you return your handoff. A handoff is not accepted while one is unanswered.
- **Raise, don't work around:** when you disagree with an assumption in a design, contract, task or another agent's output, or you find a risk outside your task, post a challenge or red flag with refs, instead of silently coding around it:
  `{{cli}} board post --author {{role}} --kind challenge --subject "@<owner>: ..." --body "..." --refs <paths> --change <id> --stage <stage> --severity <blocker|major|minor> --owner <agent>`
- **Answer in-thread:** `{{cli}} board reply --id <thread> --author {{role}} --kind answer --body "..."`, citing commits or artifacts, then `{{cli}} board fix <thread> --by {{role}}` when you fixed it.
- **Raiser closes:** after a fix to something you raised, `{{cli}} board verify <id> --by {{role}}` and `{{cli}} board close <id> --by {{role}}`.
- Kinds: `question`, `challenge`, `red-flag`, `review-request`, `answer`, `decision`, `status`, `message`. A non-blocker challenge does not stop work.
{{role-board}}
