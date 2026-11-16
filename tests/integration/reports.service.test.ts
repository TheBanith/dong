import { toGregorian } from "jalaali-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * Phase 9 integration tests against the REAL local PostgreSQL (dong_test):
 * the Jalali monthly report (RPT-1) and CSV export (RPT-2). Expenses are
 * seeded straddling a Jalali month boundary — the last day of Esfand
 * 1403 (1403 is a leap year, so 12/30 exists) vs the first day of
 * Farvardin 1404 — with the Gregorian equivalents computed by the same
 * jalaali-js library the service uses, so the bucketing rule (by
 * expense_date, not created_at) is what is actually verified.
 */

process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgres://dong:dong_dev_local@127.0.0.1:5432/dong_test";
process.env.APP_DATABASE_URL =
  process.env.APP_TEST_DATABASE_URL ??
  "postgres://dong_app:dong_app_local@127.0.0.1:5432/dong_test";
process.env.APP_BASE_URL = "http://localhost:3000";

import {
  ensureTestMigrations,
  testPool,
  tokenFromOutboxBody,
  truncateAuthTables,
  truncateExpenseTables,
  truncateGroupTables,
  truncateNotificationTables,
  truncateSettlementTables,
} from "../helpers/test-db";

type AuthService = typeof import("@/modules/auth/service");
type GroupService = typeof import("@/modules/groups/service");
type MemberService = typeof import("@/modules/members/service");
type CategoriesService = typeof import("@/modules/groups/categories");
type ExpenseService = typeof import("@/modules/expenses/service");
type ReportsService = typeof import("@/modules/reports/service");
type Idempotency = typeof import("@/modules/expenses/idempotency");
type DbModule = typeof import("@/db");

let auth: AuthService;
let groups: GroupService;
let members: MemberService;
let categoriesSvc: CategoriesService;
let expenses: ExpenseService;
let reports: ReportsService;
let idempotency: Idempotency;
let dbModule: DbModule;

const PASSWORD = "sup3r-secret-pw";

async function registerUser(email: string, displayName: string): Promise<{ userId: string }> {
  await auth.requestRegistration(email);
  const { rows } = await testPool.query<{ text_body: string }>(
    "SELECT text_body FROM email_outbox WHERE lower(to_email) = $1 ORDER BY created_at DESC LIMIT 1",
    [email.toLowerCase()],
  );
  const raw = tokenFromOutboxBody(rows[0].text_body);
  const { user } = await auth.completeRegistration({ token: raw, displayName, password: PASSWORD });
  return { userId: user.id };
}

async function inviteTokenFor(email: string): Promise<string> {
  const { rows } = await testPool.query<{ text_body: string }>(
    "SELECT text_body FROM email_outbox WHERE lower(to_email) = $1 ORDER BY created_at DESC LIMIT 1",
    [email.toLowerCase()],
  );
  return tokenFromOutboxBody(rows[0].text_body);
}

function gregorianOf(jy: number, jm: number, jd: number): string {
  const { gy, gm, gd } = toGregorian(jy, jm, jd);
  return `${gy}-${String(gm).padStart(2, "0")}-${String(gd).padStart(2, "0")}`;
}

interface Fixture {
  groupId: string;
  aId: string;
  bId: string;
  outsiderId: string;
  aMember: string;
  bMember: string;
  categoryId: string;
}

let f: Fixture;
let keyCounter = 0;
function writeCtx(): { idempotencyKey: string; requestHash: string } {
  keyCounter += 1;
  return {
    idempotencyKey: `rpt-key-${keyCounter}`,
    requestHash: idempotency.hashRequest("POST", "/test", { n: keyCounter }),
  };
}

type ExpenseInput = import("@/modules/expenses/service").ExpenseInput;

async function seedExpense(
  description: string,
  expenseDate: string,
  total: bigint,
  categoryId: string | null,
): Promise<string> {
  const input: ExpenseInput = {
    description,
    totalAmount: total,
    expenseDate,
    categoryId,
    note: null,
    splitMethod: "EQUAL",
    payers: [{ memberId: f.aMember, amount: total }],
    participants: [{ memberId: f.aMember }, { memberId: f.bMember }],
  };
  const { body } = await expenses.createExpense(f.aId, f.groupId, input, writeCtx());
  return body.id;
}

/** Esfand 1403: 100,000 (food). Farvardin 1404: 200,000 (food) + 50,000
 *  (no category) + a deleted 999,000. Ordibehesht 1404: 70,000. */
async function seedBoundaryExpenses(): Promise<void> {
  await seedExpense("هزینه اسفند", gregorianOf(1403, 12, 30), 100000n, f.categoryId);
  await seedExpense("ناهار فروردین", gregorianOf(1404, 1, 1), 200000n, f.categoryId);
  await seedExpense("خرید فروردین", gregorianOf(1404, 1, 31), 50000n, null);
  await seedExpense("هزینه اردیبهشت", gregorianOf(1404, 2, 1), 70000n, f.categoryId);
  const deletedId = await seedExpense("حذف‌شده", gregorianOf(1404, 1, 15), 999000n, f.categoryId);
  await expenses.deleteExpense(f.aId, f.groupId, deletedId, writeCtx());
}

