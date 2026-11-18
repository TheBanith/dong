import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * Steal T3+A1 tests (DEC-2026-11-18-C): the real activity + totals HTTP
 * handlers against dong_test.
 *
 * - Totals life-cycle: fresh group → 0/0; after expenses the group
 *   total and the caller's share follow; a settlement changes NOTHING
 *   (settlements are not expenses); a soft-deleted expense drops out
 *   of both sums.
 * - Activity: the timeline carries expense created/updated/deleted,
 *   settlement created/voided and member claimed/added events, newest
 *   first, with actor, description and amount resolved from the source
 *   rows; access control matches the other group endpoints (anonymous
 *   401, non-member 404, inactive member 403).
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
}

const PASSWORD = "sup3r-secret-pw";

let registerRoute: RouteModule;
let activityRoute: RouteModule;
let totalsRoute: RouteModule;
let groups: typeof import("@/modules/groups/service");
let members: typeof import("@/modules/members/service");
let expenses: typeof import("@/modules/expenses/service");
let settlements: typeof import("@/modules/settlements/service");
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
  return `${prefix}-${emailCounter}@act.example`;
}

async function registerAndGetCookie(
  email: string,
  displayName: string,
): Promise<{ cookie: string; userId: string }> {
  const ip = `203.0.113.${100 + emailCounter}`;
  const res = await registerRoute.POST!(
    jsonRequest(
      "http://test/api/v1/auth/register",
      "POST",
      { email, display_name: displayName, password: PASSWORD },
      undefined,
      { "x-forwarded-for": ip },
    ),
  );
  expect(res.status).toBe(201);
  const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0];
  const { rows } = await testPool.query<{ id: string }>(
    "SELECT id FROM users WHERE lower(email) = $1",
    [email.toLowerCase()],
  );
  return { cookie, userId: rows[0].id };
}

interface Fixture {
  groupId: string;
  cookieA: string;
  cookieB: string;
  cookieOutsider: string;
  aId: string;
  bId: string;
  aMember: string;
  bMember: string;
}

let f: Fixture;
let keyCounter = 0;

function writeCtx(tag: string): { idempotencyKey: string; requestHash: string } {
  keyCounter += 1;
  return {
    idempotencyKey: `act-key-${keyCounter}`,
    requestHash: idempotency.hashRequest("POST", tag, { n: keyCounter }),
  };
}

async function buildFixture(): Promise<Fixture> {
  const a = await registerAndGetCookie(uniqueEmail("a"), "الف");
  const bEmail = uniqueEmail("b");
  const b = await registerAndGetCookie(bEmail, "ب");
  const outsider = await registerAndGetCookie(uniqueEmail("out"), "غریبه");

  const group = await groups.createGroup(a.userId, { name: "گروه فعالیت" });
  const guest = await members.addGuestMember(a.userId, group.group.id, { displayName: "ب" });
  await members.inviteMember(a.userId, group.group.id, guest.id, { email: bEmail });
  const { rows } = await testPool.query<{ text_body: string }>(
    "SELECT text_body FROM email_outbox WHERE lower(to_email) = $1 ORDER BY created_at DESC LIMIT 1",
    [bEmail.toLowerCase()],
  );
  const { member: bMember } = await members.acceptInvitation(b.userId, {
    token: tokenFromOutboxBody(rows[0].text_body),
  });

  return {
    groupId: group.group.id,
    cookieA: a.cookie,
    cookieB: b.cookie,
    cookieOutsider: outsider.cookie,
    aId: a.userId,
    bId: b.userId,
    aMember: group.member.id,
    bMember: bMember.id,
  };
}

async function createExpense(
  description: string,
  total: bigint,
): Promise<{ id: string; current_version: number }> {
  const today = new Date().toISOString().slice(0, 10);
  const { body } = await expenses.createExpense(
    f.aId,
    f.groupId,
    {
      description,
      totalAmount: total,
      expenseDate: today,
      categoryId: null,
      note: null,
      splitMethod: "EQUAL",
      payers: [{ memberId: f.aMember, amount: total }],
      participants: [{ memberId: f.aMember }, { memberId: f.bMember }],
    },
    writeCtx("/expenses"),
  );
  return body as unknown as { id: string; current_version: number };
}

async function getTotals(cookie: string): Promise<{ group_total: string; my_share: string }> {
  const res = await totalsRoute.GET!(
    jsonRequest(`http://test/api/v1/groups/${f.groupId}/totals`, "GET", undefined, cookie),
    params({ id: f.groupId }),
  );
  expect(res.status).toBe(200);
  const body = (await res.json()) as { group_total: string; my_share: string };
  return { group_total: body.group_total, my_share: body.my_share };
}

