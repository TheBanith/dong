# Feature 008 — Notifications & Reports: Implementation Plan

- **Feature spec:** `specs/008-notifications-reports/spec.md` (NTF-1..3, RPT-1..2)
- **Master sources:** `docs/tasks.md` فاز ۹ (T9.1–T9.5), `docs/plan.md` §۷ Phase 9
  (tables `notifications`, `notification_preferences`), `docs/api-spec.md`
  (Notifications/Reports endpoints), `docs/test-plan.md` §۶ سناریوی ۹.
- **Depends on:** 001 (outbox + worker), 002 (membership contract), 003/005
  (event sources). Feature 007 (receipt scan) is deferred (DEC-2026-11-16-A)
  and untouched.

## Design

### Notifications (T9.1–T9.3)

- **Migration `0006_phase9_notifications.sql`** (hand-written, ADR-006):
  - `notifications (id, user_id → users, group_id → groups, type, payload
    jsonb, is_read, created_at)` + index `(user_id, is_read, created_at)`.
  - `notification_preferences (user_id PK, inapp_enabled, email_enabled,
    inapp_toggles jsonb, email_toggles jsonb, created_at, updated_at)`.
    Plan §۷ names the tables but not the columns, so the toggle model is:
    two master switches (default `true`) plus per-type jsonb toggle maps.
  - **Effective preference** for a type: master switch AND per-type toggle,
    where a missing per-type toggle falls back to the documented default —
    in-app: ON for every type; email: ON only for `EXPENSE_CREATED`
    (all other types default to no email; the user can opt in). This is the
    feature brief's default set; it intentionally differs from master-spec
    NTF-2's settlement-email default — recorded as a deviation in the
    phase report.
  - **RLS (ADR-007):** self-scoped policies on both tables
    (`user_id = app.user_id`). Notifications additionally allow INSERT when
    the recipient is an ACTIVE member of the notification's group and the
    actor is an ACTIVE member of it (the fan-out runs inside the actor's
    transaction). Tables are ENABLEd but not FORCEd: the privileged claim
    path (`acceptInvitation`, owner pool) must be able to write rows for
    other users, exactly like `audit_events`.
  - **Recipients helper:** reading co-members' preferences and emails is
    impossible under self-scoped RLS, so one SECURITY DEFINER function
    `app_notification_recipients(group_id)` returns the ACTIVE, user-linked
    members of a group with their email + raw preference columns (the same
    pattern as `app_is_group_member`, migration 0002). Preference merging
    with defaults happens in TypeScript. A second definer helper
    `app_is_active_member_user(group_id, user_id)` backs the INSERT policy.

- **Service** `src/modules/notifications/service.ts`:
  - `createNotificationsForEvent(client, { groupId, actorUserId, type,
    payload })` — called with the domain transaction's client, so a
    rolled-back change never notifies (NTF-3: email goes through the
    transactional outbox; nothing blocks the request on a mail server).
    Recipients: helper rows minus the actor; guests have no `user_id` and
    never appear; INACTIVE members are filtered by the helper. Per
    recipient: in-app row if effectively enabled; `enqueueEmail` with the
    Persian notification template if email is effectively enabled.
  - Types: `EXPENSE_CREATED`, `EXPENSE_UPDATED`, `EXPENSE_DELETED`,
    `SETTLEMENT_CREATED`, `SETTLEMENT_VOIDED`, `MEMBER_INVITED`.
    Payloads carry ids + a short summary (description, amount, names) —
    never emails or other sensitive extras (P10).
  - List/read/preferences functions run in `withUserTransaction` (RLS
    context) and also filter `user_id` in SQL (query scoping, P5).

- **Hooks** (same transaction as the domain write, next to the audit call):
  - `expenses/service.ts`: create → EXPENSE_CREATED, update →
    EXPENSE_UPDATED, soft-delete → EXPENSE_DELETED. Idempotent replays
    return before the hook, so replays never duplicate notifications.
  - `settlements/service.ts`: create → SETTLEMENT_CREATED, void →
    SETTLEMENT_VOIDED.
  - `members/service.ts` `acceptInvitation` → MEMBER_INVITED. Choice: the
    plain invite flow already emails the invitee (that email *is* the
    invitation), so the in-app event fires when the invitation is claimed:
    the group's other members learn the invited member joined. Actor = the
    accepting user (excluded from recipients).

### Reports (T9.4–T9.5)

- `src/modules/reports/service.ts`:
  - **Bucket = `expense_date`** (a DATE), not `created_at`: a report for
    Jalali (year, month) covers expenses whose `expense_date` falls in
    that Jalali month. Conversion via `jalaali-js`: Gregorian range =
    `toGregorian(y, m, 1)` … day before `toGregorian` of the next month's
    1st. Documented here because ADR-010 puts the Jalali calendar in the
    presentation layer; the month a user *means* is the month the expense
    is dated in.
  - Monthly response: per-category totals (amount + count, non-deleted
    expenses only), per-member paid/share totals (ALL members listed,
    zero-activity members at 0 — same shape discipline as balances),
    grand total + expense count. SQL aggregates as text → `BigInt` →
    JSON numbers (amounts are capped far below 2^53, as established).
  - CSV: one row per expense in the month (date in Jalali `YYYY/MM/DD`,
    description, category name, payer display names joined, total amount
    as a plain integer, creator display name), UTF-8 BOM, Persian header
    row (RPT-2 / test-plan scenario 9: opens correctly in Persian Excel).

- **Endpoints** (api-spec): `GET /notifications`,
  `POST /notifications/read`, `GET|PUT /notification-preferences`,
  `GET /groups/{id}/reports/monthly?year=&month=`,
  `GET /groups/{id}/reports/export.csv?year=&month=`.
  Invalid year/month → `400 VALIDATION_FAILED` with field detail.

### UI (T9.3, T9.5)

- `/app/notifications`: list (newest first) + mark-all-read + per-item
  mark-read; preferences section with master switches and per-type
  in-app/email toggles.
- Unread badge: server-rendered count next to the notifications link on
  `/app` (the app home header).
- `/app/groups/[id]/reports`: Jalali year/month picker (GET form),
  category + member tables with `formatToman`, CSV download link; linked
  from the group page.

## Testing

Integration tests on real `dong_test` (service + route level):
fan-out correctness (actor excluded, guest skipped, inactive skipped,
preference-off skipped, email outbox only for EXPENSE_CREATED +
email-enabled), transactionality (failed expense create → zero
notifications), read-marking isolation, preferences round-trip, report
correctness across a Jalali month boundary (1403-12-30 vs 1404-01-01
Gregorian equivalents computed with jalaali-js in the test), empty month,
CSV BOM bytes + content. Finance module untouched (coverage gate intact).
