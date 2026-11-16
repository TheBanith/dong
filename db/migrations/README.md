# db/migrations (hand-written SQL)

Per ADR-006, Drizzle cannot generate triggers / constraint triggers, so those
are written by hand as plain SQL files in this folder and covered by their own
integration tests.

Naming: `NNNN_description.sql`, applied in order, forward-only and backward
compatible with the previous app version (plan §6).

Phase 0: no hand-written migrations yet. The first ones arrive in Phase 3
(deferred constraint triggers asserting Σ payers = total and Σ splits = total).
