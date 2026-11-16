import { toJalaali } from "jalaali-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * Route-level Phase 9 tests: the real notifications / preferences /
 * reports HTTP handlers + real session cookies against dong_test — 401
 * without a session, the list → mark-read round trip, the preferences
 * round trip over HTTP (incl. a Zod 400), the monthly report endpoint
 * (400 on an invalid month, 404 for a non-member) and the CSV download
 * (BOM bytes, content headers) exactly as a client would see them.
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

interface RouteModule {
  POST?(req: Request, ...rest: unknown[]): Promise<Response>;
  GET?(req: Request, ...rest: unknown[]): Promise<Response>;
  PUT?(req: Request, ...rest: unknown[]): Promise<Response>;
}

const PASSWORD = "sup3r-secret-pw";

let registerRequest: RouteModule;
let registerComplete: RouteModule;
let notificationsRoute: RouteModule;
let readRoute: RouteModule;
let preferencesRoute: RouteModule;
let monthlyRoute: RouteModule;
let csvRoute: RouteModule;
let auth: typeof import("@/modules/auth/service");
let groups: typeof import("@/modules/groups/service");
let members: typeof import("@/modules/members/service");
let expenses: typeof import("@/modules/expenses/service");
let idempotency: typeof import("@/modules/expenses/idempotency");
let dbModule: typeof import("@/db");

