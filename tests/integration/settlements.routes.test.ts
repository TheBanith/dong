import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * Route-level Phase 5 tests: the real settlements HTTP handlers + real
 * session cookies against dong_test — 401 without a session, the
 * Idempotency-Key requirement (400 without it), create → suggestions →
 * void over HTTP, Zod boundary validation (note > 500, amount ≤ 0), and
 * 404 GROUP_NOT_FOUND for a non-member.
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
  truncateSettlementTables,
} from "../helpers/test-db";

interface RouteModule {
  POST?(req: Request, ...rest: unknown[]): Promise<Response>;
  GET?(req: Request, ...rest: unknown[]): Promise<Response>;
}

const PASSWORD = "sup3r-secret-pw";

let registerRequest: RouteModule;
let registerComplete: RouteModule;
let groupsRoute: RouteModule;
let membersRoute: RouteModule;
let settlementsRoute: RouteModule;
let voidRoute: RouteModule;
let suggestionsRoute: RouteModule;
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
/** Unique email per call — the register-link rate limit is 1/min/email. */
function uniqueEmail(prefix: string): string {
  emailCounter += 1;
  return `${prefix}-${emailCounter}@set.example`;
}

async function registerAndGetCookie(email: string, displayName: string): Promise<string> {
  // A distinct source IP per registration: the register route is rate
  // limited per IP (3/hour) and per email (1/min) — each fixture user is
  // a different person, so they arrive from different IPs.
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
  return (res.headers.get("set-cookie") ?? "").split(";")[0];
}

interface HttpFixture {
  groupId: string;
  cookieA: string;
  aMember: string;
  guestMember: string;
}

/** Owner A + one guest member in a fresh group, over HTTP where routes exist. */
async function buildHttpFixture(): Promise<HttpFixture> {
  const cookieA = await registerAndGetCookie(uniqueEmail("http-a"), "الف");
  const created = await groupsRoute.POST!(
    jsonRequest("http://test/api/v1/groups", "POST", { name: "گروه وب" }, cookieA),
  );
  expect(created.status).toBe(201);
  const { group } = await created.json();
  const groupId: string = group.id;

  const guestRes = await membersRoute.POST!(
    jsonRequest(
      `http://test/api/v1/groups/${groupId}/members`,
      "POST",
      { display_name: "مهمان" },
      cookieA,
    ),
    params({ id: groupId }),
  );
  expect(guestRes.status).toBe(201);
  const guest = await guestRes.json();

  return { groupId, cookieA, aMember: group.my_member_id, guestMember: guest.member.id };
}

beforeAll(async () => {
  await ensureTestMigrations();
  registerRequest = await import("@/app/api/v1/auth/register/request/route");
  registerComplete = await import("@/app/api/v1/auth/register/complete/route");
  groupsRoute = await import("@/app/api/v1/groups/route");
  membersRoute = await import("@/app/api/v1/groups/[id]/members/route");
  settlementsRoute = await import("@/app/api/v1/groups/[id]/settlements/route");
  voidRoute = await import("@/app/api/v1/groups/[id]/settlements/[sid]/void/route");
  suggestionsRoute = await import("@/app/api/v1/groups/[id]/settlement-suggestions/route");
  dbModule = await import("@/db");
});

beforeEach(async () => {
  await truncateSettlementTables();
  await truncateExpenseTables();
  await truncateGroupTables();
  await truncateAuthTables();
});

afterAll(async () => {
  await dbModule?.pool.end().catch(() => undefined);
  await dbModule?.appPool.end().catch(() => undefined);
  await testPool.end();
});

