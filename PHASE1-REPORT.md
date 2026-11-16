# Phase 1 — Auth, Users & Email (feature 001-auth-users): Verification Report

Executed 2026-11-16 on the Muse VM (Ubuntu 24.04, Node v24.22.1).
Normative sources followed: `docs/api-spec.md` (Auth, base `/api/v1`),
`docs/plan.md` §۵/§۷, `docs/DECISIONS.md` (ADR-001/002/007/008/010, CLARIFY C2),
`specs/001-auth-users/spec.md`, `docs/tasks.md` فاز ۱.
Spec-kit artifacts written: `specs/001-auth-users/plan.md`, `specs/001-auth-users/tasks.md`.

**Environment note:** this VM had been reset since Phase 0 — PostgreSQL was
reinstalled (16.15, apt) and the Phase 0 setup recreated exactly
(`scripts/setup-db.sql`: roles `dong`/`dong_app`, databases `dong_dev`/`dong_test`).
Docker is still unavailable (Phase 0 verdict stands); the Testcontainers suite
stays Docker-gated/skipped.

## Per-task status (brief numbering; docs/tasks.md فاز ۱ mapping in plan.md)

### T1.1 Migration — ✅ DONE
`db/migrations/0001_phase1_auth.sql` (hand-written, ADR-006): `pg_trgm`
extension; tables `users`, `sessions`, `auth_tokens`, `currencies` (seeded
IRR/Toman only), `idempotency_keys`, `email_outbox`; indexes incl.
`users_email_trgm` (GIN trigram), `users_email_unique` (lower(email)),
`email_outbox_due_idx (status, next_attempt_at, created_at)`.
Runner: `scripts/migrate-handwritten.ts` records applied files in
`public.handwritten_migrations`; `npm run db:migrate`
(`scripts/migrate-all.ts`) runs Drizzle migrations first, then hand-written
SQL. Applied to `dong_dev` and (by test setup) `dong_test`. Drizzle schema
mirrors the DDL in `src/db/schema/auth.ts`.

### T1.2 (deliverable 3) RLS groundwork — ✅ DONE
- Roles: `dong` = owner/privileged path; `dong_app` = runtime role, verified
  `rolbypassrls = f`, non-owner. App runtime pool (`APP_DATABASE_URL`,
  `appPool`/`appDb` in `src/db/index.ts`); privileged `pool` unchanged, so
  `/api/health` and Phase 0 code keep working (health re-verified: 200, db up).
- `withUserTransaction(userId, fn)` (`src/db/transactions.ts`): app pool,
  `BEGIN` → `set_config('app.user_id', …, true)` first statement → `COMMIT`.
  `withPrivilegedTransaction(fn)` for migrations/worker/auth boundary.
- RLS enabled with self-scoped policies on `users`, `sessions`, `auth_tokens`,
  `idempotency_keys` (compared as text → unset context fails closed, 0 rows).
  `email_outbox`: RLS on, **no policy and no grants** for `dong_app`.
  `currencies`: public reference data (SELECT grant, no RLS).
