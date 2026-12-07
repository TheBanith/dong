# دنگ / Dong — تصمیم‌های پروژه

## ADR-001 — احراز هویت داخلی

**وضعیت:** تأییدشده — ۲۰۲۶-۱۱-۱۶

دنگ از لایهٔ Auth داخلی استفاده می‌کند و Auth.js استفاده نمی‌شود.

دلایل:

- نیازهای Password، ثبت‌نام فوری بدون ایمیل تأیید (DEC-2026-11-18-A)، بازیابی رمز و خروج از همهٔ دستگاه‌ها دقیقاً تحت کنترل پروژه هستند.
- Sessionها در دیتابیس نگهداری می‌شوند تا `logout-all` ممکن باشد.
- رمزها با Argon2id Hash می‌شوند.
- Tokenهای یک‌بارمصرف و Session Tokenها فقط به‌صورت Hash در دیتابیس ذخیره می‌شوند.
- Session Cookie با `HttpOnly`، `Secure` در Production و `SameSite=Lax` تنظیم می‌شود.
- Rate Limit برای ورود، درخواست لینک و دعوت فعال است.

## ADR-002 — ایمیل تراکنشی (SendPulse؛ Mailjet به‌عنوان جایگزین)

**وضعیت:** تأییدشده — ۲۰۲۶-۱۱-۱۶؛ **به‌روزشده — ۲۰۲۶-۱۱-۱۷ (Provider زنده: SendPulse)**

Provider اصلی ایمیل تراکنشی دنگ SendPulse (SMTP Service API) است. Mailjet در ۲۰۲۶-۱۱-۱۶ کاندید اصلی بود و Adapter آن ساخته شد، اما چون فعال‌سازی حساب Mailjet دو بار به دلیل مسائل انطباقی (Privacy Policy URL) رد شد، از ۲۰۲۶-۱۱-۱۷ Provider زنده Production، SendPulse است (رتبهٔ دوم در `EMAIL-PROVIDER-RESEARCH.md`). جزئیات کامل در بخش Addendum ۲۰۲۶-۱۱-۱۷ فایل `PHASE10-DEPLOY-REPORT.md` ثبت شده است.

- Domain هرگز مستقیماً به Provider یا SDK آن وابسته نمی‌شود (`EmailAdapter` interface).
- `SendPulseEmailAdapter` (`src/adapters/email/sendpulse.ts`): `POST https://api.sendpulse.com/smtp/emails` با کلید API ثابت (بدون OAuth).
- انتخاب Provider: `EMAIL_PROVIDER=sendpulse|mailjet`؛ اگر unset باشد، ترتیب اولویت: SendPulse (اگر کلیدش تنظیم باشد) → Mailjet → `FakeEmailAdapter`.
- Adapter Mailjet دست‌نخورده باقی مانده و فقط غیرانتخاب‌شده است؛ برگشت به آن فقط با تنظیم کلیدها و پین `EMAIL_PROVIDER=mailjet` ممکن است.
- ارسال از طریق `email_outbox` و Worker انجام می‌شود.
- `FakeEmailAdapter` برای تست‌های خودکار استفاده می‌شود.
- کلیدهای API فقط در Secret/Environment خارج از مخزن نگهداری می‌شوند.
- ایمیل‌های دنگ شامل بازیابی رمز، دعوت و Settlement هستند (ثبت‌نام فوری است و ایمیل تأیید ندارد — ADR-001 و DEC-2026-11-18-A).
- **T1.9 (Deliverability) با SendPulse از سرور Production انجام و سبز شد (۲۰۲۶-۱۱-۱۷).**

## ADR-003 — معنای Settlement و فرمول بالانس

**وضعیت:** تأییدشده — ۲۰۲۶-۱۱-۱۶

- `payer_member_id` کسی است که پول را پرداخت می‌کند.
- `receiver_member_id` کسی است که پول را دریافت می‌کند.
- Settlement فعال از payer به receiver، بالانس payer را افزایش و بالانس receiver را کاهش می‌دهد.

فرمول قطعی:

```text
balance[m] = Σ paid[m]
           − Σ share[m]
           + Σ settlements_received[m]
           − Σ settlements_sent[m]
```

هزینه‌های حذف‌شده و Settlementهای لغوشده در محاسبه وارد نمی‌شوند.

