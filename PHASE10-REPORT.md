# Phase 10 — Release & QA (LOCAL half): Verification Report

Executed 2026-11-17 on the Muse VM (Ubuntu 24.04, Node v24.22.1).
Scope: everything in T10.1–T10.5 that does **not** need the production
server. The on-server half (real `docker compose up`, TLS issuance
against public DNS, production backup + restore test, T1.9 Mailjet
deliverability) remains pending VPS access — see PHASE10-PREP.md for
the blockers and docs/OPS.md for the runbook that executes it.

Environment note: the VM had reset; PostgreSQL 16.15 and Docker were
restored from the OS package replay + apt, `scripts/setup-db.sql` was
re-run and all DBs re-migrated before any verification.

## Headline results

- **A real bug was found by the new E2E suite and fixed** (itemized
  preview, below) — the harness justified itself on its first run.
- **A real consistency bug was found by the load test and fixed**
  (balances snapshot isolation, below).
- Full suite: **284 passed, 1 skipped** (was 283; +1 regression test).
  Finance branch coverage still **100%** (thresholds enforced).
- E2E suite: **9 passed, 1 skipped** (scenario 8, by design).
- Build, typecheck, lint: green. `docker compose config`: VALID.
  Caddyfile: validated with the real Caddy binary (v2.10.2).

## T10.4 (config half) — Caddyfile TLS fix ✅

- `docker/proxy/Caddyfile`: the `:80` placeholder is replaced with the
  real site address `dong.cestmoi.ir`. Caddy now obtains/renews the
  Let's Encrypt certificate automatically and redirects HTTP→HTTPS;
  the existing security headers (HSTS, nosniff, same-origin referrer)
  are kept, and `-Server` strips the server banner.
- Validated with `caddy validate` (standalone Caddy 2.10.2 binary —
  the Docker daemon cannot run on this VM): "Valid configuration",
  with automatic HTTPS + HTTP→HTTPS redirects engaged.
- `docker/compose.yml` needed no change (ports 80/443 and the
  `caddy_data` persistence volume were already correct);
  `docker compose config` re-validated after the change.

## T10.3 — Playwright E2E harness ✅ (Financial-Gate gap closed)

- `@playwright/test` 1.65.1 (devDependency) + Chromium installed into
  the HOME cache (`~/.cache/ms-playwright`, PLAYWRIGHT_BROWSERS_PATH).
