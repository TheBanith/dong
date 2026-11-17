# Redesign R3 — Expense form & dates (Direction A, phase 3)

Status: **implemented, verified, committed.** Builds on R1 (tokens + `ui/`
primitives) and R2 (group-page tabs). No API changes; no changes in
`src/modules/finance`; all styling via R1 tokens + `ui/` primitives; all
strings via `src/i18n/fa.json`.

## 1. Jalali dates

**`src/lib/jalali.ts`** (new) — the one shared Jalali helper, built on
`jalaali-js`:

- `gregorianToJalali(iso)` / `jalaliToGregorian(jy, jm, jd)` — strict
  `YYYY-MM-DD` parsing (impossible dates rejected).
- `formatJalaliDate(iso)` — Jalali `YYYY/MM/DD` with Persian digits and
  zero padding (e.g. `2026-11-17` → `۱۴۰۵/۰۸/۲۶`); malformed input passes
  through unchanged so a bad value stays visible rather than blank.
- `jalaliWeekdayIndex(jy, jm, jd)` — 0 = شنبه … 6 = جمعه (computed via UTC
  to avoid local-timezone drift); re-exports `isValidJalaaliDate` /
  `jalaaliMonthLength`.

**`src/components/dates/JalaliDatePicker.tsx`** (new) — popover calendar:

- Month grid with Persian month names (`reports.months.*`) and weekday
  names (new `dates.weekdays.*`); شنبه-first columns; prev/next month
  navigation (year rolls over); today highlighted (accent ring) and the
  selected day filled; a «امروز» shortcut; closes on outside click /
  Escape; days after `maxDate` are disabled and not offered.
- The trigger is a token-styled button showing the selected date via
  `formatJalaliDate`. **value/onChange speak Gregorian ISO** — API
  payloads are unchanged; only what the user sees and picks is Jalali.

Used in:

- **ExpenseForm** (create + edit): `maxDate` = Tehran today + 1 (the C3
  rule, computed with the existing `todayInTehran`/`addDays` helpers from
  `modules/expenses/validation`).
- **SettlementPanel**: `maxDate` = today.

Display unified on `formatJalaliDate`: expense list rows (group page),
expense detail page (expense_date), settlement history rows. The old
hand-typed `تاریخ (میلادی)` text inputs are gone; the i18n labels dropped
the "(میلادی)" suffix. (Reports/notifications already rendered Jalali via
their own code; they were left untouched — see deferrals.)

## 2. Live split preview (expense form)

The manual «پیش‌نمایش تقسیم» button is **removed**. A summary card
(`sticky bottom-20`, so it travels within the form's scroll area and
clears the R2 tab bar) now shows:

- **Server preview** from the existing preview endpoint only — debounced
  ~400 ms after the last edit, simple and itemized modes. No finance math
  was reimplemented client-side.
- **Stale handling:** every response is tagged with a fingerprint of the
  exact form state it was computed for, plus a sequence guard against
  out-of-order responses. A result whose fingerprint no longer matches is
  rendered dimmed (`opacity-60`) with an «در حال به‌روزرسانی…» note —
  never presented as current. Incomplete form state shows
  «برای مشاهدهٔ پیش‌نمایش، اطلاعات هزینه را کامل کنید.»; a failed preview
  shows the server's localized error in the card.
- **Client-side sum checks** (arithmetic on the user's own inputs only):
  payers sum vs total (✓ or the exact over/under difference), PERCENT
  weights vs 100, EXACT shares vs total, and for itemized forms the
  payers sum vs the computed total once known. Check lines live in the
  card and also next to their field groups.
- ITEMIZED edits seed the card from the saved splits/total so it is never
  empty on open; ITEMIZED create fetches a preview on submit only to fill
  the legacy omitted-payers remainder (same as before).

## 3. Field-level errors

- New `src/lib/field-errors.ts`: `fieldErrorMessage(code)` localizes the
  API's field-error codes via a new `fieldErrors.*` i18n section (~24
  codes: required/invalid/too-long, amounts, percents, duplicates,
  future-date rules, …) with a generic fallback; `focusFirstFieldError`
  scrolls to and focuses the first `[data-field-id]` element.
