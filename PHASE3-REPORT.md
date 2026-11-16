# Phase 3 — Finance Core & Simple Expenses (feature 003-simple-expenses): Verification Report

Executed 2026-11-16 on the Muse VM (Ubuntu 24.04, Node v24.22.1).
Normative sources followed: `docs/financial-rules.md` (§۲ LR, §۳ simple
splits, §۵ payers, §۹ edit/delete, §۱۰ validation, §۱۱ codes — the source
for ALL math), `docs/api-spec.md` (Expenses), `docs/plan.md` §۳/§۴/§۷,
`docs/spec.md` §۲ (matrix) + §۴٫۱ (data model, constraint triggers),
`docs/DECISIONS.md` (ADR-006, ADR-007, ADR-008), CLARIFY C3/C4,
`specs/003-simple-expenses/spec.md`. Work was TDD-style (constitution
working rule 2): the finance tests were written from the financial-rules
worked examples before the implementation.
Spec-kit artifacts written: `specs/003-simple-expenses/plan.md`, `tasks.md`.

**Environment note:** the VM had been reset hard — PostgreSQL was not even
installed. The environment's package replay restored PostgreSQL 16.15
(from the local .deb cache); the cluster was started, `scripts/setup-db.sql`
re-run (roles `dong`/`dong_app`, `dong_dev`/`dong_test`) and
`npm run db:migrate` re-applied 0001 + 0002 + the new 0003. Docker is still
unavailable; the Testcontainers suite stays Docker-gated/skipped.

## Per-task status (brief numbering)

### Preliminary — spec-kit artifacts — ✅ DONE
`specs/003-simple-expenses/plan.md` + `tasks.md` (decisions, API contract,
error mapping, idempotency design, data model, testing plan).

### T3.1 `splitLargestRemainder` — ✅ DONE
`src/modules/finance/split.ts`: pure BigInt LR exactly per financial-rules
§۲ — `base = (T·w)/W`, `rem = (T·w) mod W`, extra Tomans to the largest
remainders, ties by `member_id` ascending; zero-weight → 0 (their remainder
is 0 and `left` is provably smaller than the number of positive remainders);
negative totals distribute the magnitude and negate; output sorted by
`member_id`, independent of input order. Tests first: both §۲ examples
verbatim (100001 → 33334/33334/33333; T=10 w=1,2 → 3/7), zero weight,
single member, zero total, determinism, and all error branches.

### T3.2 `computeSimpleSplit` — ✅ DONE
`src/modules/finance/simple.ts`: EQUAL (participant subset allowed),
SHARES, PERCENT, EXACT per §۳; ITEMIZED rejected with
`ITEMIZED_NOT_IMPLEMENTED` (Phase 7). Cap: `total > MAX_EXPENSE_TOTAL`
(default 100,000,000, caller-overridable) or `total ≤ 0` →
`AMOUNT_NOT_ALLOWED`; golden tests for every method + error cases,
including the cap boundary (exactly at cap OK, cap + 1 rejected).

### Finance coverage — ✅ DONE (100%)
`npm run test:coverage` (vitest v8, scoped to `src/modules/finance`,
thresholds enforced in `vitest.config.ts`):

| File | Stmts | Branch | Funcs | Lines |
|---|---|---|---|---|
| errors.ts | 100 | 100 | 100 | 100 |
| simple.ts | 100 | 100 | 100 | 100 |
| split.ts | 100 | 100 | 100 | 100 |

(`index.ts` is a pure re-export barrel with zero executable statements;
the aggregate is 100% on every metric.) Property tests (fast-check,
test-plan §۳ properties 1–4 + 9): exact sum (1000 runs), share ≥ 0 /
zero-weight ⇒ 0 (1000), |share − exact| < 1 via exact BigInt
cross-multiplication (1000), order independence (300), BigInt safety with
totals up to 2⁸⁰ (200).

