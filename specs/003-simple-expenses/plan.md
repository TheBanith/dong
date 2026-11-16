# Feature 003 — Simple Expense Engine (Finance Core): Technical Plan

- **Feature spec:** `specs/003-simple-expenses/spec.md` · **Normative sources:** `docs/financial-rules.md` (§۲ LR, §۳ simple splits, §۵ payers, §۹ edit/delete, §۱۰ validation, §۱۱ error codes — THE source for all math), `docs/api-spec.md` (Expenses, base `/api/v1`), `docs/plan.md` §۳ (layering), §۴ (finance module), §۷ (Phase 3 tables), `docs/spec.md` §۲ (permission matrix), §۴٫۱ (data model + constraint triggers), `docs/DECISIONS.md` (ADR-006 hand-written SQL, ADR-007 RLS adopted, ADR-008 idempotency), CLARIFY C3/C4.
- **Constitution gates:** P1 (money = integer Toman / bigint; all math only in `src/modules/finance`), P2 (determinism: LR, ties by `member_id` ascending), P3 (history immutable: `expense_versions` full snapshots, soft delete only), P8 + working rule 2 (**TDD for finance** — tests from the financial-rules examples first).

## Summary

The finance core: a pure, bigint-only module (`src/modules/finance`) implementing
`splitLargestRemainder` and `computeSimpleSplit` (EQUAL / SHARES / PERCENT /
EXACT), proven by the worked examples of financial-rules §۲–§۳ as golden tests
plus fast-check properties (test-plan §۳ properties 1–4 and 9). On top of it, the
expense service: create / list / detail / edit (optimistic locking + full-content
versioning) / soft delete / preview, with mandatory `Idempotency-Key` on all
writes (ADR-008), deferred constraint triggers guaranteeing
`Σ payers = Σ splits = total_amount` at commit (ADR-006), and FORCE RLS with
membership policies on all four tables (ADR-007 rule 1).

## Decisions & choices

### Finance module (`src/modules/finance/`)
- `split.ts` — `splitLargestRemainder(total, weights)`: pure; BigInt floor
  division only; `base = (T·w)/W`, `rem = (T·w) mod W`; the `left = T − Σbase`
  extra Tomans go to the largest remainders, ties by `member_id` ascending;
  zero-weight members always get 0 and are never chosen for the extra Toman
  (their remainder is 0 and `left` is strictly smaller than the number of
  positive remainders). Negative totals distribute the magnitude and negate
  (extension beyond financial-rules, which only defines `T ≥ 0`). Output is
  sorted by `member_id` ascending so results are byte-for-byte deterministic.
- `simple.ts` — `computeSimpleSplit({ total, method, participants })`:
  - `EQUAL`: LR with weight 1 for every selected participant (a subset of the
    group is allowed).
  - `SHARES`: LR with the given integer weights (`weight ≥ 0`, `Σ weight > 0`).
  - `PERCENT`: per financial-rules §۱/§۳ member percents are **integers
    0–100 summing to exactly 100** (permille is only for itemized
    adjustments, Phase 7); LR with weight = percent. Sum ≠ 100 or a
    non-integer/out-of-range percent → `PERCENT_SUM_INVALID`.
    *(The parent brief said "permille summing to 1000" — financial-rules §۳
    and test-plan §۲ both say مجموع ۱۰۰, so the normative doc wins; recorded
    in PHASE3-REPORT.md.)*
  - `EXACT`: no computation, validation only — the amounts must sum exactly
    to the total, else `SUM_MISMATCH`.
  - `ITEMIZED` → rejected with `ITEMIZED_NOT_IMPLEMENTED` (Phase 7 / feature 006).
  - Total cap: `total > MAX_EXPENSE_TOTAL` → `AMOUNT_NOT_ALLOWED`
    (default 100,000,000 Toman, EXP-8; the cap value is a parameter with the
    default exported as `DEFAULT_MAX_EXPENSE_TOTAL`; the service may override
    from env `MAX_EXPENSE_TOTAL`). `total ≤ 0` → `AMOUNT_NOT_ALLOWED` too
    (financial-rules §۱۰.۲: total must be > 0 and ≤ cap).
- Errors are `FinanceError` with the stable codes of financial-rules §۱۱;
  the service maps them to HTTP (below). The module has **no I/O** and never
  touches `number` arithmetic for money (property 9: BigInt throughout).

