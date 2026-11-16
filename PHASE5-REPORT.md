# Phase 5 — Settlements & Simplify Debts (feature 005; master Phases 5 + 6): Verification Report

Executed 2026-11-16 on the Muse VM (Ubuntu 24.04, Node v24.22.1).
Normative sources followed: `docs/financial-rules.md` §۶ (balance formula

- invariant), §۷ (settlement semantics + worked example), §۸ (Simplify
  Debts greedy), `docs/spec.md` BAL-2..4 + §۲ role matrix,
  `docs/api-spec.md` (Balances و Settlements), `docs/plan.md` §۷ Phase 5,
  `docs/tasks.md` فاز ۵ (T5.1–T5.4) + فاز ۶ (T6.1–T6.3),
  `docs/DECISIONS.md` ADR-003 / ADR-006 / ADR-007 / ADR-008 and
  DEC-2026-11-17-A (committed first, separately: `c52292f`).
  Work was TDD-style (constitution working rule 2): the finance tests
  encode the §۷/§۸ examples before/alongside the implementation.
  Spec-kit artifacts written: `specs/005-settlements/plan.md`, `tasks.md`.

**Environment note:** the VM had been reset — PostgreSQL was not
installed and the system package replay was stuck in `apt-get update`.
PostgreSQL 16.15 was installed directly from the local .deb cache
(dpkg), the cluster started, `scripts/setup-db.sql` re-run and
`npm run db:migrate` applied 0001–0004 to `dong_dev` (the test suite
migrates `dong_test` itself). Docker is still unavailable; the
Testcontainers suite stays skipped.

## Per-task status (brief numbering)

### T5.1 Migration — ✅ DONE

`db/migrations/0004_phase5_settlements.sql`: `settlements` with the
brief's columns, composite FKs `(member_id, group_id) → group_members`
for payer/receiver/creator/voider, CHECKs (`amount > 0`,
`payer <> receiver`, void-consistency), **no currency column**
(financial-rules §۱۰.۱), FORCE RLS + the membership policy, and grants
to `dong_app` of SELECT/INSERT/UPDATE (no DELETE). Immutability is
enforced by two triggers binding **all** roles: BEFORE UPDATE freezes
every financial field and permits only ACTIVE → VOIDED; BEFORE DELETE
always raises. Direct-SQL tests (owner + app role) prove: UPDATE of
`amount`/`note` fails, DELETE fails (trigger for the owner, 42501
no-grant for the app role), the void transition via SQL succeeds, a
void without void fields fails the CHECK (23514), payer = receiver and
amount = 0 fail CHECKs (23514), a cross-group member fails the
composite FK (23503), and RLS returns 0 rows for an outsider's or an
unset user context.

### T5.2 Create settlement — ✅ DONE

`POST /api/v1/groups/{id}/settlements` + `src/modules/settlements/`.
Session + active membership (Phase 2 contract); Idempotency-Key
required with the Phase 3 begin/complete pattern (replay returns the
stored 201; same key + different body → 409 IDEMPOTENCY_KEY_REUSED).
Validations: payer ≠ receiver → `422 SAME_MEMBER`; member not of this
group → `422 MEMBER_NOT_IN_GROUP` (the §۱۱ stable code — chosen over
404 because the member is referenced from the body, the same choice
Phase 3 made for expense participants; documented in the plan);
INACTIVE member → `422 MEMBER_INACTIVE` (INVITED guests participate,
as in Phase 3); amount > 0 integer Toman (Zod layer, Persian/Arabic
digits accepted); `settled_on` after Asia/Tehran today →
`422 INVALID_DATE` (Clock adapter; omitted date defaults to today);
note ≤ 500 (C4). Any active member may record (spec §۲ matrix). No
debt check and no amount cap — BAL-3 allows over-settlement. Audit
`SETTLEMENT_CREATED` written in the same transaction.

### T5.3 List settlements — ✅ DONE

