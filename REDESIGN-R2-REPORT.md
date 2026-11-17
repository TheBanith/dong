# Redesign R2 — Group Page: Tabs, Personal Balance Card, Signed Balances

**Date:** 2026-11-17 · **Direction:** A «دنگِ صیقلی» (DEC-2026-11-17-B)
**Scope kept:** UI layer only — information architecture and presentation
of data the group page already loads. No API changes, no changes under
`src/modules/finance`, no migrations, no form/logic behaviour changes.
Styling uses only the R1 token system and `src/components/ui/` primitives
(no hard-coded palette classes, no `dark:` variants added).

---

## 1. Tabs instead of the mega-scroll

The group page (`src/app/app/groups/[id]/page.tsx`) stacked six sections
into one ~3,400px scroll (audit problem 2). It is now a header (back link,
name, currency/role, reports link — unchanged) plus five tabs, implemented
by a new client shell `src/components/groups/GroupTabs.tsx`:

| Tab                  | Contents                                                                     |
| -------------------- | ---------------------------------------------------------------------------- |
| «هزینه‌ها» (default) | expense list + the add-expense form (see §4)                                 |
| «بالانس‌ها»          | signed balances (§3) + settle-up suggestions (§3)                            |
| «تسویه‌ها»           | record-settlement form + settlement history                                  |
| «اعضا»               | member rows (badges, role/status actions, per-guest invite) + add-guest form |
| «دسته‌بندی‌ها»       | category rows (+ archive) + add-category form                                |

- The active tab is driven by the URL query: the server renders the tab
  named by `?tab=expenses|balances|settlements|members|categories`
  (no param = هزینه‌ها), tab clicks mirror the choice back into the URL
  via the History API, and a `popstate` listener keeps the browser
  back/forward buttons in sync — deep links land on the right tab.
- Only the active panel is mounted. Trade-off, deliberately accepted:
  a half-filled form resets if its tab is left and re-entered (each form
  is filled and submitted within its own tab in every real flow).
- All sections keep their exact forms, actions and permission gates
  (admin-only forms/buttons still render only for Owner/Admin, exactly
  as before) — they just live under their tab.
- Tab bar uses the R1 `Button` primitive with `role="tab"` /
  `aria-selected` (primary variant = active tab), horizontally
  scrollable on narrow screens.

## 2. Personal balance summary card (borrowed from Direction B)

`src/components/groups/PersonalBalanceCard.tsx`, always visible above
the tabs, fed by the already-loaded balances (never stored — P1):

- positive → «شما +۴۰٬۰۰۰ تومان طلبکارید» on `success-soft`, amount in
  `text-success`;
- negative → «شما −… تومان بدهکارید» on `danger-soft` / `text-danger`;
- zero → «شما تسویه‌اید ✓» on the plain surface;
- no balance entry for the current member → renders nothing.

New i18n keys (all copy still lives in `src/i18n/fa.json`):
`balances.yourBalance` («بالانس شما»), `balances.you`, `balances.youCreditor`,
`balances.youDebtor`, `balances.youSettled`. The audit's "you are owed X"
framing (problem 5) is now the first thing on the page.

## 3. Balances & suggestions presentation

Balance rows (audit problem 5 — they were unsigned, unaligned, identical
grey boxes):

- **Signed** amounts: `+` / `−` with Persian digits via `formatToman` on
  the absolute value, the sign+number wrapped in a `dir="ltr"` span so
  the sign never lands on the wrong side (the bidi artifact the audit
  flagged in the itemized breakdown);
- **Color-coded**: `text-success` / `text-danger` / `text-muted`, with the
  state `Badge` to match (`success` / `danger` / `neutral` variants) —
  طلبکار / بدهکار / تسویه still spelled out on every row;
- Amounts sit in a consistent end-aligned column (semibold), so a list
  of figures scans vertically.

Settle-up suggestions moved from the settlements section into the
«بالانس‌ها» tab, next to the balances they settle (new component
`src/components/settlements/SettlementSuggestions.tsx`). Rows are clean
actionable cards — «علی به هادی» + semibold «۳۰٬۰۰۰ تومان» + the existing
«ثبت به‌عنوان تسویه» button. The button now works across tabs through a
small context (`src/components/groups/group-tabs-context.tsx`): it stores
a one-shot prefill and switches to «تسویه‌ها», where `SettlementPanel`
applies it on mount (render-adjustment pattern; a fresh object per
request so re-clicking the same suggestion re-applies). Suggestions
remain display-only (BAL-4) — no logic changed.

## 4. Sticky «ثبت هزینه» action + embedded form

- The add-expense form now also lives in the «هزینه‌ها» tab (a `Card`
  with `id="add-expense"` under the expense list), reusing the same
  `ExpenseForm` component — the standalone `/expenses/new` page is
  unchanged and keeps working; there is still exactly one form
  implementation.
