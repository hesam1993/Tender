# Tender — architecture and development decisions

## Project context

Tender primarily serves Persian-speaking players in Iran. It is an RTL-first, mobile-first progressive web application (PWA) for tennis players to discover compatible nearby partners, match through mutual interest, chat, and arrange games.

The pnpm workspace contains a Next.js frontend, NestJS API, background worker, and shared database/contracts packages. The `develop` branch integrates authentication stories AUTH-01 through AUTH-09. See [readme.md](readme.md) for setup, commands, and implementation status. Design exports, the backlog, and detailed acceptance records are local-only reference material, excluded from Git.

## Git workflow and local-only files

- `main` is the stable/release branch. Do not commit story implementation or in-progress work directly to `main`.
- Create `develop` from `main` and use it as the integration branch.
- Create dedicated branches only for feature and bug issues in `hesam1993/Tender`, natively linked in the issue’s Development section. Create the branch from remote `develop` when creating a feature or bug issue, including Backlog items. Branch creation alone does not start implementation or change delivery status. Epics organize child issues and have no branches.
- Keep existing feature-story names: `story/<STORY-ID>-<short-kebab-description>` (for example, `story/AUTH-01-create-account`). For features without a story ID, use `feature/<issue-number>-<short-kebab-description>`; for bugs, use `bug/<STORY-ID-or-issue-number>-<short-kebab-description>`. Keep each feature or bug’s implementation, tests and fixes on its own branch.
- Before resuming feature or bug work, inspect its linked branches and reuse the owning branch. If it has no linked branch, link its existing branch or create one before implementation. Check the branch base against current `develop` before starting work on a pre-created branch; update it safely without discarding existing work. Follow `docs/agents/issue-tracker.md` for native linkage and verification.
- Keep changes within that story's acceptance criteria and necessary technical integration. Do not implement another story's product behavior on the current branch, even when adjacent screens or services are convenient to build together. Shared prerequisites belong to their owning story and branch; record dependencies rather than silently expanding scope.
- Reuse previously delivered behavior instead of reimplementing it merely because a backlog label is stale. Review its acceptance evidence and record any remaining gaps on the owning story. The verification/resend behavior included in the initial AUTH-01 slice is a historical scope exception, not a pattern for future work.
- All acceptance criteria must be met before a story is marked Done. Map each criterion to implemented behavior and meaningful validation, including failure/security cases where relevant; a working happy path, user confirmation of one flow, passing compilation, or a merged branch alone is not full acceptance. Keep partial stories In progress and document unmet criteria and dependencies explicitly. Do not waive criteria or treat another story's planned work as already delivered.
- Before pushing a short-lived feature or bug topic branch, fetch the latest remote `develop` (`git fetch origin develop`) and rebase onto `origin/develop`. Resolve conflicts, rerun affected validation and verify base ancestry before publication; repeat if the base advances. For a previously published topic branch, use an explicit expected-commit `--force-with-lease` only after verifying the remote head and preserving others’ work. This topic-branch rule does not authorize rebasing or force-pushing shared `main` or `develop`.
- Synchronization branches preserve merge ancestry: fetch both main and develop before publishing, merge the relevant shared-branch tips, resolve conflicts and rerun affected checks. If develop advances during synchronization, merge it into the synchronization branch rather than flattening the main-merge commit with a normal rebase. Never rewrite shared main/develop history.
- When feature or bug work is implemented, validated and ready for review, push its branch and open a pull request targeting `develop`, linked to its owning GitHub issue. Record the PR URL and validation evidence on the issue and set issue-body and Project status to In review. The standing workflow instruction authorizes branch creation, publishing the scoped implementation commits needed for that PR, and PR creation; merging still requires user authorization. Keep the issue open until acceptance and integration requirements are satisfied.
- Every PR, including release and maintenance PRs, must have complete GitHub metadata: assign `hesam1993` (preserving other assignees), add the PR and its owning issue to the Tender Project, natively link the issue in Development and state which issue it closes, and identify the correct head/base branches. Include scope, acceptance/validation evidence, pending checks/blockers and rollback/risk information. Request appropriate reviewers when applicable; report unavailable native linkage explicitly. Follow the completion/read-back checklist in `docs/agents/issue-tracker.md` before reporting a PR ready.
- Merge accepted short-lived feature/bug PRs into `develop` using Squash and merge, then retire those topic branches instead of continuing development on a squash-merged branch.
- Promote validated releases `develop` → `main` using Create a merge commit (`--no-ff`), preserving original commit identities. Use merge commits for synchronization PRs between main and develop too; squash/rebase merging these long-lived branch flows loses the ancestry needed for clean future releases. Merge main-only hotfixes back into develop through synchronization PRs, and keep both long-lived branches synchronized after releases. All merges still require user authorization.
- Keep merge commits enabled and required CI/review protections intact for main/develop. Release and synchronization merge methods must be verified before merge; use branch-specific merge-method restrictions where available to prevent accidental squashing. A linear-history rule must not prohibit these required synchronization/release merge commits.
- Read live branch tips and acceptance records for current release contents. Unmerged story branches remain separate until explicitly accepted.
- `HANDOFF.md` is strictly local. Include `/HANDOFF.md` in `.gitignore` from the first commit; never stage, commit, force-add, or otherwise include its contents in Git history. Preserve the working file when changing branches or cleaning up history.
- `/designs/`, `/docs/`, and `/wireframes/` are also local-only by user request. Keep them ignored alongside local secrets, dependencies, caches, and build output. Retain the bundled application font/license and generated application styles in version control; reference assets needed for regeneration must be preserved separately.
- Update the ignored local `HANDOFF.md` after each completed implementation, validation, branch/merge, and commit step, before proceeding. Record actual results and remaining work without secrets; never stage the handoff.
- Before committing, verify the active story branch and staged changes. Follow the standing feature/bug PR publication authorization above; merging still requires user authorization.

## Dependency review and release acceptance

