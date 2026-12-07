# Tasks (نسخه ۱٫۰)

راهنما: `[P]` = قابل‌اجرا موازی با تسک‌های هم‌فاز. هر فاز با «معیار پذیرش» بسته می‌شود. فاز بعدی فقط پس از سبز شدن فاز قبل شروع می‌شود. **Gate مالی** پایان فاز ۶ است.

## فاز ۰ — راه‌اندازی و استانداردها
- T0.1 ساخت پروژه Next.js + TypeScript (Strict)، ESLint، Prettier، ساختار پوشه‌ها طبق `plan.md`.
- T0.2 [P] Docker Compose (app، worker، postgres، proxy) و `.env.example`؛ Dockerfile خروجی `standalone`.
- T0.3 [P] Drizzle، اتصال Postgres، اولین Migration خالی؛ ساختار `db/migrations` برای SQL دستی.
- T0.4 [P] Vitest، fast-check، Testcontainers؛ CI (Lint، Type-check، Test، Build).
- T0.5 [P] Tailwind با RTL، فونت فارسی محلی، فایل ترجمهٔ فارسی، ارقام فارسی، Layout پایه PWA (manifest، Service Worker پایه بدون ذخیرهٔ دادهٔ مالی).
- T0.6 ساخت `Clock` Adapter، قالب خطا، لاگ ساخت‌یافته با `request_id`، `/api/health`.
- T0.7 آزمایش RLS (ADR-007) و ثبت نتیجه در `DECISIONS.md`.
- T0.8 اسکریپت بکاپ `pg_dump` و تست Restore روی محیط توسعه.
**معیار پذیرش:** `docker compose up` اپ خالی را بالا می‌آورد؛ CI سبز؛ `DECISIONS.md` ایجاد شده؛ نتیجهٔ RLS ثبت شده.

## فاز ۱ — احراز هویت و کاربران
- T1.1 Migration: `users`، `auth_tokens`، `sessions`، `currencies` (Seed: IRR/Toman)، `idempotency_keys` و `email_outbox`.
- T1.2 پیاده‌سازی Auth داخلی طبق ADR-001 (تأییدشده در `DECISIONS.md`).
- T1.3 ثبت‌نام فوری (DEC-2026-11-18-A): `/auth/lookup` برای مسیریابی + `/auth/register` برای ساخت فوری حساب + Session (بدون ایمیل تأیید؛ رمز Argon2id).
- T1.4 ورود، خروج، «خروج از همهٔ دستگاه‌ها»، فراموشی/بازنشانی رمز.
- T1.5 [P] SendPulse Adapter (SMTP Service API) + Outbox + Worker + قالب ایمیل فارسی؛ `FakeEmailAdapter` برای تست. (Adapter Mailjet نیز ساخته شده به‌عنوان جایگزین؛ ۲۰۲۶-۱۱-۱۷ — ADR-002.)
- T1.6 [P] Rate Limiting روی لینک، ورود و بازنشانی.
- T1.7 Middleware Idempotency (ADR-008) + Cron پاک‌سازی ۲۴ ساعته.
- T1.8 [P] صفحات UI: ثبت‌نام، ورود، تنظیم رمز، پروفایل.
- T1.9 تست اتصال و Deliverability از محیط اجرا؛ ثبت نتیجه در `DECISIONS.md`. (انجام‌شده با SendPulse از سرور Production، ۲۰۲۶-۱۱-۱۷ — Addendum در `PHASE10-DEPLOY-REPORT.md`.)
**معیار پذیرش:** تست‌های Auth و Rate Limit و انقضای توکن سبز؛ رمز در هیچ ایمیل/لاگی نیست؛ E2E سناریوی ۱.

