# Feature 005 — Settlements & Simplify Debts: Tasks

Mapping: parent brief T5.1–T5.5 / T6.1–T6.3 ↔ `docs/tasks.md` فاز ۵ (T5.1–T5.4)
and فاز ۶ (T6.1–T6.3) numbering noted per item. Work is TDD-style
(constitution working rule 2): finance tests are written from the
financial-rules §۷/§۸ examples BEFORE the implementation.

- [x] **T5.1** Migration `db/migrations/0004_phase5_settlements.sql`:
  `settlements` table per plan §۷ (composite FKs to `group_members`,
  CHECKs `amount > 0` + `payer <> receiver` + void-consistency, no
  currency column), FORCE RLS + membership policies, immutability
  triggers (financial fields frozen; only ACTIVE → VOIDED; DELETE always
  rejected), grants (app role: SELECT/INSERT/UPDATE, no DELETE) +
  direct-SQL tests (UPDATE amount ✗, DELETE ✗ owner + app role, void
  transition ✓, CHECK/FK violations ✗). *(docs T5.1)*
- [x] **T5.2** `POST /api/v1/groups/{id}/settlements` + settlements
  service: session + active membership; Idempotency-Key required
  (ADR-008 pattern); validations — amount > 0 integer Toman,
  payer ≠ receiver → `422 SAME_MEMBER`, both members of this group →
  `422 MEMBER_NOT_IN_GROUP`, INACTIVE member → `422 MEMBER_INACTIVE`,
  `settled_on` not in the future (Clock, Asia/Tehran) → `422
  INVALID_DATE`, note ≤ 500; any active member may record; audit
  `SETTLEMENT_CREATED`. *(docs T5.2)*
- [x] **T5.3** `GET /api/v1/groups/{id}/settlements`: cursor pagination,
  `member_id` filter (payer OR receiver), VOIDED entries included and
  marked. *(docs T5.2)*
- [x] **T5.4** `POST /api/v1/groups/{id}/settlements/{sid}/void`:
  Idempotency-Key required; reason required; creator or Admin+ only
  (`403 FORBIDDEN`); already VOIDED → `409 ALREADY_VOIDED`; only the
  void fields change; audit `SETTLEMENT_VOIDED`. *(docs T5.2)*
- [x] **T5.5** Balances integration: `aggregateGroupBalances` adds the
  ACTIVE-settlement aggregates under the Phase 4 ADR-003 mapping
  (received = member is payer, sent = member is receiver); integration
  test = financial-rules §۷ (golden expenses → C→A 30,000 → A +10,000 /
  B −10,000 / C 0 → void → +40,000 / −10,000 / −30,000); over-debt
  settlement allowed (BAL-3). *(docs T5.3)*
- [x] **T6.1** `src/modules/finance/simplify.ts`: `suggestSettlements`
  (greedy §۸, deterministic, ≤ n−1, zero excluded, Σ ≠ 0 →
  `SUM_MISMATCH`) + unit tests (golden: A +40k / B −10k / C −30k →
  [C→A 30,000, B→A 10,000]) + property tests (applying suggestions
  zeroes everyone; count ≤ n−1; determinism; 1000 runs). Finance branch
  coverage stays 100%. *(docs T6.1)*
- [x] **T6.2** `GET /api/v1/groups/{id}/settlement-suggestions`:
  computed from live balances via the finance function; display-only —
  creates nothing (BAL-4). *(docs T6.2)*
- [x] **T6.3** UI: settlements section on `/app/groups/[id]` — record
  form (payer/receiver, amount, date, note) with over-debt warning
  (BAL-3), settlements list (VOIDED badge, void action with reason for
  creator/Admin+), suggestions display («پیشنهاد تسویه») with «ثبت
  به‌عنوان Settlement» prefilling the form; strings in fa.json.
  *(docs T5.4 + T6.3)*
- [x] **Gate evidence** `PHASE5-REPORT.md`: per-task status + Financial
  Gate checklist (finance coverage, Phases 3–6 finance test inventory,
  golden examples verified, open finance issues) marked READY FOR OWNER
  REVIEW — the gate decision is the owner's (P8). *(test-plan §۸)*

## Acceptance

`npm run build`, `npm run typecheck`, `npm run lint`, full `npm run test`
green; finance branch coverage 100%; curl walkthrough against the
production build reproducing the §۷ example end-to-end via the API
(expenses → balances → suggestions → record settlement → balances →
void → balances); report in `PHASE5-REPORT.md`.
