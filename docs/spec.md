# دنگ / Dong — Specification (نسخه ۱٫۰)

وابسته به: `constitution.md` (اصول) و `financial-rules.md` (قواعد محاسبه).

## ۱. دامنهٔ نسخهٔ اول
**داخل دامنه:** ورود با ایمیل، گروه‌ها و اعضا (واقعی و مهمان)، نقش‌ها، هزینه (ساده و آیتمی با مالیات/سرویس/انعام/تخفیف)، بالانس، Settlement، پیشنهاد تسویهٔ ساده‌شده، اسکن رسید با AI (پیش‌نویس)، اعلان‌ها، گزارش ماهانه و CSV، PWA فارسی RTL.

**خارج از دامنه:** ثبت آفلاین و Sync، چند ارزی در UI، Push Notification، ایمیل خلاصهٔ دوره‌ای، خروجی PDF، حالت بدهی زوجی (غیرساده‌شده)، ادغام دستی دو عضو، دسته‌بندی سراسری قابل‌ویرایش.

## ۲. نقش‌ها و دسترسی‌ها
هر گروه دقیقاً یک **Owner** و حداقل صفر **Admin** دارد. بقیه **Member** هستند. عضو مهمان (بدون حساب) نمی‌تواند Admin شود.

| عملیات | Owner | Admin | Member |
|---|---|---|---|
| مشاهدهٔ هزینه‌ها، بالانس‌ها، Settlementها | ✓ | ✓ | ✓ |
| ثبت هزینه و Settlement | ✓ | ✓ | ✓ |
| ویرایش/حذف هزینهٔ خودش | ✓ | ✓ | ✓ |
| ویرایش/حذف هزینهٔ دیگران | ✓ | ✓ | ✗ |
| لغو Settlement خودش | ✓ | ✓ | ✓ |
| لغو Settlement دیگران | ✓ | ✓ | ✗ |
| دعوت عضو، افزودن عضو مهمان | ✓ | ✓ | ✗ |
| غیرفعال‌کردن عضو | ✓ | ✓ (نه Owner) | ✗ |
| تغییر نام و تنظیمات گروه | ✓ | ✓ | ✗ |
| ساخت دستهٔ سفارشی | ✓ | ✓ | ✗ |
| ارتقا/تنزل Admin | ✓ | ✗ | ✗ |
| انتقال مالکیت | ✓ | ✗ | ✗ |
| حذف گروه | ✓ | ✗ | ✗ |
| خروجی CSV گزارش | ✓ | ✓ | ✓ |

قواعد: Owner بدون انتقال مالکیت نمی‌تواند گروه را ترک کند. عضو دارای بالانس غیرصفر فقط غیرفعال می‌شود (حذف از لیست ممنوع)؛ عضو دارای هر سابقهٔ مالی هرگز Hard Delete نمی‌شود.

## ۳. نیازمندی‌های عملکردی

### AUTH — احراز هویت
- AUTH-1: نام کاربری = ایمیل. ثبت‌نام فوری بدون ایمیل تأیید (DEC-2026-11-18-A): ورودی واحد — `/auth/lookup` تعیین می‌کند ورود یا ثبت‌نام؛ `POST /auth/register` همان لحظه حساب + Session می‌سازد (ایمیل تکراری ← `409 EMAIL_TAKEN`).
- AUTH-2: ورود با ایمیل + رمز؛ «فراموشی رمز» با لینک یک‌بارمصرف ایمیلی.
- AUTH-3: هرگز رمز در ایمیل ارسال نمی‌شود. توکن‌ها فقط به‌صورت Hash ذخیره می‌شوند و انقضا دارند (لینک بازنشانی رمز: ۱ ساعت). چون ثبت‌نام فوری و بدون تأیید است (DEC-2026-11-18-A)، ایمیل حساب‌ها unverified می‌ماند و `/auth/lookup` عمداً لو می‌دهد آدرس حساب دارد یا نه (Rate-Limit بر پایه IP) — معامله‌ای که توسط Hadi پذیرفته شد.
- AUTH-4: Session حدود ۳۰ روز با تمدید خودکار؛ امکان «خروج از همهٔ دستگاه‌ها».
- AUTH-5: Rate Limiting روی درخواست لینک، ورود و دعوت.
- AUTH-6: ایمیل کاربران برای سایر اعضای گروه نمایش داده نمی‌شود؛ فقط نام نمایشی.

