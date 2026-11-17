# Redesign R1 — Design Foundation (Direction A «دنگِ صیقلی»)

**Date:** 2026-11-17 · **Decision:** DEC-2026-11-17-B in `docs/DECISIONS.md`
(direction A chosen by Hadi, with B's personal balance summary card → R2 and
always-visible live split preview → R3).

**Scope kept:** UI layer only. No API changes, no changes under
`src/modules/finance`, no migrations, no form/logic behaviour changes.
Markup structure, text content and semantics were preserved so E2E
selectors (labels, roles, text) keep working — one assertion updated for a
deliberate display fix, see “Digit consistency” below.

---

## 1. Design tokens (`src/app/globals.css`)

Semantic CSS variables defined once per theme, consumed through Tailwind
`@theme inline` mapping — components now use token classes (`bg-surface`,
`text-muted`, `border-border`, …) and **no hard-coded palette classes or
`dark:` variants remain anywhere in `src/app` / `src/components`**
(verified by grep: 0 matches for zinc/teal/red/amber/dark: outside the
primitives).

| Token | Light | Dark | Used for |
|---|---|---|---|
| `background` | `#f4f6f5` | `#0b1210` | page background |
| `foreground` | `#17201d` | `#e9f0ed` | primary text |
| `surface` | `#ffffff` | `#131c1a` | cards, rows, panels |
| `surface-raised` | `#e9efec` | `#1c2824` | hover / neutral badge bg |
| `border` | `#d3dcd8` | `#2b3d37` | borders (no more glowing zinc-200 on black) |
| `muted` | `#46564f` | `#a9bfb5` | secondary text (amounts, dates, hints) |
| `faint` | `#5b6d65` | `#87a196` | captions, placeholders, timestamps |
| `input` | `#ffffff` | `#0d1512` | input/select background |
| `accent` | `#0f766e` | `#2dd4bf` | links, accent text/borders |
| `accent-strong` (+hover) | `#0f766e` (`#115e59`) | `#2dd4bf` (`#5eead4`) | primary buttons |
| `on-accent` | `#ffffff` | `#03211d` | text on accent-strong |
| `accent-soft` | `#f0fdfa` | `#0f2e29` | tinted cards (unread, preview, success msgs) |
| `success` / `success-soft` | `#15803d` / `#f0fdf4` | `#4ade80` / `#0d2818` | positive states |
| `danger` / `danger-soft` / `danger-border` / `on-danger` | `#b91c1c` / `#fef2f2` / `#fca5a5` / `#ffffff` | `#f87171` / `#331417` / `#7f2d35` / `#33090c` | errors, delete, unread-count badge |
| `warning` / `warning-soft` | `#b45309` / `#fffbeb` | `#fbbf24` / `#2e230a` | over-debt warning |

Plus `--shadow-card` (elevation) and radius tokens `--radius-control`
(0.5rem) / `--radius-card` (0.75rem). Dark is the first-class theme
(deep teal-slate per Direction A); light is derived from the same tokens.
Theming still follows `prefers-color-scheme`, but tokens flip instead of
components carrying `dark:` variants.

A single global `:focus-visible` rule (2px accent outline, offset 2px)
gives the whole app a visible keyboard focus style — pre-R1 there were
zero `focus:` styles.

## 2. Contrast — audited failures, before → after

Ratios computed from the palette values (same method as the audit).
All 46 text/background token pairs were machine-checked: **every pair
≥ 4.5:1 in both themes** (worst light pair 4.79:1, worst dark pair 6.06:1).

| Audited failure | Before (dark) | After (dark) |
|---|---|---|
| Amounts & dates (`text-zinc-600` on `#0a0a0a`) | **2.56:1** | `muted` on surface **8.94:1** (on bg 9.75:1) |
| Links (`text-teal-800`) | **2.61:1** | `accent` on surface **9.33:1** |
| Errors (`text-red-700`) | **3.06:1** | `danger` on surface **6.28:1** |
| Unread notification title (fg `#ededed` on `bg-teal-50`) | **1.12:1 — invisible** | fg on `accent-soft` **12.58:1**, and the card is now accent-tinted dark teal with an accent border, clearly distinct from read cards |
| Form inputs in dark | page-bg fill, zinc-300 border, browser-default placeholder | `bg-input` fill, token border, fg text, placeholder `faint` **6.68:1** |
| Over-debt warning (`text-amber-700`) | ~3.4:1 | `warning` on surface **10.41:1** |

Light mode also improved where tokens replaced ad-hoc colors (e.g. muted
7.15–7.77:1, accent 5.04–5.47:1, danger 6.47:1).

## 3. Shared primitives (`src/components/ui/`)

- **`Button`** — variants `primary | outline | outlineAccent |
  dangerOutline`, sizes `sm | md | lg`, disabled state; `buttonClassName()`
  exported for the few `<Link>`/`<a>` that must look like buttons
  (landing CTAs, «ثبت هزینه», CSV download, notifications link).
- **`Input` / `Select`** — token bg/border/text/placeholder, disabled
  state, `invalid` → danger border + `aria-invalid`.
- **`Card`** — surface bg + border + card shadow/radius.
- **`Badge`** — variants `neutral | accent | success | danger | warning`,
  sizes `xs | sm`.
- **`Field`** — `<label>` wrapper with caption span + optional field-error
  line (`role="alert"`, danger token); keeps the same implicit
  label↔control association as the hand-rolled markup it replaced.

