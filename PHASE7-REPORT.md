# Phase 7 Report — Feature 008: Notifications & Reports (master Phase 9)

_Built 2026-11-17 (Tehran). The final buildable feature: in-app +
email notifications (NTF-1..3) and Jalali monthly reports + CSV export
(RPT-1..2). Feature 007 (receipt scan) remains deferred per
DEC-2026-11-16-A. Plan: `specs/008-notifications-reports/plan.md`;
tasks: `specs/008-notifications-reports/tasks.md`._

## Per-task status (brief numbering)

| Task | Status | Notes |
|---|---|---|
| T9.1 Migration + RLS | ✅ Done | `db/migrations/0006_phase9_notifications.sql`: `notifications` (payload jsonb, `(user_id, is_read, created_at DESC)` + listing indexes) and `notification_preferences` (master switches + jsonb per-type toggles). RLS self-scoped; fan-out INSERT policy guarded by two SECURITY DEFINER helpers; Drizzle mirror in `src/db/schema/notifications.ts` |
| T9.2 Notification service | ✅ Done | `src/modules/notifications/`: `createNotificationsForEvent(client, …)` resolves recipients via `app_notification_recipients()`, skips the actor, merges preferences in TS, inserts rows + enqueues emails through the Phase 1 `enqueueEmail` path; Persian summaries rendered at read time from i18n templates |
| T9.3 Hooks | ✅ Done | Expenses create/update/delete, settlements create/void, invitation **claim** — all inside the domain transaction, right after the audit write; idempotent replays return before the hooks, so replays never double-notify |
| T9.4 Endpoints | ✅ Done | `GET /api/v1/notifications` (cursor on (created_at, id) DESC, `unread_count`), `POST /api/v1/notifications/read` (`{ids}` 1–500 or `{all:true}` → `{updated}`), `GET/PUT /api/v1/notification-preferences` (effective prefs incl. defaults; partial merge) |
| T9.5 Monthly report | ✅ Done | `GET /api/v1/groups/{id}/reports/monthly?year=&month=` — Jalali month → Gregorian range via **jalaali-js**, bucketing by `expense_date`; per-category totals (amount+count), per-member paid/share for ALL members, grand total + count; non-deleted only; invalid year/month → 400 VALIDATION_FAILED; non-member → 404 |
| T9.6 CSV export | ✅ Done | `GET …/reports/export.csv` — per-expense rows (Jalali date, description, category, payer names, amount, creator), UTF-8 **BOM**, Persian headers from i18n, CRLF, `text/csv; charset=utf-8`, `attachment; filename="dong-report-YYYY-MM.csv"`, plain integer amounts |
| T9.7 UI | ✅ Done | `/app/notifications` (list, per-item + mark-all-read, preferences form with master switches + per-type in-app/email toggles), unread badge + link on `/app`, `/app/groups/[id]/reports` (Jalali year/month selectors, totals + category/member tables in formatted Toman, CSV link), reports link on the group page; all strings in `src/i18n/fa.json` |

## Tests

- **Full suite: 283 passed, 1 skipped** (Testcontainers — no Docker on
  this VM, same as every phase), up from 261. **Finance coverage
  untouched at 100%** (coverage thresholds still enforced and green).
- New tests (22): `tests/integration/notifications.service.test.ts`
  (12 — fan-out matrix: actor excluded, guest skipped, inactive
  skipped, in-app-off skips row but not email, email-master-off skips
  email only, email defaults per type, payload/summary shape,
  rolled-back create notifies nobody, update/delete + settlement
  create/void + claim events, read-marking isolation incl. cross-user,
  preferences round-trip, unread count, direct RLS checks as
  `dong_app`), `tests/integration/reports.service.test.ts` (4 — Jalali
  boundary bucketing with dates computed by jalaali-js in the test:
  1403-12-30 vs 1404-01-01, deleted excluded, empty month zeros,
  404/400, CSV BOM bytes + content), `tests/integration/notifications.routes.test.ts`
  (6 — 401, list→read→0 over HTTP, Zod 400s, preferences round trip,
  monthly 400/404, CSV headers + BOM over HTTP).
- `npm run typecheck`, `npm run lint`, `npm run build` all green.

## Production-build walkthrough (standalone server, dong_dev)

Two users registered via curl; B claimed A's guest invite; A created a
90,000-Toman expense dated today (2026-11-16 = 1405-08-25):

- B's `GET /api/v1/notifications` → the EXPENSE_CREATED row with
  summary ««شام دونگی» — ۹۰٬۰۰۰ تومان» and `unread_count: 1`;
  `POST /notifications/read {all:true}` → `{"updated":1}`; re-GET →
  `unread_count: 0`. ✅
- A notification email («اعلان دنگ: هزینهٔ جدید») for B sat in
  `email_outbox` (Fake adapter, no Mailjet keys). ✅
- `GET …/reports/monthly?year=1405&month=8` → range
  2026-10-23…2026-11-21, total 90,000, count 1; A paid 90,000 /
  share 45,000, B paid 0 / share 45,000. ✅
- CSV download: `content-type: text/csv; charset=utf-8`,
  `content-disposition: attachment; filename="dong-report-1405-08.csv"`,
  first bytes `ef bb bf`, row `1405/08/25,شام دونگی,بدون دسته,الف,90000,الف`. ✅
- UI: `/app/notifications`, `/app/groups/{id}/reports`, `/app` all 200
  with the Persian strings. ✅

## Deviations & judgment calls (all documented in the feature plan)

1. **Email defaults differ from master-spec NTF-2 — brief-directed.**
   NTF-2's example defaults settlement emails on; the feature brief
   fixes the default matrix as *email ON only for EXPENSE_CREATED*.
   Implemented per the brief; settlement/member emails are one toggle
   away in the preferences UI. In-app defaults: all types ON.
2. **MEMBER_INVITED fires on the claim/accept path**, not at invite
   creation (brief-sanctioned): at invite time the invitee gets the
   invite email and usually has no account yet; the in-app event
   notifies the group's other members that the invited member joined.
   Actor = the accepting user (excluded as usual).
3. **Reports bucket by `expense_date`, not `created_at`** (brief's
   instruction): an expense belongs to the Jalali month of the day it
   was incurred. The CSV date column is that same date in Jalali
   `YYYY/MM/DD` with Latin digits (machine-friendly; the UI renders
   Persian digits).
4. **RLS on the two new tables is ENABLEd but not FORCEd** — the same
   treatment as `audit_events`/`email_outbox`: the privileged claim
   path (owner pool) writes MEMBER_INVITED rows for other users, which
   a FORCEd policy on the table owner would need extra handling for.
   The app role is fully policy-bound (verified by a direct RLS test).
5. **Preferences storage**: plan §۷ names no columns, so master
   switches are real columns and per-type toggles are jsonb maps
   (object-only CHECK); effective value = master AND (toggle ??
   default), merged in TypeScript where the defaults live.
6. Notification summaries are **not stored** — payload carries ids +
   description/amount/names and the summary is rendered from i18n at
   read time, so wording fixes never need a data migration.

## Remaining after this phase

- Feature 007 (receipt scan) — deferred until the owner picks an AI
  provider (DEC-2026-11-16-A).
- T1.9 Mailjet deliverability — still pending the owner's Mailjet
  account verification.
- Phase 10 release work — needs the owner's production server/domain.
