# Dong UI/UX Audit & Redesign Proposals

**Date:** 2026-11-17 · **Scope:** research only — no app code was changed for this audit.
**Method:** full code read of every route/component under `src/app` and `src/components`, plus
screenshots of the production build (standalone, `dong_e2e` database) seeded through the real
API with a realistic group — «سفر مشهد», 4 members (owner + 1 claimed member + 2 guests),
5 expenses (EQUAL, multi-payer SHARES, EXACT, an ITEMIZED expense reproducing the
financial-rules §4.3 example to the Toman — ۵۷۴٬۰۴۰), 1 settlement, 3 notifications.
Screenshots: Pixel 7 (mobile) + 1440×900 desktop, light and dark, in `ui-audit/`
(capture script: `ui-audit/capture.mjs`, metrics: `ui-audit/measurements.json`).

---

## 1. Executive summary — the 7 biggest problems, ranked by user impact

### 1. Dark mode is broken — and dark is what the owner actually sees
The theme follows `prefers-color-scheme` (`src/app/globals.css`), but only **4 `dark:`
variants exist in the entire UI** (landing + privacy pages only). Everywhere else,
light-mode classes render on the near-black `#0a0a0a` background. Measured consequences
(contrast computed from the actual palette):

- Amounts and dates — the most important data in the app — are `text-zinc-600`:
  **2.56 : 1** on the dark background (WCAG AA needs 4.5 : 1). See `m-13-group-dark.png`.
- Links (`text-teal-800`): **2.61 : 1** on dark. Errors (`text-red-700`): **3.06 : 1**.
- Unread notifications are `bg-teal-50` cards whose text inherits the dark-mode foreground
  `#ededed` → **1.12 : 1 — the notification title is effectively invisible**
  (`m-15-notifications-dark.png`). This is a flat-out bug, not a style preference.
- Card borders are `border-zinc-200` at full light-mode brightness, so every box glows
  with a harsh white outline on black.

Light mode passes contrast comfortably (zinc-600 on white = 7.72 : 1) — the app was
simply never finished for dark. Since the owner's phone runs dark, the product he uses
daily is the broken variant.

### 2. The group page is one mega-scroll that mixes *using* the app with *administering* it
`src/app/groups/[id]/page.tsx` stacks six sections on one page: expenses → balances →
settlement suggestions + record-settlement form → settlement history → members (with
per-member role/deactivate/transfer/invite controls) → categories (7 rows, each with an
archive button, plus add-category form). Measured with a *small* seeded group
(5 expenses, 1 settlement, 4 members): **3,392 CSS px ≈ 4.0 phone screens, 42 interactive
elements** (`m-06-group-full.png`, `d-02-group-full.png`). Expenses are capped at 20 and
settlements at 50, so a real trip group is far longer. Daily tasks (check balance, add
expense) compete for scroll depth with rare admin tasks (transfer ownership, archive a
category). There is no navigation model at all: no header, no tabs, no bottom nav —
each page hand-rolls a «← گروه‌ها» text link, and notifications are reachable only from
the /app home, reports only from the group page, logout only at the bottom of /app home.

### 3. Dates are Gregorian, typed by hand, in a Persian app
The expense form's date is a free-text input whose label literally reads
«تاریخ (میلادی)» — "Date (Gregorian)" — prefilled `2026-11-17`
(`src/components/expenses/ExpenseForm.tsx`; screenshots `m-07`, `m-08`). Expense lists and
detail pages print raw `2026-11-16` in Latin digits (`dir="ltr"`). The settlement form
uses a native `<input type="date">` that renders in the *browser's* locale — in the
desktop capture it shows `11/17/2026`, US format (`d-02-group-full.png`). Meanwhile
notifications already render full Jalali («۲۶ آبان ۱۴۰۵، ۱۷:۵۶») and reports are
Jalali-month based — so the app speaks two calendars, and the one users *type into* is
the foreign one. `jalaali-js` is already a dependency; this is unfinished polish, not
missing capability.

### 4. The expense form — the heart of the app — gives almost no feedback while you fill it
`ExpenseForm.tsx` (~770 lines, both modes):
- Split shares are invisible until you press «پیش‌نمایش تقسیم» (preview): no live
  per-person amounts, no running total for PERCENT (must sum to 100 — unchecked on
  screen), no remainder indicator for EXACT, no payer-sum vs total check. The finance
  engine is exact to the Toman; the form hides that precision until a manual preview.
