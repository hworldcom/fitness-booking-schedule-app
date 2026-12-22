# MovX Club

**Find a coach. Pick a time. Request your session.**

> **Work tracking has moved to [Linear, team MOV](https://linear.app/movx/team/MOV/all).** Open tickets and coordination projects live there; historical Markdown records are preserved in the private [MovX work-record archive](https://github.com/hworldcom/movx-work-records). See the [work-record guide](docs/work-records.md) for lookup and recovery, and [AGENTS.md](AGENTS.md#ticket-before-implementation) for contributor rules and [ticket categories](AGENTS.md#ticket-categories).

MovX Club is a focused scheduling application for martial-arts athletes and coaches. Guests discover fictional coaches and real published availability. Email-authenticated athletes request one capacity-one private session, and the coach confirms one athlete before a booking exists. Coaches manage their public profile, training locations, location-aware recurring one-hour availability, request queue and booked schedule.

The delivered application includes private scheduling and the public/athlete group-session interface. The [group-training contract](docs/mvp-spec.md#15-group-training-and-events) is coordinated under [COR0021](https://linear.app/movx/project/cor0021-group-training-and-events-2016a57cc510). [DEV0240](https://github.com/hworldcom/movx-work-records/blob/b49f60b2454b3de9345c395acbc08f324bcdabb3/originals/tickets/archive/frontend/DEV0240-add-group-event-discovery-and-joining.md) delivers Events discovery, direct seat registration/withdrawal and private Group sessions history with local browser validation. [DEV0239](https://github.com/hworldcom/movx-work-records/blob/b49f60b2454b3de9345c395acbc08f324bcdabb3/originals/tickets/archive/frontend/DEV0239-add-coach-group-session-management.md) delivers coach Events draft management/publication, private roster and manual decisions with real hosted-dev browser validation. DEV0241 remains the final combined rehearsal; deployment is separate. This repository excludes blockchain, wallets, passes, credits, in-app payments, group funding and social/feed behavior. Completed SQL history is preserved in an immutable archive with an equivalent baseline for fresh databases; see [database baseline and existing-environment guidance](supabase/README.md#migration-baseline-and-history). Dedicated excluded-product documents and evidence were pruned under [DEV0225](https://github.com/hworldcom/movx-work-records/blob/b49f60b2454b3de9345c395acbc08f324bcdabb3/originals/tickets/archive/organisatory/DEV0225-remove-blockchain-historical-evidence.md); retained scheduling and contributor records remain historical context. The separate [fitness-booking-social-app](https://github.com/hworldcom/fitness-booking-social-app) repository preserves the Solana hackathon product.

The [calendar and effective-availability extension](docs/mvp-spec.md#18-coach-calendar-and-effective-availability) is complete under [COR0023](https://github.com/hworldcom/movx-work-records/blob/b49f60b2454b3de9345c395acbc08f324bcdabb3/originals/tickets/archive/organisatory/COR0023-coach-calendar-and-availability.md): mixed calendar, weekly/date editing, thirty-date public requests and the real combined hosted-dev rehearsal. Completion does not imply UAT/production deployment; response-time limitations are recorded in DEV0256.

Reusable session types and duration-aware booking are specified in [section 18.6](docs/mvp-spec.md#186-session-types-and-flexible-bookings), with implementation and validation tracked in [COR0029](https://github.com/hworldcom/movx-work-records/blob/b49f60b2454b3de9345c395acbc08f324bcdabb3/originals/tickets/archive/organisatory/COR0029-session-types-and-flexible-bookings.md). Existing coaches can open **Schedule → Session types** and explicitly create their offerings or add the two defaults; startup never fills an existing coach's catalog. Hosted rollout is separate.

Start with the [MVP specification](docs/mvp-spec.md), the single current product contract. The scheduling-product split is recorded by completed [COR0011](https://github.com/hworldcom/movx-work-records/blob/b49f60b2454b3de9345c395acbc08f324bcdabb3/originals/tickets/archive/organisatory/COR0011-scheduling-only-product.md); hosted deployment and rehearsal remain separate operational work.

## Repository guide

| Location                                                 | Responsibility                                             |
| -------------------------------------------------------- | ---------------------------------------------------------- |
| [docs/mvp-spec.md](docs/mvp-spec.md)                     | Current scheduling behavior and delivery contract.         |
| [AGENTS.md](AGENTS.md)                                   | Contributor workflow, ticket, validation and commit rules. |
| [docs/work-records.md](docs/work-records.md)             | Linear workflow and private historical record archive.     |
| [Architecture navigation](docs/architecture/overview.md) | Source layers, feature entry points and focused checks.    |
| [supabase/README.md](supabase/README.md)                 | Local database and hosted migration operations.            |

Keep build/startup tools and documented validation scripts in `scripts/`. Generated screenshots, logs and scratch source copies belong in ignored `test-results/` or `work/`, outside Git. [MOV-297](https://linear.app/movx/issue/MOV-297/remove-unused-rehearsal-tools-and-archive-local-generated-artifacts) records the private external archive and verified manifest for historical artifacts and release recovery bundles. Retired manual audit helpers remain recoverable from Git history.

Google sign-in activation and remaining live checks: [provider setup](docs/google-auth-setup.md).
Optional Google Calendar connection and separately enabled confirmed-booking export: [setup and recovery](docs/google-calendar-setup.md). Export requires its additive SQL, restricted worker login and explicit server activation; it is initially off for every account. Google busy-time access remains separate work.

## Current foundation

The [AI assistant contract](docs/mvp-spec.md#24-ai-assistant) was established under [MOV-302](https://linear.app/movx/issue/MOV-302), with later model/access/budget amendments and runtime owned by [MOV-303](https://linear.app/movx/issue/MOV-303); see [source and ownership discovery](docs/architecture/feature-map.md#ai-assistant). Browser-first coach setup follows chat, then voice. Earlier UAT pilots used selected Premium coaches. The current Assistant supports enrolled customer and coach accounts in enabled environments. The selected model is OpenAI `gpt-6-luna`, behind an application-owned adapter boundary for future providers. The historical Premium SQL foundation is delivered under MOV-315; the shared EUR5 monthly budget SQL foundation including VAT/currency/payment fees is delivered under MOV-316 (disabled until a verified cost policy and single paid environment are configured), with first-account assignment under MOV-317. The verified first local account now has premium access under MOV-317; coach eligibility and hosted assignment remain separate. The disabled shared backend and server configuration are implemented under MOV-303; MOV-304 supplies Stage 1 tools and the responsive chat interface, with MOV-322 durable command recovery. See [setup and validation](docs/assistant-setup.md). Conversations stay in current-tab memory and clear on reload/tab close; saved chats/cross-chat memory are outside this release. No AI credentials are required for offline tests. Run `npm run test:premium-ai-access-db` for real restricted SQL tests in disposable fresh/upgrade databases on Docker55322 (Node24 and locked dependencies required). Run serially with other database rehearsals and keep local application traffic idle for preservation checks. It checks owner grant/revoke, identity/role isolation, retries/concurrency, immutable audit, rollback and unchanged retained records/roles; it grants no retained account and calls no provider. See [SQL setup and recovery](supabase/README.md#premium-ai-access).

`npm run test:ai-budget-db` validates the [shared AI budget SQL authority](supabase/README.md#shared-ai-budget) in exact disposable fresh/upgrade databases on Docker55322, with Node24 and locked dependencies. It covers concurrent accounts, conservative EUR arithmetic, policy/authority fencing, unknown charges, duplicate settlement, month boundaries and preservation. Run serially with other SQL rehearsals and keep local traffic idle. No provider credentials, live pricing or paid calls are used.

The 12 December USD API-usage amendment is [MOV-376](https://linear.app/movx/issue/MOV-376): US$5 shared monthly API usage, fees excluded, with preserved EUR history and explicit owner activation. `npm run test:ai-usd-budget-db` rehearses its additive SQL in owned Docker55322 fixtures; `npm run assistant:usage -- --target shared --month 2026-12` reads owner-only USD estimates after activation. See [setup/activation](docs/assistant-setup.md#usd-usage-accounting-mov-376).

Signed-in customer and coach access is covered by [Assistant account access](docs/assistant-setup.md#assistant-account-access-mov-415-and-mov-414). Run `npm run test:ai-usd-budget-db -- --account-access` for isolated admission, issuer and coach-journal checks on the existing USD-cap authority.

Stage 1 chat checks are `npm run test:assistant-chat-ui` (production UI with API fixtures, Chrome/free3214), `npm run test:assistant-coach-commands-db` (owned Docker55322 fresh/upgrade SQL, serial) and `npm run test:assistant-stage-one-integration` (owned Supabase/Auth/API/SQL/browser/Mailpit project, mocked model; free55421/55422/55424/3169). All need Node24 and locked dependencies. The interface is a desktop header/right panel and mobile floating/full-screen assistant; conversation lives only in the current tab, while canonical pending-command recovery survives reload independently. See [Stage 1 setup and evidence boundaries](docs/assistant-setup.md#stage-1-browser-chat-and-commands). No paid activation or retained migration follows from running these tests.
Voice parity remains in progress under MOV-305. MOV-368 makes the main microphone a per-message composer: Stop creates editable text; Send transcribes and submits once; the30second cap requires review. MOV-369 gives the existing automatic Start conversation a separate round voice button beside the composer, with a compact bottom control bar while chat/results remain visible. MOV-360 supplies the optional Start conversation with automatic sending after a pause and concise spoken replies, plus Mute/Resume/Interrupt/typing/End. MOV-365 adds local speech-aware detection, Send now for noisy rooms, and editable transcript recovery at the30second cap before explicit Send. MOV-366 adds a spoken greeting, paused empty-input recovery and specific shared-budget/fallback guidance; fixed cues use the same budgeted OpenAI/device playback path without a chat/tool turn. `npm run prepare:voice` prepares pinned same-origin model/worklet/WASM assets automatically during dev/build setup; detection adds no paid AI call. It reuses completed-file transcription and verified generated/device playback; realtime streaming and natural interruptions follow under MOV-361–MOV-363. See the [interaction contract](docs/mvp-spec.md#242-browser-entry-and-interaction). Duration-priced transcription must share the existing cap through MOV-340. Run `npm run test:ai-audio-budget-db` for the isolated shared text/audio SQL prerequisite (Node24/Docker55322, serial, idle retained traffic); see [setup and recovery](supabase/README.md#recorded-audio-budget-mov-340). Run `npm run test:assistant-voice-ui` for synthetic microphone/codec and device-playback UI checks on free3214; `npm run test:assistant-voice-integration` uses a disposable Auth/API/SQL stack on free55421/55422/55424/3169 and mocked provider wires to exercise all 13 tools with reviewed transcribed input. Chrome/locked dependencies are required; run integration serially with retained traffic idle. These checks do not establish physical microphone/iOS Safari or live speech quality. Source installation enables no paid voice policy.

For the owner-selected shared UAT/local AI pilot, use [the explicit hosted-dev configuration and restart command](docs/assistant-setup.md#shared-uat-and-local-assistant-mov-342). It shares UAT records and one EUR5 budget; ordinary local startup retains the separate Docker dataset.

`npm run test:ai-budget-terms-db` validates MOV-319’s worker-only policy proof; `npm run test:assistant-db` validates the real restricted runtime budget ports with mocked provider HTTP. Run these owned Docker55322 rehearsals serially. `npm run test:assistant-integration` adds real browser password/Auth-cookie/API and canonical SQL recovery in a separate owned Supabase project with only local Mailpit/provider wire fixtures; see [setup/prerequisites and cleanup](docs/assistant-setup.md#validation-and-recovery). The default assistant API stays disabled, with no paid provider activation; [runtime setup](docs/assistant-setup.md) distinguishes fixture/SQL proof from live acceptance.

`npm run test:coach-location-commands-db` validates MOV-318's additive location command/recovery SQL in exact disposable fresh/upgrade databases. It preserves existing location functions and ordinary editing while proving retry, concurrency, authorization and immutable receipts. Run serially on Docker55322 with Node24, locked dependencies and idle local traffic; see [location commands and cleanup](supabase/README.md#recoverable-coach-location-commands). It never logs in as or edits a retained demo coach. Stage1 location tools remain MOV-304.

`npm run premium-ai:manage -- --help` describes MOV-317's explicit owner-only premium grant/revoke CLI. Default is a read-only exact-account inspection, with target/identity/revision confirmation required to apply; [operator setup and recovery](docs/premium-ai-operations.md) distinguishes historical command recovery from current premium/coach eligibility. `npm run test:premium-ai-operator` validates the workflow in a disposable real Auth/SQL stack with local Mailpit. MOV-320 installed only315's schema locally with private backup/restore/rollback/preservation proof; `npm run premium-ai:local-schema -- --check` inspects that narrow installation. No provider activation or hosted grant follows from either command.

Delivered reusable foundations include:

- a responsive Next.js application shell and native Vercel build;
- local/hosted Supabase PostgreSQL with a server-only database boundary;
- password registration/login with confirmed email, verified password setup/recovery, protected profiles and separate athlete/coach onboarding (local delivery; hosted readiness remains under DEV0286);
- platform-reviewed coach applications with verified or demo trust labels;
- owner-scoped coach profiles with multiple provider-neutral training locations, one active primary base and safe deactivation;
- list-first coach discovery with an OpenFreeMap-backed interactive map;
- location-bound recurring one-hour availability, deterministic dated occurrences and a responsive compatibility calendar pending its location selector.

Direct scheduling-only booking and runtime cleanup were delivered under COR0011. The approval-only request lifecycle, separate coach/athlete interfaces and atomic conversion of one accepted request into the confirmed booking are delivered under completed [COR0016](https://github.com/hworldcom/movx-work-records/blob/b49f60b2454b3de9345c395acbc08f324bcdabb3/originals/tickets/archive/organisatory/COR0016-coach-confirmed-booking-requests.md). The former membership, wallet, payment, group-event and social features are not current product surfaces.

The delivered contract permits multiple coach training locations, one coach-selected primary Explore marker and actual-location availability assignments. Profile location management, the location-aware calendar and primary-marker discovery are integrated under completed [COR0014](https://github.com/hworldcom/movx-work-records/blob/b49f60b2454b3de9345c395acbc08f324bcdabb3/originals/tickets/archive/organisatory/COR0014-multi-location-coach-scheduling.md).

## Run locally

Prerequisites are Node.js 24.21.0 LTS and npm 11. The supported Node range is recorded in `package.json` and `.nvmrc`.

### Local Supabase (default)

The optional booking history preview is at [localhost:3100/sessions/preview?view=past](http://localhost:3100/sessions/preview?view=past). It uses your existing signed-in account and separates Upcoming, Past sessions and Booking requests, with **Session & notes** links. It does not replace the current layout or populate demonstration sessions. See the [preview contract](docs/mvp-spec.md#21-athlete-training-calendar-and-private-activity-logs) and [feature map](docs/architecture/feature-map.md#athlete-training-calendar) for its checks.

Start Docker, then run:

```sh
nvm use
npm ci
npm run dev
```

`npm run dev`, `dev:local` and `dev:docker` start the local Supabase PostgreSQL, Auth, Storage and Mailpit services, apply pending local migrations, prepare the restricted application login, preserve/provision `hoang@users.movx.test`, and launch the application while preserving existing demo-coach data. Demo accounts on a fresh installation use the explicit setup command below. The app opens at [localhost:3100](http://localhost:3100); captured sign-in email is available in [Mailpit](http://127.0.0.1:55324).

The fresh Docker project is `movx-club-local`. Initial image downloads and database initialization can take several minutes. First startup builds its database from the accepted baseline/forward migrations and seed; later startups preserve its data and apply only pending migrations. The older `fitness-booking-social-app` database/upload volumes remain separate and untouched. Their optional historical transition remains [DEV0232](https://linear.app/movx/issue/MOV-50/dev0232-restore-local-migration-continuity-on-main).

No environment file is required for local database/Auth access. The launcher injects loopback settings before Next.js reads dotenv files, so the existing hosted `.env.development.local` does not select the local application's database. Optional map search settings may still come from ignored environment files. Local startup never falls back to hosted dev.

```sh
npm run dev -- --check
npm run dev -- --setup-only
```

`--check` validates the local project/ports without starting services. `--setup-only` prepares local services/accounts without starting Next.js. Press `Ctrl-C` to stop Next.js; the local services remain available until `npm run db:stop`. Database integration commands and explicit disposable resets are described in [the database guide](supabase/README.md#local-development-and-database-tests).

### Booking site import

Approved and demo coaches can start from public website metadata through **Create booking site**. No provider key is needed for website import. The review pairs editable fields with a private booking page preview. Coaches can replace or remove the logo and cover in a shared photo editor and carry the reviewed details into their private draft.

Choose **Import from your links** to open separate **Website** and **Instagram** fields, or **Start from scratch** for guided manual entry. Enter either link or both. Website data takes priority and Instagram fills gaps. Instagram accepts a handle such as `@yourstudio` or a profile link. **Edit step by step** opens the same guide with the reviewed import values. After the coach profile exists, use **Save logo** and **Save cover photo** in their editing panels. Confirm the suggested address in the venue picker before using it for bookings.

Use **Draft with AI** in the description editor to generate an editable suggestion. The [existing AI pilot and monthly usage cap](docs/assistant-setup.md#booking-site-description-drafts-mov-409) apply. Manual description editing is available in every environment.

Instagram requires [Meta Business Discovery](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-facebook-login/business-discovery), a linked Instagram professional account and an approved app-user token with the required permissions. In the target environment, set `MOVX_INSTAGRAM_DISCOVERY_ACCOUNT_ID`, `MOVX_INSTAGRAM_DISCOVERY_TOKEN` and the app’s supported `MOVX_INSTAGRAM_GRAPH_VERSION` on the server. Keep the token out of public settings and logs. Without the configuration, website import and manual editing are still available.

### Hosted dev (explicit)

UAT/test uses the hosted dev project; production uses its separate hosted project. For deliberate local integration checks against hosted dev, follow [hosted environment setup](supabase/README.md#separate-hosted-environments). If needed, create the ignored settings file without replacing existing credentials:

```sh
cp -n .env.development.local.example .env.development.local
npm run dev:hosted
```

Fill the placeholder values before startup. `dev:hosted` validates the dev project, dedicated runtime login and localhost origin. It starts no Docker services and performs no migrations or broad database seed. It launches the application without demo provisioning or administrative account-setup credentials. Existing demo accounts and content are preserved. Missing or wrong hosted settings fail without a fallback. An existing app process keeps its target until restarted. UAT is `https://uat.movx.club`; production launched at `https://movx.club` on 26 October 2026 using the independent, initially empty production database. See [production configuration and limits](supabase/README.md#initial-production-launch-26-october-2026) and the [MOV-114 release record](https://linear.app/movx/issue/MOV-114/deploy-the-empty-isolated-production-site-and-retire-the-staging). Environment preparation remains recorded in [COR0026](https://linear.app/movx/project/cor0026-separate-hosted-dev-and-production-3f1af9cfd4fb).

For a configuration-free production-mode public preview:

```sh
npm run build
npm run start
```

The preview uses [localhost:3100](http://localhost:3100). Development compiles routes on demand; a production build is appropriate for performance review. An independently started production server needs explicit database/Auth settings for signed-in behavior; the local launcher's settings exist only in its child process.

### Individual group approval validation

MOV-77 adds individual athlete approval separately from event confirmation. Run `npm run test:group-approvals-db` with the retained local Docker stack available. It creates uniquely named fresh/upgrade scratch databases, checks preservation of unregistered published events and refusal of active/resolved registration history, runs approval/capacity/deadline/authorization/concurrency and group scheduling/type regressions, then removes only its databases and verifies retained app/Auth-user/Storage hashes. No retained migration or seed is run. Database rehearsals run sequentially.

`npm run test:group-approvals-integration` runs the current production application with real browser/password Auth and restricted SQL in a completely disposable Supabase project. It requires local Docker/Chrome/dependencies and free ports 55420–55429/3169. It verifies actual coach publication, two pending seats, approved-only confirmation, per-athlete decisions, declined/rejoin/cancellation/privacy/mobile/keyboard/recovery behavior, then stops only its recorded project with `--no-backup` and verifies retained hashes. Private logs/screenshots/recovery metadata are under ignored `test-results/group-approvals-integration/<tag>`. Add `-- --diagnose-storage` for redacted fresh-service diagnostics and an extra readiness window during initial Storage migrations; the rehearsal still requires every service to be healthy before acceptance checks. It also runs tests/lint/typecheck/format/default production build in a clean source copy. No external emails, UAT or production deployment is included.

Current group consumers require `20261024000100_group_registration_approvals.sql`; do not use older migration-cutoff rehearsals as proof of this feature. The forward migration refuses existing published group inventory/registration history instead of inferring approval; read [database rollout/recovery](supabase/README.md#individual-group-registration-approval) before installing it on an existing target.

### Group notification validation

MOV-86 extends the existing sender, worker and bell to canonical group lifecycle events. `npm run test:group-notifications-db` checks fresh/upgrade preservation, exact recipient/coach-summary counts, approval versus event states, concurrency/retries, v1/v2 isolation, worker recovery and real loopback Mailpit receipts in owned scratch databases. Docker PostgreSQL and Mailpit55324 must be available; run database rehearsals sequentially. `npm run test:group-notifications-integration -- --diagnose-storage` checks the unchanged production app with real Auth/browser/SQL, group bell and cron-handler delivery in its own disposable stack (ports55420–55429/3169), including clean-source checks and exact retained-data/fixture cleanup. Neither installs SQL on retained environments or sends external email. See [group notification setup/recovery](supabase/README.md#group-notification-extension).

### Public coach social links and languages

Coach website content includes an explicit personal website, public Instagram/Facebook/LinkedIn links with local platform icons, and languages spoken. The four generic website/other links remain separate. Application contacts stay private. Run `npm run test:coach-socials-languages-db` for isolated current-chain fresh/upgrade SQL, and `npm run test:coach-media-integration -- --profile-editor --diagnose-storage` for real owner/public browser editing at desktop/mobile. Read [prerequisites, privacy and migration recovery](supabase/README.md#public-coach-socials-and-languages) first; neither command changes retained local or hosted data.

### Coach application email validation

Instagram application profile URLs may begin with underscores, for example `https://www.instagram.com/_real__h`. Run `node scripts/rehearse-coach-application-instagram-database.mjs` for the matching validator/forward-SQL fresh and populated-upgrade checks; see [rollout and compatible-reader recovery](supabase/README.md#coach-application-staff-email).

Applications require a contact phone with country code; Instagram, Facebook and LinkedIn HTTPS profile links are optional. These are private review contacts, included in the staff email and separate from public website links. The SQL and browser checks below cover contact validation, ownership, atomic saves, conflicting edits, legacy jobs and submission snapshots. Contact-aware releases also need the [contact migration and rollout guidance](supabase/README.md#coach-application-staff-email).

For coach application staff alerts, run `npm run test:coach-application-emails-db` with local Docker PostgreSQL and Mailpit55324. It uses fresh/upgrade scratch databases, verifies first completed submission and explicit resubmission, privacy/retry behavior and actual local capture to `hello@movx.club`, then removes its exact fixtures and verifies retained hashes. `npm run test:notifications-integration` also checks the actual application form, cron and captured staff receipts in its disposable stack. See [staff-email rollout and recovery](supabase/README.md#coach-application-staff-email); no hosted installation or external send is implied.

### Registration staff email validation

New account registrations queue a staff email to `hello@movx.club` immediately, before verification or profile completion; unverified signup addresses are labelled explicitly. Existing registrations are not backfilled, and confirmation/login/profile setup do not send another signup alert. Run `npm run test:registration-emails-db` for isolated fresh/upgrade SQL, authority/concurrency/recovery and registration regression. Run `npm run test:registration-emails-integration` for the actual signup → cron → local Mailpit journey and existing notification regression, using Node24, Docker and Chrome. Read [prerequisites and SQL-before-worker rollout/recovery](supabase/README.md#registration-staff-email) first. These commands preserve retained data and send no external mail; hosted activation remains separate.

The separate admin app also provides **Users** with current email verification, profile completion and both staff-email states (MOV-176). First email verification queues its own notice; existing already-verified accounts receive no historical mail. Run `npm run test:verification-admin-db` for isolated SQL/staff/worker checks and `MOVX_ADMIN_SOURCE=/absolute/path/to/movx-admin npm run test:registration-admin-integration` for both apps, actual email proof/two local staff receipts and authorized/error/mobile/keyboard Users journeys. See [verification/admin installation and recovery](supabase/README.md#verification-alerts-and-admin-users). Both November 6 migrations must precede worker version 9 and the new admin consumer; production rollout remains separate.

### Session-type validation

Run `npm run test:coach-events-ui` for group Save draft/Submit, real Server Actions with fictional owner persistence, partial failure/lost-response recovery, responsive/keyboard and no-JavaScript submission (free3139). `node scripts/rehearse-availability-editor-ui.mjs` additionally checks copy, overlapping hours, stale/inactive/access errors and unsaved navigation (free3137). Fixtures establish UI/orchestration behavior; live Auth/SQL/provider delivery is separate.

`npm run test:athlete-booking-notifications-db` validates future athlete confirmation/cancellation/rescheduling bell entries in owned fresh/upgrade databases, including no backfill, versions1–4 read isolation, recipient/actor privacy, mixed paging/read-all, concurrency/retries and unchanged email states. Requires Node24, installed dependencies and Docker55322 for read-only retained infrastructure; run database rehearsals serially. It removes only its own databases/logins and verifies retained row/role fingerprints. Actual Auth/browser/API/worker/Mailpit and responsive/keyboard checks use `npm run test:booking-rescheduling-integration` and `npm run test:notifications-ui`; see [SQL and recovery](supabase/README.md#athlete-booking-bell-notifications).

`npm run test:working-hours-db` validates explicit coach rescheduling outside saved working hours in owned fresh/upgrade local databases, including review without writes, unchecked/forged confirmations, successive changes, exact/concurrent retries and unchanged public/regular availability. It requires Node24, installed dependencies and the retained Docker55322 container for read-only infrastructure; it removes only its own databases/logins and verifies retained row/role hashes. See [SQL and recovery](supabase/README.md#coach-working-hours-rescheduling-confirmation).

`npm run test:booking-rescheduling-integration` runs the athlete’s public booking and the coach’s acceptance in the browser, checks that Save availability retains an existing booking, then tests an explicit Sunday 10:00 → 11:00 change, original booking/request/plan retention, stale/unauthorized/out-of-hours rejection, exact retry after a committed response is lost, both participants' reloads and one locally captured change email per participant. The editor saves directly. Outside-hours rescheduling uses a server fit check and a warning, without a human Review stage or checkbox. Save shows focused progress, errors and exact-retry/reload controls near the booking details, with fifteen-second request/body and follow-up-read limits. The test checks these before automation can scroll controls, plus desktop, 375px and 320px layouts, stalled committed responses, failed refresh, ordinary Save, mobile hit targets, coach Calendar, athlete My bookings and late-response fencing. Focused transport tests: `node --import tsx --test tests/booking-save.test.ts`. Use Node 24.21.x, locked dependencies, Docker, Chrome and free ports 55421/55422/55424/3169. The notification harness builds a clean source copy and creates its own disposable Supabase project, accounts and mail capture, then removes that exact project and verifies retained app/Auth/Storage hashes. It performs no production reschedule or external email send. To also run the existing five-minute message regression, use `node scripts/rehearse-notifications-integration.mjs --booking-rescheduling`.

Coach session-detail loading reuses the server-authorized booking summary; notes and edit options load independently, and edit options omit participant lists. For controlled before/after measurements and account/error/mobile regressions, run `node scripts/rehearse-notifications-ui.mjs --booking-load-baseline` and then `node scripts/rehearse-notifications-ui.mjs --booking-load-performance` sequentially (Node 24.21.x, locked dependencies, Chrome, free port 3168). These use the actual page/services/editor with fictional Auth/SQL interfaces, not retained data or live Auth. The baseline requires commit `75fa0fe` in local Git history. Standard unit/server coverage includes `tests/server/booking-loading.test.ts`.

The shared coach booking time picker uses visible 00–23 hour and 00/15/30/45 minute buttons, native keyboard selection and a Berlin date/time summary. Apply selects a time locally; Schedule/Save submits the booking. Run `node scripts/rehearse-notifications-ui.mjs --manual-client-booking --booking-start-picker` with Node 24.21.x, locked dependencies, Chrome and free port 3168 for isolated connected/external scheduling and picker checks at desktop, mobile and landscape sizes. This uses explicit Auth/API fixtures and performs no database or hosted writes.

With local Supabase running and dependencies installed, run the isolated schema/booking rehearsal:

```sh
node scripts/rehearse-typed-sessions-database.mjs
```

It creates disposable fresh and upgrade databases, checks retained-row fingerprints and legacy compatibility, exercises type management/private bookings/group integration, and removes its own databases afterward. It does not reset or seed the retained application database. [DEV0346](https://github.com/hworldcom/movx-work-records/blob/b49f60b2454b3de9345c395acbc08f324bcdabb3/originals/tickets/archive/backend/DEV0346-rehearse-session-types-and-flexible-bookings.md) records the separate browser-copy setup and final evidence.

Run `node scripts/rehearse-session-week-database.mjs` for the private-time candidate optimization and weekly query budgets. It creates fresh/upgrade scratch databases, compares the original and optimized generators over empty/populated schedules and all thirty dates, checks migration row/function preservation and lock cancellation, then removes only those scratch databases. It never migrates the retained local or hosted database.

Run `node scripts/rehearse-public-coach-schedule-ui.mjs --production` for the [seven-day booking refinement](docs/mvp-spec.md#196-cards-username-urls-and-scheduling-compatibility). It builds an isolated source copy and checks typed/legacy booking with explicit interface fixtures, without environment files, real accounts or database writes. Add `--serve` to keep its loopback review server on port 3199 after the checks; enter `cleanup` to stop it and remove only its temporary checkout. Set `PUBLIC_SCHEDULE_UI_PORT` to another unused port from 3100–3999 if necessary. The normal application routes and Auth checks are not replaced outside that temporary copy.

Run `node scripts/rehearse-profile-edit-canvas-ui.mjs` for the profile-shaped owner editor with saved preview and calendar handoff. It needs installed dependencies, Chrome and free port 3189; it renders actual components in an isolated Next app with fictional session/actor and intercepted API/action transport, checks seven widths, keyboard, draft/save/recovery/privacy behavior and removes its temporary copy afterward. Evidence is under `test-results/profile-edit-canvas/`. It uses no environment files or retained records and does not establish live Auth/SQL/Storage/Mux authority.

Run `npm run test:coach-media-integration -- --profile-editor --diagnose-storage` for production profile-editing journeys with real password Auth, restricted SQL and stored image bytes. It extends the existing disposable media rehearsal with profile/content/rate saves, two-tab conflicts and lost-response recovery, banner/portrait/private-avatar separation, URL consent/visibility, location updates, real calendar navigation and seven-width keyboard checks, then runs the existing photo/media suite. It needs Docker, Chrome, locked dependencies and free ports 55421/55422/55424/3169. It builds a clean source copy, removes only its recorded Supabase project/volumes, and compares retained application/Auth-user/Storage fingerprints. Evidence is under `test-results/profile-edit-integration/<tag>/`; it does not call live Mux or deploy changes.

For the accepted-request rescheduling regression, run `node scripts/rehearse-request-booking-rescheduling-database.mjs`. It checks the current migration chain in fresh and upgrade scratch databases, including an accepted request created before the fix, exact retained-row hashes and existing typed/legacy suites, then removes its own databases. It never migrates or resets the retained local or hosted database.

### Profile picture compatibility validation

Run `npm run test:profile-images-compatibility` for actual Chrome/WebKit encoders, shared uploader and both upload routes through real Sharp canonicalization at1440/375/320px with keyboard/error/prior-image checks. Requires Node24, locked dependencies, installed Chrome and Playwright WebKit, and free port3204. It uses an owned temporary app, fictional actor and memory persistence; no retained/hosted Auth, SQL, Storage or email. Logs/screenshots are ignored under `test-results/mov259/browser`. Focused checks: `node --import tsx --test tests/profile-images.test.ts tests/profile-image-browser-normalization.test.ts` and `node --import tsx --conditions=react-server --test tests/server/profile-image-normalization.test.ts tests/server/profile-image-upload-request.test.ts tests/server/profile-image-storage.test.ts`. Input stays8MiB, prepared JPEG/PNG/WebP and stored WebP stay512KiB/512×512. Release server decoder/transport acceptance before or with new clients; preserve decoder compatibility on rollback. Real iPhone hardware and hosted Auth/Storage certification are separate.

### Connection request history validation

Previous connection requests shows the latest ended request once per coach–athlete pair, with its original date, even after reconnection. Current pending/accepted consent remains separate. Run `npm run test:connection-history-db` for owned fresh/populated/rollback SQL and permission/paging checks (Node24/Docker55322); `node scripts/rehearse-connection-profile-links-ui.mjs` verifies dates, reconnection, keyboard and mobile/error behavior with isolated UI fixtures (Chrome/free3199). [Installation/recovery](supabase/README.md#latest-connection-request-cards) keeps all underlying attempts and notifications. Local validation does not deploy SQL.

### Connection request notification validation

New incoming connection requests alert their recipient in the bell, for coaches and athletes; no email is sent. Run `npm run test:connection-request-notifications-db` for isolated fresh/populated migration, no-backfill/rollback, restricted send/read/version/privacy/concurrency and preservation checks (Node24/Docker55322; serial SQL rehearsal; retained app stopped). Run `npm run test:notifications-ui` for the shared bell’s desktop/mobile, keyboard, recipient links and explicit read/error behavior (Chrome/free3168; Auth/API fixtures). See [installation/recovery](supabase/README.md#connection-request-bell-notifications); local validation does not install retained or hosted SQL.

### Manual client booking validation

Manual coach bookings for connected and external clients need no saved Availability. Public athlete booking still uses working hours; existing rescheduling retains its outside-hours acknowledgement. Run `npm run test:manual-client-booking-db` for isolated SQL authority, fresh/populated migration, rollback, concurrency and preservation checks (Node24, Docker55322; serial DB rehearsal; retained app stopped). Run `node scripts/rehearse-notifications-ui.mjs --manual-client-booking` for the mounted new-booking form at desktop/mobile widths, keyboard, review/confirm and error/retry behavior (Chrome, free3168; explicit fixtures only). See [SQL setup and recovery](supabase/README.md#manual-client-creation-without-working-hours); these checks do not install retained or hosted SQL.

### Events banners and directory validation

Group-session banners, public card fallbacks, cursor Load more and the loaded-session venue map follow [the Events contract](docs/mvp-spec.md#151-confirmed-choices-and-implementation-defaults). The local launcher applies the additive event-banner migration while preserving existing sessions; hosted rollout is separate. Coaches add an optional event image from a saved group session’s detail or draft editor.

`node scripts/rehearse-event-banners-database.mjs` proves fresh/upgrade media boundaries in disposable databases. With local Supabase running, `node --import tsx --conditions=react-server scripts/rehearse-local-event-directory.ts` starts a separate preview on port 3158 with newly tagged temporary coaches, sessions and synthetic images for native browser checks. It prints fixture-only sign-in details and accepts `cleanup` on stdin to remove its own records and stop its preview; it never provisions or changes retained accounts. See [DEV0358](https://linear.app/movx/issue/MOV-47/dev0358-redesign-events-cards-and-map) for required checks and evidence.

## Local registration and sign-in

Public browsing does not require sign-in. Normal development uses local Supabase Auth and captures email in Mailpit:

```sh
npm run dev
```

The local launcher reads the local public `API_URL` and `PUBLISHABLE_KEY` (or legacy `ANON_KEY`) internally, injects loopback settings for that process and does not print or persist private CLI status values. Keep the shared hosted-dev file unchanged; never copy local test or service-role/secret keys into it.

Open `/register` to create an email/password account, open the captured confirmation email in the same browser and choose a unique username, private full name and display name. You can then add an optional private account picture or choose **Do this later**; it remains editable from personal Profile. Returning users use `/sign-in`; existing passwordless accounts use **Forgot password?** to set a password on the same account. Read confirmation/reset messages from local Mailpit at [127.0.0.1:55324](http://127.0.0.1:55324). **Forgot password?** sends the password reset/setup email. After changing a password, sign in again on your devices. Google is truthfully unavailable until DEV0287 configures and proves it. See [Auth rollout and recovery](supabase/README.md#password-authentication-rollout) before using these flows on hosted dev. `Find a coach` continues as an athlete; `Become a coach` submits a coach application on the same account. Applicants may prepare a hidden coach profile, but only platform-approved coaches may publish or manage availability.

Password reset links support requesting on a computer and opening on a phone after the [portable recovery migration](supabase/README.md#portable-password-recovery) and consumer are installed. They grant password-reset access only. Reusing the current password shows a validation message and allows another attempt. Signup confirmation still requires the requesting browser. Run `node scripts/rehearse-portable-recovery-database.mjs` and `node scripts/rehearse-notifications-integration.mjs --password-recovery-only` for isolated SQL and real two-browser loopback Auth/Mailpit evidence; their prerequisites and cleanup are documented in that guide.

The confirmation page first reads the email link in the browser; enable JavaScript if requested. When opening from an email app, use Open in browser before Continue securely and use the requesting browser for signup confirmation; recovery may use another device. A valid fragment stays available for that handoff and is removed before the explicit verification POST; malformed fragments are removed immediately. If the link is incomplete or rejected, enter your address and choose **Request confirmation email** on that page. Open only the newest email within one hour, then choose **Continue securely**. Recovery can use another device; signup confirmation uses the requesting browser. The separately labelled password-reset link opens its form; navigation alone sends no email. `node scripts/rehearse-email-confirmation-ui.mjs` checks this presentation with synthetic API/proof fixtures at desktop/mobile widths, including delayed/disabled scripts, keyboard and failed requests. It needs Node24, installed dependencies, Chrome and free localhost3210. Add `--webkit` for desktop/iPhone emulation with the installed Playwright WebKit browser and free localhost3211. Both modes cover same-tab replacement links, remove only their owned source copy and send no real email; actual local Auth/Mailpit proof remains `npm run test:auth`. Emulation does not establish physical iPhone behavior.

For Docker athlete-account testing, sign in with `hoang@users.movx.test`. `npm run dev`, `dev:local` and `dev:docker` create this exact local-only account automatically and preserve its profile and private avatar on later starts. It starts without a user-set password and has no coach authority: choose **Forgot password?** on `/sign-in`, open the reset link in Mailpit in that same browser and set a password. Later startups preserve the password you set. You can also repair/provision it explicitly with `npm run auth:provision:test-user`. A deliberate `npm run db:reset` recreates the identity on the next Docker start but cannot restore a deleted uploaded image. This athlete test account and the six fictional coach accounts below are local-only.

To exercise owner flows as the six fictional coaches:

```sh
npm run auth:provision:coaches
```

Use `daniel.park@coaches.movx.test`, `sam.lee@coaches.movx.test`, `nora.klein@coaches.movx.test`, `idris.malik@coaches.movx.test`, `elif.demir@coaches.movx.test` or `jake.miller@coaches.movx.test` on `/sign-in`. Existing accounts keep their current data and passwords. For a fresh seeded database, run the explicit command above to create missing demo logins. Fresh accounts receive fictional portraits, coaching biographies and unique initial passwords. Open the ignored private [local login file](work/demo-coaches/local.json) for email/password pairs. Do not commit or publish it. These accounts remain **Demo coaches** and retain their existing scheduling identities.

`npm run demo:setup:local` prepares only the exact loopback project. Fictional test coaches are local-only; UAT at `uat.movx.club` uses real coaches through normal registration, applications and platform approval. The obsolete `demo:setup:dev` and `demo:urls:dev` aliases explicitly refuse before loading hosted credentials or contacting Supabase. Normal development launchers and deployment build/start never provision demo coaches. See [the current environment policy](docs/mvp-spec.md#8-identity-data-and-demo-integrity).

Existing Auth accounts are never upgraded, reinitialized or assigned new passwords by setup, even when their initialization markers or private credential file are missing. Their profile, media and website data stays unchanged. Setup creates only missing accounts for untouched fresh fixtures; incomplete/conflicting existing bindings require a separately scoped repair. The bulk `--reset-passwords` flag is rejected. Use the existing **Forgot password?** flow for a deliberate individual password change. Saved initial passwords can be stale after an owner changes their password.

The complete SQL seed bootstraps a new foundation dataset only. Replaying it against an existing dataset preserves that dataset, including edits and removed content. A deliberate `npm run db:reset` still recreates a disposable database; creating its demo logins then requires the explicit setup command. Keep the private credential files, and check any interrupted `work/demo-coaches/<environment>.lock` before removing that exact lock directory. See [data preservation](docs/mvp-spec.md#8-identity-data-and-demo-integrity) and [DEV0337](https://github.com/hworldcom/movx-work-records/blob/b49f60b2454b3de9345c395acbc08f324bcdabb3/originals/tickets/archive/backend/DEV0337-preserve-existing-demo-coach-data.md) for the current contract. DEV0335 records the historical one-time replacement; it is not the current setup policy.

Fresh local demo account creation also assigns fixed public usernames under [DEV0347](https://github.com/hworldcom/movx-work-records/blob/b49f60b2454b3de9345c395acbc08f324bcdabb3/originals/tickets/archive/backend/DEV0347-preserve-test-coach-public-urls.md). Their local pages are [Daniel](http://localhost:3100/@daniel_park), [Sam](http://localhost:3100/@sam_lee), [Nora](http://localhost:3100/@nora_klein), [Idris](http://localhost:3100/@idris_malik), [Elif](http://localhost:3100/@elif_demir) and [Jake](http://localhost:3100/@jake_miller). The private local login entries include `publicUrl`. Public username migration `20261018000600` is required before creating missing local demo accounts with these defaults.

For the separately authorized URL additions to existing local test coaches, run `npm run demo:urls:local`. Add `-- --check` to inspect target/identity/schema readiness without changing data or tester files. URL-only mode never creates Auth accounts or changes passwords/content. It preserves later owner renames and their reserved aliases, refuses conflicting/private custom handles, and keeps existing visibility gates. Normal setup never reinitializes existing accounts; startup and seed replay do not publish URLs. Recreating a fresh disposable local database reproduces the defaults; deleting a published owner while retaining its tombstone does not release that handle.

[DEV0349](https://github.com/hworldcom/movx-work-records/blob/b49f60b2454b3de9345c395acbc08f324bcdabb3/originals/tickets/archive/backend/DEV0349-restrict-fictional-coaches-to-local-development.md) owns the exact historical hosted-fixture retirement. The operator command `npm run demo:retire:uat -- --check` inspects only the allowlisted dev project; explicit `-- --apply` hides the six reserved fictional coaches and revokes their application participation while preserving real users, the shared active dataset, Auth records and history. It never deletes/reset accounts or runs a seed. Historical [dev tester credentials](work/demo-coaches/dev.json) remain private archival data, not UAT login instructions; they are not rewritten. New hosted environments require their reviewed real-dataset setup rather than the local fictional seed.

The fictional seed profiles display `Demo coach`; they are never promoted to `Verified coach` by provisioning. Real approval is an owner-operated process until the separate admin-panel ticket is delivered.

## Coach application review

Set `COACH_REVIEW_DATABASE_URL` only in an ignored operator environment or shell to a direct, owner-privileged PostgreSQL connection. Do not add it to Vercel or expose it through `NEXT_PUBLIC_*`; the ordinary `DATABASE_URL` runtime login is intentionally unable to review applications.

Before approving under `movx-identity-application-v1`, the operator must confirm out of band that the applicant controls the email-backed account, the identity evidence matches the applicant and the completed hidden profile has a reasonable display name, bio, discipline and location. This review does not certify licensing, background checks, competence or safety. Do not store identity documents in this database.

Run the command without `--apply` first. It prints a bounded target summary and makes no change:

```sh
npm run coach:review -- \
  --profile-id 00000000-0000-4000-8000-000000000000 \
  --expected pending \
  --decision approved \
  --reason "Identity and completed application reviewed" \
  --reviewer "operator-reference"
```

After checking the exact profile and current status, repeat it with both `--apply` and the exact target confirmation:

```sh
npm run coach:review -- \
  --profile-id 00000000-0000-4000-8000-000000000000 \
  --expected pending \
  --decision approved \
  --reason "Identity and completed application reviewed" \
  --reviewer "operator-reference" \
  --apply \
  --confirm 00000000-0000-4000-8000-000000000000
```

Use `pending → rejected` when the application cannot be approved and `approved → suspended` when existing coach authority must be removed. A rejected applicant may resubmit as a new revision. Exact retries of an applied decision are idempotent; stale or contradictory transitions fail closed. Review events are append-only, so corrections use a valid forward transition rather than deleting or editing evidence.

### Staff admin application and approval alerts

Coach review now has a separate local **movx-admin** repository (sibling `../movx-admin`), intended for its own Vercel project at `https://admin.movx.club`. That repository owns staff sign-in/queue/detail/checklist/confirmations and hosting settings. This repository remains the only owner of canonical SQL, staff assignment and notification delivery. No remote repository, Vercel project, hosted migration or actual staff grant is created by local implementation. See [staff setup/recovery](supabase/README.md#staff-coach-reviews-and-approval-receipts) and that repository’s README before rollout.

Current operating choice ([MOV-147](https://linear.app/movx/issue/MOV-147)): run the sibling admin locally against real production using its explicit `npm run dev:prod` mode at `http://localhost:3170`. Admin hosting is deferred. Its README defines ignored configuration, exact production target/restricted login, named verified staff prerequisite and startup/recovery; ordinary local development continues to use local data.

Use `node scripts/manage-platform-staff.mjs --help` for the owner-only capability command. It loads no implicit environment file, requires `COACH_REVIEW_DATABASE_URL` and exact `--target host:port/database`, and defaults to dry-run. After reviewing the exact account/dataset/status/revision, applying also requires `--apply --confirm profile-id:run-id:status:expected-revision`. Never put this owner credential in either app’s runtime environment. Existing application approval via `npm run coach:review` remains compatible; real staff cannot approve themselves through admin.

Approval atomically queues one email and one recipient in-app alert with a link to finish `/profile/coach`. The coach still chooses when to publish. Install the reviewed staff/receipt SQL before the latest consumers. Optional `COACH_REVIEW_SITE_URL` belongs only on the public notification deployment, and only after the matching admin origin is ready; unset retains manual review instructions in submission emails. Admin does not inherit notification/media/owner secrets or run cron.

Run `node scripts/rehearse-staff-coach-reviews-database.mjs` and `node scripts/rehearse-coach-approval-notifications-database.mjs` sequentially with existing local Docker PostgreSQL, Node 24 and locked dependencies. Each also supports `--release-base` to test the selected production-compatible base without unrelated website migrations. They only create exact uniquely named scratch DBs/logins, preserve retained rows/roles and clean their own fixtures. No retained migration is installed. `npm run test:notifications-integration -- --admin` adds the independently built admin app to the disposable notification stack, using ports 3169/3171/55421/55422/55424 and Chrome. Disposable admin QA uses3171; the retained local production operator app remains on3170. The runner checks both loopback address families for occupied ports and verifies a unique run/role response from fixture-only routes in each temporary source copy before Auth or browser actions. A generic sign-in HTTP200 is not proof of server ownership. Install the sibling admin’s locked dependencies first, or provide `MOVX_ADMIN_SOURCE` pointing to its source checkout. It runs both apps’ checks/builds and real staff approve → recipient bell/email, stale/lost-response recovery and access/layout tests; cleanup removes only its exact temporary stacks/snapshots. Local Mailpit is the only sender. After a full regression run, `--admin-only` repeats focused two-app staff acceptance without the unchanged five-minute messaging/booking journeys.

## Map and location-search configuration

Explore uses MapLibre GL JS with OpenFreeMap's public style and requires no map API key. The server-backed coach list remains authoritative and usable if map tiles, WebGL or the provider are unavailable.

To enable coach-facing facility/own-address search and Explore’s optional saved-place address lookup, set `NEXT_PUBLIC_GEOAPIFY_API_KEY` in the ignored environment file before building. Create separate browser keys for local, preview and production use and restrict each key to the approved origins in Geoapify. Public browser keys are intentionally visible; never commit a populated value or record it in logs or tickets.

Coach-assistant pin-to-address lookup separately uses server-only `GEOAPIFY_API_KEY`, configured at runtime. Use a Geoapify key that permits server Reverse Geocoding calls; browser origin restrictions are not bypassed. Use a free project with paid overage/automatic paid upgrade off. The Geoapify quota is separate from the€5 AI budget. Lookup is read-only, cached and bounded; results are approximate and never overwrite saved pins/labels. Missing configuration/provider failures preserve the saved label with an unavailable result. See [assistant setup and validation](docs/assistant-setup.md#stage-1-browser-chat-and-commands).

The coach assistant can also create a location or change its address through server-side Berlin address search using the same server key. Choose a verified result, inspect its pin link and explicitly Apply the reviewed address/pin change. Existing saved names/booked venue snapshots and ordinary manual-coordinate/known-gym editing follow their existing contracts. The browser search key remains a separate setting; chat does not expose the server key. See the MOV-338 flow in [assistant setup](docs/assistant-setup.md#stage-1-browser-chat-and-commands).

UAT search is enabled on the dedicated `movx-club-uat` Preview deployment. [DEV0375](https://github.com/hworldcom/movx-work-records/blob/b49f60b2454b3de9345c395acbc08f324bcdabb3/originals/tickets/archive/backend/DEV0375-enable-uat-gym-and-place-search.md) records the build-time configuration repair and real desktop/phone search proof. Changing this public setting requires rebuilding the Preview before reassigning the UAT alias.

Facility search is the first option and calls Geoapify Geocoding for named amenities across categories, including gyms and other facilities. Own address separately looks up a Berlin meeting address and offers manual coordinate entry. Both queries use Berlin’s administrative boundary; returned city/country/coordinates are checked, and facility results need a name and amenity classification. [DEV0378](https://github.com/hworldcom/movx-work-records/blob/b49f60b2454b3de9345c395acbc08f324bcdabb3/originals/tickets/archive/frontend/DEV0378-broaden-berlin-facility-search.md) records the broader lookup and UAT validation. MovX stores only the result the coach explicitly selects and confirms; Geoapify permits storage with required attribution. Search consumes the account's daily credits, while map browsing uses OpenFreeMap independently. Existing fictional gym coordinates and manual fallback coordinates call neither search API.

## Vercel deployment

[UAT is live](https://uat.movx.club) on the dedicated Vercel `movx-club-uat` Preview project using hosted dev. [DEV0372](https://github.com/hworldcom/movx-work-records/blob/b49f60b2454b3de9345c395acbc08f324bcdabb3/originals/tickets/archive/organisatory/DEV0372-deploy-reviewed-release-to-uat.md) records the release, responsive smoke, preservation proof and remaining QA/Auth limitations. Vercel now manages DNS; the former root/survey sites are retired from the new routing, with cache propagation documented in [DEV0373](https://github.com/hworldcom/movx-work-records/blob/b49f60b2454b3de9345c395acbc08f324bcdabb3/originals/tickets/archive/organisatory/DEV0373-move-domain-dns-to-vercel.md); Porkbun remains the registrar and email provider.

[vercel.json](vercel.json) selects native Next.js and runs `npm run build:vercel`, which validates hosted settings without printing values before `next build`. Select Node.js 24.x in Vercel, keep the project root at the repository root and do not set a custom output directory.

A configuration-free deployment provides public preview pages. Hosted identity/scheduling requires all four values in the same environment:

```text
DATABASE_URL
NEXT_PUBLIC_SUPABASE_URL
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
NEXT_PUBLIC_SITE_URL
```

Use the Supabase transaction pooler on port `6543` with a dedicated application login inheriting `app_runtime`; do not use the database owner. The server connection uses one client per operation, disables prepared statements and requires Transport Layer Security outside local development.

`NEXT_PUBLIC_SITE_URL` is the same-origin boundary for sign-in and scheduling mutations. Generated preview URLs remain configuration-free unless that exact origin has matching Vercel values and Supabase Auth allow-list entries. OpenFreeMap needs no environment value; Geoapify search remains optional and uses a separately origin-restricted public key.

Choose a Vercel function region near the hosted Supabase database. Before import or redeploy, reproduce the public-preview guard locally:

```sh
env \
  DATABASE_URL= \
  NEXT_PUBLIC_SUPABASE_URL= \
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY= \
  NEXT_PUBLIC_SITE_URL= \
  NEXT_PUBLIC_GEOAPIFY_API_KEY= \
  npm run build:vercel
```

Project creation, domain assignment, hosted migrations and Auth redirect configuration remain explicit operator actions.

## Database operations

```sh
npm run db:start
npm run db:reset
npm run db:runtime
npm run db:test
npm run test:db
npm run db:lint
npm run coach:review -- --help
```

The local stack uses port `55322`. `db:reset` recreates only an explicitly disposable local database from the active baseline/forward migrations and complete seed; never run a linked reset against hosted data. Retained databases with old migration ledgers require the [documented transition review](supabase/README.md#existing-databases). Historical tables remain compatible schema objects until a separate retention ticket reviews data and rollback requirements. `node scripts/rehearse-database-baseline.mjs` validates the frozen baseline and full seed in its own disposable databases.

## Checks

```sh
npm test
npm run test:auth
npm run test:google-auth
npm run test:google-calendar-db
npm run test:google-calendar-deletion-db
npm run test:assistant-speech-access-db
npm run test:google-calendar-ui
npm run test:coach-availability
npm run test:coach-availability-hosted -- --environment dev --check
npm run test:coach-locations
npm run test:coach-requests
npm run test:coach-connections
npm run test:athlete-connections
npm run test:private-messages
npm run test:group-discovery
npm run test:coach-events-ui
npm run test:coach-events-hosted -- --environment dev --check
npm run test:client-requests
npm run test:profile-images
npm run test:profile-storage
npm run test:shared-coach-picture
npm run test:coach-website-db
npm run test:coach-website
npm run test:coach-starting-rates-db
npm run test:coach-starting-rates
npm run test:coach-public-urls-db
npm run test:coach-public-urls
npm run lint
npm run typecheck
npm run format:check
npm run build
npm run test:e2e
```

`node scripts/rehearse-athlete-coaches-database.mjs --all-requests` validates the MOV-293 extension: all seven owned private booking-request states add a coach once without creating session dates or connection authority. It uses exact disposable `mov293_*` databases/logins on local Docker55322 and preserves retained data. `node scripts/rehearse-athlete-coaches-ui.mjs --all-requests` adds request-only row checks to the mounted desktop/mobile/keyboard/error/retry/owner suite on free3221 with fictional Auth/services. Default modes preserve the MOV-292 baseline. No production environment setting changes; read [runtime setup/recovery](supabase/README.md#runtime-authority) before SQL.

`node scripts/rehearse-athlete-coaches-ui.mjs` checks My coaches / All coaches, private/group contact rows, status filters, paging, history, keyboard, recoverable failures, exact connection retries and owner changes at1440/375/320 using fictional Auth/services on free3221. `node scripts/rehearse-athlete-coaches-database.mjs` separately validates real restricted SQL in exact disposable `mov292_*` databases on local Docker55322, preserving retained rows/roles. Read [SQL-before-UI setup/recovery](supabase/README.md#runtime-authority) first; group participation expands the roster without expanding connection-send eligibility. Focused checks are `node --import tsx --test tests/athlete-coaches.test.ts tests/my-coaches-navigation.test.ts` and `node --import tsx --conditions=react-server --test tests/server/athlete-coaches.test.ts` (MOV-292).

`node scripts/rehearse-coach-athletes-ui.mjs` checks Customers sections, search and paging, external identity, connection/request actions, exact unknown retries, protected contact drafts, account changes and coach booking-card cleanup at1440/375/320. It requires installed dependencies, Chrome and free3220; its owned source copy uses fictional Auth/services and sends no real invitation. `node scripts/rehearse-coach-athletes-database.mjs` separately validates the additive roster read with real restricted SQL in exact disposable fresh/upgrade databases on Docker55322, preserving retained rows/roles. Read [setup and SQL-before-UI recovery](supabase/README.md#runtime-authority) first. Focused tests are `node --import tsx --test tests/coach-athletes.test.ts tests/coach-athletes-navigation.test.ts`; full server/parser coverage is in `npm test`. `node scripts/rehearse-coach-customers-database.mjs` checks the expanded roster function in an isolated schema copy on the local Docker instance, including owner and dataset boundaries and legacy read compatibility.

`node --import tsx --test tests/refresh-controls.test.ts` checks contextual Google recovery and deduplicated visible-return reads (MOV-287). Normal reload toolbar buttons are removed across scheduling, connections, media, group registration and Calendar settings; existing capability rehearsals below check drafts, errors and same-submission recovery. `node scripts/rehearse-coach-schedule-tabs-ui.mjs --refresh-recovery` checks catalog return/drafts/retry and both connection-count roles with isolated Auth/service/API fixtures and free3196. Their shared browser visibility helper simulates returning to a tab; no new environment setting or database migration is needed.

`node scripts/rehearse-explore-discovery-ui.mjs` checks the actual Explore Map/Profiles controls, responsive/keyboard flows, multi-category native GET/drafts/history, local saved coaches/Home/Work, Profiles-first explicit device location, marker/accuracy and hidden-map recentering, provider/storage/identity recovery and no-JavaScript fallback. It requires installed dependencies, Chrome and free port3212. Add `--webkit-touch` for installed Playwright WebKit/iPhone-style native touch regressions, or `--mobile-touch` for Chrome touch. Run these modes sequentially; their separate evidence folders end in `-webkit-touch` and `-chrome-touch`. They additionally check category label taps, denial/settings help, bounded location waiting/retry, initial count-only sheet, edge-to-edge viewport geometry and signed-in navigation. Every mode also checks distinct selected Home/Work pins, shortcut edits/removal, hidden-map/view/filter/history retention and device/area/account replacement. `node --import tsx --test tests/explore-device-location.test.ts` covers native request outcomes and the application deadline. The runner owns a temporary source copy with fictional public/identity adapters and intercepted map/address providers; it reads no environment files and makes no Auth/database or retained-data writes. Evidence is under `test-results/explore-discovery-ui/`. It complements the real directory matrix below, rather than proving live provider or authorization behavior. Explore browser preferences are separated by account/dataset, remain on this browser and do not sync across devices; private device/saved-place coordinates never enter public records or URLs. No extra environment setting or database migration is required.

`npm run test:public-browser` builds a clean source copy and runs the full desktop/mobile public suite against a uniquely owned scratch database with all current migrations and the canonical seed. It requires Node24, locked dependencies, Chrome, the running local Supabase stack and its existing restricted test login, plus free port3101. The explicit [browser fixture](tests/fixtures/public-browser-directory.json) defines expected coach names, a portrait fallback and one temporary second venue only inside that scratch database. Public Auth configuration comes from loopback Supabase; guest checks create no accounts or retained sessions. The helper never migrates, resets or seeds retained data, removes its exact scratch target and verifies retained app/Auth/Storage hashes and role credentials. Private recovery/results and failure artifacts are under ignored `test-results/public-browser/<run-id>/`. Run sequentially with other database rehearsals and keep the normal app stopped during preservation checks. `npm run test:public-browser -- --unavailable` separately builds without database/Auth configuration and checks the unavailable-directory and public-story states; its matrix skips are intentional. Direct `test:e2e` expects an already configured production build and the matching isolated fixture; it must not target retained demo accounts as test data.

`npm run test:google-auth` checks current Google sign-in UI and installed-SDK PKCE transport in an owned temporary app with loopback fixtures, Chrome and ports3196/3197. It reads no populated environment files, uses no database or real account, and removes its exact app/listeners. Screenshots/results are under ignored `test-results/google-authentication/`. These checks do not prove real Google login or account linking; provider activation and live acceptance follow [Google setup](docs/google-auth-setup.md).

For source dependency checks, run `node --import tsx --test tests/boundaries.test.ts tests/dependency-graph.test.ts`. The [architecture guide](docs/architecture/overview.md#dependencies-enforced-rules-and-current-exceptions) describes enforced rules, temporary exception owners and static-analysis limits. These checks are also part of `npm test`.

`npm run test:calendar-hosted -- --environment dev --check` checks the same exact hosted-dev ledger/runtime without fixtures. `--run` serves a pinned committed-source production build at localhost port 3156 and reuses the full availability/public suite with independently tagged DEV0256 accounts. The same coach/athlete/group records are checked in Day/Week/Month before and after custom hours, a day off/cancellation and restoration, including original destinations, exact Month/More, privacy, concurrency and desktop/375/430 layouts. It sends no email, migration or reset. Success requires exact own-fixture cleanup and preservation of existing application/Auth/Storage row hashes. Evidence is under ignored `test-results/dev0256-hosted/<run-id>/`; recover only its private manifest with `npm run test:calendar-hosted -- --environment dev --cleanup /absolute/private/recovery-ids.json`. Results and performance limitations are recorded in [DEV0256](https://github.com/hworldcom/movx-work-records/blob/b49f60b2454b3de9345c395acbc08f324bcdabb3/originals/tickets/archive/backend/DEV0256-rehearse-calendar-and-availability.md).

`test:coach-availability-hosted -- --environment dev --check` checks the hosted-dev ledger and restricted runtime, recognizing only the independent DEV0254/DEV0239 peer fixtures and refusing another DEV0253 run or unknown temporary accounts. `--run` verifies the real weekly/date editor and 30-day public request flow using at most five new tagged Auth accounts, admin-generated OTPs without email, Chrome and a production build of a private committed-source snapshot on localhost port 3146. Compilation has no database URL; the running app receives only restricted/public runtime configuration. It requires the ignored hosted-dev configuration and a logged-in Supabase CLI. Success requires exact fixture cleanup and preservation of all original non-temporary application/Auth/Storage row hashes; independent additions are permitted. A failure retains a private UUID-only recovery manifest and row-hash baseline when available. Recover only that manifest with `npm run test:coach-availability-hosted -- --environment dev --cleanup /absolute/private/recovery-ids.json`. Evidence is written under ignored `test-results/dev0253-hosted/<run-id>/`. This command replaces the retired local availability/request rehearsals for DEV0253/DEV0255 live validation; current results remain recorded in those tickets. The focused review/save venue race uses `npm run test:coach-availability-hosted -- --environment dev --run --scenario inactive-venue` with the same guards and cleanup. The focused stale-hour request and native-navigation/responsive/access replays use the same command with `--scenario closed-selection` and `--scenario public-access` respectively; every case also remains in the full run.

`test:coach-events-hosted -- --environment dev --check` verifies the confirmed hosted-dev project/runtime and CLI admin access without creating fixture accounts or application rows. The live version is `npm run test:coach-events-hosted -- --environment dev --run`: it requires the ignored hosted-dev configuration, a logged-in Supabase CLI, Node 24, Chrome and free localhost port 3143. It creates at most five exactly tagged temporary accounts, verifies admin-generated OTPs through real Auth without sending email, and runs the committed coach Events screens against the real restricted runtime. It never restores Docker or applies migrations. Exact fixture cleanup and protected non-test data fingerprints gate success; another administratively tagged rehearsal's rows are excluded from preservation comparisons and never restored or deleted. Cleanup failure retains a private UUID-only recovery manifest. Production, existing accounts and SMTP settings are outside the run.

`npm run test:profile-storage` validates the DEV0292 image Storage boundary against the existing local Docker/Auth/Storage stack and the running app at `localhost:3100`. It uses three tagged temporary accounts authenticated through the current password gateway, verifies normalized private/public bytes, wrong-actor denial, request/booking/connection media and disconnect revocation, then checks desktop/phone rendering. It refuses hosted targets and leftover DEV0292 accounts, cleans its own test cohort, and checks original profile/coach/Storage row hashes. CLI credentials stay in memory; private UUID-only recovery manifests, results and screenshots are ignored under `test-results/dev0292-storage/`. This is local proof, not migration, restore, hosted rollout or deployment. The older `test:profile-images` script retains retired email-code UI assumptions and is not the DEV0292 validation command.

`npm run test:shared-coach-picture` checks the [explicit shared-picture contract](docs/mvp-spec.md#profile-images) against the existing local Supabase stack. It builds an owned source copy on `localhost:3182`, uses exact tagged temporary accounts, checks real private/public Storage, replacement/removal/revocation and unchanged original records, then stops its server. It never resets, migrates or provisions retained accounts. Apply the repository migrations first; diagnostics are under the printed owned preview path and ignored `test-results/dev0382-shared-picture/`.

`npm run test:coach-website-db` builds two new disposable local databases from schema-only infrastructure and the accepted migrations/seed. It checks fresh and preserved-data website migrations, restricted-runtime ownership, revisions and private banner policies, then removes those databases. It copies no retained user rows or tokens and does not migrate/reset the shared database. `npm run test:coach-website` requires the migrated local Docker stack and app at `localhost:3100`; it checks the real content/banner APIs, private applicant drafts, public bytes, competing saves, hide/removal recovery and exact three-account/banner cleanup with original-data hashes. Its UUID-only recovery manifests/results are ignored under `tmp/dev0321-website/`, separate from Playwright's cleared output directory. See [the website contract](docs/mvp-spec.md#192-public-content-and-template); owner editor and card/page layouts are separate work.

`npm run test:coach-starting-rates-db` creates two disposable local databases and checks the fresh/retained-data migration boundary through DEV0313, owner/dataset permissions, exact money, concurrent edits, hidden-rate privacy and existing booking/message/group flows. It excludes later peer migrations and removes its databases. Run database rehearsal commands serially because baseline migrations also inspect/update shared PostgreSQL roles. `npm run test:coach-starting-rates` requires that migration and the running local app at `localhost:3100` (or the existing approved `CONNECTION_TEST_SITE_URL=http://localhost:3113` preview override); it checks the real owner/public APIs, website/card projections and HTTP HTML/RSC output after hiding, then removes only its three temporary accounts/rates and verifies original-data hashes. UUID-only recovery/results stay ignored under `tmp/dev0313-starting-rates/`. See [starting prices and disclosure](docs/mvp-spec.md#193-starting-prices-and-public-disclosure) for the contract; owner forms and public layouts belong to their frontend tickets.

`test:coach-events-ui` runs the coach Activities screens and actual Server Actions in an isolated temporary app snapshot with explicit service/account fixtures. It requires Node.js 24, installed Chrome and free loopback port 3139. It builds the current fixture snapshot with Webpack and runs the production server, avoiding cold development-compilation timeouts; the real group-approval rehearsal separately validates the default Turbopack build. It loads no environment files, creates no database, makes no hosted Auth/database calls and runs no migration; its fixture results do not prove real persistence or authorization. Screenshots are ignored under `test-results/dev0239-ui/`. The separate real multi-account validation and the limits of fixture evidence are recorded in DEV0239.

`test:group-discovery` requires the running repository Supabase Auth/PostgreSQL containers, the restricted runtime login prepared by `npm run db:runtime`, Node.js 24 and local Chrome; port 3113 must be free. It starts its own temporary app snapshot, creates a uniquely named disposable database and tagged DEV0240 Auth accounts, and checks real Events filtering/paging, reservations/withdrawals, confirmation, privacy, unavailable/retry and responsive/no-JavaScript flows. It never resets, migrates or seeds the shared development database. It removes only its owned database, app snapshot and exact temporary accounts afterward. Screenshots are ignored under `test-results/group-discovery-rehearsal/`.

For Messages profile links, run `node scripts/rehearse-message-profile-links-database.mjs` for isolated fresh/upgrade SQL and preservation checks, and `node scripts/rehearse-message-profile-links-ui.mjs` for actual Mailbox components with explicit Auth/transport/navigation fixtures at desktop/mobile widths. The SQL rehearsal needs the local Docker PostgreSQL container; the UI rehearsal needs Chrome and free port 3191 and makes no database calls. See [migration setup/recovery](supabase/README.md#message-profile-navigation) and the [Messages feature map](docs/architecture/feature-map.md#messaging) for authority and fixture limits.

`npm run test:person-conversations-db` validates the current one-chat-per-person contract across both teaching roles in owned fresh/upgrade databases, preserving original history/unread/notification state and exercising all-text blocks and existing notes. `npm run test:person-conversations-integration` runs the real disposable Auth/SQL/browser flow, normal/retried sends without a session selector, original booking Details, mobile/keyboard/error/revocation and delayed notification regression. Read [installation, prerequisites and compatible recovery](supabase/README.md#person-conversations) first; retained/hosted activation remains separate.

`npm run test:private-messages` now aliases the current person-conversation disposable integration described above. It no longer requires a running retained app at localhost3100. The earlier DEV0247 local helper is retained only for historical evidence and exact `--cleanup` of its own tagged leftovers; its old session-selector/chat-exception assertions are superseded. Current behavior is defined in [specification section 16](docs/mvp-spec.md#16-private-messages-and-session-notes).

`test:coach-connections` requires the running Auth-enabled local app at `http://localhost:3100`. It creates tagged temporary coach/athlete accounts and private scheduling fixtures, exercises real coach connection actions, reconnect history, pagination, media fallback and responsive keyboard use, then removes only those exact accounts/images/records. This coach-focused check uses actor-checked counterpart operations; `test:athlete-connections` additionally exercises both coach and athlete web interfaces, including full retained history, visibility, coach-as-athlete, retry/conflict, desktop/mobile and keyboard flows. Both commands share tagged loopback-only fixture and cleanup helpers. For an isolated local preview, `CONNECTION_TEST_SITE_URL=http://localhost:3113` is the only alternate target; it changes no deployment setting. `--cleanup` removes only their own ticket-tagged leftovers. Screenshots are ignored under `test-results/coach-connections-rehearsal/`; no private CLI configuration is printed or saved.

`test:auth`, `test:coach-availability`, `test:coach-locations`, `test:coach-requests` and `test:client-requests` require the configured Auth-enabled local stack and a running application on port 3100. The availability rehearsal creates an approved local coach with two reviewed gyms; verifies local assignment, explicit keep/move/remove, one request per save, inactive-location conflict recovery, actual occurrence venues and responsive keyboard use; then removes only its exact `dev0104-coach-*` local accounts. The location rehearsal requires the provisioned Daniel Park coach account; it exercises add/edit/conflict/primary/public/deactivation flows, captures responsive evidence and removes only its unreferenced `DEV0178 …` local locations afterward. The coach-request rehearsal also uses the provisioned Daniel account, creates isolated `dev0189-client-*` local identities and authorized requests, validates pagination, decisions, closure, history, keyboard and responsive behavior, then removes those identities and their exact scheduling records. The athlete-request rehearsal uses the provisioned Hoang and Daniel accounts plus one isolated competitor; it validates request persistence, withdrawal and retry, coach decline and retry, acceptance, closure, expiry, candidate privacy, confirmed-session continuity, keyboard use and responsive layout, then removes only its three fixed occurrences, related records and isolated competitor. Database checks require isolated local PostgreSQL. Playwright starts a production server on port 3101 and writes ignored evidence to `test-results/`.

## Application structure

Message notifications use a signed-in header bell and a five-minute unread email outbox. Private booking events email both athlete and coach, with coach-only bell alerts for athlete/system updates. Own coach actions receive email receipts; reading a conversation or bell never suppresses booking receipts. Group lifecycle notifications remain MOV-86 after MOV-77. The staged contract is [§20](docs/mvp-spec.md#20-email-and-in-app-notifications).

Run `npm run test:notifications-db` for message regression SQL/worker/local-Mailpit proof and `npm run test:booking-notifications-db` for real canonical private request/booking/revision events, two-recipient receipts, concurrency, permissions and worker recovery in fresh/upgrade scratch databases. Both require the retained local PostgreSQL container and loopback Mailpit at55324; they preserve retained data, use exact owned scratch targets and must run sequentially. Run `npm run test:notifications-ui` for isolated mounted mixed-history header/bell fixtures, and `npm run test:notifications-integration` for a disposable complete stack with real browser sign-in, production source, SQL, worker and the actual message five-minute wait. These commands never migrate retained data or send external mail. See [notification runtime setup](supabase/README.md#message-notification-runtime) for prerequisites, additive migration order, separate worker login, opt-in transport, cron and recovery. Local validation does not install this booking stage on UAT.

The integration command accepts explicit `-- --webpack` to select Next's supported alternative production bundler. Its default is the normal Turbopack production build; it never switches bundlers silently.

- `src/app/`: thin App Router pages, server actions and shared styles.
- `src/features/`: capability-owned screens and browser behavior.
- `src/domain/`: framework-independent coach, availability and booking rules.
- `src/auth/` and `src/server/auth/`: browser/server Supabase identity boundaries.
- `src/server/identity/` and `src/server/coaches/`: application profile and scheduling services.
- `src/server/db/`: server-only PostgreSQL configuration, schema mappings and narrow actor-scoped repositories.
- `src/location/`: provider-neutral map/search contracts, isolated MapLibre/OpenFreeMap/Geoapify adapters and generic browser map components; the authoritative list works without them.
- `supabase/`: additive SQL migration history, deterministic seeds and database tests.
- `tests/`: unit, database and browser validation.
- `public/`: local illustrative assets only; no real coach or venue affiliation is implied.

Keep product requirements in the specification, workflow rules in `AGENTS.md`, and implementation evidence in development tickets.

Fitness category and sixth fictional coach Jake Miller are recorded in [DEV0336](https://github.com/hworldcom/movx-work-records/blob/b49f60b2454b3de9345c395acbc08f324bcdabb3/originals/tickets/archive/backend/DEV0336-add-fitness-and-sixth-demo-coach.md). His reserved local/dev tester login is `jake.miller@coaches.movx.test`; use the corresponding private login file above. Existing tester passwords are preserved.

## Coach training media validation

For booked-session training plans and coach-private notes, run `node scripts/rehearse-session-notes-database.mjs` sequentially with other database rehearsals (Docker PostgreSQL55322; only owned fresh/upgrade targets), then `node scripts/preview-session-notes.mjs --test` (Chrome; free3194). `node scripts/preview-session-notes.mjs` opens an interactive fictional-data preview at `http://127.0.0.1:3193/notes-preview`; it copies source into an owned temporary directory, inherits no populated provider/database configuration and changes no retained accounts. Stop its process to clean up that copy. The `test-results/session-notes-ui/preview-recovery.json` manifest identifies its exact path/PID. For real production-route/Auth/SQL proof and normal source checks/build, use the full `test:coach-media-integration -- --profile-editor --session-notes --diagnose-storage` command below. See [feature map](docs/architecture/feature-map.md#session-notes-and-video-references), [product contract](docs/mvp-spec.md#17-session-training-plans-and-notes) and [SQL compatibility/setup](supabase/README.md#session-notes-and-video-references). Video references open external sites; no provider credentials, embeds or uploads are required.

MOV-19 adds private photo drafts and explicit publication inside coach About me, with an optional Mux video for every approved coach. Install the forward migration before its consumers; existing profiles need no backfill. Configure the dedicated media worker and Mux settings from [.env.example](.env.example) using the [media setup/recovery guide](docs/architecture/coach-media.md). Photos work without Mux credentials; video controls report unavailable.

To enable this on a retained local database, start with `node scripts/upgrade-local-coach-media.mjs --check` and follow the [backup/upgrade procedure](supabase/README.md#retained-local-coach-media-upgrade). The explicit `--apply` path requires the local app stopped and verifies backup restoration and old data/file preservation before installing SQL; it never resets, seeds or provisions accounts.

Run `npm run test:coach-media-db` with the existing local Docker database for fresh/upgrade SQL, quotas, revisions, publication, permissions and callback ordering. It creates uniquely owned scratch databases/logins, checks retained application/Auth-user/Storage hashes and removes only its own targets. Run `npm run test:coach-media-integration` for a clean current-source lint/type/format/unit/build plus real browser/Auth/SQL/Storage photo rehearsal in a new disposable Supabase project. Requirements: Node 24.21.x, locked dependencies, Docker, Chrome and free ports 55421/55422/55424/3169. `-- --webpack` selects the webpack build fallback; `-- --diagnose-storage` permits longer startup diagnostics, never unhealthy service testing. Artifacts and cleanup results are under `test-results/coach-media-integration/`. Never reset or seed retained data to run these checks. A process interruption leaves the exact temporary project/checkout in `recovery.json`; stop only that project with `supabase stop --workdir <checkout> --project-id <recorded-project> --no-backup` before removing its checkout. Live Mux direct-upload/callback/playback evidence requires separately configured development credentials; mocked provider tests and SQL fixtures do not establish it.

For the explicitly authorized real Mux check, use `npm run test:coach-media-live -- --live` on macOS with Chrome, Mux CLI v3.0.0, local `say`/`afconvert`, Docker, locked dependencies and free ports 55521/55522/55524/3179. It reads selected Mux settings from ignored `.env.local` (Video Read/Write and System Read for its private CLI listener), creates synthetic temporary clips and a wholly disposable application/Auth/Storage/database stack, then removes exact provider assets/owned volumes and checks retained data preservation. It creates real Mux assets; normal automated checks remain offline from Mux. See [live test isolation and recovery](docs/architecture/coach-media.md#validation-and-release-evidence).

Legacy My Training links redirect to My Bookings. Run `node scripts/rehearse-athlete-bookings-navigation-ui.mjs` with Chrome for the bookmark, keyboard and booking-tab checks. The retained training schema can still be checked with `node scripts/rehearse-athlete-training-database.mjs` (Docker PostgreSQL on 55322, isolated fresh and upgrade fixtures). See the [feature map](docs/architecture/feature-map.md#athlete-training-calendar) and [retained SQL guidance](supabase/README.md#athlete-training-calendar).

### New-member welcome validation

`node scripts/rehearse-member-welcome-database.mjs` validates atomic new registration, private read-only MovX welcomes and existing registration/chat regression in disposable local scratch databases. `npm run test:coach-media-integration -- --member-welcome --diagnose-storage` adds actual profile completion, inbox/unread/read/reload/desktop/mobile/help/privacy checks to the wholly disposable real Auth/SQL/Storage production rehearsal above. No old-account backfill, external welcome email or retained fixture mutation occurs. See [setup, prerequisites and recovery](supabase/README.md#new-member-welcome); install its exact forward SQL through the backed-up retained-target procedure before using version2 consumers on local/UAT/production.

For coach **External clients**, use **My athletes → External clients · sessions & notes**, or choose **External client** in **Schedule a client**. A name is enough to reserve real sessions; add an email later and review/send an invitation. A verified matching account must explicitly accept before it can access the original shared session history. Private coach notes stay private. See [contract](docs/mvp-spec.md#22-external-clients-and-invitation-based-session-access), [feature map](docs/architecture/feature-map.md#external-clients-and-targeted-invitations) and [SQL/setup/recovery](supabase/README.md#external-clients-and-targeted-invitations). Install both November1 migrations before these consumers; do not reset retained accounts.

Run `npm run test:external-clients-db` sequentially with other database rehearsals (Docker PostgreSQL55322; owned fresh/upgrade databases only), then `npm run test:external-clients-integration` (Node24.21.x, locked dependencies, Docker/Chrome; free55421/55422/55424/3169). The second command builds a clean production source copy and tests actual Auth/SQL plus loopback Mailpit invitations, desktop/mobile and existing athlete/notes/media flows, preserving retained data and removing only its recorded disposable project. Evidence is under `test-results/external-clients-integration/<tag>/`. Normal email requires the existing dedicated notification worker and explicit transport/enabled/site configuration; pending or Unknown is never presented as delivered. Generic reusable coach invite links remain separate work.

After a full regression run, `node scripts/rehearse-coach-media-integration.mjs --external-clients-only --diagnose-storage` repeats current-source checks/build and only the real external-client/Auth/Mailpit journeys in a fresh owned stack. It includes inline client creation, stale-edit recovery and pending-invitation changes in another tab; it does not replace the full athlete/notes/media regression command.