## ADR-004 — محیط توسعه و استقرار

**وضعیت:** تأییدشده — ۲۰۲۶-۱۱-۱۶

فازهای اولیهٔ دنگ روی دستگاه توسعه و با Docker Compose اجرا می‌شوند. PostgreSQL، App، Worker و سرویس‌های لازم در محیط محلی راه‌اندازی می‌شوند.

پیش از استفادهٔ عمومی، Production روی یک سرور پایدار راه‌اندازی می‌شود و باید HTTPS، بکاپ خارج از سرور، Restore آزمایشی و اجرای دائمی Worker را پوشش دهد.

## ADR-005 — نام محصول

**وضعیت:** تأییدشده — ۲۰۲۶-۱۱-۱۶

نام رسمی محصول:

```text
دنگ / Dong
```

`Shared Expenses` فقط توضیح فنی محصول است و نام اصلی محصول نیست.

---

> **یادداشت (۲۰۲۶-۱۱-۱۶):** پنج تصمیم زیر از `plan.md` (بخش ۵) به این سند منتقل شدند تا `DECISIONS.md` تنها مرجع ثبت ADRها باشد. وضعیت هرکدام همان است که در plan آمده؛ ADR-007 عمداً «در حال بررسی» است چون به آزمایش فاز ۰ بستگی دارد.

## ADR-006 — قیدهای پیشرفته با Migration دستی SQL

**وضعیت:** تأییدشده (منتقل از plan.md) — ۲۰۲۶-۱۱-۱۶

Drizzle ‏Trigger و Constraint Trigger تولید نمی‌کند؛ قیدهای پیشرفته (از جمله Constraint Triggerهای جمع پرداخت‌ها و سهم‌ها) با فایل‌های Migration SQL دستی در `db/migrations/*.sql` نوشته می‌شوند و تست Integration مستقل دارند.

## ADR-007 — آزمایش RLS در فاز ۰

**وضعیت:** پذیرفته‌شده — RLS فعال می‌شود (آزمایش فاز ۰ موفق؛ تأیید نهایی Hadi در ۲۰۲۶-۱۱-۱۶)

در فاز ۰ یک آزمایش کوچک انجام می‌شود: نقش DB اپ بدون `BYPASSRLS`؛ هر Transaction با `set_config('app.user_id', ..., true)`؛ Policyها روی جدول‌های مالی بر پایهٔ عضویت. اگر پیچیدگی/کارایی قابل‌قبول بود RLS فعال می‌شود؛ در غیر این صورت لایهٔ Query-scoping + تست مجوز جایگزین می‌ماند و نتیجهٔ نهایی اینجا ثبت می‌شود.

**نتیجهٔ آزمایش (تسک T0.7، ۲۰۲۶-۱۱-۱۶ — جزئیات در `PHASE0-REPORT.md` و `scripts/rls-experiment.sql`):** بدون تنظیم کاربر ۰ ردیف دیده می‌شود (Fail-Closed)؛ هر کاربر فقط گروه‌های خودش را می‌بیند؛ Policy از ایندکس کلید اصلی عضویت استفاده می‌کند (~۱٫۹ms روی ۱۰هزار ردیف). **تصمیم: RLS پذیرفته شد.** قواعد اجرایی الزام‌آور: (۱) اتصال اپ با نقش غیرمالک بدون BYPASSRLS و در نظر گرفتن FORCE RLS برای جداول مالی؛ (۲) ابتدای هر تراکنش دامنه‌ای `set_config('app.user_id', ..., true)`؛ (۳) Migration و Worker و Backup از مسیر مجزا و ممتاز اجرا می‌شوند — طراحی این تفکیک در فاز ۱ انجام می‌شود.

## ADR-008 — Idempotency

**وضعیت:** تأییدشده (منتقل از plan.md) — ۲۰۲۶-۱۱-۱۶

Middleware روی عملیات نوشتنی مالی: کلید و `request_hash` ذخیره می‌شود؛ تکرار با همان درخواست ← همان پاسخ؛ کلید یکسان با درخواست متفاوت ← `409 IDEMPOTENCY_KEY_REUSED`؛ پاک‌سازی ۲۴ ساعته با Cron.

## ADR-009 — Drizzle و اتصال دیتابیس

**وضعیت:** تأییدشده (منتقل از plan.md) — ۲۰۲۶-۱۱-۱۶

