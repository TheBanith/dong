# Feature 004 — Balances: Tasks

Mapping: parent brief T4.1–T4.4 ↔ `docs/tasks.md` فاز ۴ numbering noted per item.
Work is TDD-style (constitution working rule 2): finance tests are written
from the financial-rules §۵/§۶ scenario BEFORE the implementation.

- [x] **T4.1** `src/modules/finance/balances.ts`: `computeBalances` (pure; paid − share + settlementsReceived − settlementsSent; optional settlement aggregates defaulting to 0n so Phase 5 plugs in unchanged; output sorted by member_id; duplicate → `DUPLICATE_MEMBER`) + unit tests: §۵/§۶ golden scenario (A +40,000 / B −10,000 / C −30,000), ADR-003 settlement effect, empty input + fast-check property «Σ balances = 0» (1000 runs). Finance branch coverage stays 100%. *(docs T4.1/T4.2)*
- [x] **T4.2** `GET /api/v1/groups/{id}/balances` + `src/modules/balances/service.ts`: session + active membership (Phase 2 contract); SQL aggregates paid/share over non-deleted expenses only; ALL members incl. inactive/guests/zero-balance (BAL-4); math delegated to `computeBalances`; response carries per-member balances + `total` = 0; balances never stored. *(docs T4.3)*
- [x] **T4.3** UI: balances section on `/app/groups/[id]` — طلبکار / بدهکار / تسویه chips + Persian-formatted amounts from the endpoint data; `balances.*` strings in fa.json. *(docs T4.4)*
- [x] **T4.4** Deactivation hook: in `deactivateMember`, non-zero computed balance → `422 MEMBER_HAS_BALANCE` (balance in `fields`); zero balance deactivates as before; integration tests for both cases; Phase 2 expectations checked for conflicts (none found — Phase 2 fixtures carry no expenses). *(docs T4.3)*
- [x] **T4.5** Integration tests (real `dong_test`): golden scenario end-to-end via the Phase 3 expense service; soft-delete → recompute (Σ stays 0); zero-activity member present with 0; non-member 404 / inactive caller 403; route-level HTTP test; 1000-expense balance computation < 300 ms. *(test-plan §۳ properties 5/7, §۷)*

## Acceptance
`npm run build`, `npm run typecheck`, `npm run lint`, full `npm run test`
green; finance branch coverage 100%; curl walkthrough against the production
build reproducing the golden-scenario balances via the API; report in
`PHASE4-REPORT.md`.