- `Field` gained an optional `fieldId` prop (`data-field-id`); both forms
  map the API error response's `fields` (dot-paths like `payers.0.amount`
  collapse onto their row/group field) onto the matching `Field`, and run
  equivalent client-side validation on submit so required/format errors
  land on their fields too. Non-field errors keep the top-level error
  line. Errors are tagged with the form-state fingerprint and stop
  applying as soon as the user edits — no clearing effects.
- Applied to **ExpenseForm** (description, total, date, method, payers,
  per-participant percent/exact, per-item line totals, per-adjustment
  values) and **SettlementPanel** (payer, receiver, amount, date).

## 4. MoneyInput

**`src/components/ui/MoneyInput.tsx`** (new, on the `ui/` Input
primitive): displays grouped Persian digits while typing
(`574040` → `۵۷۴٬۰۴۰`) via the new `formatMoneyInputValue` helper in
`lib/digits` (pure digit strings are grouped; anything else is shown
verbatim so a typo stays visible and reaches validation). The state and
payloads keep the raw digit string; parsing still accepts
Persian/Arabic-Indic/Latin digits via `normalizeDigits`. Used for: total,
payer amounts, EXACT shares, item line totals, FIXED adjustment values,
settlement amount. Percent/weight/quantity stay plain inputs (not money).

## 5. Expense detail view/edit separation

New **`src/components/expenses/ExpenseEditSection.tsx`**: the detail page
is view-first (fields, payers, splits, breakdown, versions). Creators and
Admin+ see a «ویرایش هزینه» button that reveals the edit form in place;
«لغو» closes it without changes (the form unmounts, discarding edits).
Delete stays next to the edit action in both states, permissions and
behaviour unchanged. One subtlety: a successful save soft-navigates back
to the same page, and the section stays mounted — it now closes back to
view mode when `currentVersion` changes.

## E2E changes (tests/e2e/dong.spec.ts) — meaning and assertions preserved

1. **Scenario 4** (§۴٫۳ itemized): removed the click on the (now deleted)
   «پیش‌نمایش تقسیم» button; the golden total `۵۷۴٬۰۴۰` is now expected
   from the automatic live preview.
2. **Scenario 5** (edit/version/delete): added a click on the new
   «ویرایش هزینه» toggle before using the edit form (view-first detail
   page); the rest of the flow is unchanged.
3. **Scenario 10** (amount cap): the cap error locator is now `.first()` —
   the same localized message can surface in the live-preview card as
   well as the submit error line; the assertions (visible, does not
   contain "100") are unchanged.
4. No changes needed elsewhere: MoneyInput keeps the same labels and
   accepts `fill()` with Latin/Persian digits (scenarios 3, 6+7, 10);
   the formatted-total hint under the amount field is unchanged
   (scenario 3, 10); settlement flows work through the picker defaults
   (scenarios 6+7).

## Tests

- **Vitest: 308 passed / 1 skipped** (baseline 297/1; +11 new: 8 in
  `tests/unit/jalali.test.ts` — conversions, Nowruz, leap-Esfand
  round-trip, formatting, weekday index, month lengths; 3 for
  `formatMoneyInputValue` in `tests/unit/digits.test.ts`).
- **Playwright: 9 passed / 1 skipped** (baseline preserved; scenario 8
  receipt-scan remains skipped by design).
- `npm run build`, `npm run typecheck`, `npm run lint` all green
  (lint fully clean — the fingerprint/derived-state pattern replaced the
  state-clearing effects the hooks linter rejected).

## Deferred to R4

- Unify reports/notifications onto `lib/jalali` (they already render
  Jalali correctly with their own helpers; consolidation only).
- Designed empty states, icons/avatars, PWA icon, reports
  visualization — as scoped in the R1/R2 reports.
- The picker is a month grid only (no year-jump dropdown); fine for
  expense dates near today, revisit if back-dating far becomes common.

## Deployment addendum (2026-11-17)

Commit `fc023a4` deployed to production the same day: repo rsynced to
`/opt/dong` (`.env`, `node_modules`, `backups` excluded — the server
`.env` was never touched) and `scripts/deploy.sh` run on the VPS; it
ended with `== deploy OK ==` (no new migrations in this release,
UI-only; app + worker containers recreated; server-side smoke tests
passed: HTTP → 308 redirect, HTTPS `/api/health` ok).
Verified independently from outside: `https://dong.cestmoi.ir` returns
200 and `/api/health` → `{"status":"ok","db":"up"}`.
