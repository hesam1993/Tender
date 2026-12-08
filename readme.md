# Tender

Tender is a Persian, RTL-first application for tennis players to find nearby partners, match through mutual interest, chat, and arrange games. The frontend is designed for mobile use with bundled Vazirmatn typography.

The `develop` branch currently includes authentication through AUTH-09: account registration, email verification and resend, sign-in, session recovery, online/offline sign-out, password recovery requests, password reset, and authenticated password change. Player discovery, matching, chat, game scheduling, and PWA installation/push are planned. This repository is under development; production deployment is not configured.

## Workspace

| Directory            | Purpose                                                          |
| -------------------- | ---------------------------------------------------------------- |
| `apps/web`           | Next.js frontend with React, Tailwind CSS, and shadcn components |
| `apps/api`           | NestJS API, Better Auth integration, and session management      |
| `apps/worker`        | Durable authentication email delivery and session cleanup        |
| `packages/database`  | PostgreSQL/PostGIS schema and Drizzle migrations                 |
| `packages/contracts` | Shared validation and API contracts                              |
| `infra`              | Local development database configuration                         |

## Local setup

Install Node.js 24, pnpm 10.30.3, and Docker with Compose. Run these commands from the repository root:

```sh
pnpm install --frozen-lockfile
cp infra/.env.example infra/.env
cp packages/database/.env.example packages/database/.env
cp apps/api/.env.example apps/api/.env
cp apps/worker/.env.example apps/worker/.env
cp apps/web/.env.example apps/web/.env.local
```

Replace `CHANGE_ME` in `infra/.env` and all `DATABASE_URL` values with the same local database password. URL-encode special characters in connection-string passwords. Generate a local authentication secret:

```sh
openssl rand -base64 32
```

Set the result as `BETTER_AUTH_SECRET` in `apps/api/.env`. Keep actual environment files and credentials out of Git; only `.env.example` templates are committed.

For profile photos, use the same local `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, and `S3_BUCKET` in `infra/.env`, `apps/api/.env`, and `apps/worker/.env`. Replace the example secret when configuring the three files. The private development SeaweedFS service listens on loopback port 8333 and uses a persistent volume.

The default browser address is `http://127.0.0.1:3000`. Keep `PUBLIC_APP_ORIGIN` in the API environment aligned with the address you open. The browser uses the frontend's same-origin `/api/v1` proxy; `API_INTERNAL_URL` points to the API on port 3001.

After the one-time setup above, run the entire local application with one command:

```sh
pnpm dev:all
```

`dev:all` installs dependencies from the frozen lockfile, starts the development database and photo storage and waits up to 60 seconds for service readiness, applies committed migrations, then runs `pnpm dev` to build shared packages and launch the web app, API and worker. If installation, database readiness or migration fails, application startup stops with an error. Re-running the command reuses the database volume and migration ledger. It preserves your environment files; Docker must be running and the environment/secret setup above must already be complete.

Press Ctrl+C to stop the development processes. The database and photo storage retain their data. Use `pnpm infra:down` to stop the services.

Open `http://127.0.0.1:3000`. The API liveness endpoint is `http://127.0.0.1:3001/api/v1/health/live`. Rebuild shared packages after changing their source.

The worker example uses `NODE_ENV=development` and `AUTH_MAIL_TRANSPORT=console`, which prints authentication links in the worker terminal for local testing. Treat these links as credentials. Production requires SMTP configuration and must use `AUTH_MAIL_TRANSPORT=smtp`; console delivery is development-only.

The database listens on loopback port 5432 and uses a persistent Docker volume. `pnpm infra:down` stops it while retaining data. The PostGIS image runs with AMD64 emulation on Apple silicon.

To try the tennis venue catalog locally, apply the migrations, build the shared packages, and run `NODE_ENV=development pnpm --filter @tender/api seed:venues`. The command uses the API's local database settings and can be run again without duplicating entries. The migrations contain no mock venues.

## Common commands

```sh
pnpm dev:all                   # Install, wait for database, migrate, and start all apps
pnpm dev                       # Start apps after prerequisites are already ready
pnpm build                     # Build the workspace
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test:localization
pnpm test:auth                  # API and worker tests
pnpm --filter @tender/web test:unit
pnpm --filter @tender/web test:e2e
pnpm db:generate               # Generate SQL for schema changes; review before applying
pnpm db:migrate                # Apply committed migrations
```

Database-backed tests require `TEST_DATABASE_URL` pointing to a dedicated test database; without it those suites skip. The browser suite uses Chrome via Playwright and starts the frontend automatically. With `TEST_DATABASE_URL` set, it also starts its API fixture. Install Chrome before running it, and stop conflicting local servers when running integration tests. To include the photo integration tests, also set `TEST_S3_ENDPOINT` to a disposable SeaweedFS S3 endpoint with the bucket `tender-profile-photos` and the synthetic credentials used by the PR workflow.

If Turbopack cannot run in a restricted environment, build shared packages and use `pnpm --filter @tender/web build:webpack` for the frontend.

Generated application CSS and the font/license are committed. `pnpm theme:generate` additionally requires the separately retained local `designs/system/tokens.json`; it is not required for normal builds.

## Pull-request validation

`.github/workflows/pr-validation.yml` validates every PR, including drafts and documentation changes, using GitHub-hosted Ubuntu runners, Node 24, pnpm 10.30.3 and the frozen lockfile. Three parallel jobs run static checks/build, backend tests, and desktop/mobile Chrome tests. Each job has a 30-minute timeout; new PR updates cancel superseded runs. Automatic test retries are disabled.

