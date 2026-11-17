# Fixes 2026-11-17 — category restore, expense-form modal, mid-page «ثبت هزینه»

Three functional fixes requested by Hadi after reviewing the live
Direction A redesign (R1–R4). All work follows the redesign rules: R1
token system + `src/components/ui/` primitives only (no hard-coded
palette classes, no `dark:` variants), strings via `src/i18n/fa.json`,
Persian-first RTL, finance module untouched.

## Fix 1 — Archived categories can be restored («بازگردانی»)

**An API change was needed** — the categories API had archive only.

- **Service** (`src/modules/groups/categories.ts`): new
  `unarchiveCategory()`, a mirror of `archiveCategory()` — same Admin+
  role gate (`requireRole(...ADMIN_ROLES)`), same composite group
  scoping (category must belong to this group, else 404
  `CATEGORY_NOT_FOUND`), same error shape, same idempotency (restoring
  an already-active category returns it unchanged). It sets
  `archived_at = NULL`. Like archive, it writes **no audit event**
  (archive never wrote one; checked before adding).
- **Route** (new): `POST /api/v1/groups/{id}/categories/{cid}/unarchive`,
  cloned from the archive route (session, `assertUuid`, 200 `{category}`).
- **UI**: new `RestoreCategoryButton` in
  `src/components/groups/CategoryForms.tsx` (secondary `outline` Button,
  `sm`, same busy/refresh behaviour as the archive button), rendered on
  archived rows for Admin+ in the categories tab. Archived rows are now
  visually muted (`text-muted` on the name/icon row). New i18n key
  `categories.restore` = «بازگردانی».
- **Tests**: +1 integration test in
  `tests/integration/groups.members.test.ts` ("unarchive restores an
  archived category") covering the full archive→restore round trip,
  the MEMBER 403 `FORBIDDEN_ROLE` gate, cross-group 404 isolation, and
  idempotent re-restore.

## Fix 2 — Expense form as a pop-up (modal)

- **New primitive** `src/components/ui/Dialog.tsx` (exported from
  `ui/index.ts`): token-styled panel in a portal over a dimmed backdrop
  (new `--overlay` token in `globals.css`, both themes, mapped through
  `@theme inline` as `bg-overlay`). ESC closes, backdrop click closes,
  header close button («بستن», new `common.close` key + new `IconClose`
  glyph in the R4 icon set). While open: body scroll is locked, focus
  moves into the panel (first control), Tab cycles inside, and focus
  returns to the opener on close. Panel caps at `90dvh` with internal
  vertical scroll, so the long form incl. ITEMIZED mode fits a phone.
- **Host** `src/components/expenses/AddExpenseDialog.tsx`: renders the
  trigger button (Fix 3) plus the Dialog containing the **same**
  `ExpenseForm` component — no duplicate implementation. The form
  mounts only while the dialog is open, so each open starts clean.
- **ExpenseForm** gained an optional `onSuccess` prop: when present it
  replaces the default `router.push(group page)` success behaviour.
  The modal host's handler closes the dialog and calls
  `router.refresh()`, landing the user back on the group page with the
  new expense already in the refreshed list. The standalone
  `/app/groups/[id]/expenses/new` page is untouched and keeps its
  full-page form + navigation behaviour; the edit flow
  (`ExpenseEditSection`) is likewise unchanged.
- Side adjustment: the form's live-preview card offset changed from
  `sticky bottom-20` to `bottom-4` — the 5rem offset existed only to
  clear the R2 sticky bottom bar removed in Fix 3.

## Fix 3 — «ثبت هزینه» button placement

- **Removed**: the R2 sticky bottom action bar in `GroupTabs.tsx`,
  including its spacer div, the `#add-expense` scroll/focus handler,
  and the now-unused `buttonClassName`/`IconPlus` imports.
- **Added**: ONE prominent primary «ثبت هزینه» button (`size="lg"`,
  plus icon, full-width on mobile / natural width from `sm:` up)
  rendered by `AddExpenseDialog` in the group page directly under
  `PersonalBalanceCard` and above `GroupTabs` — always visible,
  whatever tab is active. Clicking opens the Fix-2 modal.
- The هزینه‌ها tab now contains only the expense list; the embedded
  form Card (`#add-expense`) is deleted. Its EmptyState CTA
  («ثبت اولین هزینه», new `AddExpenseCta` in `AddExpenseDialog.tsx`)
  opens the same modal by dispatching a `dong:open-add-expense` window
  event that the host listens for — no anchor scrolling remains
  anywhere (`grep add-expense` is clean in `src/`).

## Verification

- `npm run build` ✅ · `npm run typecheck` ✅ · `npm run lint` ✅
- **Vitest: 309 passed / 1 skipped** (baseline 308/1 + the new
  unarchive integration test; the 1 skip is the usual Testcontainers
  opt-in).
- **Playwright: 9 passed / 1 skipped** (baseline preserved; scenario 8
  is the permanent receipt-scan skip).

### E2E changes (tests/e2e/dong.spec.ts — meaning & assertions preserved)

1. **Scenario 3**: the sticky-bar link click
   (`getByRole("link", { name: "ثبت هزینه" })`) became a click on the
   mid-page button (`getByRole("button", { name: "ثبت هزینه", exact: true })`);
   all form fills/submit are now scoped to `getByRole("dialog")`; a new
   assertion checks the dialog hides on success. Balances assertions
   unchanged.
2. **Scenarios 6+7**: same opener/dialog treatment for the expense
   created from the اعضا tab. The post-submit URL assertion was
   relaxed from "bare group URL" to "same group URL with optional
   `?tab=members`": the old assertion encoded the embedded form's
   `router.push` (which dropped the tab query); the modal flow does
   not navigate, so the current tab's query correctly survives. The
   dialog-hidden assertion plus the unchanged balance/suggestion/
   settlement assertions carry the scenario's meaning.
3. Scenarios 4, 5, 9, 10 and the mobile spec needed **no** changes
   (4 and 10 use the untouched `/expenses/new` page).

## Left open

- Nothing from the three fixes. Note the categories tab is unchanged
  for non-admin members (restore, like archive, is Admin+ only), and
  the dialog's focus trap is a Tab-cycle implementation (no focus
  restoration edge cases beyond returning focus to the opener).

## Deployment addendum (2026-11-17)

Commit `e428431` deployed to production (https://dong.cestmoi.ir) via
rsync over the Tailscale SSH route (`.env`, `node_modules`, `backups`
excluded; server `.env` untouched) and `scripts/deploy.sh`, which ended
with `== deploy OK ==`: all migrations applied (no new migrations in
this release), app + worker containers recreated, server-side smoke
tests passed (HTTP → 308 redirect; HTTPS `/api/health` ok).
Independent verification from outside: homepage → HTTP 200;
`/api/health` → `{"status":"ok","db":"up"}`. This release adds the new
category-unarchive API route; no env changes were involved.