- A sticky bottom bar (fixed, token surface, content-width on desktop,
  with a spacer so it never covers panel content) carries one primary
  «ثبت هزینه» link styled via `buttonClassName`. Clicking it switches to
  the «هزینه‌ها» tab, then — after the panel paints (double rAF) —
  scrolls to `#add-expense` and focuses its first field.
- The scroll is **instant, not smooth**: the first E2E run caught the
  smooth-scroll animation racing real clicks (the submit button stayed
  "not stable" for hundreds of ms and a fast click could miss the form
  entirely). Instant jump = the form is immediately usable. This was the
  only functional bug found in R2 and it is fixed in `GroupTabs`.
- Expense rows keep their content, restyled on the primitives: category
  shown as an accent `Badge` chip (from the already-loaded categories),
  amount semibold above the date, token hover.

## 5. SettlementPanel changes

The suggestions block moved out (see §3); the component is now the
record-settlement form (unchanged fields, BAL-3 over-debt warning,
idempotency) + history with void controls (unchanged), plus the context
prefill consumption described above. The `suggestions` prop is gone.

## 6. E2E adjustments (`tests/e2e/dong.spec.ts`)

All changes are tab clicks to reach a moved section, with assertions
unchanged — except scenario 3's entry point, noted explicitly:

- **Scenario 2**: click «اعضا» tab after group creation (page A) and
  after user B opens the group — members/invite UI moved there.
- **Scenario 3**: the «ثبت هزینه» link no longer navigates to
  `/expenses/new`; it is the sticky action that scrolls to the embedded
  form. The `/expenses/new` URL assertion was replaced with
  `expect(getByLabel("توضیح")).toBeVisible()` (same meaning: the
  add-expense form is reached). Balances assertions now first click the
  «بالانس‌ها» tab.
- **Scenarios 6+7**: click «اعضا» before adding the guest; suggestion
  assertions after clicking «بالانس‌ها»; the settlement form after
  clicking «تسویه‌ها»; the prefill step now goes back to «بالانس‌ها»
  and clicks «ثبت به‌عنوان تسویه» there (which auto-switches and
  prefills); the final debtor-balance assertion after clicking
  «بالانس‌ها» again.
- Scenarios 1, 4, 5, 9, 10 and the mobile spec needed **no** changes
  (they use `/expenses/new`, the expense detail page, reports and /app,
  all untouched).

## 7. Verification

| Gate                                | Result                                                         |
| ----------------------------------- | -------------------------------------------------------------- |
| `npm run build`                     | ✅                                                             |
| `npm run typecheck`                 | ✅                                                             |
| `npm run lint`                      | ✅                                                             |
| `npm run test` (vitest)             | ✅ **297 passed / 1 skipped** (= baseline)                     |
| Playwright E2E (`npm run test:e2e`) | ✅ **9 passed / 1 skipped** (= baseline; skip is receipt-scan) |
| Prettier                            | applied to every touched file                                  |

Environment: local Postgres (self-contained 16.4 binaries in /tmp from
R1) was already running; no restore was needed this phase.

## 8. Before / after (the group page)

- **Before:** one 3,392px scroll — expenses → mute balances → suggestions
  - settlement form → history → members with admin controls → categories;
    no summary of _your_ position anywhere; daily tasks competing with
    rare admin tasks.
- **After:** header + your balance card («شما … طلبکارید/بدهکارید/
  تسویه‌اید») + five tabs, each one screen's job; balances signed and
  colour-coded with the settle-up plan beside them; a «ثبت هزینه»
  action always one tap away at the bottom, landing focused in the form.

## 9. Deferred (unchanged from the R1 plan)

- **R3 — expense form:** always-visible live split preview, Jalali date
  input (expense rows and history still print Gregorian dates, as
  before), field-level errors from the API, formatted money inputs,
  expense detail view/edit separation.
- **R4 — polish:** avatars/initials, category icons, designed empty
  states, PWA icons, reports visualization, remaining digit sweep.

## Deployment addendum — R2 live (2026-11-17)

Commit `aaf9bfc` deployed to production the same day: repo rsynced to
`/opt/dong` (`.env`, `node_modules`, `backups` excluded — the server
`.env` was never touched) and `scripts/deploy.sh` run on the VPS; it
ended with `== deploy OK ==` (all migrations applied — no new migrations
in this release, UI-only; app + worker containers recreated; server-side
smoke tests passed: HTTP → 308 redirect, HTTPS `/api/health` ok).
Verified independently from outside: `https://dong.cestmoi.ir` returns
200 and `/api/health` → `{"status":"ok","db":"up"}`.