## فاز ۲ — گروه‌ها و اعضا
- T2.1 Migration: `groups`، `group_members`، `invitations`، `categories` (Seed دسته‌های پیش‌فرض)، `audit_events`.
- T2.2 سرویس گروه: ساخت، ویرایش، حذف (Owner)، انتقال مالکیت.
- T2.3 اعضا: افزودن مهمان، غیرفعال‌کردن (با قاعدهٔ بالانس ← پس از فاز ۴ تکمیل می‌شود)، نقش‌ها.
- T2.4 دعوت و Claim روی همان `member_id`؛ توکن یک‌بارمصرف ۷ روزه.
- T2.5 دسته‌بندی: پیش‌فرض + سفارشی (Admin/Owner) + بایگانی.
- T2.6 Middleware مجوز بر اساس ماتریس `spec.md`؛ تمام Queryها Scope به عضویت.
- T2.7 [P] ثبت رویدادهای Audit.
- T2.8 [P] UI: فهرست گروه‌ها، صفحهٔ اعضا، دعوت.
**معیار پذیرش:** تست مجوز جدولی گروه/عضو سبز؛ تست Claim؛ ایمیل اعضا در هیچ پاسخی نیست؛ E2E سناریوی ۲.

## فاز ۳ — Expense Engine (هزینهٔ ساده)
- T3.1 **تست‌های** `splitLargestRemainder` و `computeSimpleSplit` (بخش‌های ۲ و ۳ `test-plan.md`) ← سپس پیاده‌سازی `finance`.
- T3.2 Property-testهای ۱ تا ۴ و ۹.
- T3.3 Migration: `expenses`، `expense_payers`، `expense_splits`، `expense_versions` + FK ترکیبی + CHECKها.
- T3.4 Constraint Trigger (SQL دستی) برای جمع پرداخت‌ها و سهم‌ها + تست‌های Integration آن.
- T3.5 سرویس ثبت هزینه: اعتبارسنجی Zod، سقف مبلغ، Transaction، Audit، Idempotency.
- T3.6 ویرایش با Optimistic Locking و نسخه‌گذاری؛ حذف نرم؛ فهرست و Pagination.
- T3.7 Endpoint پیش‌نمایش `POST /expenses/preview`.
- T3.8 [P] UI: فرم هزینهٔ ساده (انتخاب پرداخت‌کننده‌ها و روش تقسیم)، لیست، جزئیات، تاریخچهٔ ویرایش، تاریخ شمسی، ورودی ارقام فارسی.
**معیار پذیرش:** تست‌های واحد و Property سبز؛ تست‌های قید و Concurrency و Idempotency سبز؛ سقف مبلغ بدون نمایش در UI؛ E2E سناریوی ۳ و ۵.

## فاز ۴ — محاسبهٔ بالانس
- T4.1 تست‌های `computeBalances` (شامل حذف نرم و Settlement) ← پیاده‌سازی.
- T4.2 Property-test «مجموع بالانس‌ها = ۰».
- T4.3 Endpoint `/balances`؛ تکمیل قاعدهٔ «عضو دارای بالانس غیرصفر فقط غیرفعال می‌شود».
- T4.4 [P] UI: صفحهٔ بالانس‌ها.
**معیار پذیرش:** Property سبز؛ بالانس‌ها هرگز ذخیره نمی‌شوند؛ زمان محاسبهٔ ۱۰۰۰ هزینه زیر ۳۰۰ms.

## فاز ۵ — Settlements
- T5.1 Migration `settlements` + CHECKها.
- T5.2 ثبت Settlement با Idempotency؛ ویرایش‌ناپذیر؛ لغو با دلیل؛ Audit.
- T5.3 بروزرسانی بالانس با Settlement؛ پشتیبانی مبلغ بیش از بدهی.
- T5.4 [P] UI: ثبت، فهرست، لغو، هشدار مبلغ بیش از بدهی.
**معیار پذیرش:** تست‌های Integration Settlement؛ Property بالانس با Settlement؛ E2E سناریوی ۶.

## فاز ۶ — Simplify Debts
- T6.1 تست و پیاده‌سازی `suggestSettlements` (Deterministic).
- T6.2 Endpoint `/settlement-suggestions` (فقط نمایشی).
- T6.3 [P] UI: صفحهٔ پیشنهاد تسویه، با دکمهٔ «ثبت به‌عنوان Settlement» که فرم Settlement را پر می‌کند.
**معیار پذیرش:** Property ۸ سبز؛ E2E سناریوی ۷.

