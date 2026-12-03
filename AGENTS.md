# Repository guidance

Read `codex.md` before implementing, reviewing, or changing project
behavior. It contains the repository's engineering and workflow rules.

## Agent skills

### Issue tracker

Track epics and stories in GitHub Issues for `hesam1993/Tender`.
Before starting any issue, assign it to `hesam1993` and update its GitHub
status to In progress. At the end, update its actual status and check each
acceptance criterion that has been verified as satisfied.
Create dedicated branches only for features and bugs, linked in the
GitHub issue’s Development section; epics have no branches. Verify the
branch link when resuming feature or bug work. When ready, open a linked
pull request targeting `develop`. Rebase feature/bug topic branches onto
latest `origin/develop` before pushing and rerun affected checks. Squash
feature/bug PRs; use merge commits for releases and main/develop synchronization.
Preserve synchronization merge ancestry and never rewrite shared branches.
Every PR must include assignee, Tender Project, linked issue and development
branch, scope, validation evidence, and risks. Verify metadata before reporting
it ready. Read `docs/agents/issue-tracker.md` when creating or resuming tracked
work or opening/updating a PR.

### Triage labels

Use the five default triage labels.
See `docs/agents/triage-labels.md`.

### Domain docs

Use single-context domain documentation: root `GLOSSARY.md` and
`docs/adr/`. See `docs/agents/domain.md`.