- Choice (pragmatic, per ADR-007 wording "consider FORCE for financial
  tables"): Phase 1 tables do **not** use `FORCE ROW LEVEL SECURITY`; the
  owner role is the privileged path and bypasses RLS as table owner, while
  the non-owner runtime role is fully policy-bound. FORCE + a BYPASSRLS
  admin role should be introduced with the Phase 3 financial tables.
- Proven by integration tests: user A sees exactly their own row; no context
  → 0 rows; `dong_app` gets `permission denied` on `email_outbox`.

### T1.3 (brief T1.2) Passwords — ✅ DONE
`@node-rs/argon2`, Argon2id, OWASP parameters (memory 19456 KiB, time 2,
parallelism 1, output 32 B) in `src/modules/auth/passwords.ts`; policy
min 8 / max 128 chars (CLARIFY C2) as a Zod schema. Unit-tested (hash format
contains `m=19456,t=2,p=1`, round-trip verify, salted).

### T1.4 (brief T1.3) One-time token service — ✅ DONE
`src/modules/auth/tokens.ts`: 32-byte random tokens, only SHA-256 hashes in
DB, TTLs REGISTER 24h / PASSWORD_RESET 1h / INVITE 7d, per-purpose scope,
issuing invalidates previous unused tokens for the same target, consumption
is a single atomic `UPDATE … WHERE used_at IS NULL AND expires_at > now`
(single-use even under concurrency). Errors: `TOKEN_INVALID` / `TOKEN_USED` /
`TOKEN_EXPIRED`. Pure core (generate/hash/expiry/classify) unit-tested with
`FixedClock`; lifecycle integration-tested.

### T1.5 (brief T1.4) Endpoints — ✅ DONE (api-spec contract)
All under `/api/v1`: `POST auth/register/request`, `POST auth/register/complete`,
`POST auth/login`, `POST auth/logout`, `POST auth/logout-all`,
`POST auth/password/forgot`, `POST auth/password/reset`, `GET /me`.
Registration is the api-spec two-step link flow (request → email link →
complete with `{token, display_name, password}`); accounts are created
verified because the link proves email ownership. Session cookie
`dong_session`: HttpOnly, SameSite=Lax, `Secure` in production, Path=/,
30-day sliding expiry touched at most once/day; only the token hash is
stored server-side. Password reset revokes **all** sessions of the user.
Error shape is the standard `{error:{code,message,fields?,request_id}}`;
Persian messages from `src/i18n/fa.json`.

### T1.6 (brief T1.5) Rate limiting — ✅ DONE
`src/modules/auth/rate-limit.ts`: in-memory fixed-window limiter.
**Choice:** in-memory (documented trade-off) — v1 is a single monolith
instance (P9) and ADR-002 already avoided Redis via pg-boss; the
`hit(key, limit, windowMs)` interface is the seam for a shared store later.
Limits: login 5/min/IP; register/request 3/hour/IP; link issuance
(register + forgot) 1/min/email; forgot 3/hour/IP. Breach → `429 RATE_LIMITED`
with `Retry-After` header. Unit + route-level smoke tests pass.

### T1.7 (brief T1.6) Email adapter + outbox worker — ✅ DONE
- `MailjetEmailAdapter` (`src/adapters/email/mailjet.ts`): Send API v3.1 via
  `fetch`, Basic auth from `MAILJET_API_KEY`/`MAILJET_API_SECRET`, sender
  from `MAIL_FROM` (fallback `MAILJET_FROM_EMAIL`/`MAILJET_FROM_NAME`).
  `getEmailAdapter()` returns the Fake adapter when keys are absent — the
  app and worker run with zero real credentials.
- Persian templates (`src/adapters/email/templates.ts`) contain links only —
  never passwords (P10).
- Outbox (`src/jobs/email-outbox.ts`): `enqueueEmail` writes inside the
  domain transaction; `processOutboxBatch` claims due rows
  (`FOR UPDATE SKIP LOCKED`), sends, marks SENT; failures retry with
  exponential backoff (30s × 2^attempts, cap 1h); 5th failure → DEAD.
- Worker (`src/jobs/worker.ts`, `npm run worker`): pg-boss v12 queues
  `email.outbox.dispatch` (interval dispatch, singleton key) and
  `maintenance.idempotency-cleanup` (daily 03:17, deletes expired
  idempotency keys, ADR-008). Runs on the privileged connection.
- Demonstrated live: worker claimed the demo PENDING row → `SENT`
  (log: `{"msg":"email outbox batch processed","claimed":1,"sent":1,...}`).

### T1.8 (brief T1.7) Pages — ✅ DONE
RTL Persian pages (strings via `src/i18n/fa.json`): `/register` (email
request form), `/register/complete` (consumes `?token=`), `/login`,
`/forgot-password`, `/reset-password` (consumes `?token=`), and protected
`/app` (shows the logged-in user + logout / logout-all buttons;
unauthenticated → 307 redirect to `/login`, verified with curl).

### T1.9 (brief T1.8) Anti-enumeration — ✅ DONE
`register/request` and `password/forgot` return byte-identical
`200 {"ok":true}` whether or not the email exists (route test asserts
identical status + body); no email is sent for existing/unknown emails
respectively (service tests assert outbox counts). Login returns generic
`INVALID_CREDENTIALS` for unknown email and wrong password alike, with a
dummy Argon2 verify to blunt timing differences.

### T1.10 (brief T1.10) Fake adapters — ✅ DONE
`FakeEmailAdapter` (Phase 0) is the default adapter without Mailjet keys
and is used across tests; `FixedClock` drives all TTL tests.

### T1.11 (docs T1.9) Mailjet deliverability — ⏸ PENDING-OWNER
Not attempted, per instructions: blocked on the owner's Mailjet account
verification (DEC-2026-11-16-B). No account details or keys exist yet.
The adapter, outbox and worker are ready; the test is a send + inbox
check once keys are provided.

## Tests (test-plan §۶ scenario 1, §۷)
New in Phase 1: **34 tests** — unit 17 (password policy/Argon2 5, token core
5, rate limiter 2, email adapter/outbox backoff 5), integration 17 against
real Postgres `dong_test` (flow/outbox/RLS/reset/logout-all/token semantics
13 in `auth.flow.test.ts`; HTTP cookie contract, anti-enumeration identity,
validation shape, login rate-limit 4 in `auth.routes.test.ts`).
Full suite: **47 passed, 1 skipped** (Testcontainers, Docker-gated).
Note: `vitest.config.ts` now sets `fileParallelism: false` — integration
files share one real test DB and reset it with TRUNCATE; parallel files
deadlocked. Migrations in test setup are serialized with an advisory lock.

## Acceptance evidence
- `npm run build` ✅ (all v1 auth routes + pages listed), `npm run typecheck` ✅,
  `npm run lint` ✅, `npm run test` ✅ 47 passed / 1 skipped.
- Curl transcript against the production build (standalone server,
  NODE_ENV=production, `dong_dev`, FakeEmailAdapter):
  1. `GET /api/health` → `200 {"status":"ok","db":"up",…}`
  2. `POST /api/v1/auth/register/request {"email":"demo@example.com"}` → `200 {"ok":true}`; outbox row PENDING with the `/register/complete?token=…` link (token read from the outbox body — the DB stores only its hash).
  3. `POST /api/v1/auth/register/complete {token, display_name:"Demo User", password}` → `201` + user JSON + `Set-Cookie: dong_session=…` (cookie jar confirms `#HttpOnly_`, Secure flag TRUE, Path=/; SameSite=Lax asserted in route tests).
  4. `GET /api/v1/me` with cookie → `200` with the same user.
  5. Worker run → outbox row `SENT` (sent_at set).
  6. `POST /api/v1/auth/logout` → `200 {"ok":true}`; `GET /api/v1/me` after → `401 {"error":{"code":"UNAUTHENTICATED",…}}`.
  7. `POST /api/v1/auth/login` with the same credentials → `200` + fresh cookie.
  8. `GET /app` without session → `307 → /login`; `/login`, `/register`, `/forgot-password`, `/register/complete`, `/reset-password` all `200`.

## Conflicts & deviations (recorded, not silently resolved)
1. **Original brief vs api-spec:** the brief's first endpoint list
   (`/api/auth/register`, `verify-email`, `resend-verification`, …) conflicts
   with `docs/api-spec.md`; per the corrected brief, api-spec won (base
   `/api/v1`, two-step link registration, hashed session tokens). The
   brief's `EMAIL_NOT_VERIFIED` code is not applicable in this model (no
   unverified account state exists); `EMAIL_TAKEN` is used for the
   complete-time race. The brief's "resend 1/min/user" maps to the
   link-per-email limit (1/min) on register/request + forgot.
2. **Feature spec AUTH-3** says registration/login links live 30 minutes;
   the corrected brief allows 24h for the registration token — 24h used
   (PASSWORD_RESET stays 1h, INVITE 7d). Worth aligning the master spec.
3. **docs/tasks.md T1.7** (idempotency middleware, ADR-008): the
   `idempotency_keys` table and the 24h cleanup job are in place, but the
   middleware itself has no consumer yet — ADR-008 scopes it to financial
   write operations, which first exist in Phase 3. Deferred there.
4. **docs/tasks.md numbering** differs from the brief's (docs T1.5 = email,
   T1.6 = rate limit, T1.8 = pages, T1.9 = deliverability); the mapping is
   recorded in `specs/001-auth-users/plan.md`/`tasks.md`.