Pool معمولی `pg`/`postgres.js` روی کانتینر؛ محدودیت Per-request مخصوص Workers اینجا اعمال نمی‌شود.

## ADR-010 — زمان

**وضعیت:** تأییدشده (منتقل از plan.md) — ۲۰۲۶-۱۱-۱۶

همهٔ `timestamptz`ها در UTC؛ `expense_date` از نوع `DATE`؛ نمایش با `Asia/Tehran`؛ تقویم شمسی فقط در UI (کتابخانهٔ تاریخ شمسی)؛ با `Clock` Adapter برای تست.

---

## CLARIFY-2026-11-16 — تصمیم‌های شفاف‌سازی بخش ۶ سند spec

**وضعیت:** تأییدشده توسط Hadi — ۲۰۲۶-۱۱-۱۶ («Use your recommendation»)

فرض‌های §۶ `spec.md` که تأیید نشده بودند، با پیشنهادهای بررسی شفاف‌سازی (C1 تا C5) تأیید شدند:

- **C1:** روش‌های تقسیم `SHARES` و `EXACT` در نسخهٔ اول وجود دارند (در کنار `EQUAL`، `PERCENT`، `ITEMIZED`).
- **C2:** حداقل طول رمز ۸ کاراکتر است؛ Hash با Argon2id (هم‌راستا با ADR-001).
- **C3:** `expense_date` حداکثر تا ۱ روز بعد از امروز مجاز است؛ تاریخ دورتر خطاست.
- **C4:** سقف‌ها: حداکثر ۵۰ عضو در هر گروه؛ حداکثر ۱۰۰ ردیف آیتم در هر هزینه؛ یادداشت حداکثر ۵۰۰ کاراکتر.
- **C5:** در تعدیل‌های آیتمی از هر نوع حداکثر یکی در هر هزینه وجود دارد؛ و مبنای توزیع `PROPORTIONAL` برای سرویس/مالیات/انعام، سهم خالص هر عضو پس از تخفیف است (همان‌طور که در مثال §۴٫۳ قواعد مالی استفاده شده).

فرض §۶٫۲ (UI فقط تومان، ساختار آمادهٔ چندارزی) از قبل با قانون اساسی و §۴ سند spec تثبیت شده بود و جزو این شفاف‌سازی نبود.

## DEC-2026-11-16-A — تعویق انتخاب Provider هوش مصنوعی (فاز ۸)

**وضعیت:** تصمیم Hadi — ۲۰۲۶-۱۱-۱۶

فعلاً از AI API صرف‌نظر می‌شود («skip ai api for now»). انتخاب Provider‏ AI/OCR برای فاز ۸ (تسک T8.5) تا اطلاع بعدی به تعویق می‌افتد؛ فیچر 007 (اسکن رسید) بدون Provider واقعی شروع نمی‌شود و ثبت دستی هزینه همیشه مسیر اصلی می‌ماند. زمان‌بندی فازهای ۰ تا ۷ و ۹ تحت تأثیر نیست.

## DEC-2026-11-16-B — تأیید حساب Mailjet

**وضعیت:** باز — نیازمند اقدام مشترک

حساب Mailjet نیاز به تأیید (Verification) دارد و Hadi برای انجام آن کمک خواسته است. این کار پیش از تست Deliverability فاز ۱ (تسک T1.9) انجام می‌شود؛ جزئیات وضعیت فعلی حساب (ایمیل حساب، مرحلهٔ تأیید باقی‌مانده: آدرس فرستنده/دامنه یا مدارک) هنگام شروع فاز ۱ از Hadi گرفته می‌شود. هیچ API Key یا رمزی در چت یا مخزن ثبت نمی‌شود.

> **به‌روزشده (۲۰۲۶-۱۱-۱۷):** فعال‌سازی حساب Mailjet دو بار رد شد؛ Provider زنده Production به SendPulse تغییر کرد (ADR-002) و T1.9 با SendPulse گذشت. این تصمیم باقی می‌ماند مگر ADR-002 به‌روز شود.

## DEC-2026-11-16-C — مدت اعتبار لینک ثبت‌نام: ۳۰ دقیقه

**وضعیت:** تصمیم Hadi — ۲۰۲۶-۱۱-۱۶

