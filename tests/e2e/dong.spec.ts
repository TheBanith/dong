import fs from "node:fs";
import path from "node:path";

import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

import { latestOutboxToken } from "./db";
import { USER_B } from "./global-setup";

/**
 * Test-plan §6 E2E scenarios (T10.3), desktop Chromium, serial: the
 * scenarios share one group and two registered users (seeded once by
 * global-setup through the real API — see there for the rate-limit
 * reasoning). Names: user A = «کاربر الف» (owner), user B claims the
 * guest member «مهمان یک» (claim keeps the member row's display name,
 * GRP-5), plus a pure guest «مهمان دو».
 *
 * Scenario map (§6): 1 register/login/logout-all · 2 group+guest+invite
 * claim · 3 simple multi-payer expense + balances · 4 itemized expense
 * vs the financial-rules §4.3 example · 5 edit + version history + soft
 * delete · 6 settlement + void + over-debt warning · 7 settlement
 * suggestions · 8 receipt scan — SKIPPED (Phase 8 deferred, DEC-2026-11-16-A)
 * · 9 notifications + CSV export · 10 Persian digits, Jalali reports,
 * amount-cap error without the cap value · 11 seamless invite flow
 * (logged-out landing, inline create-account + auto-join, login `next`
 * return + already-member state) · 12 owner deletes a group from the
 * UI (members-tab danger zone + confirmation dialog); a non-owner
 * member never sees the action · 13 Direction B groups home
 * (DEC-2026-11-18-B): a fresh user's summary card and group-card
 * balance pill reflect a real expense · 14 steal T3+A1
 * (DEC-2026-11-18-C): the Action Dock shows group total + my share
 * (settlements excluded) and the «فعالیت» timeline shows the expense
 * and settlement events.
 */
// Playwright loads specs as CJS (no import.meta): resolve from repo root.
const AUTH = (f: string) => path.join(process.cwd(), "tests", "e2e", ".auth", f);

const A = "کاربر الف";
const B_MEMBER = "مهمان یک"; // user B's member row (claimed guest)
const GUEST = "مهمان دو";
const D_GUEST = "مهمان سه"; // claimed in scenario 11 via the register journey
const E_GUEST = "مهمان چهار"; // stays unclaimed; its invite drives the login-next path

let ctxA: BrowserContext;
let ctxB: BrowserContext;
let pageA: Page;
let pageB: Page;
let groupId = "";
let groupUrl = "";

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  ctxA = await browser.newContext({ storageState: AUTH("userA.json") });
  ctxB = await browser.newContext({ storageState: AUTH("userB.json") });
  pageA = await ctxA.newPage();
  pageB = await ctxB.newPage();
});

test.afterAll(async () => {
  await ctxA?.close();
  await ctxB?.close();
});

test("scenario 1: register via the email router, login, logout-all", async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    // Router auth (DEC-2026-11-18-A): email first; a NEW email routes
    // to create-account (name + password) and the account is created
    // immediately — no verification email, no completion link.
    await page.goto("/register");
    await page.getByLabel("ایمیل").fill("c@e2e.test");
    await page.getByRole("button", { name: "ادامه" }).click();
    await page.getByLabel("نام نمایشی").fill("کاربر ج");
    await page.getByLabel("رمز عبور").fill("e2e-password-c1");
    await page.getByRole("button", { name: "ساخت حساب" }).click();
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.getByText("خوش آمدید")).toBeVisible();

    // Logout from all devices drops the session and returns to /login.
    await page.getByRole("button", { name: "خروج از همهٔ دستگاه‌ها" }).click();
    await expect(page).toHaveURL(/\/login$/);

    // An EXISTING email routes to the password step instead.
    await page.getByLabel("ایمیل").fill("c@e2e.test");
    await page.getByRole("button", { name: "ادامه" }).click();
    await page.getByLabel("رمز عبور").fill("e2e-password-c1");
    await page.getByRole("button", { name: "ورود", exact: true }).click();
    await expect(page).toHaveURL(/\/app$/);

    await page.getByRole("button", { name: "خروج", exact: true }).click();
    await expect(page).toHaveURL(/\/login$/);
  } finally {
    await ctx.close();
  }
});

