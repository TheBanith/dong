# Feature 003 — Simple Expense Engine (هستهٔ هزینهٔ ساده)

- **منبع:** `docs/spec.md` بخش EXP + `docs/financial-rules.md` §۲، ۳، ۵، ۹، ۱۰، ۱۱ + `docs/tasks.md` فاز ۳ · **وضعیت:** پیش‌نویس استخراج‌شده؛ plan/tasks تولید نشده‌اند.
- **وابستگی:** 002. **قلب مالی پروژه** — مشمول Gate مالی (همراه 004 و 005).

## هدف و چرا
ثبت هزینهٔ مشترک با تقسیم درستِ تا آخرین تومان، به‌صورت قطعی و تکرارپذیر، فقط سمت سرور و فقط در ماژول `finance` (اصول P1 و P2). هر خطای گردکردن در این فیچر یعنی پول واقعیِ آدم‌ها اشتباه حساب می‌شود؛ به همین دلیل TDD و Property-based test اجباری است.

## دامنه
**داخل:** ثبت هزینه (توضیح، مبلغ کل، `expense_date`، دسته، یادداشت، پرداخت‌کننده‌ها، روش تقسیم)؛ روش‌های `EQUAL`، `SHARES`، `PERCENT`، `EXACT`؛ چند پرداخت‌کننده با مبلغ دستی (فقط مجموع اعتبارسنجی می‌شود)؛ تقسیم با Largest Remainder (تعیین‌گر، تساوی با `member_id` صعودی)؛ پیش‌نمایش تقسیم بدون ذخیره؛ ویرایش با Optimistic Locking و نسخه‌گذاری در `EXPENSE_VERSIONS` + نمایش تاریخچه؛ حذف نرم؛ سقف مبلغ (پیش‌فرض ۱۰۰ میلیون تومان، بدون نمایش عدد در UI، خطای عمومی `AMOUNT_NOT_ALLOWED`)؛ ثبت/ویرایش/حذف با `Idempotency-Key`.
**خارج:** هزینهٔ آیتمی و تعدیل‌ها (فیچر 006)؛ بالانس (004)؛ Settlement (005).

## نیازمندی‌ها (از سند مادر)
- EXP-1: فیلدهای هزینه و `expense_date` (روز شمسی در UI، ذخیره `DATE`).
- EXP-2: روش‌های تقسیم بالا؛ جزئیات در financial-rules §۳.
- EXP-3: چند پرداخت‌کننده؛ `Σ paid = total` فقط اعتبارسنجی.
- EXP-6: ویرایش با `expected_version`؛ نسخهٔ قبل در EXPENSE_VERSIONS؛ خطای `409 VERSION_CONFLICT`.
- EXP-7: حذف نرم؛ حذف‌شده در لیست پیش‌فرض نیست (Admin/Owner با فیلتر می‌بینند).
- EXP-8: سقف مبلغ Config؛ پیام خطای عمومی.
- EXP-9: Idempotency-Key روی ثبت و ویرایش (و حذف، طبق api-spec).

## موجودیت‌ها و قیدها
`expenses`، `expense_payers`، `expense_splits`، `expense_versions` — FK ترکیبی `(member_id, group_id)`؛ Constraint Trigger معوق برای `Σ amount = total` و `Σ share = total` در Commit (ADR-006).

## قراردادها
`docs/api-spec.md` بخش Expenses (شامل `POST /expenses/preview`).

## معیار پذیرش
مطابق فاز ۳: تست واحد + Property (خاصیت‌های ۱–۴ و ۹ تست‌پلن) سبز؛ تست قیدها، Concurrency و Idempotency سبز؛ E2E سناریوهای ۳ و ۵.

## شفاف‌سازی — حل‌شده ۲۰۲۶-۱۱-۱۶ (CLARIFY-2026-11-16 در docs/DECISIONS.md)
- C1: وجود روش‌های `SHARES` و `EXACT` در نسخهٔ اول (فرض §۶ سند مادر).
- C3: مجاز بودن `expense_date` تا ۱ روز بعد از امروز (فرض §۶).
- C4 (بخشی): سقف یادداشت ۵۰۰ کاراکتر (فرض §۶).
