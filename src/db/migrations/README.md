# src/db/migrations

Drizzle-Kit generated migrations live here (`npm run db:generate`).

Phase 0 baseline: `0000_phase0_baseline.sql` is the intentionally empty first
migration (no tables yet — tables are phased, see plan §7).

Hand-written SQL for advanced constraints (triggers / constraint triggers,
ADR-006) does NOT go here — it lives in `db/migrations/` at the repo root.
