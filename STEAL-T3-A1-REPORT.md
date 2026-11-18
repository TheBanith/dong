# Steal features — T3 Action Dock + A1 Timeline (DEC-2026-11-18-C)

Hadi picked steal #1 (sticky totals bar) and #3 (activity feed) from the
competitor comparison, then chose the concrete variants from the
`dong-totals-bar-activity-feed-previews` artifact: **T3 «The Action Dock —
داک عملیات»** and **A1 «The Timeline — تایم‌لاین»**. The choice is recorded
as **DEC-2026-11-18-C** in `docs/DECISIONS.md`; `docs/api-spec.md` gained
the two new endpoints. **Not deployed** (parent step, per pattern).

## T3 — Action Dock

- `src/components/groups/ActionDock.tsx` (new): a `fixed bottom-0` dock,
  always visible while scrolling the group page, with three elements —
  «مجموع هزینه‌های گروه» (group expenses total), «سهم من» (my total
  share), and the prominent primary «ثبت هزینه» button. Direction A
  tokens only, Persian digits, Toman. Icons: Lucide `Plus` from the new
  `lucide-react` dependency (see Icons below).
- The dock **replaces** the mid-page «ثبت هزینه» button (Fixes
  2026-11-17): `AddExpenseDialog` gained an optional `dockTotals` prop —
  when passed (the group page passes it), its trigger renders the dock
  instead of the mid-page button. There is exactly one primary
  add-expense entry point. The dialog, the form and the success flow are
  unchanged, and the expenses EmptyState CTA («ثبت اولین هزینه») still
  opens the same dialog through the existing
  `dong:open-add-expense` window event (verified by the unchanged
  scenarios that start from an empty group).
- `<main>` on the group page gained `pb-32` so the fixed dock never
  covers list content.
