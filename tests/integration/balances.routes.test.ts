import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * Route-level Phase 4 tests: the real GET /api/v1/groups/{id}/balances
 * handler + real session cookies against dong_test — 401 without a
 * session, 200 with the golden payload shape for a member, 404
 * GROUP_NOT_FOUND for a non-member (existence is never leaked).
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
  truncateAuthTables,
  truncateExpenseTables,
  truncateGroupTables,
} from "../helpers/test-db";

interface RouteModule {
  POST?(req: Request, ...rest: unknown[]): Promise<Response>;
  GET?(req: Request, ...rest: unknown[]): Promise<Response>;
}

const PASSWORD = "sup3r-secret-pw";

let registerRoute: RouteModule;
let groupsRoute: RouteModule;
let balancesRoute: RouteModule;
let dbModule: typeof import("@/db");

function jsonRequest(url: string, method: string, body?: unknown, cookie?: string): Request {
  return new Request(url, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(cookie ? { cookie } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

const params = <T extends Record<string, string>>(p: T) => ({ params: Promise.resolve(p) });

async function registerAndGetCookie(email: string, displayName: string): Promise<string> {
  // Router auth (DEC-2026-11-18-A): one immediate register call — the
  // old request → outbox-token → complete round-trip is retired.
  const res = await registerRoute.POST!(
    jsonRequest("http://test/api/v1/auth/register", "POST", {
      email,
      display_name: displayName,
      password: PASSWORD,
    }),
  );
  expect(res.status).toBe(201);
  return (res.headers.get("set-cookie") ?? "").split(";")[0];
}

beforeAll(async () => {
  await ensureTestMigrations();
  registerRoute = await import("@/app/api/v1/auth/register/route");
  groupsRoute = await import("@/app/api/v1/groups/route");
  balancesRoute = await import("@/app/api/v1/groups/[id]/balances/route");
  dbModule = await import("@/db");
});

beforeEach(async () => {
  await truncateExpenseTables();
  await truncateGroupTables();
  await truncateAuthTables();
});

afterAll(async () => {
  await dbModule?.pool.end().catch(() => undefined);
  await dbModule?.appPool.end().catch(() => undefined);
  await testPool.end();
});

describe("GET /api/v1/groups/{id}/balances (HTTP)", () => {
  it("401 without a session; 200 with total 0 for a member; 404 for a non-member", async () => {
    const cookieA = await registerAndGetCookie("http-a@bal.example", "الف");
    const created = await groupsRoute.POST!(
      jsonRequest("http://test/api/v1/groups", "POST", { name: "گروه وب" }, cookieA),
    );
    expect(created.status).toBe(201);
    const { group } = await created.json();
    const groupId: string = group.id;

    const anon = await balancesRoute.GET!(
      jsonRequest(`http://test/api/v1/groups/${groupId}/balances`, "GET"),
      params({ id: groupId }),
    );
    expect(anon.status).toBe(401);

    const ok = await balancesRoute.GET!(
      jsonRequest(`http://test/api/v1/groups/${groupId}/balances`, "GET", undefined, cookieA),
      params({ id: groupId }),
    );
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body.group_id).toBe(groupId);
    expect(body.total).toBe(0);
    expect(body.balances).toHaveLength(1);
    expect(body.balances[0]).toMatchObject({
      member_id: group.my_member_id,
      balance: 0,
      paid_total: 0,
      share_total: 0,
    });

    const cookieOutsider = await registerAndGetCookie("http-out@bal.example", "غریبه");
    const denied = await balancesRoute.GET!(
      jsonRequest(
        `http://test/api/v1/groups/${groupId}/balances`,
        "GET",
        undefined,
        cookieOutsider,
      ),
      params({ id: groupId }),
    );
    expect(denied.status).toBe(404);
    expect((await denied.json()).error.code).toBe("GROUP_NOT_FOUND");
  });
});
