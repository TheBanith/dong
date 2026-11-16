# Feature 001 — Auth & Users: Tasks

Mapping: parent brief T1.1–T1.10 ↔ `docs/tasks.md` فاز ۱ numbering noted per item.

- [x] **T1.1** Migration `db/migrations/0001_phase1_auth.sql`: `pg_trgm`, `users`, `sessions`, `auth_tokens`, `currencies` (+ IRR seed), `idempotency_keys`, `email_outbox` + indexes (incl. `users_email_trgm`); hand-written migration runner wired into `npm run db:migrate`; applied to `dong_dev`. *(docs T1.1)*
- [x] **T1.2** RLS groundwork (ADR-007): `dong_app` NOBYPASSRLS runtime role, `withUserTransaction` helper (`set_config('app.user_id',…,true)`), privileged path for migrations/worker/auth-boundary; RLS policies on Phase 1 tables; health check keeps working.
- [x] **T1.3** Passwords: Argon2id via `@node-rs/argon2` (OWASP params), min length 8 (C2), Zod policy. *(docs T1.2)*
- [x] **T1.4** One-time token service: hashed storage, TTLs REGISTER 24h / PASSWORD_RESET 1h / INVITE 7d, atomic single-use, scoped by purpose. *(docs T1.3)*
- [x] **T1.5** Endpoints per api-spec: register/request, register/complete, login, logout, logout-all, password/forgot, password/reset, `GET /api/v1/me`; session cookie HttpOnly/Secure(prod)/SameSite=Lax, 30-day sliding (touch ≤ 1/day); session stored hashed only. *(docs T1.3/T1.4)*
- [x] **T1.6** Rate limiting: login 5/min/IP, register 3/hour/IP, link resend 1/min/email; `429 RATE_LIMITED` + `Retry-After`. *(docs T1.6)*
- [x] **T1.7** Email: Mailjet adapter (Send API v3.1) behind Email adapter, Fake when no keys; outbox + pg-boss worker, exponential backoff, max 5 attempts → DEAD; Persian templates; idempotency-key cleanup job. *(docs T1.5/T1.7)*
- [x] **T1.8** Pages: `/register`, `/register/complete`, `/login`, `/forgot-password`, `/reset-password`, protected `/app`; RTL + i18n strings. *(docs T1.8)*
- [x] **T1.9** Anti-enumeration: register/request & password/forgot responses identical whether or not the email exists. *(docs T1.3)*
- [x] **T1.10** Tests: unit (password policy, token core with FixedClock, rate limiter) + integration on real Postgres (`dong_test`): full flow, expired/used token, reset flow, logout-all, rate-limit smoke. Fake adapters complete for dev/test. *(acceptance: docs فاز ۱)*
- [ ] **T1.11** Mailjet deliverability test — **PENDING-OWNER** (blocked on owner's Mailjet account verification; no keys). *(docs T1.9)*

## Acceptance
`npm run build`, `npm run typecheck`, `npm run lint`, full `npm run test` green;
register→complete→login→me→logout demonstrated with curl against the production
build (FakeEmailAdapter; token read from the outbox row); report in `PHASE1-REPORT.md`.
