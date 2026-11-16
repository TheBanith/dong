# Feature 006 — Itemized Expenses: Technical Plan

- **Feature spec:** `specs/006-itemized-expenses/spec.md` · **Normative sources:**
  `docs/financial-rules.md` §۴ (the itemized pipeline — §۴.۱ inputs, §۴.۲
  computation order, §۴.۳ golden example), §۱ (units: adjustment percents are
  permille ‰, `MAX_EXPENSE_TOTAL`), §۲ (Largest Remainder), §۵ (payers:
  `Σ paid = total`, validation only), §۱۰ (validation summary),
  `docs/spec.md` EXP-4/EXP-5, `docs/api-spec.md` Expenses (the JSON example
  IS the §۴.۳ case; the response carries `total_amount: 574040` and splits
  263167/155437/155436), `docs/plan.md` §۷ Phase 7 (`expense_items`,
  `item_assignments`, `expense_adjustments`), `docs/tasks.md` فاز ۷
  (T7.1–T7.5), `docs/test-plan.md` §۲ (`computeItemized` unit list) + §۳
  property 6 + §۶ E2E scenario 4, `docs/DECISIONS.md` CLARIFY-2026-11-16
  (C4: max 100 items per expense; C5: max one adjustment per type,
  PROPORTIONAL base for SERVICE/TAX/TIP = net share after discount),
  GATE-2026-11-17 (Financial Gate passed — this feature is unblocked),
  ADR-006 (hand-written SQL for triggers), ADR-007 (RLS), ADR-008
  (idempotency).
- **Constitution gates:** P1 (all money math only in `src/modules/finance`,
  bigint), P2 (determinism — same input, same output, ties by member_id),
  P3 (full-content history in `expense_versions`), working rule 2
  (**TDD for finance**: tests from the §۴.۳ example first).

## Summary

The finance module gains `computeItemized` — a pure bigint implementation
of the §۴ pipeline (per-item LR → subtotal → discount → net shares →
service/tax/tip computed on net, never compounded → per-adjustment LR
distribution → final shares, `Σ share = total`). A hand-written migration
adds the three Phase 7 tables with composite FKs, CHECKs, FORCE RLS and a
unique index enforcing one adjustment per type per expense, and extends
the deferred expense-sum constraint function so ITEMIZED expenses also
prove `Σ items + Σ signed(computed_amount) = total_amount` at commit. The
Phase 3 expense endpoints accept `split_method: "ITEMIZED"` with `items` +
`adjustments`: the server computes the total (a client-sent total must
match it or be absent), participants are the union of item assignees, and
create/edit/preview/detail all flow through the same finance function.
The expense form gains an ITEMIZED mode with dynamic item/adjustment rows
and live preview; the detail page renders the §۴.۳-style breakdown.

## Decisions & choices

### Finance module — `src/modules/finance/itemized.ts`

- `computeItemized(input: ItemizedInput): ItemizedResult` — pure, no I/O,
  bigint throughout (weights and permille are bigint at this boundary;
  the service converts JSON numbers).
  ```ts
  interface ItemizedItemInput {
    name: string;                    // carried through to the breakdown
    lineTotal: bigint;               // > 0
    assignments: { memberId: string; weight: bigint }[]; // weight > 0, ≥ 1 row
  }
  interface ItemizedAdjustmentInput {
    type: "DISCOUNT" | "SERVICE" | "TAX" | "TIP";
    mode: "PERCENT" | "FIXED";
    valuePermille?: bigint;          // PERCENT: 0..1000 (‰, financial-rules §1)
    valueAmount?: bigint;            // FIXED: Toman ≥ 0
    splitType: "PROPORTIONAL" | "EQUAL";
  }
  interface ItemizedResult {
    shares: MemberShare[];           // final shares, member_id ASC
    total: bigint;                   // net + service + tax + tip
    subtotal: bigint;                // Σ line_total
    net: bigint;                     // subtotal − discount
    participants: string[];          // union of assignees, ASC
    itemShares: MemberShare[];       // per-member Σ over items (pre-adjustment)
    netShares: MemberShare[];        // itemShares − discount deltas
    items: { name: string; lineTotal: bigint; shares: MemberShare[] }[];
    adjustments: {                   // pipeline order: DISCOUNT, SERVICE, TAX, TIP
      type; mode; valuePermille: bigint | null; valueAmount: bigint | null;
      splitType;
      computedAmount: bigint;        // magnitude ≥ 0 (sign implied by type)
      deltas: MemberShare[];         // signed: negative for DISCOUNT
    }[];
  }
  ```