### T3.3 Migration + deferred constraint triggers — ✅ DONE
`db/migrations/0003_phase3_expenses.sql` (hand-written, ADR-006):
`expenses`, `expense_payers`, `expense_splits`, `expense_versions` in the
§۴٫۱ shapes — composite FKs `(member_id, group_id) → group_members`,
`(expense_id, group_id) → expenses`, `(category_id, group_id) →
categories`; CHECKs (total > 0, payer amount > 0, share ≥ 0,
current_version ≥ 1, deleted-consistency). Deferred constraint triggers
(`DEFERRABLE INITIALLY DEFERRED`, on expenses + both child tables) assert
at COMMIT: ≥ 1 payer AND Σ payers = total AND ≥ 1 split AND Σ splits =
total, via a SECURITY DEFINER check function. **FORCE ROW LEVEL
SECURITY** + membership policies on all four tables (ADR-007 rule 1);
grants: `dong_app` gets no DELETE on `expenses` (soft delete only) and
only SELECT/INSERT on `expense_versions` (append-only history); DELETE on
payers/splits exists because an edit atomically replaces the current rows
while the full prior content is preserved in `expense_versions`.
Drizzle mirror: `src/db/schema/expenses.ts`. Direct-SQL integration tests
prove commit-time rejection (bad payer sum, bad split sum, no payers),
composite-FK rejection of a cross-group payer, the valid control case,
app-role DELETE denial on expenses/versions, and RLS raw-query isolation.

### T3.4 Create endpoint — ✅ DONE
`POST /api/v1/groups/{id}/expenses`: session + membership resolution
(Phase 2 contract), `Idempotency-Key` REQUIRED (missing → 400; replay →
stored response; same key + different body → 409 IDEMPOTENCY_KEY_REUSED;
key row + response live in the same transaction as the expense, ADR-008).
Zod boundary: note ≤ 500 chars (C4), `expense_date` ≤ Tehran today + 1 via
the Clock adapter (C3), amounts as JSON number or digit string (Persian /
Arabic digits normalised at the Zod layer) → bigint. Domain validation:
payers/participants must be members of THIS group (`MEMBER_NOT_IN_GROUP`
422) and not INACTIVE (`MEMBER_INACTIVE` 422); Σ payers = total else
`422 PAYER_SUM_MISMATCH`; category composite-checked (404) and not
archived (422). Splits are computed ONLY by the finance module and
persisted with the expense, the v1 `expense_versions` snapshot (full
content, CREATE) and an `EXPENSE_CREATED` audit event in one transaction.

### T3.5 List + detail — ✅ DONE
Cursor pagination (opaque base64url of `(expense_date, created_at, id)`,
ordered date/created/id DESC, `limit` default 20 max 100), filters
`from`/`to`/`category_id`/`member_id` (member = payer OR participant —
recorded choice), `include_deleted` Admin+ only (plain member asking →
403 FORBIDDEN_ROLE). Detail returns expense + payers + splits +
current_version; a deleted expense's detail is visible only to its
creator/Admin+ (404 for other members).

### T3.6 Edit / delete / versions — ✅ DONE
PUT: row locked `SELECT … FOR UPDATE` (§۴٫۱ item 9), `expected_version`
required → mismatch `409 VERSION_CONFLICT`; splits recomputed by finance,
payers/splits replaced, version row v+1 (UPDATE, full new content), audit.
DELETE: soft delete (`status`, `deleted_at`, `deleted_by_member_id`),
version row (DELETE, snapshot of the last live content), audit. Both
writes require an Idempotency-Key and are restricted to the creator or
Admin+ (spec §۲ matrix / financial-rules §۹; others → 403 FORBIDDEN).
GET …/versions returns the full history to any active member (deleted
expenses: creator/Admin+ only, same rule as detail).

### T3.7 Preview — ✅ DONE
`POST …/expenses/preview`: identical validation + finance computation,
persists nothing (verified by row counts in tests and in the walkthrough).

### T3.8 UI — ✅ DONE
Group page gains an expenses section (latest 20 + "ثبت هزینه");
`/app/groups/[id]/expenses/new` form (description, Toman total with live
Persian-formatted preview, Gregorian `YYYY-MM-DD` date — Jalali is Phase 9
polish per the brief, category select, multi-payer rows defaulting to the
current user, split-method selector EQUAL/SHARES/PERCENT/EXACT with
participant checkboxes and per-method inputs, preview button);
`/app/groups/[id]/expenses/[eid]` detail (payers, splits, version history
with editor + totals, edit form and soft-delete for creator/Admin+).
All strings in `src/i18n/fa.json`; the amount cap is never displayed.

