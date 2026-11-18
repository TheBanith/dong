# Group Delete UI — Report (2026-11-18)

**Request:** Hadi created a group and found no way to remove it. Diagnosis
confirmed before building: the backend already supported deletion —
`DELETE /api/v1/groups/{id}` → `deleteGroup()` in
`src/modules/groups/service.ts` (soft delete via `deleted_at`, Owner
only) — but no UI component called it. This change only adds the UI;
service semantics are untouched.

## UI placement

- **Where:** bottom of the group page's «اعضا» (members) tab, a
  danger-styled section headed «مدیریت گروه» (`groups.manage`): a
  `Card` with a `danger-border`, the hint «حذف گروه آن را برای همهٔ اعضا
  از دسترس خارج می‌کند» and a «حذف گروه» button (`dangerOutline`).
  New component: `src/components/groups/DeleteGroupSection.tsx`.
- **Visibility:** rendered only when `myMember.role === "OWNER"` —
  admins and plain members never see the section (mirrors the API's
  Owner-only rule).
- **Confirmation:** the shared `Dialog` primitive, title «حذف گروه».
  Body names the group: «با حذف گروه «{group}»، این گروه برای همهٔ اعضا
  حذف می‌شود و دیگر هیچ‌یک از اعضا نمی‌توانند آن را باز کنند.» Confirm
  is the filled danger button («حذف گروه»), cancel is the outline
  «لغو». While the request is in flight both buttons are disabled and
  the dialog cannot be dismissed (ESC / backdrop / close all route
  through the guarded `onClose`). On API error the server's localized
  message is shown inside the dialog and the user can retry or cancel.
- **On success:** `router.push("/app")` + `router.refresh()` — the user
  lands on the groups list with the deleted group gone.
- **Design system:** strings via `src/i18n/fa.json` (new keys
  `groups.manage`, `groups.deleteHint`, `groups.deleteConfirmBody`;
  `groups.delete` / `common.cancel` / `common.loading` reused). One
  primitive extension: `Button` gained a filled `danger` variant
  (`bg-danger text-on-danger`, the token system's own pair in both
  themes) — it did not exist; the confirm button is its first user.
  No hard-coded palette classes, no `dark:` variants.

## Backend behaviour findings (verified in code + tests, unchanged)

- **(a) List exclusion:** `listGroups()` filters `g.deleted_at IS NULL`
  — a soft-deleted group leaves every member's list.
- **(b) Direct access:** `resolveMembership()` (used by every
  group-scoped operation) re-checks `deleted_at IS NULL` and throws
  404 `GROUP_NOT_FOUND`; `loadGroup()` filters the same way. A deleted
  group is indistinguishable from a nonexistent one.
- **(c) Owner-only at the API:** `deleteGroup()` resolves membership
  first (non-member → 404 `GROUP_NOT_FOUND`; inactive → 403
  `MEMBER_INACTIVE`), then `requireRole(member, "OWNER")` — an ADMIN
  or MEMBER gets 403 `FORBIDDEN_ROLE`. Matches the existing resolution
  contract.
- **(d) Guards:** there are **none** — `deleteGroup()` does not check
  balances, member count, or anything else; the owner can delete at
  any time and the dialog needs no guard-specific handling beyond
  surfacing server errors (wired anyway). The delete writes a
  `GROUP_DELETED` audit event; the row is retained (soft delete).

## Tests

- **Vitest: 332 passed / 1 skipped** (baseline held). Existing Phase 2
  service tests already covered admin-delete → `FORBIDDEN_ROLE`,
  owner-delete → `getGroup` 404 and owner-list exclusion. Filled the
  real gap in `tests/integration/groups.members.test.ts` ("only the
  OWNER can change roles, transfer ownership or delete the group"):
  after the owner's delete, the test now also asserts the group is
  gone from the **admin's and the member's** lists and that direct
  `getGroup` by either resolves `GROUP_NOT_FOUND`.
- **Playwright: 11 passed / 1 skipped** (baseline 10/1, +1). New
  **scenario 12** in `tests/e2e/dong.spec.ts`: user B (plain MEMBER of
  the shared group) opens its «اعضا» tab and sees neither «مدیریت
  گروه» nor a «حذف گروه» button; the owner then creates a throwaway
  group, deletes it through the new UI (tab → section → confirmation
  dialog naming the group → confirm), lands on `/app`, and the group
  is absent from the list while the shared group remains. Scenario map
  comment updated.
- Typecheck and lint clean; production build green (via `test:e2e`).

## Environment note

Local Postgres had been wiped again (empty data dir); restored from
the self-contained binaries: fresh cluster under `/tmp/pgdata`
(binaries copied to `/tmp/pg16`, run as the `postgres` user),
setup-db.sql roles/databases applied, migrations run on `dong_dev`
and `dong_test`.

## Left open

Nothing. Not deployed — deployment is the parent step, per the
established pattern.
