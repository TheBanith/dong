# دنگ / Dong — Technical Plan (نسخه ۱٫۰)

وابسته به: `constitution.md`، `spec.md`، `financial-rules.md`. این سند جایگزین «طراحی فنی ۰٫۲» است.

## ۱. معماری
Monolith ماژولار روی یک سرور شخصی در ایران با Docker Compose. بدون Microservice.

```
کاربر (PWA موبایل/دسکتاپ)
        │  HTTPS
   Reverse Proxy (Caddy یا Nginx)
        │
   ┌────┴───────────────┐
   │ app  (Next.js)     │  UI + API (Route Handlers) + منطق دامنه
   │ worker (همان کد)   │  Jobs: ایمیل، اسکن رسید، پاک‌سازی
   └────┬───────┬───────┘
        │       │
   PostgreSQL   Object Storage (Adapter: فایل‌سیستم محلی یا MinIO سازگار با S3)
```

اصل: همهٔ عملیات مالی فقط در سرور. مرورگر فقط درخواست می‌فرستد.

## ۲. Stack
| بخش | انتخاب | توضیح |
|---|---|---|
| Framework | Next.js + TypeScript | UI و API در یک پروژه؛ خروجی `standalone` برای Docker |
| دیتابیس | PostgreSQL | یکپارچگی مالی، Trigger، RLS |
| ORM | Drizzle | Schema و Migration؛ قیدهای پیشرفته با Migration دستی SQL |
| UI | Tailwind CSS + RTL | فونت فارسی محلی (بدون CDN خارجی) |
| Validation | Zod | در مرز API و در Adapterها |
| Jobs | pg-boss (صف روی Postgres) | بدون نیاز به Redis؛ ایمیل، اسکن، Cron |
| Auth | Auth داخلی | Session دیتابیسی، Argon2id و Tokenهای یک‌بارمصرف Hash‌شده |
| Storage | Adapter | `LocalFs` یا `S3` (MinIO) |
| Email | SendPulse SMTP Service API از طریق Adapter (Mailjet به‌عنوان جایگزین؛ ۲۰۲۶-۱۱-۱۷) | ارسال غیرهمزمان با Outbox و Worker؛ `FakeEmailAdapter` برای تست |
| AI Receipt | Adapter | OCR/LLM؛ انتخاب نهایی در فاز ۸ |
| Tests | Vitest + fast-check + Playwright | Integration با PostgreSQL واقعی (Testcontainers) |
| Deploy | Docker Compose | سرویس‌ها: `app`، `worker`، `postgres`، `proxy` (و `minio` اختیاری) |

هیچ وابستگی زمان اجرا به CDN یا سرویس خارجی (فونت، آیکون، اسکریپت) نباید وجود داشته باشد؛ همه Self-hosted.

## ۲.۱ ساختار پوشه‌ها
```
shared-expenses/
├── docs/ (constitution، spec، plan، tasks، financial-rules، api-spec، test-plan، DECISIONS.md)
├── src/
│   ├── app/ ((auth)، (dashboard)، api/v1)
│   ├── modules/
│   │   ├── auth، users، groups، members
│   │   ├── expenses (service، repository، schema)
│   │   ├── settlements
│   │   ├── finance  ← تنها جای محاسبهٔ پول
│   │   ├── receipts، notifications، reports
│   ├── adapters/ (email، storage، ai، clock)
│   ├── components/، lib/، i18n/
│   ├── db/ (schema، migrations، seed)
│   └── jobs/
├── tests/ (unit، property، integration، e2e)
├── docker/ (Dockerfile، compose.yml، proxy)
└── drizzle.config.ts
```

## ۳. لایه‌بندی و قواعد وابستگی
`route handler → service → (finance | repository)`.
- Route Handler: احراز هویت، اعتبارسنجی Zod، فراخوانی Service، تبدیل خطا.
- Service: مجوزدهی (نقش‌ها)، Transaction، Audit، Idempotency.
- `finance`: توابع **خالص** (بدون I/O) روی `bigint`؛ تنها ورودی/خروجی آن انواع ساده است.
- Repository: فقط Query؛ هر Query به `group_id` و عضویت فعال کاربر محدود می‌شود.
- ماژول‌ها فقط از طریق API عمومی یکدیگر استفاده می‌کنند (بدون import عمیق).

