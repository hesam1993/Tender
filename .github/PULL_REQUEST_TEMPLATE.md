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

## Release acceptance

<!-- For develop → main, attach evidence required by .github/dependency-policy.md.
     Otherwise state N/A. A missing staging/monitoring environment is a blocker. -->

- Candidate SHA, staging environment and critical automated-flow results:
- Deployment/migration order, recovery owner and previous deployable version:
- Monitoring window, abort thresholds and rollback procedure:

## Merge Danger

**Door:** <!-- two-way / one-way, explain rollback limits -->

**Blast Radius:** <!-- affected behavior/services -->

<!-- Topic → develop: Squash and merge. Release/synchronization: Create a merge commit.
     Record migrations, operational risks and unresolved blockers. -->
