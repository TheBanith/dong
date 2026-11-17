# دنگ / Dong

Persian (RTL) PWA for recording and settling shared group expenses.
Normative documents live in `docs/` (constitution outranks everything);
feature specs live in `specs/`; see `ROADMAP.md` for the phase → feature map
and `PHASE0-REPORT.md` for the Phase 0 verification record.

## Stack

Next.js + TypeScript (strict) monolith · PostgreSQL · Drizzle ORM ·
Tailwind CSS (RTL) · Zod · pg-boss (from Phase 1) · in-house auth (Phase 1) ·
Vitest + fast-check + Playwright · Docker Compose deployment.

## Develop

```bash
cp .env.example .env   # fill in DATABASE_URL etc. — never commit .env
npm install
npm run db:migrate     # apply Drizzle migrations
npm run dev            # http://localhost:3000  (GET /api/health for a health check)
```

Checks (all must pass before any phase is considered done):

```bash
npm run lint && npm run typecheck && npm run test && npm run build
npm run test:e2e   # Playwright E2E vs the production build (tests/e2e, dong_e2e DB)
```

Operations (deploy, backups, restore, rollback): **docs/OPS.md**.
Production deploy on the VPS is `scripts/deploy.sh`.

## Layout

```
docs/        normative documents (constitution, spec, plan, tasks, …)
specs/       per-feature specs (spec-kit layout, .specify/memory/constitution.md)
src/app/     routes: (auth), (dashboard), api/…  ·  src/modules/  domain modules
src/modules/finance/   the ONLY place money is calculated (constitution P1)
src/adapters/          email, storage, ai, clock (vendor independence, P6)
src/db/      Drizzle schema, generated migrations, seed
db/migrations/         hand-written SQL (triggers etc., ADR-006)
tests/       unit, property, integration, e2e
docker/      Dockerfile (standalone), compose.yml, proxy/Caddyfile
scripts/     backup.sh, deploy.sh, load-test.ts, prepare-standalone.mjs, rls-experiment.sql
```

## Backup

`scripts/backup.sh` writes a gzipped `pg_dump` to `backups/` (30-day
retention). Restore is a plain `gunzip -c <file> | psql <url>` — verified in
Phase 0 (see PHASE0-REPORT.md, task T0.8).
