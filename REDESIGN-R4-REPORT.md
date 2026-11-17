# Redesign R4 — Polish (final phase of Direction A «دنگِ صیقلی», DEC-2026-11-17-B)

**Date:** 2026-11-17 · **Scope:** UI layer only — no API changes, nothing in
`src/modules/finance`, styling exclusively through the R1 token system and
`src/components/ui/` primitives (no hard-coded palette classes, no `dark:`
variants), all strings via `src/i18n/fa.json`, no external assets (icons are
inline SVG; the app icon is generated from a committed SVG source).

Baselines preserved: **vitest 308 passed / 1 skipped**, **Playwright E2E
9 passed / 1 skipped**; build / typecheck / lint green.

---

## 1. Empty states — `EmptyState` primitive

New `src/components/ui/EmptyState.tsx`: dashed token card, icon mark in a
soft circle, title, one-line hint, optional CTA. Applied to:

| Surface | Before | Now |
|---|---|---|
| /app home, no groups | bare grey sentence | EmptyState (users icon) + «ساخت گروه» CTA anchoring to the create form (`#create-group`) |
| Group › هزینه‌ها, no expenses | bare grey sentence | EmptyState (receipt icon) + hint + «ثبت اولین هزینه» CTA anchoring to `#add-expense` |
| Group › تسویه‌ها, no settlements | bare grey sentence | EmptyState (exchange icon) + hint |
| Group › بالانس‌ها, all settled | plain line in suggestions | EmptyState (check icon) — the "no suggestions" case reads as good news |
| Notifications, none | bare grey sentence | EmptyState (bell icon) + hint |
| Reports, empty month | bare grey sentence | EmptyState (chart icon) + hint |
| Group › اعضا, only the owner | (nothing) | EmptyState hint card («فعلاً فقط شما عضو این گروه هستید» + how to add people) above the member list — the members tab is never literally empty (the owner always exists), so this is its edge case |

New i18n keys: `expenses.addFirst`, `expenses.noExpensesHint`,
`settlements.noSettlementsHint`, `notifications.emptyHint`,
`reports.emptyHint`, `members.onlyYou`, `members.onlyYouHint`. Existing
empty-state sentences keep their exact wording as the EmptyState titles.

## 2. Member avatars — `Avatar` primitive

New `src/components/ui/Avatar.tsx`: circle with the member's first initial;
the color pair is picked **deterministically** by hashing the member id into
six new token pairs (`--avatar-1…6` bg/ink in `globals.css`, defined for both
themes, each ink ≥ 4.5:1 on its bg) — same member, same color, everywhere,
no stored state. The name always sits next to it as text, so the circle is
`aria-hidden`.

Used in: members list, balances rows, expense rows (payer — an avatar stack
of up to 3 payers + first payer's name + `+N` for more; the list payload
already carried `payers`, nothing new is fetched), settlement history rows,
settle-up suggestion rows, expense detail (payers, splits, per-item shares),
and the expense form's live-preview split rows.

## 3. Icons — inline SVG set

New `src/components/ui/icons.tsx`: one stroke language (24×24, stroke =
currentColor → token-colored by context, 1.8 width, round caps, aria-hidden).
Glyphs: receipt (هزینه‌ها), scale (بالانس‌ها), exchange arrows (تسویه‌ها),
users (اعضا), tag (دسته‌بندی‌ها), and per-category: غذا utensils,
حمل‌ونقل car, اقامت bed, خرید bag, تفریح ticket, قبوض file-text, سایر dots —
plus bell, plus, check, chart, inbox. `CategoryIcon` maps a category **name**
to its glyph (the seven CAT-1 defaults; ZWNJ-insensitive matching), custom
categories fall back to the tag.

Placed: the five group tabs, the sticky «ثبت هزینه» bar (plus), the /app
notifications link (bell), the settlement submit (check), category chips on
expense rows, the categories tab rows, and the reports category bars.

**Not done:** icons inside the expense form's category *picker* — it is a
native `<Select>`, whose `<option>`s cannot contain SVG. The selected
category's icon appears everywhere the category is *displayed*; the picker
itself stays text-only rather than replacing a working native control with
a custom listbox in a polish phase.

## 4. PWA / app icon

- Source (committed): `public/icons/icon.svg` — a white Vazirmatn-Bold «د»
  (the initial of دنگ) on the brand teal (#0f766e, the accent token /
  manifest theme_color) as a rounded square; `public/icons/icon-maskable.svg`
  is the full-bleed maskable variant with the glyph in the safe zone.
- Generator (committed): `scripts/generate-icons.mjs` renders the SVGs in
  Chromium (Playwright) with the self-hosted Vazirmatn woff2 embedded as a
  data: @font-face — no network — and writes `public/icons/icon-192.png`,
  `icon-512.png`, `icon-maskable-512.png`, plus `public/favicon.ico`
  (a minimal ICO container around a 48×48 PNG render). Re-run with
  `node scripts/generate-icons.mjs`. The 512 render was visually verified.
- Wiring: manifest icons now list 192 + 512 + maskable 512 (was: only
  `favicon.ico`); `background_color` aligned to the brand teal.
  `src/app/icon.svg` (same source) replaces `src/app/favicon.ico` as the
  browser favicon via the Next file convention; `/favicon.ico` is still
  served from `public/` for legacy requests.
