# Issue tracker: GitHub

Issues and specs for this repo (`MaGiaVy/Fawn-Fashion`) live as GitHub issues. Use the `gh` CLI for all operations.

## Conventions

- **Create an issue**: `gh issue create --title "..." --body "..."`.
- **Read an issue**: `gh issue view <number> --json number,title,body,labels,comments`.
- **List issues**: `gh issue list --state open --json number,title,body,labels,comments --jq '[.[] | {number, title, body, labels: [.labels[].name], comments: [.comments[].body]}]'` with appropriate `--label` and `--state` filters.
- **Make an issue a sub-issue of a parent**: `gh issue create --parent <parent> ...`, or `gh issue edit <parent> --add-sub-issue <child>` afterwards (`gh` 2.94+). Without sub-issues, put `Part of #<parent>` at the top of the child body.
- **Blocking**: GitHub's **native issue dependencies**, via `gh issue create --blocked-by <n>,<n> ...` or `gh issue edit <child> --add-blocked-by <blocker>` (`gh` 2.94+). Fallback: `Blocked by: #<n>, #<n>` at the top of the child body. A ticket is unblocked when every blocker is closed.
- **Count open blockers**: `gh api repos/MaGiaVy/Fawn-Fashion/issues/<n> --jq .issue_dependencies_summary.blocked_by`.
- **Comment on an issue**: `gh issue comment <number> --body "..."`
- **Apply / remove labels**: `gh issue edit <number> --add-label "..."` / `--remove-label "..."`
- **Close**: post the explanation with `gh issue comment <number> --body "..."`, then `gh issue close <number>`.
- **Issue Artifacts (`gh` 2.108+)**:
  - List artifacts on an issue: `gh issue artifact list <number>`
  - View an artifact: `gh issue artifact view <number> <artifact-id>`
  - Attach a Markdown plan, interactive HTML prototype, or named URL: `gh issue artifact create <number> <file-or-url> --name "<title>"` (avoid parentheses in `--name`).
  - Always check `gh issue artifact list <number>` when starting work on an issue so attached specs, Stitch links, or HTML mockups are not missed.

Before the first `gh issue create` of a session, confirm target repo with `gh repo view --json nameWithOwner` (must be `MaGiaVy/Fawn-Fashion`).

## Pull requests as a triage surface

**PRs as a request surface: no.**

## When a skill says "publish to the issue tracker"

Create a GitHub issue.

## When a skill says "fetch the relevant ticket"

Read it as in **Read an issue** above.