interface ActivityBody {
  events: Array<{
    type: string;
    summary: string;
    amount: string | null;
    actor_name: string | null;
    description: string | null;
    created_at: string;
  }>;
  next_cursor: string | null;
}

async function getActivity(cookie: string, query = ""): Promise<{ res: Response; body: ActivityBody }> {
  const res = await activityRoute.GET!(
    jsonRequest(`http://test/api/v1/groups/${f.groupId}/activity${query}`, "GET", undefined, cookie),
    params({ id: f.groupId }),
  );
  return { res, body: (await res.json()) as ActivityBody };
}

beforeAll(async () => {
  await ensureTestMigrations();
  registerRoute = await import("@/app/api/v1/auth/register/route");
  activityRoute = await import("@/app/api/v1/groups/[id]/activity/route");
  totalsRoute = await import("@/app/api/v1/groups/[id]/totals/route");
  groups = await import("@/modules/groups/service");
  members = await import("@/modules/members/service");
  expenses = await import("@/modules/expenses/service");
  settlements = await import("@/modules/settlements/service");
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

describe("GET /groups/{id}/totals — Action Dock totals", () => {
  it("life-cycle: 0 → expenses count, settlements excluded, soft-delete excluded", async () => {
    // Fresh group: no expenses yet.
    expect(await getTotals(f.cookieA)).toEqual({ group_total: "0", my_share: "0" });

    // 100,000 paid by A, split equally A/B → group 100,000, A's share 50,000.
    const first = await createExpense("هزینه اول", 100000n);
    expect(await getTotals(f.cookieA)).toEqual({ group_total: "100000", my_share: "50000" });
    // B sees the same group total; B's own share is also 50,000.
    expect(await getTotals(f.cookieB)).toEqual({ group_total: "100000", my_share: "50000" });

    // A second 30,000 expense: totals accumulate (A share +15,000).
    await createExpense("هزینه دوم", 30000n);
    expect(await getTotals(f.cookieA)).toEqual({ group_total: "130000", my_share: "65000" });

    // A settlement is NOT an expense: totals must not move.
    await settlements.createSettlement(
      f.bId,
      f.groupId,
      {
        payerMemberId: f.bMember,
        receiverMemberId: f.aMember,
        amount: 50000n,
        settledOn: null,
        note: null,
      },
      writeCtx("/settlements"),
    );
    expect(await getTotals(f.cookieA)).toEqual({ group_total: "130000", my_share: "65000" });

    // Soft-deleting the first expense removes it (and A's share of it).
    await expenses.deleteExpense(f.aId, f.groupId, first.id, writeCtx("/expenses/delete"));
    expect(await getTotals(f.cookieA)).toEqual({ group_total: "30000", my_share: "15000" });
  });

  it("401 anonymous, 404 non-member", async () => {
    const anon = await totalsRoute.GET!(
      jsonRequest(`http://test/api/v1/groups/${f.groupId}/totals`, "GET"),
      params({ id: f.groupId }),
    );
    expect(anon.status).toBe(401);

    const outsider = await totalsRoute.GET!(
      jsonRequest(`http://test/api/v1/groups/${f.groupId}/totals`, "GET", undefined, f.cookieOutsider),
      params({ id: f.groupId }),
    );
    expect(outsider.status).toBe(404);
    expect(((await outsider.json()) as { error: { code: string } }).error.code).toBe(
      "GROUP_NOT_FOUND",
    );
  });
});

describe("GET /groups/{id}/activity — Timeline feed", () => {
  it("carries member, expense and settlement events, newest first", async () => {
    const expense = await createExpense("شام گروهی", 90000n);

    // Update it (new total 120,000), then settle B → A 60,000 and void it.
    const today = new Date().toISOString().slice(0, 10);
    await expenses.updateExpense(
      f.aId,
      f.groupId,
      expense.id,
      {
        description: "شام گروهی",
        totalAmount: 120000n,
        expenseDate: today,
        categoryId: null,
        note: null,
        splitMethod: "EQUAL",
        payers: [{ memberId: f.aMember, amount: 120000n }],
        participants: [{ memberId: f.aMember }, { memberId: f.bMember }],
        expectedVersion: expense.current_version,
      },
      writeCtx("/expenses/update"),
    );
    const { body: settlement } = await settlements.createSettlement(
      f.bId,
      f.groupId,
      {
        payerMemberId: f.bMember,
        receiverMemberId: f.aMember,
        amount: 60000n,
        settledOn: null,
        note: null,
      },
      writeCtx("/settlements"),
    );
    await settlements.voidSettlement(
      f.bId,
      f.groupId,
      settlement.id,
      { reason: "اشتباه" },
      writeCtx("/settlements/void"),
    );
    // Deleting the expense must still leave a readable feed event.
    await expenses.deleteExpense(f.aId, f.groupId, expense.id, writeCtx("/expenses/delete"));

    const { res, body } = await getActivity(f.cookieB);
    expect(res.status).toBe(200);
    const types = body.events.map((e) => e.type);
    // Newest first: delete → void → settlement → update → create →
    // claim (fixture) → guest added (fixture).
    expect(types).toEqual([
      "EXPENSE_DELETED",
      "SETTLEMENT_VOIDED",
      "SETTLEMENT_CREATED",
      "EXPENSE_UPDATED",
      "EXPENSE_CREATED",
      "MEMBER_CLAIMED",
      "MEMBER_ADDED",
    ]);

    const byType = new Map(body.events.map((e) => [e.type, e]));
    const created = byType.get("EXPENSE_CREATED")!;
    expect(created.description).toBe("شام گروهی");
    expect(created.amount).toBe("90000"); // the value AT creation time
    expect(created.actor_name).toBe("الف");
    expect(created.summary).toContain("شام گروهی");

    const deleted = byType.get("EXPENSE_DELETED")!;
    expect(deleted.description).toBe("شام گروهی"); // resolved from the soft-deleted row
    expect(deleted.amount).toBe("120000");

    const settled = byType.get("SETTLEMENT_CREATED")!;
    expect(settled.amount).toBe("60000");
    expect(settled.summary).toContain("ب");
    expect(settled.summary).toContain("الف");

    const voided = byType.get("SETTLEMENT_VOIDED")!;
    expect(voided.amount).toBe("60000"); // from the joined settlement row
    expect(voided.summary).toContain("لغو");

    const claimed = byType.get("MEMBER_CLAIMED")!;
    expect(claimed.summary).toContain("به گروه پیوست");
    expect(claimed.amount).toBeNull();

    // Strictly non-increasing timestamps.
    const stamps = body.events.map((e) => e.created_at);
    expect([...stamps].sort().reverse()).toEqual(stamps);
  });

  it("paginates with the cursor", async () => {
    await createExpense("هزینه یک", 10000n);
    await createExpense("هزینه دو", 20000n);
    const first = await getActivity(f.cookieA, "?limit=2");
    expect(first.body.events).toHaveLength(2);
    expect(first.body.next_cursor).not.toBeNull();
    const second = await getActivity(f.cookieA, `?limit=2&cursor=${first.body.next_cursor}`);
    expect(second.body.events.length).toBeGreaterThan(0);
    const ids = new Set([...first.body.events, ...second.body.events].map((e) => e.summary));
    expect(ids.size).toBe(first.body.events.length + second.body.events.length);
  });

  it("401 anonymous, 404 non-member, 403 inactive member", async () => {
    const anon = await activityRoute.GET!(
      jsonRequest(`http://test/api/v1/groups/${f.groupId}/activity`, "GET"),
      params({ id: f.groupId }),
    );
    expect(anon.status).toBe(401);

    const { res: outsiderRes } = await getActivity(f.cookieOutsider);
    expect(outsiderRes.status).toBe(404);

    // A fresh group where B is a member with zero balance can be
    // deactivated; afterwards the feed refuses with MEMBER_INACTIVE.
    const g2 = await groups.createGroup(f.aId, { name: "گروه دوم" });
    const guest2 = await members.addGuestMember(f.aId, g2.group.id, { displayName: "ب" });
    const bEmailRows = await testPool.query<{ email: string }>(
      "SELECT email FROM users WHERE id = $1",
      [f.bId],
    );
    await members.inviteMember(f.aId, g2.group.id, guest2.id, { email: bEmailRows.rows[0].email });
    const { rows } = await testPool.query<{ text_body: string }>(
      "SELECT text_body FROM email_outbox WHERE lower(to_email) = $1 ORDER BY created_at DESC LIMIT 1",
      [bEmailRows.rows[0].email.toLowerCase()],
    );
    const { member: bMember2 } = await members.acceptInvitation(f.bId, {
      token: tokenFromOutboxBody(rows[0].text_body),
    });
    await members.deactivateMember(f.aId, g2.group.id, bMember2.id);
    const res = await activityRoute.GET!(
      jsonRequest(`http://test/api/v1/groups/${g2.group.id}/activity`, "GET", undefined, f.cookieB),
      params({ id: g2.group.id }),
    );
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("MEMBER_INACTIVE");
  });
});
