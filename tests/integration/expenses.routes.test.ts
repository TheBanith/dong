import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * Route-level Phase 3 tests: real expense route handlers + real session
 * cookies against dong_test — the HTTP face of the contract: 401 without a
 * session, Idempotency-Key enforcement (400 when missing, replay, 409 on
 * reuse), non-member → 404 GROUP_NOT_FOUND, and the full
 * create → preview → edit → versions → delete flow over HTTP.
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
} from "../helpers/test-db";

interface RouteModule {
  POST?(req: Request, ...rest: unknown[]): Promise<Response>;
  GET?(req: Request, ...rest: unknown[]): Promise<Response>;
  PUT?(req: Request, ...rest: unknown[]): Promise<Response>;
  DELETE?(req: Request, ...rest: unknown[]): Promise<Response>;
}

let registerRequest: RouteModule;
let registerComplete: RouteModule;
let groupsRoute: RouteModule;
let membersRoute: RouteModule;
let acceptRoute: RouteModule;
let expensesRoute: RouteModule;
let expenseRoute: RouteModule;
let versionsRoute: RouteModule;
let previewRoute: RouteModule;
let rateLimit: typeof import("@/modules/auth/rate-limit");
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
      password: "sup3r-secret-pw",
    }),
  );
  expect(res.status).toBe(201);
  return (res.headers.get("set-cookie") ?? "").split(";")[0];
}

const params = <T extends Record<string, string>>(p: T) => ({ params: Promise.resolve(p) });

interface HttpFixture {
  cookieA: string;
  cookieB: string;
  groupId: string;
  memberA: string;
  memberB: string;
  memberGuest: string;
}

async function buildHttpFixture(): Promise<HttpFixture> {
  const cookieA = await registerAndGetCookie("a@exp.example", "الف");
  const created = await groupsRoute.POST!(
    jsonRequest("http://test/api/v1/groups", "POST", { name: "گروه وب" }, cookieA),
  );
  const { group } = await created.json();
  const groupId: string = group.id;
  const memberA: string = group.my_member_id;

  // B joins as a claimed guest; plus one pure guest member.
  const cookieB = await registerAndGetCookie("b@exp.example", "ب");
  const guestRes = await membersRoute.POST!(
    jsonRequest(
      `http://test/api/v1/groups/${groupId}/members`,
      "POST",
      { display_name: "ب" },
      cookieA,
    ),
    params({ id: groupId }),
  );
  const guest = (await guestRes.json()).member;
  const inviteRes = await (
    await import("@/app/api/v1/groups/[id]/members/[mid]/invite/route")
  ).POST!(
    jsonRequest(
      `http://test/api/v1/groups/${groupId}/members/${guest.id}/invite`,
      "POST",
      { email: "b@exp.example" },
      cookieA,
    ),
    params({ id: groupId, mid: guest.id }),
  );
  expect(inviteRes.status).toBe(200);
  const { rows } = await testPool.query<{ text_body: string }>(
    "SELECT text_body FROM email_outbox WHERE lower(to_email) = 'b@exp.example' ORDER BY created_at DESC LIMIT 1",
  );
  const token = tokenFromOutboxBody(rows[0].text_body);
  const acceptRes = await acceptRoute.POST!(
    jsonRequest("http://test/api/v1/invitations/accept", "POST", { token }, cookieB),
  );
  expect(acceptRes.status).toBe(200);
  const memberB: string = (await acceptRes.json()).member.id;

  const guest2Res = await membersRoute.POST!(
    jsonRequest(
      `http://test/api/v1/groups/${groupId}/members`,
      "POST",
      { display_name: "مهمان" },
      cookieA,
    ),
    params({ id: groupId }),
  );
  const memberGuest: string = (await guest2Res.json()).member.id;

  return { cookieA, cookieB, groupId, memberA, memberB, memberGuest };
}

