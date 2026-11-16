# Feature 003 — Simple Expense Engine (Finance Core): Tasks

Mapping: parent brief T3.1–T3.9 ↔ `docs/tasks.md` فاز ۳ numbering noted per item.
Work is TDD-style (constitution working rule 2): finance tests are written
from the financial-rules worked examples BEFORE the implementation.

- [x] **T3.1** `src/modules/finance/split.ts`: `splitLargestRemainder` (deterministic LR; ties by `member_id` asc; zero-weight → 0; negative total = distribute magnitude, then negate) + unit tests from financial-rules §۲ examples + fast-check properties 1–4 (exact sum, zero-weight, |share − exact| < 1, order independence). *(docs T3.1/T3.2)*
- [x] **T3.2** `src/modules/finance/simple.ts`: `computeSimpleSplit` for EQUAL / SHARES / PERCENT (integer percents, Σ = 100) / EXACT; ITEMIZED rejected (`ITEMIZED_NOT_IMPLEMENTED`); cap → `AMOUNT_NOT_ALLOWED`. Golden tests: every §۳ worked example + error cases. *(docs T3.1)*
- [x] **T3.3** Finance coverage: vitest v8 coverage scoped to `src/modules/finance`; 100% branch coverage reached and reported. *(plan §۹, test-plan §۸)*
- [x] **T3.4** Migration `db/migrations/0003_phase3_expenses.sql`: `expenses`, `expense_payers`, `expense_splits`, `expense_versions` + composite FKs + CHECKs + deferred constraint triggers (Σ payers = Σ splits = total, ≥ 1 row each) + FORCE RLS membership policies + grants; Drizzle mirror `src/db/schema/expenses.ts`. Direct-SQL tests prove commit-time rejection. *(docs T3.3/T3.4)*
- [x] **T3.5** `POST /api/v1/groups/{id}/expenses` (create): session + membership, `Idempotency-Key` (ADR-008: replay / 409 on reuse), Zod (note ≤ 500, C4; date ≤ today+1 Asia/Tehran via Clock, C3), member/category validation, finance-only computation, version v1 + audit in one transaction. *(docs T3.5)*
- [x] **T3.6** `GET` list (filters from/to/category_id/member_id, cursor pagination, `include_deleted` Admin+) + `GET` detail (expense + payers + splits + current version). *(docs T3.6)*
- [x] **T3.7** `PUT` edit (`expected_version` → `409 VERSION_CONFLICT`, row lock, recompute, version v+1, audit; creator or Admin+) + `DELETE` soft delete (version row + audit; creator or Admin+) + `GET …/versions`. *(docs T3.6)*
- [x] **T3.8** `POST /api/v1/groups/{id}/expenses/preview`: full validation + finance computation, persists nothing. *(docs T3.7)*
- [x] **T3.9** UI: expense section on the group page, create form (multi-payer, 4 split methods, participant checkboxes), expense detail with splits + version history, edit + delete; fa.json strings; Gregorian date input (Jalali = Phase 9). *(docs T3.8, adapted per brief)*
- [x] **T3.10** Integration tests (real `dong_test`): full lifecycle, all split methods end-to-end, idempotency, concurrency conflict, trigger rejection, cross-group isolation, non-member 404, rollback cleanliness. *(test-plan §۴)*

## Acceptance
`npm run build`, `npm run typecheck`, `npm run lint`, full `npm run test`
green; finance branch coverage reported (target 100%); curl walkthrough
against the production build (EQUAL 100,000 among 3 → 33,334/33,333/33,333,
preview, edit, delete); report in `PHASE3-REPORT.md`.