Before proposing, reviewing or merging dependency updates, promoting code to main, or planning a production deployment, read [.github/dependency-policy.md](.github/dependency-policy.md). It defines separate source-promotion and production-deployment gates, grouping, sensitive-update review and compatibility/recovery evidence. The policy does not provision staging or authorize deployment or automatic merging.

## Application validation preference

Use Playwright E2E coverage only when a real browser or the assembled application is necessary to detect a regression. Browser execution is expensive, and each viewport adds another run. Before adding an E2E case, identify the behavior that requires a browser and check existing coverage.

- Test deterministic rules, response parsing, and state transitions with unit tests. Use API or component integration tests for database, service, and rendered UI behavior that can be verified at those boundaries.
- Keep representative browser coverage for critical journeys and browser-specific behavior such as cookies, multi-tab coordination, focus, camera, or responsive interactions. Add device variants only when the device changes what the test verifies.
- When consolidating browser tests, verify each distinct outcome at the appropriate layer before removing a duplicate. Run the committed Playwright tests for browser validation. Do not use manual or ad hoc browser runs or design-preview tests.

## Development authentication mail

The user approved printing generated verification links in the worker terminal for local development until SMTP is provisioned. Configure the worker with `NODE_ENV=development` and `AUTH_MAIL_TRANSPORT=console`. This is an explicit development-only exception to redacted authentication logging: output the issued verification link and recipient, never passwords or session credentials. Console mode is rejected in production, test, staging, or an unspecified environment.

Keep the same durable outbox, token, verification requirement, expiry, newest-link-only rule and issuance limits for console and SMTP delivery. Console output is not inbox delivery or automatic verification. No separate numeric-code protocol is introduced. No schema, API, or version-1 job contract changes are needed; preserve the 30-day compatibility window.

SMTP remains the default when the transport is unspecified. Later set `AUTH_MAIL_TRANSPORT=smtp` and configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM` and `SMTP_SECURE` for the self-hosted relay. Production mail must not fall back to console when SMTP is misconfigured.

## Validation feedback and resend countdowns

- Invalid fields use additive semantic tokens: `destructive` (`#B42318`), `destructive-foreground` (`#FFFFFF`), and `destructive-surface` (`#FEF3F2`). Red text/borders and a pale red input surface accompany Persian error text and `aria-invalid`; color is not the only signal. Error text contrast is 6.57:1 on white and 6.05:1 on the error surface. Existing brand colors are unchanged.
- The local canonical design tokens and portable CSS include these states; `scripts/generate-theme.mjs` mirrors their defaults for compatibility with older separately retained design packages. Regenerate application CSS through `pnpm theme:generate` rather than editing generated CSS alone.
- Signup and standalone verification requests show a ticking Persian countdown after accepted or rate-limited requests and disable repeat requests until it expires. Use elapsed wall time and resynchronize after tab suspension/visibility changes; scope the countdown to the normalized email address. Keep the countdown in memory, without storing passwords or credentials.
- Accepted `/api/v1/auth/sign-up` and `/api/v1/auth/verification-requests` responses add optional `retryAfter` seconds, including the current address/hourly/IP limit. Old clients ignore the addition; new clients tolerate old responses without it with the approved 60-second fallback. HTTP 429 retains `Retry-After`. No limits, schema, or job payloads changed; preserve 30-day compatibility.
- The countdown is feedback, not authorization. Server-side limits remain authoritative across devices and reloads. Automated E2E tests cover ticking/reset, normalization, longer hourly waits, invalid styles and correction; do not perform direct/manual browser testing.

## SOLID and engineering practices

Apply SOLID and established engineering practices to all implementation, review, and refactoring work in this project. Prefer simple designs that satisfy the current stories; avoid speculative layers, unnecessary interfaces, and inheritance added only to demonstrate a principle.

| Principle | Application in Tender |
| --- | --- |
| Single Responsibility | Keep transport/controllers, domain rules, persistence, and external integrations focused on their own responsibilities. Keep React components and hooks focused on cohesive UI or behavior. |
| Open/Closed | Extend established behavior through composition and focused strategies where real variation exists, such as notification channels, without repeatedly rewriting domain workflows. |
| Liskov Substitution | Implementations of a shared contract must preserve its behavior, validation, error semantics, and invariants; do not add hidden preconditions or weaken guarantees. |
| Interface Segregation | Expose small consumer-specific contracts. Avoid broad services or interfaces that make callers depend on unrelated capabilities. |
| Dependency Inversion | Domain workflows depend on narrowly defined contracts at meaningful boundaries. Wire infrastructure implementations through NestJS dependency injection; keep domain policy independent of HTTP, database clients, mail, storage, and push transport. |

- Use composition, clear naming, strict types, and explicit module boundaries. Share stable contracts without coupling frontend code to server internals or database models.
- Keep business rules in their owning modules. Controllers and UI handlers coordinate calls rather than duplicating matching, authorization, scheduling, or password policies.
- Validate untrusted input at runtime, authorize server-side, enforce durable invariants with appropriate transactions/constraints, and make retryable operations idempotent.
- Reuse established libraries for authentication, cryptography, accessibility, and infrastructure protocols. Do not implement custom cryptography or weaken library guarantees for convenience.
- Handle failures explicitly, preserve safe user input, and use structured, redacted logs. Never expose credentials or unnecessary private information in responses, logs, or client bundles.
- Prefer maintained, compatible dependencies and measured performance improvements. Pin versions and review migrations; do not replace proven approaches solely because another library is newer.
- Every implementation must include meaningful **unit tests and integration tests** covering its behavior and relevant failure paths. Cover authorization, validation, concurrency, and external boundaries where applicable, alongside build/type/lint checks. Avoid tests that merely restate implementation. A test-first/TDD workflow is not required. The separate instruction not to run design-preview tests unless requested still applies to design artifacts.
- Record significant decisions and tradeoffs in the owning documentation. During review, assess correctness, SOLID boundaries, security, accessibility, RTL behavior, compatibility, and operational impact in proportion to the change.