- Cleanup: the unreferenced Next.js scaffold SVGs (`next.svg`, `vercel.svg`,
  `globe.svg`, `file.svg`, `window.svg`) were removed from `public/`.

## 5. Reports visualization

The monthly report's per-category section is now a CSS bar list built from
the **already-loaded** payload (`report.categories` — per-category totals
were always there; no API change, no chart library): category icon + name +
expense count, exact amount + share-of-month percent in Persian digits, and
an accent bar whose width is relative to the largest category (min 2% so a
tiny category stays visible), with an aria-label carrying the figures. The
per-member paid/share table is unchanged below it. The empty-month state is
the EmptyState from §1.

## 6. Consistency sweep

- **Jalali consolidation:** `NotificationList`'s hand-rolled
  `Intl.DateTimeFormat("fa-IR")` moved into `src/lib/jalali.ts` as
  `formatJalaliDateTime` — same formatter config, byte-identical output;
  the component now consumes the shared helper. The reports module
  (`src/modules/reports/jalali.ts`) is server-side month *bucketing*, not
  rendering, and the CSV export keeps its specified Latin-digit Jalali
  strings — both deliberately untouched.
- **Back-arrow mirroring:** back links pointed «←» (the LTR convention);
  in RTL, back is toward the start (right) edge. All six back links now use
  «→»: group page → groups, notifications → groups, reports → group (×2),
  new-expense → group, expense detail → group. The accept-invite success
  link («گروه‌ها ←») is a *forward* navigation and was already correct —
  left as is.
- **Digit sweep** (display only; raw input state, ids and the CSV format
  untouched): report year options now render Persian digits (value stays
  numeric), expense version numbers (`نسخه ۲`), item quantities (`× ۲`),
  and adjustment percentages (`۱۰٪`, with the Persian decimal separator ٫
  for fractional percents) all go through `toFaDigits`. The unread count
  was already fixed in R1.

## 7. Loading — `Skeleton` primitive

New `src/components/ui/Skeleton.tsx` (pulsing raised-surface block).
`src/app/app/groups/[id]/loading.tsx` renders a layout-faithful skeleton of
the group page (back link, title, balance card, tab bar, expense rows) and
also covers the nested expense/report routes as the nearest boundary; the
R1 app-level `loading.tsx` was upgraded from a lone text line to composed
skeleton blocks. No data flow changed — these are pure `loading.tsx`
boundaries.

## E2E changes (meaning and assertions preserved)

1. **Scenario 6+7** — the settle-up suggestion assertion
   `getByText(/مهمان تسویه به کاربر الف/)` no longer matches contiguously:
   member avatars (initial letters) now sit between the two names in the
   row. It now locates the row by `li` filters on both names — the same
   claim (the suggestion pairs guest → A).
2. **Scenario 5** — the version-history regex updated `2` → `۲`
   (`/نسخه\s+۲:\s+ویرایش/`), following the digit sweep in §6; same claim
   (v2 = the update).

One product-side fix during the run: the expenses EmptyState CTA initially
duplicated the sticky bar's «ثبت هزینه» link label (two identical links —
an E2E strict-mode violation and an a11y smell). The empty-state CTA is
now «ثبت اولین هزینه» (`expenses.addFirst`), which is also better copy.

## Verification

- `npm run build` ✓ · `npm run typecheck` ✓ · `npm run lint` ✓
- vitest: **308 passed / 1 skipped** (= baseline)
- Playwright: **9 passed / 1 skipped** (= baseline)
- Visual smoke (seeded E2E session, dark, mobile viewport): group page
  tabs show their icons, expense rows show payer avatar + name, balances
  and suggestion rows show distinct stable avatar colors, reports show
  the category bar + Persian-digit year; the app icon renders as designed.

## Left undone, with reasons

- **Category icons in the form's category picker** — impossible inside a
  native `<select>`; see §3.
- **Reports/notifications server module consolidation** — the remaining
  `modules/reports/jalali.ts` is bucketing logic, not rendering; see §6.
- Nothing else from the R1–R3 "deferred to R4" lists remains open: designed
  empty states, avatars, category icons, PWA icons + scaffold cleanup,
  reports visualization, the digit sweep, back-arrow mirroring, and the
  Jalali consolidation are all delivered above. This closes the Direction A
  redesign (R1–R4).

## Deployment addendum (2026-11-17)

Commit `7a22398` deployed to production the same day: repo rsynced to
`/opt/dong` (`.env`, `node_modules`, `backups` excluded — the server
`.env` was never touched) and `scripts/deploy.sh` run on the VPS; it
ended with `== deploy OK ==` (no new migrations in this release,
UI-only; app + worker containers recreated; server-side smoke tests
passed: HTTP → 308 redirect, HTTPS `/api/health` ok).
Verified independently from outside: `https://dong.cestmoi.ir` returns
200, `/api/health` → `{"status":"ok","db":"up"}`, and the new PWA icon
`https://dong.cestmoi.ir/icons/icon-512.png` returns 200
(`image/png`, 105,544 bytes — the exact deployed file).