### GRP — گروه‌ها و اعضا
- GRP-1: ساخت گروه (نام، ارز = تومان). سازنده Owner است.
- GRP-2: افزودن عضو مهمان با نام نمایشی (بدون ایمیل).
- GRP-3: دعوت با ایمیل: برای مهمان موجود (Claim روی همان `member_id`) یا عضو جدید با وضعیت `invited`.
- GRP-4: لینک دعوت یک‌بارمصرف، انقضای ۷ روز. اگر منقضی شد، عضو مهمان باقی می‌ماند و فقط دعوت باطل می‌شود.
- GRP-5: Claim: ردیف `GROUP_MEMBERS` به `user_id` وصل می‌شود و `member_type` از `guest` به `registered` تغییر می‌کند؛ `member_id` تغییر نمی‌کند. اگر کاربر در آن گروه عضو دیگری دارد، Claim رد می‌شود.
- GRP-6: غیرفعال‌کردن عضو؛ عضو غیرفعال در هزینهٔ جدید شرکت نمی‌کند ولی در بالانس می‌ماند.
- GRP-7: ثبت رویدادهای نقش، دعوت و Claim در `AUDIT_EVENTS`.

### EXP — هزینه‌ها
- EXP-1: ثبت هزینه با: توضیح، مبلغ کل، `expense_date` (روز شمسی، ذخیره به‌صورت `DATE`)، دسته، یادداشت اختیاری، پرداخت‌کننده(ها)، روش تقسیم.
- EXP-2: روش‌های تقسیم: `EQUAL`، `SHARES`، `PERCENT` (درصد صحیح)، `EXACT`، `ITEMIZED` (جزئیات در `financial-rules.md`).
- EXP-3: چند پرداخت‌کننده با مبلغ دستی؛ فقط مجموع اعتبارسنجی می‌شود.
- EXP-4: هزینهٔ آیتمی: هر آیتم مبلغ ردیف (`line_total`) و تخصیص با وزن صحیح دارد؛ `quantity` اطلاعاتی است.
- EXP-5: تعدیل‌های اختیاری مالیات، سرویس، انعام، تخفیف؛ هرکدام «درصد (یک رقم اعشار) یا مبلغ ثابت» و نوع تقسیم (متناسب/مساوی). با تیک‌زدن هر گزینه، فرم درصد/مبلغ و نوع تقسیم را می‌پرسد.
- EXP-6: ویرایش با Optimistic Locking (`expected_version`)؛ هر ویرایش نسخهٔ قبل را در `EXPENSE_VERSIONS` نگه می‌دارد؛ نمایش «تاریخچهٔ ویرایش‌ها».
- EXP-7: حذف نرم. هزینهٔ حذف‌شده در لیست پیش‌فرض دیده نمی‌شود (فقط Admin/Owner با فیلتر).
- EXP-8: سقف مبلغ کل هر فاکتور ۱۰۰ میلیون تومان (Config)، بدون نمایش در UI؛ در صورت عبور، پیام خطای عمومی.
- EXP-9: ثبت و ویرایش با `Idempotency-Key`.

### CAT — دسته‌بندی
- CAT-1: دسته‌های پیش‌فرض سیستم: غذا، حمل‌ونقل، اقامت، خرید، تفریح، قبوض، سایر.
- CAT-2: دستهٔ سفارشی هر گروه توسط Admin/Owner؛ نام در هر گروه یکتا.
- CAT-3: دستهٔ در استفاده حذف نمی‌شود، فقط بایگانی می‌شود (`archived_at`).

### BAL — بالانس و تسویه
- BAL-1: بالانس هر عضو و جمع بالانس‌ها (همیشه صفر) از رکوردها محاسبه می‌شود.
- BAL-2: Settlement بین دو عضو با مبلغ، تاریخ پرداخت (`settled_at`) و یادداشت؛ ویرایش‌ناپذیر؛ لغو با دلیل.
- BAL-3: مبلغ Settlement می‌تواند از بدهی بیشتر باشد (هشدار UI).
- BAL-4: صفحهٔ «پیشنهاد تسویه» (Simplify Debts) فقط نمایشی است.

### RCP — اسکن رسید (فاز ۸)
- RCP-1: آپلود تصویر (JPEG/PNG/WebP، تا ۱۰ مگابایت) ← پردازش ناهمزمان ← **پیش‌نویس** هزینهٔ آیتمی.
- RCP-2: هیچ هزینه‌ای خودکار ثبت نمی‌شود؛ کاربر بررسی و تأیید می‌کند.
- RCP-3: فیلدهای مشکوک (ناسازگاری جمع، مقدار نامعتبر) علامت می‌خورند؛ واحد (ریال/تومان) از کاربر تأیید می‌گیرد.
- RCP-4: حداکثر ۲۰ اسکن در روز برای هر کاربر؛ هشدار حریم خصوصی قبل از اولین اسکن.
- RCP-5: فایل رسید همراه هزینه می‌ماند و ۳۰ روز پس از حذف هزینه پاک می‌شود. ثبت دستی همیشه در دسترس است.

