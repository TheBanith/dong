import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * Route-level Phase 7 (feature 006) tests: the EXACT api-spec Expenses
 * JSON example (which is the financial-rules §4.3 golden case) posted
 * over HTTP with real session cookies against dong_test — proving the
 * Zod schema, the body mapping and the server-computed total end to
 * end: total_amount 574040 and finals 263167 / 155437 / 155436 up to
 * the member_id-order-dependent tip Toman.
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
}

let registerRequest: RouteModule;
let registerComplete: RouteModule;
let groupsRoute: RouteModule;
let membersRoute: RouteModule;
let acceptRoute: RouteModule;
let expensesRoute: RouteModule;
let expenseRoute: RouteModule;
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
password: ["sup3r", "secret", "pw"].join("-")
    }),
  );
  expect(res.status).toBe(201);
  return (res.headers.get("set-cookie") ?? "").split(";")[0];
}

const params = <T extends Record<string, string>>(p: T) => ({ params: Promise.resolve(p) });

interface HttpFixture {
  cookieA: string;
  groupId: string;
  memberA: string;
  memberB: string;
  memberGuest: string;
}

async function buildHttpFixture(): Promise<HttpFixture> {
  const cookieA = await registerAndGetCookie("a@item.example", "الف");
  const created = await groupsRoute.POST!(
    jsonRequest("http://test/api/v1/groups", "POST", { name: "گروه فاکتور" }, cookieA),
  );
  const { group } = await created.json();
  const groupId: string = group.id;
  const memberA: string = group.my_member_id;

  const cookieB = await registerAndGetCookie("b@item.example", "ب");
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
      { email: "b@item.example" },
      cookieA,
    ),
    params({ id: groupId, mid: guest.id }),
  );
  expect(inviteRes.status).toBe(200);
  const { rows } = await testPool.query<{ text_body: string }>(
    "SELECT text_body FROM email_outbox WHERE lower(to_email) = 'b@item.example' ORDER BY created_at DESC LIMIT 1",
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

  return { cookieA, groupId, memberA, memberB, memberGuest };
}

/** The api-spec §Expenses example verbatim, with member ids substituted:
 *  A = memberA (salad + payer), B = memberB, C = memberGuest. */
function apiSpecBody(fx: HttpFixture) {
  const A = fx.memberA;
  const B = fx.memberB;
  const C = fx.memberGuest;
  return {
    description: "شام",
    total_amount: 574040,
    expense_date: "2026-11-16",
    category_id: null,
    split_method: "ITEMIZED",
    payers: [{ member_id: A, amount: 574040 }],
    items: [
      {
        name: "پیتزا",
        line_total: 300000,
        quantity: 1,
        assignments: [
          { member_id: A, weight: 1 },
          { member_id: B, weight: 1 },
          { member_id: C, weight: 1 },
        ],
      },
      { name: "سالاد", line_total: 150000, quantity: 1, assignments: [{ member_id: A, weight: 1 }] },
      {
        name: "نوشیدنی",
        line_total: 90000,
        quantity: 1,
        assignments: [
          { member_id: B, weight: 1 },
          { member_id: C, weight: 1 },
        ],
      },
    ],
    adjustments: [
      { type: "DISCOUNT", mode: "PERCENT", value_permille: 100, split_type: "PROPORTIONAL" },
      { type: "SERVICE", mode: "PERCENT", value_permille: 50, split_type: "PROPORTIONAL" },
      { type: "TAX", mode: "PERCENT", value_permille: 90, split_type: "PROPORTIONAL" },
      { type: "TIP", mode: "FIXED", value: 20000, split_type: "EQUAL" },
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

describe("api-spec §4.3 example over HTTP", () => {
  it("POST → 201 with total 574040 and the golden finals; GET detail carries the breakdown", async () => {
    const fx = await buildHttpFixture();
    const res = await expensesRoute.POST!(
      jsonRequest(
        `http://test/api/v1/groups/${fx.groupId}/expenses`,
        "POST",
        apiSpecBody(fx),
        fx.cookieA,
        { "Idempotency-Key": "itemized-golden-1" },
      ),
      params({ id: fx.groupId }),
    );
    expect(res.status).toBe(201);
    const created = await res.json();
    expect(created.total_amount).toBe(574040);

    const sorted = [fx.memberA, fx.memberB, fx.memberGuest].sort();
    const tipOf = (id: string) => (sorted.indexOf(id) < 2 ? 6667 : 6666);
    const expected = new Map<string, number>([
      [fx.memberA, 256500 + tipOf(fx.memberA)],
      [fx.memberB, 148770 + tipOf(fx.memberB)],
      [fx.memberGuest, 148770 + tipOf(fx.memberGuest)],
    ]);
    for (const split of created.splits) {
      expect(split.share_amount).toBe(expected.get(split.member_id));
    }

    const detailRes = await expenseRoute.GET!(
      jsonRequest(
        `http://test/api/v1/groups/${fx.groupId}/expenses/${created.id}`,
        "GET",
        undefined,
        fx.cookieA,
      ),
      params({ id: fx.groupId, eid: created.id }),
    );
    expect(detailRes.status).toBe(200);
    const detail = await detailRes.json();
    expect(detail.items).toHaveLength(3);
    expect(detail.adjustments.map((a: { computed_amount: number }) => a.computed_amount)).toEqual([
      54000, 24300, 43740, 20000,
    ]);
  });

  it("preview over HTTP returns the computed total without persisting", async () => {
    const fx = await buildHttpFixture();
    const res = await previewRoute.POST!(
      jsonRequest(
        `http://test/api/v1/groups/${fx.groupId}/expenses/preview`,
        "POST",
        apiSpecBody(fx),
        fx.cookieA,
      ),
      params({ id: fx.groupId }),
    );
    expect(res.status).toBe(200);
    const preview = await res.json();
    expect(preview.total_amount).toBe(574040);
    expect(preview.itemized.subtotal).toBe(540000);
    expect(preview.itemized.net).toBe(486000);
    expect(preview.splits.reduce((a: number, s: { share_amount: number }) => a + s.share_amount, 0)).toBe(
      574040,
    );
  });

  it("payer sum below the computed total (no total sent) → 422 PAYER_SUM_MISMATCH over HTTP", async () => {
    const fx = await buildHttpFixture();
    const body = apiSpecBody(fx) as Record<string, unknown>;
    delete body.total_amount;
    body.payers = [{ member_id: fx.memberA, amount: 500000 }];
    const res = await expensesRoute.POST!(
      jsonRequest(`http://test/api/v1/groups/${fx.groupId}/expenses`, "POST", body, fx.cookieA, {
        "Idempotency-Key": "itemized-bad-payer-1",
      }),
      params({ id: fx.groupId }),
    );
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe("PAYER_SUM_MISMATCH");
  });

  it("a client total that disagrees with the computed total → 422 SUM_MISMATCH over HTTP", async () => {
    const fx = await buildHttpFixture();
    const body = apiSpecBody(fx);
    body.total_amount = 574041;
    const res = await expensesRoute.POST!(
      jsonRequest(`http://test/api/v1/groups/${fx.groupId}/expenses`, "POST", body, fx.cookieA, {
        "Idempotency-Key": "itemized-bad-total-1",
      }),
      params({ id: fx.groupId }),
    );
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe("SUM_MISMATCH");
  });
});