بین `spec.md` §۵٫۱ (لینک ثبت‌نام ۳۰ دقیقه) و `plan.md` §۵ (توکن تأیید ایمیل ۲۴ ساعت) ناسازگاری بود؛ در فاز ۱ موقتاً ۲۴ ساعت پیاده شد. تصمیم نهایی: **لینک ثبت‌نام ۳۰ دقیقه** معتبر است (spec مرجع است). بازیابی رمز ۱ ساعت و دعوت عضویت ۷ روز بدون تغییر می‌مانند. تغییر TTL در کد و تست‌ها همراه فاز ۲ اعمال می‌شود.

## DEC-2026-11-17-A — غیرفعال‌سازی عضو دارای بالانس غیرصفر ممنوع است

**وضعیت:** تصمیم Hadi — ۲۰۲۶-۱۱-۱۷

جملهٔ `spec.md` §۲ («عضو دارای بالانس غیرصفر فقط غیرفعال می‌شود؛ حذف از لیست ممنوع») دو خوانش داشت. تصمیم نهایی: **تا وقتی بالانس عضو صفر نشده، غیرفعال‌سازی او ممنوع است** (`422 MEMBER_HAS_BALANCE`) — همان رفتاری که در فاز ۴ پیاده شد. بخش دیگر جمله بدون تغییر برقرار است: عضو دارای سابقهٔ مالی هرگز Hard Delete نمی‌شود و از فهرست/تاریخچه حذف نمی‌شود.

## DEC-2026-11-17-B — جهت بازطراحی UI: گزینهٔ A «دنگِ صیقلی»

**وضعیت:** تصمیم Hadi — ۲۰۲۶-۱۱-۱۷

UI redesign direction A «دنگِ صیقلی» chosen by Hadi on 2026-11-17, with two ideas borrowed from direction B: personal balance summary card (R2) and always-visible live split preview (R3).

## DEC-2026-11-17-C — هویت بصری: «کاشی» (Tilework)

**وضعیت:** تصمیم Hadi — ۲۰۲۶-۱۱-۱۷

Visual identity «کاشی» (Tilework) chosen by Hadi on 2026-11-17, from the three identity concepts previewed in the `dong-theme-concepts` artifact (شبِ فیروزه / کاشی / سادگی). The khatam tilework pattern — true eight-pointed-star lattice geometry with brass inlay rules over a deep lapis ground, two-tier diamond frieze, and the Shamsa medallion — was refined through two further passes at Hadi's request and approved by him as-is ("That's the masterpiece"). Applied across the app in Redesign R5: header frieze band, ghosted lattice under content, balance-card corner star, Shamsa empty states + landing hero, crafted double-border primary buttons, brass tokens, and a khatam-star PWA icon. Brass is a decorative accent only, never body text; the R1 WCAG AA contrast verification must stay green.

**Rollback note (2026-11-17):** After seeing R5 live, Hadi said "Don't like it" and asked for a rollback. R5 was reverted and the app returned to the pre-R5 design (the fixes release). This decision is kept as history; the «کاشی» identity is not in effect.

## GATE-2026-11-17 — عبور از دروازهٔ مالی (Financial Gate)

**وضعیت:** تأییدشده توسط Hadi — ۲۰۲۶-۱۱-۱۷

دروازهٔ مالی قانون اساسی (P8) پاس شد: فازهای ۳ تا ۶ کامل‌اند و همهٔ تست‌های مالی (از جمله Property-Based) سبز هستند — شواهد در چک‌لیست دروازهٔ `PHASE5-REPORT.md` (پوشش ۱۰۰٪ ماژول مالی، ۱۴۵ تست در دامنهٔ مالی، همهٔ مثال‌های طلایی قواعد مالی بازتولیدشده). با این تأیید، فاز ۷ (هزینهٔ آیتمی، فیچر 006) مجاز است. دو ملاحظهٔ بازِ غیرمسدودکننده در گزارش ثبت شده‌اند: Testcontainers به‌علت نبود Docker روی VM اجرا نشده (همان تست‌ها روی PostgreSQL واقعی محلی اجرا شده‌اند) و سناریوهای E2E پلی‌ورایت ۶–۷ هنوز پیاده نشده‌اند.

## DEC-2026-11-18-A — Router auth: one email entry, immediate registration, no verification email