## 4. Files migrated (all local `inputCls`/`btn`/`primaryBtn`/`badge`
constants deleted — the drift is gone)

- **Components:** all 6 auth forms + LogoutButtons; CreateGroupForm,
  CategoryForms, MemberForms, MemberActions, AcceptInviteForm;
  ExpenseForm (13 labels → `Field`, 13 inputs + 4 selects → primitives,
  pills/buttons → tokens/Button, preview box → accent-soft card,
  checkboxes → `accent-accent`); ExpenseActions (delete → `dangerOutline`);
  SettlementPanel (4 constants → primitives, 6 labels → `Field`);
  NotificationList; NotificationPreferencesForm.
- **Pages:** landing, privacy, login/register/complete/forgot/reset,
  accept-invite, /app home, group page, expense detail, new-expense,
  reports, notifications.
- Row/card surfaces everywhere now sit on `surface` with token borders;
  linked rows gained the token hover (`surface-raised`) the app home
  already had.

## 5. Typography

Vazirmatn **500 (Medium)** and **600 (SemiBold)** woff2 added to
`public/fonts/` (same self-hosted @font-face pattern, font family v33.197
as the existing files). `font-medium` (19 uses) and `font-semibold`
(24 uses) now render as real weights instead of browser-synthesized ones.

## 6. Landing page

The Phase-0 smoke-test figure (`formatToman(574040n)` — «۵۷۴٬۰۴۰ تومان»)
is **removed**. In its place: three short feature bullets from new i18n
keys `app.features.split / .balances / .settle` (exact splitting, transparent
balances, settle-up suggestions) with accent ✓ markers. ورود / ساخت حساب
buttons (now shared `buttonClassName`, lg size) and the privacy link are
unchanged in position and text.

## 7. Loading / error basics

- `src/app/loading.tsx` — token-styled «در حال بارگذاری…» instead of a
  blank wait on force-dynamic navigations.
- `src/app/error.tsx` — token-styled error message + «تلاش دوباره» retry
  button (new i18n key `common.retry`) instead of Next's default screen.

## 8. Digit consistency (one deliberate display fix)

`NotificationList` rendered the unread count in **Latin digits**
(«3 اعلان خوانده‌نشده») while the /app badge already used Persian digits —
audit problem §2/Notifications. It now uses `toFaDigits`, matching the
rest of the app. The E2E assertion that pinned the old Latin rendering
(`tests/e2e/dong.spec.ts`, scenario 9) was updated `0` → `۰`; the test's
meaning (count reaches zero after mark-all-read) is unchanged.

## 9. Verification

| Gate | Result |
|---|---|
| `npm run build` | ✅ |
| `npm run typecheck` | ✅ |
| `npm run lint` | ✅ |
| `npm run test` (vitest) | ✅ **297 passed / 1 skipped** (= baseline; skip is the Testcontainers one) |
| Playwright E2E (`npm run test:e2e`) | ✅ **9 passed / 1 skipped** (= baseline; skip is receipt-scan) |
| Prettier | applied to every touched file (repo-wide check still flags 27 pre-existing untouched files) |
| Built CSS | token utilities (`bg-surface`, `accent-accent`, `shadow-card`, …) and both new font files confirmed present |

Environment note: the local VM was reset mid-task and its system
PostgreSQL install was wiped; the DB was restored with self-contained
PostgreSQL 16.4 binaries + `scripts/setup-db.sql` roles + `db:migrate`,
which is how the suites above ran. No repo files were affected.

## 10. Deferred to later redesign phases

- **R2 — group page IA:** tabs (هزینه‌ها / بالانس و تسویه / اعضا /
  تنظیمات), categories + member admin moved out of the daily flow,
  **personal balance summary card** (borrowed from B), signed/color-coded
  balance amounts with aligned money columns, actionable suggestion
  cards, sticky «ثبت هزینه».
- **R3 — expense form:** **always-visible live split preview** (borrowed
  from B) replacing the manual preview button, Jalali date input,
  field-level errors wired from the API's field errors, formatted money
  inputs, member chips; expense detail view vs edit separation.
- **R4 — polish:** landing product story beyond the feature bullets,
  real PWA icons (192/512) + scaffold SVG cleanup, reports visualization
  (net column, category bars), remaining digit-policy sweep (report
  years, version numbers), back-arrow RTL mirroring, designed empty
  states, avatar initials.

## Deployment addendum — R1 live (2026-11-17)

Commit `ba79fe6` deployed to production the same day: repo rsynced to
`/opt/dong` (`.env`, `node_modules`, `backups` excluded — the server
`.env` was never touched) and `scripts/deploy.sh` run on the VPS; it
ended with `== deploy OK ==` (pre-deploy backup taken, no migrations in
this release — UI-only, app + worker containers recreated). Verified
independently from outside: `https://dong.cestmoi.ir` returns 200,
`/api/health` → `{"status":"ok","db":"up"}`, and the live landing page
no longer contains the Phase-0 smoke-test figure (۵۷۴٬۰۴۰ / 574040 —
0 matches) and shows the three new feature bullets («تقسیم دقیق
هزینه‌ها بین اعضا، تا آخرین تومان» / «بالانس شفاف…» / «پیشنهاد تسویه
با کمترین پرداخت‌های لازم»).