- **Totals source (smallest correct option):** a new endpoint
  `GET /api/v1/groups/{id}/totals` backed by `getGroupTotals` in
  `src/modules/balances/service.ts` — two plain SQL aggregates in one
  statement inside the caller's RLS user transaction after
  `resolveMembership`: `SUM(expenses.total_amount)` over NON-DELETED
  expenses (settlements are not expenses and never enter — Tricount
  semantics) and `SUM(expense_splits.share_amount)` for the caller's
  member over the same expenses. Amounts are integer Toman as strings
  (bigint-safe, like Direction B's `my_balance`). This is aggregation
  only — no balance formula, nothing stored — so `src/modules/finance`
  is untouched (P1/P4 intact). The group page calls the service
  directly (server component), as it already does for balances.

## A1 — Timeline activity feed

- New sixth group tab «فعالیت» (`?tab=activity`, same URL-driven shell):
  `src/components/groups/ActivityTimeline.tsx` renders the events on a
  vertical line, newest first, each node a Lucide icon dot per event
  type (ReceiptText / Pencil / Trash2 / Handshake / Ban / UserPlus),
  actor `Avatar` + i18n-rendered summary, amount in Toman for
  expense/settlement events, and Jalali date-time via the existing
  `formatJalaliDateTime`. Empty feed uses the existing `EmptyState`
  primitive. The tab's own icon is Lucide `Activity`, wrapped to the
  local tab-icon shape in `GroupTabs` — `icons.tsx` was NOT modified.
- New endpoint `GET /api/v1/groups/{id}/activity?limit=&cursor=`
  (`src/modules/activity/service.ts`), cursor pagination copied from
  the notifications pattern ((created_at, id) keyset, base64url).
  Access control is the Phase 2 contract via `resolveMembership`:
  non-member → 404 `GROUP_NOT_FOUND`, inactive → 403
  `MEMBER_INACTIVE`, all reads RLS-scoped in the caller's transaction.
- **Data-source decision:** `audit_events` is the spine — every
  in-scope action already writes exactly one audit row in its domain
  transaction, the table is member-scoped by RLS, and it is the only
  source where soft-deleted expenses and voided settlements still exist
  as events. Its `summary` jsonb is thin by design (P3: who/when/what
  only), so rows are LEFT JOINed back to their source rows for display
  fields: expense description/total from `expenses` (rows survive soft
  delete), settlement amount + payer/receiver names from `settlements`
  (rows survive void), member names from `group_members`. Amounts
  prefer the audit summary (the value AT event time — an expense
  created at 90,000 and later edited to 120,000 shows 90,000 on the
  create event) and fall back to the joined row (voided settlements
  and deleted expenses, whose summaries carry no amount).
- Event types: EXPENSE_CREATED / UPDATED / DELETED,
  SETTLEMENT_CREATED / VOIDED, MEMBER_CLAIMED (invite claim = joined)
  and MEMBER_ADDED (guest added). Summaries are rendered from new
  `activity.*` i18n strings at read time, like notifications.
- **Limits (accepted, documented):** group-level audit events
  (GROUP_CREATED/RENAMED/DELETED, role changes, deactivations,
  invitations sent) are intentionally not shown; an expense-update
  event shows the post-update description (the pre-update one lives
  only in expense_versions); the feed's history starts with the audit
  log itself (written since Phase 2 — complete for this app).

## Icons

Per Hadi's explicit instruction, no new SVG paths were hand-drawn:
`lucide-react` (v1.75.0) was added as a dependency and the dock,
timeline and activity tab use its real icons (`Plus`, `ReceiptText`,
`Pencil`, `Trash2`, `Handshake`, `Ban`, `UserPlus`, `Activity`).
The existing `src/components/ui/icons.tsx` and all other screens are
untouched.

## Tests

- **Vitest: 338 passed / 1 skipped** (baseline 333/1, +5).
  New `tests/integration/activity.routes.test.ts` (5 tests):
  - Totals life-cycle over HTTP: fresh group 0/0 → after a 100,000
    EQUAL expense (group 100,000, caller share 50,000, same for the
    other member) → after a second 30,000 expense (130,000 / 65,000) →
    after a 50,000 settlement (unchanged — settlements excluded) →
    after soft-deleting the first expense (30,000 / 15,000).
  - Totals + activity access: anonymous 401, non-member 404
    `GROUP_NOT_FOUND`.
  - Activity content: one flow producing all seven event types
    (guest added + invite claimed in the fixture, expense created →
    updated → deleted, settlement created → voided) asserted in exact
    newest-first order, with per-type checks — create amount is the
    at-creation 90,000, delete event still resolves description +
    120,000 from the soft-deleted row, void event resolves its 60,000
    from the joined settlement, claim summary «به گروه پیوست», member
    events carry no amount.
  - Cursor pagination round-trip (limit=2, no duplicates across pages).
  - Inactive member → 403 `MEMBER_INACTIVE` (member deactivated in a
    zero-balance second group, then refused by the feed).
- **Playwright: 13 passed / 1 skipped** (baseline 12/1, +1).
  New scenario 14: owner creates «گروه فعالیت آزمایشی», adds a guest,
  asserts the dock (`data-testid="action-dock"`) is visible with its
  two labels, records a 60,000 expense THROUGH the dock button, sees
  the dock read ۶۰٬۰۰۰ (group) / ۳۰٬۰۰۰ (my share), records a 30,000
  settlement guest → owner, asserts the dock totals did NOT move, then
  opens the «فعالیت» tab and sees both timeline events («هزینهٔ «شام
  فعالیت» را ثبت کرد», «مهمان فعالیت به کاربر الف تسویه کرد»).
  Scenarios 3, 6+7 and 13 keep passing unchanged in behaviour — their
  «ثبت هزینه» clicks now land on the dock button (comments updated);
  no other scenario edits.
- Typecheck, lint and the production build (chained by `test:e2e`)
  are green.

## Environment note

Local Postgres was down again after a VM reset; restored with a fresh
cluster under `/tmp/pgdata` from the system PostgreSQL 16 binaries
(run as the `postgres` user), `scripts/setup-db.sql` roles/DBs, and
`npm run db:migrate` on dev (test DBs migrate via the test helpers).

## Deviations / left open

- The preview mock's T3 dock showed «خالص شما» (net balance) as its
  second figure; the build brief for this task specified «سهم من» (my
  total share) instead, and the brief wins — the dock's second figure
  is the caller's Σ shares. The net balance still lives in the
  PersonalBalanceCard directly above the tabs, one glance away.
- The feed loads the newest 50 events on the group page; the API's
  cursor supports deeper history but no "load more" UI was built
  (not in the brief).
- Nothing else. Deployment is the parent step, as usual.