## ۴. ماژول Finance
- توابع: `splitLargestRemainder`، `computeSimpleSplit`، `computeItemized`، `computeBalances`، `suggestSettlements`.
- نوع پول: `type Toman = bigint` با توابع کمکی؛ پارس ورودی کاربر و ارقام فارسی فقط در لایهٔ UI/Zod.
- ورودی/خروجی همه JSON-پذیر (برای Snapshot و تست).
- محدودیت: ضرب‌ها با `BigInt`؛ تبدیل به `number` فقط پس از بررسی سقف.
- پوشش تست ۱۰۰٪ شاخه‌ای + Property-based (بخش `test-plan.md`).

## ۵. تصمیم‌های معماری (ADR)

**ADR-001 — Auth داخلی.** دنگ از لایهٔ Auth داخلی استفاده می‌کند: نام کاربری = ایمیل، رمز با Argon2id، ثبت‌نام فوری بدون ایمیل تأیید (DEC-2026-11-18-A) و لینک یک‌بارمصرف فقط برای بازنشانی رمز، Session مبتنی بر دیتابیس برای «خروج از همهٔ دستگاه‌ها»، Rate Limit، ذخیرهٔ فقط Hash توکن Session و کوکی `HttpOnly`/`Secure`/`SameSite=Lax`. Auth.js استفاده نمی‌شود، چون جریان Password، Token، Logout-All و Email دنگ با این لایه شفاف‌تر و قابل‌آزمون‌تر است.

**ADR-002 — Email و Jobs.** SendPulse (SMTP Service API) Provider اصلی ایمیل تراکنشی است (از ۲۰۲۶-۱۱-۱۷؛ Mailjet دو بار فعال‌سازی را رد کرد — Adapter آن باقی مانده به‌عنوان جایگزین). ایمیل‌ها از طریق `email_outbox` و Worker ارسال می‌شوند؛ `FakeEmailAdapter` برای تست استفاده می‌شود و Domain مستقیماً به SDK خارجی وابسته نیست. `pg-boss` به‌جای Redis/Queue خارجی تا زیرساخت کم بماند.

**ADR-003 — Settlement Semantics.** `payer_member_id` به معنی پرداخت‌کننده و `receiver_member_id` به معنی دریافت‌کننده است. فرمول بالانس Settlement برابر است با `+ received − sent`.

**ADR-004 — محیط توسعه و استقرار.** فازهای اولیه روی همین دستگاه با Docker Compose و PostgreSQL اجرا می‌شوند. قبل از استفادهٔ عمومی، Production روی سرور تهیه و راه‌اندازی می‌شود.

**ADR-005 — نام محصول.** نام رسمی محصول «دنگ / Dong» است؛ `Shared Expenses` فقط توضیح فنی محصول است.

**ADR-006 — قیدهای پیشرفته.** Drizzle Trigger و Constraint Trigger تولید نمی‌کند؛ این‌ها با فایل‌های Migration SQL دستی (`db/migrations/*.sql`) نوشته می‌شوند و تست Integration مستقل دارند.

**ADR-007 — RLS.** در فاز ۰ یک آزمایش کوچک انجام می‌شود: نقش DB اپ بدون `BYPASSRLS`؛ هر Transaction با `set_config('app.user_id', ..., true)`؛ Policyها روی جدول‌های مالی بر پایهٔ عضویت. اگر پیچیدگی/کارایی قابل‌قبول بود فعال می‌شود؛ در غیر این صورت لایهٔ Query-scoping + تست مجوز جایگزین می‌ماند و تصمیم در `DECISIONS.md` ثبت می‌شود.

