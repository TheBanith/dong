# Phase 0 — Setup & Standards: Verification Report

Executed 2026-11-16 on the Muse VM (Ubuntu 24.04, Node v24.22.1, npm 10.9.4).
Normative list: `docs/tasks.md` فاز ۰ (T0.1–T0.8). Per the phase instructions,
the RLS outcome is recorded **here** (not in `docs/DECISIONS.md`) for the
project owner to ratify into DECISIONS.md as ADR-007's final decision.

## Docker verdict (affects T0.2 / T0.4)

- `docker.io` (29.1.3) and `docker-compose-v2` (2.40.3) were installed via apt.
- The daemon **cannot serve real containers on this VM**:
  - Default start fails: `failed to create NAT chain DOCKER: iptables …
    Permission denied` (no NET_ADMIN for the bridge driver in this sandbox).
  - With `--iptables=false --bridge=none` the daemon starts (Server 29.1.3),
    but then (a) image pulls fail — `TLS handshake timeout` to
    registry-1.docker.io — and (b) bridge=none means no container networking
    or port publishing, which Testcontainers and Compose both require.
- Consequence: `docker compose config` **validates** the compose file
  (services: postgres, app, worker, proxy), but `docker compose up` could
  **not** be executed here. Postgres was therefore provided by a locally
  installed PostgreSQL 16.15 (apt) instead of a container, and all DB-backed
  verifications below ran against it. The Phase 0 acceptance item
  "`docker compose up` brings up the empty app" remains **unverified** and
  should be re-run on the dev machine / production server where Docker works.

## PostgreSQL setup (local, this VM)

- `apt-get install postgresql` → PostgreSQL 16.15, cluster `16/main` on :5432.
- Role `dong` (CREATEDB) + database `dong_dev` created; app connects over TCP
  as `postgres://dong:***@127.0.0.1:5432/dong_dev` (see gitignored `.env`).
- Verified: `SELECT current_user, current_database()` → `dong | dong_dev`.

## Per-task results

### T0.1 — Next.js + TS strict, ESLint, Prettier, folder structure — ✅ DONE
- Scaffolded with create-next-app (Next **16.4.6**, React 19.3, Tailwind 4,
  App Router, src-dir) into a temp dir and merged into the repo root without
  touching `docs/`, `specs/`, `.specify/`, `ROADMAP.md`, `ANALYSIS.md`.
- `tsconfig` is `strict: true`; target raised ES2017 → **ES2022** (bigint
  literals are a hard requirement for the finance module). `@types/node`
  raised ^20 → ^24 to match the Node 24 runtime / Vitest 5 peer range.
- Prettier 3 (`.prettierrc.json`, `.prettierignore`) + scaffold ESLint flat
  config; `npm run lint` clean, `npx prettier --check` clean on all sources.
- Folder structure per plan §2.1 created: `src/app` (+`api/health`),
  `src/modules/{auth,users,groups,members,expenses,settlements,finance,receipts,notifications,reports}`,
  `src/adapters/{email,storage,ai,clock}`, `src/components`, `src/lib`,
  `src/i18n`, `src/db/{schema,migrations,seed}`, `src/jobs`,
  `tests/{unit,property,integration,e2e}`, `docker/`, plus adapter interface
  stubs (email incl. `FakeEmailAdapter`, storage, ai) and a finance-module
  README stating the P1 rules.

### T0.2 — Docker Compose + .env.example + standalone Dockerfile — 🟡 PARTIAL
- Written: `docker/Dockerfile` (multi-stage; `runner` = Next standalone,
  plus a `worker` stage running the same codebase via tsx),
  `docker/compose.yml` (app, worker, postgres with healthcheck, proxy=Caddy;
  Postgres on the internal network only, no published port; minio optional,
  commented), `docker/proxy/Caddyfile` (gzip, HSTS/security headers),
  `.env.example` (placeholders only — no real secrets).
- `next.config.ts` sets `output: "standalone"` and the build produces
  `.next/standalone/server.js` (verified by running it, see T0.6).
- Evidence: `docker compose config` → VALID, services listed. **Not**
  evidenced: an actual `docker compose up` (Docker verdict above).