function jsonRequest(
  url: string,
  method: string,
  body?: unknown,
  cookie?: string,
  headers: Record<string, string> = {},
): Request {
  return new Request(url, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(cookie ? { cookie } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

const params = <T extends Record<string, string>>(p: T) => ({ params: Promise.resolve(p) });

let emailCounter = 0;
function uniqueEmail(prefix: string): string {
  emailCounter += 1;
  return `${prefix}-${emailCounter}@ntf.example`;
}

async function registerAndGetCookie(
  email: string,
  displayName: string,
): Promise<{ cookie: string; userId: string }> {
  const ip = `203.0.113.${emailCounter}`;
  await registerRequest.POST!(
    jsonRequest("http://test/api/v1/auth/register/request", "POST", { email }, undefined, {
      "x-forwarded-for": ip,
    }),
  );
  const { rows } = await testPool.query<{ text_body: string }>(
    "SELECT text_body FROM email_outbox WHERE lower(to_email) = $1 ORDER BY created_at DESC LIMIT 1",
    [email.toLowerCase()],
  );
  const token = tokenFromOutboxBody(rows[0].text_body);
  const res = await registerComplete.POST!(
    jsonRequest("http://test/api/v1/auth/register/complete", "POST", {
      token,
      display_name: displayName,
      password: PASSWORD,
    }),
  );
  expect(res.status).toBe(201);
  const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0];
  const { rows: userRows } = await testPool.query<{ id: string }>(
    "SELECT id FROM users WHERE lower(email) = $1",
    [email.toLowerCase()],
  );
  return { cookie, userId: userRows[0].id };
}

interface HttpFixture {
  groupId: string;
  cookieA: string;
  cookieB: string;
  cookieOutsider: string;
  aId: string;
  aMember: string;
  bMember: string;
}

let f: HttpFixture;
let keyCounter = 0;

async function buildFixture(): Promise<HttpFixture> {
  const a = await registerAndGetCookie(uniqueEmail("http-a"), "الف");
  const bEmail = uniqueEmail("http-b");
  const b = await registerAndGetCookie(bEmail, "ب");
  const outsider = await registerAndGetCookie(uniqueEmail("http-out"), "غریبه");

  const group = await groups.createGroup(a.userId, { name: "گروه اعلان وب" });
  const guest = await members.addGuestMember(a.userId, group.group.id, { displayName: "ب" });
  await members.inviteMember(a.userId, group.group.id, guest.id, { email: bEmail });
  const { rows } = await testPool.query<{ text_body: string }>(
    "SELECT text_body FROM email_outbox WHERE lower(to_email) = $1 ORDER BY created_at DESC LIMIT 1",
    [bEmail.toLowerCase()],
  );
  const { member: bMember } = await members.acceptInvitation(b.userId, {
    token: tokenFromOutboxBody(rows[0].text_body),
  });
  await truncateNotificationTables(); // drop the fixture's MEMBER_INVITED rows

  return {
    groupId: group.group.id,
    cookieA: a.cookie,
    cookieB: b.cookie,
    cookieOutsider: outsider.cookie,
    aId: a.userId,
    aMember: group.member.id,
    bMember: bMember.id,
  };
}

/** An expense dated TODAY (Gregorian) so it lands in the current Jalali month. */
async function seedExpenseToday(): Promise<void> {
  keyCounter += 1;
  const today = new Date().toISOString().slice(0, 10);
  await expenses.createExpense(
    f.aId,
    f.groupId,
    {
      description: "هزینه امروز",
      totalAmount: 90000n,
      expenseDate: today,
      categoryId: null,
      note: null,
      splitMethod: "EQUAL",
      payers: [{ memberId: f.aMember, amount: 90000n }],
      participants: [{ memberId: f.aMember }, { memberId: f.bMember }],
    },
    {
      idempotencyKey: `http-key-${keyCounter}`,
      requestHash: idempotency.hashRequest("POST", "/test", { n: keyCounter }),
    },
  );
}

function currentJalali(): { year: number; month: number } {
  const j = toJalaali(new Date());
  return { year: j.jy, month: j.jm };
}

beforeAll(async () => {
  await ensureTestMigrations();
  registerRequest = await import("@/app/api/v1/auth/register/request/route");
  registerComplete = await import("@/app/api/v1/auth/register/complete/route");
  notificationsRoute = await import("@/app/api/v1/notifications/route");
  readRoute = await import("@/app/api/v1/notifications/read/route");
  preferencesRoute = await import("@/app/api/v1/notification-preferences/route");
  monthlyRoute = await import("@/app/api/v1/groups/[id]/reports/monthly/route");
  csvRoute = await import("@/app/api/v1/groups/[id]/reports/export.csv/route");
  auth = await import("@/modules/auth/service");
  void auth;
  groups = await import("@/modules/groups/service");
  members = await import("@/modules/members/service");
  expenses = await import("@/modules/expenses/service");
  idempotency = await import("@/modules/expenses/idempotency");
  dbModule = await import("@/db");
});

beforeEach(async () => {
  await truncateSettlementTables();
  await truncateExpenseTables();
  await truncateGroupTables();
  await truncateAuthTables();
  await truncateNotificationTables();
  f = await buildFixture();
});

afterAll(async () => {
  await dbModule?.pool.end().catch(() => undefined);
  await dbModule?.appPool.end().catch(() => undefined);
  await testPool.end();
});

describe("notifications endpoints", () => {
  it("401 without a session; list → read → unread 0 round trip", async () => {
    const anon = await notificationsRoute.GET!(jsonRequest("http://test/api/v1/notifications", "GET"));
    expect(anon.status).toBe(401);

    await seedExpenseToday();
    const listRes = await notificationsRoute.GET!(
      jsonRequest("http://test/api/v1/notifications", "GET", undefined, f.cookieB),
    );
    expect(listRes.status).toBe(200);
    const list = (await listRes.json()) as {
      unread_count: number;
      notifications: Array<{ id: string; type: string; summary: string }>;
    };
    expect(list.unread_count).toBe(1);
    expect(list.notifications).toHaveLength(1);
    expect(list.notifications[0].type).toBe("EXPENSE_CREATED");
    expect(list.notifications[0].summary).toContain("هزینه امروز");

    const readRes = await readRoute.POST!(
      jsonRequest(
        "http://test/api/v1/notifications/read",
        "POST",
        { ids: [list.notifications[0].id] },
        f.cookieB,
      ),
    );
    expect(readRes.status).toBe(200);
    expect(await readRes.json()).toEqual({ updated: 1 });

    const after = (await (
      await notificationsRoute.GET!(
        jsonRequest("http://test/api/v1/notifications", "GET", undefined, f.cookieB),
      )
    ).json()) as { unread_count: number };
    expect(after.unread_count).toBe(0);
  });

  it("read with an empty body → 400 VALIDATION_FAILED", async () => {
    const res = await readRoute.POST!(
      jsonRequest("http://test/api/v1/notifications/read", "POST", {}, f.cookieB),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("VALIDATION_FAILED");
  });
});

describe("preferences endpoints", () => {
  it("GET defaults → PUT partial → GET reflects; unknown type key → 400", async () => {
    const get1 = await preferencesRoute.GET!(
      jsonRequest("http://test/api/v1/notification-preferences", "GET", undefined, f.cookieB),
    );
    expect(get1.status).toBe(200);
    const prefs1 = (await get1.json()) as {
      email: Record<string, boolean>;
      inapp: Record<string, boolean>;
    };
    expect(prefs1.email.EXPENSE_CREATED).toBe(true);
    expect(prefs1.email.SETTLEMENT_CREATED).toBe(false);
    expect(prefs1.inapp.EXPENSE_CREATED).toBe(true);

    const put = await preferencesRoute.PUT!(
      jsonRequest(
        "http://test/api/v1/notification-preferences",
        "PUT",
        { email: { SETTLEMENT_CREATED: true } },
        f.cookieB,
      ),
    );
    expect(put.status).toBe(200);
    expect(((await put.json()) as { email: Record<string, boolean> }).email.SETTLEMENT_CREATED).toBe(
      true,
    );

    const bad = await preferencesRoute.PUT!(
      jsonRequest(
        "http://test/api/v1/notification-preferences",
        "PUT",
        { email: { NOPE: true } },
        f.cookieB,
      ),
    );
    expect(bad.status).toBe(400);
  });
});

describe("report endpoints", () => {
  it("monthly report for the current Jalali month shows today's expense", async () => {
    await seedExpenseToday();
    const { year, month } = currentJalali();
    const res = await monthlyRoute.GET!(
      jsonRequest(
        `http://test/api/v1/groups/${f.groupId}/reports/monthly?year=${year}&month=${month}`,
        "GET",
        undefined,
        f.cookieB,
      ),
      params({ id: f.groupId }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { total_amount: number; expense_count: number };
    expect(body.total_amount).toBe(90000);
    expect(body.expense_count).toBe(1);
  });

  it("invalid month → 400; non-member → 404 (monthly + CSV)", async () => {
    const bad = await monthlyRoute.GET!(
      jsonRequest(
        `http://test/api/v1/groups/${f.groupId}/reports/monthly?year=1404&month=13`,
        "GET",
        undefined,
        f.cookieB,
      ),
      params({ id: f.groupId }),
    );
    expect(bad.status).toBe(400);

    const { year, month } = currentJalali();
    const outsiderMonthly = await monthlyRoute.GET!(
      jsonRequest(
        `http://test/api/v1/groups/${f.groupId}/reports/monthly?year=${year}&month=${month}`,
        "GET",
        undefined,
        f.cookieOutsider,
      ),
      params({ id: f.groupId }),
    );
    expect(outsiderMonthly.status).toBe(404);

    const outsiderCsv = await csvRoute.GET!(
      jsonRequest(
        `http://test/api/v1/groups/${f.groupId}/reports/export.csv?year=${year}&month=${month}`,
        "GET",
        undefined,
        f.cookieOutsider,
      ),
      params({ id: f.groupId }),
    );
    expect(outsiderCsv.status).toBe(404);
  });

  it("CSV downloads with BOM bytes and the right headers", async () => {
    await seedExpenseToday();
    const { year, month } = currentJalali();
    const res = await csvRoute.GET!(
      jsonRequest(
        `http://test/api/v1/groups/${f.groupId}/reports/export.csv?year=${year}&month=${month}`,
        "GET",
        undefined,
        f.cookieA,
      ),
      params({ id: f.groupId }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("content-disposition")).toContain(
      `attachment; filename="dong-report-${year}-${String(month).padStart(2, "0")}.csv"`,
    );
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder("utf-8").decode(bytes);
    expect(text).toContain("هزینه امروز");
    expect(text).toContain("90000");
  });
});
