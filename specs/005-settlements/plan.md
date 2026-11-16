# Feature 005 — Settlements & Simplify Debts: Technical Plan

- **Feature spec:** `specs/005-settlements/spec.md` · **Normative sources:**
  `docs/financial-rules.md` §۶ (balance formula + invariant), §۷ (settlement
  semantics: payer pays, receiver receives; a settlement increases the
  payer's balance and decreases the receiver's; immutable — correction only
  via void + a new settlement; amount may exceed the debt), §۸ (Simplify
  Debts greedy algorithm, display-only, ≤ n−1 transfers, not guaranteed the
  absolute minimum), `docs/spec.md` BAL-2..4 + §۲ role matrix (record: any
  active member; void: creator or Admin/Owner), `docs/api-spec.md`
  (Balances و Settlements: `POST /settlements` and `POST /settlements/{id}/void`
  require `Idempotency-Key`; `GET /settlement-suggestions` is display-only),
  `docs/plan.md` §۷ Phase 5 (`settlements` table), `docs/tasks.md` فاز ۵
  (T5.1–T5.4) + فاز ۶ (T6.1–T6.3), `docs/DECISIONS.md` ADR-003 (settlement
  semantics + ratified balance formula), ADR-006 (hand-written SQL for
  triggers), ADR-007 (RLS), ADR-008 (idempotency), DEC-2026-11-17-A
  (deactivation rule — Phase 4, no change here).
