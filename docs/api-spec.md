# دنگ / Dong — API Specification (نسخه ۱٫۰)

پایه: `/api/v1`. JSON. احراز هویت با کوکی Session. همهٔ مسیرهای گروه نیاز به عضویت فعال دارند.

## قراردادهای عمومی
- **Idempotency:** عملیات نوشتنی مالی (`POST /expenses`، `PUT /expenses/{id}`، `DELETE /expenses/{id}`، `POST /settlements`، `POST /settlements/{id}/void`) هدر `Idempotency-Key` (UUID) می‌خواهند؛ نبودن آن ← `400 VALIDATION_FAILED`. تکرار همان درخواست همان پاسخ را برمی‌گرداند و بدنهٔ متفاوت با همان کلید ← `409 IDEMPOTENCY_KEY_REUSED`.
- **Optimistic Locking:** `PUT /expenses/{id}` باید `expected_version` داشته باشد؛ ناسازگاری ← `409 VERSION_CONFLICT`.
- **مبالغ:** همیشه عدد صحیح تومان (در JSON به‌صورت `number` تا سقف مجاز؛ در صورت نیاز آینده `string`). درصد تعدیل‌ها به‌صورت `value_permille`.
- **تاریخ:** `expense_date` فرمت `YYYY-MM-DD` میلادی (تبدیل شمسی در UI). زمان‌های دقیق ISO-8601 UTC.
- **Pagination:** `?limit=` (پیش‌فرض ۲۰، حداکثر ۱۰۰) و `?cursor=`؛ پاسخ شامل `next_cursor`.
- **خطا:** `{ "error": { "code", "message", "fields?", "request_id" } }`.
- **Rate Limit:** `429 RATE_LIMITED` با `Retry-After`.
- **Auth:** احراز هویت با Auth داخلی، Session دیتابیسی، Argon2id و Tokenهای یک‌بارمصرف Hash‌شده انجام می‌شود؛ Session فقط به‌صورت Hash ذخیره می‌شود.

## Auth
| Method | Path | توضیح |
|---|---|---|
| POST | `/auth/lookup` | `email` ← `{exists}` — مسیریابی ورود/ثبت‌نام (DEC-2026-11-18-A) |
| POST | `/auth/register` | `email`, `display_name`, `password` — ساخت فوری حساب + Session (بدون ایمیل تأیید)؛ ایمیل تکراری ← `409 EMAIL_TAKEN` |
| POST | `/auth/login` | `email`, `password` |
| POST | `/auth/password/forgot` | ارسال لینک بازیابی |
| POST | `/auth/password/reset` | `token`, `password` |
| POST | `/auth/logout` | خروج از این دستگاه |
| POST | `/auth/logout-all` | خروج از همهٔ دستگاه‌ها |
| GET | `/me` | پروفایل |

## Groups و Members
| Method | Path | نقش |
|---|---|---|
| POST | `/groups` | هر کاربر |
| GET | `/groups` | هر کاربر |
| GET/PATCH | `/groups/{id}` | عضو / Admin+ |
| DELETE | `/groups/{id}` | Owner |
| GET | `/groups/{id}/members` | عضو |
| POST | `/groups/{id}/members` | Admin+ (مهمان با `display_name`) |
| POST | `/groups/{id}/members/{mid}/invite` | Admin+ (`email`) |
| POST | `/invitations/accept` | کاربر لاگین‌شده (`token`) |
| POST | `/groups/{id}/members/{mid}/deactivate` | Admin+ |
| PUT | `/groups/{id}/members/{mid}/role` | Owner |
| POST | `/groups/{id}/transfer-ownership` | Owner |
| GET/POST | `/groups/{id}/categories` | عضو / Admin+ |
| POST | `/groups/{id}/categories/{cid}/archive` | Admin+ |