### ⛔ Gate مالی
اجرای کامل `test-plan.md` بخش ۸: پوشش شاخه‌ای `finance` ۱۰۰٪؛ Property-testها با ۱۰۰۰ اجرا؛ تست‌های قید DB، Idempotency و Concurrency؛ بازبینی دستی مثال‌های `financial-rules.md`. **تا رد نشدن Gate، فاز ۷ شروع نمی‌شود.**

## فاز ۷ — هزینهٔ آیتمی
- T7.1 تست‌ها (مثال بخش ۴٫۳، Fallback، تخفیف‌ها، درصد اعشاری) ← پیاده‌سازی `computeItemized`.
- T7.2 Property ۶.
- T7.3 Migration: `expense_items`، `item_assignments`، `expense_adjustments`؛ توسعهٔ Constraint Trigger برای هزینهٔ آیتمی.
- T7.4 توسعهٔ سرویس و API (`ITEMIZED`، پیش‌نمایش).
- T7.5 [P] UI: فرم آیتمی (ردیف‌ها، وزن تخصیص، تیک مالیات/سرویس/انعام/تخفیف با پرسش درصد/مبلغ و نوع تقسیم).
**معیار پذیرش:** خروجی دقیقاً مطابق مثال سند؛ E2E سناریوی ۴.

## فاز ۸ — اسکن رسید با AI
- T8.1 Migration: `receipt_files`، `receipt_scan_jobs`.
- T8.2 Storage Adapter (LocalFs/S3)، آپلود با محدودیت نوع/حجم، کنترل دسترسی فایل.
- T8.3 AI Adapter + Zod برای خروجی؛ نرمال‌سازی ارقام فارسی؛ تبدیل واحد با تأیید کاربر.
- T8.4 Job ناهمزمان (pg-boss) با تلاش مجدد، وضعیت‌ها، محدودیت ۲۰ اسکن در روز.
- T8.5 تصمیم Provider/OCR (در دسترس از ایران) و ثبت در `DECISIONS.md`.
- T8.6 [P] UI: آپلود، وضعیت پردازش، پیش‌نویس قابل‌ویرایش با علامت فیلدهای مشکوک، هشدار حریم خصوصی.
- T8.7 Job حذف فایل ۳۰ روز پس از حذف هزینه.
**معیار پذیرش:** با Adapter جعلی E2E سناریوی ۸؛ هیچ هزینه‌ای بدون تأیید کاربر ثبت نمی‌شود؛ ثبت دستی بدون اسکن کار می‌کند.

## فاز ۹ — اعلان‌ها و گزارش‌ها
- T9.1 Migration: `notifications`، `notification_preferences`، `email_outbox` (اگر از فاز ۱ کامل نشده).
- T9.2 تولید اعلان‌های درون‌برنامه‌ای و ایمیل‌های Settlement.
- T9.3 [P] UI: زنگوله، تنظیمات اعلان.
- T9.4 گزارش ماهانه (ماه شمسی) و خروجی CSV با BOM.
- T9.5 [P] UI: صفحهٔ گزارش.
**معیار پذیرش:** E2E سناریوی ۹؛ CSV در Excel فارسی درست باز می‌شود.

## فاز ۱۰ — امنیت، QA و انتشار
- T10.1 مرور امنیتی: مجوزها (ماتریس کامل)، Rate Limit، هدرها، CSRF، لاگ‌ها.
- T10.2 تست بار سبک و بهینه‌سازی Queryهای بالانس/گزارش.
- T10.3 اجرای کامل E2E موبایل/دسکتاپ؛ بررسی RTL و دسترس‌پذیری.
- T10.4 استقرار روی سرور ایران، TLS، بکاپ خودکار و Restore آزمایشی، هشدارها.
- T10.5 Dark Mode (اختیاری)، مستندات راهبری (`README.md`، Runbook بکاپ/Restore).
**معیار پذیرش:** چک‌لیست انتشار کامل؛ Restore موفق؛ هیچ مورد باز با اولویت بالا باقی نمانده.
