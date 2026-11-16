# Feature 004 — Balances: Technical Plan

- **Feature spec:** `specs/004-balances/spec.md` · **Normative sources:** `docs/financial-rules.md` §۶ (balance formula + invariant) and §۷ (settlement effect), `docs/spec.md` BAL-1 + §۲ matrix + line 30 (membership/balance rule), `docs/api-spec.md` (`GET /groups/{id}/balances` — per-member balances + total, which must be 0), `docs/plan.md` §۳ (layering), §۴ (finance module: `computeBalances`), §۷, `docs/DECISIONS.md` ADR-003 (settlement semantics, ratified formula), ADR-007 (RLS), CLARIFY-2026-11-16.
- **Constitution gates:** P1 (all money math only in `src/modules/finance`, bigint), P4 (**balances are NEVER stored** — always computed from records), working rule 2 (**TDD for finance** — tests from the financial-rules §۵/§۶ scenario first).

## Summary

A pure `computeBalances` in the finance module (paid − share + received − sent
per member, bigint, deterministic), a balances service that aggregates
`expense_payers` / `expense_splits` over the group's **non-deleted** expenses
in SQL (sums only — the balance math itself happens in the finance module),
`GET /api/v1/groups/{id}/balances` returning every member of the group
(including inactive members and guests, including zero balances) plus a
`total` that is always exactly 0, a balances section on the group page, and
the Phase 2 deactivation hook wired to the computed balance.

## Decisions & choices

### Finance module — `src/modules/finance/balances.ts`

- `computeBalances(totals: MemberTotals[]): MemberBalance[]` — pure, no I/O.
  ```ts
  interface MemberTotals {
    memberId: string;
    paid: bigint;   // Σ expense_payers.amount over non-deleted expenses
    share: bigint;  // Σ expense_splits.share_amount over non-deleted expenses
    settlementsReceived?: bigint; // default 0n
    settlementsSent?: bigint;     // default 0n
  }
  // balance = paid − share + settlementsReceived − settlementsSent
  ```
  Output sorted by `member_id` ascending (determinism, P2). Duplicate
  `memberId` → `FinanceError("DUPLICATE_MEMBER")`, consistent with the rest
  of the module. Empty input → empty output. The signature is Phase-5-ready:
  the settlements table does not exist yet, so callers simply omit the
  settlement aggregates (they default to zero) and Phase 5 passes two more
  SQL aggregates without any signature change.