Backend and browser jobs each receive disposable PostgreSQL 17/PostGIS 3.5 and private SeaweedFS services with synthetic credentials and data. `pnpm ci:database` checks connectivity, PostGIS and schema-creation permissions before tests; CI browser configuration also rejects a missing `TEST_DATABASE_URL`. Tests replay committed migrations inside isolated schemas. No production credentials are needed. Temporary hosted CI is an approved exception to application self-hosting.

Failed-browser diagnostics are uploaded for seven days from `apps/web/playwright-report` and `apps/web/test-results`. Reports may contain synthetic authentication links/session data; use test accounts only. Local runs retain list reporting and write screenshots/results under `apps/web/test-results`.

After the workflow is published and its first PR run registers the check names, require `Static checks and build`, `Backend tests`, and `Browser tests` on both `develop` and `main`. Enable strict/up-to-date checks and enforcement for administrators, preserving unrelated repository settings. Workflow files alone do not enable branch protection. This initial pipeline does not deploy applications.

## CodeQL scanning and migration

`.github/workflows/codeql.yml` scans GitHub Actions and JavaScript/TypeScript on pull requests into `develop`/`main`, pushes to those branches, and a weekly schedule on the default branch. Manual dispatch supports baseline scans. It uses `pull_request` (including Dependabot), no secrets or application build, pinned actions and job-scoped upload permission. It does not execute dependency install scripts or PR-controlled build commands.

The repository variable `CODEQL_ADVANCED_ENABLED=true` is a rollout interlock. Until it is set, the advanced jobs are skipped and existing Default Setup must remain enabled. A skipped job is **not** evidence of successful analysis. Default Setup blocks advanced uploads, so do not enable both modes together.

Roll out in this order:

1. Review and squash the owning bug PR into `develop`; promote `develop` to `main` through an approved **merge-commit** PR. Confirm this exact workflow exists on both remote branches. Keep Default Setup active throughout publication.
2. Save the current Default Setup configuration (`gh api repos/hesam1993/Tender/code-scanning/default-setup`). During the controlled handover, disable it with `gh api --method PATCH repos/hesam1993/Tender/code-scanning/default-setup -f state=not-configured`, then enable the repository variable with `gh variable set CODEQL_ADVANCED_ENABLED --repo hesam1993/Tender --body true`. Do not change branch protections or dismiss alerts.
3. Dispatch baseline runs with `gh workflow run codeql.yml --repo hesam1993/Tender --ref develop` and repeat with `--ref main`. Wait for **both language jobs** to succeed on each branch. Verify successful CodeQL analyses at each current branch SHA using `gh api 'repos/hesam1993/Tender/code-scanning/analyses?ref=refs%2Fheads%2Fdevelop&per_page=100'` (repeat for `main`); require both `/language:actions` and `/language:javascript-typescript` categories with empty `error` fields. A workflow conclusion alone is insufficient.
4. Refresh each existing affected Dependabot PR through GitHub's reopen action or Dependabot's rebase command so a new `pull_request` event uses the published workflow. For PR #43, inspect `gh api 'repos/hesam1993/Tender/code-scanning/analyses?ref=refs%2Fpull%2F43%2Fmerge&per_page=100'`. Match both successful categories to the PR's **current merge SHA**, obtained from `gh api repos/hesam1993/Tender/pulls/43 --jq .merge_commit_sha`. Confirm the security check no longer reports missing configurations; repeat for the other affected PRs. Do not equate old scans, a neutral gate or passing application CI with coverage.
5. If obsolete Default Setup configurations still produce warnings, inspect the branch's code-scanning configurations and remove only the retired Default Setup configuration after replacement coverage has been verified. Preserve the active advanced configuration and review existing alerts; this is not permission to dismiss findings.

If activation or verification fails, set `CODEQL_ADVANCED_ENABLED=false` and restore Default Setup using `gh api --method PATCH repos/hesam1993/Tender/code-scanning/default-setup -f state=configured`. Verify its baseline scan succeeds before leaving the handover. Record the failure and keep the migration issue open. The workflow can remain staged while the problem is investigated; no application or database rollback is needed.

## Dependency maintenance

[Dependency policy](.github/dependency-policy.md) defines nightly proposals, related patch/minor groups, individual sensitive/major updates, manual review and release acceptance. The TypeScript compatibility hold remains explicit. Dependency PRs require the existing application checks plus both CodeQL analyses and its security gate, enforced through branch settings. [PR template](.github/PULL_REQUEST_TEMPLATE.md) captures review, migration, staging and recovery evidence; Dependabot PRs retain their own descriptions and need equivalent review evidence attached.

The new schedule/groups become active after `.github/dependabot.yml` reaches main and the first scheduled job is verified. Existing PRs are not regrouped. Source-only promotion to main requires current CI, ancestry and required review; it does not authorize deployment. Staging and monitoring are not provisioned by this policy; missing environment-specific staging, monitoring and recovery evidence blocks production deployment.

## Branches and repository policy

`main` is the release branch; `develop` integrates accepted work. Story branches use `story/<STORY-ID>-<short-description>`. AUTH-01 through AUTH-09 are accepted and integrated. AUTH-10 (session review and selective revocation) is next and has not started.

See [codex.md](codex.md) for architecture and engineering decisions. Detailed design exports, backlog/acceptance documents, wireframes, and `HANDOFF.md` are retained locally and excluded from version control. Environment files, private keys, dependency caches, build output, and test reports are also ignored.
