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

The default browser address is `http://127.0.0.1:3000`. Keep `PUBLIC_APP_ORIGIN` in the API environment aligned with the address you open. The browser uses the frontend's same-origin `/api/v1` proxy; `API_INTERNAL_URL` points to the API on port 3001.

After the one-time setup above, run the entire local application with one command:

```sh
pnpm dev:all
```

`dev:all` installs dependencies from the frozen lockfile, starts the development database and waits up to 60 seconds for its health check, applies committed migrations, then runs `pnpm dev` to build shared packages and launch the web app, API and worker. If installation, database readiness or migration fails, application startup stops with an error. Re-running the command reuses the database volume and migration ledger. It preserves your environment files; Docker must be running and the environment/secret setup above must already be complete.

Press Ctrl+C to stop the development processes. The database stays available with its data preserved; use `pnpm infra:down` to stop it.

Open `http://127.0.0.1:3000`. The API liveness endpoint is `http://127.0.0.1:3001/api/v1/health/live`. Rebuild shared packages after changing their source.

The worker example uses `NODE_ENV=development` and `AUTH_MAIL_TRANSPORT=console`, which prints authentication links in the worker terminal for local testing. Treat these links as credentials. Production requires SMTP configuration and must use `AUTH_MAIL_TRANSPORT=smtp`; console delivery is development-only.

The database listens on loopback port 5432 and uses a persistent Docker volume. `pnpm infra:down` stops it while retaining data. The PostGIS image runs with AMD64 emulation on Apple silicon.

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

Database-backed tests require `TEST_DATABASE_URL` pointing to a dedicated test database; without it those suites skip. The browser suite uses Chrome via Playwright and starts the frontend automatically. With `TEST_DATABASE_URL` set, it also starts its API fixture. Install Chrome before running it, and stop conflicting local servers when running integration tests.

If Turbopack cannot run in a restricted environment, build shared packages and use `pnpm --filter @tender/web build:webpack` for the frontend.

Generated application CSS and the font/license are committed. `pnpm theme:generate` additionally requires the separately retained local `designs/system/tokens.json`; it is not required for normal builds.

## Pull-request validation

`.github/workflows/pr-validation.yml` validates every PR, including drafts and documentation changes, using GitHub-hosted Ubuntu runners, Node 24, pnpm 10.30.3 and the frozen lockfile. Three parallel jobs run static checks/build, backend tests, and desktop/mobile Chrome tests. Each job has a 30-minute timeout; new PR updates cancel superseded runs. Automatic test retries are disabled.

Backend and browser jobs receive separate disposable PostgreSQL 17/PostGIS 3.5 services with synthetic credentials and data. `pnpm ci:database` checks connectivity, PostGIS and schema-creation permissions before tests; CI browser configuration also rejects a missing `TEST_DATABASE_URL`. Tests replay committed migrations inside isolated schemas. No production credentials are needed. Temporary hosted CI is an approved exception to application self-hosting.

Failed-browser diagnostics are uploaded for seven days from `apps/web/playwright-report` and `apps/web/test-results`. Reports may contain synthetic authentication links/session data; use test accounts only. Local runs retain list reporting and write screenshots/results under `apps/web/test-results`.

After the workflow is published and its first PR run registers the check names, require `Static checks and build`, `Backend tests`, and `Browser tests` on both `develop` and `main`. Enable strict/up-to-date checks and enforcement for administrators, preserving unrelated repository settings. Workflow files alone do not enable branch protection. This initial pipeline does not deploy applications.

## Branches and repository policy

`main` is the release branch; `develop` integrates accepted work. Story branches use `story/<STORY-ID>-<short-description>`. AUTH-01 through AUTH-09 are accepted and integrated. AUTH-10 (session review and selective revocation) is next and has not started.

See [codex.md](codex.md) for architecture and engineering decisions. Detailed design exports, backlog/acceptance documents, wireframes, and `HANDOFF.md` are retained locally and excluded from version control. Environment files, private keys, dependency caches, build output, and test reports are also ignored.