### API surface (api-spec, base `/api/v1`)
Request body for create/edit/preview:
```json
{
  "description": "…", "total_amount": 100000, "expense_date": "2026-11-16",
  "category_id": "uuid|null", "note": "…|null",
  "split_method": "EQUAL|SHARES|PERCENT|EXACT",
  "payers": [{ "member_id": "uuid", "amount": 100000 }],
  "participants": [{ "member_id": "uuid", "weight": 1, "percent": 50, "amount": 50000 }]
}
```
(`weight` only for SHARES, `percent` only for PERCENT, `amount` only for
EXACT; amounts accept JSON numbers or digit strings — Persian/Arabic digits
are normalised at the Zod layer per plan §۴.)
- `POST /groups/{id}/expenses` → 201 + expense detail. `Idempotency-Key` required.
- `GET /groups/{id}/expenses?from&to&category_id&member_id&include_deleted&limit&cursor`
  — cursor pagination (opaque base64url of the last row's
  `(expense_date, created_at, id)`, ordered `expense_date DESC, created_at DESC, id DESC`);
  `member_id` filter = the member is a payer **or** a split participant
  (recorded choice); `include_deleted` is Admin+ only (a plain member asking
  for it → `403 FORBIDDEN_ROLE`).
- `GET /groups/{id}/expenses/{eid}` → expense + payers + splits + `current_version`.
  A deleted expense is visible only to its creator or Admin+; other members
  get `404 EXPENSE_NOT_FOUND` (recorded choice).
- `PUT /groups/{id}/expenses/{eid}` — full replacement + `expected_version`
  (required; mismatch → `409 VERSION_CONFLICT`). `Idempotency-Key` required.
- `DELETE /groups/{id}/expenses/{eid}` — soft delete. `Idempotency-Key` required.
- `GET /groups/{id}/expenses/{eid}/versions` — version history (any active member).
- `POST /groups/{id}/expenses/preview` — same validation + computation, persists
  nothing, no idempotency key (not a write).

### Error contract (financial-rules §۱۱ + brief)
- Missing `Idempotency-Key` on a write → `400 VALIDATION_FAILED`.
- Same key + same request → stored response replayed; same key + different
  body → `409 IDEMPOTENCY_KEY_REUSED`.
- `Σ payers ≠ total` → `422 PAYER_SUM_MISMATCH` (brief; the finance-level
  EXACT split mismatch keeps the financial-rules code `SUM_MISMATCH`, 422).
- Referenced member not in this group → `422 MEMBER_NOT_IN_GROUP`;
  member `INACTIVE` → `422 MEMBER_INACTIVE`. Participation is allowed for
  `ACTIVE` members and for `INVITED` guests (a guest who was invited but has
  not claimed yet still participates in the group's expenses — only
  `INACTIVE` is "عضو غیرفعال" of financial-rules §۱۰.۸; recorded choice).
- Category not in this group → `404 CATEGORY_NOT_FOUND` (Phase 2 pattern);
  archived category → `422 CATEGORY_ARCHIVED` (recorded choice: archived
  means "no longer used for new expenses").
- `expense_date` more than +1 day after today (Asia/Tehran, via the Clock
  adapter, C3) → `400 VALIDATION_FAILED` with a field error.
- Edit/delete permission (spec §۲ matrix + financial-rules §۹): the creator
  or Admin+; a plain member touching another's expense → `403 FORBIDDEN`.
- Non-member → `404 GROUP_NOT_FOUND`, inactive caller → `403 MEMBER_INACTIVE`
  (Phase 2 resolution contract, unchanged).

### Idempotency (ADR-008)
Implemented in the expense service on the Phase 1 `idempotency_keys` table,
inside the caller's user transaction (RLS self-scope already exists):
`request_hash` = SHA-256 of the canonical JSON `{method, path, body}`.
The key row is inserted first (`ON CONFLICT DO NOTHING`); a conflict means
either replay (same hash, stored response returned verbatim) or
`409 IDEMPOTENCY_KEY_REUSED` (different hash). The response is written back
into the row **in the same transaction** as the domain change, so a failed
operation rolls the key back too and may be retried; a committed operation
replays forever (until the 24 h cleanup job removes the row). Only
successful responses are stored.