test("scenario 2: create group, add guests, invite + claim by user B", async () => {
  await pageA.goto("/app");
  // RTL/Persian shell (T10.3): root layout is lang=fa, dir=rtl.
  const htmlProps = await pageA.evaluate(() => ({
    lang: document.documentElement.lang,
    dir: document.documentElement.dir,
  }));
  expect(htmlProps).toEqual({ lang: "fa", dir: "rtl" });

  // Direction B (DEC-2026-11-18-B): group creation lives in a dialog
  // behind «ساخت گروه جدید» — the permanent form card is gone from /app.
  await pageA.getByRole("button", { name: "ساخت گروه جدید" }).click();
  const createDialog = pageA.getByRole("dialog");
  await createDialog.getByLabel("نام گروه").fill("گروه سفر آزمایشی");
  await createDialog.getByRole("button", { name: "ساخت گروه", exact: true }).click();
  await expect(pageA).toHaveURL(/\/app\/groups\/[0-9a-f-]+$/);
  groupUrl = pageA.url();
  groupId = groupUrl.split("/").pop() as string;
  await expect(pageA.getByRole("heading", { name: "گروه سفر آزمایشی" })).toBeVisible();

  // Redesign R2: members live in the «اعضا» tab of the group page.
  await pageA.getByRole("tab", { name: "اعضا" }).click();

  // Two guests: «مهمان یک» will be claimed by user B, «مهمان دو» stays guest.
  for (const name of [B_MEMBER, GUEST]) {
    await pageA.getByLabel("نام نمایشی").fill(name);
    await pageA.getByRole("button", { name: "افزودن مهمان" }).click();
    await expect(pageA.getByText(name, { exact: true }).first()).toBeVisible();
  }

  // Invite the first guest with user B's email. Every guest row renders
  // its own invite form, so scope to «مهمان یک»'s member row.
  const guestRow = pageA.locator("li").filter({ hasText: B_MEMBER }).filter({ hasText: "مهمان" });
  await guestRow.getByLabel("ایمیل دعوت").fill("b@e2e.test");
  await guestRow.getByRole("button", { name: "ارسال دعوت" }).click();
  await expect(pageA.getByText("دعوت ارسال شد.")).toBeVisible();

  // User B claims the guest membership from the emailed link. Seamless
  // invite flow: B is already logged in, so landing on the link previews
  // the invitation and accepts it automatically — no button click.
  const token = await latestOutboxToken("b@e2e.test");
  await pageB.goto(`/accept-invite?token=${token}`);
  await expect(pageB.getByText("عضو گروه شدید")).toBeVisible();

  await pageB.goto(groupUrl);
  await pageB.getByRole("tab", { name: "اعضا" }).click();
  await expect(pageB.getByText(A, { exact: true }).first()).toBeVisible();
  await expect(pageB.getByText(B_MEMBER, { exact: true }).first()).toBeVisible();
  // The claimed row is now a registered membership, not a guest.
  const claimedRow = pageB.locator("li", { hasText: B_MEMBER }).filter({ hasText: "دارای حساب" });
  await expect(claimedRow.first()).toBeVisible();
});

test("scenario 3: simple expense with two payers, balances update", async () => {
  await pageA.goto(groupUrl);
  // DEC-2026-11-18-C (T3): the «ثبت هزینه» button lives in the sticky
  // bottom Action Dock and opens the expense form as a modal dialog.
  // Form interactions are scoped to the dialog.
  await pageA.getByRole("button", { name: "ثبت هزینه", exact: true }).click();
  const dialog = pageA.getByRole("dialog");
  await expect(dialog.getByLabel("توضیح")).toBeVisible();

  await dialog.getByLabel("توضیح").fill("ناهار گروهی");
  await dialog.getByLabel("مبلغ کل (تومان)").fill("90000");
  // Live formatted preview under the amount (Persian digits + separators).
  await expect(pageA.getByText("۹۰٬۰۰۰ تومان").first()).toBeVisible();

  const payers = dialog.locator("fieldset").nth(0);
  await payers.getByLabel("مبلغ دقیق").nth(0).fill("50000");
  await dialog.getByRole("button", { name: "افزودن پرداخت‌کننده" }).click();
  await payers.locator("select").nth(1).selectOption({ label: GUEST });
  await payers.getByLabel("مبلغ دقیق").nth(1).fill("40000");

  // Participants default to all three members, EQUAL split (30,000 each).
  await dialog.getByRole("button", { name: "ثبت هزینه", exact: true }).click();
  // Success closes the modal; the refreshed list shows the new expense.
  await expect(dialog).toBeHidden();
  await expect(pageA).toHaveURL(new RegExp(`/app/groups/${groupId}$`));
  await expect(pageA.getByText("ناهار گروهی")).toBeVisible();

  // A paid 50,000 (share 30,000) → +20,000 creditor; guest paid 40,000 →
  // +10,000 creditor; B's member paid 0 → −30,000 debtor.
  // Redesign R2: balances live in the «بالانس‌ها» tab.
  await pageA.getByRole("tab", { name: "بالانس‌ها" }).click();
  const balanceRow = (name: string, state: string) =>
    pageA.locator("li").filter({ hasText: name }).filter({ hasText: state });
  await expect(balanceRow(A, "طلبکار").getByText("۲۰٬۰۰۰ تومان")).toBeVisible();
  await expect(balanceRow(GUEST, "طلبکار").getByText("۱۰٬۰۰۰ تومان")).toBeVisible();
  await expect(balanceRow(B_MEMBER, "بدهکار").getByText("۳۰٬۰۰۰ تومان")).toBeVisible();
});