**Status:** Hadi's decision — 2026-11-18

Auth entry is a single router: the user enters their email; if an account with that email exists they continue to password login, and if not they go to create-account (display name + password) and the account is created IMMEDIATELY with a session — no verification email is sent at all. Endpoints: `POST /api/v1/auth/lookup` → `{exists}`, `POST /api/v1/auth/register` → user + session cookie (201; duplicate email → 409 `EMAIL_TAKEN`).

The two-step email-link registration (`register/request` → emailed link → `register/complete`) is retired, and with it the registration email template and the invite-token embedding in the completion link built for the seamless invite flow. DEC-2026-11-16-C (30-minute registration link) is superseded for registration; password reset keeps its 1-hour emailed link and membership invitations keep 7 days, both unchanged. The one-time token service itself stays (reset + invitations use it).

Hadi was told and accepted the trade-offs: the lookup reveals whether an email has an account (email-existence is public by design), and account emails are unverified (`users.email_verified_at` stays NULL for new accounts) — password reset by email remains the recovery path. Both new endpoints are rate-limited per IP (lookup comparable to login; register like the old register limit).

Invite integration: the accept page's logged-out doors route into the unified entry with the invited email pre-filled and the invite carried by the `?invite=` parameter / `next` return / pending-invite fallback (the deleted email-link carry is gone); after login OR registration the user returns to `/accept-invite?token=…`, which auto-joins as before.

## DEC-2026-11-18-B — Groups home redesign: Direction B «داشبورد پول» (Money-First Dashboard)

**Status:** Hadi's decision — 2026-11-18

The groups home (/app) is redesigned as Direction B «داشبورد پول», chosen by Hadi from the three directions previewed in the `dong-groups-home-previews` artifact (A «کارت‌های زنده» live cards / B «داشبورد پول» money-first dashboard / C «لیست تمیز» clean compact list). The home is money-first: a summary card on top shows the user's net position across all groups («در مجموع: +X تومان طلبکارید») with a طلب/بدهی breakdown; below it, live group cards carry the member avatar stack + count, the user's own balance pill per group, and the last expense with its Jalali date. Group creation leaves the page: the permanent create-group form card is removed and «+ ساخت گروه جدید» opens the same form in a dialog (the add-expense modal pattern).

API: `GET /api/v1/groups` grows additively — each group also returns `member_count` (ACTIVE members), `my_balance` (the caller's computed balance, integer Toman as a string), `last_expense` ({ description, expense_date } of the most recent non-deleted expense, or null), and `members_preview` (first 4 ACTIVE members for the avatar stack). All extras are fetched with grouped queries across the caller's groups (no per-group loops) and balances reuse the balances aggregation + finance `computeBalances` — computed, never stored (P4). Existing fields and consumers are unchanged.

## DEC-2026-11-18-C — Steal features: T3 Action Dock + A1 Timeline activity feed

**Status:** Hadi's decision — 2026-11-18

From the competitor comparison's steal list, Hadi picked 1 (sticky totals bar) and 3 (activity feed), then chose the concrete variants from the `dong-totals-bar-activity-feed-previews` artifact (4 variants of each): **T3 «The Action Dock — داک عملیات»** for the totals bar and **A1 «The Timeline — تایم‌لاین»** for the activity feed. Hadi's standing instruction applies: new icons come from the real Lucide library (lucide-react), never hand-drawn SVG paths.

T3: a sticky dock pinned to the bottom of the group page with the group expenses total (Σ of non-deleted expense totals; settlements excluded), the caller's own share total (Σ of their expense_splits), and the primary «ثبت هزینه» button opening the existing AddExpenseDialog. The dock REPLACES the mid-page «ثبت هزینه» button (Fixes 2026-11-17) as the single primary add-expense entry point. Totals are server-side SQL aggregates (`GET /api/v1/groups/{id}/totals`), never client-computed, never stored.

A1: a new «فعالیت» group tab (`?tab=activity`) rendering the group's events as a vertical timeline (Lucide icon dots, Jalali timestamps, actor avatar, amounts) from `GET /api/v1/groups/{id}/activity` (cursor pagination). The feed's data source is `audit_events` joined back to the source rows (expenses/settlements/members) for display fields the thin audit summary lacks; event types: expense created/updated/deleted, settlement created/voided, member claimed/added.