## Frontend stack

| Technology | Responsibility | Reason for choosing it |
| --- | --- | --- |
| Next.js | React application framework | The project's chosen framework for building the web application. |
| TypeScript | Application and component types | Makes player profiles, match states, game proposals, and component contracts explicit and helps catch incompatible data usage during development. |
| Tailwind CSS | Styling, layout, and responsive behavior | Supports custom player cards and a distinctive tennis identity while making desktop-to-mobile layout changes straightforward. |
| shadcn/ui | Shared UI controls and interaction foundations | Provides accessible component foundations as source code we can customize for Tender. |

Tailwind and shadcn/ui serve complementary roles: Tailwind handles styling, while shadcn/ui supplies component implementations.

## Design system preservation

The welcome design establishes Tender's visual identity. Preserve its palette, locale-specific typography (Vazirmatn for Persian and Inter for English), spacing, radii, and control styling across future pages, mobile/desktop layouts, Figma exports, and application code.

- Canonical tokens: [designs/system/tokens.json](designs/system/tokens.json).
- Generated portable CSS: [designs/system/tokens.css](designs/system/tokens.css).
- Usage rules and Tailwind/shadcn mapping: [designs/system/Readme.md](designs/system/Readme.md).
- Reuse semantic tokens; do not introduce page-specific replacements for brand colors or fonts. Intentional changes to the established identity require user approval and coordinated token/export updates.
- New functional states may extend the system deliberately, with documented tokens and accessibility checks; do not silently repurpose decorative court colors as status colors.
- Original grayscale wireframes remain structural references. The welcome visual design and shared tokens govern the implemented visual style.

## Application layout and page designs

The [application design board](designs/application/index.html) is the required visual reference for every story. Read it with the [layout and interaction specification](designs/application/layout.md). The [design package guide](designs/application/Readme.md) describes the editable exports.

1. Before implementation, identify the relevant screen anchors, flows, and layout details. Record these references in the story. For backend and infrastructure work, identify the application behavior the story supports, or record that the story has no screen impact.
2. Implement the applicable layout, Persian copy, controls, navigation, interaction states, and mobile and desktop RTL behavior from those references. Use the approved story decisions for refinements that supersede older mockup details and record the differences. Resolve material gaps or conflicts in story refinement before implementing the affected behavior.
3. Before reporting the story ready, check the implemented screens and flows against the listed references. Record the design checks and agreed deviations alongside the story's acceptance evidence and in its PR.

Use four shared layout patterns: public/onboarding, main application with RTL bottom navigation, focused tasks with a back action, and conversations with a keyboard-aware composer. The main sections in RTL order are کشف بازیکن، هم‌بازی‌ها، بازی‌ها، پروفایل. On desktop, the navigation becomes a right-hand rail. Reuse the existing palette and shared component geometry across all pages.

Use the design board for representative states and navigation. Use the layout specification for details and states beyond the frames, and verify behavior in the implemented application.

### Structured player inputs and discovery interaction

Profile forms use separate single-select city, area/neighborhood, and skill fields. Area options depend on city; courts depend on the selected location. Preferences use predefined multi-select goals, weekdays, time windows, and courts, with About me as their only text field. A game proposal uses predefined date, time slot, duration, court, and optional practice-note choices. Location and court entries in design exports are illustrative catalog data.

Discovery uses a Tinder-style photo-first stacked deck. Physical left swipe passes; physical right swipe expresses interest. Preserve these directions in RTL and retain explicit Pass/Interested buttons. Only mutual interest unlocks a match. See the revised layout specification for selector and gesture behavior.

## Translation files and user-facing copy

- For all repository application source, keep user-facing text in locale translation files (`src/locales/<locale>.ts`), including page metadata, labels, accessibility text, validation feedback, API messages and mail subjects/bodies. Never write translated strings directly in JSX/templates, controllers or application logic. Reference typed, semantic message keys instead.
- Persian (`fa-IR`) remains the implemented default. Preserve RTL/Vazirmatn and approved wording. Adding translation files does not authorize new locales, a language selector, or product-policy changes.
- Keep complete sentences and typed interpolation functions in catalogs; do not concatenate translated sentence fragments. Keep user-provided data separate and preserve `bdi`/LTR isolation for email addresses and URLs.
- Share contract/validation copy through `@tender/contracts` where needed; web, API and worker catalogs own their presentation copy. Preserve existing v1 response text and the 30-day compatibility window when extracting translations.
- In E2E tests, import the active locale catalog and use its message keys for every user-facing label, accessible name, message, and text assertion. Use literal values for test data such as player names and catalog fixture entries.
- Run the localization ESLint guard with `pnpm lint`. It rejects inline Persian literals outside catalogs, nonempty JSX text and literal user-facing JSX attributes in application source.

## Persian and RTL-first design

Persian (`fa-IR`) is the primary locale and RTL is the default design direction. Design, implement, and review the Persian mobile experience first; English is a secondary LTR variant.

- Use Vazirmatn (`Vazirmatn` as the internal font family) for Persian UI. Keep Inter for English. Self-host the Google Fonts Vazirmatn files with their SIL Open Font License; do not request fonts from Google at runtime. Vazirmatn assets and their license are included under `designs/system/fonts/Vazirmatn/`, and the design preview loads them locally. Do not silently substitute another font or assume English font metrics fit Persian.
- Use `lang="fa-IR"` and `dir="rtl"` at the Persian document root. English pages use `lang="en"` and `dir="ltr"`. Direction is semantic markup, not a side effect of the font.
- Build with logical CSS properties and Tailwind start/end spacing and alignment. Ensure shadcn controls and their underlying primitives receive the current direction, including menus, dialogs, tabs, and portaled content. Do not globally reverse DOM order or apply `row-reverse` indiscriminately.
- Align Persian labels and content to the start edge. Mirror directional back/forward arrows and spatial navigation where appropriate; preserve logos, court artwork, and nondirectional icons.
- Isolate mixed-direction content such as email addresses, URLs, phone numbers, and Latin names. Email input content is LTR while its Persian label follows RTL. Use `bdi`, `dir="auto"`, or explicit LTR islands as appropriate.
- Support Persian and Arabic-Indic digit input and normalize values at validation/storage boundaries. Localize displayed numbers without changing canonical stored identifiers. Preserve Persian letter shaping and half-spaces; avoid letter spacing on Persian text.
- Verify Persian text, validation messages, truncation, line heights, keyboard behavior, reading order, and icon alignment on actual mobile devices. Current typography sizes are starting tokens; test Vazirmatn's metrics before accepting final Persian layouts.
- Existing English welcome exports remain English design references. Future primary Figma frames must use Persian copy, Vazirmatn, and RTL layouts. Installing the font on the design machine is required for editable Figma text.