test("scenario 4: itemized expense matches the §4.3 worked example", async () => {
  await pageA.goto(`${groupUrl}/expenses/new`);
  await pageA.getByLabel("توضیح").fill("فاکتور رستوران");
  await pageA.getByRole("button", { name: "آیتمی (فاکتور)" }).click();

  const itemsBox = pageA.locator("fieldset").filter({ hasText: "آیتم‌ها" }).last();
  const itemRow = (i: number) => itemsBox.locator("> div").nth(i);
  const assign = async (row: ReturnType<typeof itemRow>, names: string[]) => {
    for (const name of names) {
      await row.locator("label", { hasText: name }).locator('input[type="checkbox"]').check();
    }
  };

  // §4.3: pizza 300,000 (all), salad 150,000 (A), drinks 90,000 (B, C).
  await itemRow(0).getByLabel("نام آیتم").fill("پیتزا");
  await itemRow(0).getByLabel("مبلغ آیتم (تومان)").fill("300000");
  await assign(itemRow(0), [A, B_MEMBER, GUEST]);

  await pageA.getByRole("button", { name: "افزودن آیتم" }).click();
  await itemRow(1).getByLabel("نام آیتم").fill("سالاد");
  await itemRow(1).getByLabel("مبلغ آیتم (تومان)").fill("150000");
  await assign(itemRow(1), [A]);

  await pageA.getByRole("button", { name: "افزودن آیتم" }).click();
  await itemRow(2).getByLabel("نام آیتم").fill("نوشیدنی");
  await itemRow(2).getByLabel("مبلغ آیتم (تومان)").fill("90000");
  await assign(itemRow(2), [B_MEMBER, GUEST]);

  // Adjustments: discount 10% / service 5% / tax 9% (all PROPORTIONAL),
  // tip fixed 20,000 split EQUAL — rows are in DISCOUNT/SERVICE/TAX/TIP order.
  const adjBox = pageA.locator("fieldset").filter({ hasText: "تعدیل‌ها" }).last();
  const adjRow = (i: number) => adjBox.locator("> div").nth(i);
  const enableAdj = async (i: number, value: string) => {
    await adjRow(i).locator('input[type="checkbox"]').check();
    await adjRow(i).locator('input[type="text"]').fill(value);
  };
  await enableAdj(0, "10");
  await enableAdj(1, "5");
  await enableAdj(2, "9");
  await adjRow(3).locator('input[type="checkbox"]').check();
  await adjRow(3).locator("select").nth(0).selectOption("FIXED");
  await adjRow(3).locator('input[type="text"]').fill("20000");
  await adjRow(3).locator("select").nth(1).selectOption("EQUAL");

  // Redesign R3: the live preview computes the server total automatically
  // (debounced, no manual preview button) — 574,040, the §4.3 golden total.
  await expect(pageA.getByText("۵۷۴٬۰۴۰").first()).toBeVisible();

  await pageA.getByRole("button", { name: "ثبت هزینه", exact: true }).click();
  await expect(pageA).toHaveURL(new RegExp(`/app/groups/${groupId}$`));

  // Detail page: computed adjustments + final shares. The tip's odd Toman
  // follows the smallest member_id (constitution tie-break), so B/C may
  // swap 155,437/155,436 — the amounts and the total are the invariant.
  await pageA.getByRole("link", { name: /فاکتور رستوران/ }).click();
  await expect(pageA.getByText("۵۷۴٬۰۴۰ تومان").first()).toBeVisible();
  for (const amount of ["۵۴٬۰۰۰", "۲۴٬۳۰۰", "۴۳٬۷۴۰", "۲۰٬۰۰۰"]) {
    await expect(pageA.getByText(amount, { exact: false }).first()).toBeVisible();
  }
  await expect(pageA.getByText("۱۵۵٬۴۳۷").first()).toBeVisible();
});