**ADR-008 — Idempotency.** Middleware روی عملیات نوشتنی مالی: کلید و `request_hash` ذخیره می‌شود؛ تکرار با همان درخواست ← همان پاسخ؛ کلید یکسان با درخواست متفاوت ← `409 IDEMPOTENCY_KEY_REUSED`؛ پاک‌سازی ۲۴ ساعته با Cron.

**ADR-009 — Drizzle و اتصال.** Pool معمولی `pg`/`postgres.js` روی کانتینر؛ (محدودیت Per-request مخصوص Workers اینجا اعمال نمی‌شود).

**ADR-010 — زمان.** همهٔ `timestamptz` در UTC؛ `expense_date` از نوع `DATE`؛ نمایش با `Asia/Tehran`؛ تقویم شمسی فقط در UI (کتابخانهٔ تاریخ شمسی)، با `Clock` Adapter برای تست.

## ۶. استقرار روی سرور ایران
- `docker compose` با سرویس‌ها: `proxy`، `app`، `worker`، `postgres` (حجم Volume مجزا)، `minio` (اختیاری).
- Postgres فقط روی شبکهٔ داخلی Compose در دسترس است (بدون Publish پورت). رمزها از Docker Secrets یا فایل `.env` خارج از مخزن.
- TLS در Reverse Proxy؛ روش صدور گواهی در تصمیم‌های باز است. HSTS و هدرهای امنیتی فعال.
- **بکاپ:** `pg_dump` روزانه + نگهداری ۳۰ روز + کپی خارج از سرور (ماشین یا مکان دیگر) + تست Restore ماهانه. فایل‌های رسید هم در بکاپ.
- **به‌روزرسانی:** ساخت Image در CI، Migration قبل از راه‌اندازی نسخهٔ جدید، امکان Rollback به Image قبلی (Migrationها رو به جلو و سازگار با نسخهٔ قبل).
- **مشاهده‌پذیری:** لاگ JSON با `request_id`، Endpoint سلامت `/api/health`، هشدار روی شکست Jobs.
- **ظرفیت:** اندازه‌گیری مصرف DB و دیسک؛ هشدار پر شدن دیسک.

## ۷. فازبندی Migration
| فاز | جدول‌های جدید |
|---|---|
| ۰–۱ | `users`، `sessions`، `auth_tokens`، `currencies`، `idempotency_keys`، `email_outbox` |
| ۲ | `groups`، `group_members`، `invitations`، `categories`، `audit_events` |
| ۳ | `expenses`، `expense_payers`، `expense_splits`، `expense_versions` + Constraint Triggerها |
| ۵ | `settlements` |
| ۷ | `expense_items`، `item_assignments`، `expense_adjustments` |
| ۸ | `receipt_files`، `receipt_scan_jobs` |
| ۹ | `notifications`، `notification_preferences` |

## ۸. ثبت خطاها و پاسخ
قالب یکسان: `{ "error": { "code", "message", "fields?" , "request_id" } }`. کدها از `financial-rules.md` بخش ۱۱ و کدهای عمومی (`UNAUTHENTICATED`، `FORBIDDEN`، `VALIDATION_FAILED`، `RATE_LIMITED`). پیام‌های UI فارسی و از فایل ترجمه.

## ۹. ریسک‌ها
| ریسک | کاهش |
|---|---|
| خطای گردکردن یا ناسازگاری مجموع‌ها | Property-based test + Constraint Trigger + Gate پس از فاز ۶ |
| ثبت تکراری با اینترنت ضعیف | Idempotency-Key |
| دسترسی بین‌گروهی داده | Query-scoping + FK ترکیبی + RLS (در صورت تأیید) + تست مجوز |
| تحریم/فیلتر برای سرویس‌های خارجی (ایمیل، AI) | Adapter و امکان سرویس جایگزین یا محلی |
| از دست رفتن داده | بکاپ خارج از سرور + تست Restore |
| ایمیل نرسیدن (Deliverability) | Outbox + تلاش مجدد + مانیتورینگ؛ تصمیم Provider در فاز ۱ |
| سقف مبلغ برای برخی هزینه‌ها کم است | مقدار Config؛ قابل‌تغییر بدون تغییر ساختار |