### T0.3 — Drizzle + Postgres connection + empty first migration — ✅ DONE
- Installed `drizzle-orm` 0.45, `drizzle-kit` 0.31, `pg` 8.23, `zod` 4.
- `src/db/index.ts`: single `pg` Pool + Drizzle (ADR-009) with `pingDb()`.
- `drizzle.config.ts` at repo root; schema barrel `src/db/schema/index.ts`
  intentionally defines no tables yet (tables are phased, plan §7).
- First migration is the intentionally empty baseline
  `src/db/migrations/0000_phase0_baseline.sql` + `meta/_journal.json`;
  `npm run db:migrate` → "migrations applied successfully", and
  `drizzle.__drizzle_migrations` in `dong_dev` holds exactly 1 row.
- Hand-written SQL home established: `db/migrations/` (+ README, ADR-006).

### T0.4 — Vitest, fast-check, Testcontainers, CI — 🟡 PARTIAL
- `vitest` 5.1 + `fast-check` 4 installed and configured (`vitest.config.ts`,
  `@` alias). Suites: `tests/unit` (digits + smoke: clock adapter, error
  shape, i18n), `tests/property` (fast-check digit round-trips, 200 runs).
- Result: **`npm run test` → 13 passed, 1 skipped** (the skipped one is the
  Testcontainers suite).
- `testcontainers` 12 + `@testcontainers/postgresql` 12 installed;
  `tests/integration/postgres.testcontainers.test.ts` contains a real
  container test but is gated behind `DONG_TESTCONTAINERS=1` because Docker
  cannot serve containers on this VM (see verdict). It should be enabled on
  the dev machine/CI where Docker works. Equivalent DB guarantees on this VM
  were proven directly against local Postgres (T0.7, T0.8).
- CI: `.github/workflows/ci.yml` — checkout → Node 24 → `npm ci` → lint →
  typecheck → test → build. (Not executable from this VM; YAML reviewed and
  every step was run locally with the same commands, all green.)

### T0.5 — Tailwind RTL, local Persian font, i18n, digits, PWA — ✅ DONE
- Root layout: `<html lang="fa" dir="rtl">`; Tailwind 4 with the font wired
  through `@theme` in `globals.css`.