- `playwright.config.ts`: production build (`node .next/standalone/server.js`,
  port 3100) against a **dedicated `dong_e2e` database** (created and
  migrated by global setup via the project's own migration CLI);
  fa-IR locale, Asia/Tehran timezone; desktop + mobile (Pixel 7)
  projects; one worker, serial — the auth rate limits (AUTH-5:
  3 registrations/hour/IP, 5 logins/min/IP) are why the two shared
  users are seeded once in global setup through the real API and their
  sessions reused via storageState.
- `npm run test:e2e` = build + `scripts/prepare-standalone.mjs`
  (copies `public/` + `.next/static` into the standalone output, the
  same steps as the Dockerfile) + `playwright test`.
- Scenario coverage (test-plan §6): 1 register→complete→login→
  logout-all (real UI, token read from the email outbox) · 2 group +
  guests + invite claim (claim keeps the guest's display name, GRP-5)
  · 3 simple multi-payer expense + exact balance assertions ·
  4 itemized expense reproducing the financial-rules §4.3 example
  (preview total ۵۷۴٬۰۴۰; adjustments ۵۴٬۰۰۰ / ۲۴٬۳۰۰ / ۴۳٬۷۴۰ / ۲۰٬۰۰۰;
  the tip's odd Toman follows the member_id tie-break, so B/C may swap
  ۱۵۵٬۴۳۷/۱۵۵٬۴۳۶ — asserted accordingly) · 5 edit + version history
  (نسخه 2: ویرایش) + soft delete · 6+7 settlement recorded from the
  Simplify suggestion, over-debt warning shown and cleared, void with
  reason restores the debt · 9 notifications badge (Persian digits) +
  mark-all-read, Jalali monthly report, CSV download verified
  byte-for-byte BOM (`EF BB BF`) and Persian content · 10 Persian-digit
  amount input, Jalali month names in the report picker, amount-cap
  error that does not disclose the cap. Mobile project: RTL shell
  (`lang=fa`, `dir=rtl` asserted on both projects) + groups home.
- **Scenario 8 (receipt scan) is skipped with the reason recorded in
  the test**: Phase 8 is deferred by product decision
  DEC-2026-11-16-A (no AI provider; `src/modules/receipts` is
  intentionally empty), so there is no scan UI to drive.

### 🐛 Bug found by E2E #1 — itemized preview rejected valid requests (FIXED)

`POST /expenses/preview` ran the full write validation including
`assertPayerSum`. For ITEMIZED expenses the total is computed by the
server, so the client cannot state a matching payer sum before
previewing; the UI previews with a placeholder payer amount to learn
the total (ExpenseForm's documented design). Result: preview always
failed with 422 PAYER_SUM_MISMATCH, and — worse — submit with the
default empty payer amount failed the same way, because submit also
previews first. The itemized UI only worked if the user typed the
exact computed total as the payer amount in advance.

Fix (minimal, `src/modules/expenses/service.ts`): preview no longer
enforces the payer-sum rule; create/edit still enforce it fully, so
no write can violate financial-rules §5. Pinned by a new integration
regression test ("preview tolerates a placeholder payer amount").

## T10.1 — Security review ✅ (checklist)

| Item                                | Verdict            | Evidence / note                                                                                                                                                                                                                                                                                                                                                                           |
| ----------------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Permission matrix (endpoint × role) | PASS               | Covered by the Phase 2–9 integration suites (table tests per test-plan §5); unchanged this phase                                                                                                                                                                                                                                                                                          |
| HTTP security headers on the app    | **FIXED**          | next.config.ts now sets nosniff, X-Frame-Options DENY, Referrer-Policy same-origin, Permissions-Policy (camera/mic/geo off), HSTS on every response — previously headers existed only at Caddy. Verified live on `/` and on API responses                                                                                                                                                 |
| `X-Powered-By` leak                 | **FIXED**          | `poweredByHeader: false`; verified absent after rebuild                                                                                                                                                                                                                                                                                                                                   |
| Session cookie flags                | PASS               | Verified live: HttpOnly, Secure (production), SameSite=Lax, Path=/; DB stores only the SHA-256 hash (ADR-001)                                                                                                                                                                                                                                                                             |
| CSRF posture                        | PASS (documented)  | Cookie auth + SameSite=Lax: cross-site POSTs arrive without the cookie → 401 (verified shape). All mutations require `Content-Type: application/json` (a cross-origin simple request cannot send it without a CORS preflight, and no CORS headers are emitted — verified absent). No Origin-check middleware: acceptable residual for this posture; adding one is a listed recommendation |
| Rate limits                         | PASS               | Login 5/min/IP, register 3/h/IP, link 1/min/email, forgot 3/h/IP (AUTH-5), 429 + Retry-After; in-memory store documented as single-instance-only (rate-limit.ts)                                                                                                                                                                                                                          |
| Error responses                     | PASS               | Standard shape only; verified 401 body carries code/message/request_id — no stack traces, no internals. Unknown errors collapse to a generic 500                                                                                                                                                                                                                                          |
| Logs                                | PASS               | Grepped the server log after the full load run: zero amounts, zero email addresses/bodies (P10); records carry ids + request_id only                                                                                                                                                                                                                                                      |
| Upload/file paths                   | PASS (n/a surface) | Storage adapter is interface-only in v1 (receipts deferred); `public/` holds only static assets; `/storage/*` → 404 verified. When Phase 8 lands, uploads must stay behind the adapter + an authenticated route — noted as a launch checklist item for that phase                                                                                                                         |
| RLS / membership scoping            | PASS               | Spot-verified fail-closed during this phase's own probing: a `dong_app` query with an unset `app.user_id` returned 0 rows                                                                                                                                                                                                                                                                 |

Recommendations (not applied — beyond "cheap and safe"):

1. **CSP**: add a Content-Security-Policy with a nonce pipeline for
   Next's inline runtime scripts (a naive `default-src 'self'` breaks
   the app; needs its own change + E2E pass).
2. **Origin/Referer check** on mutating API routes as CSRF
   defence-in-depth on top of SameSite=Lax.
3. **Compose role separation**: wire `APP_DATABASE_URL` (dong_app,
   NOBYPASSRLS) into docker/compose.yml so production runtime queries
   run under RLS like local dev does (see docs/OPS.md "Known gap").
4. Repo-wide `prettier --check` drift: 26 pre-existing files are not
   prettier-clean (predates this phase; all files touched this phase
   are clean). One dedicated formatting commit would settle it.

## T10.2 — Light load test ✅ (`scripts/load-test.ts`)

Method: production build locally; the script registers a user via the
real API, creates a 6-member group, bulk-seeds **1,000 expenses**
(EQUAL splits computed with the real finance module; deferred DB
triggers verified the sums at commit), ANALYZEs, then runs **300
requests at 50 concurrent clients** (150 balance reads, 100 monthly
report reads, 50 expense writes with unique Idempotency-Keys).

Results (this VM: ~1.5 shared vCPU, app + Postgres + load client on
one box):

| Endpoint            | n   | errors | p50      | p95      | max      |
| ------------------- | --- | ------ | -------- | -------- | -------- |
| GET balances        | 150 | 0      | 3,008 ms | 3,589 ms | 3,981 ms |
| GET reports/monthly | 100 | 0      | 3,282 ms | 3,885 ms | 4,456 ms |
| POST expenses       | 50  | 0      | 2,669 ms | 3,502 ms | 3,952 ms |

- **Zero errors** and the Σ balances invariant held after the run.
- Single-request cost is the meaningful query figure here: balances
  over 1,050 expenses ≈ **85 ms end-to-end**, heaviest aggregate
  18 ms in `EXPLAIN ANALYZE` — comfortably inside test-plan §7's
  "1,000 expenses < 300 ms" computation target. Query plans are
  healthy (planner picks a seq scan while the table is small; the
  `(group_id, member_id)` indexes on payers/splits already exist for
  larger data). **No index migration is warranted.**
- The ~3 s p50 under 50-way concurrency is queueing on a starved
  sandbox CPU, not query cost: raising the pg pool 10 → 25
  (`PG_POOL_MAX`, new env knob, default unchanged) moved p50 only
  3,175 → 2,907 ms in a control run. On the VPS this workload
  (50 simultaneous users) is far beyond v1's expected load; re-run
  `scripts/load-test.ts` there after deploy for a representative read.

### 🐛 Bug found by the load test #2 — balances could mix snapshots (FIXED)

The first load run logged **71 × "balance invariant violated:
Σ balances ≠ 0"**. Cause: `aggregateGroupBalances` ran the member list
and each SUM as separate statements; under READ COMMITTED each
statement sees a new snapshot, so a concurrent expense commit landing
between two SUMs produced a transiently inconsistent response (the
records themselves were always correct — the deferred triggers held;
the final Σ check was 0).

Fix (`src/modules/balances/service.ts`): all four aggregates + the
member list are now ONE SQL statement (LEFT JOINs of per-member SUM
subqueries) = one snapshot; SQL still only aggregates and the formula
stays in the finance module (P1/P4). Re-ran the identical workload:
**0 invariant violations**, same latency profile. Note: the monthly
report still reads its sections in separate statements, so a report
generated mid-write can show section totals from adjacent snapshots
— cosmetic, documented here as a known follow-up rather than fixed
(the balances path was the one with an invariant contract).

## T10.4/T10.5 — Deployment readiness ✅ (local half)

- `scripts/deploy.sh` (idempotent, runs on the VPS): prerequisite
  checks → first-run `.env` bootstrap with **secrets generated on the
  server** (`openssl rand`, mode 600, never printed/committed) →
  pre-deploy `pg_dump` backup → image build → Postgres up → migrations
  via the worker image → full stack up → smoke tests (HTTP→HTTPS
  redirect + `/api/health` via `--resolve`). `bash -n` clean.
- `docs/OPS.md`: deploy/update/rollback procedures, env-var table
  (incl. `APP_BASE_URL=https://dong.cestmoi.ir`), TLS notes, backup
  policy + cron line + off-server copy requirement, a step-by-step
  restore runbook, log locations, health-check guidance, and the
  compose role-separation gap. README links to it.
- `.env.example`: documents the production `APP_BASE_URL` and the new
  optional `PG_POOL_MAX`.
- Still owed on the server (unchanged from PHASE10-PREP.md): the first
  `docker compose up`, Let's Encrypt issuance against live DNS, the
  **production restore test**, off-server backup destination, Mailjet
  keys (T1.9), and the Testcontainers suite (needs Docker anywhere).
- T10.5 dark mode: not implemented — optional in tasks.md and no
  design tokens exist for it; skipped deliberately, listed here so
  the omission is a decision, not an oversight.

## Acceptance

- `npm run test` → **284 passed, 1 skipped** (Testcontainers, Docker-gated)
- `npm run test:coverage` → finance thresholds hold (100% branches)
- `npm run test:e2e` → **9 passed, 1 skipped** (scenario 8, documented)
- `npm run build` / `typecheck` / `lint` → green
- `docker compose config` → VALID · Caddyfile `caddy validate` → Valid
- Working tree contains no `.env` and no secrets; E2E auth state is
  gitignored (`tests/e2e/.auth/`)
