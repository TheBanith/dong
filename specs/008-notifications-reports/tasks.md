# Feature 008 — Notifications & Reports: Tasks

Master mapping: `docs/tasks.md` فاز ۹ — T9.1 migration, T9.2 in-app +
email generation, T9.3 bell/preferences UI, T9.4 monthly report + CSV,
T9.5 report UI. (This feature's brief expands the same scope into
T9.1–T9.7 below; numbering here is feature-local.)

## Setup

- [x] **T9.0** Add `jalaali-js` dependency (Jalali ⇄ Gregorian conversion
  for reports); spec-kit `plan.md`/`tasks.md` written.

## Foundational

- [x] **T9.1** Migration `0006_phase9_notifications.sql`: `notifications`
  (+ index), `notification_preferences` (master switches + jsonb toggle
  maps), self-scoped RLS, INSERT policy for group fan-out, SECURITY
  DEFINER helpers `app_notification_recipients` /
  `app_is_active_member_user`, grants for `dong_app`; Drizzle schema
  mirror in `src/db/schema/notifications.ts`.

## Notifications

- [x] **T9.2** `src/modules/notifications`: types + preference model
  (defaults: in-app all ON; email ON only for EXPENSE_CREATED),
  `createNotificationsForEvent` fan-out (actor excluded, guests/inactive
  skipped by construction, preferences honored, email via
  `enqueueEmail` + Persian template in `adapters/email/templates.ts`).
- [x] **T9.3** Hooks in the same transactions as the domain writes:
  expenses create/update/delete, settlements create/void, member
  invitation claim (`acceptInvitation` → MEMBER_INVITED).
- [x] **T9.4** Endpoints: `GET /api/v1/notifications` (cursor pagination,
  `unread_count`), `POST /api/v1/notifications/read` (`{ids}` |
  `{all: true}`), `GET|PUT /api/v1/notification-preferences`.

## Reports

- [x] **T9.5** Monthly report service + endpoint: Jalali (year, month) →
  Gregorian range on `expense_date` via jalaali-js; per-category totals,
  per-member paid/share, grand total, count; `400 VALIDATION_FAILED`
  for invalid year/month.
- [x] **T9.6** CSV export endpoint: per-expense rows, UTF-8 BOM, Persian
  headers, `text/csv` + attachment disposition (ASCII-safe filename).

## UI

- [x] **T9.7** `/app/notifications` (list, mark-all-read, preferences
  toggles), unread badge on `/app`, `/app/groups/[id]/reports` page
  (Jalali selectors, category/member tables, CSV link) + link from the
  group page. All strings in `src/i18n/fa.json`.

## Verification

- [x] **T9.8** Integration tests (fan-out matrix, transactionality,
  read isolation, preferences round-trip, Jalali boundary report,
  empty month, CSV BOM/content); full suite + build + lint +
  typecheck green; production-build curl walkthrough;
  `PHASE7-REPORT.md`; commit.