function expenseBody(fx: HttpFixture, total = 100000) {
  return {
    description: "شام",
    total_amount: total,
    expense_date: "2026-11-16",
    split_method: "EQUAL",
    payers: [{ member_id: fx.memberA, amount: total }],
    participants: [
      { member_id: fx.memberA },
      { member_id: fx.memberB },
      { member_id: fx.memberGuest },
    ],
  };
}

beforeAll(async () => {
  await ensureTestMigrations();
  registerRequest = await import("@/app/api/v1/auth/register/request/route");
  registerComplete = await import("@/app/api/v1/auth/register/complete/route");
  groupsRoute = await import("@/app/api/v1/groups/route");
  membersRoute = await import("@/app/api/v1/groups/[id]/members/route");
  acceptRoute = await import("@/app/api/v1/invitations/accept/route");
  expensesRoute = await import("@/app/api/v1/groups/[id]/expenses/route");
  expenseRoute = await import("@/app/api/v1/groups/[id]/expenses/[eid]/route");
  versionsRoute = await import("@/app/api/v1/groups/[id]/expenses/[eid]/versions/route");
  previewRoute = await import("@/app/api/v1/groups/[id]/expenses/preview/route");
  rateLimit = await import("@/modules/auth/rate-limit");
  dbModule = await import("@/db");
});

beforeEach(async () => {
  await truncateExpenseTables();
  await truncateGroupTables();
  await truncateAuthTables();
  rateLimit.rateLimiter.reset();
});

afterAll(async () => {
  await dbModule?.pool.end().catch(() => undefined);
  await dbModule?.appPool.end().catch(() => undefined);
  await testPool.end();
});