- The payer row's amount field is labelled «مبلغ دقیق» ("exact amount") and starts
  empty with the total only as a placeholder — nothing says "leave empty = full total",
  and on mobile the row crams into a narrow right-hand column (`m-07`).
- Money inputs show raw unformatted Latin digits while editing (`574040`, `250000`)
  although display everywhere else is grouped Persian digits — proofreading a
  7-digit amount ungrouped is a real error source for money.
- Errors surface as **one red line at the very bottom** of a 2–5-screen form
  (`<p className="text-red-700">`), far from the offending field, even though the API
  returns field-level errors. On the itemized edit page the form is so long the error
  can be off-screen entirely.
- ITEMIZED mode repeats the full member checkbox list inside *every* item card
  (members × items controls), and each item card is mostly empty space
  (`m-08-expense-new-itemized.png`). Adjustments are four naked checkbox rows with
  three stacked selects each when enabled (`m-10`).

### 5. Balances — the answer to "who owes whom" — are visually mute
On the group page every balance row is the same grey box: name, a grey pill
(«طلبکار»/«بدهکار»), and the **absolute** amount in `text-zinc-600`. Creditor and debtor
look identical; there is no color, no sign, no "you" framing, no per-person net summary
at the top ("you are owed ۱٬۰۴۹٬۷۴۰ total"). Amounts don't align in a column, so scanning
a list of figures is slow. Splitwise's one great lesson — *the balance is the product*,
in green/orange, signed, and personal ("you owe X") — is entirely absent
(`m-05-group-top.png`).

### 6. There is no design system — every file re-invents the same five styles
There is no shared UI component or token file. `inputCls`, `btn`, `primaryBtn`, `badge`
are re-declared locally in at least 8 files with drifting values (e.g. SettlementPanel's
input has `w-full text-sm`, ExpenseForm's doesn't; badges differ between pages).
`globals.css` defines exactly two tokens (`--background`, `--foreground`). Consequences:
inconsistent spacing (gap-2/3/4/6 by feel), three different back-link styles, buttons
from `py-1` (~28 px tall — below the 44 px touch guideline) to `py-2.5`, and **zero
`focus:` styles in the whole app** (keyboard/screen-reader users get no visible focus;
only 4 `aria-` attributes exist). Vazirmatn ships only weights 400/700, yet the UI asks
for `font-medium` (19×) and `font-semibold` (24×) — browsers synthesize/round them, so
the intended hierarchy partially collapses.

