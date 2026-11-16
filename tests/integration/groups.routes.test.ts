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
}

let registerRequest: RouteModule;
let registerComplete: RouteModule;
let groupsRoute: RouteModule;
let groupRoute: RouteModule;
let membersRoute: RouteModule;
let acceptRoute: RouteModule;
let rateLimit: typeof import("@/modules/auth/rate-limit");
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

async function registerAndGetCookie(email: string, displayName: string): Promise<string> {
  await registerRequest.POST!(
    jsonRequest("http://test/api/v1/auth/register/request", "POST", { email }),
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
      password: "route-password-1",
    }),
  );
  expect(res.status).toBe(201);
  return (res.headers.get("set-cookie") ?? "").split(";")[0];
}

const params = <T extends Record<string, string>>(p: T) => ({ params: Promise.resolve(p) });

beforeAll(async () => {
  await ensureTestMigrations();
  registerRequest = await import("@/app/api/v1/auth/register/request/route");
  registerComplete = await import("@/app/api/v1/auth/register/complete/route");
  groupsRoute = await import("@/app/api/v1/groups/route");
  groupRoute = await import("@/app/api/v1/groups/[id]/route");
  membersRoute = await import("@/app/api/v1/groups/[id]/members/route");
  acceptRoute = await import("@/app/api/v1/invitations/accept/route");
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