test("scenario 5: edit an expense, version history, soft delete", async () => {
  await pageA.goto(groupUrl);
  await pageA.getByRole("link", { name: /ناهار گروهی/ }).click();
  await expect(pageA).toHaveURL(new RegExp(`/expenses/[0-9a-f-]+$`));

  // Redesign R3: the detail page is view-first — reveal the edit form.
  await pageA.getByRole("button", { name: "ویرایش هزینه" }).click();
  const editSection = pageA.locator("section").filter({ hasText: "ویرایش هزینه" }).last();
  await editSection.getByLabel("توضیح").fill("ناهار و شام");
  await editSection.getByLabel("مبلغ کل (تومان)").fill("120000");
  await editSection.getByLabel("مبلغ دقیق").nth(0).fill("70000");
  await editSection.getByLabel("مبلغ دقیق").nth(1).fill("50000");
  await editSection.getByRole("button", { name: "ذخیرهٔ ویرایش" }).click();

  await expect(pageA.getByRole("heading", { name: "ناهار و شام" })).toBeVisible();
  // Version history: v1 = create, v2 = update (optimistic-locking edit).
  // Redesign R4: the version number renders in Persian digits like every
  // other displayed count.
  await expect(pageA.getByText(/نسخه\s+۲:\s+ویرایش/)).toBeVisible();

  await pageA.getByRole("button", { name: "حذف هزینه" }).click();
  await expect(pageA).toHaveURL(new RegExp(`/app/groups/${groupId}$`));
  await expect(pageA.getByText("ناهار و شام")).toHaveCount(0);
});

