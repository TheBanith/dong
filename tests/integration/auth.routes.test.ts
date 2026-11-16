import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/**
 * Route-level integration tests: handlers are invoked directly with real
 * Request objects against the real dong_test database — covering the
 * anti-enumeration response identity, the session cookie contract,
 * /api/v1/me auth, and the login rate limit (429 + Retry-After).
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
} from "../helpers/test-db";

type RouteModule = {
  POST?: (req: Request) => Promise<Response>;
  GET?: (req: Request) => Promise<Response>;
};

let registerRequest: RouteModule;
let registerComplete: RouteModule;
let loginRoute: RouteModule;
let logoutRoute: RouteModule;
let meRoute: RouteModule;
let rateLimit: typeof import("@/modules/auth/rate-limit");
let dbModule: typeof import("@/db");

function jsonRequest(url: string, body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

async function completeRegistrationViaRoute(email: string): Promise<Response> {
  const reqRes = await registerRequest.POST!(
    jsonRequest("http://test/api/v1/auth/register/request", { email }),
  );
  expect(reqRes.status).toBe(200);
  const { rows } = await testPool.query<{ text_body: string }>(
    "SELECT text_body FROM email_outbox WHERE lower(to_email) = $1 ORDER BY created_at DESC LIMIT 1",
    [email.toLowerCase()],
  );
  const token = tokenFromOutboxBody(rows[0].text_body);
  return registerComplete.POST!(
    jsonRequest("http://test/api/v1/auth/register/complete", {
      token,
      display_name: "کاربر مسیر",
      password: "route-password-1",
    }),
  );
}

beforeAll(async () => {
  await ensureTestMigrations();
  registerRequest = await import("@/app/api/v1/auth/register/request/route");
  registerComplete = await import("@/app/api/v1/auth/register/complete/route");
  loginRoute = await import("@/app/api/v1/auth/login/route");
  logoutRoute = await import("@/app/api/v1/auth/logout/route");
  meRoute = await import("@/app/api/v1/me/route");
  rateLimit = await import("@/modules/auth/rate-limit");
  dbModule = await import("@/db");
});

beforeEach(async () => {
  await truncateAuthTables();
  rateLimit.rateLimiter.reset();
});

afterAll(async () => {
  await dbModule?.pool.end().catch(() => undefined);
  await dbModule?.appPool.end().catch(() => undefined);
  await testPool.end();
});

describe("HTTP auth flow", () => {
  it("register/complete sets an HttpOnly SameSite=Lax session cookie; /me works; logout revokes", async () => {
    const res = await completeRegistrationViaRoute("http@example.com");
    expect(res.status).toBe(201);
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("dong_session=");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=lax");
    expect(setCookie).toContain("Path=/");

    const cookie = setCookie.split(";")[0];
    const meRes = await meRoute.GET!(new Request("http://test/api/v1/me", { headers: { cookie } }));
    expect(meRes.status).toBe(200);
    const meBody = await meRes.json();
    expect(meBody.user.email).toBe("http@example.com");

    const logoutRes = await logoutRoute.POST!(
      new Request("http://test/api/v1/auth/logout", { method: "POST", headers: { cookie } }),
    );
    expect(logoutRes.status).toBe(200);

    const meAfter = await meRoute.GET!(
      new Request("http://test/api/v1/me", { headers: { cookie } }),
    );
    expect(meAfter.status).toBe(401);
    expect((await meAfter.json()).error.code).toBe("UNAUTHENTICATED");
  });

  it("register/request responses are byte-identical for new and existing emails", async () => {
    await completeRegistrationViaRoute("dupe@example.com");
    rateLimit.rateLimiter.reset();

    const existing = await registerRequest.POST!(
      jsonRequest("http://test/api/v1/auth/register/request", { email: "dupe@example.com" }),
    );
    const fresh = await registerRequest.POST!(
      jsonRequest("http://test/api/v1/auth/register/request", { email: "brand-new@example.com" }),
    );
    expect(existing.status).toBe(fresh.status);
    expect(await existing.text()).toBe(await fresh.text());
  });

  it("validation failures use the standard error shape", async () => {
    const res = await loginRoute.POST!(
      jsonRequest("http://test/api/v1/auth/login", { email: "not-an-email", password: "x" }),
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("VALIDATION_FAILED");
    expect(body.error).toHaveProperty("request_id");
    expect(body.error.fields).toHaveProperty("email");
  });

  it("login is rate limited: 5/min/IP → 429 RATE_LIMITED with Retry-After", async () => {
    await completeRegistrationViaRoute("limited@example.com");
    rateLimit.rateLimiter.reset();

    for (let i = 0; i < 5; i++) {
      const res = await loginRoute.POST!(
        jsonRequest("http://test/api/v1/auth/login", {
          email: "limited@example.com",
          password: "wrong-password",
        }),
      );
      expect(res.status).toBe(401);
      expect((await res.json()).error.code).toBe("INVALID_CREDENTIALS");
    }
    const sixth = await loginRoute.POST!(
      jsonRequest("http://test/api/v1/auth/login", {
        email: "limited@example.com",
        password: "wrong-password",
      }),
    );
    expect(sixth.status).toBe(429);
    expect((await sixth.json()).error.code).toBe("RATE_LIMITED");
    expect(Number(sixth.headers.get("Retry-After"))).toBeGreaterThan(0);
  });
});