describe("settlements (HTTP)", () => {
  it("401 without a session on all three endpoints", async () => {
    const fx = await buildHttpFixture();
    const list = await settlementsRoute.GET!(
      jsonRequest(`http://test/api/v1/groups/${fx.groupId}/settlements`, "GET"),
      params({ id: fx.groupId }),
    );
    expect(list.status).toBe(401);
    const sugg = await suggestionsRoute.GET!(
      jsonRequest(`http://test/api/v1/groups/${fx.groupId}/settlement-suggestions`, "GET"),
      params({ id: fx.groupId }),
    );
    expect(sugg.status).toBe(401);
  });

  it("create without Idempotency-Key → 400 VALIDATION_FAILED", async () => {
    const fx = await buildHttpFixture();
    const res = await settlementsRoute.POST!(
      jsonRequest(
        `http://test/api/v1/groups/${fx.groupId}/settlements`,
        "POST",
        { payer_member_id: fx.guestMember, receiver_member_id: fx.aMember, amount: 1000 },
        fx.cookieA,
      ),
      params({ id: fx.groupId }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("VALIDATION_FAILED");
  });

  it("create → list → suggestions → void over HTTP", async () => {
    const fx = await buildHttpFixture();
    const key = { "Idempotency-Key": "http-key-1" };
    const created = await settlementsRoute.POST!(
      jsonRequest(
        `http://test/api/v1/groups/${fx.groupId}/settlements`,
        "POST",
        {
          payer_member_id: fx.guestMember,
          receiver_member_id: fx.aMember,
          amount: 4000,
          settled_on: "2026-11-16",
          note: "پول ناهار",
        },
        fx.cookieA,
        key,
      ),
      params({ id: fx.groupId }),
    );
    expect(created.status).toBe(201);
    const settlement = await created.json();
    expect(settlement).toMatchObject({
      payer_member_id: fx.guestMember,
      receiver_member_id: fx.aMember,
      amount: 4000,
      status: "ACTIVE",
      note: "پول ناهار",
    });

    const list = await settlementsRoute.GET!(
      jsonRequest(
        `http://test/api/v1/groups/${fx.groupId}/settlements`,
        "GET",
        undefined,
        fx.cookieA,
      ),
      params({ id: fx.groupId }),
    );
    expect(list.status).toBe(200);
    expect((await list.json()).settlements).toHaveLength(1);

    // The guest paid 4,000 without owing anything (BAL-3 over-settlement):
    // balances are guest +4,000 / A −4,000, so the suggestion flips: A→guest.
    const sugg = await suggestionsRoute.GET!(
      jsonRequest(
        `http://test/api/v1/groups/${fx.groupId}/settlement-suggestions`,
        "GET",
        undefined,
        fx.cookieA,
      ),
      params({ id: fx.groupId }),
    );
    expect(sugg.status).toBe(200);
    expect((await sugg.json()).suggestions).toEqual([
      { from_member_id: fx.aMember, to_member_id: fx.guestMember, amount: 4000 },
    ]);

    const voided = await voidRoute.POST!(
      jsonRequest(
        `http://test/api/v1/groups/${fx.groupId}/settlements/${settlement.id}/void`,
        "POST",
        { reason: "اشتباه" },
        fx.cookieA,
        { "Idempotency-Key": "http-void-1" },
      ),
      params({ id: fx.groupId, sid: settlement.id }),
    );
    expect(voided.status).toBe(200);
    expect((await voided.json()).status).toBe("VOIDED");
  });

  it("boundary validation: note over 500 chars and amount 0 → 400", async () => {
    const fx = await buildHttpFixture();
    const longNote = await settlementsRoute.POST!(
      jsonRequest(
        `http://test/api/v1/groups/${fx.groupId}/settlements`,
        "POST",
        {
          payer_member_id: fx.guestMember,
          receiver_member_id: fx.aMember,
          amount: 1000,
          note: "x".repeat(501),
        },
        fx.cookieA,
        { "Idempotency-Key": "http-key-note" },
      ),
      params({ id: fx.groupId }),
    );
    expect(longNote.status).toBe(400);

    const zeroAmount = await settlementsRoute.POST!(
      jsonRequest(
        `http://test/api/v1/groups/${fx.groupId}/settlements`,
        "POST",
        { payer_member_id: fx.guestMember, receiver_member_id: fx.aMember, amount: 0 },
        fx.cookieA,
        { "Idempotency-Key": "http-key-zero" },
      ),
      params({ id: fx.groupId }),
    );
    expect(zeroAmount.status).toBe(400);
  });

  it("void without a reason → 400; non-member → 404 GROUP_NOT_FOUND", async () => {
    const fx = await buildHttpFixture();
    const created = await settlementsRoute.POST!(
      jsonRequest(
        `http://test/api/v1/groups/${fx.groupId}/settlements`,
        "POST",
        { payer_member_id: fx.guestMember, receiver_member_id: fx.aMember, amount: 1000 },
        fx.cookieA,
        { "Idempotency-Key": "http-key-2" },
      ),
      params({ id: fx.groupId }),
    );
    const settlement = await created.json();

    const noReason = await voidRoute.POST!(
      jsonRequest(
        `http://test/api/v1/groups/${fx.groupId}/settlements/${settlement.id}/void`,
        "POST",
        { reason: "  " },
        fx.cookieA,
        { "Idempotency-Key": "http-void-2" },
      ),
      params({ id: fx.groupId, sid: settlement.id }),
    );
    expect(noReason.status).toBe(400);

    const outsiderCookie = await registerAndGetCookie(uniqueEmail("http-out"), "غریبه");
    const denied = await settlementsRoute.GET!(
      jsonRequest(
        `http://test/api/v1/groups/${fx.groupId}/settlements`,
        "GET",
        undefined,
        outsiderCookie,
      ),
      params({ id: fx.groupId }),
    );
    expect(denied.status).toBe(404);
    expect((await denied.json()).error.code).toBe("GROUP_NOT_FOUND");
  });
});