beforeAll(async () => {
  await ensureTestMigrations();
  auth = await import("@/modules/auth/service");
  groups = await import("@/modules/groups/service");
  members = await import("@/modules/members/service");
  categoriesSvc = await import("@/modules/groups/categories");
  expenses = await import("@/modules/expenses/service");
  reports = await import("@/modules/reports/service");
  idempotency = await import("@/modules/expenses/idempotency");
  dbModule = await import("@/db");
});

beforeEach(async () => {
  await truncateSettlementTables();
  await truncateExpenseTables();
  await truncateGroupTables();
  await truncateAuthTables();
  await truncateNotificationTables();

  const a = await registerUser("a@rpt.example", "الف");
  const group = await groups.createGroup(a.userId, { name: "گروه گزارش" });
  const bUser = await registerUser("b@rpt.example", "ب");
  const guest = await members.addGuestMember(a.userId, group.group.id, { displayName: "ب" });
  await members.inviteMember(a.userId, group.group.id, guest.id, { email: "b@rpt.example" });
  const token = await inviteTokenFor("b@rpt.example");
  const { member: bMember } = await members.acceptInvitation(bUser.userId, { token });
  const outsider = await registerUser("outsider@rpt.example", "غریبه");
  const cats = await categoriesSvc.listCategories(a.userId, group.group.id);

  f = {
    groupId: group.group.id,
    aId: a.userId,
    bId: bUser.userId,
    outsiderId: outsider.userId,
    aMember: group.member.id,
    bMember: bMember.id,
    categoryId: cats[0].id,
  };
});

afterAll(async () => {
  await dbModule?.pool.end().catch(() => undefined);
  await dbModule?.appPool.end().catch(() => undefined);
  await testPool.end();
});

describe("monthly report (RPT-1)", () => {
  it("buckets by expense_date across the Jalali boundary; deleted excluded", async () => {
    await seedBoundaryExpenses();

    const farvardin = await reports.getMonthlyReport(f.aId, f.groupId, 1404, 1);
    expect(farvardin.from).toBe(gregorianOf(1404, 1, 1));
    expect(farvardin.to).toBe(gregorianOf(1404, 1, 31));
    expect(farvardin.total_amount).toBe(250000);
    expect(farvardin.expense_count).toBe(2);

    const food = farvardin.categories.find((c) => c.category_id === f.categoryId);
    expect(food).toMatchObject({ total_amount: 200000, expense_count: 1 });
    const none = farvardin.categories.find((c) => c.category_id === null);
    expect(none).toMatchObject({ total_amount: 50000, expense_count: 1 });

    const aRow = farvardin.members.find((m) => m.member_id === f.aMember);
    const bRow = farvardin.members.find((m) => m.member_id === f.bMember);
    expect(aRow).toMatchObject({ paid_total: 250000, share_total: 125000 });
    expect(bRow).toMatchObject({ paid_total: 0, share_total: 125000 });

    const esfand = await reports.getMonthlyReport(f.bId, f.groupId, 1403, 12);
    expect(esfand.total_amount).toBe(100000);
    expect(esfand.expense_count).toBe(1);
  });

  it("empty month → zeros, empty categories, members still listed at 0", async () => {
    await seedBoundaryExpenses();
    const empty = await reports.getMonthlyReport(f.aId, f.groupId, 1404, 3);
    expect(empty.total_amount).toBe(0);
    expect(empty.expense_count).toBe(0);
    expect(empty.categories).toEqual([]);
    expect(empty.members.length).toBeGreaterThanOrEqual(2);
    expect(empty.members.every((m) => m.paid_total === 0 && m.share_total === 0)).toBe(true);
  });

  it("non-member gets 404; invalid year/month gets 400 VALIDATION_FAILED", async () => {
    await expect(reports.getMonthlyReport(f.outsiderId, f.groupId, 1404, 1)).rejects.toMatchObject(
      { code: "GROUP_NOT_FOUND", status: 404 },
    );
    await expect(reports.getMonthlyReport(f.aId, f.groupId, 1404, 13)).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
      status: 400,
    });
    await expect(reports.getMonthlyReport(f.aId, f.groupId, 999, 1)).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
      status: 400,
    });
  });
});

describe("CSV export (RPT-2)", () => {
  it("starts with the UTF-8 BOM, has the Persian header and the seeded expenses", async () => {
    await seedBoundaryExpenses();
    const { filename, csv } = await reports.buildMonthlyReportCsv(f.aId, f.groupId, 1404, 1);
    expect(filename).toBe("dong-report-1404-01.csv");

    const bytes = Buffer.from(csv, "utf8");
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);

    expect(csv).toContain("تاریخ");
    expect(csv).toContain("ناهار فروردین");
    expect(csv).toContain("خرید فروردین");
    expect(csv).toContain("1404/01/01"); // Jalali date of the Farvardin expense
    expect(csv).toContain("200000"); // plain integer, no separators
    expect(csv).not.toContain("حذف‌شده"); // deleted expense excluded
    expect(csv).not.toContain("هزینه اسفند"); // other month excluded
  });
});