Calendar presentation and precise date-format conventions are not selected by this language decision; define those separately while retaining canonical timestamps in storage.

## Frontend rationale

- The wireframes require meaningful layout changes across screen sizes: bottom navigation on mobile, a separate filters view, separate conversation list and chat views, and a full-screen game proposal form.
- Discovery cards, compatibility indicators, and match confirmations need custom presentation. Tailwind gives direct control over their styling.
- Standard controls such as inputs, buttons, dialogs, tabs, and menus should share consistent behavior and appearance. Start with shadcn/ui for these controls.
- Tailwind is included in Next.js's recommended project setup, making it a straightforward starting point.
- shadcn/ui distributes editable component code, allowing changes to match the product's needs. Accessibility still requires validation in the completed application.

## Frontend implementation guidelines

| UI concern | Approach |
| --- | --- |
| Responsive layouts, spacing, typography, and colors | Tailwind CSS with shared design tokens |
| Inputs, buttons, dialogs, tabs, and menus | Add shadcn/ui components as needed |
| Player cards, chat bubbles, compatibility indicators, and navigation | Reusable custom React components styled with Tailwind |
| Swipe gestures | Separate interaction logic; a gesture library has not been selected |

- Establish shared colors, typography, spacing, and component variants early. The grayscale wireframes define structure, not the final visual theme.
- Extract repeated UI into reusable components to keep Tailwind-heavy JSX manageable.
- Install only the components needed for implemented screens.
- Treat customized shadcn/ui source as maintained application code; review upstream fixes when relevant.
- Preserve keyboard operation, focus management, labels, and readable contrast when customizing controls. Test complete flows rather than assuming a component library guarantees accessibility.
- Keep explicit Pass and Interested buttons available alongside any swipe interaction.
- Implement responsive behavior from the desktop and mobile wireframes rather than simply shrinking the desktop layout.

## Frontend tradeoffs and alternative considered

Tailwind can make JSX verbose. Shared components and variants should reduce repetition. Owning shadcn/ui component code gives flexibility but also creates responsibility for maintaining customizations.

Material UI was considered but is not selected. It is a strong option for applications adopting Material Design conventions. Tender's custom, card-focused experience makes Tailwind with shadcn/ui the preferred fit. This is a design-fit decision, not a claim that Material UI cannot support custom designs.

## Hosting requirement and backend architecture

Application services and data must run on servers under our control. Hosted backend platforms such as Supabase are excluded. Operating system updates, application patching, monitoring, capacity planning, backups, and recovery are our responsibility.

Temporary GitHub-hosted Linux runners and disposable test services are approved for pull-request validation with synthetic data and no production credentials. This CI exception does not change application hosting or authorize deployments.

Use one repository containing the Next.js frontend, a modular NestJS backend, and a separately running background worker. Start with one backend application and one API instance. Separate modules by responsibility: profiles, discovery, matching, conversations, games, and notifications. This gives clear boundaries without the deployment complexity of microservices.

Next.js delivers the PWA. NestJS owns application rules, API authorization, and persistent Socket.IO connections. Self-hosting does not inherently require a separate backend; this separation is chosen to give chat and worker logic a clear home independent of frontend rendering.

## Backend and infrastructure stack

| Technology | Responsibility | Reason for choosing it |
| --- | --- | --- |
| NestJS + TypeScript | API, authorization, and application logic | Structured modules and WebSocket integration; shares the frontend's language. |
| PostgreSQL + PostGIS | Persistent application data and geographic discovery | Relational integrity, transactions, and spatial queries fit profiles, matches, messages, and games. |
| Drizzle ORM + reviewed SQL migrations | Database access and schema evolution | Typed queries while retaining direct SQL for spatial queries and concurrency-sensitive operations. |
| Better Auth | Authentication with database-backed sessions | Accounts and revocable sessions remain in our infrastructure without implementing password and session handling from scratch. |
| Socket.IO | Chat and live application updates | Connection management and realtime events on our own backend; durable history remains in PostgreSQL. |
| Web Push + Node.js `web-push` | Background notifications | Standards-based encrypted delivery from our own worker, with browser-vendor transport as an approved hosting exception. |
| pg-boss | Background job queue | Uses PostgreSQL for reminders, email jobs, and cleanup, avoiding an additional queue datastore initially. |
| SeaweedFS | Profile photo object storage | Self-hosted S3-compatible storage separates uploaded files from application containers. |
| Postfix | Outgoing SMTP | Verification, password reset, and reminder emails originate from our infrastructure. |
| Docker Compose + Caddy | Deployment, reverse proxy, and HTTPS | Reproducible service deployment and certificate management for the initial deployment. |
| pgBackRest | PostgreSQL backup and recovery | Database recovery with backup copies on a separate server we control. |

Docker Compose on a single host does not provide high availability. Introduce additional instances, shared chat coordination, or caching when measured requirements justify them. Back up uploaded objects separately from PostgreSQL; database backups alone do not protect photos. Mail operation includes domain authentication, reverse DNS, and delivery monitoring.

### Data and messaging rules