- Font: **Vazirmatn** (Regular + Bold, woff2, ~50 KB each) downloaded at
  setup time into `public/fonts/` and served locally via `@font-face` — no
  runtime CDN anywhere (the scaffold's Google-fonts Geist usage was removed).
  Verified: `GET /fonts/Vazirmatn-Regular.woff2` → 200 from the built app.
- `src/i18n/fa.json` starter keys + typed `t()` lookup (`src/i18n/index.ts`);
  UI strings come from the translation file (constitution P7).
- Digit helpers in `src/lib/digits.ts`: `toFaDigits`, `normalizeDigits`
  (Persian + Arabic-Indic + separators), `formatToman(bigint)` — unit-tested,
  incl. the financial-rules §4.3 golden total: `574040n → "۵۷۴٬۰۴۰"`, which is
  also rendered on the home page and verified in the built HTML.
- PWA: `public/manifest.webmanifest` (fa, rtl, standalone) linked from
  metadata → 200 from the built app; `public/sw.js` basic service worker
  that cache-firsts **only** fonts/`_next/static` and never caches pages or
  API/financial data; registered by `src/components/ServiceWorkerRegister.tsx`.

### T0.6 — Clock adapter, error shape, structured logger, /api/health — ✅ DONE
- `src/adapters/clock`: `Clock` interface, `systemClock`, `FixedClock`
  (deterministic, advance/set) — unit-tested.
- `src/lib/errors.ts`: `ApiError` + `errorBody` producing exactly
  `{error:{code,message,fields?,request_id}}` (plan §8) — unit-tested.
- `src/lib/logger.ts`: JSON-lines logger, every record carries `ts/level/msg`
  and `request_id` via `withRequest()`; header comment restates P10 (never
  log amounts).
- `GET /api/health` (`src/app/api/health/route.ts`): verified against the
  production build (`next build` + standalone `node server.js`):
  `HTTP 200 {"status":"ok","db":"up","time":…,"request_id":…}` with a real
  Postgres ping, `x-request-id` header, and the matching JSON log line.
  Home page verified: `lang="fa" dir="rtl"` and Persian-formatted amount in
  the served HTML; manifest/font/sw.js all 200 (after applying the same
  public/static copy steps the Dockerfile performs).

### T0.7 — RLS experiment (ADR-007) — ✅ DONE (experiment), recommendation below
Setup (script: `scripts/rls-experiment.sql`, re-runnable): scratch schema
`rls_experiment` with `groups`, `group_members`, `expenses` (10,003 rows);
role **`dong_app`** created by the superuser with **NOBYPASSRLS**
(verified `rolbypassrls = f`); RLS enabled on `expenses` with a
membership policy `EXISTS (SELECT 1 FROM group_members WHERE group_id =
expenses.group_id AND user_id = current_setting('app.user_id', true))`;
queries run as the non-owner `dong_app`.

Results (all as `dong_app`):
| Case | Visible expenses |
|---|---|
| No `app.user_id` set | **0 rows** (fail-closed) |
| `set_config('app.user_id','user-a', true)` in txn | **10,002 rows, group 1 only** |
| `set_config('app.user_id','user-b', true)` in txn | **1 row, group 2 only** |

Performance probe: the policy's EXISTS resolves through the
`group_members` PK index on `user_id = current_setting(...)`;
`EXPLAIN ANALYZE` count over ~10k rows: **execution ≈ 1.9 ms** — no
measurable problem at v1 scale.

**Recommendation: ADOPT RLS** as constitution P5 layer 4, *in addition to*
(not instead of) query scoping, with these operating rules:
1. The app must connect as a **non-owner, NOBYPASSRLS role** (table owners
   bypass RLS unless `FORCE ROW LEVEL SECURITY` is set — decide per table;
   safest is a dedicated app role + FORCE on financial tables).
2. Every domain transaction sets `set_config('app.user_id', …, true)` as its
   first statement — transaction-local, so it is safe with the pg Pool
   (ADR-009) as long as *all* domain work happens inside transactions.
3. Migrations, seeds, the worker's cross-user jobs (email outbox, cleanups)
   and backups need an explicit privileged path (separate role), designed in
   Phase 1 — this is the main added complexity.
4. Keep the Phase 2 permission-matrix tests as the primary guarantee; RLS is
   the safety net if a query ever forgets its membership scope.
Final ratification belongs in `docs/DECISIONS.md` (ADR-007) by the owner.

### T0.8 — Backup script + restore test — ✅ DONE
- `scripts/backup.sh`: `pg_dump` → `backups/dong_dev-<timestamp>.sql.gz`,
  30-day prune (plan §6). Executed: produced
  `backups/dong_dev-20261116-182826.sql.gz` (25 KB, gitignored folder).
- Restore test: created scratch DB `dong_restore_test`, restored the dump
  with `ON_ERROR_STOP=1` — clean restore; verified contents:
  `drizzle.__drizzle_migrations` = 1 row, `rls_experiment.expenses` = 10,003
  rows; scratch DB dropped afterwards. **Restore proven.**

## Acceptance criteria (tasks.md فاز ۰) — status
- "`docker compose up` brings up the empty app" — 🟡 **not verified on this
  VM** (Docker verdict); compose file + Dockerfile are written and
  config-validated, and the identical app was verified via
  `next build` + standalone server locally. Re-run on a Docker-capable host.
- "CI green" — 🟡 workflow file written; every CI step run locally, all
  green: lint ✅, typecheck ✅ (`tsc --noEmit`, strict), tests ✅ 13 passed /
  1 Docker-gated skip, build ✅ (Next 16.4.6, standalone output produced).
- "`DECISIONS.md` created" — ✅ exists in `docs/` (owned by the docs agent;
  untouched by Phase 0 as instructed).
- "RLS result recorded" — ✅ recorded above (T0.7) for ratification into
  ADR-007.

## Notes / deviations
- `create-next-app`'s generated `AGENTS.md` was dropped during the merge
  (repo-level agent rules live in the workspace, and the file only contained
  generic Next.js pointers).
- One stale-cache gotcha hit during verification: an old
  `tsconfig.tsbuildinfo` masked the target bump; it is gitignored
  (`*.tsbuildinfo`) and was removed before the passing typecheck run.
- `.env` exists locally with the dev database URL and is gitignored;
  `.env.example` carries placeholders only. No secrets are committed.
