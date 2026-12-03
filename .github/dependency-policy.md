# Dependency updates and release acceptance

Use this policy when proposing, reviewing, merging or releasing a dependency update. Dependabot proposes changes; a passing pipeline establishes only the behavior its tests cover. A patch or minor version is not a compatibility guarantee.

## Proposals and grouping

The schedule, group membership and concurrency limits live in [dependabot.yml](dependabot.yml). Routine version checks run nightly, including weekends, in Europe/Rome. Related lint/format tools, browser-testing tools, UI utilities and CI actions have bounded patch/minor groups. Unmatched packages and major updates remain individual PRs. Authentication, PostgreSQL/ORM, queues, mail, validation, storage and application frameworks remain outside the groups at every version level. Keep related framework or peer packages compatible when reviewing an individual proposal; combine a proven coupled upgrade deliberately rather than accepting peer warnings.

The explicit three-day cooldown is for routine version updates. Keep security alerts and security updates enabled and triage them promptly by severity and exposure. Because version PRs target develop, GitHub's separate security-update flow targets the default branch main; a main security fix also needs synchronization into develop. A security fix still needs relevant tests and review. Preserve the TypeScript compiler hold until the Nest CLI compatibility decision is verified and recorded.

New grouping does not consolidate existing PRs. After the configuration reaches main, inspect Dependency graph → Dependabot for the next job's schedule, group membership and failures. Verify actual proposals before marking rollout complete; publish through the normal reviewed develop → main release.

## Review before merging into develop

1. Assign an owner and link the work issue, existing branch and PR in GitHub Development and Tender Project. Retain the bot's upstream notes. For a Dependabot PR, append the evidence below to its body or a review comment; GitHub's human PR template does not replace the bot's own description.
2. Read the upstream release notes across the entire version range. Record changed APIs, defaults, engines, peer dependencies, deprecations, migrations and lockfile/transitive changes. Inspect the final diff for unrelated files and preserve pinned versions and action SHAs.
3. For auth, database, queue or framework updates, record the affected critical flows and demonstrate integration coverage. For schema or queued-job changes, rehearse upgrade with existing data/jobs, old/new version compatibility and application rollback on an isolated database. Record any unmet compatibility requirement as a blocker.
4. Rebase the short-lived branch onto latest develop, then wait for the **current head's** required checks and actual CodeQL uploads. For bot-owned branches, request `@dependabot rebase` or use Update with rebase. If the branch contains manual fixes, preserve them and inspect the resulting diff; `@dependabot recreate` may discard edits. Resolve conflicts and repeat affected validation. A green check from a prior head is insufficient.
5. A maintainer records review evidence and explicitly authorizes acceptance. Squash-merge the topic PR into develop, verify the integrated version/diff, then check the issue's verified acceptance criteria and mark the issue and Project Done. Each merge advances develop; update and revalidate the next PR. Dependency merging is manual; repository auto-merge stays disabled. Resume an agent merge coordinator only on an explicit request.

Required checks on develop and main:

| Check                           | Expected publisher       |
| ------------------------------- | ------------------------ |
| Static checks and build         | GitHub Actions           |
| Backend tests                   | GitHub Actions           |
| Browser tests                   | GitHub Actions           |
| Analyze (actions)               | GitHub Actions           |
| Analyze (javascript-typescript) | GitHub Actions           |
| CodeQL                          | GitHub Advanced Security |

Keep strict/up-to-date checks and administrator enforcement. Preserve existing review/ruleset requirements, especially main's approving review. Workflow YAML alone does not configure branch protection. Both CodeQL languages must upload successful analyses at the current PR merge SHA; a neutral/missing-configuration gate or skipped rollout job is not coverage evidence. Existing unrelated findings require triage, not dismissal to clear a merge gate.

## Source promotion: develop → main

Publishing code/configuration to main requires the final candidate's current application/security checks, shared ancestry/up-to-date constraints, required approving review, complete issue/PR metadata and explicit merge authorization. Record the included versions and issues, compatibility/migration review and known deployment blockers. Use Create a merge commit and preserve shared history; synchronize main-only changes into develop through a history-preserving PR as needed.

Hosted staging is not a prerequisite for this source-only promotion. A main merge publishes code/configuration and may activate repository automation such as Dependabot; it does not authorize or perform an application deployment. Keep any production-deployment acceptance work explicit and open. If a future workflow deploys automatically from main, it must enforce the production gate below before deployment proceeds.

## Production deployment acceptance

Before deploying the candidate to production, attach and obtain explicit acceptance of:

- **Staging evidence:** target/environment, candidate SHA, configuration differences, test-run links and results for signup/email verification, sign-in/sign-out, password reset/change, session expiry/revocation, mail delivery/retries and scheduled session cleanup. Run the relevant committed automated tests with synthetic accounts/data. Include the Persian RTL/mobile flows for frontend updates. A flow that cannot be exercised remains an explicit production-deployment blocker.
- **Migration and compatibility:** schema and job-contract changes (or an explicit none), rehearsed previous-version/queued-job compatibility, expansion/deployment order, expected locks/runtime, backup/restore evidence where relevant, and success/abort criteria.
- **Rollout and recovery:** owner, previous deployable artifact/version, rollback commands or corrective-forward procedure, and whether the previous app can use the migrated schema and queued jobs. A database restore requires a separate data-recovery decision; an app rollback does not reverse a migration.
- **Monitoring:** before production deployment, choose an observation window and explicit abort thresholds for API errors/latency, auth failures, mail/outbox retries, failed/old queued jobs and cleanup completion. Record the comparison with the prior deployment and who owns rollback. CodeQL and CI do not measure production health.

After the production evidence is accepted, the deployment owner follows the recorded rollout, verifies success/abort criteria and records post-deployment observations. Neither a green pipeline nor a main merge substitutes for this acceptance. Source promotion and production deployment have separate authorizations.

## Current infrastructure boundary

This repository has local services and GitHub-hosted CI; it has no configured staging deployment or production monitoring workflow. CI starts test fixtures and is not proof of staging or production acceptance. Source-only promotion to main may proceed when its CI/review/ancestry requirements are met. Production deployment remains blocked until staging, monitoring, recovery ownership and the environment-specific evidence above are supplied and accepted. This policy adds no deployment credentials, creates no hosting resources and claims no completed staging run.

## References

- [Dependabot configuration and grouping](https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference)
- [Dependabot security updates](https://docs.github.com/en/code-security/concepts/supply-chain-security/dependabot-security-updates)
- [Required status checks](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches)
