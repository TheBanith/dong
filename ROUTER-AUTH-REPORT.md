# Router Auth — email-router entry with immediate registration

**Date:** 2026-11-18 · **Decision:** DEC-2026-11-18-A (docs/DECISIONS.md) · **Base:** 5d8717a

Hadi's chosen flow replaces email-link registration: one entry point — the
user enters their email; an existing account routes to login (password), a
new email routes to create-account (display name + password) and the account
is created **immediately** with a session. No verification email is sent at
all. The accepted trade-offs are recorded in the decision: email-existence
is revealed by design, account emails are unverified (`email_verified_at`
stays NULL), and password reset by email remains the recovery path.

## Endpoints

**Added**
- `POST /api/v1/auth/lookup` — `{email}` → `{exists: boolean}`. Zod email
  validation (standard error shape), rate-limited per IP at the login level
  (5/min, `RATE_LIMITS.lookupPerIp`) to blunt bulk probing.
- `POST /api/v1/auth/register` — `{email, display_name, password}` → creates
  the user (Argon2id, min 8 chars per C2) and a session with the same cookie
  mechanics as login; **201**. Existing email → **409 `EMAIL_TAKEN`**
  (the unique index on `lower(email)` is the race backstop — a lost race is
  mapped to the same 409). Rate-limited per IP like the old register limit
  (3/hour).

**Removed**
- `POST /api/v1/auth/register/request` and `POST /api/v1/auth/register/complete`
  (routes deleted), the `/register/complete` page, and the registration email
  template (`registrationEmail`, `email.register` strings) with its outbox
  usage and the invite-token embedding in the completion link.
- Service functions `requestRegistration` / `completeRegistration` replaced by
  `lookupEmail` / `registerUser` in `src/modules/auth/service.ts`.
- Forgot-password / reset-password are **untouched**; the one-time token
  service stays (reset + invitations). Its `REGISTER` purpose is no longer
  issued by any flow; the TTL entry and its pinning tests remain.

## Unified entry UI

One component, `src/components/auth/AuthEntryForm.tsx`, backs both `/login`
and `/register` (both URLs and the landing CTAs «ورود» / «ساخت حساب» keep
working; page titles stay route-specific):

1. **Email step** — email field + «ادامه». Submits to `/auth/lookup`.
2. **Login step** (exists) — email summary + password → existing login API →
   redirect to safe `next`, else pending invite, else `/app`. Forgot-password
   link kept.
3. **Register step** (new) — email summary + display name + password →
   register API → same redirect chain. A 409 mid-flow (account appeared
   between lookup and submit) routes to the login step with the
   `EMAIL_TAKEN` message instead of a dead end.

Both steps 2/3 offer «استفاده از ایمیلی دیگر» (back to the email step). When
the email arrives pre-filled (`?email=`, invite doors), the lookup runs on
mount and the user lands directly on the right step. Deleted components:
`LoginForm`, `RegisterRequestForm`, `RegisterCompleteForm`. Removed strings
(`auth.completeTitle/completeHint/registerDone/registerHint/submitRegister/
submitComplete`, `email.register`) verified to have zero remaining
references; added `auth.continue`, `auth.entryHint`, `auth.submitCreate`,
`auth.useDifferentEmail`. `docs/api-spec.md`'s Auth table updated.

## Invite integration

- The accept page's logged-out doors route into the unified entry as before:
  create door → `/register?invite=…&email=…` (invited email pre-filled and
  auto-routed — a new email lands straight on create-account; if the invited
  email actually has an account, the router corrects to the password step),
  login door → `/login?next=/accept-invite?token=…`.
