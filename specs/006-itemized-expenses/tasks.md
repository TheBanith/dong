# Feature 006 — Itemized Expenses: Tasks

Mapping: parent brief T7.1–T7.5 ↔ `docs/tasks.md` فاز ۷ (T7.1–T7.5)
numbering noted per item. Work is TDD-style (constitution working
rule 2): the §۴.۳ golden tests are written BEFORE `computeItemized`.
The Financial Gate (P8) was approved by the owner on 2026-11-17
(GATE-2026-11-17), so this feature may proceed.

- [x] **T7.1** `src/modules/finance/itemized.ts`: `computeItemized`
  (pure, bigint) — per-item LR, subtotal, DISCOUNT (percent via
  `round_half_up` permille on subtotal / fixed; `D ≤ subtotal`;
  PROPORTIONAL base = item shares, EQUAL = participants), net shares,
  SERVICE/TAX/TIP computed on net (never compounded), distribution
  (PROPORTIONAL base = net shares per C5; EQUAL fallback when
  `Σ net_share = 0`), fixed type order DISCOUNT → SERVICE → TAX → TIP,
  full breakdown output (item shares, per-adjustment computed amounts +
  signed deltas). Unit tests: §۴.۳ verbatim, no-adjustments,
  discount-only, fixed discount > subtotal ✗, 100% discount + fixed
  service fallback, 9.5% permille, round-half-up boundary, all error
  branches. Finance branch coverage stays 100%. *(docs T7.1)*
- [x] **T7.2** Property 6 (`tests/property/finance.property.test.ts`,
  1000 runs): random sane itemized inputs → `Σ share = total`,
  `total = net + service + tax + tip`, no negative final share.
  *(docs T7.2)*
- [x] **T7.3** Migration `db/migrations/0005_phase7_itemized.sql`:
  `expense_items`, `expense_item_assignments`, `expense_adjustments`
  (composite FKs, CHECKs — line_total > 0, weight > 0, quantity ≥ 1,
  permille 0..1000, mode/value consistency, computed_amount ≥ 0;
  `UNIQUE (expense_id, type)` for C5), FORCE RLS + membership
  policies, app-role grants, and the extended deferred
  `assert_expense_sums()` (ITEMIZED: ≥ 1 item and
  `Σ line_total + Σ signed computed_amount = total_amount`) +
  direct-SQL rejection tests. Drizzle schema mirror. *(docs T7.3)*
- [x] **T7.4** Service + API: expense create/edit/preview accept
  ITEMIZED (server-computed total; client total must match or be
  absent; participants = union of assignees; ≤ 100 items → 422;
  snapshots include items + adjustments); detail response carries
  items (assignments + per-item shares) and adjustments
  (computed_amount), recomputed on read via the finance module;
  integration tests on real `dong_test` (golden §۴.۳ end-to-end,
  balances, edit → v2, preview persists nothing, invalid cases).
  *(docs T7.4)*
- [x] **T7.5** [P] UI: `ExpenseForm` ITEMIZED mode (dynamic item rows
  with per-member weight inputs; adjustment rows with
  type/mode/value/split-type; live preview of per-member finals) and
  the detail-page itemized breakdown (items, adjustments with
  computed amounts, final shares); strings in `fa.json`. *(docs T7.5)*

**Acceptance:** خروجی دقیقاً مطابق مثال §۴.۳ (total 574,040; finals
263,167/155,437/155,436) — unit + integration + production-build curl
walkthrough posting the exact api-spec JSON example; Property ۶ سبز؛
full suite green; finance coverage 100%.