- Create mutual matches atomically, with concurrency handling and a uniqueness constraint for the player pair.
- Use PostGIS for distance filtering. Keep precise player coordinates private and return approximate distance to other players.
- Validate inputs and current authorization at the backend; shared TypeScript types are not runtime validation.
- Persist messages before acknowledging them. Use unique message identifiers and deduplication for retries.
- Retrieve missed messages from PostgreSQL after reconnecting. Socket.IO alone does not guarantee delivery to disconnected clients.
- Check current match and block status when sending messages and joining conversations. Remove access to ongoing conversations when required by blocking or unmatching.
- Make retryable background jobs idempotent so a repeated execution does not repeat a user-visible side effect unnecessarily.

## Authentication decision: sessions, OAuth, and JWT

Use Better Auth with PostgreSQL-backed sessions and persistent cookies configured with `HttpOnly`, `Secure`, and an appropriate `SameSite` policy. Implement CSRF protection appropriate to the request flows. Use the approved 30-day inactivity policy below; define renewal mechanics explicitly during implementation.

This is preferred because the first client is a browser-based PWA. Installing a PWA does not require JWT access tokens. Database-backed sessions make logout, account suspension, and session revocation straightforward, at the cost of a session lookup.

OAuth/OIDC integration and social login are out of scope for the initial release, as explicitly agreed. OAuth 2.0 is an authorization protocol; OpenID Connect adds authentication. Neither is a replacement for software that manages authentication. A self-hosted OIDC identity server remains an option if multiple applications need shared identity. External social login is not part of the initial design because it introduces an external identity dependency.

JWT is a token format. Signed JWT payloads are not encrypted by default. JWT access tokens may be useful for a future native client or service architecture, but they are not selected for the initial PWA. If introduced, design short lifetimes, refresh-token rotation and revocation, issuer/audience validation, and key rotation explicitly.

Identity and application permissions remain separate: a valid session or token never substitutes for checking current match membership, account status, and blocking rules.

### Approved session lifetime

- Use a **30-day sliding session expiry**, refreshed on qualifying active use at the approved daily renewal cadence below.
- Active use renews the inactivity window, subject to server-enforced validation. A revoked session cannot be renewed.
- Background jobs, push delivery, and an idle open socket do not by themselves establish active player use.
- Session persistence uses secure browser cookies and PostgreSQL-backed sessions. Expiration is enforced on the server, not solely by the UI.
- Use the approved daily renewal cadence below and no separate absolute lifetime cap. Use the approved daily expired/revoked-session cleanup below; the session is not simply fixed at 30 days from initial login.

### Approved email-verification expiry

- Email-verification links expire **24 hours after issuance**, enforced on the server.
- An expired link does not verify an account and offers a path to request a fresh link.
- Apply the approved 60-second resend cooldown below. Use the approved request limits and newest-link-only policy below.

### Approved password-reset expiry

- Password-reset links expire **30 minutes after issuance**, enforced on the server.
- Each reset link permits **one successful password reset**. Consume it atomically when the password is changed; opening the link alone does not consume it.
- Expired or consumed links cannot change credentials and offer a fresh recovery request.
- Apply the approved 60-second resend cooldown below. Use the approved request limits and newest-link-only policy below.

### Approved authentication-email resend cooldown

- Enforce a **60-second server-side cooldown** between email-verification resend requests, and separately between password-reset email requests.
- Apply the cooldown per normalized email/account and email purpose across devices; a new browser session must not reset it.
- Display the server-provided retry time. Keep public responses generic so cooldown handling does not reveal account existence.
- Apply the approved hourly limits below. Use the approved newest-link-only policy below; apply the approved IP limits below; capacity-based global protection belongs to EP-12.

### Approved authentication-email hourly limits

- Allow at most **3 verification emails per address per rolling hour**, and separately **3 password-reset emails per address per rolling hour**.
- Count initial issuance and resends toward the corresponding limit; retain the approved 60-second resend cooldown.
- Enforce limits server-side per normalized address and purpose across devices/sessions. Atomically reserve capacity to prevent concurrent requests from exceeding the cap; retries of the same accepted operation do not create extra emails.
- Return generic public feedback and an appropriate retry time without revealing account existence. Apply equivalent request-limit behavior for unknown addresses.
- These are request/issuance limits, not evidence of inbox delivery. Transport retries of the same email job must not create a new token or bypass the limits.
- Use the approved newest-link-only policy below; apply the approved IP limits below; capacity-based global protection belongs to EP-12.

### Approved authentication-link replacement policy

- Only the **newest issued link remains valid** per account/email purpose: verification and password reset are separate purposes.
- Issuing a new link atomically invalidates earlier links of that purpose. Rate-limited/rejected requests do not invalidate the existing link or issue a new one.
- Retrying delivery of the same email job does not issue another token. Explain in email/UI that an earlier email may contain a superseded link, including when delivery order differs from issuance order.
- Superseded links cannot verify an account or reset credentials; show an expired/replaced-link result with a rate-limited fresh-link recovery path.
- Reset token consumption and link replacement are concurrency-safe so an invalidated token cannot complete a reset after a newer token wins the issuance transition.

### Approved failed-sign-in limit

- Allow **5 failed sign-in attempts per normalized email address within a rolling 15-minute window**. The fifth failed attempt starts a **15-minute cooldown**; reject further sign-in attempts for that address until it ends.
- Enforce counters and cooldown server-side across devices/sessions with concurrency-safe updates. Requests rejected during cooldown do not extend it indefinitely.
- Use generic credential/error and retry feedback with equivalent limiting behavior for existing and unknown accounts; do not disclose account existence.
- Expired cooldowns permit attempts under the current rolling-window state; failures older than 15 minutes age out. This is a temporary restriction, not permanent account suspension.
- This policy covers password sign-in alongside the approved per-IP request limit below. Additional global resource protections remain separate.

### Approved session behavior after password changes