- The invite is carried by `?invite=` / the `next` return / the localStorage
  pending-invite fallback (the deleted email-link carry is gone). After
  login **or** registration the user returns to `/accept-invite?token=…`,
  which auto-joins exactly as before (yesterday's auto-accept unchanged).
- One refinement made during the build: the login door does **not** carry
  the invited email. An existing user may log in under a different address
  than the invited one (acceptance never required a match), and auto-routing
  by the invited email would have pushed them onto the wrong step.

## Tests

**Vitest: 330 passed / 1 skipped → 332 passed / 1 skipped** (net +2).

- `auth.flow.test.ts` (14 → 15): the full-flow test was rewritten around
  immediate registration — it now asserts registration sends **no** email,
  issues **no** token, leaves `email_verified_at` NULL and stores only an
  Argon2id hash. Removed: the register/request anti-enumeration test
  (behaviour retired by the decision; reset anti-enumeration kept). Added:
  lookup before/after registration (case-insensitive) and duplicate
  registration → `EMAIL_TAKEN` 409. Token-semantics tests kept (REGISTER
  TTL renamed/pinned as a token-service property). The outbox-worker and
  RLS-outbox tests now seed the outbox via register + password-reset.
- `auth.routes.test.ts` (4 → 9): removed the byte-identical register/request
  anti-enumeration test. Added: duplicate register → 409 `EMAIL_TAKEN`;
  short password → 400 with `fields.password`; lookup exists/not-exists
  flow; lookup invalid email → 400; lookup rate limit (5/min → 429 +
  Retry-After); register rate limit (3/hour → 429 + Retry-After). Cookie /
  `/me` / logout and login rate-limit tests kept, seeded via the new route.
- `invite-flow.test.ts` (11 → 7): removed the 4 invite-propagation-through-
  registration tests (they tested the retired email-link carry). The 7
  preview tests (valid/invalid/used/expired + non-consumption) are
  unchanged apart from the fixture helper.
- Fixture helpers migrated in 13 further integration files: every local
  `registerUser` (service) and `registerAndGetCookie` (routes) helper now
  calls the immediate register service/endpoint instead of the
  request → outbox-token → complete round-trip. Per-file IP-header and
  password-expression conventions preserved verbatim.

**Playwright E2E: 10 passed / 1 skipped** (totals unchanged; scenario 8
still skipped per DEC-2026-11-16-A).

- Global setup seeds users A/B with one `POST /auth/register` call each
  (the response's session cookie is the storage state).
- Scenario 1 rewritten: register through the router (email → create step →
  immediate `/app`), logout-all, then login through the router (email →
  password step).
- Scenario 11 rewritten: **no email round-trip** — invite landing → create
  door → pre-filled email auto-routed → inline create-account → returned
  to the invite → auto-join → group page. Part 2 (existing user) now goes
  email → «ادامه» → password step → login returns via `next` →
  already-member state. The unused `latestOutboxLinkPath` harness helper
  was removed; `latestOutboxToken` remains for invite emails.

**Verification:** `npm run typecheck` clean, `npm run lint` clean,
production build green — the built route table shows `/api/v1/auth/lookup`
and `/api/v1/auth/register` and no `register/request|complete` routes or
`/register/complete` page.

## Notes / left open

- Local Postgres had been wiped again; restored with `scripts/setup-db.sql`
  + `npm run db:migrate` (dong_test + dong_dev) before testing.
- `specs/001-auth-users/` still describes the retired flow — those are
  historical phase documents; DEC-2026-11-18-A and the updated
  `docs/api-spec.md` are the governing record.
- Old `/register/complete?…` links (from any previously sent registration
  email) now 404 — expected: the flow they completed no longer exists.
- Nothing else left open. Not deployed — deployment is the parent step.

## Deployment addendum (2026-11-18) — NOT deployed; previous release restored

The router-auth release (`b2264c3`) was rsynced to the VPS but is **not
live**. Two on-server build attempts failed at the same wall, and
production continues to run the previous release (invite flow, `b4d99b0`),
verified healthy after the restore.

- **Attempt #1:** `scripts/deploy.sh` ran while app/worker kept serving.
  The pre-deploy backup completed, but `docker compose build` swap-thrashed
  for ~2 hours on the VPS (957MB RAM + 2GB swap): `next build` crawled and
  the TypeScript step sat in D state at load 14+ and ~7–12% CPU efficiency,
  with no OOM kill and no completion. The site stayed up but degraded.
- **Recovery findings:** the root disk was 99% full (147MB free) from ~20
  accumulated dangling images. Dangling images were pruned and the build
  cache trimmed (`docker builder prune --keep-storage 700MB`), freeing the
  disk to 1.3GB available. The then-running images were tagged
  `docker-app:pre-router` / `docker-worker:pre-router` as a fallback.
- **Attempt #2:** app+worker were stopped (2026-11-18T01:18:41Z) to give
  the build all available memory, and the deploy was relaunched detached.
  It ran far healthier — the compile stage completed ("Compiled
  successfully in 22.5min") — but the TypeScript step then burned 11+
  CPU-minutes without finishing inside the ~60-minute build window (the
  same wall as attempt #1, whose tsc process burned ~14 CPU-minutes).
  Per the recovery plan the build was stopped at 02:18:59Z rather than
  leaving the site down and a build grinding.
- **Restore:** attempt #1 had already completed and re-tagged the worker
  image, so `docker-worker:latest` was explicitly re-tagged back to the
  pre-router image (`047ca1913ee6`); `docker-app:latest` never moved
  (`aeb344239730`). `docker compose up -d app worker` brought the previous
  release back; verified 02:21–02:22Z: site 200, `/api/health`
  `{"status":"ok","db":"up"}`, `POST /api/v1/auth/lookup` → 404 and
  `POST /api/v1/auth/register/request` → 200 (previous-release behaviour).
  A 0-byte partial backup file from a killed duplicate launch was removed;
  the valid pre-deploy backup `pre-deploy-20261118-011912.sql.gz` exists.
- **Downtime:** ~63 minutes of hard downtime during attempt #2
  (01:18:41Z → 02:21:38Z); attempt #1 caused degradation only.
- **OPS lesson:** do not build Next.js on this 957MB VPS — the
  `next build` TypeScript step is the wall (two attempts, same failure).
  Build images off-box (local/CI) and deploy prebuilt images; also prune
  dangling images and build cache regularly — the disk reached 99%.

## Final deployment addendum (2026-11-18) — DEPLOYED; router-auth is live

The wall was removed by taking `tsc` out of the image build, and the
router-auth release (`b2264c3`) is now live in production.

- **The fix** (commit `bae663f`, "Build: skip in-build typecheck for
  low-memory VPS deploys"): `next.config.ts` gains
  `typescript: { ignoreBuildErrors: true }` with a comment recording why.
  Type safety is unchanged where it is enforced — `npm run typecheck`
  runs in the local pipeline before every deploy and was verified green
  locally, as was `npm run build`. The Dockerfile's only build step is
  `npm run build`, so no other in-image check needed neutralizing; local
  npm scripts are untouched.
- **On-server build:** the repo was rsynced (`.env`/`node_modules`/
  `backups` excluded) and `docker compose build` ran detached with
  production **up the whole time** (responses degraded under IO
  pressure, never down). Started 02:24:56Z, images written ~03:52Z —
  **~87 minutes total**. The builder step took 4900s: compile 48.9 min,
  then the log's decisive line — **`Skipping validation of types`** —
  where both previous attempts died; page-data/static generation ~4
  min; and a 29.6-min Turbopack filesystem-cache write that explains
  the long post-route-table tail. Swap peaked at ~1.05GB of 2GB and CPU
  efficiency held ~30% throughout — slow, but never the attempt-#1
  collapse (D-state at 7–12%, load 14+). New images:
  `docker-app` `a935a516228e`, `docker-worker` `0cab52acfe47`.
- **Deploy:** `scripts/deploy.sh` ran detached at 03:54:07Z; its
  internal build was fully cache-warm (every step CACHED, identical
  image IDs). Pre-deploy backup `pre-deploy-20261118-035417.sql.gz`;
  migrations up to date (none new in this release); app + worker
  recreated on the new images; smoke tests passed (HTTP → 308; HTTPS
  `/api/health` ok) and the script ended
  **`== deploy OK: https://dong.cestmoi.ir ==`** (~03:59:47Z).
- **Independent verification (post-deploy):**
  `https://dong.cestmoi.ir` → **200**; `/api/health` →
  `{"status":"ok","db":"up"}`; `POST /api/v1/auth/lookup`
  `{"email":"nobody-here-12345@example.com"}` → **200
  `{"exists":false}`**; `POST /api/v1/auth/register/request` → **404**
  (route retired, as designed). No real account was registered and no
  real email was probed.
- **OPS lesson, updated:** an on-box build is now *possible* — removing
  the in-build typecheck was the difference — but it still takes ~1.5h
  on this 957MB VPS (compile + Turbopack cache write dominate).
  Building images off-box and shipping them remains the better default
  for future releases.