test("scenarios 6+7: settlement from a simplify suggestion, over-debt warning, void", async () => {
  // A fresh group keeps the arithmetic exact: one 60,000 expense paid by A,
  // split equally with one guest → the guest owes A exactly 30,000.
  await pageA.goto("/app");
  await pageA.getByRole("button", { name: "ساخت گروه جدید" }).click();
  const createDialog = pageA.getByRole("dialog");
  await createDialog.getByLabel("نام گروه").fill("گروه تسویه آزمایشی");
  await createDialog.getByRole("button", { name: "ساخت گروه", exact: true }).click();
  await expect(pageA).toHaveURL(/\/app\/groups\/[0-9a-f-]+$/);
  const settleUrl = pageA.url();

  // Redesign R2: members live in the «اعضا» tab of the group page.
  await pageA.getByRole("tab", { name: "اعضا" }).click();
  await pageA.getByLabel("نام نمایشی").fill("مهمان تسویه");
  await pageA.getByRole("button", { name: "افزودن مهمان" }).click();
  await expect(pageA.getByText("مهمان تسویه", { exact: true }).first()).toBeVisible();

  // DEC-2026-11-18-C (T3): same modal flow as scenario 3 — the dock
  // button is visible whatever tab is active (here: «اعضا»).
  await pageA.getByRole("button", { name: "ثبت هزینه", exact: true }).click();
  const expenseDialog = pageA.getByRole("dialog");
  await expenseDialog.getByLabel("توضیح").fill("شام تسویه");
  await expenseDialog.getByLabel("مبلغ کل (تومان)").fill("60000");
  await expenseDialog.getByRole("button", { name: "ثبت هزینه", exact: true }).click();
  await expect(expenseDialog).toBeHidden();
  // Still on the same group page. The old embedded form navigated on
  // submit (router.push to the bare group URL, dropping ?tab=…); the
  // modal flow does not navigate, so the members tab's query stays.
  await expect(pageA).toHaveURL(
    new RegExp(settleUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(\\?tab=members)?$"),
  );

  // Scenario 7: the suggestion offers exactly guest → A, 30,000.
  // Redesign R2: suggestions live in the «بالانس‌ها» tab, next to balances.
  // Redesign R4: member avatars sit between the two names in the row, so
  // the pair is matched by row filters instead of one contiguous string.
  await pageA.getByRole("tab", { name: "بالانس‌ها" }).click();
  await expect(
    pageA.locator("li").filter({ hasText: "مهمان تسویه" }).filter({ hasText: "کاربر الف" }).first(),
  ).toBeVisible();
  await expect(pageA.getByText("۳۰٬۰۰۰ تومان").first()).toBeVisible();

  // Scenario 6 (warning half): settling more than the debt warns (BAL-3).
  await pageA.getByRole("tab", { name: "تسویه‌ها" }).click();
  const form = pageA.locator("form").filter({ hasText: "ثبت تسویه" }).last();
  await form.getByLabel("پرداخت‌کننده").selectOption({ label: "مهمان تسویه" });
  await form.getByLabel("دریافت‌کننده").selectOption({ label: A });
  await form.getByLabel("مبلغ (تومان)").fill("99999");
  await expect(pageA.getByText("این مبلغ از بدهی فعلی پرداخت‌کننده بیشتر است.")).toBeVisible();

  // Record the suggested settlement instead: the suggestion's action in
  // the «بالانس‌ها» tab switches to «تسویه‌ها» and prefills exact values.
  await pageA.getByRole("tab", { name: "بالانس‌ها" }).click();
  await pageA.getByRole("button", { name: "ثبت به‌عنوان تسویه" }).click();
  await expect(pageA.getByText("این مبلغ از بدهی فعلی پرداخت‌کننده بیشتر است.")).toHaveCount(0);
  await form.getByRole("button", { name: "ثبت تسویه" }).click();
  await expect(
    pageA.locator("li").filter({ hasText: "مهمان تسویه" }).filter({ hasText: "تسویه" }).first(),
  ).toBeVisible();

  // Void it with a reason: balances return to the pre-settlement state.
  await pageA.getByRole("button", { name: "لغو تسویه" }).click();
  await pageA.getByLabel("دلیل لغو").fill("ثبت اشتباه");
  await pageA.getByRole("button", { name: "تأیید لغو" }).click();
  await expect(pageA.getByText("لغوشده").first()).toBeVisible();
  await pageA.getByRole("tab", { name: "بالانس‌ها" }).click();
  await expect(
    pageA.locator("li").filter({ hasText: "مهمان تسویه" }).filter({ hasText: "بدهکار" }).first(),
  ).toBeVisible();
});

test("scenario 8: receipt scan draft flow", async () => {
  test.skip(
    true,
    "Phase 8 (receipt scan) is deferred by product decision DEC-2026-11-16-A — no AI provider chosen; src/modules/receipts is intentionally empty, so there is no scan UI to drive.",
  );
});

test("scenario 9: notifications badge + mark read, monthly report + CSV (BOM, Persian)", async () => {
  // User B was notified about the shared group's expenses (never the actor).
  await pageB.goto("/app");
  const notifLink = pageB.getByRole("link", { name: /اعلان‌ها/ });
  await expect(notifLink.locator("span")).toHaveText(/[۱-۹]/);

  await notifLink.click();
  await expect(pageB).toHaveURL(/\/app\/notifications$/);
  await expect(pageB.getByText("هزینهٔ جدید").first()).toBeVisible();
  await expect(pageB.getByText(/ناهار گروهی/).first()).toBeVisible();

  await pageB.getByRole("button", { name: "خواندن همه" }).click();
  await expect(pageB.getByText(/۰\s+اعلان خوانده‌نشده/)).toBeVisible();

  // Monthly report (Jalali month of today): only the itemized expense is
  // left in the shared group (the simple one was soft-deleted in scen. 5).
  await pageA.goto(`${groupUrl}/reports`);
  await expect(pageA.getByText("۵۷۴٬۰۴۰").first()).toBeVisible();
  await expect(pageA.getByText("تعداد هزینه‌ها")).toBeVisible();

  const [download] = await Promise.all([
    pageA.waitForEvent("download"),
    pageA.getByRole("link", { name: "دانلود CSV" }).click(),
  ]);
  const file = await download.path();
  if (!file) throw new Error("CSV download produced no file");
  const bytes = fs.readFileSync(file);
  // UTF-8 BOM so Persian Excel opens it correctly (test-plan §6.9).
  expect([bytes[0], bytes[1], bytes[2]]).toEqual([0xef, 0xbb, 0xbf]);
  expect(bytes.toString("utf8")).toContain("فاکتور رستوران");
});

test("scenario 10: Persian-digit input, Jalali month names, amount cap error hides the cap", async () => {
  await pageA.goto(`${groupUrl}/expenses/new`);
  await pageA.getByLabel("توضیح").fill("تست ارقام فارسی");
  // Persian digits are accepted and previewed formatted (P7).
  await pageA.getByLabel("مبلغ کل (تومان)").fill("۹۰۰۰۰");
  await expect(pageA.getByText("۹۰٬۰۰۰ تومان").first()).toBeVisible();

  // Above the (undisclosed) cap: the error must not reveal the cap value.
  // (Redesign R3: the same message can surface in the live-preview card as
  // well as the submit error line — either rendering proves the point.)
  await pageA.getByLabel("مبلغ کل (تومان)").fill("200000000");
  await pageA.getByRole("button", { name: "ثبت هزینه", exact: true }).click();
  const error = pageA.getByText("مبلغ واردشده مجاز نیست.").first();
  await expect(error).toBeVisible();
  await expect(error).not.toContainText("100");

  // Jalali calendar: the report month selector lists Jalali month names.
  await pageA.goto(`${groupUrl}/reports`);
  const monthSelect = pageA.getByLabel("ماه");
  await expect(monthSelect.locator("option", { hasText: "فروردین" })).toHaveCount(1);
  await expect(monthSelect.locator("option", { hasText: "اسفند" })).toHaveCount(1);
});

test("scenario 11: seamless invite — logged-out landing, inline create-account + auto-join, login next + already-member", async ({
  browser,
}) => {
  // The owner adds two more guests and invites both.
  await pageA.goto(groupUrl);
  await pageA.getByRole("tab", { name: "اعضا" }).click();
  for (const [name, email] of [
    [D_GUEST, "d@e2e.test"],
    [E_GUEST, "e@e2e.test"],
  ] as const) {
    await pageA.getByLabel("نام نمایشی").fill(name);
    await pageA.getByRole("button", { name: "افزودن مهمان" }).click();
    await expect(pageA.getByText(name, { exact: true }).first()).toBeVisible();
    const row = pageA.locator("li").filter({ hasText: name }).filter({ hasText: "مهمان" });
    await row.getByLabel("ایمیل دعوت").fill(email);
    await row.getByRole("button", { name: "ارسال دعوت" }).click();
    await expect(pageA.getByText("دعوت ارسال شد.").first()).toBeVisible();
  }

  // — Part 1: a brand-new invitee creates an account from the invite
  // and is auto-joined. The context carries its own x-forwarded-for so
  // the register rate limit (3/hour/IP) gets a fresh bucket instead of
  // colliding with the suite's seeded users.
  const inviteTokenD = await latestOutboxToken("d@e2e.test");
  const ctxD = await browser.newContext({
    extraHTTPHeaders: { "x-forwarded-for": "10.11.0.1" },
  });
  const pageD = await ctxD.newPage();
  try {
    await pageD.goto(`/accept-invite?token=${inviteTokenD}`);
    // The logged-out landing names the group and offers both doors —
    // no error and no "log in, then click the link again" dead end.
    await expect(
      pageD.getByText("شما به گروه «گروه سفر آزمایشی» دعوت شده‌اید"),
    ).toBeVisible();
    await expect(pageD.getByRole("link", { name: "حساب دارم — ورود" })).toBeVisible();
    await pageD.getByRole("link", { name: "ساخت حساب و پیوستن" }).click();
    await expect(pageD).toHaveURL(/\/register\?invite=/);
    // Router auth (DEC-2026-11-18-A): the pre-filled invited email is
    // looked up on arrival, and a NEW email lands directly on the
    // create-account step — the email summary shows the invited
    // address, and there is NO verification email or completion link.
    await expect(pageD.getByText("d@e2e.test")).toBeVisible();
    await pageD.getByLabel("نام نمایشی").fill("کاربر د");
    await pageD.getByLabel("رمز عبور").fill("e2e-password-d1");
    await pageD.getByRole("button", { name: "ساخت حساب" }).click();

    // Registering hands straight back to the invite, which auto-joins;
    // one more click lands inside the group.
    await expect(pageD).toHaveURL(/\/accept-invite\?token=/);
    await expect(pageD.getByText("عضو گروه شدید")).toBeVisible();
    await pageD.getByRole("link", { name: /ورود به گروه/ }).click();
    await expect(pageD).toHaveURL(new RegExp(`/app/groups/${groupId}$`));
    await expect(pageD.getByRole("heading", { name: "گروه سفر آزمایشی" })).toBeVisible();
  } finally {
    await ctxD.close();
  }

  // — Part 2: an existing user takes the login door; the router sends
  // their (existing) email to the password step, login returns to the
  // invite via `next`, and auto-accept reports the existing membership
  // (user B is already in the group via «مهمان یک»).
  const inviteTokenE = await latestOutboxToken("e@e2e.test");
  const ctxE = await browser.newContext();
  const pageE = await ctxE.newPage();
  try {
    await pageE.goto(`/accept-invite?token=${inviteTokenE}`);
    await expect(
      pageE.getByText("شما به گروه «گروه سفر آزمایشی» دعوت شده‌اید"),
    ).toBeVisible();
    await pageE.getByRole("link", { name: "حساب دارم — ورود" }).click();
    await expect(pageE).toHaveURL(/\/login\?next=/);
    await pageE.getByLabel("ایمیل").fill(USER_B.email);
    await pageE.getByRole("button", { name: "ادامه" }).click();
    await pageE.getByLabel("رمز عبور").fill(USER_B.password);
    await pageE.getByRole("button", { name: "ورود", exact: true }).click();
    await expect(pageE).toHaveURL(/\/accept-invite\?token=/);
    await expect(pageE.getByText("شما از قبل عضو این گروه هستید.")).toBeVisible();
    await expect(pageE.getByRole("link", { name: /ورود به گروه/ })).toBeVisible();
  } finally {
    await ctxE.close();
  }
});

test("scenario 12: owner deletes a group via the UI; a non-owner member never sees the action", async () => {
  // Non-owner first: user B is a plain MEMBER of the shared group, so
  // its «اعضا» tab must not offer group management / deletion at all.
  await pageB.goto(groupUrl);
  await pageB.getByRole("tab", { name: "اعضا" }).click();
  await expect(pageB.getByText("مدیریت گروه")).toHaveCount(0);
  await expect(pageB.getByRole("button", { name: "حذف گروه" })).toHaveCount(0);

  // The owner creates a throwaway group and deletes it from the «اعضا»
  // tab's management section, through the confirmation dialog.
  await pageA.goto("/app");
  await pageA.getByRole("button", { name: "ساخت گروه جدید" }).click();
  const createDialog = pageA.getByRole("dialog");
  await createDialog.getByLabel("نام گروه").fill("گروه حذف آزمایشی");
  await createDialog.getByRole("button", { name: "ساخت گروه", exact: true }).click();
  await expect(pageA).toHaveURL(/\/app\/groups\/[0-9a-f-]+$/);
  await expect(pageA.getByRole("heading", { name: "گروه حذف آزمایشی" })).toBeVisible();

  await pageA.getByRole("tab", { name: "اعضا" }).click();
  await pageA.getByRole("button", { name: "حذف گروه" }).click();
  const dialog = pageA.getByRole("dialog");
  // The confirmation names the group being deleted.
  await expect(dialog.getByText(/گروه حذف آزمایشی/)).toBeVisible();
  await dialog.getByRole("button", { name: "حذف گروه" }).click();

  // Success lands back on the groups list, and the group is absent.
  await expect(pageA).toHaveURL(/\/app$/);
  await expect(pageA.getByText("گروه حذف آزمایشی")).toHaveCount(0);
  // The shared group is untouched and still listed.
  await expect(pageA.getByText("گروه سفر آزمایشی")).toBeVisible();
});

test("scenario 13: Direction B home — summary total and card balance pill reflect a real expense", async ({
  browser,
}) => {
  // A brand-new user keeps the arithmetic exact: one group, one guest,
  // one 60,000 expense paid by the user and split equally → the user is
  // +30,000 in the group and therefore +30,000 overall. The context
  // carries its own x-forwarded-for so the register rate limit
  // (3/hour/IP) gets a fresh bucket.
  const ctxF = await browser.newContext({
    extraHTTPHeaders: { "x-forwarded-for": "10.13.0.1" },
  });
  const pageF = await ctxF.newPage();
  try {
    await pageF.goto("/register");
    await pageF.getByLabel("ایمیل").fill("f@e2e.test");
    await pageF.getByRole("button", { name: "ادامه" }).click();
    await pageF.getByLabel("نام نمایشی").fill("کاربر ف");
    await pageF.getByLabel("رمز عبور").fill("e2e-password-f1");
    await pageF.getByRole("button", { name: "ساخت حساب" }).click();
    await expect(pageF).toHaveURL(/\/app$/);

    // No groups yet: the empty state shows, and no summary card exists.
    await expect(pageF.getByText("هنوز گروهی ندارید")).toBeVisible();
    await expect(pageF.getByText("در مجموع")).toHaveCount(0);

    // Create the group through the Direction B dialog.
    await pageF.getByRole("button", { name: "ساخت گروه جدید" }).click();
    const createDialog = pageF.getByRole("dialog");
    await createDialog.getByLabel("نام گروه").fill("گروه داشبورد");
    await createDialog.getByRole("button", { name: "ساخت گروه", exact: true }).click();
    await expect(pageF).toHaveURL(/\/app\/groups\/[0-9a-f-]+$/);

    await pageF.getByRole("tab", { name: "اعضا" }).click();
    await pageF.getByLabel("نام نمایشی").fill("مهمان داشبورد");
    await pageF.getByRole("button", { name: "افزودن مهمان" }).click();
    await expect(pageF.getByText("مهمان داشبورد", { exact: true }).first()).toBeVisible();

    await pageF.getByRole("button", { name: "ثبت هزینه", exact: true }).click();
    const expenseDialog = pageF.getByRole("dialog");
    await expenseDialog.getByLabel("توضیح").fill("هزینه داشبورد");
    await expenseDialog.getByLabel("مبلغ کل (تومان)").fill("60000");
    await expenseDialog.getByRole("button", { name: "ثبت هزینه", exact: true }).click();
    await expect(expenseDialog).toBeHidden();

    // Back home: the summary card nets to +۳۰٬۰۰۰ طلبکارید (with the
    // طلب breakdown figure to match), and the group card carries the
    // same balance as a pill, the member count and the last expense.
    await pageF.goto("/app");
    await expect(pageF.getByText("در مجموع")).toBeVisible();
    await expect(pageF.getByText(/۳۰٬۰۰۰ تومان طلبکارید/)).toBeVisible();
    await expect(pageF.getByText(/طلب:/).first()).toBeVisible();

    const card = pageF.getByRole("link", { name: /گروه داشبورد/ });
    await expect(card.getByText("+۳۰٬۰۰۰ تومان")).toBeVisible();
    await expect(card.getByText("۲ عضو")).toBeVisible();
    await expect(card.getByText(/آخرین هزینه: هزینه داشبورد/)).toBeVisible();
  } finally {
    await ctxF.close();
  }
});

test("scenario 14: Action Dock totals (settlements excluded) + activity timeline shows expense and settlement", async () => {
  // A fresh group keeps the arithmetic exact: one guest, one 60,000
  // expense paid by A and split equally → group total ۶۰٬۰۰۰, A's
  // share ۳۰٬۰۰۰. A 30,000 settlement afterwards must NOT move the
  // dock totals (settlements are not expenses, Tricount semantics).
  await pageA.goto("/app");
  await pageA.getByRole("button", { name: "ساخت گروه جدید" }).click();
  const createDialog = pageA.getByRole("dialog");
  await createDialog.getByLabel("نام گروه").fill("گروه فعالیت آزمایشی");
  await createDialog.getByRole("button", { name: "ساخت گروه", exact: true }).click();
  await expect(pageA).toHaveURL(/\/app\/groups\/[0-9a-f-]+$/);

  await pageA.getByRole("tab", { name: "اعضا" }).click();
  await pageA.getByLabel("نام نمایشی").fill("مهمان فعالیت");
  await pageA.getByRole("button", { name: "افزودن مهمان" }).click();
  await expect(pageA.getByText("مهمان فعالیت", { exact: true }).first()).toBeVisible();

  // The dock is pinned to the bottom and starts at zero.
  const dock = pageA.getByTestId("action-dock");
  await expect(dock).toBeVisible();
  await expect(dock.getByText("مجموع هزینه‌های گروه")).toBeVisible();
  await expect(dock.getByText("سهم من")).toBeVisible();

  // Record the expense THROUGH the dock's own «ثبت هزینه» button.
  await dock.getByRole("button", { name: "ثبت هزینه", exact: true }).click();
  const expenseDialog = pageA.getByRole("dialog");
  await expenseDialog.getByLabel("توضیح").fill("شام فعالیت");
  await expenseDialog.getByLabel("مبلغ کل (تومان)").fill("60000");
  await expenseDialog.getByRole("button", { name: "ثبت هزینه", exact: true }).click();
  await expect(expenseDialog).toBeHidden();

  await expect(dock.getByText("۶۰٬۰۰۰ تومان")).toBeVisible();
  await expect(dock.getByText("۳۰٬۰۰۰ تومان")).toBeVisible();

  // Record the settlement guest → A, 30,000, from the «تسویه‌ها» tab.
  await pageA.getByRole("tab", { name: "تسویه‌ها" }).click();
  const form = pageA.locator("form").filter({ hasText: "ثبت تسویه" }).last();
  await form.getByLabel("پرداخت‌کننده").selectOption({ label: "مهمان فعالیت" });
  await form.getByLabel("دریافت‌کننده").selectOption({ label: A });
  await form.getByLabel("مبلغ (تومان)").fill("30000");
  await form.getByRole("button", { name: "ثبت تسویه" }).click();
  await expect(
    pageA.locator("li").filter({ hasText: "مهمان فعالیت" }).filter({ hasText: "تسویه" }).first(),
  ).toBeVisible();

  // The dock totals are unchanged by the settlement.
  await expect(dock.getByText("۶۰٬۰۰۰ تومان")).toBeVisible();
  await expect(dock.getByText("۳۰٬۰۰۰ تومان")).toBeVisible();

  // The «فعالیت» timeline shows both events with their amounts.
  await pageA.getByRole("tab", { name: "فعالیت" }).click();
  await expect(pageA.getByText(/هزینهٔ «شام فعالیت» را ثبت کرد/)).toBeVisible();
  await expect(pageA.getByText(/مهمان فعالیت به کاربر الف تسویه کرد/)).toBeVisible();
  await expect(pageA.getByText("۳۰٬۰۰۰ تومان").first()).toBeVisible();
});