### Data model (hand-written SQL, ADR-006) — `db/migrations/0003_phase3_expenses.sql`
Shapes per spec §۴٫۱:
- `expenses(id, group_id FK, created_by_member_id, description, total_amount bigint CHECK > 0, split_method, expense_date date, category_id NULL, note, current_version int CHECK ≥ 1, status[active|deleted], deleted_at, deleted_by_member_id, created_at, updated_at)` with `UNIQUE(id, group_id)` and composite FKs `(created_by_member_id, group_id)` / `(deleted_by_member_id, group_id) → group_members(id, group_id)` and `(category_id, group_id) → categories(id, group_id)`.
- `expense_payers(id, expense_id, group_id, member_id, amount bigint CHECK > 0)` and `expense_splits(id, expense_id, group_id, member_id, share_amount bigint CHECK ≥ 0)` — composite FKs `(expense_id, group_id) → expenses(id, group_id)` and `(member_id, group_id) → group_members(id, group_id)`; `UNIQUE(expense_id, member_id)`.
- `expense_versions(id, expense_id, group_id, version_number CHECK ≥ 1, change_type[CREATE|UPDATE|DELETE], snapshot jsonb, edited_by_member_id, created_at)` — composite FKs as above; `UNIQUE(expense_id, version_number)`. (The §۴٫۱ sketch omits `group_id`/`change_type`; both are required — group_id for composite scoping/RLS, change_type by the phase brief — recorded deviation.)
- **Deferred constraint triggers** (spec §۴٫۱ item 5, ADR-006): a
  `SECURITY DEFINER` check function asserts, for the affected expense,
  `count(payers) ≥ 1 AND Σ payers = total_amount AND count(splits) ≥ 1 AND
  Σ splits = total_amount`. Constraint triggers `DEFERRABLE INITIALLY
  DEFERRED` fire `AFTER INSERT` on `expenses` and `AFTER INSERT OR UPDATE
  OR DELETE` on `expense_payers` / `expense_splits`, so mid-transaction
  states (expense row first, children later; edit = delete + re-insert)
  are fine and only the committed state is judged.
- **RLS (ADR-007 rule 1):** membership policies via `app_is_group_member()`
  on all four tables **with `FORCE ROW LEVEL SECURITY`** (financial tables).
  Grants for `dong_app`: `SELECT, INSERT, UPDATE` on `expenses` (never
  DELETE — soft delete only), `SELECT, INSERT, UPDATE, DELETE` on
  `expense_payers` / `expense_splits` (edit replaces the *current* split
  rows atomically; the immutable history lives in `expense_versions`, so
  no history is lost — constitution P3), `SELECT, INSERT` on
  `expense_versions` (append-only). Physical deletion of an expense or a
  version row by the app role is therefore impossible (test-plan §۴).

### Service flow (plan §۳ layering)
`route → requireSession → Zod → expense service → finance (pure) → SQL in
withUserTransaction`. Create/edit run: resolve membership → idempotency →
validate references (members, category) → finance compute → insert expense,
payers, splits, version snapshot, audit (`EXPENSE_CREATED` /
`EXPENSE_UPDATED` / `EXPENSE_DELETED`) → store idempotency response.
Edit locks the expense row `SELECT … FOR UPDATE` (spec §۴٫۱ item 9) and
checks `current_version = expected_version` inside the lock. Snapshots are
the full expense content (fields + payers + splits, amounts as strings for
bigint safety) — versions are the financial history (P3); audit stays
who/when/what.

### UI (T3.9)
Group page gains an expenses section (list + "ثبت هزینه" link);
`/app/groups/[id]/expenses/new` form (description, Toman amount with Persian
digit display, Gregorian `YYYY-MM-DD` date input — Jalali conversion is
Phase 9 polish per the brief, category select, payers defaulting to the
current user with multi-payer inputs, split-method selector with
participant checkboxes and per-method inputs);
`/app/groups/[id]/expenses/[eid]` detail (splits, payers, version history,
edit form, delete action). All strings via `src/i18n/fa.json`; the amount
cap is never displayed (EXP-8).

## Testing (TDD, test-plan §۲–§۴)
1. Finance unit tests FIRST: every worked example of financial-rules §۲/§۳
   verbatim (100001 → 33334/33334/33333; T=10 weights 1,2 → 3/7; …), zero
   weight, single member, zero total, error cases (PERCENT sum, EXACT sum,
   cap boundary: exactly at cap OK, cap+1 rejected).
2. Property tests (fast-check, ≥ 1000 runs where the plan demands; properties
   1–4 + 9 of test-plan §۳): exact sum, zero-weight ⇒ 0, |share − exact| < 1,
   order-independence, BigInt safety near the cap.
3. Coverage: vitest coverage (v8) scoped to `src/modules/finance`, target
   **100% branch** (plan §۹ / test-plan §۸ gate) — actual numbers reported.
4. Integration on real `dong_test`: constraint-trigger rejection via direct
   SQL, idempotent replay / key reuse, optimistic-lock conflict, soft
   delete visibility, cross-group category, non-member 404, rollback.
