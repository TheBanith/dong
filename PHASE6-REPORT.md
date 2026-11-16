# Phase 6 Report — Feature 006: Itemized Expenses (master plan Phase 7)

**Status: complete.** The Financial Gate approval was committed first
(`98e7796` "Docs: Financial Gate approved (GATE-2026-11-17)"), then the
feature per `specs/006-itemized-expenses/plan.md` / `tasks.md` (T7.1–T7.5,
all checked off).

## Per-task status

- **T7.1 `computeItemized` (finance, pure bigint)** — done.
  `src/modules/finance/itemized.ts` implements financial-rules §۴ exactly:
  per-item Largest Remainder by assignment weights → item shares;
  DISCOUNT first (percent = `round_half_up(subtotal × ‰ / 1000)` on the
  items subtotal; PROPORTIONAL base = item shares, EQUAL = one weight per
  participant); net shares; SERVICE/TAX/TIP amounts computed on the **net**
  (never compounded) and distributed PROPORTIONAL on net shares (C5) or
  EQUAL; fixed application order DISCOUNT → SERVICE → TAX → TIP regardless
  of input order; §۴.۲ fallback (Σ net_share = 0 with a positive amount to
  distribute → PROPORTIONAL degrades to EQUAL among participants). Output
  carries the full breakdown: per-item shares, subtotal, net, and per
  adjustment the computed amount plus signed per-member deltas (DISCOUNT
  negative). New `FinanceError` codes: `EMPTY_ITEMS`,
  `INVALID_ADJUSTMENT`, `DUPLICATE_ADJUSTMENT`,
  `DISCOUNT_EXCEEDS_SUBTOTAL`, `NEGATIVE_NET_SHARE`.
  23 unit tests incl. the §۴.۳ golden example **verbatim** (item shares
  250,000/145,000/145,000; discount 54,000 → 25,000/14,500/14,500; net
  486,000; service 24,300; tax 43,740; tip 6,667/6,667/6,666; finals
  **263,167 / 155,437 / 155,436**, total **574,040**), no-adjustments,
  discount-only (percent/fixed × PROPORTIONAL/EQUAL), 100% discount +
  fixed-service EQUAL fallback, 9.5% (95‰), round-half-up boundary
  (0.5 up / 0.4 down), and every error branch.
- **T7.2 Property 6** — done. fast-check, 1000 runs: Σ final shares =
  computed total exactly, total = net + service + tax + tip, no negative
  final share (generator keeps discounts ≤ ½ subtotal; inputs that would
  drive a net share negative are excluded via `fc.pre`, matching the
  NEGATIVE_NET_SHARE rejection below).
- **T7.3 Migration `0005_phase7_itemized.sql`** — done. `expense_items`,
  `expense_item_assignments`, `expense_adjustments` with composite FKs,
  CHECKs (line_total > 0, quantity ≥ 1, weight > 0, permille 0..1000,
  mode/value consistency, computed_amount ≥ 0 as a magnitude with the sign
  carried by type), `UNIQUE (expense_id, type)` enforcing C5, FORCE RLS +
  membership policies, app-role grants. `assert_expense_sums()` extended
  (CREATE OR REPLACE): for ITEMIZED it additionally requires ≥ 1 item and
  `Σ line_total + Σ signed(computed_amount) = total_amount` at COMMIT;
  deferred constraint triggers on all three new tables. Drizzle mirror
  added. Direct-SQL tests prove COMMIT-time rejection of an inconsistent
  itemized expense and acceptance of a consistent one.