### NTF — اعلان‌ها (فاز ۹)
- NTF-1: اعلان درون‌برنامه‌ای برای: ثبت هزینه‌ای که کاربر در آن سهم دارد، ثبت/لغو Settlement مربوط به او، تغییر نقش، دعوت.
- NTF-2: ایمیل فقط برای: دعوت، لینک ورود/تنظیم رمز، ثبت/لغو Settlement مربوط به کاربر. سایر رویدادها به‌صورت پیش‌فرض ایمیل ندارند و کاربر می‌تواند فعال کند.
- NTF-3: ارسال ایمیل از طریق Outbox و Worker پس‌زمینه (تلاش مجدد، بدون بلوکه‌کردن درخواست).

### RPT — گزارش‌ها (فاز ۹)
- RPT-1: گزارش ماهانه (ماه شمسی): مجموع هزینه، تفکیک دسته، برای هر عضو «پرداخته» در برابر «سهم».
- RPT-2: خروجی CSV (UTF-8 با BOM) برای هر عضو فعال.

## ۴. مدل داده

### ۴.۱ جدول‌ها (خلاصه؛ همهٔ جدول‌ها `created_at`، و جدول‌های قابل‌تغییر `updated_at` دارند)
- `users(id, email UNIQUE, display_name, password_hash, email_verified_at)`
- `sessions(id, user_id, token_hash, expires_at, last_used_at)` — Session داخلی دیتابیسی؛ فقط Hash توکن ذخیره می‌شود.
- `auth_tokens(id, user_id|email, purpose, token_hash, expires_at, used_at)`
- `currencies(code PK, minor_unit, display_unit)` — فقط `IRR` (`minor_unit=0`, `TOMAN`) Seed می‌شود.
- `groups(id, owner_user_id, name, currency_code FK)` — ستون `simplify_debts` در نسخهٔ اول **حذف** شده است.
- `group_members(id, group_id, user_id NULL, display_name, member_type[guest|registered], role[owner|admin|member], status[active|invited|inactive])` با `UNIQUE(id, group_id)` و `UNIQUE(group_id, user_id) WHERE user_id IS NOT NULL`؛ نام نمایشی در هر گروه یکتا.
- `invitations(id, group_id, member_id, email, token_hash, expires_at, used_at)`
- `categories(id, group_id NULL, name, archived_at)` — `group_id=NULL` یعنی پیش‌فرض سیستم.
- `expenses(id, group_id, created_by_member_id, description, total_amount bigint, split_method, expense_date DATE, category_id, note, current_version int, status[active|deleted], deleted_at, deleted_by_member_id)`
- `expense_payers(id, expense_id, group_id, member_id, amount)` و `expense_splits(id, expense_id, group_id, member_id, share_amount)` — FK ترکیبی `(member_id, group_id) → group_members(id, group_id)`.
- `expense_versions(id, expense_id, version_number, snapshot jsonb, edited_by_member_id)`
- `expense_items(id, expense_id, name, line_total, quantity numeric NULL)` و `item_assignments(id, item_id, member_id, weight)` — فاز ۷.
- `expense_adjustments(id, expense_id, type[discount|service|tax|tip], mode[percent|fixed], value, amount, split_type[proportional|equal])` — فاز ۷؛ `value` برای درصد بر حسب ‰.
- `settlements(id, group_id, payer_member_id, receiver_member_id, amount, settled_at, note, status[active|voided], created_by_member_id, voided_at, void_reason)` — `payer` پرداخت‌کننده و `receiver` دریافت‌کننده است.
- `idempotency_keys(id, user_id, key, endpoint, request_hash, response jsonb, created_at)` با `UNIQUE(user_id, key)`؛ پاک‌سازی بعد از ۲۴ ساعت.
- `audit_events(id, group_id, actor_member_id, event_type, entity_type, entity_id, summary jsonb, created_at)` — بدون Snapshot کامل.
- `receipt_files(id, expense_id NULL, uploader_user_id, storage_key, status)` و `receipt_scan_jobs(id, receipt_file_id, status[queued|processing|done|failed], provider, raw_result jsonb, error)` — فاز ۸.
- `notifications(id, user_id, group_id, type, payload jsonb, read_at)`، `notification_preferences(user_id, type, email_enabled)`، `email_outbox(id, to, template, payload, status, attempts)` — فاز ۹.

