import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * Route-level Phase 2 tests: real route handlers + real session cookies
 * against dong_test — the HTTP face of the permission contract (T2.4):
 * unauthenticated → 401, non-member → 404 GROUP_NOT_FOUND, MEMBER attempting
 * an admin action → 403 FORBIDDEN_ROLE, happy path create → list → detail.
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
  truncateGroupTables,
} from "../helpers/test-db";

// Method-style signatures are bivariant, so concrete Next route handlers
// (with their specific `params` promise types) fit this shape.
interface RouteModule {
  POST?(req: Request, ...rest: unknown[]): Promise<Response>;
  GET?(req: Request, ...rest: unknown[]): Promise<Response>;
  DELETE?(req: Request, ...rest: unknown[]): Promise<Response>;
}

let registerRoute: RouteModule;
let groupsRoute: RouteModule;
let groupRoute: RouteModule;
let membersRoute: RouteModule;
let acceptRoute: RouteModule;
let expensesRoute: RouteModule;
let expenseRoute: RouteModule;
let rateLimit: typeof import("@/modules/auth/rate-limit");
let dbModule: typeof import("@/db");

function jsonRequest(
  url: string,
  method: string,
  body?: unknown,
  cookie?: string,
  headers?: Record<string, string>,
): Request {
  return new Request(url, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(cookie ? { cookie } : {}),
      ...(headers ?? {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

async function registerAndGetCookie(email: string, displayName: string): Promise<string> {
  // Router auth (DEC-2026-11-18-A): one immediate register call — the
  // old request → outbox-token → complete round-trip is retired.
  const res = await registerRoute.POST!(
    jsonRequest("http://test/api/v1/auth/register", "POST", {
      email,
      display_name: displayName,
      password: "route-password-1",
    }),
  );
  expect(res.status).toBe(201);
  return (res.headers.get("set-cookie") ?? "").split(";")[0];
}

const params = <T extends Record<string, string>>(p: T) => ({ params: Promise.resolve(p) });

beforeAll(async () => {
  await ensureTestMigrations();
  registerRoute = await import("@/app/api/v1/auth/register/route");
  groupsRoute = await import("@/app/api/v1/groups/route");
  groupRoute = await import("@/app/api/v1/groups/[id]/route");
  membersRoute = await import("@/app/api/v1/groups/[id]/members/route");
  acceptRoute = await import("@/app/api/v1/invitations/accept/route");
  expensesRoute = await import("@/app/api/v1/groups/[id]/expenses/route");
  expenseRoute = await import("@/app/api/v1/groups/[id]/expenses/[eid]/route");
  rateLimit = await import("@/modules/auth/rate-limit");
  dbModule = await import("@/db");
});

beforeEach(async () => {
  await truncateGroupTables();
  await truncateAuthTables();
  rateLimit.rateLimiter.reset();
});

afterAll(async () => {
  await dbModule?.pool.end().catch(() => undefined);
  await dbModule?.appPool.end().catch(() => undefined);
  await testPool.end();
});

describe("HTTP groups flow + permission contract", () => {
  it("401 without a session; create → 201; list/detail reflect membership", async () => {
    const anon = await groupsRoute.GET!(jsonRequest("http://test/api/v1/groups", "GET"));
    expect(anon.status).toBe(401);
    expect((await anon.json()).error.code).toBe("UNAUTHENTICATED");

    const cookieA = await registerAndGetCookie("a@example.com", "الف");
    const created = await groupsRoute.POST!(
      jsonRequest("http://test/api/v1/groups", "POST", { name: "گروه الف" }, cookieA),
    );
    expect(created.status).toBe(201);
    const { group } = await created.json();
    expect(group.my_role).toBe("OWNER");
    expect(group.currency_code).toBe("IRR");

    const list = await groupsRoute.GET!(
      jsonRequest("http://test/api/v1/groups", "GET", undefined, cookieA),
    );
    expect((await list.json()).groups).toHaveLength(1);

    const detail = await groupRoute.GET!(
      jsonRequest(`http://test/api/v1/groups/${group.id}`, "GET", undefined, cookieA),
      params({ id: group.id }),
    );
    expect(detail.status).toBe(200);
  });

  it("non-member → 404 GROUP_NOT_FOUND; MEMBER → 403 FORBIDDEN_ROLE on admin action", async () => {
    const cookieA = await registerAndGetCookie("a@example.com", "الف");
    const cookieB = await registerAndGetCookie("b@example.com", "ب");
    const created = await groupsRoute.POST!(
      jsonRequest("http://test/api/v1/groups", "POST", { name: "گروه" }, cookieA),
    );
    const { group } = await created.json();

    const outsider = await groupRoute.GET!(
      jsonRequest(`http://test/api/v1/groups/${group.id}`, "GET", undefined, cookieB),
      params({ id: group.id }),
    );
    expect(outsider.status).toBe(404);
    expect((await outsider.json()).error.code).toBe("GROUP_NOT_FOUND");

    // B joins as a plain MEMBER through the invite→claim flow.
    const guest = await membersRoute.POST!(
      jsonRequest(
        `http://test/api/v1/groups/${group.id}/members`,
        "POST",
        { display_name: "ب" },
        cookieA,
      ),
      params({ id: group.id }),
    );
    expect(guest.status).toBe(201);
    const { member: guestMember } = await guest.json();

    const inviteRoute = await import("@/app/api/v1/groups/[id]/members/[mid]/invite/route");
    const invited = await inviteRoute.POST!(
      jsonRequest(
        `http://test/api/v1/groups/${group.id}/members/${guestMember.id}/invite`,
        "POST",
        { email: "b@example.com" },
        cookieA,
      ),
      params({ id: group.id, mid: guestMember.id }),
    );
    expect(invited.status).toBe(200);
    const { rows } = await testPool.query<{ text_body: string }>(
      "SELECT text_body FROM email_outbox WHERE lower(to_email) = 'b@example.com' ORDER BY created_at DESC LIMIT 1",
    );
    const token = tokenFromOutboxBody(rows[0].text_body);
    const accepted = await acceptRoute.POST!(
      jsonRequest("http://test/api/v1/invitations/accept", "POST", { token }, cookieB),
    );
    expect(accepted.status).toBe(200);
    expect((await accepted.json()).member.id).toBe(guestMember.id);

    // Now a MEMBER: adding another guest is an admin action → 403.
    const denied = await membersRoute.POST!(
      jsonRequest(
        `http://test/api/v1/groups/${group.id}/members`,
        "POST",
        { display_name: "ج" },
        cookieB,
      ),
      params({ id: group.id }),
    );
    expect(denied.status).toBe(403);
    expect((await denied.json()).error.code).toBe("FORBIDDEN_ROLE");
  });

  it("non-IRR currency over HTTP → 422 CURRENCY_NOT_SUPPORTED", async () => {
    const cookieA = await registerAndGetCookie("a@example.com", "الف");
    const res = await groupsRoute.POST!(
      jsonRequest(
        "http://test/api/v1/groups",
        "POST",
        { name: "یورویی", currency_id: "EUR" },
        cookieA,
      ),
    );
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe("CURRENCY_NOT_SUPPORTED");
  });
});

describe("GET /groups list fields — Direction B (DEC-2026-11-18-B)", () => {
  interface ListGroup {
    id: string;
    member_count?: number;
    my_balance?: string;
    last_expense?: { description: string; expense_date: string } | null;
    members_preview?: { id: string; display_name: string }[];
  }

  async function listFor(cookie: string): Promise<ListGroup[]> {
    const res = await groupsRoute.GET!(
      jsonRequest("http://test/api/v1/groups", "GET", undefined, cookie),
    );
    expect(res.status).toBe(200);
    return (await res.json()).groups as ListGroup[];
  }

  async function createExpense(
    cookie: string,
    groupId: string,
    key: string,
    body: Record<string, unknown>,
  ): Promise<string> {
    const res = await expensesRoute.POST!(
      jsonRequest(`http://test/api/v1/groups/${groupId}/expenses`, "POST", body, cookie, {
        "idempotency-key": key,
      }),
      params({ id: groupId }),
    );
    expect(res.status).toBe(201);
    return (await res.json()).id as string;
  }

  it("member_count, my_balance, last_expense and members_preview track the group's life", async () => {
    const cookieA = await registerAndGetCookie("a@example.com", "الف");
    const created = await groupsRoute.POST!(
      jsonRequest("http://test/api/v1/groups", "POST", { name: "گروه داشبورد" }, cookieA),
    );
    const { group } = await created.json();
    const memberA: string = group.my_member_id;

    const guestRes = await membersRoute.POST!(
      jsonRequest(
        `http://test/api/v1/groups/${group.id}/members`,
        "POST",
        { display_name: "مهمان" },
        cookieA,
      ),
      params({ id: group.id }),
    );
    expect(guestRes.status).toBe(201);
    const memberGuest: string = (await guestRes.json()).member.id;

    // Fresh group with one guest: settled (zero) balance, no expenses yet.
    let list = await listFor(cookieA);
    expect(list).toHaveLength(1);
    expect(list[0].member_count).toBe(2);
    expect(list[0].my_balance).toBe("0");
    expect(list[0].last_expense).toBeNull();
    expect(list[0].members_preview?.map((m) => m.display_name)).toEqual(["الف", "مهمان"]);

    // E1: A pays 100,000, split EQUAL with the guest → A is +50,000.
    await createExpense(cookieA, group.id, "list-key-1", {
      description: "هزینه اول",
      total_amount: 100000,
      expense_date: "2026-11-10",
      split_method: "EQUAL",
      payers: [{ member_id: memberA, amount: 100000 }],
      participants: [{ member_id: memberA }, { member_id: memberGuest }],
    });
    // E2 (later date): the guest pays 30,000, split EQUAL → A's share is
    // 15,000, so A's balance drops to +35,000.
    const e2 = await createExpense(cookieA, group.id, "list-key-2", {
      description: "هزینه دوم",
      total_amount: 30000,
      expense_date: "2026-11-16",
      split_method: "EQUAL",
      payers: [{ member_id: memberGuest, amount: 30000 }],
      participants: [{ member_id: memberA }, { member_id: memberGuest }],
    });

    list = await listFor(cookieA);
    expect(list[0].my_balance).toBe("35000");
    expect(list[0].last_expense).toEqual({
      description: "هزینه دوم",
      expense_date: "2026-11-16",
    });

    // Soft-deleting E2 removes it from BOTH the balance and last_expense:
    // A is back to +50,000 and the most recent expense is E1 again.
    const deleted = await expenseRoute.DELETE!(
      jsonRequest(
        `http://test/api/v1/groups/${group.id}/expenses/${e2}`,
        "DELETE",
        undefined,
        cookieA,
        { "idempotency-key": "list-key-3" },
      ),
      params({ id: group.id, eid: e2 }),
    );
    expect(deleted.status).toBe(200);

    list = await listFor(cookieA);
    expect(list[0].my_balance).toBe("50000");
    expect(list[0].last_expense).toEqual({
      description: "هزینه اول",
      expense_date: "2026-11-10",
    });

    // A second, untouched group lists as settled with a null last expense
    // and a one-member preview — the per-group fields stay independent.
    const created2 = await groupsRoute.POST!(
      jsonRequest("http://test/api/v1/groups", "POST", { name: "گروه خالی" }, cookieA),
    );
    const { group: group2 } = await created2.json();
    list = await listFor(cookieA);
    const empty = list.find((g) => g.id === group2.id);
    expect(empty?.member_count).toBe(1);
    expect(empty?.my_balance).toBe("0");
    expect(empty?.last_expense).toBeNull();
    expect(empty?.members_preview).toHaveLength(1);
  });
});