## Expenses
| Method | Path | توضیح |
|---|---|---|
| POST | `/groups/{id}/expenses` | ثبت (`Idempotency-Key`) |
| GET | `/groups/{id}/expenses` | فیلتر: `from`, `to`, `category_id`, `member_id`, `include_deleted` (فقط Admin+) |
| GET | `/groups/{id}/expenses/{eid}` | جزئیات + پرداخت‌کنندگان + سهم‌ها |
| PUT | `/groups/{id}/expenses/{eid}` | ویرایش (`expected_version`, `Idempotency-Key`) |
| DELETE | `/groups/{id}/expenses/{eid}` | حذف نرم؛ نیازمند `Idempotency-Key` |
| GET | `/groups/{id}/expenses/{eid}/versions` | تاریخچهٔ ویرایش |
| POST | `/groups/{id}/expenses/preview` | محاسبهٔ پیش‌نمایش سهم‌ها بدون ذخیره |

نمونهٔ ثبت هزینهٔ آیتمی:
```json
{
  "description": "شام",
  "expense_date": "2026-11-16",
  "category_id": "…",
  "split_method": "ITEMIZED",
  "payers": [{ "member_id": "A", "amount": 574040 }],
  "items": [
    { "name": "پیتزا", "line_total": 300000, "quantity": 1,
      "assignments": [{ "member_id": "A", "weight": 1 }, { "member_id": "B", "weight": 1 }, { "member_id": "C", "weight": 1 }] },
    { "name": "سالاد", "line_total": 150000, "assignments": [{ "member_id": "A", "weight": 1 }] },
    { "name": "نوشیدنی", "line_total": 90000,
      "assignments": [{ "member_id": "B", "weight": 1 }, { "member_id": "C", "weight": 1 }] }
  ],
  "adjustments": [
    { "type": "DISCOUNT", "mode": "PERCENT", "value_permille": 100, "split_type": "PROPORTIONAL" },
    { "type": "SERVICE",  "mode": "PERCENT", "value_permille": 50,  "split_type": "PROPORTIONAL" },
    { "type": "TAX",      "mode": "PERCENT", "value_permille": 90,  "split_type": "PROPORTIONAL" },
    { "type": "TIP",      "mode": "FIXED",   "value": 20000,        "split_type": "EQUAL" }
  ]
}
```
پاسخ شامل `total_amount: 574040` و `splits` با مقادیر ۲۶۳۱۶۷ / ۱۵۵۴۳۷ / ۱۵۵۴۳۶ است (مثال `financial-rules.md` بخش ۴٫۳).

## Balances و Settlements
| Method | Path | توضیح |
|---|---|---|
| GET | `/groups/{id}/balances` | بالانس هر عضو + جمع (باید ۰ باشد) |
| GET | `/groups/{id}/totals` | جمع هزینه‌های حذف‌نشدهٔ گروه + جمع سهم کاربر (داک عملیات T3؛ تسویه‌ها حساب نمی‌شوند) |
| GET | `/groups/{id}/activity?limit=&cursor=` | فید فعالیت گروه (تایم‌لاین A1): رویدادهای هزینه/تسویه/عضویت، تازه‌ترین اول، صفحه‌بندی کرسری |
| GET | `/groups/{id}/settlement-suggestions` | پیشنهاد نمایشی (Simplify Debts) |
| POST | `/groups/{id}/settlements` | ثبت (`Idempotency-Key`) |
| GET | `/groups/{id}/settlements` | فهرست |
| POST | `/groups/{id}/settlements/{sid}/void` | لغو با `reason` (`Idempotency-Key`) |

## Receipts (فاز ۸)
| Method | Path | توضیح |
|---|---|---|
| POST | `/groups/{id}/receipts` | آپلود تصویر (multipart) ← `job_id` |
| GET | `/receipts/jobs/{jid}` | وضعیت و پیش‌نویس هزینه |
| GET | `/receipts/{rid}/file` | دریافت فایل (فقط اعضای گروه) |

## Notifications و Reports (فاز ۹)
| Method | Path |
|---|---|
| GET | `/notifications` (و `POST /notifications/read`) |
| GET/PUT | `/notification-preferences` |
| GET | `/groups/{id}/reports/monthly?year=&month=` (ماه شمسی) |
| GET | `/groups/{id}/reports/export.csv?year=&month=` |

## مجوزها
هر Endpoint باید در تست مجوز (`test-plan.md`) با ماتریس نقش‌ها (`spec.md` بخش ۲) پوشش داده شود، شامل «کاربر غیرعضو» و «عضو غیرفعال».