- **Constitution gates:** P1 (all money math only in `src/modules/finance`,
  bigint), P3 (financial history is immutable — settlements are never
  edited or hard-deleted; correction = void + new record), P4 (balances
  always computed, never stored), working rule 2 (**TDD for finance**),
  P8 (**Financial Gate** after this feature: Phases 3–6 finance tests all
  green before Phase 7 — this plan ends with gate *evidence*, the gate
  decision is the owner's).

## Summary

A hand-written migration adds the `settlements` table with composite FKs,
CHECKs, FORCE RLS membership policies and an immutability trigger that
permits only the ACTIVE → VOIDED transition. A settlements service exposes
create (idempotent), list (cursor-paginated, voided entries marked) and
void (idempotent, reason required, creator-or-Admin+). The balances
aggregation gains the two ACTIVE-settlement aggregates under the ADR-003
mapping pinned in Phase 4. The finance module gains `suggestSettlements`
(the §۸ greedy algorithm, pure and deterministic), served by a display-only
suggestions endpoint and rendered on the group page next to the
record-settlement form (with the over-debt warning and the «ثبت به‌عنوان
Settlement» prefill from a suggestion).

## Decisions & choices

### Finance module — `src/modules/finance/simplify.ts`

- `suggestSettlements(balances: MemberBalance[]): SettlementSuggestion[]` —
  pure, no I/O, bigint throughout. Input is the `computeBalances` output
  shape (`{ memberId, balance }`).
  ```ts
  interface SettlementSuggestion {
    fromMemberId: string; // the debtor — pays (settlement payer)
    toMemberId: string;   // the creditor — receives (settlement receiver)
    amount: bigint;       // > 0
  }
  ```
- Algorithm exactly per financial-rules §۸: debtors sorted by |balance|
  DESC (ties: member_id ASC), creditors by balance DESC (ties: member_id
  ASC); repeatedly transfer `min(|largest debtor|, largest creditor)` from
  the largest debtor to the largest creditor, update both, re-sort. Each
  transfer zeroes at least one side, so the output has at most n−1
  transfers for n non-zero balances. Zero-balance members never appear.
- Errors: input Σ ≠ 0 → `FinanceError("SUM_MISMATCH")` (the §۱۱ stable
  code — suggestions over an unbalanced set are meaningless); duplicate
  memberId → `FinanceError("DUPLICATE_MEMBER")`, consistent with
  `computeBalances`. Empty / all-zero input → `[]`.
- Golden example (§۷ read with the §۵/§۶ scenario): balances A +40,000 /
  B −10,000 / C −30,000 → C is the largest debtor, so the deterministic
  output is `[C→A 30,000, B→A 10,000]` (the two transfers the brief lists,
  in algorithm order). Applying them returns everyone to exactly 0
  (test-plan §۳ property 8).

### Migration — `db/migrations/0004_phase5_settlements.sql` (ADR-006)

- `settlements (id, group_id, payer_member_id, receiver_member_id, amount,
  settled_on, note, created_by_member_id, status, voided_by_member_id,
  voided_at, void_reason, created_at)` — no currency column (the group
  carries the currency; financial-rules §۱۰.۱, test-plan §۴ schema check).
- Composite FKs `(member_id, group_id) → group_members (id, group_id)` for
  payer, receiver, creator and voider, so a settlement can never reference
  a member of another group (P5 defence in depth).
- CHECKs: `amount > 0`, `payer_member_id <> receiver_member_id`,
  `status IN ('ACTIVE','VOIDED')`, and a void-consistency CHECK (VOIDED ⇔
  voided_at / voided_by_member_id / void_reason all set; ACTIVE ⇔ all
  NULL).
- **Immutability (P3):** a BEFORE UPDATE trigger
  (`guard_settlement_immutable`) rejects any change to id, group, payer,
  receiver, amount, settled_on, note, creator or created_at, and any
  status transition other than ACTIVE → VOIDED with the void fields being
  set. A BEFORE DELETE trigger rejects every DELETE. The triggers bind
  ALL roles (including the table owner); the app role additionally gets
  no DELETE grant. Direct-SQL tests prove: UPDATE of amount fails,
  DELETE fails (owner and app role), the void transition succeeds.
- RLS (ADR-007 rule 1 — financial table): ENABLE + FORCE ROW LEVEL
  SECURITY with the Phase 2/3 membership policy via
  `app_is_group_member()`; grants to `dong_app`: SELECT, INSERT, UPDATE
  (no DELETE).
- Indexes: list order `(group_id, settled_on DESC, created_at DESC, id
  DESC)`; aggregation `(group_id, payer_member_id)` and
  `(group_id, receiver_member_id)`.

### Settlements service — `src/modules/settlements/`

- `validation.ts` — Zod boundary schemas (layer 1 of P5): uuid member ids,
  amount parsed to bigint via the shared Toman parser (Persian/Arabic
  digits accepted), `settled_on` a real YYYY-MM-DD date, note ≤ 500 chars
  (CLARIFY C4). `requireIdempotencyKey` is reused from the expenses module
  (same ADR-008 contract).
- `service.ts` — every operation runs in the caller's user transaction
  after `resolveMembership` (Phase 2 contract: non-member → 404
  GROUP_NOT_FOUND, inactive caller → 403 MEMBER_INACTIVE):
  - **Create** (any active member, spec §۲ matrix): idempotency begin →
    payer ≠ receiver (`422 SAME_MEMBER`) → both members resolved inside
    THIS group: missing → `422 MEMBER_NOT_IN_GROUP` (the §۱۱ stable code;
    chosen over 404 because the request body, not the URL, references the
    member — the same choice Phase 3 made for expense participants) →
    INACTIVE member → `422 MEMBER_INACTIVE` (financial-rules §۱۰.۴/§۱۰.۸:
    referenced members must be of this group and active; INVITED guests
    participate, exactly as in Phase 3 expenses) → amount > 0 (schema) →
    `settled_on` not after Asia/Tehran today (`422 INVALID_DATE`, Clock
    adapter; defaults to today when omitted) → INSERT → audit
    `SETTLEMENT_CREATED` → idempotency complete (201). No amount cap and
    no debt check: BAL-3 explicitly allows over-settlement.
  - **List**: cursor pagination over `(settled_on, created_at, id)` DESC,
    `member_id` filter matches payer OR receiver, VOIDED rows included
    and marked by `status` (history is never hidden, P3).
  - **Void**: idempotency begin (a replayed void returns the stored
    response instead of ALREADY_VOIDED) → load FOR UPDATE (missing →
    `404 SETTLEMENT_NOT_FOUND`) → permission: creator or Admin+
    (`403 FORBIDDEN`, spec §۲ matrix) → already VOIDED →
    `409 ALREADY_VOIDED` → reason required (schema: non-empty, ≤ 500) →
    UPDATE only `status/voided_by_member_id/voided_at/void_reason` →
    audit `SETTLEMENT_VOIDED` → complete (200).
- Audit: `SETTLEMENT_CREATED` / `SETTLEMENT_VOIDED` added to
  `AUDIT_EVENT_TYPES`, entity type `"settlement"` (who/when/what only, P3).

### Balances integration — `src/modules/balances/service.ts`

`aggregateGroupBalances` gains two SQL aggregates over ACTIVE settlements
only (VOIDED excluded — financial-rules §۶), following the Phase 4 pinned
ADR-003 mapping exactly:

- `settlementsReceived[m] = Σ amount WHERE payer_member_id = m`
  (m is the payer — paying raises m's balance), and
- `settlementsSent[m] = Σ amount WHERE receiver_member_id = m`.

The totals flow into the unchanged `computeBalances` signature. The §۷
worked example is the acceptance test: golden expenses → C pays A 30,000
→ A +10,000 / B −10,000 / C 0 → void → back to +40,000 / −10,000 / −30,000.

### API routes

- `POST|GET /api/v1/groups/[id]/settlements`
- `POST /api/v1/groups/[id]/settlements/[sid]/void`
- `GET /api/v1/groups/[id]/settlement-suggestions` — computed live from
  balances via `suggestSettlements`; creates nothing (BAL-4).

### UI — group page settlements section (T5.4/T6.3)

A client `SettlementPanel` on `/app/groups/[id]` receives members,
balances, settlements and suggestions from the server page and renders:
the suggestions list («پیشنهاد تسویه»: who pays whom, Persian-formatted)
with a «ثبت به‌عنوان Settlement» button per suggestion that prefills the
record form; the record form (payer/receiver selects, amount, date,
note) with the BAL-3 over-debt warning when the amount exceeds the
payer's current debt; and the settlements list with a «لغوشده» badge and
an inline void form (reason input) shown to the creator and Admin+.
All strings via `settlements.*` / `errors.*` in `src/i18n/fa.json`.

## Testing

- **Unit** (`tests/unit/finance-simplify.test.ts`): golden example,
  tie-breaking by member_id, single pair, n−1 bound, zero exclusion,
  Σ ≠ 0 → SUM_MISMATCH, duplicate → DUPLICATE_MEMBER, empty/all-zero.
- **Property** (`tests/property/finance.property.test.ts`, 1000 runs):
  applying suggestions zeroes every balance exactly (property 8);
  count ≤ n−1; determinism (same input → same output; input order
  irrelevant); every amount > 0 and from ≠ to.
- **Integration** (`tests/integration/settlements.service.test.ts`,
  `settlements.routes.test.ts`, real `dong_test`): §۷ end-to-end via
  services and via HTTP; idempotent replay + key-reuse 409; validation
  matrix (SAME_MEMBER / MEMBER_NOT_IN_GROUP / MEMBER_INACTIVE /
  INVALID_DATE / note length); void permissions + ALREADY_VOIDED; list
  filter + voided marked; suggestions endpoint display-only.
- **Direct-SQL** (in the service test file, owner + app role):
  immutability trigger (UPDATE amount ✗, DELETE ✗, void transition ✓),
  CHECK payer = receiver ✗, amount ≤ 0 ✗, composite FK cross-group
  member ✗, no currency column, RLS: non-member raw query sees 0 rows.
- Finance branch coverage stays 100% (`npm run test:coverage`).

## Financial Gate evidence (P8)

`PHASE5-REPORT.md` closes with a «Financial Gate checklist» section —
coverage numbers, the finance test inventory across Phases 3–6, the
golden examples verified, and open finance issues — marked **READY FOR
OWNER REVIEW**; the gate decision itself is the owner's.