`GET /api/v1/groups/{id}/settlements`: cursor pagination over
`(settled_on, created_at, id)` DESC, `member_id` filter matching payer
OR receiver, VOIDED entries included and marked by `status` (history
is never hidden, P3).

### T5.4 Void settlement — ✅ DONE

`POST /api/v1/groups/{id}/settlements/{sid}/void`: Idempotency-Key
required (a replayed void returns the stored response instead of
ALREADY_VOIDED); reason required (Zod: non-empty after trim, ≤ 500);
only the settlement's creator or an Admin+ (`403 FORBIDDEN` for other
members); already VOIDED → `409 ALREADY_VOIDED`; the UPDATE touches
only `status / voided_by_member_id / voided_at / void_reason` (the DB
trigger would reject anything else); audit `SETTLEMENT_VOIDED`.

### T5.5 Balances integration — ✅ DONE

`aggregateGroupBalances` now also aggregates ACTIVE settlements
(VOIDED excluded) under the Phase 4 pinned ADR-003 mapping —
`settlementsReceived` = Σ where the member is the **payer**,
`settlementsSent` = Σ where the member is the **receiver** — into the
unchanged `computeBalances` signature. The §۷ acceptance test passes
end-to-end: golden expenses → balances A +40,000 / B −10,000 /
C −30,000 → C pays A 30,000 → **A +10,000 / B −10,000 / C 0** → void →
**+40,000 / −10,000 / −30,000**. A test also pins the interplay with
DEC-2026-11-17-A: B's deactivation is blocked at −10,000, B settles
10,000 to A, deactivation then succeeds.

### T6.1 `suggestSettlements` (finance) — ✅ DONE