### ۴.۲ قیدهای دیتابیس
1. `groups.currency_code` الزامی؛ هزینه/Settlement ستون ارز ندارند (ارز به‌صورت ساختاری از گروه می‌آید).
2. `total_amount > 0`؛ `amount ≥ 0` در پرداخت‌ها/سهم‌ها؛ `settlements.amount > 0`.
3. `settlements.payer_member_id <> receiver_member_id`.
4. FK ترکیبی برای اطمینان از اینکه هر عضو ارجاع‌شده متعلق به همان گروه است.
5. `CONSTRAINT TRIGGER ... DEFERRABLE INITIALLY DEFERRED` روی `expense_payers` و `expense_splits`: `Σ amount = total_amount` و `Σ share_amount = total_amount` در لحظهٔ Commit؛ و حداقل یک ردیف از هرکدام.
6. `UNIQUE(group_id, user_id) WHERE user_id IS NOT NULL` (حساب واقعی تکراری در یک گروه ممنوع).
7. Optimistic Locking با `current_version`.
8. حذف فیزیکی ردیف‌های مالی ممنوع (Trigger یا نبود Policy حذف برای نقش اپ).
9. همهٔ عملیات مالی در یک Transaction؛ نوع `isolation` پیش‌فرض `READ COMMITTED` با قفل ردیف هزینه (`SELECT ... FOR UPDATE`) هنگام ویرایش.

## ۵. نیازمندی‌های غیرعملکردی
- **عملکرد:** لیست هزینه‌ها با Pagination (Cursor)؛ محاسبهٔ بالانس برای گروه تا ۱۰۰۰ هزینه زیر ۳۰۰ms.
- **دسترس‌پذیری:** PWA قابل‌نصب؛ RTL؛ موبایل‌محور؛ Dark Mode اختیاری و کم‌اولویت.
- **امنیت:** بخش P5 و P10 در `constitution.md`؛ Rate Limit؛ CSRF و CORS درست؛ هدرهای امنیتی؛ لاگ بدون اطلاعات مالی.
- **قابلیت مشاهده:** لاگ ساخت‌یافته با `request_id`؛ Health Check.
- **بکاپ:** `pg_dump` روزانه + نگهداری خارج از همان سرور؛ تست دوره‌ای Restore.
- **i18n:** فقط فارسی در نسخهٔ اول، با فایل ترجمهٔ جدا.

## ۶. فرض‌های تأییدشده (شفاف‌سازی ۲۰۲۶-۱۱-۱۶)

> هر ۸ فرض زیر در ۲۰۲۶-۱۱-۱۶ توسط Hadi با پیشنهادهای شفاف‌سازی C1 تا C5 تأیید شدند؛ ثبت تصمیم: `docs/DECISIONS.md` بخش CLARIFY-2026-11-16. فرض ۲ از قبل با قانون اساسی تثبیت شده بود.
۱. روش‌های `SHARES` و `EXACT` در کنار `EQUAL/PERCENT/ITEMIZED` وجود دارند.
۲. در نسخهٔ اول UI فقط تومان را عرضه می‌کند، ولی ساختار برای ارزهای دیگر آماده است.
۳. حداقل طول رمز ۸ کاراکتر، Hash با Argon2id.
۴. `expense_date` مجاز تا ۱ روز بعد از امروز؛ تاریخ‌های دورتر خطا.
۵. هر آیتم/هزینه حداکثر ۱۰۰ ردیف آیتم؛ یادداشت حداکثر ۵۰۰ کاراکتر.
۶. حداکثر ۵۰ عضو برای هر گروه.
۷. در تعدیل‌های آیتمی، از هر نوع حداکثر یکی در هر هزینه وجود دارد.
۸. وزن توزیع `PROPORTIONAL` برای سرویس/مالیات/انعام، سهم خالص (پس از تخفیف) هر عضو است.

## ۷. تصمیم‌های باز (خارج از اسناد)
- Deliverability و دسترسی Provider ایمیل (SendPulse؛ ADR-002) از سرور Production در ایران — انجام و سبز شد ۲۰۲۶-۱۱-۱۷ (Addendum در `PHASE10-DEPLOY-REPORT.md`).
- ارائه‌دهندهٔ AI/OCR برای فاز ۸ و در دسترس‌بودن آن از ایران (یا OCR محلی).
- روش صدور و تمدید گواهی TLS روی سرور.
- نام دامنه و محل بکاپ خارج از سرور.