- **T7.4 Service + API** — done. The Phase 3 endpoints accept
  `split_method: "ITEMIZED"` (the ITEMIZED_NOT_IMPLEMENTED rejection is
  gone). The total is **computed by the server**; a client-sent
  `total_amount` may be absent or must equal the computed total
  (→ 422 `SUM_MISMATCH`); the payer sum is validated against the computed
  total (→ 422 `PAYER_SUM_MISMATCH`). Participants = union of item
  assignees; ≤ 100 items → 422 `LIMIT_EXCEEDED` (C4); duplicate adjustment
  type → 422 `DUPLICATE_ADJUSTMENT` (C5); assignee outside the group →
  422 `MEMBER_NOT_IN_GROUP`. Create/edit persist items, assignments and
  adjustments (with computed amounts) atomically in the same transaction
  as payers/splits; edits replace them under the existing versioning rules
  and snapshots include items + adjustments. Preview computes without
  persisting. Detail responses for ITEMIZED include items with
  assignments + per-item member shares and adjustments with
  `computed_amount` (breakdown recomputed on read through the finance
  module — see deviations).
- **T7.5 UI** — done. `ExpenseForm` gains an ITEMIZED mode: dynamic item
  rows (name, line total, quantity, per-member assignment checkboxes with
  weight inputs), adjustment rows (enable per type, PERCENT/FIXED mode —
  percent entered with one decimal and converted to permille ×10,
  PROPORTIONAL/EQUAL split), live preview via the preview endpoint
  showing per-member finals and the computed total; a single payer with an
  empty amount is auto-filled with the previewed total on submit; edit
  mode initialises from the detail payload. The expense detail page
  renders the itemized breakdown (items with per-member shares,
  subtotal/net, adjustments with computed amounts and +/− signs, final
  shares). All strings via `src/i18n/fa.json`.

## Verification

- **Full suite: 261 passed, 1 skipped** (Phase 5 baseline: 217 + 1
  skipped; +44 new tests: 23 finance unit, 1 property, 16 service
  integration, 4 route integration). The 1 skip remains the
  Docker-gated Testcontainers suite (no Docker on this VM, as since
  Phase 0).
- **Finance coverage: 100%** statements / branches / functions / lines
  (thresholds enforced in `vitest.config.ts`; `itemized.ts` and
  `errors.ts` at 100% on every metric; 127 finance-scope tests).
- `npm run build`, `npm run typecheck`, `npm run lint` — all pass.
- **Production-build walkthrough** (standalone server on dong_dev):
  registered two users, claimed-guest flow for B, pure guest C, then
  POSTed the **exact api-spec JSON example** → `201`,
  `total_amount: 574040`, detail adjustments
  `[54000, 24300, 43740, 20000]`, balances Σ = 0. The splits matched
  §۴.۳ with the tip's extra Toman assigned by member_id order (this
  run's UUID order gave 263,166 / 155,437 / 155,437; the exact
  263,167 / 155,437 / 155,436 assignment holds when the member ids sort
  A<B<C, as in the docs example — the deterministic LR tie-break of
  constitution P2, pinned verbatim in the unit tests with ordered ids).

## Deviations / interpretations (recorded in plan.md)

1. **Negative net share (spec-silent):** an EQUAL discount can exceed a
   member's item share and drive `net_share[m] < 0`. Rejected with
   `422 NEGATIVE_NET_SHARE` — no silent clamping; the DB CHECK
   `share_amount ≥ 0` and the "no negative final share" property leave
   rejection as the only consistent reading. PROPORTIONAL discounts can
   never trigger it.
2. **Recompute-on-read:** the detail breakdown is recomputed via
   `computeItemized` from the stored items/adjustments (the stored
   `computed_amount` remains the value the deferred trigger verifies).
   The total cap for the recompute is pinned to the expense's own
   `total_amount` so a later cap-config change cannot break reads of
   existing expenses.
3. **Client total:** `total_amount` is optional for ITEMIZED at the
   schema level (required for simple methods, per-method `superRefine`);
   when sent it must equal the computed total.

## Environment note

The VM had reset again: PostgreSQL was restored from the local `.deb`
cache, the cluster started, `scripts/setup-db.sql` re-run and migrations
0001–0005 re-applied to `dong_dev`/`dong_test` (the standing restore
recipe). Docker remains unavailable on this VM, so `docker compose up`
and the Testcontainers suite stay unverified here, as in every phase so
far.