- **ADR-003 aggregate mapping (important for Phase 5):** ADR-003 + financial-
  rules §۷ pin the *effect*: an active settlement from payer to receiver
  **increases the payer's** balance and **decreases the receiver's**. The
  ratified formula is written `+ Σ settlements_received − Σ settlements_sent`,
  so the aggregates are defined over *balance* movement, not cash:
  `settlements_received[m] = Σ amount of active settlements where m is the
  payer` (paying off a debt raises m's balance — m "receives" balance) and
  `settlements_sent[m] = Σ amount where m is the receiver` (m's claim is
  settled away — m "sends" balance). Phase 5's SQL aggregation MUST follow
  this mapping; the unit tests encode it explicitly.
- No cap/validity checks on aggregates: paid/share come from DB rows whose
  sums are already constrained (deferred triggers, Phase 3); settlement
  aggregates are ≥ 0 by the Phase 5 CHECKs. The function stays total and
  branch-light so the 100% branch-coverage gate (plan §۹) holds.

### Balances service — `src/modules/balances/service.ts`

- `aggregateGroupBalances(client, groupId): Promise<Map<memberId, bigint>>` —
  runs inside the caller's transaction (RLS context already set): loads ALL
  members of the group, SQL-aggregates paid sums (`expense_payers` joined to
  `expenses` on `(expense_id, group_id)`, `deleted_at IS NULL`) and share
  sums (`expense_splits` likewise) as `::text` → `BigInt`, builds
  `MemberTotals` for every member (missing aggregate = 0n), and delegates
  the math to `computeBalances`. Shared by the endpoint and by the Phase 2
  deactivation hook.
- `getGroupBalances(userId, groupId)` — `withUserTransaction` +
  `resolveMembership` (Phase 2 contract: non-member → 404 GROUP_NOT_FOUND,
  inactive caller → 403 MEMBER_INACTIVE). Response:
  ```json
  { "group_id": "…",
    "balances": [ { "member_id", "display_name", "member_type", "status",
                    "paid_total", "share_total", "balance" } … ],
    "total": 0 }
  ```
  Amounts are JSON numbers (api-spec convention; exact under the Phase 3
  per-expense cap). Member order = `created_at ASC` (same as member list).
  The service asserts the invariant internally: Σ balances must be 0 —
  a non-zero total indicates corrupted aggregates and is logged as an error
  (it cannot happen while the Phase 3 triggers hold).
- Performance: three indexed queries regardless of expense count; the
  acceptance target (1000 expenses < 300 ms) is covered by an integration
  test that bulk-inserts 1000 expenses and times the service call.

### Deactivation hook (T4.4 — brief rule)

- In `members/service.ts → deactivateMember`, after the existing checks
  (Admin+, target exists, target is not the OWNER, already-INACTIVE stays an
  idempotent no-op), the target's computed balance is checked via
  `aggregateGroupBalances` in the same transaction: balance ≠ 0 →
  `422 MEMBER_HAS_BALANCE` with `fields.balance` carrying the exact Toman
  amount (string) in the standard error shape. Zero balance → deactivation
  proceeds exactly as in Phase 2.
- ⚠️ **Recorded tension (for the owner):** `docs/spec.md` line 30 reads
  «عضو دارای بالانس غیرصفر فقط غیرفعال می‌شود (حذف از لیست ممنوع)» — "a
  member with a non-zero balance may only be *deactivated* (removal from
  the list is forbidden)", and the Phase 2 hook note framed the balance
  rule as attaching to a future *removal* path. The parent brief for this
  phase instructs the opposite operational rule (block deactivation on
  non-zero balance, `MEMBER_HAS_BALANCE`). This phase implements the
  brief's rule and flags the conflict here and in PHASE4-REPORT.md for
  ratification; flipping it is a one-line change in `deactivateMember`.

### UI (T4.3)

- Group page (`/app/groups/[id]`) gains a «بالانس‌ها» section fed by
  `getGroupBalances`: each member with a status chip — طلبکار (creditor,
  balance > 0) / بدهکار (debtor, < 0) / تسویه (settled, = 0) — and the
  Persian-formatted amount (`formatToman`, sign-aware). Strings in
  `src/i18n/fa.json` under `balances.*`; error string
  `errors.memberHasBalance`.

## Testing

- **Unit (finance):** the §۵/§۶ golden scenario — expenses e1 (A pays 90,000
  EQUAL), e2 (B pays 60,000 EQUAL), e3 (multi-payer A 20,000 + B 10,000,
  EQUAL), e4 (C pays 60,000, SHARES 1:2:3) — shares derived with
  `computeSimpleSplit`, aggregated, and fed to `computeBalances` ⇒
  A +40,000 / B −10,000 / C −30,000, Σ = 0; settlement-effect test per the
  ADR-003 mapping; empty input; duplicate member; fast-check property 5/7
  (random consistent expense sets + random settlement pairs ⇒ Σ = 0
  exactly, 1000 runs).
- **Integration (real `dong_test`):** the same golden scenario end-to-end
  through the Phase 3 expense service; balances endpoint values + total 0;
  soft-deleting one expense recomputes balances with Σ still 0; a member
  with no expenses appears with 0; guests/inactive members included;
  non-member → 404; inactive caller → 403; deactivation blocked with
  `MEMBER_HAS_BALANCE` for a debtor and a creditor, allowed at zero
  balance; 1000-expense performance check.
- **Route-level:** `GET /balances` over HTTP with real session cookies
  (200 + payload, 401 without session, 404 for non-member).