- A successful **forgot-password reset revokes all existing sessions**, including the initiating browser's session, and requires sign-in with the new password. Consuming the reset token, changing the password, and revoking sessions must form one consistent transition.
- A successful **authenticated password change revokes all other sessions and refreshes/rotates the current session**. Previously issued current-session credentials must not continue granting access after rotation.
- Enforce revocation on protected HTTP requests and remove affected authenticated realtime connections under the separately defined revocation timing policy.
- Failed changes do not revoke sessions or partially change credentials. Password changes do not bypass verification, suspension, or other eligibility checks.

### Approved session/access revocation timing

- Once revocation or a relevant access restriction commits, **subsequent protected requests are rejected immediately**. Do not rely on cached session or relationship grants that continue permitting new operations.
- **Disconnect affected authenticated chat connections within 5 seconds** of the committed revocation/restriction.
- Authorize every message send against current session/account/match/block state. An open socket during the disconnect window does not grant a five-second permission grace period.
- Prevent further unauthorized realtime message delivery during the disconnect window by enforcing current recipient/room eligibility; the physical disconnect deadline is not permission to continue delivering private messages.
- Apply the same access rules to sign-out, session revocation, password-triggered revocation, account restrictions, and relationship restrictions where relevant. In-flight operations must coordinate authorization with the committed restriction; already displayed content cannot be remotely recalled.

### Approved session renewal frequency

- On the **first qualifying authenticated activity at least 24 hours after the previous renewal**, renew the valid session to expire **30 days from that renewal**.
- Do not renew on every request, or solely because of background jobs, push delivery, or an idle socket. Expired or revoked sessions cannot be renewed.
- Store the renewal timestamp and enforce expiry server-side. Coordinate concurrent renewals without reviving revoked credentials.
- This is a daily-renewed sliding expiry: activity between renewal writes does not itself change the stored expiry. Consequently, after the last activity, remaining validity can be approximately **29–30 days**, rather than exactly 30 days from every request. This refines the earlier high-level inactivity wording.
- Use the approved absence of an absolute lifetime cap below. Expired and revoked session records are cleaned once daily under the approved policy below.

### Approved absolute session lifetime

- There is **no separate fixed maximum session lifetime** while qualifying active use renews the session under the approved daily cadence.
- Sliding expiry, explicit sign-out/revocation, password-change/reset rules, account restrictions, and current authorization checks still apply. Active use cannot revive an expired or revoked session.
- No periodic forced sign-in is introduced solely because a session has reached a particular total age. Any future absolute cap requires an explicit policy change.
- Expired/revoked session records are deleted once daily under the approved cleanup policy below; audit retention is separate.

### Approved offline sign-out behavior

- If sign-out occurs offline, **immediately lock access to the app and clear account-specific private local data** according to the draft/cache cleanup policy.
- Display **“Server sign-out pending”** rather than claiming that the server session has already been revoked.
- Persist a minimal pending sign-out intent scoped to the originating account/session, without copying session secrets into client storage. A pending operation must not revoke a different session after an account switch.
- When connectivity returns, complete server session revocation and detach the installation's push subscription from the originating account **before restoring authenticated application access**. Retry temporary failures and retain accurate pending feedback.
- An HttpOnly cookie cannot be deleted by client-side JavaScript while offline; local locking is not server-side revocation. Do not let the remaining cookie silently restore access while the sign-out intent is pending.
- The app cannot guarantee remote revocation or prevent system push delivery while offline. Do not promise that local cleanup has already stopped server-side notifications.
- Completing sign-out for one session does not revoke unrelated sessions unless the player explicitly selected an all-sessions action.

### Approved simultaneous-session policy

- Allow multiple simultaneous sessions per account **without a fixed session-count cap**.
- Players can view their own active sessions, revoke an individual session, or revoke all other sessions, as defined by AUTH-10.
- Signing in on another device does not automatically sign out existing devices. The approved password reset/change and explicit revocation policies still apply.
- Session creation remains subject to authentication, rate limits, account eligibility, and server resource protections. The absence of a count cap does not bypass these controls.

### Approved session-record cleanup schedule

- Delete **expired and revoked session records once daily** through a scheduled background job.
- Authentication rejects expired/revoked sessions immediately; it never waits for cleanup. Cleanup is storage maintenance, not an authorization mechanism.
- Exclude active sessions and coordinate cleanup with renewal/revocation so a session is not deleted based on a stale eligibility check.
- Keep pending realtime revocation and offline sign-out handling safe when a session record has already been removed; a missing session never grants access.
- Operational audit/event retention is separate. Do not retain raw session credentials in audit records or infer an audit retention period from this cleanup schedule.

### Approved per-IP sign-in request limit

- Allow at most **30 sign-in requests per IP address per rolling minute**, in addition to the approved per-email failed-attempt limit.
- Count successful and failed credential submissions toward the IP request limit. Enforce both limits server-side with concurrency-safe counters shared across application instances.
- Rate-limit excess requests with an appropriate retry time as the rolling window clears; do not permanently block the address or convert this limit into an account suspension.
- Derive the client IP only from the connection or explicitly trusted reverse-proxy metadata; do not trust arbitrary forwarded headers.
- Keep public responses generic. Shared/VPN/mobile-network IPs may represent several players; observe aggregate impact before proposing future policy changes.
- Apply the approved combined per-IP verification/reset limit below. Capacity-based global protection belongs to EP-12.

### Approved per-IP authentication-email request limit

- Allow at most **100 verification/password-reset requests combined per IP per rolling hour**, alongside the stricter per-address/per-purpose limit of 3 emails per rolling hour and 60-second resend cooldown.
- Count both email purposes together at the IP level, including requests for unknown addresses, so public behavior does not reveal account existence. A rejected request does not issue or invalidate a token.
- Enforce concurrent requests and shared-instance counters consistently. Derive the address from the connection or trusted proxy configuration, not untrusted forwarded headers.
- Excess requests receive a temporary rate-limit response and retry time; do not permanently block shared networks or suspend the account.
- This policy governs request admission. Accepted email-job transport retries do not create new tokens or independent email requests.
- Capacity-based global protection belongs to EP-12 and must be tuned to the deployment; no arbitrary global numeric cap is approved here.