- Pipeline exactly per §۴.۲:
  1. Per item, `splitLargestRemainder(lineTotal, assignment weights)`;
     `item_share[m]` = Σ over items.
  2. `subtotal = Σ line_total` (= Σ item_share by LR's guarantee).
  3. DISCOUNT amount: PERCENT → `round_half_up(subtotal × pm / 1000)` =
     `(subtotal × pm + 500) div 1000` (§۴.۲ definition); FIXED → the
     amount. `D ≤ subtotal` is required. Distribution weights:
     PROPORTIONAL → `item_share[m]` (the discount is proportional to what
     each member consumed — the §۴.۳ numbers prove this base: 54,000 over
     item shares 250,000/145,000/145,000 gives exactly
     25,000/14,500/14,500); EQUAL → weight 1 per participant.
     `net_share[m] = item_share[m] − discount_share[m]`.
  4. SERVICE/TAX/TIP amounts: PERCENT → `round_half_up(net × pm / 1000)`;
     FIXED → the amount. All three are computed on `net` — they never
     compound (C5).
  5. `total = net + service + tax + tip`; `0 < total ≤ MAX_EXPENSE_TOTAL`
     (cap overridable via `maxTotal`, same pattern as `computeSimpleSplit`).
  6. Distribution of SERVICE/TAX/TIP: PROPORTIONAL → LR weights =
     `net_share[m]` (C5); EQUAL → weight 1 per participant. **Fallback
     (§۴.۲):** if `Σ net_share = 0` and a positive amount must be
     distributed, PROPORTIONAL degrades to EQUAL among participants.
  7. `share[m] = net_share[m] + service + tax + tip shares`;
     `Σ share = total` holds by construction (every LR distributes its
     amount exactly).
- Adjustments are applied in the FIXED type order DISCOUNT → SERVICE →
  TAX → TIP regardless of input order; the breakdown is returned in that
  order. An adjustment with computed amount 0 distributes all-zero deltas
  (LR is not called with an all-zero weight vector).
- Errors (new `FinanceError` codes, all mapped by the service):
  `EMPTY_ITEMS` (no items), `EMPTY_PARTICIPANTS` (an item without
  assignments — reuses the existing code), `INVALID_AMOUNT` (line_total
  ≤ 0, negative FIXED amount), `INVALID_WEIGHTS` (assignment weight ≤ 0;
  duplicates inside one item surface as `DUPLICATE_MEMBER` from LR),
  `INVALID_ADJUSTMENT` (missing value for the mode, permille outside
  0..1000), `DUPLICATE_ADJUSTMENT` (two adjustments of one type),
  `DISCOUNT_EXCEEDS_SUBTOTAL` (FIXED discount > subtotal),
  `AMOUNT_NOT_ALLOWED` (total ≤ 0 or above the cap).
- **Negative net share (interpretation, spec silent):** an EQUAL discount
  can assign a participant a discount share larger than their item share
  (e.g. a flat coupon split equally), making `net_share[m] < 0`. Final
  shares must satisfy the DB CHECK `share_amount ≥ 0` and LR requires
  non-negative weights, so this input is rejected with
  `NEGATIVE_NET_SHARE` instead of silently clamping (clamping would
  invent money semantics the rules do not define). PROPORTIONAL discounts
  can never trigger it (discount_share ≤ item_share when D ≤ subtotal).

### Migration — `db/migrations/0005_phase7_itemized.sql` (ADR-006)

- `expense_items (id, expense_id, group_id, name, line_total > 0,
  quantity ≥ 1, sort_order, created_at)` — composite FK
  `(expense_id, group_id) → expenses`, `UNIQUE (id, expense_id, group_id)`
  so assignments can reference the item within the same expense+group.
- `expense_item_assignments (id, item_id, expense_id, group_id,
  member_id, weight > 0, created_at)` — composite FKs to
  `expense_items (id, expense_id, group_id)` and to
  `group_members (id, group_id)`; `UNIQUE (item_id, member_id)`.
- `expense_adjustments (id, expense_id, group_id, type, mode,
  value_permille, value_amount, split_type, computed_amount ≥ 0,
  created_at)` — composite FK to `expenses`; `UNIQUE (expense_id, type)`
  enforces C5 in the DB; CHECKs: permille 0..1000, and mode/value
  consistency (PERCENT ⇔ permille present and amount NULL; FIXED ⇔ the
  converse). `computed_amount` is stored as a magnitude; the sign is a
  function of `type` (DISCOUNT negative, the rest positive).
- Deferred trigger: `assert_expense_sums()` is extended (CREATE OR
  REPLACE) — for `split_method = 'ITEMIZED'` it additionally requires
  ≥ 1 item and `Σ line_total + Σ signed(computed_amount) = total_amount`.
  New deferred constraint triggers on the three tables reuse the same
  function (they all carry `expense_id`). Non-itemized expenses are
  untouched by the new check.
- FORCE RLS + the Phase 2/3 membership policy on all three tables;
  `dong_app` grants SELECT/INSERT/UPDATE/DELETE (edits replace rows
  atomically; history lives in `expense_versions`, same as payers/splits).
- The Drizzle schema (`src/db/schema/expenses.ts`) mirrors the tables.

### Service & API — `src/modules/expenses/*`

- `ExpenseInput` gains optional `items` / `adjustments`; `totalAmount`
  keeps its meaning for simple methods. For ITEMIZED the service runs
  `computeItemized` and the computed total is authoritative:
  - a client-sent `total_amount` that differs from the computed total →
    `422 SUM_MISMATCH` (field `total_amount`); absent → computed is used;
  - payer sum is validated against the **computed** total
    (`422 PAYER_SUM_MISMATCH`, §۵);
  - participants (membership/participability checks) = payers ∪ union of
    item assignees; assignees from another group → `422
    MEMBER_NOT_IN_GROUP`, INACTIVE → `422 MEMBER_INACTIVE` (Phase 3
    contract, unchanged);
  - `items.length > 100` → `422 LIMIT_EXCEEDED` (C4; Phase 2 precedent
    for caps). Duplicate adjustment types surface from finance (see the
    error mapping below).
- Zod (`validation.ts`): `total_amount` and `participants` become
  optional at the schema level and are required per-method via
  `superRefine` (simple methods: both required; ITEMIZED: `items`
  required with ≥ 1 row, each item `name` non-empty, `line_total` > 0
  parsed as Toman, `quantity` integer ≥ 1 defaulting to 1, ≥ 1
  assignment with integer weight; `adjustments` rows follow the api-spec
  shape `{type, mode, value_permille | value, split_type}`). For simple
  methods any sent `items`/`adjustments` are ignored (the method decides
  the shape); for ITEMIZED any sent `participants` are ignored.
- Persistence: create inserts items/assignments/adjustments in the same
  transaction as the expense (computed_amount from the finance
  breakdown); edit deletes and re-inserts them atomically with the
  payers/splits replacement; the version snapshot gains `items` +
  `adjustments` (amounts as strings) for ITEMIZED expenses, including
  the DELETE snapshot (loaded from the live rows before soft delete).
- Detail (`GET .../expenses/{eid}`): for ITEMIZED expenses the response
  gains `items` (with assignments and per-item member shares) and
  `adjustments` (with `computed_amount`). Per-item shares and adjustment
  deltas are **recomputed on read** by `computeItemized` from the stored
  rows — the breakdown is a pure function of the stored content, so it
  can never drift from the persisted splits. The list endpoint is
  unchanged (no items) to stay light.
- Preview: same computation, persists nothing; the response gains the
  full itemized breakdown (`subtotal`, `net`, per-item shares,
  adjustments with computed amounts + deltas) so the form can render
  live finals.
- Finance-error mapping additions: `EMPTY_ITEMS`,
  `DUPLICATE_ADJUSTMENT`, `INVALID_ADJUSTMENT`,
  `DISCOUNT_EXCEEDS_SUBTOTAL`, `NEGATIVE_NET_SHARE` → `422` with the
  same-named API code; `ITEMIZED_NOT_IMPLEMENTED` mapping stays for the
  simple engine (defensive; unreachable for ITEMIZED now).

### UI — `ExpenseForm` + expense detail page

- The form's method switch gains ITEMIZED. In ITEMIZED mode the total
  and participants sections are replaced by: dynamic item rows (name,
  line total, quantity, per-member assignment checkboxes with weight
  inputs), adjustment rows (one toggle per type; mode PERCENT/FIXED;
  value — percent entered with one decimal and converted to permille;
  split type PROPORTIONAL/EQUAL), and the live preview (per-member
  finals + computed total from the preview endpoint). A single payer
  with an empty amount is auto-filled with the previewed total on
  submit. Edit mode initialises the itemized state from the detail
  payload.
- The detail page renders, for ITEMIZED expenses, the breakdown
  section: items with their per-member shares, adjustments with
  computed amounts, subtotal/net/total — all Persian-formatted, strings
  via `src/i18n/fa.json`.

## Testing

- **Unit** (`tests/unit/finance-itemized.test.ts`, TDD from §۴):
  the §۴.۳ golden example verbatim incl. every breakdown number
  (item shares 250,000/145,000/145,000; discount 54,000 →
  25,000/14,500/14,500; net shares 225,000/130,500/130,500; service
  24,300 → 11,250/6,525/6,525; tax 43,740 → 20,250/11,745/11,745; tip
  20,000 EQUAL → 6,667/6,667/6,666; finals 263,167/155,437/155,436,
  total 574,040); no adjustments; discount-only (percent + fixed);
  fixed discount > subtotal → error; 100% discount + fixed service →
  EQUAL fallback; 9.5% (95‰) decimal percent; `round_half_up` boundary
  (x.5 rounds up); input-order independence of adjustments; every
  error branch. Finance branch coverage stays 100%.
- **Property 6** (`tests/property/finance.property.test.ts`, 1000 runs):
  random sane itemized inputs → `Σ final shares = total` and
  `total = net + service + tax + tip`, no negative final share.
- **Integration** (`tests/integration/expenses-itemized.test.ts`, real
  `dong_test`): the api-spec §۴.۳ expense end-to-end (detail totals +
  breakdown, balances reflect it), edit recompute + version 2, preview
  persists nothing, 101 items → 422, duplicate DISCOUNT → 422, payer
  sum ≠ computed total → 422, assignee from another group → 422,
  direct-SQL trigger rejection of an inconsistent itemized expense,
  snapshot contents.
- **Acceptance:** full suite green; production-build curl walkthrough
  posting the exact api-spec JSON example → `total_amount: 574040`,
  splits 263167/155437/155436.