### T3.9 Integration tests — ✅ DONE
33 new tests (30 service/DB + 3 HTTP route): full lifecycle, all split
methods end-to-end, multi-payer, guest participant/payer, preview
persists nothing, idempotent replay (same id, one row), key reuse → 409,
edit version bump + history growth, stale version → 409, edit/delete
permission matrix, soft-delete visibility rules, list filters + cursor
pagination, future-date boundary with a FixedClock (Tehran), cross-group
category/member rejection, non-member 404, trigger/FK/RLS direct-SQL
tests, and HTTP-level 401/400/404 + the whole flow over real route
handlers with session cookies.

## Design choices & deviations (recorded, not silent)

1. **PERCENT sums to 100, not 1000‰.** The brief said "PERCENT weights in
   permille summing to exactly 1000", but financial-rules §۱/§۳ and
   test-plan §۲ define member percents as integers 0–100 summing to
   exactly 100; permille (‰) exists only for itemized *adjustments*
   (Phase 7). The normative document won; `computeSimpleSplit` takes
   integer percents and validates Σ = 100 (`PERCENT_SUM_INVALID`).
2. **Payer-sum error code:** the brief's `422 PAYER_SUM_MISMATCH` is used
   for Σ payers ≠ total; the finance-level EXACT-split mismatch keeps the
   financial-rules §۱۱ code `SUM_MISMATCH` (also 422).
3. **Participation of INVITED guests:** payers/participants may be ACTIVE
   members or INVITED guests (a guest invited but not yet claimed still
   shares expenses); only INACTIVE is rejected — financial-rules §۱۰.۸'s
   "عضو غیرفعال" maps to the INACTIVE status.
4. **`expense_versions` has `group_id` and `change_type`** beyond the
   §۴٫۱ sketch — required for composite scoping/RLS and for the
   CREATE/UPDATE/DELETE history (the brief mandates change_type).
5. **Archived category on a new expense → `422 CATEGORY_ARCHIVED`**
   (archived means "no longer used"); a category of another group → 404
   (Phase 2 pattern).
6. **Idempotency stores only successful responses**, written in the same
   transaction as the domain change — a failed attempt rolls its key row
   back too, so the client may retry the same key after fixing the
   request. A key whose first attempt never stored a response (in
   flight/interrupted) is treated as reused → 409.
7. **Amounts in API responses are JSON numbers** per api-spec ("عدد
   صحیح … به‌صورت number تا سقف مجاز") — always exact because totals are
   capped at 100,000,000; inside the DB, snapshots and the finance module
   everything stays bigint/strings.
8. **Edit does not preserve SHARES weights / PERCENT percents** (the data
   model stores only resulting splits); the edit form re-asks for them,
   while EXACT amounts are prefilled from the current splits.

## Tests

Full suite: **153 passed, 1 skipped** (Testcontainers, Docker-gated) —
120 pre-existing + 33 new Phase 3 tests; finance unit/property: 48 tests.
`npm run build` ✅ (all expense routes + pages listed), `npm run typecheck`
✅, `npm run lint` ✅, Prettier ✅ on touched files, finance coverage 100%
on all metrics (above).

## Acceptance evidence (curl, production standalone build, dong_dev)

1. `GET /api/health` → `200 {"status":"ok","db":"up",…}`.
2. User registered via the two-step link flow (token read from the outbox
   row; FakeEmailAdapter); group created; two guests added.
3. `POST …/expenses` EQUAL 100,000 among 3 (owner + 2 guests),
   `Idempotency-Key: walk-1` → `201`, splits **33334 / 33333 / 33333**,
   Σ = 100,000, and the extra Toman went to the smallest member_id
   (`1ed56377…`, verified programmatically: `extra_is_smallest: true`).
4. Replay of the same key + body → same expense id; the list still holds
   exactly one expense.
5. `POST …/expenses/preview` 90,000 → 30000/30000/30000, Σ = 90,000,
   nothing persisted. (A deliberately mismatched preview body — payers
   100,000 vs total 90,000 — was correctly rejected with
   `PAYER_SUM_MISMATCH` during the same walkthrough.)
6. `PUT` with `expected_version: 1` → total 60,000, `current_version: 2`,
   split sum 60,000; repeating the stale edit → **409**.
7. `GET …/versions` → `[CREATE, UPDATE]`; after `DELETE` →
   `[CREATE, UPDATE, DELETE]`, the default list is empty, and
   `include_deleted=1` shows the expense with status `deleted`.
8. Pages: `/app/groups/{id}` 200, `/app/groups/{id}/expenses/new` 200,
   `/app/groups/{id}/expenses/{eid}` 200 (as the creator).
