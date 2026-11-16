# Feature 001 — Auth & Users: Technical Plan

- **Feature spec:** `specs/001-auth-users/spec.md` · **Normative contracts:** `docs/api-spec.md` (Auth section, base `/api/v1`), `docs/plan.md` §۵ (ADR-001, ADR-002), §۷ (Phase 0–1 tables), `docs/DECISIONS.md` (ADR-001/002/007/008/010, CLARIFY C2).
- **Constitution gates:** P5 (defence in depth incl. RLS layer 4), P6 (adapters), P7 (Persian-first), P10 (no password in email, no email exposure to other members).

## Summary

In-house auth (ADR-001): two-step email-link registration, Argon2id passwords,
DB sessions stored **only as hashes**, one-time tokens stored **only as hashes**,
transactional email via `email_outbox` + pg-boss worker (ADR-002) with a Mailjet
adapter behind the Email adapter interface (Fake adapter when no keys).

## Decisions & choices

### API surface (api-spec wins over earlier drafts)
- `POST /api/v1/auth/register/request` `{email}` → **always** `200 {ok:true}` (anti-enumeration).
- `POST /api/v1/auth/register/complete` `{token, display_name, password}` → creates user + session cookie.
- `POST /api/v1/auth/login` `{email, password}` → session cookie; generic `401 INVALID_CREDENTIALS`.
- `POST /api/v1/auth/password/forgot` `{email}` → always `200 {ok:true}`; link only if the user exists.
- `POST /api/v1/auth/password/reset` `{token, password}` → sets password, revokes **all** sessions of the user.
- `POST /api/v1/auth/logout` / `POST /api/v1/auth/logout-all`.
- `GET /api/v1/me` → own profile (`id`, `email`, `display_name`, `created_at`).

### Tokens (one-time token service)
- Raw token: 32 random bytes, base64url. DB stores `SHA-256(token)` only.
- Purposes & TTL: `REGISTER` 24h, `PASSWORD_RESET` 1h, `INVITE` 7d (used by Phase 2).
- Single-use enforced atomically (`UPDATE … SET used_at WHERE used_at IS NULL AND expires_at > now RETURNING`).
- Error distinction: unknown → `TOKEN_INVALID`, consumed → `TOKEN_USED`, past TTL → `TOKEN_EXPIRED`.

### Sessions
- Cookie `dong_session`: raw token in cookie, `SHA-256` hash in `sessions.token_hash`.
- `HttpOnly`, `SameSite=Lax`, `Secure` in production, `Path=/`.
- 30-day expiry, sliding: `last_seen_at`/`expires_at` refreshed at most once per day.
- `logout-all` deletes all of the user's session rows (ADR-001).

### Passwords
- `@node-rs/argon2` (Argon2id), OWASP parameters: memory 19 MiB, time cost 2, parallelism 1, output 32 B.
- Policy (CLARIFY C2): minimum length 8 (max 128), validated with Zod at the API boundary.

### Data model (hand-written SQL, ADR-006) — `db/migrations/0001_phase1_auth.sql`
Tables (plan §۷ Phase 0–1): `users`, `sessions`, `auth_tokens`, `currencies`
(seed IRR/Toman only), `idempotency_keys`, `email_outbox` (+ indexes:
`users_email_trgm` GIN trigram via `pg_trgm`, outbox `(status, next_attempt_at)`).
Drizzle schema mirrors the tables in `src/db/schema/` for typed queries.
A small runner (`scripts/migrate-handwritten.ts`) applies `db/migrations/*.sql`
in order and records them in `public.handwritten_migrations`.

### RLS groundwork (ADR-007, adopted 2026-11-16)
- Roles: `dong` = owner / privileged path (migrations, worker, auth-boundary
  lookups — login by email, session-by-token, token consume; owner bypasses RLS
  because Phase 1 tables do **not** use `FORCE`, see report), `dong_app` =
  runtime role, `NOBYPASSRLS`, non-owner.
- `withUserTransaction(userId, fn)` (src/db/transactions.ts): app pool,
  `BEGIN`, `set_config('app.user_id', …, true)` first statement, `COMMIT`.
- RLS enabled with self-scoped policies on `users` (own row), `sessions` and
  `auth_tokens` (`user_id = app.user_id`), `idempotency_keys` (own rows);
  `email_outbox` has RLS enabled and **no** policy/grants for `dong_app`
  (worker-only). `currencies` is public reference data (SELECT grant, no RLS).

### Rate limiting
In-memory fixed-window limiter (single-instance v1 monolith; documented
trade-off — move to a shared store if the app ever scales out):
login 5/min/IP, register/request 3/hour/IP + 1/min/email,
password/forgot 3/hour/IP + 1/min/email. Breach → `429 RATE_LIMITED` + `Retry-After`.

### Email (ADR-002)
- `MailjetEmailAdapter`: Send API v3.1 via `fetch`, Basic auth from
  `MAILJET_API_KEY`/`MAILJET_API_SECRET`, sender from `MAIL_FROM`
  (fallback `MAILJET_FROM_EMAIL`/`MAILJET_FROM_NAME`).
- No keys → `FakeEmailAdapter` (dev/test). Selection in `getEmailAdapter()`.
- Outbox worker: pg-boss job `email.outbox.dispatch`; a batch function claims
  due rows (`FOR UPDATE SKIP LOCKED`), sends, marks `SENT`; failures retry
  with exponential backoff (30s × 2^attempts, capped 1h), after 5 attempts → `DEAD`.
  Worker also runs the ADR-008 idempotency-key cleanup (expired > 24h).

### Pages (RTL, strings from `src/i18n/fa.json`)
`/register` (email request form), `/register/complete` (token from query →
display name + password), `/login`, `/forgot-password`, `/reset-password`,
`/app` (protected placeholder; unauthenticated → redirect `/login`).

## Testing (test-plan §۶ scenario 1 + §۷)
- Unit: password policy + Argon2 verify, token TTL/single-use semantics with `FixedClock` (pure token core), rate limiter windows.
- Integration (real local Postgres, `dong_test` DB): full register→outbox→complete→login→me→logout flow, expired token, used token, reset end-to-end (+ old sessions revoked), logout-all, anti-enumeration identical responses, rate-limit smoke.
- Testcontainers suite stays Docker-gated (Docker unavailable on this VM).