### Approved password policy

The user explicitly selected these rules over the earlier recommended policy:

- Length: **8–16 characters inclusive**. Reject shorter or longer values without truncation.
- Require at least one uppercase Latin letter (`A–Z`), one ASCII digit (`0–9`), and one symbol.
- Accept only printable non-space ASCII characters (`U+0021`–`U+007E`): Latin letters, digits, and symbols. Lowercase Latin letters are permitted but are not a separate mandatory category.
- Symbols are printable ASCII characters other than letters and digits. Spaces, tabs, line breaks, Persian letters/digits, other scripts, emoji, and other non-ASCII characters are rejected.
- Do not add compromised-password/breach detection or external breach-check services. Do not introduce a common-password blocklist without a separate decision.
- Validate the same policy server-side for signup, recovery reset, and authenticated password changes; frontend validation provides early feedback. Never silently trim, transliterate, replace digits, or truncate a password to make it pass.
- Keep password-manager/autofill/paste support, show/hide, secure library-managed hashing, rate limits, and redacted logging. Those controls are separate from compromised-password detection.
- Maximum length: **16 characters**, explicitly selected by the user instead of the earlier 128-character proposal.

## Mobile-first PWA behavior

- Treat mobile wireframes as the primary design and adapt them for desktop.
- Provide a web app manifest, installation icons, standalone display, and HTTPS.
- Prioritize bottom navigation, touch controls, safe areas, and keyboard-aware chat composition.
- Cache the application shell and static assets. Avoid broadly caching authenticated API responses or private conversations.
- Preserve drafts offline and make offline, reconnecting, pending, failed, and delivered states explicit. Scope private local data to the account and clear it appropriately on logout or account changes.
- Matching, message delivery, and game acceptance require server-confirmed results. An offline draft is not a successfully submitted action.
- Recover missed updates after reconnecting; mobile operating systems may suspend the PWA and its socket connection.
- Validate core flows on real iOS and Android devices, including installation, keyboard behavior, reconnection, and updates.

Web Push is approved, including browser-vendor delivery infrastructure as a narrow exception to the self-hosting requirement. Notification storage, preferences, scheduling, and sending remain on our servers. No additional hosted notification platform is selected. In-app notifications and self-hosted email remain available. A service-worker library has not yet been selected.

## Push notification architecture and practices

Use the Node.js `web-push` library with VAPID and encrypted payloads from the pg-boss worker. Store subscriptions per browser installation, notification preferences, and durable notification history in PostgreSQL. Keep VAPID private keys on the server, persist them across deployments, and plan rotation with subscription compatibility in mind.

Flow: NestJS records the application event and durable notification work → pg-boss worker checks current eligibility → encrypted Web Push goes through the browser's push service → the PWA service worker displays a notification. Coordinate the event and job creation transactionally or through a durable outbox so a process failure cannot silently lose notification work.

### User experience and privacy

- Request permission contextually, such as after the first match, with an explicit Enable notifications action. Do not prompt on the first visit or repeatedly prompt after denial.
- Provide separate preferences for messages, matches, proposals, and reminders, plus conversation muting and quiet hours in the user's time zone.
- Default to generic lock-screen text such as “You have a new message.” Message previews are optional.
- Group bursts of chat messages, suppress notifications for already-read messages, and use foreground presence as a best-effort signal rather than a reliable delivery guarantee.
- Detect push support. Explain Home Screen installation when required on iOS/iPadOS, and keep core flows usable when installation or notification permission is unavailable.
- Notification clicks open the relevant conversation or game, fetch current data, and enforce authentication and authorization. Use validated same-origin destinations.

### Delivery and subscription lifecycle

- Recheck account status, blocking, match membership, notification preferences, and current event state before sending. Cancel or skip stale game reminders and proposals.
- Use bounded retries with backoff for transient failures, respect rate limits, and stop retrying invalid or expired subscriptions. Distinguish subscription expiration from credential/configuration errors.
- Set event-appropriate expiry times so delayed notifications do not advertise obsolete actions. Use stable notification identifiers and grouping tags to reduce duplicate displays; do not promise exactly-once delivery.
- Bind subscription registration and deletion to authenticated users. Detach subscriptions on logout/account changes to avoid sending another account's updates to a shared installation.
- Protect subscription endpoints and key material from public exposure and logs. Validate endpoints before server-side requests, including protections against requests to internal services.
- Track queue outcomes and provider responses without treating provider acceptance as proof of display or reading. Push remains a best-effort signal; PostgreSQL and the in-app history are authoritative.
- Use small, versioned payloads containing a notification ID, type, safe display text, and destination. Support older service workers throughout the agreed 30-day client compatibility window.
- Test permission denial/revocation, expired subscriptions, logout/account switching, duplicate jobs, blocked players, offline devices, notification clicks, and older service workers on real iOS and Android devices.

Browser push transport is an external dependency even though our sender is self-hosted. Payload encryption does not remove the provider's visibility into delivery metadata. Push approval does not approve unrelated hosted services.


## Versioning and backward compatibility

A cached PWA can reconnect after the backend has changed. Deployments must support a defined range of older clients instead of assuming every user updates immediately.

| Artifact | Policy | Reason |
| --- | --- | --- |
| Application release | Git tags such as `v1.2.0`; immutable container images identified by commit/digest | Reproducible deployments and identifiable rollback targets. |
| HTTP API | Begin at `/api/v1`; introduce a new major API version for breaking contracts | Frontend releases and backend contracts evolve at different rates. |
| Socket.IO protocol | Explicit payload contracts and a protocol-version/capability check at connection time | Older clients can remain connected or reconnect after deployment. |
| Database schema | Ordered SQL migrations reviewed and committed to Git | Every environment needs a reproducible schema history. |
| PWA caches and local data | Separate cache versions and local-data schema versions | Asset replacement and draft migration have different lifecycles. |
| Dependencies | Commit the lockfile, pin deployed images, and test upgrades in staging | Prevent unreviewed dependency changes between deployments. |