`src/modules/finance/simplify.ts`: the §۸ greedy algorithm exactly as
specified (debtors |balance| DESC / member_id ASC; creditors balance
DESC / member_id ASC; transfer min, re-sort each round), pure bigint,
deterministic, ≤ n−1 transfers, zero-balance members excluded,
Σ ≠ 0 → `SUM_MISMATCH`, duplicates → `DUPLICATE_MEMBER`. Golden unit
test: A +40,000 / B −10,000 / C −30,000 → **[C→A 30,000, B→A 10,000]**
(C is the largest debtor, so C settles first per §۸ step 2 — the two
transfers of the brief's example, in algorithm order). Property tests
(1000 runs): applying the suggestions zeroes every balance exactly
(test-plan §۳ property 8), count ≤ n−1, determinism + input-order
independence. Finance branch coverage stays **100%** (see Gate
checklist).

### T6.2 Suggestions endpoint — ✅ DONE

`GET /api/v1/groups/{id}/settlement-suggestions`: computed live from
`aggregateGroupBalances` + `suggestSettlements`; a test asserts it
creates nothing (settlements list stays empty after the call, BAL-4).

### T6.3 UI — ✅ DONE

`SettlementPanel` on `/app/groups/[id]` (client component, strings via
`settlements.*` in fa.json): suggestions list with «ثبت به‌عنوان
Settlement» prefilling the record form; the record form (payer/receiver
selects excluding INACTIVE members, amount, date defaulting to Tehran
today, note) with the BAL-3 over-debt warning when the amount exceeds
the payer's current debt; the settlements history with «لغوشده» badge,
void reason display, and an inline void form (reason + confirm) shown
to the creator and Admin+. The production page renders the section
(verified in the curl walkthrough).

## Results

- **Full suite: 217 passed, 1 skipped** (Testcontainers, Docker-gated)
  — up from 174 (+43 new Phase 5 tests: 13 unit + 3 property + 22
  service integration + 5 route integration).
- **Finance coverage: 100% statements / branches / functions / lines**
  (`simplify.ts` included; `index.ts` is the zero-statement barrel, as
  in Phases 3–4) — thresholds enforced by `npm run test:coverage`.
- `npm run build` ✅ · `npm run typecheck` ✅ · `npm run lint` ✅ ·
  Prettier applied to all touched files.
- **Curl walkthrough** (production standalone build, `dong_dev`):
  register → create group → guests B, C → golden expenses e1–e4 over
  HTTP → balances **+40,000 / −10,000 / −30,000** → suggestions exactly
  **[C→A 30,000, B→A 10,000]** → record C→A 30,000 (201) → balances
  **+10,000 / −10,000 / 0** → void (VOIDED) → balances back to
  **+40,000 / −10,000 / −30,000** → group page 200 with the settlements
  and suggestions sections rendered (all asserted programmatically).

## Financial Gate checklist (constitution P8, test-plan §۸) — READY FOR OWNER REVIEW

This feature completes master Phases 3–6. The evidence below is
assembled for the owner's gate decision; **the gate is NOT
self-certified as passed.**

- [x] **Finance branch coverage = 100%** — `npm run test:coverage`:
      statements / branches / functions / lines all 100% for `split.ts`,
      `simple.ts`, `balances.ts`, `simplify.ts`, `errors.ts` (thresholds
      enforced in `vitest.config.ts`).
- [x] **All property tests run at 1000 iterations** (test-plan §۳):
      properties 1–4 + 9 (Largest Remainder), 5 + 7 (balances Σ = 0, incl.
      with settlements; soft-delete recomputation), 8 (suggestions zero
      every balance). Property 6 is Phase 7 (itemized) scope.
- [x] **Finance test inventory (Phases 3–6 scope), all green:**
  - Unit (finance module): `finance-split` 14, `finance-simple` 29,
    `finance-balances` 9, `finance-simplify` 13 → **65**
  - Property: `finance.property` 8 (5 split + 3 simplify; balance
    properties 5/7 live in `finance-balances`) → **8**
  - Integration (real PostgreSQL): `expenses.service` 30,
    `expenses.routes` 3, `balances.service` 11, `balances.routes` 1,
    `settlements.service` 22, `settlements.routes` 5 → **72**
  - Finance-scope total: **145** of the 217 tests in the full suite.
- [x] **Golden examples of financial-rules reproduced in tests:**
      §۲ LR (100,001 → 33,334/33,334/33,333; T=10 w=1,2 → 3/7), §۳ simple
      splits (EQUAL/SHARES/PERCENT/EXACT worked examples), §۵/§۶ scenario
      (A +40,000 / B −10,000 / C −30,000), §۷ settlement example
      (C→A 30,000 → +10,000 / −10,000 / 0, void restores), §۸ suggestions
      ([C→A 30,000, B→A 10,000]). §۴.۳ is Phase 7 (itemized) scope.
- [x] **DB constraint tests green** (test-plan §۴): deferred sum
      triggers (Phase 3), settlement CHECKs / composite FKs / immutability
      triggers / FORCE RLS (Phase 5), cross-group isolation, physical
      delete of financial rows rejected.
- [x] **Idempotency tests green**: replay returns the stored response
      (expenses + settlements + void), same key + different body → 409,
      24 h cleanup job (Phase 1).
- [x] **Concurrency tests green**: optimistic-locking conflict on
      concurrent expense edits → one 200 + one 409 VERSION_CONFLICT
      (Phase 3).
- [ ] **Owner manual review of the financial-rules examples**
      (test-plan §۸ asks for a manual pass) — owner's step.
- [ ] **Gate decision** — owner's step (P8). Until it passes, Phase 7
      (006-itemized-expenses) does not start.

**Open finance issues:** none known. Notes for the owner: (1) the
Testcontainers variant of the integration suite remains unrun on this
VM (no Docker) — the same tests run against the real local PostgreSQL
instead; (2) Playwright E2E scenarios 6–7 of test-plan §۶ are not yet
implemented (no E2E harness exists in the repo yet — the flows are
covered by route-level HTTP tests and the production-build curl
walkthrough).
