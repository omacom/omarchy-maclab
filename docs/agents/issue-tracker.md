# Issue Tracker: GitHub

Issues for this repository live in GitHub Issues on `omacom/omarchy-maclab`, the only tracker. Use the `gh` CLI for issue operations.

## Conventions

- **Create an issue**: `gh issue create --title "..." --body "..."` (use a heredoc for multi-line bodies).
- **Read an issue**: `gh issue view <number> --comments` (add `--json` / `--jq` when fetching labels).
- **List open issues**: `gh issue list --state open --json number,title,body,labels,comments`.
- **Comment / label / close**: `gh issue comment <number> --body "..."`, `gh issue edit <number> --add-label "..."` / `--remove-label "..."`, `gh issue close <number> --comment "..."`.

GitHub shares one number space across issues and PRs, so resolve an ambiguous `#N` with `gh pr view N` and fall back to `gh issue view N`.

## Pull requests as a triage surface

**PRs as a request surface: no.** Treat feature requests and defect reports as issues, not PRs.

## Tracking multi-step work (maps & child issues)

When coordinating multi-issue work with a tracking issue:

- Label the parent tracking issue `wayfinder:map` and child issues with `wayfinder:<type>` (`research`, `prototype`, `grilling`, `task`).
- Link child issues via GitHub sub-issues when enabled, or list them in the parent body and start the child body with `Part of #<map>`.
- Express blocking edges with GitHub native issue dependencies (`gh api --method POST repos/omacom/omarchy-maclab/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-db-id>`, using the numeric database `.id` from `gh api repos/omacom/omarchy-maclab/issues/<n> --jq .id`), falling back to a `Blocked by: #<n>` line if unavailable.
- Claim an unblocked issue by assigning it (`gh issue edit <n> --add-assignee @me`) before editing code.