Within a supported API version, retain existing field names, meanings, and behavior. Prefer optional additions. Adding enum values can still break clients that assume a fixed list of values. Validate API inputs at runtime and maintain contract tests for supported older clients. Application version increments do not automatically require API version increments.

The agreed backward-compatibility window is 30 days after a client release is superseded. After that window, clients may be required to update; indefinite support is not promised. Security fixes may require an explicitly shortened window. Retire an API version only when its supported clients have been retired or migrated.

Provide an uncached compatibility endpoint exposing the minimum supported client and relevant protocol compatibility. Unsupported clients should receive an actionable update-required response or screen. Enforce compatibility for writes and socket connections where necessary; do not rely solely on a frontend banner. Offline clients learn about changed requirements only after reconnecting.

## Database migration policy

Use **expand → migrate → remove** for changes that affect existing data or running application versions:

1. Add the new schema while retaining structures needed by supported code.
2. Deploy transitional code that works with the expanded schema, including coordinated reads/writes where needed.
3. Backfill existing data in controlled, restartable batches and verify the result.
4. Switch reads and writes to the new representation.
5. Remove old structures only after compatibility and application rollback windows close.

For example, replacing free-text availability with weekly slots requires retaining the original values, defining how conversion works, and identifying records needing user correction. Do not assume all free text can be converted accurately.

Generate SQL with Drizzle where appropriate, review it, and apply it through one controlled migration step in the deployment process. Do not let every application replica independently run migrations at startup. Keep applied migrations immutable; correct them with a new migration. Avoid unreviewed schema synchronization in production.

Review lock duration, table scans, index creation, transaction boundaries, and load before applying changes to large tables. Not every database operation can or should be wrapped in a single transaction. Test against representative data in staging.

### Required migration plan

For each schema or contract change, record:

- Affected data, API contracts, socket events, local drafts, and queued job payloads.
- Compatible client and backend versions, including the previous deployment.
- Deployment order, transitional behavior, and any backfill.
- Expected locking, runtime, and downtime, if any.
- Validation checks and completion criteria.
- Application rollback and data recovery procedures.
- Conditions for removing deprecated fields or behavior.

Small additive changes need a short checklist. Destructive changes, major database upgrades, and incompatible authentication changes need a rehearsed plan. Workers must remain able to process existing queued payloads, or those jobs must be drained or migrated deliberately.

## PWA update and deployment policy

A new service worker may install while older pages remain open. Avoid unconditionally activating it and reloading in the middle of a user action.

- Present an update-available prompt and preserve drafts before a controlled reload.
- Keep compatible older assets accessible during the supported client window.
- Version and migrate local draft data without silently deleting it. Handle tabs still using an older local schema.
- For an unsupported client, preserve recoverable drafts and guide the user through updating before allowing incompatible operations.
- Test an older installed PWA against the new backend, including reconnecting chat and pending local data.

The normal release sequence is: validate in CI/staging, apply compatible expansion migrations, deploy backend/workers compatible with old clients, deploy the PWA, verify behavior, then complete backfills and later cleanup as separate controlled steps. Specific migration needs can change this order and must be documented.

## Rollback and recovery

Application rollback is safe only when the current database and queued work remain compatible with the previous application image. Prefer a compatible application rollback or a corrective forward migration for routine failures.

Do not assume destructive SQL migrations are reversible. Restoring a database backup may discard subsequent writes and is a disaster-recovery action, not the default deployment rollback. Test restores on separate infrastructure, including object storage recovery, before depending on backups.

Define operational recovery-time and acceptable-data-loss targets before production; those targets and the monitoring toolset remain to be selected. PostgreSQL major-version upgrades, authentication-schema upgrades, and storage upgrades require their own tested procedures rather than a blind container image replacement.

## References

- [Next.js installation and recommended defaults](https://nextjs.org/docs/app/getting-started/installation)
- [shadcn/ui introduction](https://ui.shadcn.com/docs)
- [Material UI overview](https://mui.com/material-ui/getting-started/)
- [NestJS WebSocket gateways](https://docs.nestjs.com/websockets/gateways)
- [PostGIS on PostgreSQL](https://postgis.net/documentation/)
- [Drizzle PostgreSQL access](https://orm.drizzle.team/docs/get-started-postgresql)
- [Drizzle migrations](https://orm.drizzle.team/docs/migrations)
- [Better Auth installation and database setup](https://better-auth.com/docs/installation)
- [Socket.IO delivery guarantees](https://socket.io/docs/v4/delivery-guarantees/)
- [pg-boss](https://github.com/timgit/pg-boss)
- [SeaweedFS](https://github.com/seaweedfs/seaweedfs)
- [Postfix configuration](https://www.postfix.org/postconf.5.html)
- [Docker Compose in production](https://docs.docker.com/compose/how-tos/production/)
- [Caddy automatic HTTPS](https://caddyserver.com/docs/automatic-https)
- [pgBackRest](https://pgbackrest.org/)
- [Service worker lifecycle](https://web.dev/articles/service-worker-lifecycle)
- [Node.js web-push library](https://github.com/web-push-libs/web-push)
- [Web Push notification best practices](https://developer.mozilla.org/en-US/docs/Web/API/Push_API/Best_Practices)
- [Apple Web Push support](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers)

- [Vazirmatn on Google Fonts](https://fonts.google.com/specimen/Vazirmatn)

## Workspace bootstrap

Use pnpm 10.30.3 with Node 24 as the project default. The workspace separates `apps/web`, `apps/api`, `apps/worker`, `packages/database`, and `packages/contracts`. Direct dependency versions are pinned and locked. Keep TypeScript at 6.0.3 until the Nest CLI supports the newer compiler API; validate compiler upgrades against all workspace packages. Subsequent installs use the committed frozen lockfile. Native service provisioning is separate from application library installation.
