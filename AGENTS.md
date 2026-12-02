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
pull request targeting `develop`. Before every push, fetch and rebase the
branch onto the latest `origin/develop`; resolve conflicts and rerun affected
checks before publishing.
Read `docs/agents/issue-tracker.md` when creating or resuming tracked work.

### Triage labels

Use the five default triage labels.
See `docs/agents/triage-labels.md`.

### Domain docs

Use single-context domain documentation: root `GLOSSARY.md` and
`docs/adr/`. See `docs/agents/domain.md`.