### 7. Dead ends and scaffold leftovers make it feel unfinished
- The landing page still shows the **Phase-0 smoke-test number** «۵۷۴٬۰۴۰ تومان» under
  the buttons — an unexplained figure to any visitor (`m-01-landing.png`,
  `src/app/page.tsx` comment admits it's a smoke display). The rest of the landing is
  a wordmark, one line, two buttons, and a sea of empty space: no product story, no
  screenshot, no feature list.
- No `loading.tsx`, `error.tsx`, or `not-found.tsx` exists anywhere: every navigation
  to a `force-dynamic` page is a blank wait, and errors fall to Next's defaults.
- Expense detail embeds the **entire edit form inline** under the read view — the
  itemized detail page measures **≈ 4.8 phone screens** (10,647 px tall capture,
  `m-10`), with delete at the very bottom. Viewing and editing are the same scroll.
- Empty states are one grey sentence each (no icon, no CTA guidance beyond the button
  that happens to be nearby).
- Zero iconography: no icon set, no avatars (members are bare names), categories have
  no glyphs; the PWA manifest's only icon is `favicon.ico`, and `public/` still ships
  the Next.js scaffold SVGs (`next.svg`, `vercel.svg`, …).

---

## 2. Per-screen findings

### Landing `/` — `m-01-landing.png`, `d-06-landing.png`
- Centered wordmark + tagline + two CTAs on an otherwise empty viewport; on desktop the
  content occupies the middle ~15% of a 1440×900 screen. Nothing explains the product,
  shows the app, or builds trust (for an app that handles money, this matters).
- The leftover smoke-test amount (problem 7) reads like a random price.
- The ورود/ساخت حساب pair is fine (added after launch), but «ساخت حساب» (the growth
  action) is the *secondary* outline style while ورود is primary.
- Privacy link is a bare underlined word at the bottom; no footer structure.

### Login / Register / Register-complete / Forgot / Reset — `m-02-login.png`, `m-03-register.png`
- Bare forms on a blank page: no branding beyond an `<h1>`, no card, no context. The
  two-step register flow (email → check inbox → complete) is explained only by the
  post-submit message; the request form doesn't set expectations ("we'll email you a
  30-minute link") before submission.
- Inputs are comfortable (`py-2`) and labels are properly associated (wrapped
  `<label>`s) — a genuine strength to keep. Email/password fields correctly `dir="ltr"`.
- Errors are a single red line above the button (`LoginForm.tsx`); no field-level
  highlighting; no password visibility toggle; no caps-lock or strength hint on
  register-complete (min-8 is enforced server-side but never communicated in the form).
- No link from login back to home/landing; browser back is the only way out.

### Privacy `/privacy` — `d-07-privacy.png`
- Actually the best-typeset page in the app: `leading-8` body text, clear section
  rhythm, and one of only two pages with `dark:` text variants. Still plain — no card,
  no last-updated prominence — but it proves the team *can* set readable Persian prose;
  the rest of the app just never got the same care.

### App home `/app` — `m-04-app-home.png`, `d-01-app-home.png`
- Header row (title + notifications button with red unread badge — the badge is the
  one piece of real visual signaling in the app), welcome line, group list, then the
  create-group form *inline on the home page*, then logout buttons at the very bottom.
- Group rows show name + role pill only: no member count, no your-balance per group,
  no last activity — the list can't answer "which group needs my attention?".
- Creating a group is a primary growth action buried mid-page as a bordered box;
  logout (two buttons, incl. "logout all devices") sits ungrouped at the page foot
  with no settings/account area anywhere in the app.
- Empty state («no groups») has no illustration or guided first step.

### Group page `/app/groups/[id]` — `m-05`, `m-06-group-full.png`, `m-13-group-dark.png`, `d-02-group-full.png`
- The mega-scroll of problem 2. Section order buries the two things users come for
  (balances are second, good) under an ever-growing expense list (20 items before any
  settlement/member content is reachable; there is no "load more" UI for expenses
  beyond the first 20 at all).
- Header is three stacked text elements: back link, name, «ارز: تومان · نقش شما: مالک»
  in grey, plus a naked «گزارش ماهانه» underline link. No summary strip
  (total spent / your net), no group avatar/color.
- Expense rows: description + amount + Gregorian date; no category icon, no payer,
  no "your share" — you must open each expense to learn anything. Rows don't show who
  paid, which is the first thing a group member scans for.
- Balances: problem 5. Settlement suggestions (genuinely valuable, computed by the
  Simplify-Debts engine) are presented as plain text rows «سارا محمدی به هادی احمدی:
  ۶۲۴٬۳۰۳ تومان» with a small «ثبت به‌عنوان تسویه» button — the best feature in the
  app reads like a log line.
- The record-settlement form is always open, always in the flow (5 fields + submit),
  even when all balances are zero. Its date input is the native browser control
  (locale-formatted, see problem 3).
- Members section exposes admin controls inline per member (make admin / transfer
  ownership / deactivate as equal-weight text buttons) — destructive/heavy actions sit
  one tap from routine browsing with no grouping, menu, or confirmation step visible
  in the row (deactivate fires from the row directly).
- Categories: 7 near-identical rows each carrying a «بایگانی» button — pure admin
  clutter in the primary flow; belongs in a settings screen.

### Expense form (new/edit) — `m-07` (simple), `m-08` (itemized), `m-14` (dark)
Covered as problem 4. Additional specifics:
- Field order fights the user's mental model: description → total → date/category →
  note → *payers* → *split method* → *participants*. Splitwise-style flows ask
  "how much, who paid, split how" in that order and keep the split UI adjacent to the
  people it affects; here payers come before the method that changes what the
  participant rows mean.
- Method switcher is a row of 5 pills that wraps unevenly (آیتمی alone on row 2 on
  mobile) and switching to PERCENT/SHARES/EXACT silently changes the participant rows
  below the fold — users may not notice the per-person inputs appeared.
- Date + category share a wrapping flex row; on mobile the category select collapses
  to a narrow box while the date takes the rest (`m-07`).
- The preview box (when used) is genuinely good — teal-tinted, per-person shares —
  but it's opt-in, appears at the bottom, and in dark mode `bg-teal-50` repeats the
  notifications bug pattern.
- No sticky action bar: on the itemized form the submit button is ~2 screens away
  from the first field; the busy state only swaps the button's text.
- Edit mode is the identical form with no "you are editing / version N" framing, and
  no cancel affordance except the back link at the top of a 5-screen page.

### Expense detail `/app/groups/[id]/expenses/[eid]` — `m-09`, `m-10`
- The read view itself is solid data-wise: header dl, payers, itemized breakdown with
  per-item shares, subtotal/net, adjustments with computed amounts, final shares,
  version history. The §4.3 breakdown is a differentiator no mainstream app shows
  this honestly.
- But: dates Gregorian; adjustment sign rendering has a bidi artifact (the discount
  shows «۵۴٬۰۰۰-» — minus trailing the number); percent labels render «(٪۱۰)»;
  version history rows are dense one-liners mixing badge + text.
- The inline edit form (problem 7) doubles/triples page length; delete is a lone
  red-outline button after the form. View and edit must be separate modes/screens.

### Settlements (inside group page)
- Suggestions + form + history as above. History rows are readable (parties, amount,
  date, note, voided badge, void-with-reason inline expander — the void control is a
  nice touch). Dates again Gregorian Latin.
- The over-debt warning (BAL-3) is a small amber line — easy to miss, and in dark mode
  `text-amber-700` on black is low contrast.

### Members & invites (inside group page)
- Member rows carry 3 grey pills each (role, status, guest/registered) — pill noise:
  three identical-weight badges for metadata of very different importance.
- Invite-by-email form repeats under *every* guest row; the accept-invite landing
  (`/accept-invite`) is a single button page — functional, no group context
  (who invited you, group name shown only via the API response after load).

### Notifications `/app/notifications` — `m-11-notifications.png`, `m-15-notifications-dark.png`
- The dark-mode invisibility bug (problem 1) is here. In light mode the page is one
  of the better ones: unread cards tinted, mark-read per item + mark-all, Jalali
  timestamps with Persian digits (the model the rest of the app should copy).
- The unread counter prints a **Latin digit** («3 اعلان خوانده‌نشده») —
  `NotificationList.tsx` renders `{unread}` raw while the /app badge correctly uses
  `toFaDigits`. Small, telling inconsistency.
- Preferences (same page, below the list): a 10-row × 2-column checkbox table of
  notification types — powerful but dense, table borders `border-zinc-100` vanish in
  dark mode, and the whole settings block competes with the list for the same scroll.
  Preferences deserve their own screen (or at least a collapsed section).

### Reports `/app/groups/[id]/reports` — `m-12-reports.png`, `d-05-reports.png`
- Jalali year/month pickers are right — but the year renders in **Latin digits**
  («1405») in the select, and the CSV button mixes scripts («دانلود CSV»).
- Two bare tables, no visualization: a category bar chart would communicate the
  breakdown instantly; the per-member table shows paid and share but **not the net**
  (the one number that matters) — users must subtract mentally.
- Summary line (total + count) is small body text, not a headline figure.
- No per-member/per-category drill-down; no empty-month guidance beyond one sentence.

### Notification preferences
See Notifications above.

---

## 3. Cross-cutting issues

**Design tokens.** Two CSS variables total. No spacing scale discipline (gap-2…6 and
p-2…6 mixed by feel), no radius scale (everything `rounded-lg` by luck), one accent
(teal-700) + zinc + red/amber accidents. Any redesign must start by defining tokens:
surface/raised/overlay backgrounds, text primary/secondary/muted, accent + accent-soft,
semantic positive/negative/warning (each with dark values), radius, and a 4-pt spacing
scale — in `@theme` so Tailwind classes consume them.

**Component consistency.** No `src/components/ui` primitives; the same button/input/
badge/card is re-implemented ~8 times with drift (see problem 6). A primitives file
(Button, Input, Select, Card, Badge, Sheet/Modal, Tabs, Avatar) is the highest-leverage
single change: every later screen fix becomes a class swap.

**Navigation / information architecture.** Current model: hub-and-spoke with text
back-links, no persistent chrome. Proposed target IA (used by all three directions,
at different depths):
- App shell: persistent header (wordmark + notifications bell with badge + account)
  and, on mobile, a bottom bar: گروه‌ها · ＋ ثبت هزینه · اعلان‌ها · حساب.
- Group page → **tabs**: هزینه‌ها (default) · بالانس‌ها و تسویه · اعضا · تنظیمات
  (categories + group admin move to تنظیمات). Balances tab leads with a personal
  summary card («شما طلبکارید: ۱٬۰۴۹٬۷۴۰ تومان») and the suggestion list styled as
  actionable cards with a one-tap «ثبت تسویه».
- Expense detail → view mode with an ویرایش button opening the form as its own
  screen (same route, `?edit=1`, or a dedicated edit route).

**Theming.** `prefers-color-scheme` auto-dark with light-authored components is the
worst of both worlds. Pick one: (a) design dark-first properly (owner's actual usage),
with light as the variant; or (b) ship a deliberate single theme until tokens exist
to support both. All three directions below define both themes from tokens; none
keeps the current accident.

**Typography & digits.** Vazirmatn is a good choice and self-hosted per constitution,
but only 400/700 are loaded while the UI requests 500/600 — add the 500 weight (one
woff2) and define a real type scale (display/headline/title/body/caption + a
tabular money style). Digit policy is inconsistent: `formatToman` (Persian, grouped)
vs raw renders (unread count, report year, version numbers, quantity «× 2») and raw
Latin in inputs. Rule to adopt: *display always Persian-grouped; inputs show grouped
Persian on blur / formatted preview while typing* (the form already previews the
parsed total — extend that pattern).

**RTL specifics.** (i) Back links use «←» — in RTL the back direction is the *right*
edge; the arrow should be a right-pointing chevron at the start side (current glyph
points into the reading direction and reads as "forward"). (ii) LTR islands (dates,
emails) are handled inconsistently: emails correctly `dir=ltr text-left`, dates get
`dir=ltr` but sit at the visual end of rows, breaking the scan line. (iii) Native
controls (select chevron, date picker, checkboxes) are unstyled browser chrome —
checkboxes render in OS blue, jarringly off-brand next to teal. (iv) Bidi sign
placement in the itemized breakdown («۵۴٬۰۰۰-»).

**Forms platform-wide.** No field-level errors anywhere (API field errors are
dropped), no `aria-invalid`/describedby, no focus styles (0 `focus:` classes),
several buttons ≈28 px tall, participant checkboxes are 16 px OS defaults with
small label hit areas. Busy states only dim the submit button; double-submit is
guarded by idempotency keys (good) but the UI never says "در حال ثبت…" beyond a
label swap.

**States.** Loading: none (no `loading.tsx`; server pages block). Empty: one grey
sentence each. Error: red bottom line in forms; page-level errors are Next defaults;
no offline/PWA fallback styling despite the service worker. Success feedback is
mostly silent navigation (router.push) — acceptable, but destructive actions
(deactivate member, void settlement, delete expense) have no undo and minimal
confirmation framing.

**PWA/brand.** Manifest icon is `favicon.ico` only (no 192/512 PNGs → poor install
splash), theme color teal-700 ✓, scaffold SVGs still in `public/`. No logo beyond
the wordmark in Vazirmatn bold.

---

## 4. Three redesign directions

### Direction A — «دنگِ صیقلی» (Polished Dong) — evolution of the current UI
**Vision.** Keep everything recognizable — dark-teal, Vazirmatn, card lists — and
fix what's broken: real design tokens with a *properly built dark theme* (dark-first,
since that's how it's used), shared UI primitives, the group page split into tabs,
balances in signed green/rose, Jalali dates everywhere (display via existing
`jalaali-js`; a simple three-select Jalali date input in forms), live split preview
in the expense form, sticky submit bar. No new IA concepts for users to relearn.
**Palette/typography.** Deep teal-slate dark surfaces (`#0B1210` bg, `#131C1A` cards),
teal-400/500 accent (brighter than today's teal-700 for dark legibility), warm
positive green / rose for balances; light theme derived from the same tokens.
Vazirmatn + added 500 weight; money in a semibold tabular style.
**Group page & expense form.** Tabs (هزینه‌ها / بالانس و تسویه / اعضا / تنظیمات);
personal balance summary card on top of the balances tab; suggestion cards with
one-tap settle. Form keeps its single-page shape but gains: live preview panel
(debounced, replaces the manual preview button), grouped formatted amount inputs,
Jalali date selects, field-level errors, sticky bottom action bar, member rows as
toggle chips with avatar initials.
**Effort: M.** ~14–18 files: `globals.css` (tokens), new `src/components/ui/*`
(6–8 primitives), group page + SettlementPanel restructure, ExpenseForm rework,
NotificationList dark fix, landing refresh, `loading.tsx`/`error.tsx` additions.
No API or schema changes; E2E selectors mostly survive (labels unchanged).
**Risks.** Lowest of the three. Main risk is scope creep into B; and tabs change
the group page's deep-link habits (mitigate: keep section anchors working).

### Direction B — «اپِ واقعی» (The App-Shell rethink) — bold
**Vision.** Rebuild the shell as a mobile app that happens to be a PWA: persistent
bottom navigation, a home that leads with *your money* (total you're owed / you owe
across groups, recent activity), group pages as tabbed workspaces with a sticky
summary header, and the expense flow as a 3-step wizard — مبلغ و پرداخت‌کننده ←
تقسیم ← بازبینی — with big touch targets, member avatar chips, a real Jalali
calendar date-picker, and a live, always-visible split summary. Reports gain bar
charts; notifications get icons per type; members get colored initial avatars
everywhere. This is the Splitwise/Tricount playbook, Persian-first.
**Palette/typography.** Fresh identity: warm off-white light theme + true dark
theme, a distinctive accent (deep teal → gradient to a warm amber for highlights),
larger display numerals for money, Vazirmatn 400/500/700 with a defined scale.
Category icons (inline SVG set, self-hosted per constitution).
**Group page & expense form.** As above: bottom nav (گروه‌ها، ＋، اعلان‌ها، حساب),
group = header card (name, your net, total spent) + tabs; expense creation is a
full-screen flow with a persistent «هر نفر: X تومان» readout and one-thumb
operation; itemized mode becomes a receipt-style line editor with per-item
assignee chips instead of repeated checkbox lists.
**Effort: L.** ~25–30 files: new app-shell layout for `/app/*`, wizard form
(replaces ExpenseForm's structure; the finance payload logic is reused), date
picker component, avatar/icon system, charts (hand-rolled SVG bars — no new deps),
plus E2E spec updates for changed flows. 2–3× Direction A.
**Risks.** Highest: longest time-to-value, E2E churn, wizard flows can annoy
power users for the common EQUAL case (mitigate: wizard defaults make the common
case 2 taps), and a big-bang UI rewrite on a finance app must not touch the
finance module — keep the boundary strict (UI only, same API payloads).

### Direction C — «روشن و سبک» (Light-first minimal fintech)
**Vision.** Swing the other way: a bright, airy, light-first design in the
Revolut/Apple-HIG register — white and soft-grey surfaces, soft shadows instead of
borders, one teal accent, big friendly numerals, generous whitespace; dark mode
becomes a token-derived afterthought (properly built, but secondary). Group page
keeps a single scroll but with collapsible section cards and a sticky mini-header
(group name + your balance) so the scroll is navigable; admin sections move behind
a «مدیریت گروه» screen.
**Palette/typography.** White/`zinc-50` surfaces, `zinc-900` ink, teal-600 accent,
green/rose semantics, larger base type (16–17 px), rounder corners (16–20 px).
**Group page & expense form.** Sticky summary header + anchored section nav
(chips that scroll to sections) instead of tabs; form largely as in A (live
preview, Jalali selects, chips) but in the light visual language.
**Effort: M–L.** Similar file count to A plus shadow/elevation token work and a
full light-mode visual pass on every screen; the owner's habitual dark mode gets
the *derived* theme, which is a real product risk for him personally.
**Risks.** Fights the owner's actual usage (dark phone); light UIs show dirt on
OLED night use; "minimal" done cheaply reads as "empty" — the current landing
page is the cautionary example.

---

## 5. Recommendation & phased plan

**Recommended: Direction A — with two Direction-B ideas folded in** (the personal
balance summary card and the always-visible live split preview; both are cheap
inside A's structure). Reasoning: every top-7 problem is a *finish* problem, not a
*concept* problem — the IA, flows, and copy are fundamentally sound, and the
finance core (the actual product) is untouched by all three directions. A fixes
100% of the severity-1 issues (dark mode, dates, form feedback, balance legibility,
tokens) at roughly half of B's cost and a fraction of its risk, and its primitives
+ tokens are exactly the foundation B would need later if usage justifies it.
C is rejected mainly because it optimizes for a theme the owner doesn't use.

**Phased plan for Direction A** (each phase independently shippable + deployable):

1. **Foundation (tokens & primitives).** Design tokens in `globals.css` `@theme`
   (both themes, dark-first), Vazirmatn 500, `src/components/ui/` primitives
   (Button/Input/Select/Card/Badge/Tabs/Avatar), global focus-visible style,
   `loading.tsx`/`error.tsx`. *Exit check: no visual change intended except focus
   rings — primitives swap in behind existing markup.*
2. **Dark-mode & legibility pass.** Re-skin all screens onto tokens; fix the
   notifications invisibility bug, zinc-600-on-dark amounts, badge semantics
   (creditor green / debtor rose, signed amounts), aligned money columns.
3. **Group page IA.** Tabs; categories + member admin → تنظیمات tab; balances tab
   with personal summary card + actionable suggestion cards; sticky «ثبت هزینه»
   button; expense rows gain payer + category + your-share.
4. **Expense form.** Live preview (debounced) replacing the manual button,
   formatted amount inputs, Jalali date input (three selects + today shortcut),
   field-level errors from the API, member chips, sticky action bar; expense
   detail splits view vs edit (edit becomes its own screen state).
5. **Polish.** Landing rebuild (product story + remove the smoke-test number +
   real PWA icons 192/512, drop scaffold SVGs), reports (net column + category
   bars), notifications preferences as its own section/screen, digit-policy
   sweep (unread count, years), back-arrow mirroring fix, empty-state CTAs.

Phases 1–2 alone remove the "broken" feeling; 3–4 remove the "scaffold" feeling;
5 makes it feel like a product.

---

## Appendix — screenshot index (`ui-audit/`)

| File | Screen |
|---|---|
| `m-01-landing.png` / `d-06-landing.png` | Landing (mobile / desktop) |
| `m-02-login.png`, `m-03-register.png` | Auth forms |
| `m-04-app-home.png` / `d-01-app-home.png` | /app home + group list |
| `m-05-group-top.png`, `m-06-group-full.png` | Group page (viewport / full 3,392 px) |
| `m-13-group-dark.png` | Group page, dark (contrast failures) |
| `d-02-group-full.png` | Group page, desktop full (single 672 px column) |
| `m-07-expense-new-simple.png` | Expense form, simple mode |
| `m-08-expense-new-itemized.png` | Expense form, itemized mode |
| `m-14-expense-new-dark.png` | Expense form, dark |
| `m-09-expense-detail-simple.png` | Expense detail + inline edit |
| `m-10-expense-detail-itemized.png` / `d-04-…` | Itemized detail (≈4.8 screens) |
| `m-11-notifications.png` / `m-15-notifications-dark.png` | Notifications + preferences (dark = invisible-title bug) |
| `m-12-reports.png` / `d-05-reports.png` | Monthly report |
| `d-07-privacy.png` | Privacy page |
| `measurements.json` | Measured page heights / interactive-element counts |
| `capture.mjs` | The capture script (seed + screenshots), for reproducibility |

**Not verified / limitations.** Screenshots are from the production build run
locally against seeded `dong_e2e` data (same code as the live VPS, not the live
server itself). Real-device behaviors (Android Chrome install prompt, iOS Safari
PWA quirks, the service worker in the wild) were not exercised; no screen-reader
pass was performed (accessibility findings are code- and contrast-based);
performance timings were not measured. Contrast ratios were computed from the
Tailwind palette values used in the code, not sampled from rendered pixels.