describe("HTTP expenses flow", () => {
  it("401 without a session; missing Idempotency-Key → 400; non-member → 404", async () => {
    const fx = await buildHttpFixture();
    const anon = await expensesRoute.POST!(
      jsonRequest(
        `http://test/api/v1/groups/${fx.groupId}/expenses`,
        "POST",
        expenseBody(fx),
        undefined,
        {
          "idempotency-key": "k-anon",
        },
      ),
      params({ id: fx.groupId }),
    );
    expect(anon.status).toBe(401);

    const noKey = await expensesRoute.POST!(
      jsonRequest(
        `http://test/api/v1/groups/${fx.groupId}/expenses`,
        "POST",
        expenseBody(fx),
        fx.cookieA,
      ),
      params({ id: fx.groupId }),
    );
    expect(noKey.status).toBe(400);
    expect((await noKey.json()).error.code).toBe("VALIDATION_FAILED");

    const cookieC = await registerAndGetCookie("c@exp.example", "ج");
    const outsider = await expensesRoute.GET!(
      jsonRequest(`http://test/api/v1/groups/${fx.groupId}/expenses`, "GET", undefined, cookieC),
      params({ id: fx.groupId }),
    );
    expect(outsider.status).toBe(404);
    expect((await outsider.json()).error.code).toBe("GROUP_NOT_FOUND");
  });

  it("create → replay → preview → edit → versions → delete over HTTP", async () => {
    const fx = await buildHttpFixture();
    const url = `http://test/api/v1/groups/${fx.groupId}/expenses`;

    const created = await expensesRoute.POST!(
      jsonRequest(url, "POST", expenseBody(fx), fx.cookieA, { "idempotency-key": "http-key-1" }),
      params({ id: fx.groupId }),
    );
    expect(created.status).toBe(201);
    const expense = await created.json();
    expect(expense.total_amount).toBe(100000);
    const splitAmounts = expense.splits.map((s: { share_amount: number }) => s.share_amount);
    expect(splitAmounts.reduce((a: number, b: number) => a + b, 0)).toBe(100000);
    expect([...splitAmounts].sort((a, b) => a - b)).toEqual([33333, 33333, 33334]);

    // Replay with the same key + body returns the same expense id.
    const replay = await expensesRoute.POST!(
      jsonRequest(url, "POST", expenseBody(fx), fx.cookieA, { "idempotency-key": "http-key-1" }),
      params({ id: fx.groupId }),
    );
    expect(replay.status).toBe(201);
    expect((await replay.json()).id).toBe(expense.id);

    // Same key, different body → 409 IDEMPOTENCY_KEY_REUSED.
    const reused = await expensesRoute.POST!(
      jsonRequest(url, "POST", expenseBody(fx, 50000), fx.cookieA, {
        "idempotency-key": "http-key-1",
      }),
      params({ id: fx.groupId }),
    );
    expect(reused.status).toBe(409);
    expect((await reused.json()).error.code).toBe("IDEMPOTENCY_KEY_REUSED");

    // Preview computes without persisting.
    const preview = await previewRoute.POST!(
      jsonRequest(`${url}/preview`, "POST", expenseBody(fx, 9000), fx.cookieA),
      params({ id: fx.groupId }),
    );
    expect(preview.status).toBe(200);
    expect((await preview.json()).total_amount).toBe(9000);
    const listAfterPreview = await expensesRoute.GET!(
      jsonRequest(url, "GET", undefined, fx.cookieA),
      params({ id: fx.groupId }),
    );
    expect((await listAfterPreview.json()).expenses).toHaveLength(1);

    // Edit with the right expected_version.
    const expenseUrl = `${url}/${expense.id}`;
    const edited = await expenseRoute.PUT!(
      jsonRequest(
        expenseUrl,
        "PUT",
        { ...expenseBody(fx, 60000), expected_version: 1 },
        fx.cookieA,
        { "idempotency-key": "http-key-2" },
      ),
      params({ id: fx.groupId, eid: expense.id }),
    );
    expect(edited.status).toBe(200);
    expect((await edited.json()).current_version).toBe(2);

    // Stale expected_version → 409 VERSION_CONFLICT.
    const stale = await expenseRoute.PUT!(
      jsonRequest(
        expenseUrl,
        "PUT",
        { ...expenseBody(fx, 60000), expected_version: 1 },
        fx.cookieA,
        { "idempotency-key": "http-key-3" },
      ),
      params({ id: fx.groupId, eid: expense.id }),
    );
    expect(stale.status).toBe(409);
    expect((await stale.json()).error.code).toBe("VERSION_CONFLICT");

    // Versions: CREATE + UPDATE.
    const versions = await versionsRoute.GET!(
      jsonRequest(`${expenseUrl}/versions`, "GET", undefined, fx.cookieB),
      params({ id: fx.groupId, eid: expense.id }),
    );
    expect(versions.status).toBe(200);
    expect(
      (await versions.json()).versions.map((v: { change_type: string }) => v.change_type),
    ).toEqual(["CREATE", "UPDATE"]);

    // Delete (soft) by the creator; the expense leaves the default list.
    const deleted = await expenseRoute.DELETE!(
      jsonRequest(expenseUrl, "DELETE", undefined, fx.cookieA, {
        "idempotency-key": "http-key-4",
      }),
      params({ id: fx.groupId, eid: expense.id }),
    );
    expect(deleted.status).toBe(200);
    const listAfterDelete = await expensesRoute.GET!(
      jsonRequest(url, "GET", undefined, fx.cookieA),
      params({ id: fx.groupId }),
    );
    expect((await listAfterDelete.json()).expenses).toHaveLength(0);
  });

  it("validation: note over 500 chars and a far-future date → 400", async () => {
    const fx = await buildHttpFixture();
    const url = `http://test/api/v1/groups/${fx.groupId}/expenses`;
    const longNote = await expensesRoute.POST!(
      jsonRequest(url, "POST", { ...expenseBody(fx), note: "x".repeat(501) }, fx.cookieA, {
        "idempotency-key": "http-key-note",
      }),
      params({ id: fx.groupId }),
    );
    expect(longNote.status).toBe(400);

    const future = await expensesRoute.POST!(
      jsonRequest(url, "POST", { ...expenseBody(fx), expense_date: "2030-01-01" }, fx.cookieA, {
        "idempotency-key": "http-key-date",
      }),
      params({ id: fx.groupId }),
    );
    expect(future.status).toBe(400);
    expect((await future.json()).error.code).toBe("VALIDATION_FAILED");
  });
});
