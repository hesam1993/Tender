## Summary

<!-- State the problem, resulting behavior and final scope. -->

## Development

Closes #<!-- owning issue -->

- Head → base:
- Assignee / reviewers / Tender Project:
- Native Development branch/issue link:

## Evidence

<!-- Link current-head test runs and explain relevant behavior/failure coverage. -->

- Before:
- After:
- Pending checks, review requirements or acceptance blockers:

## Dependency review

<!-- For updates, follow .github/dependency-policy.md. Otherwise state N/A. -->

- Upstream release notes, breaking/default/peer/engine changes and transitive diff:
- Affected flows and integration evidence:
- Migrations and previous-version/queued-job compatibility (or verified none):

## Source promotion to main

<!-- For develop → main: current candidate CI/security evidence, ancestry/up-to-date status,
     required approving review and merge-commit authorization. Otherwise state N/A.
     A source-only main merge does not require hosted staging or authorize deployment. -->

- Candidate SHA, included work and current CI/security evidence:
- Required review, history synchronization and merge authorization:
- Known production-deployment blockers / linked follow-up work:

## Production deployment acceptance

<!-- Complete before production deployment using .github/dependency-policy.md.
     For source-only PRs, state "Not deploying; production acceptance remains pending".
     Missing staging, monitoring or recovery evidence blocks deployment. -->

- Staging environment, candidate SHA and critical automated-flow results:
- Deployment/migration order, recovery owner and previous deployable version:
- Monitoring window, abort thresholds and rollback procedure:

## Merge Danger

**Door:** <!-- two-way / one-way, explain rollback limits -->

**Blast Radius:** <!-- affected behavior/services -->

<!-- Topic → develop: Squash and merge. Release/synchronization: Create a merge commit.
     Record migrations, operational risks and unresolved blockers. -->
